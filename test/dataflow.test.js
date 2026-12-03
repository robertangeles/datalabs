// run: node test/dataflow.test.js — data lineage: sources and their types, Data Movement Rules, registration, column mappings by level, data flows
// (components, transformations, streams), their validation against hostile files, deletion cascades, git storage, report and drawing.
const assert = require('assert');
const m = require('../model.js'), LIN = require('../lineage.js'), DFL = require('../data-flow.js'), REPO = require('../repo.js'), RP = require('../report.js'), USE = require('../usage.js'), MACRO = require('../automation.js');
const { sample, clone, att } = require('./fixtures');
const bad = (M, what, poke, re) => { const B = clone(M); poke(B); const e = m.validate(B); assert.ok(e && re.test(e), `${what}: ${e}`); };

// ---- sources: four types, connectivity, tables with typed columns; an older system keeps working and says what type it is
{
  const M = sample(), s = LIN.addSource(M, { n: 'Src1', type: 'physical', conn: { host: 'h', svc: 'db', port: '5432', dbms: 'PostgreSQL', ver: 'PostgreSQL 13.x-16.x' } });
  assert.deepStrictEqual(LIN.SRC_TYPES.map(x => x[1]), ['Flat File', 'Logical', 'Other', 'Physical']);
  assert.strictEqual(s.type, 'physical'); assert.strictEqual(s.kind, 'database'); assert.strictEqual(LIN.typeOf(s), 'physical');
  const old = LIN.addSystem(M, { n: 'Feed', kind: 'api' }); assert.strictEqual(old.type, undefined); assert.strictEqual(LIN.typeOf(old), 'other', 'an api is an Other source');
  assert.strictEqual(LIN.sourceLabel(old), 'Other (api, Archos DataLabs)'); assert.strictEqual(LIN.sourceLabel(LIN.addSystem(M, { n: 'F', kind: 'file' })), 'Flat File');
  LIN.setSystem(M, old, { type: 'flat' }); assert.strictEqual(old.kind, 'file', 'a new type replaces the older kind'); LIN.setSystem(M, old, { type: 'other' }); assert.strictEqual(old.kind, 'other');
  const t = LIN.addSourceTable(M, s.id, { n: 'Entity7', cols: [{ n: 'src_id', t: 'char(10)', pk: true, nn: true }, { n: 'v', t: 'int' }] });
  assert.ok(t.id && t.cols[0].pk === true && t.cols[0].nn === undefined, 'a primary key column is never nullable'); assert.throws(() => LIN.addSourceTable(M, s.id, { n: 'entity7' }), /already has a table/);
  assert.strictEqual(m.validate(M), null);
  assert.deepStrictEqual(LIN.CONN_ON.flat, ['path', 'ftype', 'enc']); assert.deepStrictEqual(LIN.CONN_ON.logical, []); assert.strictEqual(LIN.DBMS.length, 16);
  bad(M, 'unknown source type', B => { B.systems[0].type = 'cloud'; }, /bad system/);
  bad(M, 'connectivity with an extra key', B => { B.systems[0].conn.evil = 'x'; }, /bad connection/);
  bad(M, 'connectivity with a newline', B => { B.systems[0].conn.host = 'a\nb'; }, /bad connection/);
  bad(M, 'proto key', B => { B.systems[0].conn = JSON.parse('{"__proto__": "x"}'); }, /bad connection/);
  bad(M, 'column of a source table with a bad key', B => { B.systems[0].tables[0].cols[0].evil = 1; }, /bad tables/);
  bad(M, 'column name with a control character', B => { B.systems[0].tables[0].cols[1].n = 'a\tb'; }, /bad tables/);
  bad(M, 'duplicate table id', B => { B.systems[0].tables.push({ ...clone(B.systems[0].tables[0]), n: 'Other' }); }, /bad tables/);
}

// ---- Data Movement Rules: 13 types in order, each with its own value shape
{
  const M = sample();
  assert.deepStrictEqual(LIN.RULE_TYPES.map(x => x[1]), ['Archive Rule', 'Backup Rule', 'Create Rule', 'Deletion Rule', 'Recovery Rule', 'Update Rule', 'Boolean', 'Date', 'External File Path', 'Numeric', 'Text', 'Text List', 'Time']);
  const a = LIN.addRule(M, { n: 'Data Retention', type: 'archive', x: 'Keep 7 years\n\nthen archive' }), b = LIN.addRule(M, { n: 'Is PII', type: 'boolean', v: 'true' }), c = LIN.addRule(M, { n: 'Cutoff', type: 'date', v: '2026-11-17' });
  const d = LIN.addRule(M, { n: 'Window', type: 'time', v: '12:15:22' }), l = LIN.addRule(M, { n: 'Modes', type: 'list', items: ['full', 'delta'], di: 1 }), f = LIN.addRule(M, { n: 'Path', type: 'file', v: '/data/in.csv' }), nn = LIN.addRule(M, { n: 'Batch', type: 'numeric', v: '500' });
  assert.strictEqual(m.validate(M), null);
  assert.strictEqual(LIN.ruleValue(b), 'True'); assert.strictEqual(LIN.ruleValue(l), 'delta', 'a list shows its default'); assert.strictEqual(LIN.ruleValue(l, 'full'), 'full');
  assert.throws(() => LIN.addRule(M, { n: 'data retention', type: 'text' }), /already a rule/); assert.throws(() => LIN.addRule(M, { n: '', type: 'text' }), /needs a name/); assert.throws(() => LIN.addRule(M, { n: 'x', type: 'nope' }), /unknown rule type/);
  assert.throws(() => LIN.addRule(M, { n: 'B2', type: 'boolean', v: 'maybe' }), /True or False/); assert.throws(() => LIN.addRule(M, { n: 'D2', type: 'date', v: '17/11/2026' }), /not a date/);
  // bind to a table, a column and override on one of them
  const e = m.ent(M, 'cust'), col = att(M, 'cust', 'Email');
  e.lin = { freq: 'Daily at 2am', last: 'Yesterday', rules: LIN.bindRule(undefined, a.id) }; e.lin.rules = LIN.bindRule(e.lin.rules, b.id); col.lin = { rules: LIN.bindRule(undefined, nn.id) };
  assert.strictEqual(m.validate(M), null);
  e.lin.rules = LIN.overrideRule(e.lin.rules, b.id, 'false'); assert.deepStrictEqual(LIN.boundRules(M, e.lin.rules).map(x => [x.rule.n, x.shown]), [['Data Retention', 'Keep 7 years\n\nthen archive'], ['Is PII', 'False']]);
  e.lin.rules = LIN.overrideRule(e.lin.rules, b.id, undefined); assert.strictEqual(e.lin.rules.find(x => x.r === b.id).v, undefined, 'clearing an override goes back to the rule value');
  assert.deepStrictEqual(LIN.unbindRule([{ r: a.id }], a.id), undefined);
  // hostile
  bad(M, 'unknown rule type', B => { B.dmrules[0].type = 'sql'; }, /bad transfer details rule/);
  bad(M, 'rule name with a newline', B => { B.dmrules[0].n = 'a\nb'; }, /bad transfer details rule/);
  bad(M, 'a value key the type does not have', B => { B.dmrules[1].x = 'text'; }, /bad transfer details rule/);
  bad(M, 'boolean value not a boolean', B => { B.dmrules[1].v = '<b>'; }, /not True or False/);
  bad(M, 'date value not a date', B => { B.dmrules[2].v = "'; DROP TABLE x"; }, /not a date/);
  bad(M, 'rule text with a control character', B => { B.dmrules[0].x = 'a\u0000b'; }, /not valid text/);
  bad(M, 'rule text too long', B => { B.dmrules[0].x = 'x'.repeat(5001); }, /too long/);
  bad(M, 'default item out of range', B => { B.dmrules[4].di = 5; }, /bad transfer details rule list/);
  bad(M, 'list item with a newline', B => { B.dmrules[4].items = ['a\nb']; }, /bad transfer details rule list/);
  bad(M, 'too many list items', B => { B.dmrules[4].items = Array.from({ length: 201 }, (_, i) => 'v' + i); B.dmrules[4].di = 0; }, /bad transfer details rule list/);
  bad(M, 'duplicate rule id', B => { B.dmrules[1].id = B.dmrules[0].id; }, /bad transfer details rule/);
  bad(M, 'binding to a rule that does not exist', B => { B.e[0].lin.rules = [{ r: 'nope' }]; }, /bad data lineage/);
  bad(M, 'binding twice', B => { B.e[0].lin.rules = [{ r: B.dmrules[0].id }, { r: B.dmrules[0].id }]; }, /bad data lineage/);
  bad(M, 'override of the wrong shape', B => { B.e[0].lin.rules = [{ r: B.dmrules[1].id, v: 'perhaps' }]; }, /bad data lineage/);
  bad(M, 'unknown key in lin', B => { B.e[0].lin.evil = 1; }, /bad data lineage/);
  bad(M, 'sourcing text with a newline', B => { B.e[0].lin.freq = 'a\nb'; }, /bad data lineage/);
  bad(M, 'a column may only bind rules', B => { B.e[0].a[0].lin = { freq: 'x' }; }, /bad data lineage/);
  // deleting a rule unbinds it everywhere
  LIN.delRule(M, a.id); assert.ok(!(e.lin.rules || []).some(x => x.r === a.id) && m.validate(M) === null); LIN.delRule(M, nn.id); assert.strictEqual(col.lin, undefined, 'an emptied lin leaves no trace');
}

// ---- registration (Data Movement Properties) and column mappings by level
{
  const M = sample(), crm = LIN.addSource(M, { n: 'CRM', type: 'physical' }), erp = LIN.addSource(M, { n: 'ERP', type: 'other' });
  LIN.addSourceTable(M, crm.id, { n: 'accounts', cols: [{ n: 'email', t: 'varchar' }, { n: 'name' }] }); LIN.addSourceTable(M, erp.id, { n: 'parties', cols: [{ n: 'mail' }] });
  assert.deepStrictEqual(LIN.localModels(M), [{ m: 'L', n: 'Logical' }]);
  LIN.register(M, 'L', 'src', 'd', { s: crm.id }); LIN.register(M, 'L', 'src', 's', { s: erp.id }); LIN.register(M, 'L', 'src', 'd', { s: crm.id }); LIN.register(M, 'L', 'tgt', 'd', { s: erp.id });
  assert.deepStrictEqual(LIN.registered(M, 'L', 'src', 'd'), [{ s: crm.id }], 'registered once'); assert.strictEqual(M.dmp.length, 1); assert.strictEqual(m.validate(M), null);
  assert.throws(() => LIN.register(M, 'zz', 'src', 'd', { s: crm.id }), /no such model/); assert.throws(() => LIN.register(M, 'L', 'src', 'd', { s: 'zz' }), /does not exist/);
  const email = { e: 'cust', a: att(M, 'cust', 'Email').id };
  LIN.setMappings(M, email, 'source', 'direct', [{ s: crm.id, t: 'accounts', c: 'email' }], { rule: 'UPPER(email)', d: 'desc of mapping' });
  LIN.setMappings(M, email, 'source', 'secondary', [{ s: erp.id, t: 'parties', c: 'mail' }]);
  LIN.setMappings(M, email, 'target', 'direct', [{ e: 'prod', a: att(M, 'prod', 'Sku').id }]);
  assert.deepStrictEqual(LIN.sourcesOf(M, email).map(f => [LIN.label(M, f.from), f.rule, f.d]), [['CRM · accounts.email', 'UPPER(email)', 'desc of mapping']]);
  assert.deepStrictEqual(LIN.sourcesOf(M, email, 'secondary').map(f => LIN.label(M, f.from)), ['ERP · parties.mail']); assert.strictEqual(LIN.sourcesOf(M, email, 'secondary')[0].lv, 'secondary');
  assert.strictEqual(LIN.targetsOf(M, email).length, 1); assert.strictEqual(LIN.targetsOf(M, email, 'secondary').length, 0); assert.strictEqual(m.validate(M), null);
  // editing the list keeps what stays, with its text, and replaces the rest
  LIN.setMappings(M, email, 'source', 'direct', [{ s: crm.id, t: 'accounts', c: 'email' }, { s: crm.id, t: 'accounts', c: 'name' }]);
  assert.deepStrictEqual(LIN.sourcesOf(M, email).map(f => f.rule || ''), ['UPPER(email)', ''], 'the kept mapping keeps its text');
  LIN.setMappings(M, email, 'source', 'direct', [{ s: crm.id, t: 'accounts', c: 'name' }], { rule: 'x' }); assert.strictEqual(LIN.sourcesOf(M, email).length, 1); assert.strictEqual(LIN.sourcesOf(M, email)[0].rule, 'x');
  LIN.setMappings(M, email, 'source', 'direct', []); assert.strictEqual(LIN.sourcesOf(M, email).length, 0);
  // a whole-table mapping into the table feeds the column too (the old behaviour, kept)
  LIN.addFlow(M, { s: crm.id, t: 'accounts' }, { e: 'cust' }); assert.strictEqual(LIN.sourcesOf(M, email).length, 1);
  // deleting a source drops its registrations
  m.delSystem(M, crm.id); m.pruneLineage(M); assert.deepStrictEqual(LIN.registered(M, 'L', 'src', 'd'), []); assert.strictEqual(m.validate(M), null);
  bad(M, 'registration of a model that does not exist', B => { B.dmp[0].m = 'zz'; }, /bad transfer details properties/);
  bad(M, 'registration of a system that does not exist', B => { B.dmp[0].src.s = [{ s: 'zz' }]; }, /bad transfer details properties/);
  bad(M, 'registered twice', B => { B.dmp.push({ ...clone(B.dmp[0]), id: 'other' }); }, /bad transfer details properties/);
  bad(M, 'a level with an extra key', B => { B.dmp[0].evil = 1; }, /bad transfer details properties/);
  bad(M, 'a secondary mapping level that is not secondary', B => { B.flows[0].lv = 'tertiary'; }, /bad mapping/);
}

// ---- migration of older models: the systems their mappings use are registered, source tables get ids, and it is idempotent
{
  const M = sample(); M.systems = [{ id: 'crm', n: 'CRM', kind: 'database', tables: [{ n: 'accounts', cols: ['id', 'email'] }] }, { id: 'out', n: 'Out', kind: 'file' }];
  M.flows = [{ id: 'f1', from: { s: 'crm', t: 'accounts', c: 'email' }, to: { e: 'cust', a: att(M, 'cust', 'Email').id }, rule: 'copy' }, { id: 'f2', from: { e: 'cust' }, to: { s: 'out', t: 'dump' } }, { id: 'f3', from: { e: 'cust' }, to: { e: 'prod' } }];
  assert.strictEqual(m.validate(M), null, 'an old model is valid');
  m.migrateLineage(M); const first = JSON.stringify(M); m.migrateLineage(M); assert.strictEqual(JSON.stringify(M), first, 'idempotent');
  assert.deepStrictEqual(M.dmp.map(p => [p.m, p.src.d, p.tgt.d]), [['L', [{ s: 'crm' }], [{ s: 'out' }]]]); assert.ok(M.systems[0].tables[0].id); assert.deepStrictEqual(M.systems[0].tables[0].cols, ['id', 'email'], 'columns stay as they were');
  assert.strictEqual(m.validate(M), null); assert.strictEqual(M.flows.length, 3, 'nothing is lost');
  assert.deepStrictEqual(LIN.sourcesOf(M, { e: 'cust', a: att(M, 'cust', 'Email').id }).map(f => f.rule), ['copy'], 'the old mapping shows as a direct source');
  const plain = sample(); m.migrateLineage(plain); assert.strictEqual(plain.dmp, undefined, 'no lineage, nothing invented');
  const sf = sample(); sf.flows = [{ id: 'q', from: { e: 'cust' }, to: { e: 'prod' } }]; m.migrateLineage(sf); assert.strictEqual(sf.dmp, undefined, 'a mapping inside the model needs no registration');
  m.syncFks(M); assert.strictEqual(M.dmp.length, 1, 'syncFks (every commit) keeps it stable');
}

// ---- data flows
const flowModel = () => {
  const M = sample(), s = LIN.addSource(M, { n: 'Src1', type: 'physical' }); LIN.addSourceTable(M, s.id, { n: 'Entity7', cols: [{ n: 'src_id', t: 'char(10)', pk: true }] });
  const df = LIN.addDataFlow(M, { n: 'Flow1' }), c1 = LIN.addComponent(M, df, { e: 'cust', a: 'ignored' }, 10, 10), c2 = LIN.addComponent(M, df, { s: s.id, t: 'Entity7' }, 10, 200), c3 = LIN.addComponent(M, df, { e: 'ord' }, 600, 100);
  const t = LIN.addTransformation(M, df, { x: 300, y: 100, type: 'Direct Map' });
  for (const c of [c1, c2]) LIN.connectStream(M, df, c.id, t.id); LIN.connectStream(M, df, t.id, c3.id);
  return { M, s, df, c1, c2, c3, t };
};
{
  const { M, s, df, c1, c2, c3, t } = flowModel();
  assert.strictEqual(m.validate(M), null); assert.strictEqual(t.n, 'Transformation1'); assert.strictEqual(LIN.addTransformation(M, df, { x: 0, y: 0 }).n, 'Transformation2'); df.tr.pop();
  assert.deepStrictEqual(c1.ep, { e: 'cust' }, 'a component is a table, never a column'); assert.strictEqual(LIN.addComponent(M, df, { e: 'cust' }, 5, 5), c1, 'the same table is not added twice'); assert.strictEqual(df.cm.length, 3);
  assert.throws(() => LIN.addDataFlow(M, { n: ' ' }), /needs a name/); assert.throws(() => LIN.addComponent(M, df, { e: 'nope' }), /does not exist/); assert.throws(() => LIN.connectStream(M, df, c1.id, c1.id), /two different/); assert.throws(() => LIN.connectStream(M, df, c1.id, 'zz'), /on the data flow/);
  assert.strictEqual(LIN.connectStream(M, df, c1.id, t.id), df.st[0], 'a stream is not made twice');
  // inputs and outputs come only from tables with a stream into / out of the transformation
  const off = LIN.ioOffered(M, df, t, 'in'); assert.deepStrictEqual(off.map(o => o.table.table).sort(), ['Customer', 'Entity7']); assert.deepStrictEqual(LIN.ioOffered(M, df, t, 'out').map(o => o.table.table), ['Customer Order']);
  const cols = LIN.tableColumns(M, c1.ep); assert.ok(cols.some(c => c.n === 'Email' && c.t === 'VARCHAR(120)') && cols.some(c => c.pk));
  LIN.setIO(M, df, t, 'in', [{ e: 'cust', a: att(M, 'cust', 'Email').id }, { s: s.id, t: 'Entity7', c: 'src_id' }]); LIN.setIO(M, df, t, 'out', [{ e: 'ord', a: 'ordpk' }]);
  assert.strictEqual(m.validate(M), null); assert.throws(() => LIN.setIO(M, df, t, 'out', [{ e: 'prod', a: 'prodSku' }]), /not of a table connected/);
  t.biz = 'Customer and source id become the order id'; t.code = 'select 1 as order_id'; t.rules = LIN.bindRule(undefined, LIN.addRule(M, { n: 'Upsert', type: 'update', x: 'merge on id' }).id); assert.strictEqual(m.validate(M), null);
  assert.deepStrictEqual(LIN.dflowUses(M, 'cust').map(u => u.what), ['table', 'transformation']);
  assert.ok(USE.whereUsed(M, 'cust').uses.some(u => u.kind === 'flow' && /Flow1/.test(u.label)), 'Find Usages lists the data flow');
  // hostile files
  bad(M, 'unknown key on a data flow', B => { B.dflows[0].evil = 1; }, /bad data flow/);
  bad(M, 'data flow name with a newline', B => { B.dflows[0].n = 'a\nb'; }, /bad data flow/);
  bad(M, 'too many transformations', B => { B.dflows[0].tr = Array.from({ length: 2001 }, (_, i) => ({ id: 't' + i, n: 'T', x: 0, y: 0, in: [], out: [] })); }, /bad data flow/);
  bad(M, 'a stream to nowhere', B => { B.dflows[0].st[0].b = 'zz'; }, /bad data stream/);
  bad(M, 'a stream to itself', B => { B.dflows[0].st[0].b = B.dflows[0].st[0].a; }, /bad data stream/);
  bad(M, 'a stream twice', B => { B.dflows[0].st.push({ ...B.dflows[0].st[0], id: 'dup' }); }, /bad data stream/);
  bad(M, 'a stream id used by a component', B => { B.dflows[0].st[0].id = B.dflows[0].cm[0].id; }, /bad data stream/);
  bad(M, 'a component that is a column', B => { B.dflows[0].cm[0].ep.a = B.e[0].a[0].id; }, /bad component/);
  bad(M, 'a component of an entity that does not exist', B => { B.dflows[0].cm[0].ep = { e: 'nope' }; }, /bad component/);
  bad(M, 'a position that is not a number', B => { B.dflows[0].cm[0].x = '10'; }, /bad component/);
  bad(M, 'a position out of range', B => { B.dflows[0].tr[0].y = 1e9; }, /bad transformation/);
  bad(M, 'transformation column without a column', B => { B.dflows[0].tr[0].in = [{ e: 'cust' }]; }, /bad transformation columns/);
  bad(M, 'transformation column of a column that does not exist', B => { B.dflows[0].tr[0].out = [{ e: 'ord', a: 'nope' }]; }, /bad transformation columns/);
  bad(M, 'transformation with an unknown key', B => { B.dflows[0].tr[0].onclick = 'x'; }, /bad transformation/);
  bad(M, 'transformation business text with a control character', B => { B.dflows[0].tr[0].biz = 'a\u0001'; }, /bad transformation/);
  bad(M, 'transformation rule binding to a missing rule', B => { B.dflows[0].tr[0].rules = [{ r: 'nope' }]; }, /bad transfer details rules/);
  bad(M, 'transformation custom property binding to a missing custom property', B => { B.dflows[0].tr[0].ab = [{ id: 'nope' }]; }, /bad custom property bindings/);
  // transformation code is checked like every other raw-SQL field
  for (const code of ["select 'a\\' from x", 'select 1\nGO\nselect 2', '!!shell', 'select $$x$$', 'select (1', 'select 1 -- x\n\nselect 2', 'x'.repeat(20001)])
    bad(M, 'unsafe code ' + JSON.stringify(code.slice(0, 20)), B => { B.dflows[0].tr[0].code = code; }, /unsafe SQL|bad transformation code/);
  const ok = clone(M); ok.dflows[0].tr[0].code = 'insert into t select 1; select 2'; assert.strictEqual(m.validate(ok), null, 'several statements are code, not a threat: the checks are the ones for hand-written scripts'); ok.dflows[0].tr[0].code = 'select a, b from t where c = 1'; ok.dflows[0].tr[0].n = '<script>alert(1)</script>'; assert.strictEqual(m.validate(ok), null, 'names are text: they are escaped on output, not forbidden');
}

// ---- deleting things the flows point at
{
  let { M, df, c1, c2, t, s } = flowModel(); LIN.setIO(M, df, t, 'in', [{ e: 'cust', a: att(M, 'cust', 'Email').id }, { s: s.id, t: 'Entity7', c: 'src_id' }]);
  m.delAttr(M, att(M, 'cust', 'Email').id); assert.deepStrictEqual(M.dflows[0].tr[0].in.map(x => x.e || x.s), [s.id], 'the column leaves the inputs'); assert.strictEqual(m.validate(M), null);
  m.delEntity(M, 'cust'); assert.ok(!M.dflows[0].cm.some(c => c.ep.e === 'cust'), 'the component goes'); assert.ok(!M.dflows[0].st.some(x => x.a === c1.id), 'with its streams'); assert.strictEqual(m.validate(M), null);
  m.delSystem(M, s.id); assert.ok(!M.dflows[0].cm.some(c => c.ep.s), 'a deleted source takes its components'); assert.deepStrictEqual(M.dflows[0].tr[0].in, []); assert.strictEqual(m.validate(M), null);
  // deleting inside the flow
  ({ M, df, c1, c2, t } = flowModel()); LIN.delComponent(M, df, c1.id); assert.ok(!df.st.some(x => x.a === c1.id || x.b === c1.id)); LIN.delTransformation(df, t.id); assert.strictEqual(df.st.length, 0); assert.strictEqual(m.validate(M), null);
  LIN.delDataFlow(M, df.id); assert.strictEqual(M.dflows, undefined);
}

// ---- git storage: one file per data flow and rule, registration in model.json, entity facts in the entity files
{
  const { M, t, df } = flowModel(), r = LIN.addRule(M, { n: 'Upsert', type: 'update', x: 'merge' });
  LIN.register(M, 'L', 'src', 'd', { s: M.systems[0].id }); m.ent(M, 'cust').lin = { freq: 'Daily', rules: [{ r: r.id }] }; t.rules = [{ r: r.id }];
  const files = REPO.toFiles(M); assert.ok(files.has(`dflows/${df.id}.json`) && files.has(`dmrules/${r.id}.json`) && JSON.parse(files.get('model.json')).dmp.length === 1);
  assert.deepStrictEqual(REPO.describe(`dflows/${df.id}.json`), { kind: 'data flow', id: df.id }); assert.deepStrictEqual(REPO.describe(`dmrules/${r.id}.json`), { kind: 'transfer details rule', id: r.id }); assert.ok(REPO.isManaged(`dflows/x.json`) && REPO.isManaged(`dmrules/x.json`));
  const back = REPO.fromFiles(files); assert.deepStrictEqual(back.model.dflows, M.dflows); assert.deepStrictEqual(back.model.dmrules, M.dmrules); assert.deepStrictEqual(back.model.dmp, M.dmp); assert.deepStrictEqual(m.ent(back.model, 'cust').lin, M.e.find(e => e.id === 'cust').lin);
  assert.deepStrictEqual([...REPO.toFiles(back.model)].map(([k, v]) => k + v).sort(), [...files].map(([k, v]) => k + v).sort(), 'stable');
  const S = { v: 2, e: ['a', 'b'].map(id => ({ id, n: id.toUpperCase(), x: 0, y: 0, a: [{ id: id + '1', n: 'id', t: 'INTEGER', pk: true }] })), r: [] }, sf = LIN.addDataFlow(S, { n: 'F' }); LIN.addComponent(S, sf, { e: 'a' }, 0, 0); LIN.addComponent(S, sf, { e: 'b' }, 0, 0);
  const g = REPO.toFiles(S); g.delete('entities/b.json'); const gone = REPO.fromFiles(g); assert.deepStrictEqual(gone.model.dflows[0].cm.map(c => c.ep.e), ['a'], 'a component whose table was deleted on the other side is dropped');
  const x = new Map(files); x.set('dflows/zz.json', JSON.stringify({ id: 'zz', n: 'Evil', tr: [], cm: [{ id: 'c', ep: { e: 'cust', a: 'x' }, x: 0, y: 0 }], st: [] })); assert.throws(() => REPO.fromFiles(x), /inconsistent/);
  const y = new Map(files); y.set('dmrules/zz.json', JSON.stringify({ id: 'zz', n: 'E', type: 'sql', x: '1' })); assert.throws(() => REPO.fromFiles(y), /inconsistent/);
  const z = new Map(files); z.set('dflows/zz.json', JSON.stringify({ id: 'other', n: 'x', tr: [], cm: [], st: [] })); assert.throws(() => REPO.fromFiles(z), /id inside the file/);
  // an old repository (no lineage files for the new kinds) opens and registers what its mappings use
  const old = sample(), sys = LIN.addSystem(old, { n: 'CRM', kind: 'database' }); LIN.addFlow(old, { s: sys.id, t: 'a', c: 'b' }, { e: 'cust' }); delete old.dmp;
  const f = REPO.toFiles(old); assert.strictEqual(REPO.fromFiles(f).model.dmp[0].src.d[0].s, sys.id);
}

// ---- output: escaped everywhere, code in <pre>, cycles are safe
{
  const { M, t, df, c3 } = flowModel(); LIN.setIO(M, df, t, 'out', [{ e: 'ord', a: 'ordpk' }]);
  const r = LIN.addRule(M, { n: '<b>R</b>', type: 'archive', x: '<script>alert(1)</script>' }); m.ent(M, 'cust').lin = { freq: '"><img src=x onerror=1>', rules: [{ r: r.id }] };
  t.n = '<svg onload=alert(2)>'; t.type = '"><i>'; t.biz = '<u>x</u>'; t.code = 'select \'<a>\' from t'; df.n = '</title><script>1</script>'; m.ent(M, 'ord').n = '<img src=y onerror=2>';
  LIN.connectStream(M, df, c3.id, df.cm[0].id); // a cycle: customer -> T -> order -> customer
  assert.strictEqual(m.validate(M), null);
  const svg = DFL.svg(M, df, { selected: new Set([t.id]) });
  assert.ok(svg.startsWith('<svg xmlns') && !/<(script|img|i|u)\b/.test(svg) && !/<svg onload/.test(svg.slice(5)), 'no markup from names');
  assert.strictEqual((svg.match(/data-st="/g) || []).length, df.st.length); assert.strictEqual((svg.match(/<g data-id="/g) || []).length, df.cm.length + df.tr.length); assert.ok(svg.includes('class="ln sel"') === false && svg.includes('sel"'), 'the selection is drawn');
  const html = RP.buildReport(M, {}); assert.ok(html.includes('Data Flow') && !/<(script|img|svg)\b/.test(html.replace(/<script[^>]*>\s*<\/script>/g, '').replace(/<svg[^]*?<\/svg>/g, '')), 'the single-page report escapes everything');
  const doc = RP.buildDoc(M, { props: RP.ALL_PROPS }); const lin = doc.sections.find(s => s.id === 'lin'); assert.ok(lin && lin.items[0].blocks.some(b => b.table && /Data Flow/.test(b.table.title) && b.table.rows.some(row => row.some(c => c && c.pre === "select '<a>' from t"))), 'code is a <pre> cell');
  assert.ok(lin.items[0].blocks.some(b => b.table && b.table.title === 'Transfer Details Rules'));
  const ents = doc.sections.find(s => s.id === 'ents').items.find(i => i.id === 'cust'); assert.ok(ents.blocks.some(b => b.table && /Transfer Details Rules/.test(b.table.title)) && ents.blocks.some(b => b.table && /Data Sourcing/.test(b.table.title)));
  const site = RP.buildSite(M, { props: RP.ALL_PROPS }); assert.ok(![...Object.values(site.files || site)].some(v => typeof v === 'string' && /<script>alert\(1\)<\/script>|<img src=x onerror=1>/.test(v)), 'the site escapes too');
  assert.ok(!RP.buildDoc(sample(), {}).sections.some(s => s.id === 'lin'), 'no lineage, no section');
}

// ---- macros
{
  const r = MACRO.run(`
    const f = tools.addDataFlow(model, { n: 'F' }), c = tools.addComponent(model, f, { e: model.e[0].id }, 10, 10), t = tools.addTransformation(model, f, { x: 200, y: 10 });
    tools.connectStream(model, f, c.id, t.id); tools.setIO(model, f, t, 'in', [{ e: model.e[0].id, a: model.e[0].a[0].id }]);
    tools.addRule(model, { n: 'Keep', type: 'archive', x: 'seven years' }); print(f.tr.length, f.st.length, model.dmrules.length);
  `, sample());
  assert.deepStrictEqual(r.log, ['1 1 1']); assert.strictEqual(m.validate(r.model), null);
}
console.log('dataflow ok');
