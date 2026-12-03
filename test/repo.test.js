// run: node test/repo.test.js — the git storage format (pure; no git needed).
const assert = require('assert');
const REPO = require('../repo.js'), m = require('../model.js');
const { sample, clone, att, find } = require('./fixtures');

const M = sample();
M.name = 'Shop'; M.domains = [{ id: 'dm', n: 'Email', t: 'VARCHAR(120)', nn: true }]; att(M, 'cust', 'Email').dom = 'dm';
M.glossary = [{ id: 'g1', term: 'Customer', abbr: 'cust', def: 'Buys' }]; M.naming = { style: 'snake', requireTerms: false };
M.diagrams = [{ id: 'sa', n: 'Sales', objs: [{ id: 'cust', x: 5, y: 6 }, { id: 'ord', x: 300, y: 6 }] }];
find(M, 'cust').d = 'Buyers';

const files = REPO.toFiles(M);
// layout: one file per object, definitions without coordinates
assert.ok(files.has('model.json') && files.has('layout/main.json') && files.has('entities/cust.json') && files.has('relationships/' + M.r[0].id + '.json') && files.has('diagrams/sa.json') && files.has('domains/dm.json') && files.has('glossary/g1.json') && files.has('views/v1.json'));
assert.strictEqual(files.size, 1 + 1 + M.e.length + M.r.length + (M.sc || []).length + M.views.length + 1 + 1 + 1);
assert.ok(!/"x"|"y"/.test(files.get('entities/cust.json')), 'no coordinates in an entity file');
assert.ok(!/"x"|"y"/.test(files.get('views/v1.json')));
// canonical text: sorted keys, LF, trailing newline, 2-space indent
for (const [p, t] of files) { assert.ok(t.endsWith('}\n') && !t.includes('\r'), p); assert.strictEqual(t, REPO.stable(JSON.parse(t)), p + ' is canonical'); }
const keys = JSON.parse(files.get('entities/cust.json')); assert.deepStrictEqual(Object.keys(keys), [...Object.keys(keys)].sort());
// round trip: exactly the same model (entity order is canonical, not insertion order)
{
  const { model, warnings } = REPO.fromFiles(files);
  assert.deepStrictEqual(warnings, []);
  const norm = X => { const c = clone(X); c.e.sort((a, b) => a.id.localeCompare(b.id)); c.r.sort((a, b) => a.id.localeCompare(b.id)); c.views.sort((a, b) => a.id.localeCompare(b.id)); c.diagrams[0].objs.sort((a, b) => a.id.localeCompare(b.id)); return c; };
  const back = clone(model); back.e.sort((a, b) => a.id.localeCompare(b.id)); back.r.sort((a, b) => a.id.localeCompare(b.id)); back.views.sort((a, b) => a.id.localeCompare(b.id)); back.diagrams[0].objs.sort((a, b) => a.id.localeCompare(b.id));
  assert.deepStrictEqual(back, norm(M));
  assert.strictEqual(m.validate(model), null);
}
// deterministic: the same model always produces byte-identical files, whatever order its arrays were in
{
  const S = clone(M); S.e.reverse(); S.r.reverse(); S.views.reverse();
  const a = REPO.toFiles(S), b = REPO.toFiles(M);
  assert.deepStrictEqual([...a].sort(), [...b].sort(), 'insertion order does not leak into the files');
  assert.deepStrictEqual(REPO.toFiles(REPO.fromFiles(files).model), files, 'files -> model -> files is a fixed point');
}
// the point of the format: a change touches only the files that changed
{
  const diffFiles = (A, B) => [...B].filter(([p, t]) => A.get(p) !== t).map(([p]) => p).concat([...A.keys()].filter(p => !B.has(p))).sort();
  const base = REPO.toFiles(M);
  const moved = clone(M); find(moved, 'prod').x += 100; assert.deepStrictEqual(diffFiles(base, REPO.toFiles(moved)), ['layout/main.json'], 'moving a box changes only the layout file');
  const edited = clone(M); att(edited, 'prod', 'Sku').t = 'VARCHAR(40)'; assert.deepStrictEqual(diffFiles(base, REPO.toFiles(edited)), ['entities/prod.json'], 'editing a column changes one entity file');
  const added = clone(M); added.e.push({ id: 'zz9', n: 'Zebra', x: 0, y: 0, a: [{ id: 'zz9pk', n: 'id', t: 'INTEGER', pk: true }] }); assert.deepStrictEqual(diffFiles(base, REPO.toFiles(added)), ['entities/zz9.json', 'layout/main.json']);
  const removed = clone(M); m.delEntity(removed, 'emp'); const d = diffFiles(base, REPO.toFiles(removed)); assert.ok(d.includes('entities/emp.json') && d.includes('layout/main.json') && d.every(p => /^(entities|relationships|layout)\//.test(p)), d.join());
  // two people edit DIFFERENT columns of the same entity: the changes are in different lines of the same file (git can merge them)
  const A = clone(M), B = clone(M); att(A, 'cust', 'Email').t = 'VARCHAR(200)'; att(B, 'cust', 'Active').d = 'flag';
  const [fa, fb, f0] = [A, B, M].map(X => REPO.toFiles(X).get('entities/cust.json').split('\n'));
  const lines = (x) => x.map((l, i) => l !== f0[i] ? i : -1).filter(i => i >= 0);
  assert.ok(lines(fa).length && lines(fb).length && lines(fa).every(i => !lines(fb).includes(i)) && Math.min(...lines(fb)) - Math.max(...lines(fa)) > 1, 'edits to different columns are far enough apart for a clean line-level merge');
}
// unknown files are ignored; a missing layout falls back to a grid with a warning
{
  const f2 = new Map(files); f2.set('README.md', '# hello'); f2.set('entities/notes.txt', 'x'); f2.set('future/thing.json', '{}'); f2.delete('layout/main.json');
  const { model, warnings } = REPO.fromFiles(f2);
  assert.strictEqual(model.e.length, M.e.length); assert.ok(/had no saved position/.test(warnings[0]), warnings.join());
  assert.ok(model.e.every(e => Number.isFinite(e.x) && Number.isFinite(e.y)));
}
// errors say what is wrong
{
  const bad = (mut, re) => { const f = new Map(files); mut(f); assert.throws(() => REPO.fromFiles(f), re); };
  bad(f => f.delete('model.json'), /no model\.json/);
  bad(f => f.set('model.json', '{nope'), /model\.json is not valid JSON/);
  bad(f => f.set('model.json', '{"v":2}'), /no format number/);
  bad(f => f.set('model.json', '{"format":99}'), /format 99/);
  bad(f => f.set('entities/cust.json', '{'), /entities\/cust\.json is not valid JSON/);
  bad(f => f.set('entities/cust.json', JSON.stringify({ id: 'other', n: 'x', a: [] })), /id inside the file does not match/);
  bad(f => f.set('relationships/zzz.json', JSON.stringify({ id: 'zzz', p: 'cust', c: 'ghost' })), /inconsistent/);
  bad(f => f.set('entities/cust.json', JSON.stringify({ ...JSON.parse(files.get('entities/cust.json')), n: 'bad\nname' })), /inconsistent/);
  // a hostile repository: ids that are not safe file names are never accepted, and nothing outside the managed layout is read
  const f = new Map(files); f.set('entities/../../etc.json', '{}'); f.set('entities/a b.json', '{"id":"a b"}'); assert.strictEqual(REPO.fromFiles(f).model.e.length, M.e.length);
}
assert.throws(() => REPO.toFiles({ e: [{ id: 'x/../y', n: 'a', x: 0, y: 0, a: [] }], r: [] }), /invalid model/, 'unsafe ids can never become file names');
// what the format owns
assert.ok(REPO.isManaged('entities/ab12.json') && REPO.isManaged('model.json') && REPO.isManaged('layout/main.json') && !REPO.isManaged('README.md') && !REPO.isManaged('entities/../x.json') && !REPO.isManaged('locks/a.json') && !REPO.isManaged('.git/config'));
assert.deepStrictEqual(REPO.describe('entities/ab12.json'), { kind: 'entity', id: 'ab12' }); assert.deepStrictEqual(REPO.describe('layout/main.json'), { kind: 'layout' }); assert.strictEqual(REPO.describe('x').kind, 'other');
console.log('repo ok');
