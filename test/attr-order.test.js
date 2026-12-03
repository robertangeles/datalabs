// run: node test/attr-order.test.js - the per-model Attribute Order setting (Logical Order / Physical Order)
const assert = require('assert');
const m = require('../model.js'), REPO = require('../repo.js'), DG = require('../diagram.js'), A = require('../attrmove.js'), OPTS = require('../options-store.js'), RV = require('../reverse.js'), PGEN = require('../physical-generate.js'), D = require('../ddl.js');
const clone = o => JSON.parse(JSON.stringify(o));
const at = (id, n, pk) => ({ id, n, t: 'CHAR(10)', pk: !!pk, ...(pk ? { nn: true } : {}) });
// Cust: kB, nD, kA, kD, nA, nC, nB (interleaved, Physical Order) and the second entity Ord
const model = (order, seq = ['kB', 'nD', 'kA', 'kD', 'nA', 'nC', 'nB']) => ({ v: 2, target: 'postgres', e: [
  { id: 'cust', n: 'Cust', x: 0, y: 0, a: seq.map(n => at('c_' + n, n, n[0] === 'k')) },
  { id: 'ord', n: 'Ord', x: 300, y: 0, a: [at('o_oK', 'oK', 1), at('o_nB', 'nB')] }], r: [], views: [], ...(order === 'p' ? { opt: { attrOrder: 'p' } } : {}) });
const names = (M, id = 'cust') => M.e.find(e => e.id === id).a.map(a => a.n).join();

// ---- the setting: Logical Order by default, Physical Order stored as one short key of the logical model
{
  assert.strictEqual(m.attrOrder(model()), 'l', 'Logical Order is the default'); assert.strictEqual(m.attrOrder(model('p')), 'p');
  assert.strictEqual(m.validate(model('p')), null); assert.strictEqual(m.validate(model()), null);
  for (const bad of ['l', 'P', '', 'physical', 1, true, null, [], {}, '__proto__', 'p\u0000']) { const M = model(); M.opt = { attrOrder: bad }; assert.strictEqual(m.validate(M), 'bad model options', 'refused: ' + JSON.stringify(bad)); }
  const M = model(); M.opt = { attrOrder: 'p', entNameLen: 70 }; assert.strictEqual(m.validate(M), null, 'it sits beside the other model options'); assert.strictEqual(m.attrOrder({ opt: { attrOrder: 'x' } }), 'l', 'an unknown value reads as the default');
}

// ---- switching: Physical to Logical regroups at once, the others keep their relative order; Logical to Physical changes nothing; the key is dropped again for Logical
{
  const M = model('p'); m.setAttrOrder(M, 'l'); assert.strictEqual(names(M), 'kB,kA,kD,nD,nA,nC,nB', 'keys first, the rest in their relative order');
  assert.strictEqual(m.attrOrder(M), 'l'); assert.ok(!M.opt, 'Logical Order leaves no setting in the file'); assert.strictEqual(m.validate(M), null);
  const before = names(M); m.setAttrOrder(M, 'p'); assert.strictEqual(names(M), before, 'Logical to Physical changes no sequence'); assert.strictEqual(m.attrOrder(M), 'p');
  const O = model('p'); O.opt.entNameLen = 70; m.setAttrOrder(O, 'l'); assert.deepStrictEqual(O.opt, { entNameLen: 70 }, 'the other model options stay');
  const L = model(); m.setAttrOrder(L, 'l'); assert.strictEqual(names(L), 'kB,kA,kD,nD,nA,nC,nB', 'regrouping is what Logical Order means for an interleaved sequence');
  assert.strictEqual(names(M, 'ord'), 'oK,nB'); assert.strictEqual(names(model('p'), 'ord'), 'oK,nB', 'an entity that was grouped stays');
}

// ---- persistence: the model file (repo.js) keeps the setting; a file without it is Logical Order; an independent physical model has its own free sequence (the setting is the logical model's, not an entry's)
{
  const M = model('p'); const back = REPO.fromFiles(REPO.toFiles(M)); assert.deepStrictEqual(back.warnings, []); assert.strictEqual(m.attrOrder(back.model), 'p'); assert.strictEqual(names(back.model), names(M), 'the interleaved sequence round trips');
  const L = model(); assert.strictEqual(m.attrOrder(REPO.fromFiles(REPO.toFiles(L)).model), 'l');
  const { entry } = PGEN.generate(M, { name: 'PS', platform: 'postgres' }); const phys = m.activeView(M).e.find(e => e.n === 'Cust');
  assert.strictEqual(phys.a.map(a => a.n).join(), 'kB,nD,kA,kD,nA,nC,nB', 'Generate Physical Model copies the logical sequence'); assert.ok(entry.owned && !('opt' in entry) && !('attrOrder' in entry), 'the physical model entry carries no Attribute Order');
  const sql = D.sql(M, 'postgres'); assert.ok(sql.indexOf('kB') < sql.indexOf('nD') && sql.indexOf('nD') < sql.indexOf('kA') && sql.indexOf('kA') < sql.indexOf('kD'), 'Build Database Script writes the columns in the sequence');
  assert.ok(/PRIMARY KEY \(kB, kA, kD\)/.test(sql.replace(/"/g, '')), 'the key lists its columns in the sequence');
  const own = clone(M); const ph = m.activeView(own).e.find(e => e.n === 'Cust'); [ph.a[0], ph.a[1]] = [ph.a[1], ph.a[0]]; const root = m.rootOf(own);
  assert.strictEqual(m.validate(root), null); m.setAttrOrder(root, 'l'); assert.strictEqual(names(root), 'kB,kA,kD,nD,nA,nC,nB', 'switching regroups the logical model'); assert.strictEqual(m.activeView(root).e.find(e => e.n === 'Cust').a.map(a => a.n).join(), 'nD,kB,kA,kD,nA,nC,nB', 'the independent physical model keeps its own sequence (a separate model)');
  const lg = model(); lg.opt = { attrOrder: 'p' }; const g2 = PGEN.generate(lg, { name: 'X', platform: 'postgres' }); assert.ok(g2.entry, 'a Physical Order model generates'); const lo = model(); assert.ok(PGEN.generate(lo, { name: 'X', platform: 'postgres' }).entry, 'a Logical Order model generates');
}

// ---- the diagram: Physical Attribute Ordering draws ONE compartment in sequence with (PK) after the key names; Logical Attribute Order over an interleaved sequence still draws grouped
{
  const M = model('p'), ctx = detail => ({ M, dg: null, phys: false, target: 'postgres', detail }), grp = svg => svg.slice(svg.indexOf('data-e="cust"'), svg.indexOf('data-e="ord"') > 0 ? svg.indexOf('data-e="ord"') : undefined);
  const phy = grp(DG.render(ctx('physical'))), txt = [...phy.matchAll(/<text class="[^"]*f-(?:pk|nk)[^"]*"[^>]*>([^<]*)</g)].map(x => x[1].replace(/&#\d+;/g, '')); 
  assert.deepStrictEqual(txt.slice(0, 7), ['kB (PK)', 'nD', 'kA (PK)', 'kD (PK)', 'nA', 'nC', 'nB'], 'one compartment in sequence order, (PK) after key names'); assert.ok(!phy.includes('class="dv"'), 'no divider');
  const log = grp(DG.render(ctx('all'))), lt = [...log.matchAll(/<text class="[^"]*f-(?:pk|nk)[^"]*"[^>]*>([^<]*)</g)].map(x => x[1]); assert.deepStrictEqual(lt.slice(0, 7), ['kB', 'kA', 'kD', 'nD', 'nA', 'nC', 'nB'], 'Logical Attribute Order: the keys, a divider, the rest'); assert.ok(log.includes('class="dv"'), 'with a divider');
}

// ---- the Move tool refusal: the logical view only, by the KIND of display level against the Attribute Order type
{
  const R = (o, detail, phys) => A.refusal(model(o), detail, phys);
  assert.strictEqual(R('p', 'all'), A.REFUSED, 'Physical Order + Logical Attribute Order: refused'); assert.strictEqual(R('l', 'physical'), A.REFUSED, 'Logical Order + Physical Attribute Ordering: refused');
  assert.strictEqual(R('p', 'physical'), null, 'Physical + Physical: allowed'); assert.strictEqual(R('l', 'all'), null, 'Logical + Logical: allowed');
  for (const o of ['l', 'p']) for (const d of ['all', 'physical']) assert.strictEqual(R(o, d, true), null, `the physical view is never refused (${o}, ${d})`);
  for (const d of ['names', 'definition', 'note', 'keys', 'allkeys', 'toString', undefined]) for (const o of ['l', 'p']) assert.strictEqual(R(o, d), null, `${d} is not refused`);
  assert.strictEqual(A.REFUSED, 'Attributes cannot be moved by dragging while the display order differs from the attribute order. Change the display level or the attribute order type, then try again.', 'verbatim');
  const sorted = model('p', ['kB', 'kA', 'kD', 'nD']); assert.strictEqual(A.refusal(sorted, 'all', false), A.REFUSED, 'refused even when the sequence already is keys first');
}

// ---- Help > Options > Application > Column Order: New Model default Logical, Reverse Engineer default Physical; a new model gets the setting
{
  const d = OPTS.defaults(); assert.strictEqual(d['co.new'], 'l'); assert.strictEqual(d['co.re'], 'p');
  assert.ok(!('opt' in OPTS.blank(d)) || !('attrOrder' in OPTS.blank(d).opt), 'the default new model has no setting (Logical Order)');
  const b = OPTS.blank({ ...d, 'co.new': 'p' }); assert.strictEqual(b.opt.attrOrder, 'p'); assert.strictEqual(m.validate(b), null); assert.strictEqual(m.attrOrder(b), 'p');
  assert.strictEqual(m.attrOrder(OPTS.blank({ ...d, 'co.re': 'l' })), 'l', 'Reverse Engineer does not touch a new model');
  for (const k of ['co.new', 'co.re']) for (const bad of ['x', '', 1, null, 'physical', ['p']]) { assert.deepStrictEqual(OPTS.invalid({ ...d, [k]: bad }), [k], k + ' refuses ' + JSON.stringify(bad)); assert.strictEqual(OPTS.clean({ [k]: bad })[k], d[k], 'a bad stored value falls back'); }
  assert.strictEqual(OPTS.clean({ 'co.new': 'p', 'co.re': 'l' })['co.new'], 'p');
}

// ---- SQL import: Reverse Engineer = Logical Order groups the keys first, Physical Order keeps the script's sequence
{
  const schema = () => ({ tables: [{ name: 'tm', columns: ['a', 'id', 'b', 'c'].map(n => ({ name: n, type: 'int', nullable: n !== 'id' })), pk: ['id'], uniques: [], fks: [], indexes: [] }], views: [] });
  const P = RV.schemaToModel(schema(), 'postgres', 'p').model, L = RV.schemaToModel(schema(), 'postgres', 'l').model, N = RV.schemaToModel(schema(), 'postgres').model;
  assert.strictEqual(names(P, P.e[0].id), 'a,id,b,c'); assert.strictEqual(m.attrOrder(P), 'p'); assert.strictEqual(names(L, L.e[0].id), 'id,a,b,c'); assert.strictEqual(m.attrOrder(L), 'l'); assert.ok(!L.opt, 'Logical Order leaves no setting');
  assert.strictEqual(names(N, N.e[0].id), 'a,id,b,c', 'no choice given: the source sequence, no setting'); assert.ok(!N.opt);
}
console.log('attr-order ok');
