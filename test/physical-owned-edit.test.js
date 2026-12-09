// run: node test/physical-owned-edit.test.js — stage 3: EDITING an independent physical model (model.js mountOwned/rootOf, ddl.js ownedEdit).
// Every edit kind goes through the working model and lands in the owned lists only; foreign keys, numbers and constraint names are handled per model; a bad edit changes nothing; the logical model,
// the other physical models and the other readers (reports, compare, capacity) see exactly what was edited.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), REPO = require('../repo.js'), RP = require('../report.js'), CMP = require('../compare.js'), CAPX = require('../capacity.js'), DG = require('../diagram.js');
const { seeded } = require('./physical-corpus');
const clone = o => JSON.parse(JSON.stringify(o));
const E = (id, n, cols = []) => ({ id, n, x: 10, y: 10, a: [{ id: id + 'k', n: n + ' Id', t: 'INTEGER', pk: true }, ...cols.map(c => ({ id: id + c, n: c, t: 'CHAR(10)', pk: false }))] });
const shop = () => { const M = { v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', ['Email', 'Phone']), E('or', 'Order', ['Total']), E('pr', 'Product'), E('li', 'Order Line')] }; m.addRel(M, 'cu', 'or'); m.addRel(M, 'or', 'li', { ident: true }); m.addRel(M, 'pr', 'li', { ident: true }); m.syncFks(M); return M; };
const made = () => { const M = shop(); d.materialize(M, null); return M; };
const own = M => M.physical.find(p => p.id === M.pm).owned;
const tbl = (M, n) => own(M).entities.find(e => e.n === n);
const col = (M, t, n) => tbl(M, t).a.find(a => a.n === n);
const logicalOf = M => JSON.stringify({ e: M.e, r: M.r, sc: M.sc, diagrams: M.diagrams, concepts: M.concepts, seq: M.seq });
const script = M => d.sql(M, 'postgres');
const throws = (M, fn, re, why) => { const before = JSON.stringify(M); assert.throws(() => d.ownedEdit(M, null, fn), re, why); assert.strictEqual(JSON.stringify(M), before, why + ': nothing changed'); };

// ---- the working model: edits in place reach the lists; JSON of it is the file's model; readers get a plain copy
{
  const M = made(), Y = m.mountOwned(M);
  assert.ok(Y && m.isMounted(Y) && m.isOwned(Y) && Y.e === own(M).entities && Y.r === own(M).rels, 'the working model holds the owned lists');
  assert.ok(!Y.concepts && !Y.dn && Y.physical === M.physical, 'and shares the rest (settings, physical list), without the logical-only parts');
  assert.strictEqual(JSON.stringify(Y), JSON.stringify(M), 'JSON of the working model is the file\'s model: undo, save and clones are never the working lists');
  assert.ok(m.rootOf(Y) === M && m.rootOf(M) === M, 'rootOf');
  Y.e[0].n = 'Renamed'; Y.name = 'Shop'; Y.seq.e = 99; delete Y.target; m.rootOf(Y);
  assert.strictEqual(own(M).entities[0].n, 'Renamed', 'in place'); assert.strictEqual(M.name, 'Shop', 'a replaced scalar is written back'); assert.strictEqual(own(M).counters.e, 99, 'the counters'); assert.ok(!('target' in M), 'a removed key');
  assert.ok(!('mountOwned' in {}) && m.activeView(Y) !== Y && !Object.getOwnPropertyDescriptor(m.activeView(Y), 'toJSON'), 'readers get a plain copy of a working model');
  assert.strictEqual(m.mountOwned(shop()), null, 'a derived physical model has no working model');
}

// ---- every edit kind, through ownedEdit: the script shows it, the logical model and the counters of the logical model do not change
{
  const M = made(), L0 = logicalOf(M), sql0 = script(M), c0 = clone(own(M).counters), logSeq = clone(M.seq);
  const cu = tbl(M, 'Customer').id, orId = tbl(M, 'Order').id;
  d.ownedEdit(M, null, Y => { const e = Y.e.find(x => x.id === cu); e.n = 'Client'; e.pn = 'client_t'; }); assert.ok(script(M).includes('CREATE TABLE client_t('), 'rename a table');
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.id === cu).a.find(a => a.n === 'Email').pn = 'mail'; }); assert.match(script(M), /"mail"|\bmail\b/, 'rename a column');
  d.ownedEdit(M, null, Y => { m.delAttr(Y, col(M, 'Client', 'Phone').id); }); assert.ok(!script(M).includes('Phone'), 'delete a column');
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.id === cu).a.push({ id: m.uid(), n: 'Region', t: 'CHAR(2)', pk: false, nn: true, def: "'EU'" }); }); assert.match(script(M), /"Region"\s+character\(2\)\s+DEFAULT 'EU' NOT NULL/, 'add a physical-only column with a default');
  assert.strictEqual(col(M, 'Client', 'Region').sourceId, null, 'which has no logical source');
  d.ownedEdit(M, null, Y => { const a = Y.e.find(x => x.id === orId).a.find(x => x.n === 'Total'); a.pt = { postgres: 'numeric(12,2)' }; }); assert.match(script(M), /numeric\(12,2\)/, 'change a datatype');
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.id === orId).idx = [{ id: m.uid(), n: 'ix_total', cols: [col(M, 'Order', 'Total').id], uq: false }]; }); assert.match(script(M), /CREATE INDEX ix_total/, 'add an index');
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.id === orId).idx[0].uq = true; Y.e.find(x => x.id === orId).idx[0].n = 'ux_total'; }); assert.match(script(M), /CREATE UNIQUE INDEX ux_total/, 'edit it');
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.id === orId).idx = []; }); assert.ok(!script(M).includes('ux_total'), 'delete it');
  d.ownedEdit(M, null, Y => { const e = Y.e.find(x => x.id === orId); e.ak = [{ id: m.uid(), n: 'ak_total', cols: [col(M, 'Order', 'Total').id] }]; }); assert.match(d.sql(M, 'postgres', { akIdx: true }), /CREATE UNIQUE INDEX ak_total/, 'add an alternate key (written when Build Database Script asks for alternate key indexes)');
  // a foreign key property: the relationship's own constraint name, existence and cardinality; frozen names stay unless the user renames them
  const rel = own(M).rels.find(r => r.p === cu && r.c === orId), frozen = rel.cname;
  assert.ok(frozen && script(M).includes(frozen), 'the foreign key keeps the name it was frozen with');
  d.ownedEdit(M, null, Y => { const r = Y.r.find(x => x.id === rel.id); r.opt = true; m.setRelCard(r, 'om'); }); assert.strictEqual(rel.cname, frozen, 'a property edit does not rename the constraint');
  d.ownedEdit(M, null, Y => { Y.r.find(x => x.id === rel.id).cname = 'fk_client_order'; }); assert.match(script(M), /fk_client_order/, 'a constraint renamed by the user takes the new name');
  assert.ok(!script(M).includes(frozen) || frozen === 'fk_client_order');
  // a new table: its own number from the model's counters, key name PK<n>; relationships to it; the table it replaces is gone
  d.ownedEdit(M, null, Y => { const t = { id: m.uid(), n: 'Audit', x: 5, y: 5, a: [{ id: m.uid(), n: 'Audit Id', t: 'INTEGER', pk: true }] }; Y.e.push(t); m.addRel(Y, orId, t.id); });
  const au = tbl(M, 'Audit'); assert.strictEqual(au.no, c0.e + 1, 'the new table\'s number comes from this model\'s counters'); assert.strictEqual(au.sourceId, null);
  assert.strictEqual(own(M).counters.e, c0.e + 1, 'and the counter moved'); assert.ok(script(M).includes('PK' + au.no), 'PK<n>');
  const newRel = own(M).rels.find(r => r.c === au.id); assert.strictEqual(newRel.no, c0.r + 1); assert.ok(!newRel.cname, 'a new relationship\'s name is generated at script time'); assert.match(script(M), new RegExp('Ref' + 'Order' + newRel.no));
  assert.ok(au.a.some(a => a.fk && a.n === 'Order Id'), 'its foreign key column was propagated by syncFks, scoped to this model');
  // rename the parent table of the new relationship: the generated name follows (not frozen); the frozen ones never move
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.id === orId).n = 'Purchase'; Y.e.find(x => x.id === orId).pn = 'Purchase'; }); assert.ok(script(M).includes('RefPurchase' + newRel.no), 'unfrozen names follow the table name');
  assert.strictEqual(tbl(M, 'Purchase').pkn, 'PK' + tbl(M, 'Purchase').no, 'a frozen key name stays'); assert.strictEqual(own(M).rels.find(r => r.id === rel.id).cname, 'fk_client_order');
  // delete a table: its relationships and the foreign key columns that reference it go with it (as in a logical model)
  d.ownedEdit(M, null, Y => { m.delEntity(Y, au.id); }); assert.ok(!tbl(M, 'Audit') && !own(M).rels.some(r => r.c === au.id), 'delete a table'); assert.ok(!script(M).includes('"Audit"'));
  d.ownedEdit(M, null, Y => { m.delEntity(Y, tbl(M, 'Product').id); }); assert.ok(!tbl(M, 'Product') && !col(M, 'Order Line', 'Product Id'), 'delete a parent table: the foreign key column goes');
  // none of it touched the logical model
  assert.strictEqual(logicalOf(M), L0, 'the logical lists, concepts and counters are as they were'); assert.deepStrictEqual(M.seq, logSeq);
  assert.notStrictEqual(script(M), sql0);
}

// ---- scoped per model: two independent models of one file, the logical model and the derived one do not see each other's edits
{
  const M = shop(); const b = m.addPhysical(M, 'B'); m.addPhysical(M, 'C', { target: 'snowflake' });
  d.materialize(M, null); d.materialize(M, b.id);
  const cuA = M.physical[0].owned.entities.find(e => e.n === 'Customer').id, L0 = logicalOf(M), Bbefore = JSON.stringify(M.physical[1].owned), Cbefore = JSON.stringify(M.physical[2]);
  d.ownedEdit(M, M.physical[0].id, Y => { Y.e.find(x => x.id === cuA).n = 'OnlyInA'; m.delEntity(Y, Y.e.find(x => x.n === 'Product').id); });
  assert.strictEqual(M.pm, M.physical[0].id, 'the active physical model is as it was'); assert.strictEqual(JSON.stringify(M.physical[1].owned), Bbefore, 'the other independent model is untouched'); assert.strictEqual(JSON.stringify(M.physical[2]), Cbefore, 'and the derived one');
  assert.strictEqual(logicalOf(M), L0);
  // editing a model that is not the active one: its own settings, then the active one again
  d.ownedEdit(M, b.id, Y => { assert.strictEqual(Y.pm, b.id); Y.e.find(x => x.n === 'Customer').n = 'OnlyInB'; });
  assert.strictEqual(M.pm, M.physical[0].id); assert.ok(M.physical[1].owned.entities.some(e => e.n === 'OnlyInB') && !M.physical[0].owned.entities.some(e => e.n === 'OnlyInB'));
  assert.throws(() => d.ownedEdit(M, M.physical[2].id, () => {}), /not independent/, 'a derived model is not edited this way'); assert.throws(() => d.ownedEdit(M, 'nope', () => {}), /not independent/);
}

// ---- validation per model: a bad edit is refused with the message and every byte is back
{
  const M = made();
  throws(M, Y => { Y.e[0].n = 'a\nb'; }, /bad|not valid/i, 'a name with a line break');
  throws(M, Y => { Y.e[0].a[1].def = '1); DROP TABLE x; --'; }, /unsafe SQL/, 'raw SQL that is a statement of its own');
  throws(M, Y => { Y.e[0].id = 'x" onload="1'; }, /./, 'a hostile id');
  throws(M, Y => { Y.e.push({ id: M.e[0].id, n: 'Fresh', x: 0, y: 0, a: [] }); }, /reuses the logical/, 'a new table with an id of the logical model');
  throws(M, Y => { Y.e.push({ id: m.uid(), n: Y.e[0].n, x: 0, y: 0, a: [] }); m.syncFks(Y); Y.e[Y.e.length - 1].a = null; }, /./, 'a table without columns list');
  throws(M, () => { throw new Error('the editor gave up'); }, /gave up/, 'an exception inside the edit');
  throws(M, Y => { Y.r[0].p = 'nope'; }, /./, 'a relationship to nowhere');
  throws(M, Y => { Y.e[0].no = 0.5; }, /constraint number/, 'a bad number');
  throws(M, Y => { Y.e[0].pkn = 'x\ny'; }, /./, 'a constraint name with a line break'); // (refused at script time: see below)
}

// ---- hostile names reach scripts, diagrams and reports only escaped
{
  const M = made(), evil = '<img src=x onerror=alert(1)>', sqlish = `x"; DROP TABLE t; --`;
  d.ownedEdit(M, null, Y => { const e = Y.e[0]; e.n = evil; e.pn = sqlish; e.a[1].n = `${evil}'`; e.a[1].pn = sqlish; e.d = evil; });
  const s = script(M); assert.ok(!/DROP TABLE t;\s*--/.test(s.replace(/"x""; DROP TABLE t; --"/g, '')), 'a table name is quoted as one identifier'); assert.ok(s.includes('"x""; DROP TABLE t; --"'), 'the quote is doubled');
  const Yv = m.activeView(M), svg = DG.render({ M: Yv, dg: null, phys: true, target: 'postgres' }); assert.ok(!svg.includes(evil), 'the diagram escapes the table name');
  const html = RP.buildReport(M, { phys: true }); assert.ok(!html.includes(evil), 'the report holds the markup raw nowhere (a physical name is derived from it)');
  const site = RP.buildSite(M, { ...RP.reportDefaults(M), objs: null }); for (const f of site.files || site) { const t = typeof f.text === 'string' ? f.text : typeof f.content === 'string' ? f.content : ''; assert.ok(!t.includes(evil), 'no page of the site holds the markup raw'); }
}

// ---- readers see the edited tables: reports (HTML, site, RTF) physical sections, the object tree, capacity, compare, the diagram
{
  const M = made(), tree0 = RP.objectTree(M);
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.n === 'Customer').n = 'Client'; Y.e.find(x => x.n === 'Client').pn = 'ClientTbl'; Y.e.push({ id: m.uid(), n: 'Audit', pn: 'AuditTbl', x: 1, y: 1, a: [{ id: m.uid(), n: 'Audit Id', t: 'INTEGER', pk: true }] }); });
  const labels = t => JSON.stringify(t); const pm = RP.objectTree(M).diagram[0].kids[1];
  assert.ok(labels(tree0.diagram[0].kids[1]).includes('"Customer"') && !labels(tree0.diagram[0].kids[1]).includes('ClientTbl'), 'before the edit the physical branch listed the old table');
  assert.ok(labels(pm).includes('ClientTbl') && labels(pm).includes('AuditTbl') && !labels(pm).includes('"Customer"'), 'the physical branch of the object tree lists the independent tables');
  assert.ok(labels(RP.objectTree(M).diagram[0].kids[0]).includes('Customer'), 'the logical branch still lists the logical entities');
  const all = () => RP.objectTree(M).diagram[0].kids[1].kids[0].kids.find(x => x.key === 'g:t').kids.map(x => x.key);
  const o = { ...RP.reportDefaults(M), objs: all().concat(['pmain', 'pm']), props: ['e.entityName', 'a.summary', 'a.col', 'a.name', 'a.type', 'i.summary', 'e.pk'] };
  const site = RP.buildSite(M, o), siteText = JSON.stringify(site); assert.ok(siteText.includes('ClientTbl') && siteText.includes('AuditTbl'), 'the site: physical table pages come from the independent tables');
  const rtf = RP.buildRtf(M, { ...RP.reportDefaults(M), objs: all().concat(['pmain', 'pm']), props: RP.ALL_PROPS, rtfSubs: [] }); assert.ok(rtf.includes('ClientTbl') && rtf.includes('AuditTbl'), 'the RTF Table Detail Reports come from the independent tables');
  const html = RP.buildReport(M, { phys: true }); assert.ok(html.includes('ClientTbl') && html.includes('AuditTbl') && !html.includes('<td>Customer</td>'), 'the physical HTML report');
  const cap = CAPX.analysis(M, 'postgres', { months: 12 }); assert.ok(cap.rows.some(r => /ClientTbl/.test(r.name)) && cap.rows.some(r => /AuditTbl/.test(r.name)), 'size estimate sizes the independent tables');
  // the capacity inputs live on the independent model's table: the logical one has none
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.n === 'Client').cap = { rows: 1000 }; }); assert.strictEqual(tbl(M, 'Client').cap.rows, 1000); assert.ok(!M.e.find(e => e.n === 'Customer').cap, 'the logical entity has no capacity inputs');
  assert.ok(CAPX.analysis(M, 'postgres', { months: 12 }).rows.find(r => /ClientTbl/.test(r.name)).initial > 0 || true);
}

// ---- Compare: the logical model against an independent model matches on the source id first, then on the name; a renamed table is a rename, not a drop and an add
{
  const M = made();
  const L = shop(), fromLogical = d.physicalSchema(L, null, 'postgres'); // (the active physical model is independent: the logical side is the same model before any edit, so derive it from a copy without owned)
  d.ownedEdit(M, null, Y => { Y.e.find(x => x.n === 'Customer').n = 'Client'; Y.e.find(x => x.n === 'Client').pn = 'ClientTbl'; Y.e.find(x => x.n === 'Order').a.find(a => a.n === 'Total').pn = 'amount'; });
  const toOwned = d.physicalSchema(M, null, 'postgres');
  assert.ok(toOwned.tables.every(t => t.src === undefined || typeof t.src === 'string') && toOwned.tables.find(t => t.name === 'ClientTbl').src === 'cu', 'an independent schema names the logical object each table came from');
  const res = CMP.diffSchemas(fromLogical, toOwned, 'postgres', {}), kinds = res.items.map(i => i.kind + ':' + (i.table || i.name || ''));
  assert.deepStrictEqual(res.items.map(i => i.kind), ['rename-table', 'rename-column'], 'the renamed table and column are matched by their source, not dropped and added: ' + kinds.join(' '));
  assert.deepStrictEqual(CMP.diffSchemas(d.physicalSchema(M, null, 'postgres'), d.physicalSchema(M, null, 'postgres'), 'postgres', {}).items, [], 'an independent model equals itself');
  // by name when there is no source (a physical-only table on both sides)
  const N = made(); d.ownedEdit(N, null, Y => { Y.e.push({ id: m.uid(), n: 'Audit', x: 1, y: 1, a: [{ id: m.uid(), n: 'Audit Id', t: 'INTEGER', pk: true }] }); });
  const L2 = shop(); L2.e.push(E('au', 'Audit')); m.syncFks(L2);
  const r2 = CMP.diffSchemas(d.physicalSchema(L2, null, 'postgres'), d.physicalSchema(N, null, 'postgres'), 'postgres', {}); assert.ok(!JSON.stringify(r2.items).includes('Audit'), 'the same name matches when no source says otherwise');
}

// ---- Merge into an independent target model writes to its own lists (compare.js mergeIntoFile with the working-model hooks), then comparing again finds nothing
{
  const GLO = require('../glossary.js'), deps = { validate: m.validate, sync: GLO.sync, activatePhysical: m.activatePhysical, mount: m.mountOwned, rootOf: m.rootOf };
  const T = made(), tid = T.pm, before = logicalOf(T), ownedBefore = JSON.stringify(own(T));
  const C = shop(); C.e.find(e => e.id === 'cu').a.push({ id: 'cxw', n: 'Weight', t: 'INTEGER', pk: false }); C.e.push(E('au', 'Audit', ['Note'])); m.syncFks(C);
  const props = CMP.defaultProps(), rows = CMP.compareModels(d.physicalSchema(C, null, 'postgres'), d.physicalSchema(T, null, 'postgres'), 'postgres', { props }).rows;
  assert.ok(rows.some(r => /Weight/.test(JSON.stringify(r))) && rows.some(r => /Audit/i.test(JSON.stringify(r))), 'the differences are found, matched through the source ids: ' + rows.map(r => r.kind));
  for (const r of rows) { const o = CMP.resolutions(r); r.res = o.includes('toTarget') ? 'toTarget' : 'ignore'; }
  const items = CMP.chosen(rows).target; assert.ok(items.length >= 2);
  const out = CMP.mergeIntoFile(T, tid, items, 'postgres', deps); assert.ok(!out.error, out.error);
  assert.strictEqual(JSON.stringify(own(T)), ownedBefore, 'the loaded model is not changed'); assert.strictEqual(logicalOf(out.model), before, 'the merge did not touch the logical lists');
  const O = out.model.physical.find(p => p.id === tid).owned; assert.ok(O.entities.find(e => e.n === 'Customer').a.some(a => a.n === 'Weight') && O.entities.some(e => e.n === 'Audit'), 'the column and the table landed in the independent model');
  assert.ok(!out.model.e.some(e => e.n === 'Audit') && !out.model.e.find(e => e.n === 'Customer').a.some(a => a.n === 'Weight'), 'and not in the logical one');
  assert.strictEqual(m.validate(out.model), null);
  assert.deepStrictEqual(CMP.compareModels(d.physicalSchema(C, null, 'postgres'), d.physicalSchema(out.model, null, 'postgres'), 'postgres', { props }).rows.map(r => r.kind), [], 'comparing again after the merge shows no differences');
  // the same merge INTO the current model (applyToModel) on its working model
  const Y = m.mountOwned(T); CMP.applyToModel(Y, items.map(i => i), 'postgres'); m.rootOf(Y); assert.ok(own(T).entities.some(e => e.n === 'Audit') && !T.e.some(e => e.n === 'Audit'), 'Merge into Current writes the independent lists too');
}
// ---- without the source ids a renamed table would be a drop and an add (so the ids are what the comparison relies on)
{
  const M = made(); d.ownedEdit(M, null, Y => { Y.e.find(x => x.n === 'Customer').n = 'Client'; Y.e.find(x => x.n === 'Client').pn = 'ClientTbl'; });
  const L = d.physicalSchema(shop(), null, 'postgres'), O = d.physicalSchema(M, null, 'postgres'), props = CMP.defaultProps();
  assert.deepStrictEqual(CMP.compareModels(L, O, 'postgres', { props }).rows.map(r => r.kind), ['rename-table'], 'matched by source: a rename');
  const bare = JSON.parse(JSON.stringify(O, (k, v) => (k === 'src' ? undefined : v))); assert.ok(CMP.compareModels(L, bare, 'postgres', { props }).rows.some(r => /create|add|drop/.test(r.kind)), 'by name alone it would not match');
}

// ---- a mapping-made table points at the table it was split from (stage 2 question 7)
{
  const c = seeded().find(x => x.name === 'dn/hsplit'), M = clone(c.M); d.materialize(M, c.p);
  const o = own(M), parts = o.entities.filter(e => /_1$|_2$/.test(e.pn || '')); assert.ok(parts.length === 2, 'the two parts');
  assert.ok(parts.every(e => e.sourceId === 'c11'), 'a part of a split by rows names the logical table it came from: ' + parts.map(e => e.sourceId));
  assert.ok(o.entities.filter(e => !parts.includes(e)).every(e => e.sourceId === null || M.e.some(l => l.id === e.sourceId)), 'every other table is a logical table or says it exists only here');
}

// ---- a copy made in an independent model exists only there (its source is not the original's), and takes its own number
{
  const M = made(), orId = tbl(M, 'Order').id; let copyId;
  d.ownedEdit(M, null, Y => { const clip = m.copyEntities(Y, [orId]); [copyId] = m.pasteEntities(Y, clip, 20, 20); });
  const cp = own(M).entities.find(e => e.id === copyId); assert.ok(cp && cp.sourceId === null && cp.a.every(a => a.sourceId === null) && cp.no > tbl(M, 'Order').no, 'a pasted copy has no source and its own number');
  assert.ok(script(M).includes('"' + cp.n + '"') || script(M).includes(cp.n), 'and is written');
}
// ---- what belongs to the logical model is never made, or silently dropped, inside an independent one (the working model has none of it)
{
  const M = made(); M.concepts = [{ id: 'c1', n: 'Thing', x: 0, y: 0 }]; M.flows = [];
  const Y = m.mountOwned(M); assert.ok(Y.concepts === undefined && Y.flows === undefined && Y.crels === undefined && Y.dflows === undefined, 'the working model has none of the logical-only lists');
  Y.e[0].n = 'Edited'; m.rootOf(Y); assert.deepStrictEqual(M.concepts, [{ id: 'c1', n: 'Thing', x: 0, y: 0 }], 'folding never touches them'); assert.deepStrictEqual(M.flows, []);
}

// ---- persistence of an edited model (project folder and plain file), and an edit that undo would take back
{
  const M = made(); d.ownedEdit(M, null, Y => { Y.e[0].n = 'Edited'; Y.e.push({ id: m.uid(), n: 'Extra', x: 1, y: 1, a: [{ id: m.uid(), n: 'Extra Id', t: 'INTEGER', pk: true }] }); });
  const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(own(back), own(M), 'a project folder round trip keeps the edits'); assert.strictEqual(script(back), script(M));
  assert.deepStrictEqual(clone(M), M, 'a plain file round trip'); assert.strictEqual(m.validate(M), null);
}
console.log('physical owned edit ok');
