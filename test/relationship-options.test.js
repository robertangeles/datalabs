// run: node test/relationship-options.test.js — relationship and submodel options: identifying recursive refused, relationship flags, FK Definition/Note Synchronization, nested sub models and their Attributes tab.
const assert = require('assert');
const m = require('../model.js'), DG = require('../diagram.js'), REPO = require('../repo.js');
const E = (n, id, ...keys) => ({ id, n, x: 0, y: 0, a: keys.map((k, i) => ({ id: id + i, n: k, t: 'CHAR(10)', pk: true })) });
const M0 = (...es) => ({ v: 2, target: 'postgres', e: es, r: [], views: [] });
const bad = (M, re, why) => { const p = m.validate(M); assert.ok(p && re.test(p), why + ' (got ' + p + ')'); };

// ---- R37: an identifying recursive relationship is refused (nothing created); the other kinds still work
{
  const M = M0(E('S', 's', 'S Id'));
  assert.strictEqual(m.addRel(M, 's', 's', { ident: true, resolve: { s0: { action: 'role', name: 'Boss' } } }), null, 'identifying recursive: refused');
  assert.strictEqual(M.r.length, 0, 'nothing was created'); assert.deepStrictEqual(M.e[0].a.map(a => a.n), ['S Id'], 'no foreign key column either');
  assert.ok(m.addRel(M, 's', 's', { resolve: { s0: { action: 'role', name: 'Boss' } } }), 'non-identifying recursive is fine');
}
// ---- R26: Physical Only, NOCHECK and Not For Replication are kept and validated
{
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')), r = m.addRel(M, 'p', 'c'); Object.assign(r, { po: true, nck: true, nfr: true });
  assert.strictEqual(m.validate(M), null); const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual([back.r[0].po, back.r[0].nck, back.r[0].nfr], [true, true, true], 'round trip');
  r.nfr = 'yes'; bad(M, /relationship nfr/, 'a non-boolean flag is refused');
}
// ---- R47: Auto Rolename Prefix and FK note synchronization (stored in M.opt) and the sync itself
{
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); M.e[0].a[0].d = 'the parent key'; M.e[0].a[0].note = 'n1';
  const r = m.addRel(M, 'p', 'c'), fk = () => M.e[1].a.find(a => a.fk);
  assert.deepStrictEqual([fk().d, fk().note], ['the parent key', 'n1'], 'a new foreign key column gets the parent key\'s Definition and Note');
  M.e[0].a[0].d = 'changed'; m.syncFks(M); assert.strictEqual(fk().d, 'changed', 'Partial (default): follows while the child text equals the last copy');
  fk().note = 'mine'; M.e[0].a[0].note = 'n2'; m.syncFks(M); assert.strictEqual(fk().note, 'mine', 'a child text changed on its own breaks the tie'); M.e[0].a[0].note = 'n3'; m.syncFks(M); assert.strictEqual(fk().note, 'mine', 'and it stays broken');
  M.opt = { fkSync: 'none' }; assert.strictEqual(m.validate(M), null); M.e[0].a[0].d = 'again'; m.syncFks(M); assert.strictEqual(fk().d, 'changed', 'None: no later synchronization');
  const N = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); N.opt = { fkSync: 'none' }; N.e[0].a[0].d = 'x'; m.addRel(N, 'p', 'c'); assert.strictEqual(N.e[1].a.find(a => a.fk).d, 'x', 'None still copies when the relationship is made');
  const O = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); m.addRel(O, 'p', 'c'); O.e[0].a[0].d = 'late'; m.syncFks(O); assert.strictEqual(O.e[1].a.find(a => a.fk).d, undefined, 'a column with no recorded copy (an older model) is never touched');
  const P = M0(E('P', 'p', 'P Id')); P.opt = { rolePrefix: 'Ref ', fkSync: 'none' }; assert.strictEqual(m.validate(P), null); assert.deepStrictEqual(REPO.fromFiles(REPO.toFiles(P)).model.opt, P.opt, 'round trip');
  P.opt = { rolePrefix: 'a\u0007b' }; bad(P, /model options/, 'a control character in the prefix'); P.opt = { fkSync: 'partial' }; bad(P, /model options/, 'only None is stored'); P.opt = { rolePrefix: 'x'.repeat(129) }; bad(P, /model options/, 'too long');
  M.e[1].a.find(a => a.fk).fk.ns = { d: 1 }; bad(M, /foreign key column/, 'a bad tie record');
}
// ---- M06: nested sub models; the Attributes tab (d.ha)
{
  const M = M0(E('A', 'a', 'A Id'), E('B', 'b', 'B Id'), E('C', 'c', 'C Id'));
  const top = m.createSubmodel(M, 'Top', ['a', 'b']), kid = m.createSubmodel(M, 'Kid', ['a', 'c'], top.id);
  assert.deepStrictEqual(kid.objs.map(o => o.id), ['a'], 'a nested sub model holds only what its parent holds'); assert.strictEqual(kid.par, top.id); assert.strictEqual(m.validate(M), null);
  const deep = m.createSubmodel(M, 'Deep', ['a'], kid.id); assert.deepStrictEqual(m.submodelKids(M, top.id), [kid.id, deep.id]);
  assert.deepStrictEqual(m.submodelTree(M, undefined).map(x => [x.d.n, x.depth]), [['Top', 0], ['Kid', 1], ['Deep', 2]], 'parents first, with the depth');
  m.setSubmodelMembers(M, top.id, ['b']); assert.deepStrictEqual([kid.objs.length, deep.objs.length], [0, 0], 'removing from the parent removes from the ones nested in it');
  assert.strictEqual(m.delSubmodel(M, top.id), 3, 'deleting a sub model deletes the nested ones'); assert.strictEqual(M.diagrams.length, 0);
  const R = REPO.fromFiles(REPO.toFiles((() => { const X = M0(E('A', 'a', 'A Id')); const t = m.createSubmodel(X, 'T', ['a']), k = m.createSubmodel(X, 'K', ['a'], t.id); k.ha = { a: ['a0'] }; return X; })())).model;
  assert.deepStrictEqual([R.diagrams.find(d => d.n === 'K').par, R.diagrams.find(d => d.n === 'K').ha], [R.diagrams.find(d => d.n === 'T').id, { a: ['a0'] }], 'par and ha round trip');
  const X = M0(E('A', 'a', 'A Id')); const t = m.createSubmodel(X, 'T', ['a']);
  t.par = 'nope'; bad(X, /diagram parent/, 'unknown parent'); t.par = t.id; bad(X, /diagram parent/, 'its own parent');
  const u = m.createSubmodel(X, 'U', ['a']); t.par = u.id; u.par = t.id; bad(X, /diagram parent/, 'a loop');
  delete t.par; delete u.par; t.ha = { a: ['nope'] }; bad(X, /hidden attributes/, 'an unknown attribute'); t.ha = { a: 'a0' }; bad(X, /hidden attributes/, 'not a list'); t.ha = { 'a"b': ['a0'] }; bad(X, /hidden attributes/, 'a hostile key');
}
// ---- M11: a hidden attribute is not drawn, an ellipsis says so
{
  const M = M0(E('A', 'a', 'A Id')); M.e[0].a.push({ id: 'a9', n: 'Secret', t: 'CHAR(10)', pk: false }); const d = m.createSubmodel(M, 'S', ['a']);
  const draw = () => DG.render({ M, dg: d, phys: false }); assert.ok(draw().includes('Secret') && !draw().includes('…'), 'all shown');
  d.ha = { a: ['a9'] }; assert.ok(!draw().includes('Secret') && draw().includes('>…<'), 'hidden, with an ellipsis'); assert.ok(DG.render({ M, dg: null, phys: false }).includes('Secret'), 'the main diagram still shows it');
}
console.log('relationship-options ok');
