// A description is written as a string literal. Platforms that read a backslash in a literal as an escape (platform flag bsEsc: Redshift, Greenplum, from their PostgreSQL 8.x heritage)
// must double it, or a description ending in a backslash would swallow the closing quote and let the rest run as SQL.
const assert = require('assert'), ddl = require('../ddl.js'), m = require('../model.js'), PL = require('../platforms.js'), { sample } = require('./fixtures');
const evil = "x\\'; DROP TABLE victim; --", tail = 'ends with a backslash \\';
function script(family) {
  const M = sample(); M.target = 'postgres'; M.e[0].d = evil; M.e[0].a[0].d = tail;
  if (family) { const f = PL.family(family), v = f.versions[f.versions.length - 1]; m.setPlatform(M, f.dialect, family, v.name); M.target = f.dialect; }
  return ddl.sql(M, 'postgres', { comments: true, colComments: true, header: false });
}
const lines = sql => sql.split('\n').filter(l => /^COMMENT ON (TABLE|COLUMN)/.test(l) && /DROP TABLE victim|ends with a backslash/.test(l)); // only the lines of the hostile descriptions (the sample has harmless ones too)
for (const family of ['redshift', 'greenplum']) {
  const ls = lines(script(family)); assert.ok(ls.length >= 2, family + ': the descriptions are written as COMMENT ON statements: ' + ls.length);
  for (const l of ls) { const lit = l.slice(l.indexOf(' IS ') + 4); assert.ok(!/(^|[^\\])\\(?!\\)'$/.test(lit) && !/[^\\]\\'/.test(lit.slice(0, -1)), family + ': a lone backslash before a quote: ' + l); assert.ok(/\\\\/.test(lit), family + ': the backslash is doubled: ' + l); }
}
// plain PostgreSQL keeps its standard literals: a backslash stays one character
{ const ls = lines(script(null)); assert.ok(ls.length >= 2); assert.ok(ls.every(l => !/\\\\/.test(l)), 'PostgreSQL: not doubled: ' + ls.join(' | ')); }
console.log('strlit ok');
// the compare script writes comments through the same literals: the model's platform version must reach it
{
  const CMP = require('../compare.js'), f = PL.family('redshift'), v = f.versions[f.versions.length - 1], pf = PL.resolve('postgres', 'redshift', v.name).id;
  const items = [{ kind: 'x', ops: [{ op: 'comment', table: 'T', col: 'C', text: tail }, { op: 'comment', table: 'T', text: evil }] }];
  const withPf = CMP.modifyScript(items, 'postgres', { pf }).sql, without = CMP.modifyScript(items, 'postgres', {}).sql;
  const ls = s => s.split('\n').filter(l => /^COMMENT ON/.test(l));
  assert.ok(ls(withPf).length === 2 && ls(withPf).every(l => /\\\\/.test(l)), 'Redshift compare script doubles the backslash: ' + ls(withPf).join(' | '));
  assert.ok(ls(without).every(l => !/\\\\/.test(l)), 'plain PostgreSQL compare script is unchanged');
  assert.strictEqual(ls(without).length, 0, 'platform unknown: the description with a backslash is not written'); assert.ok(/-- MANUAL: .*backslash/.test(without), 'it is a MANUAL note: ' + without.slice(0, 300));
  const std = PL.resolve('postgres', undefined, undefined).id, plain = CMP.modifyScript(items, 'postgres', { pf: std }).sql;
  assert.ok(ls(plain).length === 2 && ls(plain).every(l => !/\\\\/.test(l)), 'a known standard PostgreSQL platform writes the comment as typed: ' + ls(plain).join(' | '));
  console.log('strlit compare ok');
}
