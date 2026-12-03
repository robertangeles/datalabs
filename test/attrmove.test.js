// run: node test/attrmove.test.js - the Move tool.
const assert = require('assert');
const m = require('../model.js'), A = require('../attrmove.js'), DG = require('../diagram.js');
const clone = o => JSON.parse(JSON.stringify(o));
// The test model: Src (PK SId, SName, SNote), Dst (PK DId, DName; SName, DNote), Third (PK TId); Dst is the parent of Src (non-identifying, mandatory)
function model() {
  const M = { v: 2, name: 'm', target: 'postgres', e: [
    { id: 'src', n: 'Src', x: 0, y: 0, a: [{ id: 'sid', n: 'SId', t: 'INTEGER', pk: true }, { id: 'sname', n: 'SName', t: 'VARCHAR(20)' }, { id: 'snote', n: 'SNote', t: 'VARCHAR(40)' }] },
    { id: 'dst', n: 'Dst', x: 0, y: 0, a: [{ id: 'did', n: 'DId', t: 'INTEGER', pk: true }, { id: 'dname', n: 'DName', t: 'VARCHAR(20)' }, { id: 'dsname', n: 'SName', t: 'VARCHAR(20)' }, { id: 'dnote', n: 'DNote', t: 'VARCHAR(40)' }] },
    { id: 'third', n: 'Third', x: 0, y: 0, a: [{ id: 'tid', n: 'TId', t: 'INTEGER', pk: true }] }], r: [] };
  m.addRel(M, 'dst', 'src', { ident: false, opt: false }); m.syncFks(M); return M;
}
const names = (M, id, pk) => M.e.find(e => e.id === id).a.filter(a => pk === undefined || !!a.pk === pk).map(a => a.n);
const go = (M, src, ent, o) => { const r = A.drop(M, src, ent, o); m.syncFks(M); assert.ok(!r.error, r.error); assert.strictEqual(m.validate(M), null); return r; };

// plain non-key SNote Src to Dst, dropped on Dst's last row DNote: gone from Src, after DNote in Dst
{ const M = model(); go(M, 'snote', 'dst', { area: 'nonkey', after: 'dnote' });
  assert.deepStrictEqual(names(M, 'src'), ['SId', 'SName', 'DId'], 'moved out of Src'); assert.deepStrictEqual(names(M, 'dst'), ['DId', 'DName', 'SName', 'DNote', 'SNote'], 'inserted after the dropped-on row'); }
// the same with Ctrl: stays in Src, copy keeps the name
{ const M = model(); go(M, 'snote', 'third', { area: 'nonkey', after: 'tid', copy: true }); assert.ok(names(M, 'src').includes('SNote'), 'stays'); assert.deepStrictEqual(names(M, 'third'), ['TId', 'SNote'], 'the copy keeps its name'); }
// plain move of SName into Dst that has SName: SName_1, inserted after the dropped-on row
{ const M = model(); go(M, 'sname', 'dst', { area: 'nonkey', after: 'dname' }); assert.deepStrictEqual(names(M, 'dst'), ['DId', 'DName', 'SName_1', 'SName', 'DNote'], 'SName_1 after the dropped-on row'); }
// Ctrl copy clash: SNote_1, a later paste of another copy gives SNote_2
{ const M = model(); go(M, 'snote', 'dst', { area: 'nonkey', after: 'dnote', copy: true }); go(M, 'snote', 'dst', { area: 'nonkey', after: null, copy: true }); go(M, 'snote', 'dst', { area: 'nonkey', after: null, copy: true });
  assert.deepStrictEqual(names(M, 'dst').filter(n => /^SNote/.test(n)), ['SNote', 'SNote_1', 'SNote_2'], 'the next free suffix'); }
// PK SId dropped on a key row of Dst: stays PK after that key row; Src is left with an empty key area
{ const M = model(); go(M, 'sid', 'dst', { area: 'key', after: 'did' });
  assert.deepStrictEqual(names(M, 'dst', true), ['DId', 'SId'], 'still a key, after the dropped-on key row'); assert.ok(!M.e[0].a.some(a => a.pk), 'Src has an empty key area'); }
// the same PK dropped on a row of the non-key area: becomes a non-key attribute, inserted after that row
{ const M = model(); go(M, 'sid', 'dst', { area: 'nonkey', after: 'dname' }); const a = M.e[1].a.find(x => x.n === 'SId');
  assert.ok(!a.pk, 'no longer a key'); assert.deepStrictEqual(names(M, 'dst'), ['DId', 'DName', 'SId', 'SName', 'DNote']); }
// FK attribute DId (FK) of Src dragged to Third: Src keeps it; Third gets a NEW plain non-key DId
{ const M = model(); const fk = M.e[0].a.find(a => a.fk); assert.ok(fk, 'Src has DId (FK)'); go(M, fk.id, 'third', { area: 'nonkey', after: 'tid' });
  assert.ok(M.e[0].a.some(a => a.fk && a.n === 'DId'), 'Src keeps DId (FK)'); const c = M.e[2].a.find(a => a.n === 'DId'); assert.ok(c && !c.fk && !c.pk, 'Third has a plain non-key DId'); assert.strictEqual(c.t, 'INTEGER', 'with the parent key type'); }
{ const M = model(); const fk = M.e[0].a.find(a => a.fk); go(M, fk.id, 'third', { area: 'nonkey', after: 'tid', copy: true }); assert.ok(M.e[0].a.some(a => a.fk), 'Ctrl gives the same result'); assert.ok(M.e[2].a.some(a => a.n === 'DId' && !a.fk)); }
// non-key DNote dropped on Dst's own name area: the FIRST key attribute (above DId); the relationship propagates DNote (FK) into the child Src
{ const M = model(); go(M, 'dnote', 'dst', { area: 'name', after: null }); assert.deepStrictEqual(names(M, 'dst', true), ['DNote', 'DId'], 'first key attribute');
  assert.ok(M.e[0].a.some(a => a.n === 'DNote' && a.fk), 'DNote (FK) is propagated into Src'); }
// PK DNote (it has an inherited FK child in Src) moved to Third's non-key area: removed from Dst, its FK disappears from Src, plain non-key in Third
{ const M = model(); go(M, 'dnote', 'dst', { area: 'name', after: null }); const pkId = M.e[1].a.find(a => a.n === 'DNote').id;
  go(M, pkId, 'third', { area: 'nonkey', after: 'tid' }); assert.ok(!M.e[1].a.some(a => a.n === 'DNote'), 'removed from Dst'); assert.ok(!M.e[0].a.some(a => a.n === 'DNote'), 'the FK is gone from Src');
  const c = M.e[2].a.find(a => a.n === 'DNote'); assert.ok(c && !c.pk && !c.fk, 'plain non-key in Third'); }
// properties carried: datatype, NOT NULL, column name, definition
{ const M = model(); Object.assign(M.e[0].a[2], { t: 'CHAR(1030)', nn: true, pn: 'SNotesnote_col', d: 'def of snote' }); go(M, 'snote', 'third', { area: 'nonkey', after: 'tid' }); const c = M.e[2].a.find(a => a.n === 'SNote');
  assert.deepStrictEqual([c.t, c.nn, c.pn, c.d], ['CHAR(1030)', true, 'SNotesnote_col', 'def of snote']); }
// a name clash is not case sensitive; the source model is left as it was when the drop is refused
{ const M = model(), before = clone(M); assert.ok(A.drop(M, 'snote', 'nope', {}).error); assert.ok(A.drop(M, 'snote', 'dst', { after: 'nope' }).error); assert.deepStrictEqual(M, before, 'a refused drop changes nothing'); assert.strictEqual(A.clash({ a: [{ n: 'Abc' }] }, 'abc'), 'abc_1'); }
// reordering inside one entity keeps the attribute (same-entity moves are in place)
{ const M = model(); const r = go(M, 'dnote', 'dst', { area: 'nonkey', after: 'dname' }); assert.strictEqual(r.id, 'dnote'); assert.deepStrictEqual(names(M, 'dst'), ['DId', 'DName', 'DNote', 'SName']); }
// one hostile name is data: nothing is interpreted
{ const M = model(); M.e[0].a[2].n = '<img src=x onerror=alert(1)>'; go(M, 'snote', 'third', { area: 'nonkey', after: 'tid' }); assert.strictEqual(M.e[2].a[1].n, '<img src=x onerror=alert(1)>'); }

// the drop target (diagram.js rowAt: the row under the pointer is the row dropped on)
{ const M = model(), c = { M, dg: null, phys: false, target: 'postgres' }, dst = M.e[1], HEAD = 28, ROW = 20;
  assert.strictEqual(DG.rowAt(c, dst, 10).area, 'name', 'the header is the name area');
  let r = DG.rowAt(c, dst, HEAD + 3 + 5); assert.deepStrictEqual([r.area, r.after, r.on], ['key', 'did', true], 'the key row');
  r = DG.rowAt(c, dst, HEAD + ROW + 9 + 5); assert.deepStrictEqual([r.area, r.after], ['nonkey', 'dname'], 'the first non-key row');
  r = DG.rowAt(c, dst, HEAD + ROW + 5); assert.deepStrictEqual([r.area, r.after, r.on], ['key', 'did', false], 'the divider gap belongs to the key row above');
  r = DG.rowAt(c, dst, 500); assert.deepStrictEqual([r.area, r.after, r.on], ['nonkey', 'dnote', false], 'below the last row is after the last row');
  r = DG.rowAt({ ...c, detail: 'names' }, dst, 100); assert.deepStrictEqual([r.area, r.after], ['nonkey', null], 'an entity that shows no rows takes it at the end');
  const svg = DG.render({ ...c, mv: { src: 'dnote', drop: { e: 'third', y: 51 } } }); assert.ok(svg.includes('class="mvsrc"') && svg.includes('class="mvline"'), 'the source row is painted grey and a line is drawn under the drop row'); assert.ok(!DG.render(c).includes('mvsrc')); }
console.log('attrmove ok');
