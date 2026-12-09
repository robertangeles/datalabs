// run: node test/physical.test.js — several named physical models over one logical model.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), U = require('../usage.js'), REPO = require('../repo.js'), MJ = require('../modeljson.js'), C = require('../compare.js');
const { sample, modelJson, clone } = require('./fixtures');

const M = sample(); M.target = 'postgres'; M.e[0].sc = 'sales'; const base = d.sql(M, 'postgres');
assert.strictEqual(m.delPhysical(M, 'nope'), false, 'a model without physical models has nothing to delete');
const dev = m.addPhysical(M, 'Dev', { catalog: 'shop', sfx: '_dev' }), snow = m.addPhysical(M, 'Snow', { target: 'snowflake', catalog: 'SHOP', sfx: '_prod' });
assert.deepStrictEqual(M.physical.map(p => p.n), ['Physical model', 'Dev', 'Snow'], 'the first call records the existing settings as the first model');
assert.strictEqual(M.pm, M.physical[0].id); assert.strictEqual(m.validate(M), null);
{ const X = clone(M); m.addPhysical(X, 'Bad').target = 'nope'; assert.ok(m.validate(X), 'an unknown target is refused'); }
// one logical model, three physical models, three scripts
const first = d.sql(M, 'postgres'), devSql = d.sql(m.physicalView(M, dev.id), 'postgres', { owner: true }), snowSql = d.sql(m.physicalView(M, snow.id), 'snowflake'); // owner: schemas are written only with Generate Owner (PostgreSQL)
assert.strictEqual(first, base, 'adding physical models leaves the existing script as it was');
assert.ok(/CREATE SCHEMA IF NOT EXISTS "sales_dev"/.test(devSql) || devSql.includes('sales_dev'), 'the suffix is on every schema of the dev model');
assert.ok(!d.sql(M, 'postgres', { owner: true }).includes('sales_dev') && snowSql.includes('sales_prod'));
assert.strictEqual(m.physicalView(M, dev.id).pm, dev.id); assert.strictEqual(M.pm, M.physical[0].id, 'a view never changes the original');
// activating one moves the working settings; they are written back when another is chosen
m.activatePhysical(M, dev.id); assert.deepStrictEqual([M.catalog, M.sfx, M.target], ['shop', '_dev', 'postgres']);
M.sfx = '_dev2'; m.syncPhysical(M); assert.strictEqual(dev.sfx, '_dev2', 'edits to the working settings belong to the active model');
m.activatePhysical(M, snow.id); assert.deepStrictEqual([M.target, M.catalog, M.sfx], ['snowflake', 'SHOP', '_prod']); assert.strictEqual(dev.sfx, '_dev2');
// deleting
assert.strictEqual(m.delPhysical(M, snow.id), true); assert.strictEqual(M.pm, M.physical[0].id, 'deleting the active model activates another'); assert.strictEqual(M.target, 'postgres');
assert.strictEqual(m.delPhysical(M, dev.id), true); assert.strictEqual(m.delPhysical(M, M.physical[0].id), false, 'the last model stays');
// validation
{ const X = clone(M); m.addPhysical(X, 'Dev'); m.addPhysical(X, 'Dev'); assert.match(m.validate(X), /physical model/i, 'names are unique'); }
{ const X = clone(M); m.addPhysical(X, 'B', { catalog: 'a.b' }); assert.ok(m.validate(X), 'a dotted catalog is refused'); }
{ const X = clone(M); X.physical[0].typemap = { postgres: { TEXT: 'x; DROP TABLE y' } }; assert.ok(m.validate(X), 'a typemap inside a physical model is checked too'); }
// the repository format keeps them
{ const X = clone(M); const a = m.addPhysical(X, 'Prod', { sfx: '_p' }); m.activatePhysical(X, a.id); X.typemap = { postgres: { TEXT: 'CITEXT' } }; m.syncPhysical(X);
  m.syncFks(X); /* the app numbers constraints on every commit; the numbers are stored with the entities */ const back = REPO.fromFiles(REPO.toFiles(X)).model; assert.deepStrictEqual(back.physical, X.physical); assert.strictEqual(back.pm, X.pm); const stm = x => x.split('\n\n').sort().join('\n\n'); /* the generated PK<n>/Ref<Parent><n> numbers follow entity order, which a repository changes */ assert.strictEqual(stm(d.sql(back, 'postgres')), stm(d.sql(X, 'postgres')), 'the same statements (a repository lists entities by name)'); }
// compare two physical models of the same database: only the suffix differs
{ const X = clone(M); const p = m.addPhysical(X, 'Dev', { sfx: '_dev' }); const a = d.toSchema(X, 'postgres'), b = d.toSchema(m.physicalView(X, p.id), 'postgres');
  assert.ok(C.diffSchemas(b, a, 'postgres', {}).items.length > 0, 'the models differ'); assert.strictEqual(C.diffSchemas(a, d.toSchema(X, 'postgres'), 'postgres', {}).items.length, 0); }
// golden thread: the model.json import gives Databricks and Snowflake
{ const { model: L } = MJ.fromJson(modelJson()); assert.deepStrictEqual(L.physical.map(p => p.n), ['Databricks', 'Snowflake']); assert.strictEqual(L.target, 'databricks'); assert.strictEqual(m.validate(L), null);
  assert.ok(d.sql(m.physicalView(L, L.physical[1].id), 'snowflake').includes('CREATE TABLE')); const t = U.thread(L, L.concepts[0].id); assert.deepStrictEqual(t.models.map(x => x.name), ['Databricks', 'Snowflake']); assert.ok(t.models[1].table);
  assert.ok(U.threadCheck(L).checks.some(c => /Snowflake script/.test(c.name || c.label || '')), 'each physical model is checked');
  // dev/prod of one target add columns to the project CSV
  const P = clone(L); const dv = m.addPhysical(P, 'Dev', { target: 'databricks', sfx: '_dev' }); const head = U.threadRows(P)[0]; assert.ok(head.includes('Dev: table') && head.includes('Dev: type')); assert.strictEqual(U.threadRows(L)[0].length, U.THREAD_HEAD.length, 'one model per cloud dialect adds no columns'); assert.ok(dv.id); }
console.log('physical ok');
