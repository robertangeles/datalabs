// Diagram objects: shapes, note, lines, title blocks, text blocks, user / role symbols (M.draw) and the Business Data Object container.
const assert = require('assert');
const m = require('../model.js'), DG = require('../diagram.js'), O = require('../diagram-objects.js'), REPO = require('../repo.js');
const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + 'k', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
const mk = () => { const M = { v: 2, target: 'postgres', e: [E('a', 'Alpha', 300, 40), E('b', 'Beta', 300, 300)], r: [], views: [] }; m.syncFks(M); return M; };
const bad = M => m.validate(M), svg = (M, x = {}) => DG.standalone({ M, ...x });

// ---- the six shapes and the note: defaults, drawn, named Shape1, Shape2 ...
{
  const M = mk(), kinds = ['rect', 'round', 'circle', 'pent', 'hex', 'oct', 'note'];
  const os = kinds.map((st, i) => O.addShape(M, st, { x: 10 + i * 100, y: 400 }));
  assert.deepStrictEqual(os.map(o => o.n), ['Shape1', 'Shape2', 'Shape3', 'Shape4', 'Shape5', 'Shape6', 'Shape7'], 'one counter for every shape, the note too (a Note is Shape<n>)');
  assert.deepStrictEqual(os.map(o => [o.w, o.h]), [[70, 70], [70, 70], [100, 100], [110, 85], [100, 100], [100, 100], [80, 70]], 'the drop sizes');
  assert.strictEqual(bad(M), null);
  const s = svg(M);
  assert.ok(/<rect width="70" height="70" fill="#ffffff" stroke="#000000"/.test(s), 'a rectangle: white, black outline, 70 x 70');
  assert.ok(s.includes('<ellipse') && (s.match(/<polygon/g) || []).length === 4, 'circle, pentagon, hexagon, octagon, note');
  // text positioning, wrap, colours, fonts
  const r = os[0]; Object.assign(r, { t: 'Hello <b>x</b> "q"', ha: 'c', va: 'm', bg: '#ffeeaa', ol: '#112233', tc: '#003300', tf: { f: 'Verdana', s: 14, b: true } });
  assert.strictEqual(bad(M), null);
  const t = svg(M); assert.ok(t.includes('fill="#ffeeaa"') && t.includes('text-anchor="middle"') && t.includes('&#60;b&#62;x&#60;/b&#62;') && t.includes('&#34;q&#34;') && !t.includes('<b>'), 'text escaped, centred');
  assert.ok(t.includes("font-family:'Verdana'") && t.includes('font-size:14px') && t.includes('font-weight:700'), 'the shape font');
  // Fit Shape: as big as the text; no handles unless selected
  r.fit = true; r.t = 'one line'; assert.ok(O.sizeOf(r, s => s.length * 7).w > 40);
  assert.ok(!svg(M).includes('data-h='), 'no handles in an export'); assert.ok(svg(M, { sel: os[1].id }).includes('data-h="nw"') && !svg(M, { sel: r.id }).includes('data-h='), 'eight handles when selected');
  // levels and sub models: drawn only where it was drawn
  const P = O.addShape(M, 'rect', { x: 0, y: 0 }, { lv: 'p' }); assert.strictEqual(bad(M), null);
  assert.ok(!svg(M).includes(`data-do="${P.id}"`) && svg(M, { phys: true }).includes(`data-do="${P.id}"`), 'a physical-model shape shows only there');
  M.diagrams = [{ id: 'sm1', n: 'Sales', objs: [{ id: 'a', x: 0, y: 0 }] }]; const Q = O.addShape(M, 'rect', { x: 5, y: 5 }, { dg: 'sm1' });
  assert.ok(svg(M, { dg: M.diagrams[0] }).includes(`data-do="${Q.id}"`) && !svg(M).includes(`data-do="${Q.id}"`), 'a sub model has its own shapes');
  assert.ok(!svg(M, { level: 'conceptual' }).includes('data-do='), 'not on the conceptual level');
}
// ---- the line: click source then target; elbowed with a Triangle at the target
{
  const M = mk(), a = O.addShape(M, 'rect', { x: 0, y: 0 }), b = O.addShape(M, 'note', { x: 300, y: 100 }), ln = O.addLine(M, a.id, b.id);
  assert.strictEqual(ln.ta, 'triangle'); assert.strictEqual(ln.sa, undefined); assert.strictEqual(O.addLine(M, a.id, a.id), null); assert.strictEqual(O.addLine(M, a.id, null), null);
  assert.strictEqual(bad(M), null);
  const s = svg(M); assert.ok(/M70,35H185V135H300/.test(s), 'elbowed: out of the right side, one bend, into the left side of the target'); assert.strictEqual((s.match(/<polygon points="300,135/g) || []).length, 1, 'one arrowhead, at the target');
  O.setLine(M, ln.id, { ty: 'straight', cv: true, col: '#ff0000', lt: 'dash', w: 3, sa: 'triangle', vp: 'feeds', ivp: 'is fed by' }); assert.strictEqual(bad(M), null);
  const t = svg(M); assert.ok(t.includes('stroke="#ff0000"') && t.includes('stroke-dasharray="6 4"') && t.includes('>feeds<') && t.includes('>is fed by<') && (t.match(/<polygon/g) || []).length === 3, 'format drawn: the note and an arrowhead at each end');
  // a line ends on an entity too (help: "a visual connection between two entities")
  const l2 = O.addLine(M, 'a', a.id); assert.strictEqual(bad(M), null); assert.ok(svg(M).includes(`data-do="${l2.id}"`));
  // a line follows a deleted object away
  m.delEntity(M, 'a'); assert.ok(!M.draw.some(o => o.id === l2.id) && M.draw.some(o => o.id === ln.id), 'deleting an entity deletes the lines that end on it'); assert.strictEqual(bad(M), null);
  assert.strictEqual(O.del(M, a.id), true); assert.ok(!M.draw.some(o => o.k === 'line'), 'deleting a shape deletes its lines'); assert.strictEqual(bad(M), null);
}
// ---- title block: Project, File Name (read-only), SubModel, Author, Company, Version, Modified, Copyright (c) <year>
{
  const M = mk(), t = O.addTitle(M, { x: 600, y: 10 }, undefined, '2026-11-17');
  assert.deepStrictEqual([t.ver, t.cy, t.cr, t.md], [undefined, undefined, '2026-11-17', '2026-11-17'], 'a new block stores no Version / Author / copyright, it follows the Diagram Properties');
  const rows = O.titleRows({ M, file: 'Model1' }, t); assert.deepStrictEqual(rows.map(r => r[0]), ['Project', 'File Name', 'SubModel', 'Author', 'Company', 'Version', 'Copyright (c)']);
  assert.deepStrictEqual([rows[0][1], rows[1][1], rows[2][1], rows[5][1], rows[6][1]], ['Untitled', 'Model1', 'Main Model', '1.0', String(new Date().getFullYear())]);
  { const t2 = O.addTitle(M, { x: 9, y: 9 }, undefined, '2026-11-17'); M.au = 'Ann'; M.ve = '2.5'; for (const b of [t, t2]) { const r = O.titleRows({ M, file: 'Model1' }, b); assert.deepStrictEqual([r[3][1], r[5][1]], ['Ann', '2.5'], 'every title block, old and new, shows the live Author and Version'); } delete M.au; delete M.ve; }
  t.au = 'Ann <script>'; t.pj = 'Shop'; assert.strictEqual(bad(M), null);
  const s = svg(M, { file: 'My<File>', dg: null }); assert.ok(s.includes('Ann &#60;script&#62;') && s.includes('My&#60;File&#62;') && s.includes('Modified:  11/17/2026') && s.includes(`Copyright (c)  ${new Date().getFullYear()}</text>`));
  assert.strictEqual(O.titleRows({ M, dg: { n: 'Sales' } }, t)[2][1], 'Sales', 'the sub model name');
}
// ---- text block and the symbols of users and roles
{
  const M = mk(), x = O.addText(M, { x: 10, y: 10 }, { w: 120, h: 40 }, 'Plain\ntwo lines'); assert.strictEqual(bad(M), null);
  assert.ok((svg(M).match(/<tspan/g) || []).length === 2 && svg(M).includes('class="f-tb"'));
  const u = O.addPrincipal(M, 'user', { x: 0, y: 200 }), r = O.addPrincipal(M, 'role', { x: 200, y: 200 }); assert.deepStrictEqual([M.dbusers[0].n, M.dbroles[0].n], ['User1', 'Role1']); assert.strictEqual(bad(M), null);
  assert.ok(svg(M).includes('>User1<') && svg(M).includes('>Role1<'));
  M.dbusers = []; m.pruneDraw(M); assert.ok(!M.draw.some(o => o.k === 'user') && M.draw.some(o => o.k === 'role') && bad(M) === null, 'a deleted user takes its symbol');
  void x; void u; void r;
}
// ---- z-order, containment, copy / paste
{
  const M = mk(), a = O.addShape(M, 'rect', { x: 0, y: 0 }), b = O.addShape(M, 'rect', { x: 0, y: 0 }), c = O.addShape(M, 'rect', { x: 0, y: 0 }), ids = () => M.draw.map(o => o.id);
  O.order(M, a.id, 'front'); assert.deepStrictEqual(ids(), [b.id, c.id, a.id]); O.order(M, a.id, 'back'); assert.deepStrictEqual(ids(), [a.id, b.id, c.id]);
  O.order(M, a.id, 'forward'); assert.deepStrictEqual(ids(), [b.id, a.id, c.id]); O.order(M, a.id, 'backward'); assert.deepStrictEqual(ids(), [a.id, b.id, c.id]);
  const api = { box: id => (id === 'a' ? { x: 320, y: 60, w: 100, h: 60 } : id === 'b' ? { x: 900, y: 900, w: 100, h: 60 } : null), textW: s => s.length * 7 };
  const big = O.addShape(M, 'rect', { x: 300, y: 40 }); big.w = 200; big.h = 150; assert.deepStrictEqual(O.insideIds({ M }, big, api), ['a'], 'the entity inside, not the one outside');
  // copy: the objects and the lines between copied ones; paste: new ids, offset, into the scope shown
  const l = O.addLine(M, a.id, b.id), data = O.copyOut(M, [a.id, b.id]); assert.strictEqual(data.length, 3);
  const made = O.pasteIn(M, data, 40, 40, { lv: 'p' }); assert.strictEqual(made.length, 3); const pasted = M.draw.filter(o => made.includes(o.id));
  assert.ok(pasted.every(o => o.lv === 'p') && pasted.find(o => o.k === 'line').a !== l.a && pasted.find(o => o.id !== l.id && o.k === 'shape').x === 40); assert.strictEqual(bad(M), null);
  assert.strictEqual(O.copyOut(M, [a.id]).length, 1, 'a line needs both ends copied');
}
// ---- the model files: validation of hostile data, and the round trip
{
  const mkd = o => { const M = mk(); M.draw = [o]; return bad(M); };
  const ok = { id: 's1', k: 'shape', x: 1, y: 2 };
  assert.strictEqual(mkd(ok), null);
  for (const [why, o] of [['kind', { ...ok, k: 'iframe' }], ['key', { ...ok, onclick: 'x()' }], ['colour', { ...ok, bg: 'red" onload="x' }], ['colour 2', { ...ok, ol: 'url(javascript:x)' }], ['position', { ...ok, x: 'a' }], ['position 2', { ...ok, x: 1e12 }], ['size', { ...ok, w: -5 }],
    ['type', { ...ok, st: '<svg>' }], ['align', { ...ok, ha: 'x' }], ['name ctl', { ...ok, n: 'a\nb' }], ['font', { ...ok, tf: { f: 'a"; background:url(x)' } }], ['font 2', { ...ok, tf: { s: 2 } }], ['id', { ...ok, id: 'a b"' }], ['flag', { ...ok, fit: 'yes' }], ['level', { ...ok, lv: 'x' }], ['sub model', { ...ok, dg: 'a"b' }],
    ['title date', { id: 't', k: 'title', x: 0, y: 0, cr: '2026-1-1' }], ['title year', { id: 't', k: 'title', x: 0, y: 0, cy: 99 }], ['text', { id: 'x', k: 'text', x: 0, y: 0, t: 'a\u0000b' }], ['attach', { ...ok, ab: [{ id: 'nope' }] }],
    ['line end', { id: 'l', k: 'line', a: 'zz', b: 'a' }], ['line self', { id: 'l', k: 'line', a: 'a', b: 'a' }], ['line style', { id: 'l', k: 'line', a: 'a', b: 'b', lt: 'wavy' }], ['line arrow', { id: 'l', k: 'line', a: 'a', b: 'b', ta: 'x' }], ['line width', { id: 'l', k: 'line', a: 'a', b: 'b', w: 99 }],
    ['user', { id: 'u', k: 'user', x: 0, y: 0, ref: 'nobody' }]]) assert.ok(mkd(o), 'refused: ' + why);
  { const M = mk(); M.draw = [ok, ok]; assert.ok(bad(M), 'two with one id'); M.draw = 'x'; assert.ok(bad(M)); }
  // never reaches markup unescaped, even when a model skips validation
  { const M = mk(); M.draw = [{ id: 'q', k: 'shape', x: 0, y: 0, bg: '"><script>', tf: { f: 'x"><script>', s: 9 }, n: '<i>', t: '</text><script>alert(1)</script>' }]; const s = svg(M); assert.ok(!/<script/.test(s) && !s.includes('x"><') && s.includes('fill="#ffffff"'), 'hostile fields are not drawn raw'); }
  const M = mk(); O.addShape(M, 'hex', { x: 3, y: 4 }); O.addTitle(M, { x: 9, y: 9 }, { dg: 'sm' }, '2026-01-02'); const back = REPO.fromFiles(REPO.toFiles(M)).model;
  assert.deepStrictEqual(back.draw, M.draw, 'the project files keep the diagram objects'); assert.strictEqual(m.validate(back), null);
  assert.throws(() => REPO.toFiles({ ...M, draw: [{ id: 'x', k: 'shape', x: 0, y: 0, bg: 'zz' }] }), /Cannot write an invalid model/);
  // old files have no M.draw and are drawn as before
  const old = mk(); assert.strictEqual(svg(old).includes('data-do'), false);
}
// ---- the Business Data Object (Entity Group): drawn as a container, one entity in one object only
{
  const M = mk(), b = O.bdoAdd(M, { x: 900, y: 100 }); assert.deepStrictEqual([b.n, b.pn], ['Entity Group1', 'Entity Group1']); assert.strictEqual(O.bdoAdd(M, { x: 0, y: 0 }).n, 'Entity Group2');
  assert.ok(svg(M).includes(`data-bdo="${b.id}"`), 'an empty object is drawn where it was dropped'); assert.strictEqual(bad(M), null);
  O.bdoSetEnts(M, b, ['a']); b.root = 'a'; assert.strictEqual(bad(M), null);
  const s = svg(M); assert.ok(/<g data-bdo="[^"]+" class="bdo" transform="translate\(284,/.test(s), 'a frame round the entity it holds'); assert.ok(s.includes('Entity Group1'));
  assert.deepStrictEqual(O.bdoPool(M, M.bdo[1]).map(e => e.id), ['b'], 'the list for another object leaves out an entity already in one');
  O.bdoSetEnts(M, M.bdo[1], ['a', 'b']); assert.deepStrictEqual(M.bdo[1].ents, ['b'], 'an entity cannot join a second object');
  assert.ok(DG.bounds({ M }).x0 <= 284, 'the frame is inside the diagram bounds');
  b.pn = 'BDO_ONE'; b.note = 'about'; b.d = 'def'; assert.strictEqual(bad(M), null);
  for (const p of [{ pn: 'a\nb' }, { note: 'a\u0000' }, { x: 'z' }]) { const X = JSON.parse(JSON.stringify(M)); Object.assign(X.bdo[0], p); assert.ok(bad(X), 'refused ' + JSON.stringify(p)); }
  const rt = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(rt.bdo, M.bdo);
  m.delEntity(M, 'a'); assert.deepStrictEqual(M.bdo[0].ents, []); assert.strictEqual(M.bdo[0].root, undefined);
  O.bdoDel(M, b.id); assert.strictEqual(M.bdo.length, 1);
}
// ---- Colors & Fonts > Colors roles of the objects: a role colours an object with no colour of its own; its own colour wins
{
  const M = mk(); const sh = O.addShape(M, 'rect', { x: 10, y: 400 }); sh.t = 'Shape text'; const tx = O.addText(M, { x: 200, y: 400 }, { w: 90, h: 30 }, 'Hi'); O.addLine(M, sh.id, tx.id); O.bdoAdd(M, { x: 400, y: 400 });
  M.colors = { shb: '#aa0000', shf: '#00aa00', shx: '#0000aa', sht: '#123456', tf: '#654321', ln: '#abcdef', bot: '#fedcba', bof: '#111111', bob: '#222222' };
  const s = svg(M, { dnames: true });
  for (const c of ['fill="#aa0000" stroke="#00aa00"', 'fill:#0000aa', 'fill:#123456', 'fill:#654321', 'stroke="#abcdef"', 'fill="#fedcba"', 'stroke="#111111"', 'fill="#222222"']) assert.ok(s.includes(c), c);
  sh.bg = '#010203'; assert.ok(svg(M).includes('fill="#010203"') && !svg(M).includes('fill="#aa0000"'), 'the shape\'s own background wins');
  assert.deepStrictEqual(m.COLOR_ROLES.filter(r => !r[2]).map(r => r[0]), ['dt'], 'every role but Dimensional Type Label has a drawn sample');
  assert.deepStrictEqual(m.FONT_ROLES.filter(r => !r[2]).map(r => r[0]), ['dt'], 'every font role but Dimensional Type Label has a sample too');
}
// ---- the five arrow styles: None, Triangle, Ancient, Basic, Diamond
{
  const M = mk(), a = O.addShape(M, 'rect', { x: 10, y: 400 }), b = O.addShape(M, 'rect', { x: 300, y: 400 });
  assert.deepStrictEqual(m.DRAW_ARROWS, ['none', 'triangle', 'ancient', 'basic', 'diamond']); assert.deepStrictEqual(O.LABEL.arrows.map(x => x[1]), ['None', 'Triangle', 'Ancient', 'Basic', 'Diamond']);
  const ln = O.addLine(M, a.id, b.id), draw = (sa, ta) => { O.setLine(M, ln.id, { sa, ta }); assert.strictEqual(bad(M), null, sa + '/' + ta); return svg(M); };
  assert.ok(!/ah-|<polygon[^>]*fill="#000000" stroke="#000000" stroke-width="1"\/>/.test(draw('none', 'none').replace(/<polygon[^>]*fill="#ffffff"[^>]*>/g, '')), 'none draws no head');
  const anc = draw('none', 'ancient'), bas = draw('none', 'basic'), dia = draw('diamond', 'none');
  assert.ok(/class="ah-ancient" points="([\d.-]+,[\d.-]+ ){3}[\d.-]+,[\d.-]+" fill="#000000"/.test(anc), 'Ancient: a solid four-point head (tip, two barbs, notch)');
  assert.ok(/<polyline class="ah-basic"[^>]*fill="none"/.test(bas) && !/ah-ancient|ah-diamond/.test(bas), 'Basic: an open V, no fill');
  const dm = /class="ah-diamond" points="([^"]+)"/.exec(dia)[1].split(' ').map(q => q.split(',').map(Number)); assert.strictEqual(dm.length, 4);
  assert.ok(Math.abs(Math.hypot(dm[0][0] - dm[2][0], dm[0][1] - dm[2][1]) - 14) < .2 && Math.abs(Math.hypot(dm[1][0] - dm[3][0], dm[1][1] - dm[3][1]) - 8) < .2, 'Diamond: about 14 x 8, centred on the end');
  O.setLine(M, ln.id, { sa: 'ancient', ta: 'diamond' }); assert.strictEqual(bad(M), null); M.draw.find(o => o.id === ln.id).ta = 'arrow'; assert.ok(bad(M), 'an unknown style is refused');
}
console.log('draw objects ok');
