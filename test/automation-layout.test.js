// run: node test/automation-layout.test.js — the nine macros: every fact once, then the edge-case choices, then hostile names.
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), MACRO = require('../automation.js'), EXAMPLES = require('../automation-examples.js');
const ex = name => EXAMPLES.find(e => e.name === name).code;
const clone = o => JSON.parse(JSON.stringify(o));
// The test model: Src (x 500, child of Dst), Dst (x 900), Third (x 700)
const model = () => {
  const A = (id, n, t, pk) => ({ id, n, t, pk: !!pk });
  const M = { v: 2, target: 'postgres', e: [
    { id: 'src', n: 'Src', x: 500, y: 100, a: [A('src_id', 'SrcId', 'INTEGER', 1), A('src_n', 'SName', 'VARCHAR(10)')] },
    { id: 'dst', n: 'Dst', x: 900, y: 100, a: [A('d1', 'DId', 'INTEGER', 1), A('d2', 'DName', 'CHAR(10)', 1), A('d3', 'DNote', 'CHAR(10)', 1), A('d4', 'SName', 'VARCHAR(10)'), A('d5', 'SNote', 'VARCHAR(10)'), A('d6', 'SName_1', 'VARCHAR(10)'), A('d7', 'SNote_1', 'VARCHAR(10)'), A('d8', 'SNote_2', 'VARCHAR(10)')] },
    { id: 'third', n: 'Third', x: 700, y: 300, a: [A('t1', 'TId', 'INTEGER', 1), A('t2', 'DId', 'INTEGER'), A('t3', 'DName', 'CHAR(10)'), A('t4', 'SNote', 'VARCHAR(10)')] },
  ], r: [], views: [] };
  m.addRel(M, 'dst', 'src');
  assert.strictEqual(m.validate(M), null);
  return M;
};
const ctx = (ids, extra = {}) => ({ level: 'logical', selection: { entities: ids }, submodel: '', ...extra });
const run = (name, inputs, context, M = model()) => { const r = MACRO.run(EXAMPLES.MACRO_HEADER(inputs, context) + ex(name), M); assert.strictEqual(m.validate(r.model), null, name + ': a valid model'); return r; };
const ent = (M, id) => M.e.find(e => e.id === id), names = e => e.a.map(a => a.n);

// ---- the dialogs: the boxes, with their start values
{
  const P = n => EXAMPLES.MACRO_PROMPTS(ex(n)).map(p => [p.key, p.type || 'text', p.on || false]);
  assert.deepStrictEqual(P('Sort Attributes by Name'), [['tables', 'choice', false], ['by', 'choice', false]]);
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex('Sort Attributes by Name')).map(p => p.choices), [['Selected tables', 'All tables'], ['Attribute name', 'Column name']], 'Selected Tables and Attribute Name are the defaults (first)');
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex('Move Keys to the Top')).map(p => [p.label, p.on || false]), [['Tables', false], ['Foreign keys', true], ['Primary keys', true]], 'both boxes start ticked');
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex('Select Parents and Children')).map(p => [p.label, p.on]), [['Parents', true], ['Children', true]]);
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex('Rename Indexes')).filter(p => p.choices).map(p => p.choices), [['Selected tables', 'All tables'], ['Primary key', 'Unique', 'Non-unique', 'All'], ['Current name', 'Table name', 'Tablespace name'], ['1, 2, 3', 'A, B, C']]);
  for (const n of ['Line Up Selected Entities on the Left', 'Highlight Entities with Foreign Keys', 'Merge Selected Entities', 'Detailed Display Style', 'Describe Lookup Entities']) assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex(n)), [], n + ': no dialog');
  assert.ok(EXAMPLES.filter(e => e.folder === 'Diagram Layout').map(e => e.name).sort().join() === ['Line Up Selected Entities on the Left', 'Highlight Entities with Foreign Keys', 'Merge Selected Entities', 'Detailed Display Style'].sort().join(), 'the four Diagram Layout');
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS('// @check a = Plain\n// @check b = Ticked | on').map(p => !!p.on), [false, true]);
}

// ---- 5.6 Line Up Selected Entities on the Left
{
  const r = run('Line Up Selected Entities on the Left', {}, ctx(['src', 'dst', 'third']));
  assert.deepStrictEqual(r.model.e.map(e => [e.x, e.y]), [[500, 100], [500, 100], [500, 300]], 'all at the smallest x; y unchanged (Dst now on top of Src)'); assert.deepStrictEqual(r.view, {}, 'the selection stays');
  assert.deepStrictEqual(run('Line Up Selected Entities on the Left', {}, ctx(['dst', 'third'])).model.e.map(e => e.x), [500, 700, 700], 'only the selected ones move, to the smallest x of those');
  const M = model(); M.diagrams = [{ id: 'sm', n: 'Sub', objs: [{ id: 'src', x: 10, y: 5 }, { id: 'dst', x: 40, y: 6 }] }];
  const r2 = run('Line Up Selected Entities on the Left', {}, ctx(['src', 'dst'], { submodel: 'sm' }), M); assert.deepStrictEqual([r2.model.diagrams[0].objs.map(o => o.x), r2.model.e.map(e => e.x)], [[10, 10], [500, 900, 700]], 'inside a sub model its own positions move');
  assert.deepStrictEqual(run('Line Up Selected Entities on the Left', {}, ctx([])).log, ['Select the entities first.']);
}

// ---- 5.7 Highlight Entities with Foreign Keys
{
  const M = model(), r = run('Highlight Entities with Foreign Keys', {}, ctx(['src', 'dst']), M);
  assert.deepStrictEqual(r.model.e.map(e => e.bg), ['#ff00ff', undefined, undefined], 'only the entity with foreign key attributes (Src) is purple, whether selected or not'); assert.deepStrictEqual(r.view, { select: [] }, 'nothing is selected afterwards');
  assert.strictEqual(ent(r.model, 'src').fc, undefined, 'no text colour is set while the inherited text is not purple');
  // no purple text on purple
  const P = clone(M); P.colors = { fnk: '#FF00FF' }; const q = run('Highlight Entities with Foreign Keys', {}, ctx([]), P).model;
  assert.deepStrictEqual([ent(q, 'src').bg, ent(q, 'src').fc], ['#ff00ff', { fnk: '#000000' }]); const own = clone(P); ent(own, 'src').fc = { fnk: '#00ff00' }; assert.deepStrictEqual(ent(run('Highlight Entities with Foreign Keys', {}, ctx([]), own).model, 'src').fc, { fnk: '#00ff00' }, 'a text colour the user chose stays');
  const S = model(); S.diagrams = [{ id: 'sm', n: 'Sub', objs: [{ id: 'dst', x: 0, y: 0 }, { id: 'third', x: 0, y: 0 }] }];
  assert.ok(run('Highlight Entities with Foreign Keys', {}, ctx([], { submodel: 'sm' }), S).model.e.every(e => e.bg === undefined), 'a sub model without Src leaves Src alone');
}

// ---- 5.8 Merge Selected Entities
{
  const M = model(), r = run('Merge Selected Entities', {}, ctx(['third', 'dst']), M), E = r.model.e;
  assert.deepStrictEqual([E.length, r.model.r.length], [2, 0], 'Entities = 2 (Src and the new one), Relationships = 0'); const c = E.find(e => e.n === 'Dst_Third_');
  assert.ok(c && !ent(r.model, 'dst') && !ent(r.model, 'third'), 'new entity Dst_Third_ (trailing underscore); originals gone');
  assert.deepStrictEqual(c.a.filter(a => a.pk).map(a => a.n), ['Third_TId', 'Dst_DId', 'Dst_DName', 'Dst_DNote'], 'key attributes in the order of the selection');
  assert.deepStrictEqual(c.a.filter(a => !a.pk).map(a => a.n), ['Third_DId', 'Third_DName', 'Third_SNote', 'Dst_SName', 'Dst_SNote', 'Dst_SName_1', 'Dst_SNote_1', 'Dst_SNote_2'], 'non-key attributes');
  assert.strictEqual(c.a.length, 12); assert.deepStrictEqual([c.a[0].t, c.a.find(a => a.n === 'Dst_DName').t], ['INTEGER', 'CHAR(10)'], 'datatype kept');
  assert.ok(ent(r.model, 'src').a.every(a => !a.fk) && names(ent(r.model, 'src')).join() === 'SrcId,SName', 'the relationship Dst to Src and the foreign keys of Src are gone');
  assert.deepStrictEqual([c.x, c.y], [800, 200], 'placed at the average position'); assert.strictEqual(r.model.e.length, 2);
  assert.strictEqual(run('Merge Selected Entities', {}, ctx(['dst', 'third'])).model.e.find(e => /_$/.test(e.n)).n, 'Third_Dst_', 'the order of the selection decides the name');
  assert.deepStrictEqual(run('Merge Selected Entities', {}, ctx(['dst'])).log, ['Select two or more entities first.']);
  const S = model(); S.diagrams = [{ id: 'sm', n: 'Sub', objs: [{ id: 'dst', x: 20, y: 40 }, { id: 'third', x: 60, y: 80 }] }, { id: 'in', n: 'Inner', par: 'sm', objs: [{ id: 'dst', x: 20, y: 40 }] }];
  const s = run('Merge Selected Entities', {}, ctx(['dst', 'third'], { submodel: 'sm' }), S).model, nid = s.e.find(e => e.n === 'Third_Dst_').id; assert.deepStrictEqual(s.diagrams[0].objs, [{ id: nid, x: 40, y: 60 }], 'the new entity is in the sub model (and Dst, Third left it)'); assert.deepStrictEqual(s.diagrams[1].objs, [], 'a nested sub model had only Dst');
  const L = model(); ent(L, 'dst').n = 'D'.repeat(40); ent(L, 'third').n = 'T'.repeat(40); const l = run('Merge Selected Entities', {}, ctx(['dst', 'third']), L); assert.ok(/^Not merged\./.test(l.log[0]) && JSON.stringify(l.model) === JSON.stringify(L), 'a name that is too long: nothing changes');
  const D = model(); D.e.push({ id: 'x', n: 'Dst_Third_', x: 0, y: 0, a: [] }); assert.ok(/^Not merged\./.test(run('Merge Selected Entities', {}, ctx(['third', 'dst']), D).log[0]), 'a name already used: nothing changes');
  const C = model(); ent(C, 'third').n = 'A'; ent(C, 'dst').n = 'A_B'; ent(C, 'third').a.push({ id: 'q', n: 'B_X', t: 'INTEGER', pk: false }); ent(C, 'dst').a.push({ id: 'q2', n: 'X', t: 'INTEGER', pk: false });
  const cc = run('Merge Selected Entities', {}, ctx(['third', 'dst']), C).model.e.find(e => e.n === 'A_B_A_'); assert.strictEqual(new Set(cc.a.map(a => a.n.toLowerCase())).size, cc.a.length, 'a name clash is numbered, never duplicated');
  // hostile names stay text, in every dialect
  const H = model(); ent(H, 'dst').n = `x"; DROP TABLE t;--`; ent(H, 'third').n = '<img src=x onerror=alert(1)>'; ent(H, 'third').a[1].n = "a'b`c";
  const h = run('Merge Selected Entities', {}, ctx(['third', 'dst']), H).model; assert.ok(h.e.some(e => e.n === `x"; DROP TABLE t;--_<img src=x onerror=alert(1)>_`));
  for (const d of ddl.DIALECTS) assert.doesNotThrow(() => ddl.sql(h, d), d); assert.ok(!/^\s*DROP TABLE t/m.test(ddl.sql(h, 'postgres')), 'the name never starts a statement');
}

// ---- 5.1 Sort Attributes by Name (on a Physical Order model: the models below say so; the Logical Order facts follow)
{
  const M = model(); M.opt = { attrOrder: 'p' }; ent(M, 'third').a = [['t_b', 'b_note', 0], ['t_k2', 'Zed', 1], ['t_a', 'Alpha', 0], ['t_k1', 'alpha_key', 1], ['t_c', 'C', 0]].map(([id, n, pk]) => ({ id, n, t: 'INTEGER', pk: !!pk }));
  const r = run('Sort Attributes by Name', { tables: 'Selected tables', by: 'Attribute name' }, ctx(['third']), M);
  assert.deepStrictEqual(names(ent(r.model, 'third')), ['Alpha', 'alpha_key', 'b_note', 'C', 'Zed'], 'ALL attributes alphabetical ignoring case, the primary key columns among them'); assert.deepStrictEqual(r.log, ['Sorted.']);
  assert.deepStrictEqual(names(ent(r.model, 'dst')), names(ent(M, 'dst')), 'unselected tables keep their order');
  const all = run('Sort Attributes by Name', { tables: 'All tables', by: 'Attribute name' }, ctx([]), M).model; assert.deepStrictEqual(names(ent(all, 'dst')), ['DId', 'DName', 'DNote', 'SName', 'SName_1', 'SNote', 'SNote_1', 'SNote_2'], 'All tables'); for (const e of all.e) { const k = e.a.map(a => a.n.toUpperCase()); assert.deepStrictEqual(k, k.slice().sort(), e.n + ': alphabetical whatever the keys'); }
  { const O = model(); O.opt = { attrOrder: 'p' }; ent(O, 'third').a = ['zeta', 'TId', 'SName_1', 'Beta', 'alpha', 'SName', 'PId', 'Gamma'].map((n, i) => ({ id: 'o' + i, n, t: 'INTEGER', pk: n === 'TId' }));
    assert.deepStrictEqual(names(ent(run('Sort Attributes by Name', { tables: 'Selected tables', by: 'Attribute name' }, ctx(['third']), O).model, 'third')), ['alpha', 'Beta', 'Gamma', 'PId', 'SName', 'SName_1', 'TId', 'zeta'], 'the sorted order, the key TId in the middle and SName before SName_1'); }
  assert.deepStrictEqual(run('Sort Attributes by Name', { tables: 'Selected tables' }, ctx([])).log, ['Select the tables first.']);
  const one = model(); ent(one, 'third').a = [ent(one, 'third').a[2]]; assert.deepStrictEqual(run('Sort Attributes by Name', { tables: 'All tables' }, ctx([]), one).model.e[2].a, one.e[2].a, 'one attribute: skipped');
  { const L = model(); ent(L, 'third').a = [['t_b', 'nB', 0], ['t_k2', 'kB', 1], ['t_c', 'nC', 0], ['t_k1', 'kA', 1], ['t_a', 'nA', 0]].map(([id, n, pk]) => ({ id, n, t: 'INTEGER', pk: !!pk })); // Logical Order sorts inside the key group and inside the others
    const g = run('Sort Attributes by Name', { tables: 'All tables', by: 'Attribute name' }, ctx([]), L).model; assert.deepStrictEqual(names(ent(g, 'third')), ['kA', 'kB', 'nA', 'nB', 'nC'], 'Logical Order: the keys stay above, each group sorted');
    const f = clone(L); f.opt = { attrOrder: 'p' }; assert.deepStrictEqual(names(ent(run('Sort Attributes by Name', { tables: 'All tables', by: 'Attribute name' }, ctx([]), f).model, 'third')), ['kA', 'kB', 'nA', 'nB', 'nC'].sort((a, b) => a.toUpperCase().localeCompare(b.toUpperCase())), 'Physical Order: one sort over everything');
    const f2 = clone(L); f2.opt = { attrOrder: 'p' }; ent(f2, 'third').a.push({ id: 'z', n: 'aKeyLast', t: 'INTEGER', pk: true }); assert.strictEqual(names(ent(run('Sort Attributes by Name', { tables: 'All tables', by: 'Attribute name' }, ctx([]), f2).model, 'third'))[0], 'aKeyLast', 'Physical Order: a key can sort above everything');
    const l2 = clone(L); ent(l2, 'third').a.push({ id: 'z', n: 'aKeyLast', t: 'INTEGER', pk: true }); assert.deepStrictEqual(names(ent(run('Sort Attributes by Name', { tables: 'All tables', by: 'Attribute name' }, ctx([]), l2).model, 'third')).slice(0, 3), ['aKeyLast', 'kA', 'kB'], 'Logical Order: a key never sorts below a non-key'); }
  const P = model(); ent(P, 'third').a = [{ id: 'a', n: 'zeta', pn: 'AAA', t: 'INTEGER' }, { id: 'b', n: 'alpha', pn: 'ZZZ', t: 'INTEGER' }];
  assert.deepStrictEqual(names(ent(run('Sort Attributes by Name', { tables: 'All tables', by: 'Column name' }, ctx([]), P).model, 'third')), ['zeta', 'alpha'], 'Column Name compares the default column names');
  const H = model(); ent(H, 'third').a = ['<b>', "x'; DROP--", 'a"b', 'éa', 'A'].map((n, i) => ({ id: 'h' + i, n, t: 'TEXT' })); const hs = run('Sort Attributes by Name', { tables: 'All tables', by: 'Attribute name' }, ctx([]), H).model;
  assert.deepStrictEqual(names(ent(hs, 'third')).slice().sort(), names(ent(H, 'third')).slice().sort(), 'hostile names are only reordered'); for (const d of ddl.DIALECTS) assert.doesNotThrow(() => ddl.sql(hs, d), d);
}

// ---- 5.2 Move Keys to the Top (the primary key pass first, then the foreign key pass)
{
  const M = model(); M.opt = { attrOrder: 'p' }; m.addRel(M, 'src', 'third'); const E = ent(M, 'third'), pk = E.a.find(a => a.pk && !a.fk), fk = E.a.find(a => a.fk && !a.pk), pl = n => ({ id: 'k_' + n, n, t: 'INTEGER' });
  assert.ok(pk && fk); E.a = [pl('alpha'), pl('Beta'), pl('Gamma'), fk, pl('SName'), pl('SName_1'), pk, pl('zeta')]; assert.strictEqual(m.validate(M), null); // the sorted table (PId = fk, TId = pk)
  const go = (v, ids = ['third']) => names({ a: run('Move Keys to the Top', { tables: 'Selected tables', fk: true, pk: true, ...v }, ctx(ids), M).model.e.find(e => e.id === 'third').a }).join();
  assert.strictEqual(go({ pk: false }), `${fk.n},alpha,Beta,Gamma,SName,SName_1,${pk.n},zeta`, 'FK only: the FK is first and the PK stays where it was');
  assert.strictEqual(go({ fk: false }), `${pk.n},alpha,Beta,Gamma,${fk.n},SName,SName_1,zeta`, 'PK only: the PK is first');
  assert.strictEqual(go({}), `${fk.n},${pk.n},alpha,Beta,Gamma,SName,SName_1,zeta`, 'both: the FK ends up above the PK');
  assert.strictEqual(go({ pk: false, fk: false }), names(E).join(), 'neither box: nothing moves'); assert.strictEqual(go({}, []), names(E).join(), 'Selected Tables with nothing selected: nothing moves');
  assert.deepStrictEqual(run('Move Keys to the Top', { tables: 'Selected tables', fk: true, pk: true }, ctx(['third']), M).log, ['Moved.']);
  assert.strictEqual(names({ a: run('Move Keys to the Top', { tables: 'All tables', fk: true, pk: true }, ctx([]), M).model.e.find(e => e.id === 'third').a }).join(), `${fk.n},${pk.n},alpha,Beta,Gamma,SName,SName_1,zeta`, 'All tables');
  const L = clone(M); delete L.opt; L.e.find(e => e.id === 'third').a = [pk, ...E.a.filter(a => a !== pk)]; // a Logical Order model has its keys on top already, the PK pass moves nothing there
  assert.strictEqual(names({ a: run('Move Keys to the Top', { tables: 'Selected tables', fk: false, pk: true }, ctx(['third']), L).model.e.find(e => e.id === 'third').a })[0], pk.n, 'Logical Order, PK pass only: the key stays first');
}

// ---- 5.4 Select Parents and Children
{
  const sel = (inputs, ids, M = model(), extra) => run('Select Parents and Children', inputs, ctx(ids, extra), M);
  const M0 = model(); let r = sel({ parents: true, children: true }, ['dst'], M0); assert.deepStrictEqual(r.view, { select: ['dst', 'src'] }, 'the child is added to the selection'); assert.deepStrictEqual(r.model, M0, 'the model does not change'); assert.deepStrictEqual(r.log, []);
  assert.deepStrictEqual(sel({ parents: true, children: false }, ['dst']).view, { select: ['dst'] }); assert.deepStrictEqual(sel({ parents: true, children: false }, ['src']).view, { select: ['src', 'dst'] }, 'the parent'); assert.deepStrictEqual(sel({ parents: false, children: true }, ['src']).view, { select: ['src'] });
  assert.deepStrictEqual(sel({ parents: true, children: true }, ['third']).view, { select: ['third'] }, 'no relationship: unchanged'); assert.deepStrictEqual(sel({ parents: true, children: true }, ['src', 'dst']).view, { select: ['src', 'dst'] }, 'no duplicates');
  r = sel({ parents: true, children: true }, []); assert.deepStrictEqual(r.log, ['Select one or more entities first.']); assert.deepStrictEqual(r.view, {});
  const S = model(); S.diagrams = [{ id: 'sm', n: 'Sub', objs: [{ id: 'dst', x: 0, y: 0 }] }]; assert.deepStrictEqual(sel({ parents: true, children: true }, ['dst'], S, { submodel: 'sm' }).view, { select: ['dst'] }, 'only what the sub model shows');
}

// ---- 5.5 Describe Lookup Entities
{
  const M = model(); ent(M, 'src').n = 'Src'; ent(M, 'dst').n = 'CustomerType'; ent(M, 'third').n = 'Order Type Code';
  const r = run('Describe Lookup Entities', {}, ctx(['src', 'dst', 'third']), M).model.e;
  assert.deepStrictEqual(r.map(e => e.d), ['Lists the kinds of Src.', 'Lists the kinds of Customer.', 'Lists the kinds of Order.']);
  assert.deepStrictEqual(run('Describe Lookup Entities', {}, ctx(['dst']), M).model.e.map(e => e.d), [undefined, 'Lists the kinds of Customer.', undefined], 'selected entities only');
  const P = run('Describe Lookup Entities', {}, ctx(['src'], { level: 'physical' }), M); assert.deepStrictEqual([P.model.e[0].d, P.log], [undefined, ['This script works on the logical model only.']], 'logical model only');
  ent(M, 'src').n = 'TypeX'; assert.strictEqual(run('Describe Lookup Entities', {}, ctx(['src']), M).model.e[0].d, 'Lists the kinds of TypeX.', 'Type at the start keeps the whole name');
  ent(M, 'src').n = '<script>"x"</script>Type'; const h = run('Describe Lookup Entities', {}, ctx(['src']), M).model; assert.strictEqual(h.e[0].d, 'Lists the kinds of <script>"x"</script>.', 'text only'); for (const d of ddl.DIALECTS) assert.doesNotThrow(() => ddl.sql(h, d), d);
}

// ---- 5.3 Rename Indexes
{
  const M = model(); ent(M, 'dst').pkn = 'PK_D'; ent(M, 'dst').idx = [{ id: 'i1', n: 'ix_a', cols: ['d4'], uq: true }, { id: 'i2', n: 'ix_b', cols: ['d5'], uq: false }, { id: 'i3', n: 'ix_c', cols: ['d6'], uq: false }]; ent(M, 'dst').ak = [{ id: 'k1', n: 'ak_1', cols: ['d7'] }]; ent(M, 'third').pkn = 'PK_T';
  const base = { tables: 'Selected tables', type: 'Primary key', using: 'Table name', prefix: '', suffix: '', trunc: false, inc: false, incmode: '1, 2, 3', preview: false, log: false };
  const go = (v, ids = ['dst'], extra, M0 = M) => run('Rename Indexes', { ...base, ...v }, ctx(ids, extra), M0);
  // Primary, Table Name, prefix IX_, suffix _x, numeric increment: IX_<Table>1_x
  let r = go({ prefix: 'IX_', suffix: '_x', inc: true }); assert.strictEqual(ent(r.model, 'dst').pkn, 'IX_Dst1_x', 'prefix + table name + increment + suffix'); assert.ok(r.log.includes('Dst: PK_D -> IX_Dst1_x')); assert.strictEqual(ent(r.model, 'third').pkn, 'PK_T', 'only the selected table');
  const c = clone(M); ent(c, 'dst').n = 'Dst_Third_'; assert.strictEqual(ent(go({ prefix: 'IX_', suffix: '_x', inc: true }, ['dst'], undefined, c).model, 'dst').pkn, 'IX_Dst_Third_1_x', 'the expected name');
  r = go({ prefix: 'IX_', preview: true }); assert.deepStrictEqual(r.model, M, 'Preview Names changes nothing'); assert.ok(/^Preview: 1 name/.test(r.log.at(-1)) && r.log.includes('Dst: PK_D -> IX_Dst'));
  assert.strictEqual(ent(go({ using: 'Current name', prefix: 'a_', suffix: '_z' }).model, 'dst').pkn, 'a_PK_D_z', 'Current name');
  // all kinds, increments counted per table
  r = go({ type: 'All', using: 'Current name', inc: true }); assert.deepStrictEqual([ent(r.model, 'dst').pkn, ent(r.model, 'dst').ak[0].n, ent(r.model, 'dst').idx.map(i => i.n)], ['PK_D1', 'ak_12', ['ix_a3', 'ix_b4', 'ix_c5']], 'one counter per table');
  r = go({ type: 'All', using: 'Current name', inc: true, incmode: 'A, B, C' }); assert.deepStrictEqual([ent(r.model, 'dst').pkn, ent(r.model, 'dst').idx.map(i => i.n)], ['PK_DA', ['ix_aC', 'ix_bD', 'ix_cE']], 'letters');
  assert.deepStrictEqual(ent(go({ type: 'Unique', using: 'Current name', suffix: '_u' }).model, 'dst').idx.map(i => i.n), ['ix_a_u', 'ix_b', 'ix_c'], 'Unique');
  assert.deepStrictEqual(ent(go({ type: 'Non-unique', using: 'Current name', suffix: '_n' }).model, 'dst').idx.map(i => i.n), ['ix_a', 'ix_b_n', 'ix_c_n'], 'Non-unique'); assert.strictEqual(ent(go({ type: 'Non-unique', using: 'Current name', suffix: '_n' }).model, 'dst').pkn, 'PK_D');
  assert.strictEqual(ent(go({ type: 'All', using: 'Current name', suffix: '_n' }, ['dst', 'third'], undefined, M).model, 'third').pkn, 'PK_T_n'); assert.strictEqual(ent(go({ tables: 'All tables', suffix: '_n' }, []).model, 'third').pkn, 'Third_n', 'All tables');
  assert.deepStrictEqual(go({}, []).log, ['Select the tables first.']);
  // truncate: the first N and the last N characters of the base, then the total length, before prefix and suffix
  assert.strictEqual(ent(go({ using: 'Current name', trunc: true, cutstart: '1', cutend: '1', cutlen: 'ALL', prefix: '<', suffix: '>' }).model, 'dst').pkn, '<K_>', 'start, end, then length (PK_D -> K_)');
  assert.strictEqual(ent(go({ using: 'Table name', trunc: true, cutstart: '', cutend: '', cutlen: '2' }).model, 'dst').pkn, 'Ds'); assert.strictEqual(ent(go({ using: 'Table name', trunc: false, cutstart: '1', cutlen: '1' }).model, 'dst').pkn, 'Dst', 'the truncate boxes count only when ticked');
  assert.ok(/whole numbers/.test(go({ trunc: true, cutstart: 'x' }).log[0]) && /whole numbers/.test(go({ trunc: true, cutlen: '-1' }).log[0]));
  r = go({ using: 'Table name', trunc: true, cutstart: '9' }); assert.deepStrictEqual([ent(r.model, 'dst').pkn, /nothing is left/.test(r.log[0])], ['PK_D', true], 'nothing left of the name: not renamed, logged');
  // tablespace and database name messages
  assert.deepStrictEqual(go({ using: 'Tablespace name' }).log, ['Tablespace name works only in a physical model.']);
  const T = clone(M); ent(T, 'dst').st = { ts: 'TS_DATA' }; r = go({ using: 'Tablespace name', prefix: 'I_' }, ['dst', 'third'], { level: 'physical' }, T); assert.deepStrictEqual([ent(r.model, 'dst').pkn, ent(r.model, 'third').pkn], ['I_TS_DATA', 'PK_T'], 'a blank tablespace: the index keeps its name'); assert.ok(r.log.includes('Third has no tablespace; its index names stay as they are.'));
  r = go({ using: 'Tablespace name', log: true }, ['third'], { level: 'physical' }, T); assert.strictEqual(r.out, 'Third has no tablespace; its index names stay as they are.\n', 'the error log goes to the output');
  // physical level writes the physical names of indexes
  r = go({ type: 'Non-unique', using: 'Table name', prefix: 'p_' }, ['dst'], { level: 'physical' }); assert.deepStrictEqual(ent(r.model, 'dst').idx.map(i => i.pn), [undefined, 'p_Dst', 'p_Dst']);
  // hostile
  const H = clone(M); ent(H, 'dst').n = `Q"; DROP TABLE t;--<b>`; const h = go({ type: 'All', prefix: "'; --", suffix: '`', using: 'Table name', inc: true }, ['dst'], undefined, H).model;
  assert.ok(ent(h, 'dst').pkn.startsWith("'; --Q\""), 'the typed text is the name'); for (const d of ddl.DIALECTS) assert.doesNotThrow(() => ddl.sql(h, d), d); assert.ok(!/^\s*DROP TABLE t/m.test(ddl.sql(h, 'postgres')), 'no name starts a statement');
  const long = go({ prefix: 'p'.repeat(130) }); assert.ok(/Not renamed/.test(long.log[0]) && ent(long.model, 'dst').pkn === 'PK_D', 'too long: not renamed'); assert.ok(/Not renamed/.test(go({ prefix: 'a\tb' }).log[0]), 'control characters: not renamed');
}

// ---- 5.9 Detailed Display Style
{
  const M = model(), r = run('Detailed Display Style', {}, ctx([]), M), R = r.model;
  assert.deepStrictEqual(R.fonts, { nk: { b: true, u: true } }, 'non-key attribute font bold and underlined'); assert.strictEqual(R.colors.fnk, '#ff00ff', 'inherited non-key colour');
  assert.deepStrictEqual(r.view, { disp: { detail: 'all', types: true, dom: true }, zoom: 50 }, 'datatypes and domains shown, zoom 50'); assert.deepStrictEqual(R.e, M.e, 'no entity changes');
  const K = clone(M); K.fonts = { nk: { f: 'Arial', s: 14, i: true }, en: { b: true } }; K.cinh = { fnk: true, rl: true }; ent(K, 'src').bg = '#FF00FF'; const k = run('Detailed Display Style', {}, ctx([]), K).model;
  assert.deepStrictEqual([k.fonts.nk, k.fonts.en, k.cinh], [{ f: 'Arial', s: 14, i: true, b: true, u: true }, { b: true }, { rl: true }], 'other font settings stay; the inherit tick is off so the colour shows');
  assert.deepStrictEqual(ent(k, 'src').fc, { fnk: '#000000' }, 'no purple text on the purple background (invisible)'); assert.strictEqual(ent(k, 'dst').fc, undefined);
  const J = clone(M); J.colors = { eb: '#ff00ff' }; assert.ok(run('Detailed Display Style', {}, ctx([]), J).model.e.every(e => e.fc && e.fc.fnk === '#000000'), 'also when the model background colour of entities is that purple');
}

// ---- what a macro may ask of the page is cleaned in the main process
{
  const v = m.cleanMacroView({ zoom: 50, disp: { types: true, detail: 'all', bad_key: 1, x: {}, 'a b': 1, y: 'x'.repeat(50), z: NaN }, select: ['a', 7, '../x', 'b-1', null] });
  assert.deepStrictEqual(v, { zoom: 50, disp: { types: true, detail: 'all' }, select: ['a', 'b-1'] });
  for (const bad of [null, 5, 'x', [], { zoom: 0 }, { zoom: 1e9 }, { zoom: '50' }, { disp: [1] }, { select: 'a' }]) assert.deepStrictEqual(m.cleanMacroView(bad), {}, JSON.stringify(bad));
  assert.deepStrictEqual(m.cleanMacroView({ select: Array(9000).fill('a') }).select.length, 5000);
  const r = MACRO.run('view({ zoom: 50, junk: 1 }); view({ select: [] }); view(null); view(5)', model()); assert.deepStrictEqual(r.view, { zoom: 50, select: [] });
}
console.log('automation script layout ok');
