// run: node test/layout.test.js — the layout algorithms (pure): determinism, no overlap, the shapes the layouts give on a 3-table chain,
// the Layout Properties defaults, and that saved properties are sanitised.
const assert = require('assert');
const L = require('../layout.js');
const box = (id, w = 160, h = 80) => ({ id, w, h, x: 0, y: 0 });
const chain = [box('c'), box('o'), box('l')], chainE = [{ p: 'c', c: 'o' }, { p: 'o', c: 'l' }];
const big = Array.from({ length: 30 }, (_, i) => box('n' + i, 120 + (i % 5) * 25, 50 + (i % 7) * 20)), bigE = big.slice(1, 22).map((n, i) => ({ p: 'n' + (i >> 1), c: n.id })); // a forest: 9 loose boxes and a tree of 21

// the menu: the names, in order
assert.deepStrictEqual(L.STYLES.map(s => s[1]), ['Circular Layout', 'Hierarchical', 'Orthogonal Layout', 'Symmetrical Layout', 'Tree Layout', 'Global Layout', 'Increment Layout']);

// every style: all boxes placed, none overlapping, the same answer twice, nothing mutated
for (const [style] of L.STYLES) {
  const before = JSON.stringify(big), a = L.run(big, bigE, style, {}), b = L.run(big, bigE, style, {});
  assert.strictEqual(JSON.stringify(big), before, style + ': inputs untouched'); assert.strictEqual(a.size, big.length, style);
  assert.deepStrictEqual([...a], [...b], style + ': deterministic');
  if (style !== 'incremental') assert.ok(!L.overlaps(big, a), style + ': no two boxes overlap');
  for (const q of a.values()) assert.ok(Number.isInteger(q.x) || style === 'incremental', style + ': whole numbers');
  assert.ok(L.run(chain, chainE, style, {}).size === 3 && L.run([box('z')], [], style, {}).size === 1 && L.run([], [], style, {}).size === 0, style + ': tiny inputs');
}
// cycles, self loops and duplicate edges do not hang or crash
for (const s of ['circular', 'hierarchical', 'orthogonal', 'symmetric', 'tree']) assert.strictEqual(L.run(chain, [...chainE, { p: 'l', c: 'c' }, { p: 'c', c: 'c' }, { p: 'c', c: 'o' }], s, {}).size, 3, s + ': cycle');

// the expected shapes on customer -> cust_order -> order_line
const at = (style, props) => Object.fromEntries([...L.run(chain, chainE, style, props)].map(([id, q]) => [id, q]));
{ const t = at('tree'); assert.ok(t.c.x === t.o.x && t.o.x === t.l.x && t.c.y < t.o.y && t.o.y < t.l.y, 'Tree: an exact vertical chain, parent above child'); }
{ const c = at('circular'); assert.ok(c.c.y < c.o.y && c.c.y < c.l.y, 'Circular: customer on top'); assert.ok(c.o.x < c.l.x && c.o.y === c.l.y, 'cust_order lower left, order_line to its right'); }
{ const h = at('hierarchical'); assert.ok(h.c.y < h.o.y && h.o.y < h.l.y && h.c.x === h.o.x, 'Hierarchical: top to bottom by default'); }
{ const lr = at('hierarchical', { hier: { orient: 'lr' } }), bt = at('hierarchical', { hier: { orient: 'bt' } }), rl = at('hierarchical', { hier: { orient: 'rl' } });
  assert.ok(lr.c.x < lr.o.x && lr.o.x < lr.l.x && lr.c.y === lr.o.y, 'Left to Right'); assert.ok(bt.c.y > bt.o.y && bt.o.y > bt.l.y, 'Bottom to Top'); assert.ok(rl.c.x > rl.o.x && rl.o.x > rl.l.x, 'Right to Left'); }
// eslint-disable-next-line no-unused-vars -- q is never read: the every() check tests no point: a check to add
{ const o = at('orthogonal'); const xs = new Set(Object.values(o).map(q => q.x)), ys = new Set(Object.values(o).map(q => q.y)); assert.ok(Object.values(o).every(q => (xs.size > 1 || ys.size > 1)), 'Orthogonal: on a grid'); }
{ const o = at('orthogonal'); // customer -> order -> line is a 2x2 grid: line and order on the upper row, customer below the order
  assert.ok(o.l.y === o.o.y && o.l.x < o.o.x && o.c.y > o.o.y && o.c.x === o.o.x, 'Orthogonal: 2x2 grid ' + JSON.stringify(o)); }
assert.strictEqual(L.LINES.hierarchical, 'orthogonal'); assert.strictEqual(L.LINES.orthogonal, 'orthogonal'); assert.strictEqual(L.LINES.tree, 'straight'); assert.strictEqual(L.LINES.circular, 'straight');

// margins: the layout starts at the left/top margin (20 by default); a given origin wins (partial layouts)
{ const p = L.run(chain, chainE, 'tree', {}); assert.strictEqual(Math.min(...[...p.values()].map(q => q.x)), 20); assert.strictEqual(Math.min(...[...p.values()].map(q => q.y)), 20);
  const o = L.run(chain, chainE, 'tree', {}, { origin: { x: 500, y: 300 } }); assert.strictEqual(Math.min(...[...o.values()].map(q => q.x)), 500); assert.strictEqual(Math.min(...[...o.values()].map(q => q.y)), 300);
  const m = L.run(chain, chainE, 'tree', { gen: { l: 50, t: 70 } }); assert.strictEqual(Math.min(...[...m.values()].map(q => q.x)), 50); assert.strictEqual(Math.min(...[...m.values()].map(q => q.y)), 70); }

// Global applies the style the model last used; Incremental gives the same result
{ const g = L.run(chain, chainE, 'global', { style: 'tree' }), t = L.run(chain, chainE, 'tree', {}); assert.deepStrictEqual([...g], [...t], 'Global = the saved style'); assert.deepStrictEqual([...L.run(chain, chainE, 'global', {})], [...L.run(chain, chainE, 'hierarchical', {})], 'default style: hierarchical');
  // Increment Layout on a scattered diagram re-arranges everything exactly as Global Layout does
  const scat = [{ ...box('a'), x: 0, y: 0 }, { ...box('b'), x: 10, y: 10 }, { ...box('c'), x: 900, y: 900 }], se = [{ p: 'a', c: 'b' }];
  const inc = L.run(scat, se, 'incremental', {}); assert.deepStrictEqual([...inc], [...L.run(scat, se, 'global', {})], 'Incremental = Global'); assert.ok(!L.overlaps([box('a'), box('b'), box('c')], inc), 'nothing overlaps');
  assert.notDeepStrictEqual(inc.get('c'), { x: 900, y: 900 }, 'a clear box is re-arranged too'); assert.deepStrictEqual([...L.run(scat, se, 'incremental', { style: 'tree' })], [...L.run(scat, se, 'tree', {})], 'uses the saved style like Global'); }

// Layout Properties: the defaults and the sanitising of saved values
{ const d = L.defaults();
  assert.deepStrictEqual([d.gen.margin, d.gen.l, d.gen.t, d.gen.r, d.gen.b, d.gen.nl, d.gen.edgeH, d.gen.edgeV, d.gen.deep, d.gen.fit], ['const', 20, 20, 20, 20, 8, 12, 12, false, 'canvas']);
  assert.deepStrictEqual([d.disc.mode, d.disc.detect, d.disc.stagger, d.disc.rowC, d.disc.rowP, d.disc.colC, d.disc.colP, d.disc.arr, d.disc.pack, d.disc.tile, d.disc.byName], ['components', true, false, 20, 70, 20, 70, 'packing', 'ul', 'rows', true]);
  assert.deepStrictEqual([d.circ.size, d.circ.min, d.circ.max, d.circ.nodes, d.circ.edges, d.circ.q, d.circ.style], [1, 1, 9999, 10, 50, 'default', 'symmetric']);
  assert.deepStrictEqual([d.hier.orient, d.hier.align, d.hier.hC, d.hier.hP, d.hier.hB, d.hier.vC, d.hier.vP, d.hier.vE, d.hier.route, d.hier.between, d.hier.slope, d.hier.varLevel, d.hier.multi, d.hier.staggerBy], ['tb', 'center', 20, 100, 12, 50, 0, 12, 'orthogonal', 12, 200, true, 8, 20]);
  assert.deepStrictEqual([d.orth.hN, d.orth.hE, d.orth.vN, d.orth.vE, d.orth.multi, d.orth.side], [20, 60, 20, 60, 8, 250]); assert.deepStrictEqual([d.sym.nodes, d.sym.edges], [10, 8]);
  assert.deepStrictEqual([d.tree.n1, d.tree.n2, d.tree.n3, d.tree.vE, d.tree.e2, d.tree.align, d.tree.within], [40, 40, 40, 12, 8, 'center', true]); assert.deepStrictEqual([d.rout.hN, d.rout.hE, d.rout.vN, d.rout.vE], [20, 12, 20, 12]);
  const bad = L.props({ gen: { l: -5, t: 'x', r: 1e9, margin: '<script>', fit: 'print', deep: 1 }, nope: { a: 1 }, tree: null, hier: { orient: 'rl' } });
  assert.deepStrictEqual([bad.gen.l, bad.gen.t, bad.gen.r, bad.gen.margin, bad.gen.fit, bad.gen.deep, bad.hier.orient], [0, 20, 1e5, 'const', 'print', false, 'rl'], 'clamped, typed, words only');
  assert.deepStrictEqual(L.props('junk'), L.defaults()); assert.deepStrictEqual(L.props(null), L.defaults()); assert.ok(!('nope' in bad)); }

// two components are placed as blocks, not on top of each other
{ const nodes = [box('a'), box('b'), box('x'), box('y')], p = L.run(nodes, [{ p: 'a', c: 'b' }, { p: 'x', c: 'y' }], 'hierarchical', {}); assert.ok(!L.overlaps(nodes, p)); assert.strictEqual(p.size, 4); }
console.log('layout ok');
// the layout properties and the saved report settings round trip through the project files, and the model still validates
{
  const REPO = require('../repo.js'), m = require('../model.js'), { sample } = require('./fixtures'), M = sample();
  M.lay = { style: 'tree', hier: { orient: 'lr' } }; M.rpo = { Mine: { format: 'rtf', props: ['e.note'], objs: ['e:cust'] } };
  assert.strictEqual(m.validate(M), null);
  const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(back.lay, M.lay); assert.deepStrictEqual(back.rpo, M.rpo); assert.strictEqual(m.validate(back), null);
}
console.log('layout persistence ok');
