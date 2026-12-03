// run: node test/physical-wizard.test.js — the Generate Physical Model engine (physical-generate.js): the defaults, what each choice does to the new
// INDEPENDENT physical model, that the logical model is never touched, atomic failure, persistence, and hostile input on every option.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), P = require('../physical-generate.js'), REPO = require('../repo.js');
const { sample, clone } = require('./fixtures');
const logicalOf = M => JSON.stringify({ e: M.e, r: M.r, views: M.views, diagrams: M.diagrams, draw: M.draw, sc: M.sc });
const gen = (M, o = {}) => P.generate(M, { name: 'W', platform: 'postgres', ...o }).entry;
const ent = (M, n) => m.activeView(M).e.find(e => e.n === n);

// ---- the defaults (page 1..5)
{
  const M = sample(), o = P.defaults(M);
  assert.deepStrictEqual({ name: o.name, type: o.type, platform: o.platform, validate: o.validate }, { name: '', type: 'relational', platform: 'snowflake', validate: true }, 'page 1: blank name, Relational, Snowflake, validate after generating');
  assert.deepStrictEqual([o.entities.length, o.views.length], [M.e.length, M.views.length], 'page 2: everything selected');
  assert.deepStrictEqual([o.pkClustered, o.akIdx, o.ieIdx, o.fkIdx, o.extFk, o.tables, o.subtypes], [false, false, false, false, 'delete', 'all', 'identifying'], 'page 2: no index option, Delete Attributes, Create All as Tables, Identifying Relationship');
  assert.deepStrictEqual([o.nst, o.prefix, o.suffix, o.owner, o.spaces, o.case, o.invalid], ['', '', '', 'retain', 'preserve', 'preserve', 'preserve'], 'page 3: no change');
  assert.deepStrictEqual([o.tableSpace, o.nm, o.submodels, o.textBlocks, o.shapes], ['', 'associative', false, false, false], 'page 4 and 5');
  assert.throws(() => P.generate(clone(M), P.defaults(M)), /Name the physical model/, 'a blank name is refused');
  assert.throws(() => P.generate(clone(M), { ...P.defaults(M), name: 'X', type: 'dimensional' }), /type/, 'Dimensional is not built');
  assert.throws(() => P.generate(clone(M), { ...P.defaults(M), name: 'X', nm: 'none' }), /nm/);
}

// ---- the default result is the derived model, byte for byte, and the logical model is untouched
for (const t of d.DIALECTS) {
  const M = sample(); M.target = t; const before = logicalOf(M), sqlD = d.sql(M, t);
  const e = gen(M, { platform: t });
  assert.ok(e.owned && M.pm === e.id && M.physical.length === 2 && M.target === t, `${t}: a new independent model, active; the file's first model is recorded too`);
  assert.strictEqual(m.validate(M), null); assert.strictEqual(m.ownedProblem(M), null);
  assert.strictEqual(d.sql(M, t), sqlD, `${t}: the script is the derived one, byte for byte`);
  assert.strictEqual(logicalOf(M), before, `${t}: the logical model is not changed`);
  const lg = new Set([...M.e.flatMap(x => [x.id, ...x.a.map(a => a.id)]), ...M.r.map(r => r.id)]);
  assert.ok(e.owned.entities.every(x => !lg.has(x.id) && x.a.every(a => !lg.has(a.id))), `${t}: its own ids`);
}
{ // a file with no physical list: the implicit first model is recorded, then the new one; a platform other than the model's changes only the new model
  const M = sample(); assert.ok(!M.physical); gen(M, { platform: 'oracle' });
  assert.deepStrictEqual(M.physical.map(p => [p.n, !!p.owned, p.target]), [['Physical model', false, 'postgres'], ['W', true, 'oracle']]);
  assert.strictEqual(M.target, 'oracle'); assert.ok(/CREATE TABLE/.test(d.sql(M, 'oracle')));
}

// ---- page 2: the objects and the Tables tab options
{
  const M = sample(), keep = M.e.filter(e => !['Customer Order'].includes(e.n)).map(e => e.id), before = logicalOf(M);
  gen(M, { entities: keep, views: [] });
  const Y = m.activeView(M);
  assert.ok(!Y.e.some(e => e.n === 'Customer Order') && Y.e.some(e => e.n === 'Customer') && !(Y.views || []).length, 'an unticked entity and view are not generated');
  assert.ok(M.e.some(e => e.n === 'Customer Order') && (M.views || []).length === 1, 'the logical model still has them');
  assert.ok(!Y.e.some(e => e.a.some(a => a.fk && a.fk.ref && !m.attr(Y, a.fk.ref))), 'no dangling foreign key');
  assert.strictEqual(m.ownedProblem(M), null); assert.strictEqual(m.validate(M), null);
  assert.strictEqual(logicalOf(M), before);
}
{ // Delete Attributes: the child of an unticked parent loses the foreign key column; Make Native keeps it as an ordinary column
  const ids = M0 => M0.e.filter(e => e.n !== 'Customer').map(e => e.id);
  const A = sample(); gen(A, { entities: ids(A), extFk: 'delete' }); const B = sample(); gen(B, { entities: ids(B), extFk: 'native' });
  const colsOf = (M, n) => ent(M, n).a.map(a => a.n), custKey = M => ent(M, 'Customer Order').a.filter(a => !a.fk && !a.pk).map(a => a.n);
  assert.ok(colsOf(B, 'Customer Order').length > colsOf(A, 'Customer Order').length, 'Make Native keeps the columns the deleted parent gave: ' + colsOf(A, 'Customer Order') + ' vs ' + colsOf(B, 'Customer Order'));
  assert.ok(custKey(B).includes('Id') || custKey(B).length, 'a native column'); assert.ok(B.r.length && ent(B, 'Customer Order').a.every(a => !(a.fk && !m.attr(m.activeView(B), a.fk.ref))));
  for (const X of [A, B]) { assert.strictEqual(m.ownedProblem(X), null); assert.strictEqual(m.validate(X), null); }
}
{ // index options and the clustered primary key become the model's Generate Database options; subtype resolution for PostgreSQL
  const M = sample(); const e = gen(M, { akIdx: true, ieIdx: true, fkIdx: true, pkClustered: true, subtypes: 'inheritance', platform: 'postgres' });
  assert.deepStrictEqual(e.gen, { pkClustered: true, akIdx: true, ieIdx: true, fkIdx: true }); assert.strictEqual(e.subinh, true);
  assert.ok(/inherits/i.test(d.sql(M, 'postgres')), 'Inheritance Relationship: the subtype table inherits its parent');
  const N = sample(); const f = gen(N, {}); assert.ok(f.gen === undefined && f.subinh === undefined, 'no option, nothing stored');
  assert.throws(() => gen(sample(), { platform: 'oracle', subtypes: 'inheritance' }), /PostgreSQL/);
}

// ---- page 3: naming conventions (spaces, case, invalid characters; the Ref prefix and number stay; PK names stay)
{
  const M = sample(); ent(M, 'Customer Order').a.push({ id: 'dotcol', n: 'Order.Total', t: 'INTEGER', pk: false });
  gen(M, { platform: 'oracle', spaces: 'underscore', case: 'upper', invalid: 'underscore' });
  const Y = m.activeView(M), t = Y.e.find(e => e.sourceId === 'ord');
  assert.strictEqual(d.tname(t), 'CUSTOMER_ORDER'); assert.ok(t.a.some(a => d.cname(a) === 'ORDER_TOTAL'), 'the dot became an underscore');
  const fk = Y.r.find(r => r.c === t.id); assert.strictEqual(fk.cname, 'RefCUSTOMER' + fk.no, 'the Ref prefix and number stay, the parent part follows the new name: ' + fk.cname);
  assert.ok(/CONSTRAINT PK\d+ PRIMARY KEY/.test(d.sql(M, 'oracle')), 'PK names are unchanged');
  assert.ok(/CREATE TABLE CUSTOMER_ORDER/.test(d.sql(M, 'oracle')));
  assert.ok(M.e.some(e => e.n === 'Customer Order' && e.pn === undefined), 'the logical names are not changed');
  const R = sample(); gen(R, { spaces: 'remove', case: 'lower' }); assert.strictEqual(d.tname(m.activeView(R).e.find(e => e.sourceId === 'ord')), 'customerorder');
  const S = sample(); gen(S, { prefix: 'tb_', suffix: '_x' }); assert.strictEqual(d.tname(m.activeView(S).e.find(e => e.sourceId === 'cust')), 'tb_Customer_x');
  assert.ok(m.activeView(S).r.some(r => /^RefCustomer\d+$/.test(r.cname) === false && r.cname.startsWith('Reftb_Customer_x')), 'a generated foreign key name follows the parent table: ' + m.activeView(S).r.map(r => r.cname));
  const V = sample(); gen(V, { vprefix: 'v_' }); assert.strictEqual(m.activeView(V).views[0].pn, 'v_Expensive Products', 'views have their own prefix');
}
{ // owner handling, and a Naming Standards Template chosen on the page
  const M = sample(); M.e[0].sc = 'sales'; const A = clone(M); gen(A, { owner: 'retain' }); assert.strictEqual(m.activeView(A).e.find(e => e.sourceId === M.e[0].id).sc, 'sales');
  const B = clone(M); gen(B, { owner: 'apply', ownerName: 'dbo' }); assert.ok(m.activeView(B).e.every(e => e.sc === 'dbo'), 'Apply new owner name globally');
  const C = clone(M); gen(C, { owner: 'none' }); assert.ok(m.activeView(C).e.every(e => e.sc === undefined), 'Do not include owner');
  const N = sample(); N.nsts = [{ id: 'nst1', ...require('../namingstd.js').newTemplate({ n: 'T' }) }]; N.nsts[0].physical.Table = { max: 65, case: 'UPPER', pre: 'TB_', suf: '' };
  gen(N, { nst: 'nst1' }); assert.ok(/^TB_/.test(d.tname(m.activeView(N).e[0])), 'the template names the tables: ' + d.tname(m.activeView(N).e[0]));
}

// ---- page 4: global storage default; page 5: artifacts
{
  const M = sample(); gen(M, { tableSpace: 'fast_ts' }); assert.ok(m.activeView(M).e.every(e => e.st && e.st.ts === 'fast_ts')); assert.ok(/TABLESPACE fast_ts/i.test(d.sql(M, 'postgres')));
  const N = sample(); N.diagrams = [{ id: 'sm1', n: 'Sub', objs: [{ id: 'cust', x: 0, y: 0 }] }]; N.draw = [{ id: 'tx1', k: 'text', x: 5, y: 5, t: 'hello' }, { id: 'sh1', k: 'shape', x: 1, y: 1, w: 50, h: 30, st: 'rect' }, { id: 'ln1', k: 'line', a: 'sh1', b: 'tx1' }];
  assert.strictEqual(m.validate(N), null);
  const A = clone(N); gen(A); assert.ok(!(m.activeView(A).diagrams || []).length && !(m.activeView(A).draw || []).length, 'submodels, text blocks and shapes are not generated by default');
  const B = clone(N); gen(B, { submodels: true, textBlocks: true, shapes: true }); const Yb = m.activeView(B);
  assert.ok(Yb.diagrams.length === 1 && Yb.draw.length === 3 && Yb.diagrams[0].objs.every(o => Yb.e.some(e => e.id === o.id)), 'ticked: they come over (the submodel names the new tables)');
  const C = clone(N); gen(C, { textBlocks: true }); assert.deepStrictEqual(m.activeView(C).draw.map(o => o.k), ['text'], 'only the text block; a line needs the shapes at both ends');
  assert.strictEqual(m.ownedProblem(B), null); assert.strictEqual(m.ownedProblem(C), null);
  assert.ok(N.diagrams.length === 1 && N.draw.length === 3, 'the logical model keeps its own');
}
{ // a non-specific relationship becomes an associative entity (the default)
  const M = sample(); gen(M); const Y = m.activeView(M); assert.ok(Y.e.some(e => e.n === 'Student Course' && e.a.filter(a => a.pk && a.fk).length === 2), 'Create associative entity'); assert.ok(!Y.r.some(r => r.card === 'N:M'));
}

// ---- persistence and undo: it round-trips through the repository format, and the whole step is one object (the app snapshots the file's model)
{
  const M = sample(); gen(M, { platform: 'sqlserver', owner: 'apply', ownerName: 'dbo', tableSpace: 'PRIMARY' }); const back = REPO.fromFiles(REPO.toFiles(M)).model;
  assert.strictEqual(m.ownedProblem(back), null); assert.strictEqual(d.sql(back, 'sqlserver'), d.sql(M, 'sqlserver'), 'the script survives save and load');
}

// ---- failure leaves the file's model byte for byte as it was
{
  const M = sample(); gen(M, { name: 'Taken' }); const before = JSON.stringify(M);
  for (const [o, re] of [[{ name: 'taken' }, /already a physical model/], [{ name: 'Z', tableSpace: 'bad space' }, /Table Space/], [{ name: 'Z', entities: ['nope'] }, /not in the logical model/], [{ name: 'Z', owner: 'apply' }, /owner name/]])
    assert.throws(() => P.generate(M, { platform: 'postgres', ...o }), re); assert.strictEqual(JSON.stringify(M), before, 'a refused generate changes nothing');
}

// ---- hostile input, every option
{
  const M = sample(), before = JSON.stringify(M), bad = (o, label) => { assert.throws(() => P.generate(M, { name: 'H', platform: 'postgres', ...o }), Error, label); assert.strictEqual(JSON.stringify(M), before, label + ': nothing changed'); };
  bad({ name: 'a\nb' }, 'a line break in the name'); bad({ name: 'x'.repeat(61) }, 'a long name'); bad({ name: 7 }, 'a number as a name'); bad({ platform: 'postgres; DROP' }, 'an unknown platform'); bad({ platform: '__proto__' }, 'a prototype name');
  bad({ prefix: 'a\u0000b' }, 'a NUL in a prefix'); bad({ suffix: 'a\r\nb' }, 'a line break in a suffix'); bad({ ownerName: 'a\nb', owner: 'apply' }, 'a line break in the owner'); bad({ tableSpace: "x'; DROP TABLE y; --" }, 'SQL as a table space');
  bad({ tableSpace: '<script>' }, 'markup as a table space'); bad({ nst: 'nope' }, 'a template that is not there'); bad({ nst: 5 }, 'a number as a template'); bad({ entities: 'cust' }, 'a string as the entity list'); bad({ entities: [{ id: 'cust' }] }, 'objects as ids');
  bad({ views: ['cust'] }, 'an entity id as a view'); bad({ spaces: 'x' }, 'an unknown spaces rule'); bad({ case: 'title' }, 'an unknown case rule'); bad({ validate: 'yes' }, 'a string as a flag'); bad({ akIdx: 1 }, 'a number as a flag'); bad({ extra: 1 }, 'an unknown option');
  bad({ __proto__: { x: 1 }, constructor: 1 }, 'prototype keys'); assert.throws(() => P.generate(M, null), /not an object/); assert.throws(() => P.generate(M, [1]), /not an object/); assert.throws(() => P.generate(M, 'x'), Error);
  assert.ok(!({}).x && !Object.prototype.polluted, 'no prototype was changed');
  // text that is only odd (not control characters) is accepted and lands in the script as a quoted identifier, never as SQL
  const H = sample(); gen(H, { prefix: 'x"; DROP TABLE y; --', suffix: "'`]", owner: 'apply', ownerName: 'o"; DROP' });
  const text = d.sql(H, 'postgres'); assert.ok(text.includes('x""; DROP TABLE y; --Customer'), 'the quote is doubled inside the identifier'); assert.ok(!/^\s*DROP TABLE y/m.test(text), 'no statement of its own');
  for (const t of d.DIALECTS) assert.doesNotThrow(() => d.sql(H, t), t + ': still writes');
}
console.log('physical wizard ok');
