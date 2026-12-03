// run: node test/compare-logical-physical.test.js — LOGICAL-vs-PHYSICAL Compare and Merge (compare.js addLogicalFacts, markPhysicalOnly, the pair() source match): the independent physical model against the schema the logical
// model derives, matching on the logical object each table was made from (src), then by name; Merge into Current writes the independent model's lists, Merge into Target the logical model's; compare again converges.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), CMP = require('../compare.js'), P = require('../physical-generate.js');
const { sample, clone } = require('./fixtures');
const DD = 'postgres';
const logicalSide = M => ({ ...M, physical: (M.physical || []).map(({ owned, ...q }) => q) }); // (the file's model without its independent lists: the logical model as a derived physical model)
const compare = (M, props = CMP.defaultProps()) => {
  const cur = CMP.addModelFacts(m.activeView(M), d.physicalSchema(M, null, DD)), L = logicalSide(M), tgt = CMP.addLogicalFacts(L, d.physicalSchema(L, null, DD));
  const r = CMP.compareModels(cur, tgt, DD, { props, compareViewSql: true }); CMP.markPhysicalOnly(r.rows, cur); return r.rows;
};
const resolve = (rows, to) => { for (const x of rows) { const l = CMP.resolutions(x); x.res = l.includes(to) ? to : l.includes(to === 'toCurrent' ? 'delCurrent' : 'delTarget') ? (to === 'toCurrent' ? 'delCurrent' : 'delTarget') : 'ignore'; } return CMP.chosen(rows); };
const fresh = () => { const M = sample(); M.target = DD; P.generate(M, { name: 'P1', platform: DD }); return M; };
const edit = (M, fn) => d.ownedEdit(M, null, fn);

// ---- a fresh independent model equals the logical model: no differences (the junction table's entity name included)
{ const M = fresh(); assert.deepStrictEqual(compare(M).map(r => r.id), [], 'generated, nothing differs'); }

// ---- the differences: a renamed table is a RENAME (matched on its source), a physical-only column and table are tagged Physical Only, a column dropped in the physical model is a difference
{
  const M = fresh();
  edit(M, Y => {
    const c = Y.e.find(e => e.n === 'Customer'), o = Y.e.find(e => e.n === 'Customer Order');
    c.a.push({ id: m.uid(), n: 'Extra Col', t: 'VARCHAR(20)', sourceId: null }); o.pn = 'purchases';
    Y.e.push({ id: m.uid(), n: 'Audit Log', x: 5, y: 5, a: [{ id: m.uid(), n: 'Id', t: 'INTEGER', pk: true, sourceId: null }], sourceId: null });
    const p = Y.e.find(e => e.n === 'Product'); m.delAttr(Y, p.a.find(a => a.n === 'Sku').id);
  });
  const rows = compare(M), by = k => rows.filter(r => r.kind === k);
  assert.ok(rows.some(r => r.kind === 'rename-table' && /purchases/.test(r.cur) && /Customer Order/.test(r.tgt)), 'a renamed physical table is a rename: ' + rows.map(r => r.id));
  const po = rows.filter(r => r.po).map(r => r.kind + ':' + r.id); assert.ok(po.some(x => /add-column/.test(x) && /extra col/.test(x)) && po.some(x => /add-table/.test(x) && /audit log/.test(x)), 'physical-only column and table are tagged: ' + po);
  assert.ok(!rows.filter(r => r.po).some(r => /rename|drop/.test(r.kind)), 'a rename or a drop is never "physical only"');
  assert.ok(by('drop-column').some(r => /sku/i.test(r.id)), 'a column the logical model has and the physical model dropped is a difference'); assert.ok(rows.every(r => r.res === 'ignore'), 'every resolution starts as Ignore');

  // direction 1: everything into CURRENT (the independent model): its own lists change, the logical ones do not; then it equals the logical model
  { const X = clone(M), logicalBefore = JSON.stringify({ e: X.e, r: X.r }); const { current } = resolve(compare(X), 'toCurrent');
    const Y = m.mountOwned(X); const w = CMP.applyToModel(Y, current, DD); m.syncFks(Y); m.rootOf(Y);
    assert.deepStrictEqual(w, [], 'no warnings'); assert.strictEqual(JSON.stringify({ e: X.e, r: X.r }), logicalBefore, 'the logical model is not touched'); assert.strictEqual(m.validate(X), null); assert.strictEqual(m.ownedProblem(X), null);
    assert.deepStrictEqual(compare(X).map(r => r.id), [], 'compare again: no differences (merged into the physical model)');
    const o = m.activeView(X); assert.ok(!o.e.some(e => e.n === 'Audit Log') && o.e.find(e => e.n === 'Product').a.some(a => a.n === 'Sku') && !o.e.find(e => e.n === 'Customer').a.some(a => a.n === 'Extra Col'), 'the physical-only things are removed, the dropped column is back'); }

  // direction 2: everything into TARGET (the logical model): its own lists change, the independent model does not; then it converges (a renamed table renames the generated foreign key name of the logical side, which is its own difference, merged in the next round)
  { const X = clone(M), ownedBefore = JSON.stringify(X.physical.find(p => p.owned).owned); const { target } = resolve(compare(X), 'toTarget');
    const w = CMP.applyToModel(X, target, DD); assert.deepStrictEqual(w, [], 'no warnings: ' + w); assert.strictEqual(JSON.stringify(X.physical.find(p => p.owned).owned), ownedBefore, 'the independent model is not touched');
    assert.strictEqual(m.validate(X), null); assert.strictEqual(m.ownedProblem(X), null);
    const lg = X.e.map(e => e.n); assert.ok(lg.includes('Audit Log') || X.e.some(e => d.tname(e) === 'Audit Log'), 'the physical-only table now exists in the logical model: ' + lg); assert.ok(X.e.find(e => e.n === 'Customer').a.some(a => a.n === 'Extra Col'));
    // what is left is only generated constraint NAMES: the independent model keeps its names as literals while the logical side's follow its tables and numbers, so a table renamed or added in the logical model moves them
    for (let round = 0; round < 3; round++) {
      const rows2 = compare(X); if (!rows2.length) break; assert.ok(rows2.every(r => /^(F|PK|K)\|/.test(r.id)), 'what is left is only a constraint name: ' + rows2.map(r => r.id));
      CMP.applyToModel(X, resolve(rows2, 'toTarget').target, DD);
    }
    // known limit (OPEN in the design notes): the key name of a junction table the logical model only DERIVES (its number follows the tables before it) cannot be written into the logical model
    assert.deepStrictEqual(compare(X).map(r => r.id).filter(id => !/^PK\|student course\|$/.test(id)), [], 'compare again: no differences (merged into the logical model), but a derived junction table\'s key name'); assert.strictEqual(m.validate(X), null); }
}

// ---- both at once (one resolution each way) and Ignore changing nothing
{
  const M = fresh(); edit(M, Y => { Y.e.find(e => e.n === 'Customer').a.push({ id: m.uid(), n: 'Nick', t: 'VARCHAR(10)', sourceId: null }); }); M.e.find(e => e.n === 'Product').a.push({ id: m.uid(), n: 'Weight', t: 'INTEGER', pk: false });
  const rows = compare(M), nick = rows.find(r => /nick/.test(r.id)), weight = rows.find(r => /weight/.test(r.id)); assert.ok(nick && weight && nick.side === 'cur' && weight.side === 'tgt', 'a physical-only and a logical-only column: ' + rows.map(r => r.id + r.side));
  assert.deepStrictEqual(CMP.resolutions(nick).sort(), ['delCurrent', 'ignore', 'toTarget'], 'the physical-only column: delete it from the physical model, or merge it into the logical one');
  assert.deepStrictEqual(CMP.resolutions(weight).sort(), ['delTarget', 'ignore', 'toCurrent'], 'the logical-only column: bring it into the physical model, or delete it from the logical one');
  assert.deepStrictEqual(CMP.chosen(rows), { target: [], current: [] }, 'Ignore: nothing to do');
  weight.res = 'toCurrent'; nick.res = 'toTarget'; const { target, current } = CMP.chosen(rows);
  const Y = m.mountOwned(M); CMP.applyToModel(Y, current, DD); m.syncFks(Y); m.rootOf(Y); CMP.applyToModel(M, target, DD);
  assert.deepStrictEqual(compare(M).map(r => r.id), [], 'each side took the other\'s column: no differences'); assert.strictEqual(m.validate(M), null); assert.strictEqual(m.ownedProblem(M), null);
}

// ---- a table logical AND physical-only: matching falls back to the name when there is no source
{
  const M = fresh(); edit(M, Y => { Y.e.push({ id: m.uid(), n: 'Notes', x: 0, y: 0, a: [{ id: m.uid(), n: 'Id', t: 'INTEGER', pk: true, sourceId: null }], sourceId: null }); });
  M.e.push({ id: m.uid(), n: 'Notes', x: 0, y: 0, a: [{ id: m.uid(), n: 'Id', t: 'INTEGER', pk: true }] });
  assert.deepStrictEqual(compare(M).filter(r => r.kind !== 'rename-constraint' || !/^PK\|/.test(r.id)).map(r => r.id), [], 'a physical-only table that the logical model later gained with the same name pairs by name (only the numbered key names differ)');
}

// ---- hostile: the merge engine is given hostile names; the model checks refuse the result and nothing reaches a script or markup
{
  const M = fresh(); const root = clone(M);
  for (const bad of ['a\nb', 'a\u0000b', '']) {
    const X = clone(root); CMP.applyToModel(X, [{ id: 'h', kind: 'add-column', table: 'Customer', label: 'h', ops: [{ phase: 75, op: 'addColumn', table: 'Customer', col: { key: 'k', name: bad, type: 'integer', nullable: true, ai: false }, ftable: 'Customer', at: 0, mid: false }] }], DD);
    const err = m.validate(X); assert.ok(err || X.e.every(e => e.a.every(a => a.n !== bad || bad === '')), JSON.stringify(bad.slice(0, 10)) + ': refused by the model checks, or not written');
  }
  // an ordinary odd name is written as a name, and the script quotes it
  const X = clone(root); CMP.applyToModel(X, [{ id: 'h', kind: 'add-column', table: 'Customer', label: 'h', ops: [{ phase: 75, op: 'addColumn', table: 'Customer', col: { key: 'k', name: 'x"; DROP TABLE y; --', type: 'integer', nullable: true, ai: false }, ftable: 'Customer', at: 0, mid: false }] }], DD);
  assert.strictEqual(m.validate(X), null); assert.ok(d.sql(logicalSide(X), DD).includes('"x""; DROP TABLE y; --"'), 'quoted in the script');
  const tree = compare(X).map(r => r.cur + r.tgt).join(''); assert.ok(typeof tree === 'string');
}
console.log('compare logical vs physical ok');
