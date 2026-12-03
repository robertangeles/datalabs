// run: node test/bigmodel.test.js — a model of real size (90 entities, 510 relationships, 3000 attributes, synthetic) is valid, and no list that a person must pick from stops short of it.
const assert = require('assert');
const { bigModel } = require('./bigmodel'), m = require('../model.js'), UNU = require('../naming-utility.js');
const M = bigModel();
assert.ok(M.e.length === 90 && M.r.length === 510 && M.e.reduce((n, e) => n + e.a.length, 0) >= 3000 && m.validate(M) === null);
const r = UNU.search(M, { find: 'Attribute' });
assert.ok(r.rows.length > 2000 && r.more === 0, `Find and Replace lists every match of a model of this size (${r.rows.length}, ${r.more} not listed)`);
// Lint warns about the columns a real server refuses (ddl.js COL_FAULTS, platforms `rejects`) as part of its one pass over the attributes: 3000 of them stay fast on SQL Server, the platform with the most rules.
{
  const ddl = require('../ddl.js'), X = bigModel(); X.target = 'sqlserver'; X.e[0].a.push({ id: 'zj', n: 'Doc', t: 'JSON_OBJECT' }, { id: 'zt', n: 'Stamp', t: 'TIMESTAMP', def: 'CURRENT_TIMESTAMP' });
  const t0 = process.hrtime.bigint(), L = ddl.lint(X, 'sqlserver'), ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.strictEqual(L.filter(x => x.refused).length, 2, 'the two refused columns are found among 3000'); assert.ok(ms < 1500, `lint of ${X.e.reduce((n, e) => n + e.a.length, 0)} attributes took ${ms.toFixed(0)} ms (about 50 ms measured)`);
}
console.log('bigmodel ok');
