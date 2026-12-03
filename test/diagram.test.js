// run: node test/diagram.test.js — how entities and relationships are drawn (pure SVG text), and the model rules behind colours and verb phrases.
const assert = require('assert');
const DG = require('../diagram.js'), m = require('../model.js');
const { sample, clone, find, att } = require('./fixtures');
const ctx = (M, o = {}) => ({ M, dg: null, phys: false, target: 'postgres', ...o });
const group = (svg, id) => svg.slice(svg.indexOf(`data-e="${id}"`), svg.indexOf('</g>', svg.indexOf(`data-e="${id}"`)));

// ---- an entity box: key columns above a divider, the others below; icons; types in their own right-aligned column
{
  const M = sample(), g = group(DG.render(ctx(M)), 'ord');
  assert.ok(g.includes('href="#k-pk"') && g.includes('href="#k-fk"'), 'key icons'); assert.ok(g.includes('class="dv"'), 'a divider between key and other columns');
  assert.ok(g.indexOf('>Id<') < g.indexOf('class="dv"') && g.indexOf('class="dv"') < g.indexOf('>Customer_Id (FK)<'), 'key column above the divider, foreign key below');
  assert.ok(/class="ty"[^>]*text-anchor="end"/.test(g), 'types are right-aligned');
  assert.ok(!group(DG.render(ctx(M)), 'stu').includes('class="dv"'), 'no divider when there are only key columns');
  assert.ok(/class="[^"]*fk[^"]*"[^>]*>Customer_Id \(FK\)</.test(g), 'a foreign key column has its own class');
  // height covers every row; width covers the longest row plus the type column
  for (const e of M.e) { const h = DG.H(e); assert.ok(h >= 28 + e.a.length * 20 + 6, e.n); }
  // the key columns come first even when the model lists them last
  const K = clone(M); const ce = find(K, 'cust'); ce.a.push(ce.a.shift()); const gk = group(DG.render(ctx(K)), 'cust'); assert.ok(gk.indexOf('>Id<') < gk.indexOf('>Email<'));
  // hiding types shrinks the box and removes the column
  const narrow = DG.wOf(ctx(M, { types: false }), find(M, 'prod')), wide = DG.wOf(ctx(M), find(M, 'prod')); assert.ok(narrow < wide); assert.ok(!group(DG.render(ctx(M, { types: false })), 'prod').includes('class="ty"'));
}
// ---- a dependent entity (its key includes a parent's key) has rounded corners; colour and the lock mark
{
  const M = sample(), svg = DG.render(ctx(M)), dep = M.e.filter(e => e.a.some(a => a.pk && a.fk)), indep = M.e.filter(e => !dep.includes(e));
  assert.ok(dep.length && dep.every(e => /class="box"[^>]*rx="10"/.test(group(svg, e.id)))); assert.ok(indep.every(e => /class="box"[^>]*rx="0"/.test(group(svg, e.id))));
  find(M, 'cust').col = '#ffcc00'; assert.ok(group(DG.render(ctx(M)), 'cust').includes('style="fill:#ffcc00"'), 'header colour');
  find(M, 'cust').col = '#ff0000" onload="x'; assert.ok(!group(DG.render(ctx(M)), 'cust').includes('onload'), 'a bad colour is never written into the drawing');
  assert.ok(/bad entity/.test(m.validate(M)), 'and is not a valid model');
  find(M, 'cust').col = 'red'; assert.ok(/bad entity/.test(m.validate(M))); delete find(M, 'cust').col; assert.strictEqual(m.validate(M), null);
}
// ---- verb phrases on logical relationships: drawn at both ends, escaped, switchable, and shared with a linked concept relationship
{
  const M = sample(), r = M.r[0]; r.vp = 'places'; r.vc = 'is placed <by>';
  const svg = DG.render(ctx(M)); assert.ok(svg.includes('>places<') && svg.includes('is placed &#60;by&#62;') || svg.includes('is placed &lt;by&gt;') || /is placed .{1,10}by/.test(svg), 'both readings'); assert.ok(!svg.includes('<by>'));
  assert.ok(!DG.render(ctx(M, { verbs: false })).includes('>places<'), 'verbs can be hidden'); assert.strictEqual(m.validate(M), null);
  r.vp = 'x\u0000y'; assert.ok(/verb phrase/.test(m.validate(M))); r.vp = 'a'.repeat(201); assert.ok(/verb phrase/.test(m.validate(M)));
  r.vp = 'places'; m.genConcepts(M); const cr = M.crels.find(x => x.r === r.id); assert.deepStrictEqual([cr.v1, cr.v2], ['places', 'is placed <by>'], 'a new concept relationship takes the logical verbs');
  r.vp = 'orders'; m.syncConcepts(M); assert.strictEqual(cr.v1, 'orders', 'a logical change reaches the concept relationship'); delete r.vp; m.syncConcepts(M); assert.strictEqual(cr.v1, undefined);
  const N = { v: 2, target: 'postgres', e: [], r: [] }; const a = m.addConcept(N, 'A'), b = m.addConcept(N, 'B'); m.addCrel(N, a.id, b.id, { v1: 'owns', v2: 'is owned by' }); m.realize(N);
  assert.deepStrictEqual([N.r[0].vp, N.r[0].vc], ['owns', 'is owned by'], 'creating the logical relationship brings the verbs');
}
// ---- the report and standalone drawings carry everything they need (the icons are defined in the same <svg>)
{
  const svg = DG.standalone(ctx(sample())); for (const id of ['k-pk', 'k-fk', 'k-col']) assert.ok(svg.includes(`id="${id}"`), id + ' is defined');
}
// ---- IDEF1X: dots at the child end, a diamond at an optional parent, (FK) on foreign keys; IE is untouched; the setting is validated and reaches reports
{
  const M = sample(), ie = DG.render(ctx(M)), id = DG.render(ctx(M, { notation: 'idef1x' })), line = (svg, rid) => svg.slice(svg.indexOf(`data-r="${rid}"`), svg.indexOf('</g>', svg.indexOf(`data-r="${rid}"`)));
  assert.ok(/url\(#mk-cfoot\)/.test(ie) && !/url\(#mk-dot\)/.test(ie), 'IE uses crow\'s feet'); assert.ok(!/url\(#mk-c?foot\)/.test(id) && /url\(#mk-dot\)/.test(id), 'IDEF1X uses dots');
  const one = M.r.find(r => m.relIsOneToOne(r) && !r.sc), many = M.r.find(r => r.card === 'N:M'), opt = M.r.find(r => r.opt && r.card === '1:N' && r.p !== r.c);
  assert.ok(/marker-end="url\(#mk-dot\)"/.test(line(id, one.id)) && />Z</.test(line(id, one.id)), 'a one-to-one (cardinality Z) has a dot and the letter Z'); assert.ok(/marker-start="url\(#mk-dia\)"/.test(line(id, many.id)) && /marker-end="url\(#mk-diaE\)"/.test(line(id, many.id)), 'non-specific: hollow diamonds at both ends');
  if (opt) assert.ok(/marker-start="url\(#mk-dia\)"/.test(line(id, opt.id)), 'an optional parent gets a diamond');
  assert.ok(group(id, 'ord').includes('Customer_Id (FK)') && group(ie, 'ord').includes('Customer_Id (FK)'), 'both notations mark foreign keys with (FK)');
  assert.ok(DG.wOf(ctx(M, { notation: 'idef1x' }), find(M, 'ord')) >= DG.wOf(ctx(M), find(M, 'ord')), 'and makes room for it');
  M.notation = 'idef1x'; assert.strictEqual(m.validate(M), null); M.notation = 'uml'; assert.ok(/unknown notation/.test(m.validate(M))); M.notation = 'idef1x';
  const R = require('../report.js'); assert.ok(/url\(#mk-dot\)/.test(R.buildReport(M, {})), 'the report is drawn in the chosen notation'); assert.ok(!/url\(#mk-dot\)/.test(R.buildReport(sample(), {})));
  const REPO = require('../repo.js'); assert.strictEqual(REPO.fromFiles(REPO.toFiles(M)).model.notation, 'idef1x', 'saved in the repository'); M.lines = 'orthogonal'; assert.strictEqual(REPO.fromFiles(REPO.toFiles(M)).model.lines, 'orthogonal');
}
// ---- every marker a drawn line references is defined once in its own svg, and no id repeats an id of the page (a bare "bar" once hit the ribbon <div id="bar">: the mandatory-parent bar was never drawn)
{
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8'), pageIds = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(x => x[1]));
  for (const notation of [undefined, 'martin', 'idef1x']) {
    const svg = DG.standalone(ctx(sample(), { notation })), defined = [...svg.matchAll(/<marker id="([^"]+)"/g)].map(x => x[1]), used = [...svg.matchAll(/marker-(?:start|end)="url\(#([^)]+)\)"/g)].map(x => x[1]);
    assert.ok(used.length > 0 && used.every(u => defined.includes(u)), 'every referenced marker is defined: ' + used.filter(u => !defined.includes(u)));
    assert.strictEqual(new Set(defined).size, defined.length, 'marker ids are unique');
    assert.ok(defined.every(d => !pageIds.has(d)), 'a marker id collides with a page id: ' + defined.filter(d => pageIds.has(d)));
  }
  assert.ok(/marker-start="url\(#mk-bar\)"/.test(DG.render(ctx(sample()))), 'a mandatory parent (IE) draws the bar marker');
}
// ---- Straighten Lines: Vertical / Reset make an elbowed line ONE straight segment at the middle of the overlap of the two boxes; no overlap, no change
{
  const E = (id, x, y) => ({ id, n: id.toUpperCase(), x, y, a: [{ id: id + '1', n: 'Id', t: 'INTEGER', pk: true }] });
  const mk = (cx, cy) => ({ v: 2, target: 'postgres', views: [], e: [E('p', 100, 100), E('c', cx, cy)], r: [{ id: 'r', p: 'p', c: 'c', ident: false, card: '1:N', opt: false, ls: 'elbow' }] });
  const geo = M => DG.relGeom(ctx(M), M.r[0]), box = (M, id) => { const e = M.e.find(x => x.id === id); return DG.boxOf(ctx(M), e, { x: e.x, y: e.y }); };
  let M = mk(150, 400); const a = box(M, 'p'), b = box(M, 'c'), mid = (Math.max(a.x, b.x) + Math.min(a.x + a.w, b.x + b.w)) / 2;
  assert.ok(/V[\d.]+H[\d.]+V/.test(geo(M).d), 'before: a jogged elbow (down, across, down)');
  const dk = DG.straightDock(ctx(M), M.r[0], 'v'); assert.ok(dk && dk.o === 'v' && Math.abs(dk.po) <= 0.5 && Math.abs(dk.co) <= 0.5, 'Vertical: the boxes overlap on x');
  M.r[0].dk = dk; assert.strictEqual(m.validate(M), null, 'the docking validates'); const d = geo(M).d;
  assert.ok(/^M[\d.]+ [\d.]+V[\d.]+H[\d.]+V[\d.]+$/.test(d) && d.match(/^M([\d.]+) /)[1] === d.match(/H([\d.]+)V/)[1], 'one vertical segment (the across step has no length): ' + d);
  assert.ok(Math.abs(+d.match(/^M([\d.]+) /)[1] - mid) < 1e-6, 'at the middle of the overlap of the two x ranges');
  assert.strictEqual(DG.straightDock(ctx(M), M.r[0]) && DG.straightDock(ctx(M), M.r[0]).o, 'v', 'Reset on the same boxes: the same straight segment');
  assert.strictEqual(DG.straightDock(ctx(mk(500, 400)), mk(500, 400).r[0], 'v'), null, 'Vertical: boxes that do not overlap on x: no change');
  assert.strictEqual(DG.straightDock(ctx(mk(500, 400)), mk(500, 400).r[0]), null, 'Reset: no overlap on the facing axis: stays the natural elbow');
  assert.strictEqual(DG.straightDock(ctx(mk(150, 100)), mk(150, 100).r[0], 'v'), null, 'boxes that overlap on both axes face no side');
  M = mk(400, 150); const h = DG.straightDock(ctx(M), M.r[0]); assert.strictEqual(h && h.o, 'h', 'overlap on y: side to side'); M.r[0].dk = h; assert.ok(/^M[\d.]+ ([\d.]+)H[\d.]+V\1H[\d.]+$/.test(geo(M).d), 'one horizontal segment: ' + geo(M).d);
  for (const bad of [{ o: 'v', po: 0.9, co: 0 }, { o: 'x', po: 0, co: 0 }, { o: 'v', po: 0 }, { o: 'v', po: 0, co: 0, s: 'b' }, { s: 'b', po: 0 }]) { const X = mk(150, 400); X.r[0].dk = bad; assert.ok(m.validate(X), 'refused: ' + JSON.stringify(bad)); }
}
// ---- Display Table Names / Display Column Names: the other name follows in brackets, also when both are equal
{
  const M = sample(), e = M.e.find(x => x.id === 'ord'), plain = group(DG.render(ctx(M)), 'ord'), both = group(DG.render(ctx(M, { tnames: true, cnames: true })), 'ord');
  assert.ok(!plain.includes(`${e.n} (${e.n})`), 'off: the plain name');
  assert.ok(both.includes(`>${e.n} (${m.tname ? m.tname(e) : e.n})<`) || both.includes(`${e.n} (`), 'on: the entity name then its table name in brackets');
  assert.ok(/>Id \(Id\)</.test(both), 'on: the column name then its column name, equal or not');
}
console.log('diagram ok');
