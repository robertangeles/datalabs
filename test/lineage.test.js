// run: node test/lineage.test.js — systems and mappings (lineage): model validation, cascades, tracing, output, git format.
const assert = require('assert');
const m = require('../model.js'), LIN = require('../lineage.js'), REPO = require('../repo.js'), RP = require('../report.js'), MACRO = require('../automation.js');
const { sample, clone, find, att } = require('./fixtures');
const local = (M, eid, name) => ({ e: eid, ...(name ? { a: att(M, eid, name).id } : {}) });

// A model with two outside systems feeding this one: CRM.accounts.email -> DWH.dim_customer.email -> Customer.Email -> Product.Sku (silly but a chain)
const withLineage = () => {
  const M = sample();
  const crm = LIN.addSystem(M, { n: 'CRM', kind: 'database', d: 'Salesforce export', tables: [{ n: 'accounts', cols: ['id', 'email', 'name'] }] });
  const dwh = LIN.addSystem(M, { n: 'DWH', kind: 'database' });
  const f1 = LIN.addFlow(M, { s: crm.id, t: 'accounts', c: 'email' }, { s: dwh.id, t: 'dim_customer', c: 'email' }, { rule: 'lower(trim(email))' });
  const f2 = LIN.addFlow(M, { s: dwh.id, t: 'dim_customer', c: 'email' }, local(M, 'cust', 'Email'), { rule: 'copied as is', d: 'nightly' });
  const f3 = LIN.addFlow(M, local(M, 'cust', 'Email'), local(M, 'prod', 'Sku'));
  const f4 = LIN.addFlow(M, { s: crm.id, t: 'accounts' }, { s: dwh.id, t: 'dim_customer' }, { rule: 'whole table' }); // table level
  return { M, crm, dwh, f1, f2, f3, f4 };
};

// ---- a model with lineage is valid; every kind of damage is refused
{
  const { M } = withLineage();
  assert.strictEqual(m.validate(M), null);
  const bad = (what, poke, re = /./) => { const B = clone(M); poke(B); const e = m.validate(B); assert.ok(e && re.test(e), `${what}: ${e}`); };
  bad('dangling entity', B => { B.flows[1].to = { e: 'nope' }; }, /bad mapping/);
  bad('dangling column', B => { B.flows[1].to = { e: 'cust', a: 'nope' }; }, /bad mapping/);
  bad('dangling system', B => { B.flows[0].from = { s: 'nope', t: 'x' }; }, /bad mapping/);
  bad('extra key on an endpoint', B => { B.flows[0].from = { ...B.flows[0].from, evil: 1 }; }, /bad mapping/);
  bad('mixed endpoint', B => { B.flows[0].from = { e: 'cust', s: B.systems[0].id, t: 'x' }; }, /bad mapping/);
  bad('empty table name', B => { B.flows[0].from.t = ''; }, /bad mapping/);
  bad('control character in a table name', B => { B.flows[0].from.t = 'a\nb'; }, /bad mapping/);
  bad('duplicate mapping id', B => { B.flows[1].id = B.flows[0].id; }, /bad mapping/);
  bad('unsafe id', B => { B.flows[0].id = 'x" onload="1'; }, /bad mapping/);
  bad('rule not text', B => { B.flows[0].rule = { a: 1 }; }, /bad mapping/);
  bad('rule too long', B => { B.flows[0].rule = 'x'.repeat(5001); }, /bad mapping/);
  bad('bad system kind', B => { B.systems[0].kind = 'cloud'; }, /bad system/);
  bad('duplicate system id', B => { B.systems[1].id = B.systems[0].id; }, /bad system/);
  bad('system name with a newline', B => { B.systems[0].n = 'A\nB'; }, /bad system/);
  bad('table list not an array', B => { B.systems[0].tables = 'x'; }, /bad tables/);
  bad('column list too long', B => { B.systems[0].tables[0].cols = Array.from({ length: 2001 }, (_, i) => 'c' + i); }, /bad tables/);
  bad('systems not an array', B => { B.systems = {}; }, /bad systems/);
  bad('mappings not an array', B => { B.flows = 'x'; }, /bad mappings/);
  const ok = clone(M); ok.flows[0].rule = 'multi\nline "quoted" <b>html</b>'; assert.strictEqual(m.validate(ok), null, 'free text may contain anything printable');
  assert.strictEqual(m.validate({ v: 2, e: [], r: [] }), null, 'models without lineage are unchanged');
}

// ---- deleting things removes the mappings that pointed at them
{
  let { M, crm } = withLineage(); const n = () => M.flows.length;
  assert.strictEqual(n(), 4);
  m.delAttr(M, att(M, 'prod', 'Sku').id); assert.strictEqual(n(), 3, 'a column: its mapping goes'); assert.strictEqual(m.validate(M), null);
  m.delEntity(M, 'cust'); assert.strictEqual(n(), 2, 'an entity: the mappings of its columns go too'); assert.strictEqual(m.validate(M), null);
  m.delSystem(M, crm.id); assert.strictEqual(n(), 0, 'a system: every mapping touching it goes'); assert.strictEqual(M.systems.length, 1); assert.strictEqual(m.validate(M), null);
  // deleting a foreign key's parent column removes the child's FK column and its mappings
  ({ M } = withLineage()); const fk = att(M, 'ord', 'Customer_Id'); LIN.addFlow(M, local(M, 'cust', 'Email'), { e: 'ord', a: fk.id });
  const before = M.flows.length; m.delRel(M, M.r.find(r => r.p === 'cust' && r.c === 'ord').id); assert.strictEqual(M.flows.length, before - 1); assert.strictEqual(m.validate(M), null);
  assert.strictEqual(m.pruneFlows({ e: [], r: [] }), 0, 'nothing to prune without lineage');
}

// ---- tracing
{
  const { M, crm, dwh, f1, f2, f3, f4 } = withLineage();
  const email = local(M, 'cust', 'Email'), key = n => LIN.label(M, n.ep) + '@' + n.depth;
  let t = LIN.trace(M, email, 'up');
  // the whole-table mapping CRM.accounts -> DWH.dim_customer also feeds dim_customer.email, so the CRM table is upstream too
  assert.deepStrictEqual(t.nodes.map(key).sort(), ['CRM · accounts.email@-2', 'CRM · accounts@-2', 'DWH · dim_customer.email@-1', 'This model · Customer.Email@0'].sort());
  assert.deepStrictEqual(t.edges.map(e => e.id).sort(), [f1.id, f2.id, f4.id].sort());
  t = LIN.trace(M, email, 'down'); assert.deepStrictEqual(t.nodes.map(key).sort(), ['This model · Customer.Email@0', 'This model · Product.Sku@1'].sort()); assert.deepStrictEqual(t.edges.map(e => e.id), [f3.id]);
  t = LIN.trace(M, email, 'both'); assert.strictEqual(t.nodes.length, 5); assert.strictEqual(t.edges.length, 4);
  // a table-level mapping covers the columns of its table, both ways
  t = LIN.trace(M, { s: crm.id, t: 'accounts', c: 'name' }, 'down'); // the whole-table mapping feeds dim_customer, and (conservatively) everything that leaves any of its columns
  assert.deepStrictEqual(t.edges.map(e => e.id).sort(), [f4.id, f2.id, f3.id].sort(), 'accounts.name reaches dim_customer through the table mapping and onward');
  t = LIN.trace(M, { s: dwh.id, t: 'dim_customer' }, 'up'); assert.deepStrictEqual(t.edges.map(e => e.id).sort(), [f1.id, f4.id].sort(), 'a table includes its columns\' mappings');
  assert.strictEqual(LIN.trace(M, { s: dwh.id, t: 'DIM_CUSTOMER', c: 'EMAIL' }, 'up').nodes.length, 3, // the column, CRM.accounts.email and CRM.accounts
     'outside names match case-insensitively');
  assert.deepStrictEqual(LIN.trace(M, local(M, 'prod', 'Price'), 'both').nodes.length, 1, 'an unmapped column traces to itself only');
  // cycles end; depth and size are bounded
  const C = clone(M); LIN.addFlow(C, local(C, 'prod', 'Sku'), local(C, 'cust', 'Email'));
  assert.strictEqual(LIN.trace(C, local(C, 'cust', 'Email'), 'both').nodes.length, 5, 'a cycle terminates');
  const big = { v: 2, e: [], r: [] }, s = LIN.addSystem(big, { n: 'S', kind: 'other' });
  for (let i = 0; i < 40; i++) LIN.addFlow(big, { s: s.id, t: 't' + i }, { s: s.id, t: 't' + (i + 1) });
  t = LIN.trace(big, { s: s.id, t: 't0' }, 'down'); assert.ok(t.truncated && t.nodes.length === LIN.LIMITS.depth + 1, `depth is bounded (${t.nodes.length})`);
  t = LIN.trace(big, { s: s.id, t: 't0' }, 'down', { maxNodes: 5 }); assert.ok(t.truncated && t.nodes.length === 5);
  // unmapped targets
  assert.deepStrictEqual(LIN.unmapped(M, 'cust').cols.sort(), ['Active', 'Id', 'Joined']); assert.deepStrictEqual(LIN.unmapped(M, 'ord'), { target: false, cols: [] });
  LIN.addFlow(M, { s: dwh.id, t: 'dim_customer' }, { e: 'cust' }); assert.deepStrictEqual(LIN.unmapped(M, 'cust').cols, [], 'a whole-table mapping feeds every column');
}

// ---- builders refuse nonsense
{
  const M = sample(), s = LIN.addSystem(M, { n: 'X', kind: 'nonsense' });
  assert.strictEqual(s.kind, 'other');
  assert.throws(() => LIN.addFlow(M, { e: 'nope' }, { e: 'cust' }), /does not exist/); assert.throws(() => LIN.addFlow(M, { s: 'nope', t: 'x' }, { e: 'cust' }), /system does not exist/);
  assert.throws(() => LIN.addFlow(M, { e: 'cust' }, { e: 'cust' }), /two different ends/); assert.throws(() => LIN.addFlow(M, null, { e: 'cust' }), /missing/);
  assert.throws(() => LIN.addFlow(M, { s: s.id, t: '' }, { e: 'cust' }), /table name/);
  assert.deepStrictEqual(LIN.snapshot(sample()).find(t => t.n === 'Customer Order').cols, ['Id', 'Customer_Id']);
}

// ---- output: CSV, SVG, report. Hostile text stays text.
{
  const { M, crm } = withLineage();
  const evil = clone(M); evil.systems[0].n = '<img src=x onerror=alert(1)>'; evil.flows[0].rule = '=HYPERLINK("http://x","y")'; evil.flows[1].d = '</td><script>alert(1)</script>'; find(evil, 'cust').n = '"><svg onload=alert(2)>';
  assert.strictEqual(m.validate(evil), null);
  const csv = LIN.csv(evil), rows = csv.trimEnd().split('\n');
  assert.strictEqual(rows[0], '"From system","From table","From column","To system","To table","To column","Transformation","Description"'); assert.strictEqual(rows.length, 5);
  assert.ok(csv.includes(`"'=HYPERLINK(""http://x"",""y"")"`), 'a formula-looking cell is defanged');
  const tr = LIN.trace(evil, local(evil, 'cust', 'Email'), 'both'), svg = LIN.svg(evil, tr);
  assert.ok(!/<img|<script|onerror=|onload=/.test(svg.replace(/&#60;[^]*?&#62;/g, '')) || !/<(img|script)\b/.test(svg), 'no markup from names');
  assert.strictEqual((svg.match(/<path class="ln"/g) || []).length, tr.edges.length); assert.strictEqual((svg.match(/<g transform/g) || []).length, tr.nodes.length);
  assert.ok(svg.includes('marker-end="url(#arr)"') && svg.startsWith('<svg xmlns'));
  assert.ok(LIN.svg(M, { nodes: [], edges: [] }).includes('Nothing to show'));
  const html = RP.buildReport(evil, {});
  assert.ok(html.includes('id="lineage"') && html.includes('Data lineage') && !/<(script|img)\b/.test(html.replace(/<script[^>]*>\s*<\/script>/g, '')), 'the report has the section, escaped');
  assert.ok(!RP.buildReport(sample(), {}).includes('Data lineage'), 'no lineage, no section');
  assert.ok(RP.buildReport(M, {}).includes('Salesforce export') && RP.buildReport(M, {}).includes('lower(trim(email))'));
}

// ---- git storage: one file per system / mapping; a mapping whose end was deleted on the other side is dropped with a note
{
  const { M, f2 } = withLineage(), files = REPO.toFiles(M);
  assert.ok([...files.keys()].filter(k => /^(systems|flows)\//.test(k)).length === 2 + 4);
  const back = REPO.fromFiles(files); assert.deepStrictEqual(back.model.flows.map(f => f.id).sort(), M.flows.map(f => f.id).sort()); assert.deepStrictEqual(back.warnings.filter(w => /lineage/.test(w)), []);
  assert.strictEqual(REPO.fromFiles(REPO.toFiles(back.model)).model.flows.length, 4, 'stable');
  assert.deepStrictEqual(REPO.describe(`flows/${f2.id}.json`), { kind: 'lineage mapping', id: f2.id }); assert.ok(REPO.isManaged(`systems/abc.json`));
  const S = { v: 2, e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }, { id: 'b', n: 'B', x: 0, y: 0, a: [{ id: 'b1', n: 'id', t: 'INTEGER', pk: true }] }], r: [] };
  const ss = LIN.addSystem(S, { n: 'X', kind: 'file' }); LIN.addFlow(S, { s: ss.id, t: 't' }, { e: 'b', a: 'b1' }); LIN.addFlow(S, { s: ss.id, t: 't' }, { e: 'a' });
  const f = REPO.toFiles(S); f.delete('entities/b.json'); // the other side of a merge deleted entity B
  const gone = REPO.fromFiles(f); assert.ok(gone.warnings.some(w => /1 lineage mapping\(s\) pointed at something that no longer exists/.test(w)), gone.warnings.join('|')); assert.strictEqual(gone.model.flows.length, 1);
  const noFlows = clone(M); noFlows.flows = []; assert.ok(!('flows' in REPO.fromFiles(REPO.toFiles(noFlows)).model), 'an empty list is not invented');
  const x = new Map(files); x.set('flows/zz.json', JSON.stringify({ id: 'zz', from: { e: 'cust' }, to: { s: 'missing', t: 'x' } })); assert.strictEqual(REPO.fromFiles(x).model.flows.length, 4, 'a mapping to a missing system is dropped too');
}

// ---- macros can build lineage with the toolbox
{
  const r = MACRO.run(`
    const s = tools.addSystem(model, { n: 'Billing', kind: 'database' });
    const c = model.e[0];
    tools.addFlow(model, { s: s.id, t: 'invoices', c: 'cust_email' }, { e: c.id, a: c.a[0].id }, { rule: 'copy' });
    print(tools.trace(model, { e: c.id, a: c.a[0].id }, 'up').nodes.length, tools.describe(model, { s: s.id, t: 'invoices' }).system);
  `, sample());
  assert.deepStrictEqual(r.log, ['2 Billing']); assert.strictEqual(m.validate(r.model), null);
}
console.log('lineage ok');
