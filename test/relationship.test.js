// run: node test/relationship.test.js — relationships: type, existence, cardinality, keys, role names, delete, notations.
const assert = require('assert');
const m = require('../model.js'), DG = require('../diagram.js'), REPO = require('../repo.js');
const E = (n, id, ...keys) => ({ id, n, x: 0, y: 0, a: keys.map((k, i) => ({ id: id + i, n: k, t: 'CHAR(10)', pk: true })) });
const M0 = (...es) => ({ v: 2, target: 'postgres', e: es, r: [], views: [] });
const names = (M, id) => M.e.find(e => e.id === id).a.map(a => a.n);
const role = (name) => ({ action: 'role', name });

// ---- accessors, defaults, the One-to-One kind, migration of old models
{
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id'));
  const r = m.addRel(M, 'p', 'c');
  assert.deepStrictEqual([m.relType(r), m.relOpt(r), m.relCard(r), m.relCardText(r)], ['nonid', false, 'zm', 'One to Zero or More'], 'default: non-identifying, mandatory, one to zero or more');
  assert.deepStrictEqual(names(M, 'c'), ['C Id', 'P Id'], 'the foreign key has the parent key\'s own name');
  const one = m.addRel(M, 'p', 'c', { card: '1:1', opt: true });
  assert.ok(one.card === '1:N' && one.cd === 'zo' && one.opt && !one.ident && m.relIsOneToOne(one), 'One-to-One = non-identifying, optional, cardinality Z');
  assert.strictEqual(m.relCardText(one), 'Zero or One to Zero or One (Z)', 'the label prefix follows the existence');
  m.setRelCard(r, 'n', 3); assert.deepStrictEqual([r.cd, r.cn, m.relCardN(r), m.relCardText(r)], ['n', 3, 3, 'One to Exactly: 3']);
  m.setRelCard(r, 'om'); assert.ok(r.cd === 'om' && r.cn === undefined && m.relCardText(r) === 'One to One or More (P)');
  m.setRelCard(r, 'zm'); assert.ok(r.cd === undefined, 'zero or more is the absent default');
  // an old model: 1:1 (not a subtype) becomes cardinality Z, an old N:M gets the default existence; idempotent
  const old = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id'), E('S', 's', 'S Id'));
  old.r.push({ id: 'a', p: 'p', c: 'c', ident: false, card: '1:1', opt: false }, { id: 'b', p: 'p', c: 's', ident: false, card: 'N:M', opt: false }, { id: 'x', p: 'c', c: 's', ident: true, card: '1:1', opt: false, sub: 'x' });
  m.syncFks(old); const after = JSON.stringify(old); m.syncFks(old); assert.strictEqual(JSON.stringify(old), after, 'idempotent');
  const [a, b, x] = old.r; assert.deepStrictEqual([a.card, a.cd, a.opt], ['1:N', 'zo', false], 'lossless: the existence stays'); assert.deepStrictEqual([b.card, b.opt, b.copt], ['N:M', true, true]); assert.deepStrictEqual([x.card, x.sub, x.sc, x.ident, old.sc], ['1:N', undefined, undefined, true, undefined], 'this old subtype has a key of its own, so it is no longer one to one: it becomes a plain identifying relationship');
  assert.strictEqual(m.validate(old), null);
}

// ---- keys: a parent without a key, keys added later, role names unify across relationships, unticking removes
{
  const M = M0(E('UP', 'p'), E('UC', 'c', 'UC Id'));
  const r = m.addRel(M, 'p', 'c'); assert.ok(r, 'a parent without a key is allowed'); assert.deepStrictEqual(names(M, 'c'), ['UC Id']);
  M.e[0].a.push({ id: 'k1', n: 'Code', t: 'CHAR(10)', pk: true }); m.syncFks(M); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code'], 'a key added to the parent later propagates');
  const r2 = m.addRel(M, 'p', 'c', { resolve: { k1: role('Alt') } }); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code', 'Alt'], 'a role name replaces the column name entirely');
  M.e[0].a.push({ id: 'k2', n: 'Code2', t: 'CHAR(10)', pk: true }); assert.deepStrictEqual(m.syncFks(M), []);
  assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code', 'Alt', 'Code2'], 'the new key reaches both relationships as ONE unified column, no second role column');
  assert.strictEqual(m.fkLinks(M.e[1].a[3]).length, 2);
  M.e[0].a.find(a => a.id === 'k2').pk = false; m.syncFks(M); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code', 'Alt'], 'unticking the parent key removes the child column; the others stay');
  assert.strictEqual(m.setRole(M, r2.id, 'k1', 'Billing'), true); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code', 'Billing']);
  assert.strictEqual(m.setRole(M, r2.id, 'k1', 'Code'), false, 'a name already used in the child is refused'); assert.strictEqual(m.setRole(M, r2.id, 'k1', ''), true, 'removing the role while a sibling column has the key\'s own name: the relationship shares it again'); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code']); assert.strictEqual(m.fkLinks(M.e[1].a[1]).length, 2);
}

// ---- Duplicate Attribute: what each answer leaves, and what deleting the relationship does afterwards
{
  const mk = act => { const M = M0(E('UP', 'p', 'Code'), E('UC', 'c', 'UC Id')); M.e[1].a.push({ id: 'nat', n: 'Code', t: 'CHAR(10)', pk: false }); const r = m.addRel(M, 'p', 'c', { resolve: { p0: act } }); return { M, r }; };
  const plan = m.fkPlan(M0(E('UP', 'p', 'Code'), Object.assign(E('UC', 'c', 'UC Id'), { a: [...E('UC', 'c', 'UC Id').a, { id: 'n', n: 'Code', t: 'CHAR(10)' }] })), 'p', 'c'); assert.strictEqual(plan[0].kind, 'native');
  let { M, r } = mk({ action: 'unify' }); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code']); assert.ok(M.e[1].a[1].fk.nat); m.deleteRel(M, r.id); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code'], 'unify: the native attribute stays'); assert.ok(!M.e[1].a[1].fk);
  ({ M, r } = mk({ action: 'replace' })); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code']); m.deleteRel(M, r.id); assert.deepStrictEqual(names(M, 'c'), ['UC Id'], 'replace: both go');
  ({ M, r } = mk(role('Alt Code'))); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code', 'Alt Code']); m.deleteRel(M, r.id); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Code'], 'rolename: the FK goes, the native stays');
  ({ M, r } = mk({ action: 'rename', name: 'Old Code' })); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Old Code', 'Code']); m.deleteRel(M, r.id); assert.deepStrictEqual(names(M, 'c'), ['UC Id', 'Old Code'], 'change existing name: not renamed back');
}

// ---- Make Foreign Keys Native
{
  const M = M0(E('P2', 'p', 'P2 Id'), E('C2', 'c', 'C2 Id'), E('P3', 'q', 'P3 Id'));
  const id = m.addRel(M, 'p', 'c', { ident: true }), ni = m.addRel(M, 'q', 'c', { opt: true });
  assert.ok(M.e[1].a.find(a => a.n === 'P2 Id').pk, 'an identifying foreign key is in the key');
  m.deleteRel(M, ni.id, { native: true }); const n3 = M.e[1].a.find(a => a.n === 'P3 Id'); assert.ok(n3 && !n3.fk && !n3.pk, 'native, non-key');
  m.deleteRel(M, id.id, { native: true }); const n2 = M.e[1].a.find(a => a.n === 'P2 Id'); assert.ok(n2 && !n2.fk && n2.pk, 'identifying: a native primary key column');
  assert.strictEqual(m.validate(M), null);
  const N = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); const r = m.addRel(N, 'p', 'c'); m.deleteRel(N, r.id); assert.deepStrictEqual(names(N, 'c'), ['C Id'], 'default: the foreign key is removed');
}

// ---- change of type (CER Notes): identifying <-> non-identifying <-> non-specific
{
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); const r = m.addRel(M, 'p', 'c'), fk = () => M.e[1].a.find(a => a.n === 'P Id');
  assert.ok(fk() && !fk().pk); m.setRelType(M, r.id, 'ident'); assert.ok(fk().pk && r.ident && !r.opt, 'non-identifying -> identifying: non-key to key');
  m.setRelType(M, r.id, 'nonid'); assert.ok(fk() && !fk().pk, 'identifying -> non-identifying');
  m.setRelType(M, r.id, 'nm'); assert.ok(!fk() && r.card === 'N:M' && r.opt && r.copt && m.relType(r) === 'nm', 'either -> non-specific: the child keeps no FK');
  m.setRelType(M, r.id, 'ident'); assert.ok(fk() && fk().pk && r.card === '1:N', 'non-specific -> identifying: the child inherits the parent key as key');
  m.setRelType(M, r.id, 'nm'); m.setRelType(M, r.id, 'nonid'); assert.ok(fk() && !fk().pk, 'non-specific -> non-identifying');
  const S = M0(E('S', 's', 'S Id')); const rec = m.addRel(S, 's', 's', { resolve: { s0: role('Boss') } }); m.setRelType(S, rec.id, 'ident'); assert.ok(!rec.ident, 'a recursive relationship cannot be identifying');
}

// ---- recursive relationships: a role name for at least one key, mandatory is not forced optional, a later key asks
{
  const M = M0(E('Cust', 'c', 'Customer Identifier'));
  assert.strictEqual(m.addRel(M, 'c', 'c'), null, 'a role name is required'); const r = m.addRel(M, 'c', 'c', { resolve: { c0: role('Referred By') } });
  assert.deepStrictEqual([r.opt, r.ident], [false, false], 'not forced optional'); assert.deepStrictEqual(names(M, 'c'), ['Customer Identifier', 'Referred By']);
  M.e[0].a.push({ id: 'k2', n: 'Customer Code', t: 'CHAR(10)', pk: true });
  assert.deepStrictEqual(m.syncFks(M).map(x => x.kind), ['recursive'], 'a key added later asks for a role name');
  assert.deepStrictEqual(m.syncFks(M, { [r.id + ':k2']: { action: 'self' } }), [], 'blank answer: the key is its own foreign key');
  assert.deepStrictEqual([names(M, 'c'), !!M.e[0].a.find(a => a.id === 'k2').fk], [['Customer Identifier', 'Referred By', 'Customer Code'], false], 'no new column: the key column itself is the foreign key');
  assert.deepStrictEqual(m.relFkPairs(M, r), [{ key: 'c0', col: M.e[0].a.find(a => a.n === 'Referred By').id }, { key: 'k2', col: 'k2' }], 'the FK column list names the native key column for the self key');
  assert.deepStrictEqual(r.sk, ['k2']); assert.strictEqual(m.validate(M), null);
  M.e[0].a.find(a => a.id === 'k2').pk = false; m.syncFks(M); assert.strictEqual(r.sk, undefined, 'a key that is no longer one leaves the list');
  const two = M0(E('X', 'x', 'A', 'B')); const r2 = m.addRel(two, 'x', 'x', { resolve: { x0: role('Parent A') } }); assert.ok(r2 && r2.sk[0] === 'x1', 'two keys, one role name: the other is its own foreign key');
  const R = REPO.fromFiles(REPO.toFiles(two)).model; assert.deepStrictEqual(R.r[0].sk, ['x1'], 'round trips');
  const ns = m.addRel(M0(E('Y', 'y', 'Y Id')), 'y', 'y', { card: 'N:M' }); assert.ok(ns, 'a recursive non-specific relationship is allowed');
}

// ---- non-specific: no foreign keys; resolveNM names the junction "<Parent> <Child>", columns keep the parent key names (clash: "<Parent> <key>")
{
  const M = M0(E('P5', 'p', 'P5 Id'), E('C5', 'c', 'C5 Id')); const r = m.addRel(M, 'p', 'c', { card: 'N:M' });
  assert.deepStrictEqual([names(M, 'p'), names(M, 'c')], [['P5 Id'], ['C5 Id']], 'no attribute is added to either entity'); const j = m.resolveNM(M, r.id);
  assert.strictEqual(j.n, 'P5 C5'); assert.deepStrictEqual(j.a.map(a => [a.n, a.pk]), [['P5 Id', true], ['C5 Id', true]]); assert.ok(M.r.length === 2 && M.r.every(x => x.ident && x.c === j.id));
  const S = M0(E('R5', 'r', 'Id')); const j2 = m.resolveNM(S, m.addRel(S, 'r', 'r', { card: 'N:M' }).id); assert.deepStrictEqual([j2.n, j2.a.map(a => a.n)], ['R5 R5', ['Id']], 'recursive: the table is "R5 R5" with ONE column, both foreign keys unified');
}

// ---- validation and persistence of the editor's facts
{
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); const r = m.addRel(M, 'p', 'c', { opt: true, cd: 'om' });
  Object.assign(r, { bn: 'Places', cname: 'FK_Place', vp: 'places', vc: 'is placed by', d: 'Def', note: '<b>n</b>', lo: true, cx: { all: true, bn: true }, att: { a1: 'x' }, trg: { p: { u: 'C', d: 'SN' }, c: { i: 'R' } }, ls: 'straight', bd: [{ x: 1, y: 2 }], col: '#aabbcc' });
  assert.strictEqual(m.validate(M), null); const back = REPO.fromFiles(REPO.toFiles(M)).model.r[0]; assert.deepStrictEqual(back, r, 'every field round trips through the repository');
  const bad = [x => { x.cd = 'xx'; }, x => { x.cd = 'n'; x.cn = -1; }, x => { x.cn = 2; }, x => { x.trg = { p: { u: 'Z' } }; }, x => { x.trg = { c: { d: 'R' } }; }, x => { x.cx = { all: 1 }; }, x => { x.ls = 'curvy'; }, x => { x.col = 'red'; }, x => { x.bd = [{ x: NaN, y: 0 }]; }, x => { x.bn = 'a\nb'; }, x => { x.lo = 'yes'; }, x => { x.sk = ['q']; }];
  for (const f of bad) { const N = JSON.parse(JSON.stringify(M)); f(N.r[0]); assert.ok(m.validate(N), 'rejected: ' + f); }
}

// ---- drawing: the glyph pair per cardinality in each notation, line styles, the filtered notation
{
  const base = { id: 'r', p: 'p', c: 'c', card: '1:N', ident: false, opt: false };
  const of = (o, n) => DG.ends({ ...base, ...o }, n), K = (o, n) => { const e = of(o, n); return [e.start, e.end, e.label]; };
  assert.deepStrictEqual(K({}), ['bar', 'cfoot', ''], 'mandatory, zero or more: bar ... circle + crow\'s foot');
  assert.deepStrictEqual(K({ opt: true }), ['circ', 'cfoot', ''], 'optional parent: a circle');
  assert.deepStrictEqual(K({ cd: 'om' }), ['bar', 'bfoot', 'P'], 'one or more: bar + crow\'s foot + P');
  assert.deepStrictEqual(K({ cd: 'zo' }), ['bar', 'circE', 'Z'], 'zero or one: a circle on a stub + Z');
  assert.deepStrictEqual(K({ cd: 'n', cn: 3 }), ['bar', '', '3'], 'exactly 3: no symbol at the child end, only the number (Exactly 1 keeps its bar)'); assert.deepStrictEqual(K({ cd: 'n', cn: 1 }), ['bar', 'barE', '1']);
  assert.deepStrictEqual(K({ card: 'N:M', opt: true, copt: true }), ['cfootS', 'cfoot', ''], 'non-specific: circle + crow\'s foot at both ends'); assert.deepStrictEqual(K({ card: 'N:M', opt: false, copt: false }), ['bfootS', 'bfoot', '']);
  for (const n of [undefined, 'martin', 'filtered']) assert.deepStrictEqual(K({ cd: 'om' }, n), ['bar', 'bfoot', 'P'], 'James Martin and Filtered IE use the same glyphs');
  assert.deepStrictEqual(K({ opt: true, cd: 'zo' }, 'idef1x'), ['dia', 'dot', 'Z'], 'IDEF1X: hollow diamond at an optional parent, a dot at the child'); assert.deepStrictEqual(K({}, 'idef1x'), ['', 'dot', '']);
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id'), E('I', 'i', 'I Id')); const ni = m.addRel(M, 'p', 'c'), id = m.addRel(M, 'p', 'i', { ident: true }), ns = m.addRel(M, 'c', 'i', { card: 'N:M' });
  const ctx = n => ({ M, dg: null, phys: false, notation: n }), line = (svg, r) => svg.slice(svg.indexOf(`data-r="${r.id}"`), svg.indexOf('</g>', svg.indexOf(`data-r="${r.id}"`))), dashed = (n, r) => /stroke-dasharray/.test(line(DG.render(ctx(n)), r));
  assert.deepStrictEqual([dashed(undefined, ni), dashed(undefined, id), dashed(undefined, ns)], [true, false, false], 'IE crow\'s feet: non-identifying dashed, identifying and non-specific solid');
  assert.strictEqual(dashed('martin', ni), false, 'James Martin: every line solid'); assert.strictEqual(dashed('filtered', ni), false); assert.strictEqual(dashed('idef1x', ni), true, 'IDEF1X: non-identifying dashed');
  const fil = DG.render(ctx('filtered')), ie = DG.render(ctx()); assert.ok(/>P Id \(FK\)</.test(ie) && !/\(FK\)/.test(fil), 'Filtered IE draws no foreign keys'); assert.ok(/class="box"[^>]*rx="10"/.test(fil.slice(fil.indexOf('data-e="i"'))), 'the dependent entity is still rounded');
  assert.ok(/class="fk fkpk[ "]/.test(ie), 'a key that is also a foreign key is the red one');
  M.notation = 'martin'; assert.strictEqual(m.validate(M), null); M.notation = 'filtered'; assert.strictEqual(m.validate(M), null); M.notation = 'uml'; assert.ok(m.validate(M));
  // the recursive loop leaves the right edge and comes back onto the top edge
  const S = M0(E('R', 'r', 'R Id')); S.e[0].x = 100; S.e[0].y = 200; const rec = m.addRel(S, 'r', 'r', { resolve: { r0: role('Boss') } }); const g = DG.relGeom({ M: S, dg: null, phys: false }, rec);
  assert.ok(g.d.startsWith(`M${100 + DG.wOf({ M: S }, S.e[0])} `) && g.z.uy === 1 && g.z.y === 200, 'a loop from the right edge to the top edge: ' + g.d);
  // a bend shapes a straight line; elbow ignores it
  const L = M0(E('A', 'a', 'A Id'), E('B', 'b', 'B Id')); L.e[1].x = 400; const lr = m.addRel(L, 'a', 'b'); lr.bd = [{ x: 200, y: 300 }]; const lg = DG.relGeom({ M: L, dg: null }, lr);
  assert.ok(/^M[\d. ]+L200 300L/.test(lg.d) && DG.nearestSegment({ M: L, dg: null }, lr, { x: 100, y: 100 }) === 0); lr.ls = 'elbow'; assert.ok(!/L200 300/.test(DG.relGeom({ M: L, dg: null }, lr).d));
}

// ---- leftovers (Parent Key, Delete Entity, display options, docking, verb positions, hidden relationships)
{
  // Parent Key = an alternate key: the child's foreign key takes that key's columns (renamed to their names); deleting the key falls back to the primary key
  const M = M0({ id: 'p', n: 'Par', x: 0, y: 0, a: [{ id: 'p1', n: 'Par Id', t: 'CHAR(10)', pk: true }, { id: 'p2', n: 'Par Alt', t: 'CHAR(10)', pk: false }], ak: [{ id: 'k1', n: 'AKPar', cols: ['p2'] }] }, E('Kid', 'k', 'Kid Id'));
  const r = m.addRel(M, 'p', 'k', { ident: true });
  assert.deepStrictEqual(names(M, 'k'), ['Kid Id', 'Par Id']);
  r.pkey = 'k1'; m.syncFks(M);
  assert.deepStrictEqual(names(M, 'k'), ['Kid Id', 'Par Alt'], 'Par Id (FK) is gone, Par Alt (FK) takes its place');
  const fk = M.e[1].a.find(a => a.n === 'Par Alt'); assert.ok(fk.fk && fk.pk, 'identifying: the foreign key is part of the child key'); assert.strictEqual(fk.fk.ref, 'p2');
  assert.deepStrictEqual(m.relFkPairs(M, r), [{ key: 'p2', col: fk.id }]); assert.strictEqual(m.validate(M), null);
  assert.strictEqual(JSON.stringify(REPO.fromFiles(REPO.toFiles(M)).model.r[0].pkey), '"k1"', 'the parent key round trips');
  M.e[0].ak = []; m.syncFks(M);
  assert.ok(r.pkey === undefined && names(M, 'k').join() === 'Kid Id,Par Id', 'the key is deleted: back to the primary key, silently');
  r.pkey = 'k1'; M.e[0].ak = [{ id: 'k1', n: 'AKPar', cols: ['p2'] }]; m.setRelType(M, r.id, 'nm'); assert.ok(r.pkey === undefined, 'a non-specific relationship has no parent key');
  m.syncFks(M);
}
{
  // Delete Entity with Make All Child FK's Native
  const mk = () => { const M = M0(E('Cust', 'c', 'Cust Id'), E('Ord', 'o', 'Ord Id')); m.addRel(M, 'c', 'o'); return M; };
  let M = mk(); m.delEntity(M, 'c'); assert.deepStrictEqual(names(M, 'o'), ['Ord Id'], 'without the tick the children lose the foreign keys');
  M = mk(); m.delEntity(M, 'c', { native: true }); const col = M.e[0].a.find(a => a.n === 'Cust Id');
  assert.ok(col && !col.fk && !col.pk && col.nn && M.r.length === 0, 'with it they keep them as native columns (still not null: the relationship was mandatory)'); assert.strictEqual(m.validate(M), null);
  M = mk(); m.addRel(M, 'o', 'c', { opt: true }); m.delEntity(M, 'o', { native: true }); assert.ok(M.e[0].a.length >= 1 && m.validate(M) === null, 'the entity as a CHILD is just removed with its own relationships');
}
{
  // relationship validation of the new fields
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); const r = m.addRel(M, 'p', 'c');
  const bad = (k, v) => { const X = JSON.parse(JSON.stringify(M)); X.r[0][k] = v; return m.validate(X) !== null; };
  r.cnt = { c: true, pc: true }; r.hid = ['', 'd1']; r.vpos = { vp: { dx: 5, dy: -4 } }; r.dk = { s: 'b' }; assert.strictEqual(m.validate(M), null);
  assert.ok(bad('cnt', { pc: true }) && bad('hid', 'x') && bad('vpos', { vp: { dx: 'a', dy: 1 } }) && bad('dk', { s: 'x' }) && bad('pkey', 5), 'malformed values are refused');
  M.diagrams = [{ id: 'd1', n: 'Sub', objs: [{ id: 'p', x: 0, y: 0 }], disp: { grid: true, gstep: 0.5, gunit: 'cm', detail: 'keys' } }]; assert.strictEqual(m.validate(M), null);
  assert.deepStrictEqual(REPO.fromFiles(REPO.toFiles(M)).model.diagrams[0].disp, M.diagrams[0].disp, 'a sub model\'s own display options round trip');
  M.diagrams[0].disp = { 'x-y': 1 }; assert.notStrictEqual(m.validate(M), null);
}
{
  // drawing: relationship texts, cardinality off, docking, verb offsets, hidden, grid
  const M = M0(E('A', 'a', 'A Id'), E('B', 'b', 'B Id')); M.e[1].x = 400; M.e[1].y = 20; const r = m.addRel(M, 'a', 'b', { cd: 'om' }); r.bn = 'Places'; r.cname = 'RefA1'; r.trg = { p: { u: 'C', d: 'R' } }; r.vp = 'places';
  const c = { M, dg: null, lines: 'orthogonal' }, svg = x => DG.render({ ...c, ...x });
  assert.ok(!/Places|RefA1|U:C/.test(svg({})), 'business name, constraint name and trigger action are off by default');
  const on = svg({ rbn: true, rcn: true, rtrg: true }); assert.ok(/>Places</.test(on) && />RefA1</.test(on) && />D:R</.test(on) && />U:C</.test(on), 'the trigger action is two stacked rows D:<x> over U:<y>');
  { const t = DG.relGeom(c, r), tx = /<text class="vp" x="([\d.-]+)" y="([\d.-]+)"[^>]*>D:R</.exec(on), cn = /<text class="vp f-rn"[^>]*y="([\d.-]+)"[^>]*>RefA1</.exec(on), bn = /<text class="vp f-rb"[^>]*y="([\d.-]+)"[^>]*>Places</.exec(on);
    assert.ok(+cn[1] < t.c.y && +bn[1] > t.c.y, 'the constraint name sits above the line, the business name below'); assert.ok(tx && (on.match(/>D:R</g) || []).length === 2, 'the action rows are drawn at both ends'); }
  assert.ok(/class="card"[^>]*>P</.test(svg({})) && !/class="card"/.test(svg({ rcard: false })), 'Cardinality off hides the P / Z / N labels');
  assert.ok(/data-vr="[^"]+" data-vk="vp"/.test(svg({})) && !/data-vk/.test(svg({ verbs: false })), 'a verb phrase can be grabbed; Verb Phrases off hides it');
  const g0 = DG.relGeom(c, r), p0 = g0.p1; r.vpos = { vp: { dx: 10, dy: 20 } }; assert.ok(new RegExp(`x="${p0.x + 10}" y="${p0.y + 20}"`).test(svg({})), 'the verb phrase moves by its offset');
  assert.strictEqual(DG.dockSide(c, r, { x: 200, y: 500 }), 'b'); assert.strictEqual(DG.dockSide(c, r, { x: 200, y: -50 }), 't'); assert.strictEqual(DG.dockSide(c, r, { x: 900, y: 50 }), 'r'); assert.strictEqual(DG.dockSide(c, r, { x: 200, y: 30 }), null);
  r.dk = { s: 'b' }; const dg = DG.relGeom(c, r); assert.ok(/^M\d+ \d+V\d+H\d+V\d+$/.test(dg.d) && dg.z.uy === -1, 'both ends dock on the bottom: the line runs under both boxes and enters the child from below: ' + dg.d);
  r.ls = 'straight'; assert.ok(/L/.test(DG.relGeom({ ...c, lines: 'straight' }, r).d), 'a straight line ignores the docking');
  delete r.ls; r.hid = ['']; assert.ok(!/data-r=/.test(svg({})), 'Hide Relationship removes it from the main diagram'); const sub = { id: 'd1', n: 'S', objs: [{ id: 'a', x: 0, y: 0 }, { id: 'b', x: 300, y: 0 }] }; assert.ok(/data-r=/.test(svg({ dg: sub })), '... but only from that diagram');
  assert.ok(!/id="grid"/.test(svg({})) && /id="grid"[^>]*width="72"/.test(svg({ grid: { px: 24, per: 3 } })), 'the grid: 3 steps of 24 px per major line');
  M.views = [{ id: 'v', n: 'V', sql: 'SELECT 1', x: 0, y: 0 }]; assert.ok(/data-v=/.test(svg({ phys: true })) && !/data-v=/.test(svg({ phys: true, dviews: false })), 'Display Views off hides views');
}

// ---- the leftovers: recursive keys, non-specific junctions, foreign key editing, display texts, fonts; hostile input
{
  const DDL = require('../ddl.js'), tgt = M => DDL.toSchema(JSON.parse(JSON.stringify(M)), 'postgres');
  // (c, d) recursive on Emp with PKs E1, E2: a rolename on E1 only; E2 is its own foreign key; the physical column takes the Default Column Rolename when unsynchronized
  const M = M0(E('Emp', 'emp', 'E1', 'E2')); const e = M.e[0];
  const r = m.addRel(M, 'emp', 'emp', { resolve: { [e.a[0].id]: role('LogRole1') } });
  assert.deepStrictEqual([names(M, 'emp'), r.sk], [['E1', 'E2', 'LogRole1'], [e.a[1].id]], 'one new attribute; the blank key is its own FK');
  assert.deepStrictEqual(m.relFkPairs(M, r).map(x => [m.attr(M, x.key).n, m.attr(M, x.col).n]), [['E1', 'LogRole1'], ['E2', 'E2']]);
  let t = tgt(M).tables[0]; assert.deepStrictEqual([t.fks[0].cols, t.fks[0].refCols], [['LogRole1', 'E2'], ['E1', 'E2']], 'FOREIGN KEY ("LogRole1","E2") REFERENCES Emp("E1","E2")');
  assert.ok(m.setRole(M, r.id, e.a[0].id, 'LogRole1', 'ColRole1'), 'Synchronize off: a Default Column Rolename'); assert.strictEqual(names(M, 'emp')[2], 'LogRole1', 'the logical name is the Logical Rolename');
  t = tgt(M).tables[0]; assert.deepStrictEqual([t.columns.map(c => c.name), t.fks[0].cols], [['E1', 'E2', 'ColRole1'], ['ColRole1', 'E2']], 'the physical model/DDL uses ColRole1');
  assert.ok(m.setRole(M, r.id, e.a[0].id, 'LogRole1', 'LogRole1') && !('crole' in M.e[0].a[2].fk), 'a column rolename equal to the logical one is the synchronized state');
  assert.ok(!m.setRole(M, r.id, e.a[0].id, 'LogRole1', 'E2'), 'two columns of one table cannot share a physical name');
  assert.strictEqual(m.addRel(M0(E('Emp', 'emp', 'E1', 'E2')), 'emp', 'emp'), null, 'recursive: still needs a rolename on at least one key');
  const dg = DG.render({ M, dg: null, phys: false, rfull: true }), dgOff = DG.render({ M, dg: null, phys: false });
  assert.ok(/>LogRole1\.E1 \(FK\)</.test(dg) && !/LogRole1\.E1/.test(dgOff), 'Full Rolename writes <Rolename>.<Parent key name> in the box');
  assert.ok(/>ColRole1 \(FK\)</.test(DG.render({ M: (m.setRole(M, r.id, e.a[0].id, 'LogRole1', 'ColRole1'), M), dg: null, phys: true, target: 'postgres' })), 'the physical diagram shows the column rolename');
  // (e) non-specific: recursive = one column, two unified identifying relationships; key-less = empty junction; P:/C: set the junction's cardinality
  const S = M0(E('Pb', 'pb', 'Pb Id')); const nr = m.addRel(S, 'pb', 'pb', { card: 'N:M' }); const j = m.resolveNM(S, nr.id);
  assert.deepStrictEqual([j.n, j.a.map(a => [a.n, a.pk, !!a.fk]), S.r.filter(x => x.c === j.id).map(x => [x.ident, m.relCard(x)])], ['Pb Pb', [['Pb Id', true, true]], [[true, 'zm'], [true, 'zm']]], 'recursive junction: one column, two identifying relationships, both zero or more');
  const N = M0(E('Pb', 'pb', 'Pb Id'), E('Cb', 'cb', 'Cb Id')); const nr2 = m.addRel(N, 'pb', 'cb', { card: 'N:M' }); nr2.opt = true; nr2.copt = false;
  const j2 = m.resolveNM(N, nr2.id), via = id => m.relCard(N.r.find(x => x.p === id && x.c === j2.id));
  assert.deepStrictEqual([j2.a.map(a => a.n), via('pb'), via('cb')], [['Pb Id', 'Cb Id'], 'zm', 'om'], 'P: Optional / C: Mandatory: Pb -> junction zero or more, Cb -> junction one or more');
  // (b) FK datatype and Allow Nulls edited on the child: the column's own, kept through syncFks; DDL follows
  const F = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); const fr = m.addRel(F, 'p', 'c'); const fc = F.e[1].a[1];
  assert.strictEqual(DDL.isNullable(F, fc), false, 'a mandatory relationship: NOT NULL');
  const before = m.type(F, fc); fc.fk.ov = true; fc.t = 'VARCHAR(20)'; fc.fk.nul = true; m.syncFks(F);
  assert.deepStrictEqual([m.type(F, fc), before, DDL.isNullable(F, fc), fr.opt], ['VARCHAR(20)', 'CHAR(10)', true, false], 'own datatype, NULL allowed, existence not recomputed');
  assert.strictEqual(tgt(F).tables.find(x => x.name === 'C').columns.find(c => c.name === 'P Id').type, 'varchar(20)', 'the DDL uses the override');
  F.e[0].a[0].t = 'INTEGER'; m.syncFks(F); assert.strictEqual(m.type(F, fc), 'VARCHAR(20)', 'a parent datatype change does not touch an overridden column');
  assert.ok(m.setLinks && (m.setLinks(fc, m.fkLinks(fc)), fc.fk.ov === true && fc.fk.nul === true), 'setLinks keeps the foreign key flags'); assert.strictEqual(m.validate(F), null);
  // (c) paste of an entity with keys: PK1 -> PK1_1, AK_pa -> AK_pa_1
  const K = M0(E('Pa', 'pa', 'Pa Id')); K.e[0].a.push({ id: 'alt', n: 'pa_alt', t: 'CHAR(10)', pk: false }); K.e[0].ak = [{ id: 'k1', n: 'AK_pa', cols: ['alt'] }]; K.e[0].pkn = 'PK1';
  const pasted = m.pasteEntities(K, m.copyEntities(K, ['pa']), 0, 0), pe = K.e.find(x => x.id === pasted[0]);
  assert.deepStrictEqual([pe.n, pe.pkn, pe.ak[0].n], ['Pa_1', 'PK1_1', 'AK_pa_1'], 'a renamed copy suffixes its key names');
  // (d) Max Entity Name Length 0 is legal and forbids any non-empty rename; existing names stay
  K.opt = { entNameLen: 0 }; assert.strictEqual(m.validate(K), null); assert.ok(/can have at most 0 characters\./.test(m.entNameProblem(K, 'X', 'pa')), 'rename refused at length 0');
  // texts. Containment below the line, constraint name above, business name below, trigger rows D over U with the letters; every text escaped
  const T = M0(E('A', 'a', 'A Id'), E('B', 'b', 'B Id')); T.e[0].n = '<b>"A"</b>'; T.e[1].x = 400; const tr = m.addRel(T, 'a', 'b');
  tr.cnt = { c: true }; tr.cname = 'Con<x>'; tr.bn = 'Biz&1'; tr.trg = { p: { d: 'SD', u: 'C' } };
  const out = DG.render({ M: T, dg: null, rcn: true, rbn: true, rtrg: true, rcont: true }), gc = DG.relGeom({ M: T, dg: null }, tr).c;
  const textAt = s => { const t = new RegExp(`<text[^>]* x="([\\d.]+)" y="([\\d.]+)"[^>]*>${s}`).exec(out); return t ? [+t[1], +t[2]] : []; }, con = textAt('Con&#60;x'), biz = textAt('Biz&#38;1');
  assert.ok(con[0] === gc.x && biz[0] === gc.x && con[1] < gc.y && biz[1] > gc.y, `constraint name above the middle of the line, business name below: ${con} ${biz} ${gc.x},${gc.y}`);
  assert.ok(out.includes('&lt;B contains &#60;b&#62;&#34;A&#34;&#60;/b&#62;&gt;') || /&#60;B contains /.test(out), 'Containing: <Child contains Parent> below the line, escaped'); assert.ok(!/<b>"A"<\/b>/.test(out.replace(/data-[^>]*/g, '')), 'no raw markup from a name');
  assert.ok(/>D:D</.test(out) && />U:C</.test(out) && !/>D:SD</.test(out), 'Set Default is D, Cascade is C'); assert.ok(/>Con&#60;x&#62;</.test(out) && />Biz&#38;1</.test(out), 'constraint and business names are escaped');
  assert.ok(!/contains/.test(DG.render({ M: T, dg: null, rcont: false })), 'Containment off: the text is gone'); tr.cnt = { c: true, pc: true }; assert.ok(/B contains|contains/.test(DG.render({ M: T, dg: null })));
  // IDEF1X non-specific: filled circle for Mandatory, hollow diamond for Optional; Exactly 1 in IE = a short bar; IDEF1X = the dot with the label
  const ns = { card: 'N:M', opt: false, copt: true }; assert.deepStrictEqual([DG.ends(ns, 'idef1x').start, DG.ends(ns, 'idef1x').end, DG.ends({ ...ns, opt: true, copt: false }, 'idef1x').start, DG.ends({ ...ns, opt: true, copt: false }, 'idef1x').end], ['dotS', 'diaE', 'dia', 'dot'], 'IDEF1X non-specific: filled circle for Mandatory, hollow diamond for Optional');
  const ex = { card: '1:N', opt: false, cd: 'n', cn: 1 }; assert.deepStrictEqual([DG.ends(ex).end, DG.ends(ex).label, DG.ends(ex, 'idef1x').end], ['barE', '1', 'dot'], 'Exactly 1: a short bar in IE, the dot with the label in IDEF1X');
  // fonts: only validated families reach the CSS; a hostile family or key never does
  T.e[0].n = 'A very long entity name for the box width'; const fonts = { en: { f: 'Courier New', s: 14, b: true, u: true }, vb: { i: true } }; T.fonts = fonts; assert.strictEqual(m.validate(T), null);
  assert.ok(/text\.f-en\{font-family:"Courier New";font-size:14px;font-weight:700;text-decoration:underline\}/.test(DG.fontCss(fonts)) && /text\.f-vb\{font-style:italic\}/.test(DG.fontCss(fonts)));
  assert.ok(DG.standalone({ M: T, dg: null }).includes('f-en{font-family'), 'reports carry the fonts'); assert.ok(DG.wOf({ M: T, dg: null }, T.e[0]) > DG.wOf({ M: { ...T, fonts: undefined }, dg: null }, T.e[0]), 'bigger text, wider box');
  for (const bad of [{ en: { f: 'x";}body{background:url(//e)' } }, { zz: { s: 10 } }, { en: { s: 3 } }, { en: { s: 12.5 } }, { en: { b: 'yes' } }, { en: { color: 'red' } }, [], { en: null }]) { T.fonts = bad; assert.ok(m.validate(T), 'refused: ' + JSON.stringify(bad)); assert.strictEqual(DG.fontCss(bad), '', 'and never turned into CSS'); }
  delete T.fonts;
  // hostile model text in the foreign key fields and the relationship colour flags
  const H = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); m.addRel(H, 'p', 'c'); const hc = H.e[1].a[1];
  for (const [k, v] of [['role', 'a\u0000b'], ['crole', 'a\nb'], ['ov', 'yes'], ['nul', 1], ['crole', 'x'.repeat(200)]]) { hc.fk[k] = v; assert.ok(/bad foreign key column/.test(m.validate(H) || ''), 'refused: fk.' + k); delete hc.fk[k]; }
  assert.strictEqual(m.validate(H), null); H.r[0].cinh = true; H.r[0].col = '#123456'; assert.ok(m.validate(H), 'inherited and set at once'); delete H.r[0].col; assert.strictEqual(m.validate(H), null);
  H.r[0].cinh = 'yes'; assert.ok(m.validate(H), 'cinh must be boolean');
}

{ // the new model facts round trip through the project files
  const M = M0(E('P', 'p', 'P Id'), E('C', 'c', 'C Id')); const r = m.addRel(M, 'p', 'c'); r.cinh = true; M.e[1].a[1].fk.ov = true; M.e[1].a[1].t = 'INTEGER'; M.e[1].a[1].fk.crole = 'col_p'; M.fonts = { en: { s: 16 } };
  const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual([back.fonts, back.r[0].cinh, back.e.find(x => x.id === 'c').a[1].fk.ov, back.e.find(x => x.id === 'c').a[1].fk.crole], [{ en: { s: 16 } }, true, true, 'col_p'], 'fonts, inherited colour, FK flags survive a save');
}
console.log('relationship ok');
