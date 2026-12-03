// run: node test/physical-owned.test.js — an INDEPENDENT physical model (model.js withOwned, ddl.js materialize) reads exactly like the derived one it was made from:
// the corpus of test/physical-accessor.test.js, every platform, DDL byte for byte; then the readers (schema, diagram, report, capacity, Where Used, compare), persistence and hostile files.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), REPO = require('../repo.js');
const DG = require('../diagram.js'), RP = require('../report.js'), CAPX = require('../capacity.js'), USE = require('../usage.js'), CMP = require('../compare.js');
const { seeded } = require('./physical-corpus');
const clone = o => JSON.parse(JSON.stringify(o));
const noKeys = x => JSON.parse(JSON.stringify(x, (k, v) => (k === 'key' || k === 'src' ? undefined : v))); // a schema's table / column keys are model ids: the independent model has its own (and src names the logical one it came from: compare.js matches on it)
const cases = seeded();
const independent = c => { const O = clone(c.M); d.materialize(O, c.p); return O; };
let n = 0;
for (const c of cases) {
  const O = independent(c), p = c.p, entry = (O.physical || []).find(x => x.id === (p || O.pm));
  assert.ok(entry && entry.owned, c.name + ': the entry is independent');
  assert.strictEqual(m.validate(O), null, c.name + ': an independent model validates');
  for (const t of d.DIALECTS) {
    assert.strictEqual(d.emit(d.physicalSchema(O, p, t), t), d.emit(d.physicalSchema(c.M, p, t), t), `${c.name} | ${t}: the script is the derived one, byte for byte`);
    assert.deepStrictEqual(noKeys(d.physicalSchema(O, p, t)), noKeys(d.physicalSchema(c.M, p, t)), `${c.name} | ${t}: the schema is the derived one`);
    n++;
  }
  // its own identity: no id of the logical model, and each object says what it came from
  const lg = new Set([...c.M.e.flatMap(e => [e.id, ...e.a.map(a => a.id)]), ...c.M.r.map(r => r.id)]), o = entry.owned;
  for (const e of o.entities) { assert.ok(!lg.has(e.id), c.name + ': a new table id'); for (const a of e.a) assert.ok(!lg.has(a.id) && a.sourceId !== undefined, c.name + ': a new column id with a source'); assert.ok(Number.isInteger(e.no) && e.pkn, c.name + ': literal number and key name'); }
  for (const r of o.rels) assert.ok(!lg.has(r.id) && Number.isInteger(r.no) && r.cname, c.name + ': a relationship with its own id, number and constraint name');
  assert.ok(!('dn' in entry) && (p ? true : !('dn' in O)), c.name + ': the mappings are baked in');
}

// ---- the readers, derived vs independent. The two are compared with ids renamed pairwise (the independent model has its own), on the models without a non-specific relationship:
// a derived physical diagram draws that relationship as a line, an independent model has the junction table the script has always written (checked on its own below).
const flat = Y => [...Y.e, ...Y.e.flatMap(e => e.a), ...Y.r, ...(Y.views || []), ...(Y.vr || []), ...(Y.sc || [])];
const sameIds = (text, Yd, Yo) => { const a = flat(Yd), b = flat(Yo); assert.strictEqual(a.length, b.length, 'the same objects'); let s = text; b.forEach((o, i) => { s = s.split(o.id).join(a[i].id); }); return s; };
const activated = (M, p) => { const X = clone(M); if (p) m.activatePhysical(X, p); return X; }; // the model as the app holds it: the logical lists, p the active physical model
let nr = 0;
for (const c of cases) {
  const O = independent(c), p = c.p, V = m.physicalView(c.M, p || c.M.pm), hasNM = V.r.some(r => r.card === 'N:M');
  const Ma = activated(c.M, p), Oa = activated(O, p), Yd = d.physicalModel(Ma).M, Yo = d.physicalModel(Oa).M;
  assert.notStrictEqual(Yo, Oa, c.name + ': the accessor hands the readers the independent lists');
  assert.strictEqual(m.validate(Oa), null);
  if (hasNM) { // the junction table is a table of the independent model, with two relationships to its parents
    const nm = V.r.filter(r => r.card === 'N:M').length;
    assert.ok(!Yo.r.some(r => r.card === 'N:M') && Yo.e.length === Yd.e.length + nm && Yo.r.length === Yd.r.length + nm, c.name + ': a junction table in place of each non-specific relationship'); continue;
  }
  const tgt = Yd.target || 'postgres', ctx = (Y, o = {}) => ({ M: Y, dg: null, phys: true, target: tgt, ...o });
  assert.strictEqual(DG.render(ctx(Yo)).length > 0 && sameIds(DG.render(ctx(Yo)), Yd, Yo), DG.render(ctx(Yd)), c.name + ': the physical diagram');
  for (const g of Yd.diagrams || []) { const go = (Yo.diagrams || []).find(x => x.id === g.id); assert.ok(go, c.name + ': the sub model is there'); assert.strictEqual(sameIds(DG.render(ctx(Yo, { dg: go })), Yd, Yo), DG.render(ctx(Yd, { dg: g })), c.name + ': the sub model diagram ' + g.n); }
  // (a derived physical report draws the LOGICAL tables whatever the Denormalization Mappings say; an independent model's draws its own, so only a model without mappings is comparable)
  // (the independent model's physical report leaves out what is the logical model's: the conceptual model and the data flows, m.OWN_LOGICAL; the derived one prints them)
  const Mx = clone(Ma); for (const k of m.OWN_LOGICAL) delete Mx[k];
  if (!(V.dn || []).length) assert.strictEqual(sameIds(RP.buildReport(Oa, { phys: true }), Yd, Yo), RP.buildReport(Mx, { phys: true }), c.name + ': the physical report');
  else assert.ok(RP.buildReport(Oa, { phys: true }).includes(Yo.e[0].id), c.name + ': the report draws the independent tables');
  for (const t of d.DIALECTS.slice(0, 3)) { // (capacity planning and comparison each build a script: three platforms are enough)
    assert.deepStrictEqual(CAPX.analysis(Oa, t, { months: 12 }), CAPX.analysis(Ma, t, { months: 12 }), `${c.name} | ${t}: capacity rows`);
    assert.deepStrictEqual(CMP.diffSchemas(d.physicalSchema(Oa, null, t), d.physicalSchema(Ma, null, t), t, { compareViewSql: true }), CMP.diffSchemas(d.physicalSchema(Ma, null, t), d.physicalSchema(Ma, null, t), t, { compareViewSql: true }), `${c.name} | ${t}: compared with the derived one it is the same (as the derived one is with itself)`);
  }
  for (const e of Yo.e.slice(0, 3)) { const o = USE.whereUsed(Yo, e.id), x = USE.whereUsed(Yd, Yd.e[Yo.e.indexOf(e)].id), logicalOnly = u => !/^(concept|flow|mapping)$/.test(u.kind); // (concepts and lineage are the logical model's, and the mappings are baked in: an independent model has none)
    assert.deepStrictEqual([o.title, o.uses.filter(logicalOnly).map(u => u.kind + u.label)], [x.title, x.uses.filter(logicalOnly).map(u => u.kind + u.label)], c.name + ': Find Usages ' + e.n); }
  assert.deepStrictEqual(USE.threadRows(Oa), USE.threadRows(Ma), c.name + ': the golden thread across physical models');
  nr++;
}

// ---- persistence: the project folder (repo.js) and the plain file both keep an independent model, and old files open unchanged
for (const c of cases) {
  const O = independent(c), files = REPO.toFiles(O), back = REPO.fromFiles(files).model, id = c.p || O.pm;
  assert.deepStrictEqual(back.physical.find(x => x.id === id).owned, O.physical.find(x => x.id === id).owned, c.name + ': a project folder round trip keeps the lists and their order');
  for (const t of ['postgres', 'snowflake']) assert.strictEqual(d.emit(d.physicalSchema(back, c.p, t), t), d.emit(d.physicalSchema(c.M, c.p, t), t), c.name + ': and the script');
  assert.ok([...files.keys()].some(k => /^owned\//.test(k)) && !files.get('model.json').includes('"entities"'), c.name + ': its tables are files of their own, not part of model.json');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(O)), O, c.name + ': a plain JSON file round trip');
  const plain = c.M.physical ? REPO.toFiles(c.M) : null; if (plain) assert.ok(![...plain.keys()].some(k => /^owned\//.test(k)), 'a derived model writes no owned files');
}
{ const M = seeded()[0].M, O = clone(M); assert.ok(!('owned' in (O.physical || [{}])[0]), 'derived models have no owned lists'); assert.strictEqual(m.validate(O), null, 'an old file opens unchanged'); }

// ---- independence: the logical model's edits do not reach it; making it independent is explicit, once, and one undo step
{
  const c = cases.find(x => x.name === 'retail/Snowflake'), O = clone(c.M), snow = c.p, before = JSON.stringify(O);
  const sqlD = d.sql(O, 'snowflake'); // (the active one is Databricks: read the Snowflake one through the accessor)
  const S0 = d.emit(d.physicalSchema(O, snow, 'snowflake'), 'snowflake');
  d.materialize(O, snow);
  assert.notStrictEqual(JSON.stringify(O), before, 'materializing changes the model (one commit)');
  assert.throws(() => d.materialize(O, snow), /already independent/, 'once');
  assert.throws(() => d.materialize(O, 'nope'), /no physical model/);
  // edit the logical model in every way that reaches the derived one
  const L = O.e[0]; L.n = 'Renamed'; L.pn = 'RENAMED_T'; L.a.push({ id: 'zzzz9', n: 'Extra', t: 'CHAR(5)', pk: false }); O.e.splice(1, 1); O.r = O.r.filter(r => O.e.some(e => e.id === r.p) && O.e.some(e => e.id === r.c)); O.e.forEach(e => e.a = e.a.filter(a => !a.fk || O.r.some(r => r.id === a.fk.rel)));
  assert.strictEqual(d.emit(d.physicalSchema(O, snow, 'snowflake'), 'snowflake'), S0, 'edits to the logical model do not flow to the independent physical model');
  assert.notStrictEqual(d.emit(d.physicalSchema(O, c.M.pm, 'databricks'), 'databricks'), d.emit(d.physicalSchema(c.M, c.M.pm, 'databricks'), 'databricks'), 'while the derived one follows them');
  // switching the active physical model and back keeps the lists and the settings
  const X = clone(O); m.activatePhysical(X, c.M.pm); m.activatePhysical(X, snow); m.syncPhysical(X);
  assert.deepStrictEqual(X.physical.find(x => x.id === snow).owned, O.physical.find(x => x.id === snow).owned, 'activating and syncing never touches the lists');
  assert.ok(!('owned' in X), 'owned belongs to the entry, never to the working model');
  // a new physical model starts from the logical model, not from the independent one
  const N = m.addPhysical(X, 'Fresh'); assert.ok(!N.owned, 'a new physical model is derived');
  // Where each reader finds it
  assert.ok(m.isOwned(X) && !m.isOwned(c.M), 'isOwned');
}
// a model that lists no physical model gets its first, and its mappings are consumed
{
  const M = require('./fixtures').sample(); d.materialize(M, null); assert.ok(M.physical.length === 1 && M.physical[0].owned && M.target, 'the first physical model is made'); assert.strictEqual(m.validate(M), null);
  const P = seeded().find(x => x.name === 'dn/rollup').M; assert.ok(P.dn.length); d.materialize(P, null); assert.ok(!P.dn && !P.physical[0].dn && d.physicalModel(P).M.e.length === P.physical[0].owned.entities.length, 'the mappings are baked in, not applied twice');
}
// ---- hostile files: an independent model gets the checks a logical one gets, and its own
{
  const base = () => { const c = cases.find(x => x.name === 'sample'), O = independent(c); return O; }, bad = (name, f, re) => { const O = base(); f(O, O.physical[0].owned); const e = m.validate(O); assert.ok(e && re.test(e), `${name}: ${e}`); assert.throws(() => REPO.toFiles(O), /invalid model/, name + ': is not written'); };
  assert.strictEqual(m.validate(base()), null);
  bad('reuses a logical id', (O, o) => { o.entities[0].id = O.e[0].id; }, /reuses the logical model|duplicate/);
  bad('a column reuses a logical id', (O, o) => { o.entities[0].a[0].id = O.e[0].a[0].id; }, /reuses the logical model/);
  bad('duplicate id', (O, o) => { o.entities[1].id = o.entities[0].id; }, /duplicate id/);
  bad('dangling foreign key', (O, o) => { const a = o.entities.flatMap(e => e.a).find(a => a.fk); a.fk.ref = 'nope'; }, /dangling|not valid/i);
  bad('a relationship to nowhere', (O, o) => { o.rels[0].p = 'nope'; }, /bad relationship/);
  bad('not an object', (O) => { O.physical[0].owned = []; }, /bad independent model/);
  bad('wrong version', (O, o) => { o.v = 2; }, /bad independent model/);
  bad('bad counters', (O, o) => { o.counters.e = -1; }, /bad independent model/);
  bad('an unknown part', (O, o) => { o.secret = []; }, /unknown part/);
  bad('a part that is not a list', (O, o) => { o.views = {}; }, /unknown part|bad/);
  bad('a hostile source id', (O, o) => { o.entities[0].sourceId = '"><script>'; }, /bad source id/);
  bad('a bad table name', (O, o) => { o.entities[0].n = 'a\nb'; }, /bad entity|not valid/i);
  bad('raw SQL that is not a statement of its own', (O, o) => { o.entities[0].a[0].def = '1); DROP TABLE x; --'; }, /unsafe SQL/);
  bad('a bad number', (O, o) => { o.entities[0].no = 0.5; }, /bad constraint number/);
  { const O = base(); O.physical[0].owned.entities[0].pkn = 'a\nb'; assert.throws(() => d.sql(O, 'postgres'), /control character/, 'a constraint name with a line break never reaches a script (as for a logical model)'); }
  { const O = base(); O.physical[0].owned.entities = Array.from({ length: 20001 }, (_, i) => ({ id: 'x' + i, n: 'T' + i, x: 0, y: 0, a: [] })); assert.match(m.validate(O), /too large/, 'a size cap'); }
  { const O = base(), files = REPO.toFiles(O), k = [...files.keys()].find(x => /^owned\/[^/]+\/entities\//.test(x)); files.set(k, files.get(k).replace(/\n  "id": "[^"]+"/, '\n  "id": "other"')); assert.throws(() => REPO.fromFiles(files), /does not match its name/, 'a file whose id is not its name'); }
  { const O = base(), files = REPO.toFiles(O), k = [...files.keys()].find(x => /^owned\/[^/]+\/entities\//.test(x)); files.delete(k); assert.throws(() => REPO.fromFiles(files), /do not match its list/, 'a missing table file'); }
  { const O = base(), files = REPO.toFiles(O), id = O.physical[0].id; files.set(`owned/other/model.json`, files.get(`owned/${id}/model.json`)); assert.ok(REPO.fromFiles(files).warnings.some(w => /ignored/.test(w)), 'files of an unlisted physical model are ignored, said so'); }
}
// ---- the script of an independent model still refuses what a derived one refuses
{ const O = independent(cases[0]); O.physical[0].owned.entities[0].a[0].def = "1; DROP TABLE x"; assert.throws(() => d.physicalSchema(O, null, 'postgres'), /Refusing to export/, 'raw SQL is checked at export too'); }
console.log('physical owned readers: ' + nr + ' models');
console.log('physical owned ok: ' + cases.length + ' cases, ' + n + ' platform scripts');
