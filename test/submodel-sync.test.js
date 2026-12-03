// run: node test/submodel-sync.test.js
// Sync Submodels: the engine in submodel-sync.js, one assertion per fact. The target is an independent physical model (its tables link to the
// logical ones by sourceId) or a model of another file (matched by name).
const assert = require('assert');
const MD = require('../model.js'), PG = require('../physical-generate.js'), SS = require('../submodel-sync.js');
const { clone } = require('./fixtures');

const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + 'k', n: n + ' Id', t: 'INTEGER', pk: true }] });
const ALL = () => Object.fromEntries(SS.OPTIONS.map(([k]) => [k, true])), NONE = () => Object.fromEntries(SS.OPTIONS.map(([k]) => [k, false])), only = (...ks) => ({ ...NONE(), ...Object.fromEntries(ks.map(k => [k, true])) });
const sel = (c = [], u = [], d = []) => ({ creates: new Set(c), updates: new Set(u), deletions: new Set(d) });
// the logical model: Customer, Orders, Ent3; SubA = Customer, SubB = Customer + Orders; SS19 = its independent physical model with a table of its own (PhysTbl)
function build() {
  const L = { v: 2, target: 'sqlserver', e: [E('cu', 'Customer', 40, 40), E('or', 'Orders', 300, 40), E('e3', 'Ent3', 560, 40)], r: [], views: [] };
  MD.addRel(L, 'cu', 'or');
  const o = PG.defaults(L); o.name = 'SS19'; o.platform = 'sqlserver'; o.entities = ['cu', 'or']; // (Ent3 does not come over)
  PG.generate(L, o);
  const P = L.physical.find(p => p.n === 'SS19').owned; P.entities.push({ ...E('pt', 'PhysTbl', 800, 40), sourceId: null });
  L.diagrams = [{ id: 'sa', n: 'SubA', objs: [{ id: 'cu', x: 10, y: 10 }] }, { id: 'sb', n: 'SubB', objs: [{ id: 'cu', x: 10, y: 10 }, { id: 'or', x: 200, y: 10 }] }];
  assert.strictEqual(MD.validate(L), null);
  return L;
}
const run = (L, c, o, s) => { const f = { e: L.e, views: L.views, diagrams: L.diagrams }, side = SS.sideOf(L, L.physical.find(p => p.n === 'SS19')), r = SS.apply(f, side, s, o); side.put(); return { r, side }; };
const names = d => d.objs.map(x => x.id);

// ---- what the wizard offers
{
  const L = build(), T = SS.sideOf(L, L.physical[L.physical.length - 1]);
  assert.deepStrictEqual(SS.candidates(L, null).map(c => c.n), ['SS19'], 'with the logical model open the only candidate is the physical model');
  const P = L.physical.find(p => p.n === 'SS19'); assert.deepStrictEqual(SS.candidates(L, P.id).map(c => c.n), ['Logical'], 'with the physical model open the logical model is the candidate');
  const p = SS.plan({ e: L.e, diagrams: L.diagrams }, T);
  assert.deepStrictEqual([p.creates.map(d => d.n), p.updates.map(u => u.from.n), p.deletions.map(d => d.n)], [['SubA', 'SubB'], [], []], 'Creates: the submodels the target lacks');
  const q = clone(L); q.physical.find(x => x.n === 'SS19').owned.diagrams = [{ id: 'x1', n: 'SubA', objs: [] }, { id: 'x2', n: 'SubC', objs: [{ id: 'pt', x: 0, y: 0 }] }];
  const p2 = SS.plan({ e: q.e, diagrams: q.diagrams }, SS.sideOf(q, q.physical.find(x => x.n === 'SS19')));
  assert.deepStrictEqual([p2.creates.map(d => d.n), p2.updates.map(u => u.from.n), p2.deletions.map(d => d.n)], [['SubB'], ['SubA'], ['SubC']], 'Updates: in both; Deletions: only on the target');
  assert.deepStrictEqual(SS.OPTIONS.map(o => o[1]), ['Synchronize object positioning', 'Synchronize color and font settings', 'Synchronize submodel display level', 'Synchronize members', 'Synchronize submodel hierarchies'], 'the five Update Options');
}
// ---- Create
{
  const L = build(), { r, side } = run(L, 0, ALL(), sel(['sa', 'sb']));
  const d = side.diagrams, b = d.find(x => x.n === 'SubB');
  assert.deepStrictEqual(d.map(x => x.n), ['SubA', 'SubB'], 'Create copies both submodels');
  const P = L.physical.find(p => p.n === 'SS19').owned, id = n => P.entities.find(e => e.n === n).id;
  assert.deepStrictEqual(names(b), [id('Customer'), id('Orders')], 'with their members (the physical tables, not the logical ids)');
  assert.deepStrictEqual(b.objs.map(x => [x.x, x.y]), [[10, 10], [200, 10]], 'at the positions of the source submodel');
  assert.ok(!d.some(x => x.objs.some(o => o.id === id('PhysTbl'))), 'a table only the target has stays out of every new submodel');
  assert.deepStrictEqual([r.created, r.updated, r.deleted], [2, 0, 0]);
  assert.strictEqual(MD.validate(L), null, 'the file is still a valid model');
  assert.ok(L.diagrams.every(x => x.objs.every(o => L.e.some(e => e.id === o.id))), 'the source model is untouched');
}
{ const L = build(), { side } = run(L, 0, ALL(), sel(['sa'])); assert.deepStrictEqual(side.diagrams.map(x => x.n), ['SubA'], 'only the ticked one is created'); }
{ // a member the target lacks is skipped without a word; a copy carries the settings
  const L = build(); L.diagrams.push({ id: 'sc', n: 'SubD', d: 'about D', disp: { detail: 'keys' }, objs: [{ id: 'e3', x: 1, y: 1 }, { id: 'cu', x: 5, y: 6 }] });
  const { r, side } = run(L, 0, ALL(), sel(['sc'])); const d = side.diagrams[0];
  assert.deepStrictEqual([names(d).length, r.skipped, r.created], [1, 1, 1], 'Ent3 is not on the target: left out, counted, no error');
  assert.deepStrictEqual([d.d, d.disp], ['about D', { detail: 'keys' }], 'a new submodel migrates all its settings: definition and display options');
  assert.notStrictEqual(d.disp, L.diagrams[2].disp, 'by copy, not by reference');
}
// ---- Update
{
  const L = build(); run(L, 0, ALL(), sel(['sa', 'sb']));
  L.diagrams[0].objs.push({ id: 'or', x: 111, y: 222 }, { id: 'e3', x: 333, y: 444 }); // SubA now holds Customer, Orders and Ent3
  const { r, side } = run(L, 0, only('mem'), sel([], ['sa'])), a = side.diagrams.find(x => x.n === 'SubA'), P = L.physical.find(p => p.n === 'SS19').owned, oid = P.entities.find(e => e.n === 'Orders').id;
  assert.deepStrictEqual(a.objs.length, 2, 'members: Customer and Orders; Ent3 is not on the target and is skipped');
  assert.deepStrictEqual(a.objs.find(x => x.id === oid), { id: oid, x: 111, y: 222 }, 'a member added by the update lands where it is in the source submodel');
  assert.strictEqual(r.updated, 1);
  const again = run(L, 0, only('mem'), sel([], ['sa'])).side.diagrams.find(x => x.n === 'SubA'); assert.strictEqual(again.objs.length, 2, 'running it twice changes nothing more');
  const keep = clone(L); keep.diagrams[0].objs = keep.diagrams[0].objs.filter(x => x.id === 'cu'); assert.strictEqual(run(keep, 0, only('mem'), sel([], ['sa'])).side.diagrams.find(x => x.n === 'SubA').objs.length, 2, 'members never removes one');
}
{
  const L = build(); run(L, 0, ALL(), sel(['sa', 'sb'])); const sb = L.diagrams.find(x => x.n === 'SubB'); sb.objs[0].x = 1; sb.objs[0].y = 2; // Customer dragged to the top left
  const { side } = run(L, 0, only('pos'), sel([], ['sb'])), b = side.diagrams.find(x => x.n === 'SubB');
  assert.deepStrictEqual([b.objs[0].x, b.objs[0].y], [1, 2], 'positioning moves the member');
  const A = side.diagrams.find(x => x.n === 'SubA'); assert.deepStrictEqual([A.objs[0].x, A.objs[0].y], [10, 10], 'a submodel that was not ticked keeps its positions');
  const M2 = build(); run(M2, 0, ALL(), sel(['sa', 'sb'])); M2.diagrams.find(x => x.n === 'SubB').objs[0].x = 99;
  const kept = run(M2, 0, only('mem'), sel([], ['sb'])).side.diagrams.find(x => x.n === 'SubB'); assert.strictEqual(kept.objs[0].x, 10, 'with positioning off nothing moves');
}
{ // colour and font: the entity colour of the members (our model keeps one per entity)
  const L = build(); run(L, 0, ALL(), sel(['sb'])); L.e.find(e => e.id === 'or').col = '#ff0000';
  const side = run(L, 0, only('col'), sel([], ['sb'])).side, P = L.physical.find(p => p.n === 'SS19').owned;
  assert.strictEqual(P.entities.find(e => e.n === 'Orders').col, '#ff0000', 'the member takes the source colour');
  assert.strictEqual(P.entities.find(e => e.n === 'Customer').col, undefined, 'no colour stays none'); assert.ok(side.diagrams);
}
{ // display level
  const L = build(); run(L, 0, ALL(), sel(['sb'])); L.diagrams.find(x => x.n === 'SubB').disp = { detail: 'keys', grid: true };
  const b = run(L, 0, only('lvl'), sel([], ['sb'])).side.diagrams.find(x => x.n === 'SubB'); assert.deepStrictEqual(b.disp, { detail: 'keys' }, 'the display level is copied, the other display options are not');
}
{ // hierarchies
  const L = build(); L.diagrams.push({ id: 'sk', n: 'Kid', par: 'sb', objs: [{ id: 'cu', x: 1, y: 1 }] }); run(L, 0, ALL(), sel(['sa', 'sb', 'sk']));
  const P = L.physical.find(p => p.n === 'SS19').owned; assert.strictEqual(P.diagrams.find(d => d.n === 'Kid').par, P.diagrams.find(d => d.n === 'SubB').id, 'a nested submodel is created nested');
  L.diagrams.find(d => d.n === 'Kid').par = 'sa'; run(L, 0, only('hier'), sel([], ['sk']));
  assert.strictEqual(P.diagrams.find(d => d.n === 'Kid').par, P.diagrams.find(d => d.n === 'SubA').id, 'hierarchies: the parent follows the source');
  L.diagrams.find(d => d.n === 'Kid').par = undefined; run(L, 0, only('hier'), sel([], ['sk'])); assert.strictEqual(P.diagrams.find(d => d.n === 'Kid').par, undefined, 'a root submodel becomes a root submodel');
  assert.strictEqual(MD.validate(L), null, 'the result is a valid file');
}
{ // main model row
  const L = build(); L.e[0].x = 1234; L.e[0].col = '#00ff00'; const P = L.physical.find(p => p.n === 'SS19').owned;
  run(L, 0, only('pos'), sel([], ['main'])); assert.deepStrictEqual([P.entities.find(e => e.n === 'Customer').x, P.entities.find(e => e.n === 'PhysTbl').x], [1234, 800], 'the Main Model row moves what both sides have');
  run(L, 0, only('mem'), sel([], ['main'])); assert.strictEqual(P.entities.find(e => e.n === 'Customer').col, undefined, 'and only what the options ask');
}
// ---- Deletions
{
  const L = build(), P = L.physical.find(p => p.n === 'SS19').owned; P.diagrams = [{ id: 'dc', n: 'SubC', objs: [{ id: 'pt', x: 0, y: 0 }] }, { id: 'sa2', n: 'SubA', objs: [] }];
  const { r, side } = run(L, 0, ALL(), sel([], [], ['dc']));
  assert.deepStrictEqual(side.diagrams.map(d => d.n), ['SubA'], 'a Deletion removes the submodel from the target'); assert.strictEqual(r.deleted, 1);
  assert.ok(P.entities.some(e => e.n === 'PhysTbl'), 'and not its tables');
  const keep = run(L, 0, ALL(), sel()).r; assert.deepStrictEqual([keep.created, keep.updated, keep.deleted], [0, 0, 0], 'nothing ticked: nothing done');
  const Q = build(); Q.physical.find(p => p.n === 'SS19').owned.diagrams = [{ id: 'p1', n: 'Top', objs: [] }, { id: 'p2', n: 'Nested', par: 'p1', objs: [] }];
  assert.strictEqual(run(Q, 0, ALL(), sel([], [], ['p1'])).r.deleted, 2, 'a submodel goes with the ones nested in it');
  const ok = Q.physical.find(p => p.n === 'SS19').owned; assert.ok(!ok.diagrams, 'an empty list is not stored'); assert.strictEqual(MD.validate(Q), null);
}
// ---- the other direction and another file
{
  const L = build(); run(L, 0, ALL(), sel(['sa', 'sb'])); const P = L.physical.find(p => p.n === 'SS19'), W = MD.mountOwned(Object.assign(L, { pm: P.id }));
  assert.ok(W, 'the physical model is on screen'); W.diagrams = W.diagrams || [];
  const side = SS.sideOf(L, null); L.diagrams = L.diagrams.filter(d => d.n === 'SubA');
  const side2 = SS.sideOf(L, null), r = SS.apply({ e: W.e, views: W.views || [], diagrams: W.diagrams }, side2, sel([W.diagrams.find(d => d.n === 'SubB').id]), ALL()); side2.put();
  assert.deepStrictEqual(L.diagrams.map(d => d.n), ['SubA', 'SubB'], 'physical to logical: the target is the logical model'); assert.deepStrictEqual(names(L.diagrams[1]), ['cu', 'or'], 'its members are the logical entities'); assert.ok(side && r.created === 1);
}
{ // another file: no id link, so by name (ignoring case)
  const A = build(), B = { v: 2, target: 'postgres', e: [E('x1', 'CUSTOMER', 0, 0), E('x2', 'orders', 0, 0)], r: [] };
  const side = SS.sideOf(B, null), r = SS.apply({ e: A.e, views: A.views, diagrams: A.diagrams }, side, sel(['sb']), ALL()); side.put();
  assert.deepStrictEqual(names(B.diagrams[0]), ['x1', 'x2'], 'members match by name when the models share no ids'); assert.strictEqual(r.created, 1); assert.strictEqual(MD.validate(B), null);
  const hostile = { v: 2, e: [E('h1', '<b>Customer</b>', 0, 0)], r: [], diagrams: [{ id: 'q', n: '"><script>', objs: [{ id: 'h1', x: 0, y: 0 }] }] }; hostile.e[0].n = 'Customer';
  const S2 = SS.sideOf(hostile, null); SS.apply({ e: hostile.e, diagrams: hostile.diagrams }, SS.sideOf(B, null), sel(['q']), ALL()); assert.strictEqual(B.diagrams.some(d => d.n === '"><script>'), true, 'names are data: copied as they are (the page escapes them)'); assert.ok(S2);
}
console.log('submodel sync ok');
