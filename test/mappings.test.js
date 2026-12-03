// run: node test/mappings.test.js - User-Defined Mappings: pairs in M.udm, model validation, round trip, ignored by compare and DDL.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), REPO = require('../repo.js'), UDM = require('../mappings.js'), CMP = require('../compare.js');
const clone = o => JSON.parse(JSON.stringify(o));
const model = () => { const M = { v: 2, name: 'm', target: 'postgres', e: ['Src', 'Dst', 'Third'].map((n, i) => ({ id: n.toLowerCase(), n, x: 30 + i * 200, y: 30, a: [{ id: n.toLowerCase() + 'k', n: n + 'Id', t: 'INTEGER', pk: true }] })), r: [] }; return M; };

// stored as pairs; one pair joins two different objects of this file; the definition and the note travel with it
{ const M = model(); assert.strictEqual(UDM.setFor(M, 'src', [{ id: 'third', d: 'udm def src-third' }]), null); assert.deepStrictEqual(M.udm, [{ a: 'src', b: 'third', d: 'udm def src-third' }], 'one pair of ids with its definition');
  assert.strictEqual(m.validate(M), null);
  assert.deepStrictEqual(UDM.of(M, 'src'), [{ id: 'third', d: 'udm def src-third', nt: '' }]); assert.deepStrictEqual(UDM.of(M, 'third'), [{ id: 'src', d: 'udm def src-third', nt: '' }], 'seen from either side');
  assert.ok(UDM.setFor(M, 'src', [{ id: 'src' }]), 'a mapping to itself is refused'); assert.ok(UDM.setFor(M, 'src', [{ id: 'nope' }]), 'a mapping to an unknown object is refused');
  const N = model(); UDM.setFor(N, 'src', [{ id: 'dst' }, { id: 'third', nt: 'n' }]); UDM.setFor(N, 'dst', [{ id: 'third' }]); UDM.setFor(N, 'src', [{ id: 'third' }]); assert.deepStrictEqual(N.udm.map(x => `${x.a}>${x.b}`), ['dst>third', 'src>third'], 'setFor replaces only that object\'s pairs');
  UDM.remove(N, 'third', 'dst'); assert.deepStrictEqual(N.udm.map(x => `${x.a}>${x.b}`), ['src>third'], 'delete'); UDM.remove(N, 'src', 'third'); assert.ok(!('udm' in N), 'the last one takes the key away'); }

// model validation: hostile content
{ const bad = (udm, why) => { const M = model(); M.udm = udm; assert.ok(m.validate(M), why); };
  bad('x', 'not a list'); bad([null], 'not an object'); bad([{ a: 'src', b: 'src' }], 'itself'); bad([{ a: 'src', b: 'ghost' }], 'unknown id'); bad([{ a: 'src', b: 'dst' }, { a: 'dst', b: 'src' }], 'the same pair twice');
  bad([{ a: 'src', b: 'dst', x: 1 }], 'an unknown key'); bad([{ a: 'src', b: 'dst', d: 5 }], 'a definition that is not text'); bad([{ a: 'src', b: 'dst', d: 'x'.repeat(5001) }], 'too long'); bad([{ a: 'src', b: 'dst', nt: 'a\u0000b' }], 'a control character');
  bad([{ a: '__proto__', b: 'dst' }], 'a prototype key'); bad([{ a: ['src'], b: 'dst' }], 'an array for an id'); bad(Array.from({ length: m.UDM_MAX + 1 }, () => ({ a: 'src', b: 'dst' })), 'too many');
  const M = model(); M.udm = [{ a: 'src', b: 'dst', d: '<img src=x onerror=alert(1)>\nline 2\t"quoted"' }]; assert.strictEqual(m.validate(M), null, 'markup and line breaks are text'); }

// round trip through the git format and a JSON copy
{ const M = model(); UDM.setFor(M, 'src', [{ id: 'third', d: 'def', nt: 'note' }]); const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(back.udm, M.udm, 'the folder format keeps them'); assert.deepStrictEqual(clone(M).udm, M.udm); assert.strictEqual(m.validate(back), null);
  const N = model(); assert.ok(!('udm' in REPO.fromFiles(REPO.toFiles(N)).model), 'a model without mappings has none'); }

// an object that goes takes its mappings with it (delete, and the sync every commit runs)
{ const M = model(); UDM.setFor(M, 'src', [{ id: 'third' }]); UDM.setFor(M, 'dst', [{ id: 'third' }]); m.delEntity(M, 'third'); assert.ok(!('udm' in M), 'delEntity'); assert.strictEqual(m.validate(M), null);
  const N = model(); UDM.setFor(N, 'src', [{ id: 'third' }]); N.e = N.e.filter(e => e.id !== 'third'); m.syncFks(N); assert.ok(!('udm' in N), 'syncFks drops a dangling pair'); assert.strictEqual(m.validate(N), null); }

// Compare and DDL ignore them: the same script and the same differences with and without
{ const A = model(), B = clone(A); B.e[1].a.push({ id: 'x', n: 'Extra', t: 'INTEGER' }); const C = clone(A); UDM.setFor(C, 'src', [{ id: 'third', d: 'def' }]); UDM.setFor(C, 'dst', [{ id: 'src' }]); assert.strictEqual(m.validate(C), null);
  for (const t of d.DIALECTS) assert.strictEqual(d.sql(C, t), d.sql(A, t), t + ': the DDL has no trace of a mapping');
  const rows = X => CMP.compareModels(d.toSchema(X, 'postgres'), d.toSchema(B, 'postgres'), 'postgres', {}).rows.map(r => [r.id, r.kind, r.cur, r.tgt]);
  assert.deepStrictEqual(rows(C), rows(A), 'Compare pairs by name: a mapping joins nothing'); }

// Save Matches: an independent physical model's tables matched to the logical entities they were made from
{ const M = model(); m.addPhysical(M, 'PM'); d.materialize(M, M.pm); M.e.push({ id: 'ghost', n: 'Ghost', x: 0, y: 0, a: [] }); const O = M.physical.find(p => p.id === M.pm).owned; O.entities.push({ id: 'phys', n: 'PhysOnly', x: 0, y: 0, a: [], sourceId: null });
  const pairs = UDM.matches(M); assert.deepStrictEqual(pairs.map(p => p.names), [['Src', 'Src'], ['Dst', 'Dst'], ['Third', 'Third']], 'matched by the source, then by name; a table with no logical match is left out');
  assert.strictEqual(UDM.add(M, pairs), 3); assert.strictEqual(UDM.add(M, pairs), 0, 'an existing pair is kept, not doubled'); assert.strictEqual(m.validate(M), null, 'a pair of an owned table and a logical entity is valid'); }
console.log('udm ok');
