// run: node test/entity-display.test.js — the facts the entity colour/font dialog, Colors & Fonts > Colors, Comments and Resize store, and how the diagram draws them
const assert = require('assert'), MD = require('./../model.js'), DG = require('./../diagram.js'), RP = require('./../repo.js');
const { sample, clone, find } = require('./fixtures');
const bad = (M, re) => { const v = MD.validate(M); assert.ok(v && re.test(v), `expected a problem matching ${re}, got ${v}`); };
const ctx = M => ({ M, dg: null, phys: false, target: 'postgres', level: 'logical', types: true, detail: 'all' });

{ // each fact is accepted and refused as a unit; a hostile value never reaches a style attribute
  const M = sample(), c = find(M, 'cust');
  Object.assign(c, { bg: '#ffeecc', ol: '#112233', fc: { en: '#ff0000', pk: '#00aa00' }, ff: { en: { f: 'Courier New', s: 14, b: true } }, cmt: ['one', 'two\nlines'], sz: { w: 200, h: 120 } });
  M.colors = { mb: '#eeeeee', ef: '#123456', fpk: '#ab0000' }; M.cinh = { rl: true, fpk: true };
  assert.strictEqual(MD.validate(M), null);
  for (const [k, v, re] of [['bg', 'red;}x{', /background/], ['ol', '#12345', /outline/], ['fc', { en: 'red' }, /text colours/], ['fc', { zz: '#ffffff' }, /text colours/], ['ff', { en: { f: 'x";}body{x:y' } }, /fonts/], ['ff', { zz: { s: 12 } }, /fonts/],
    ['cmt', 'text', /comments/], ['cmt', [''], /comments/], ['cmt', [5], /comments/], ['cmt', ['a\u0000b'], /comments/], ['sz', { w: 10, h: 100 }, /size/], ['sz', { w: 100.5, h: 100 }, /size/], ['sz', { w: 100, h: 100, x: 1 }, /size/]]) {
    const N = clone(M); find(N, 'cust')[k] = v; bad(N, re);
  }
  for (const [k, v, re] of [['colors', { mb: 'red' }, /colours/], ['colors', { nope: '#ffffff' }, /colours/], ['colors', [], /colours/], ['cinh', { mb: true }, /inheritance/], ['cinh', { rl: 'yes' }, /inheritance/]]) { const N = clone(M); N[k] = v; bad(N, re); }
  const F = RP.fromFiles(RP.toFiles(M)).model, c2 = find(F, 'cust'); // they survive save and open
  assert.deepStrictEqual([c2.bg, c2.ol, c2.fc, c2.cmt, c2.sz, F.colors, F.cinh], [c.bg, c.ol, c.fc, c.cmt, c.sz, M.colors, M.cinh]);
}

{ // the diagram: the entity's own colours win over the model's roles, an inherited key may take the parent's foreground, a manual size sets the box and clips the text
  const M = sample(), c = find(M, 'cust'), o = find(M, 'ord');
  assert.ok(!/style="fill:#ffeecc/.test(DG.render(ctx(M))), 'nothing set: nothing drawn differently');
  M.colors = { eb: '#aabbcc', ef: '#334455', et: '#654321', fpk: '#bb0000', rl: '#00bb00' };
  let svg = DG.render(ctx(M)); assert.ok(svg.includes('fill:#aabbcc') && svg.includes('stroke:#334455') && svg.includes('fill:#654321') && svg.includes('stroke:#00bb00'), 'the model roles apply');
  c.bg = '#ffeecc'; c.ol = '#112233'; c.fc = { en: '#ff0000' }; c.ff = { en: { s: 20, i: true, u: true } };
  const g = DG.render(ctx(M)).split('<g data-e=').find(x => x.startsWith('"cust"'));
  assert.ok(g.includes('fill:#ffeecc') && g.includes('stroke:#112233') && g.includes('fill:#ff0000;font-size:20px;font-style:italic;text-decoration:underline'), g.slice(0, 700));
  const w0 = DG.wOf(ctx(M), c), h0 = DG.H(c, ctx(M)); c.sz = { w: 120, h: 60 };
  assert.deepStrictEqual([DG.wOf(ctx(M), c), DG.H(c, ctx(M))], [120, 60]); assert.ok(w0 !== 120 || h0 !== 60);
  assert.ok(DG.render(ctx(M)).includes('<clipPath id="cl-cust">'), 'the text is clipped to the box'); delete c.sz;
  M.cinh = { fpk: true }; o.a.push({ id: 'zz', n: 'CustKey', t: 'INT', pk: true, fk: { rel: M.r[0].id, ref: c.a[0].id } }); // an inherited primary key in another entity
  const og = DG.render(ctx(M)).split('<g data-e=').find(x => x.startsWith(`"${o.id}"`));
  assert.ok(og.includes('fill:#112233'), 'Inherit from parent entity foreground: the parent\'s outline');
  M.cinh = {}; assert.ok(DG.render(ctx(M)).split('<g data-e=').find(x => x.startsWith(`"${o.id}"`)).includes('fill:#bb0000'), 'without it the role colour');
  assert.ok(!DG.render({ ...ctx(M), sel: 'cust' }).includes('class="rh"') === false, 'a selected entity shows its handles');
  assert.strictEqual((DG.render({ ...ctx(M), sel: 'cust' }).match(/class="rh"/g) || []).length, 8, 'eight handles');
  assert.ok(!DG.render(ctx(M)).includes('class="rh"'), 'none when nothing is selected');
}
{ // a Logical Only key is kept in the model but left out of the generated database
  const D = require('./../ddl.js'), M = sample(), c = find(M, 'cust');
  c.ak = [{ id: 'k1', n: 'ak_local', cols: [c.a[1].id], lo: true }, { id: 'k2', n: 'ak_real', cols: [c.a[2].id] }]; c.idx = [{ id: 'k3', n: 'ie_local', cols: [c.a[1].id], uq: false, ie: true, lo: true }, { id: 'k4', n: 'ie_real', cols: [c.a[2].id], uq: false, ie: true }];
  assert.strictEqual(MD.validate(M), null);
  const sql = D.sql(M, 'postgres', { akIdx: true, ieIdx: true }); assert.ok(/ak_real/.test(sql) && /ie_real/.test(sql) && !/ak_local|ie_local/.test(sql), sql);
  for (const k of ['cx']) { const N = clone(M); find(N, 'cust')[k] = { all: true, nt: true, tn: true, idx: true }; assert.strictEqual(MD.validate(N), null); find(N, 'cust')[k] = { zz: true }; bad(N, /compare options/); }
  const N = clone(M); find(N, 'cust').a[0].cx = { nul: true, idp: true }; assert.strictEqual(MD.validate(N), null); find(N, 'cust').a[0].cx = { nul: false }; bad(N, /compare options/); find(N, 'cust').a[0].cx = { zz: true }; bad(N, /compare options/);
}
console.log('entity-display ok');
