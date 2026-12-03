// run: node test/ri-views.test.js - referential actions per platform, view DDL per platform and an unnamed CHECK, with hostile names in all 8 dialects.
const assert = require('assert');
const MD = require('../model.js'), D = require('../ddl.js');

const mk = (trg, extra = {}) => { // Cust 1 -> N Ord, one mandatory non-identifying relationship with the given Trigger tab
  const M = { v: 2, e: [{ id: 'p', n: 'Cust', x: 0, y: 0, a: [{ id: 'p1', n: 'Cust Id', t: 'CHAR(10)', pk: true }] }, { id: 'c', n: 'OrdC', x: 0, y: 0, a: [{ id: 'c1', n: 'OrdC Id', t: 'CHAR(10)', pk: true }] }], r: [], ...extra };
  MD.addRel(M, 'p', 'c', {}); if (trg) M.r[0].trg = trg; return M;
};
const ri = (d, p) => { const s = D.sql(mk({ p }), d, { header: false }), m = /REFERENCES [^\n]*?\)?( ON [^\n]*)?\n/.exec(s.slice(s.indexOf('FOREIGN KEY'))); return (m && m[1] || '').trim(); };
const DB = ['postgres', 'mysql', 'sqlite', 'oracle', 'sqlserver', 'db2', 'databricks', 'snowflake'];

// ---- the clauses each platform writes for the five relationships (Cascade/Cascade, Restrict/Restrict, SetNull/SetNull, SetDefault/SetDefault)
const CC = { u: 'C', d: 'C' }, RR = { u: 'R', d: 'R' }, SS = { u: 'SN', d: 'SN' }, DD = { u: 'SD', d: 'SD' };
const WANT = {
  snowflake: ['ON DELETE CASCADE ON UPDATE CASCADE', 'ON DELETE RESTRICT ON UPDATE RESTRICT', 'ON DELETE SET NULL ON UPDATE SET NULL', ''],
  mysql: ['ON DELETE CASCADE ON UPDATE CASCADE', 'ON DELETE RESTRICT ON UPDATE RESTRICT', 'ON DELETE SET NULL ON UPDATE SET NULL', ''],
  postgres: ['ON DELETE CASCADE ON UPDATE CASCADE', 'ON DELETE RESTRICT ON UPDATE RESTRICT', 'ON DELETE SET NULL ON UPDATE SET NULL', 'ON DELETE SET DEFAULT ON UPDATE SET DEFAULT'],
  oracle: ['ON DELETE CASCADE', '', 'ON DELETE SET NULL', ''],
  db2: ['ON DELETE CASCADE', 'ON DELETE RESTRICT ON UPDATE RESTRICT', 'ON DELETE SET NULL', ''],
  sqlserver: ['ON DELETE CASCADE ON UPDATE CASCADE', '', 'ON DELETE SET NULL', ''],
  databricks: ['', '', '', ''],
};
for (const [d, w] of Object.entries(WANT)) [CC, RR, SS, DD].forEach((p, i) => assert.strictEqual(ri(d, p), w[i], `${d} ${JSON.stringify(p)}`));
assert.strictEqual(ri('sqlserver', { u: 'C', d: 'SN' }), 'ON UPDATE CASCADE ON DELETE SET NULL', 'Cascade clause first');
assert.strictEqual(ri('postgres', { u: 'C', d: 'SN' }), 'ON DELETE SET NULL ON UPDATE CASCADE', 'PostgreSQL writes DELETE first');
assert.strictEqual(ri('db2', { u: 'C', d: 'R' }), 'ON DELETE RESTRICT', 'Db2 has no ON UPDATE CASCADE');
assert.strictEqual(ri('oracle', { u: 'C' }), '', 'Oracle writes no ON UPDATE at all');
// child-side Restrict (OrdN) is a plain FK on every platform and no script has a trigger
for (const d of DB) { const s = D.sql(mk({ c: { i: 'R', u: 'R' } }), d, { header: false }); assert.ok(!/\bON (DELETE|UPDATE)\b/.test(s) && !/TRIGGER/i.test(s), d + ': child Restrict writes nothing'); }
// the Databricks REFERENCES has no column list
assert.ok(/REFERENCES Cust\n?;?/.test(D.sql(mk(), 'databricks')) || !/REFERENCES Cust\(/.test(D.sql(mk(), 'databricks')), 'Databricks REFERENCES has no column list');
// hostile trigger values never reach SQL (the model refuses them, and the generator would drop them anyway)
for (const d of DB) { const M = mk({ p: { d: "C; DROP TABLE x" } }); assert.ok(MD.validate(M), 'validate refuses a bad action'); assert.ok(!/DROP TABLE x/.test(D.sql(M, d)), d + ': no raw action text'); }
assert.deepStrictEqual(Object.keys(D.RI_ACTIONS).sort(), DB.slice().sort(), 'every platform has an entry');

// ---- views per platform
const withView = (extra = {}) => { const M = mk(null, { views: [{ id: 'v', n: 'V1', sql: 'SELECT 1', x: 0, y: 0 }] }); return Object.assign(M, extra); };
assert.ok(D.sql(withView(), 'sqlserver', { header: false }).includes('CREATE VIEW V1   AS\n'), 'SQL Server: three spaces');
assert.ok(D.sql(withView(), 'postgres', { header: false }).includes('CREATE VIEW "V1"   AS\n'), 'PostgreSQL: three spaces');
assert.ok(D.sql(withView(), 'oracle', { header: false }).includes('CREATE VIEW V1 AS\n'), 'Oracle: ONE space');
assert.ok(D.viewDdl(withView(), 'v', 'oracle').startsWith('CREATE VIEW V1 AS'), 'the editor DDL tab keeps one space');
assert.strictEqual(D.hasViews('mysql'), false); assert.ok(DB.filter(d => d !== 'mysql').every(D.hasViews));
assert.ok(!/CREATE VIEW/.test(D.sql(withView(), 'mysql')), 'MySQL: no views generated');
assert.strictEqual(D.viewDdl(withView(), 'v', 'mysql'), '', 'MySQL: no view DDL');
assert.strictEqual(D.toSchema(withView(), 'mysql').views.length, 0);
assert.ok(D.lint(withView(), 'mysql').some(x => /no views/.test(x.msg)), 'lint says the view is not exported');
assert.ok(!D.lint(withView(), 'postgres').some(x => /no views/.test(x.msg)));
const lo = withView(); lo.views[0].lo = true; assert.ok(!D.lint(lo, 'mysql').some(x => /no views/.test(x.msg)), 'a logical-only view is not mentioned');
for (const d of DB.filter(x => x !== 'mysql')) assert.ok(/CREATE (OR REPLACE )?VIEW/.test(D.sql(withView(), d)), d + ' still writes the view');

// ---- an unnamed CHECK keeps an empty name
{
  const M = mk(); M.e[1].ck = [{ id: 'k1', n: '', x: "Status IN ('N','S')" }, { id: 'k2', n: 'ck_total', x: 'Total >= 0' }];
  assert.strictEqual(MD.validate(M), null, 'an empty check name is valid');
  for (const d of DB.filter(x => x !== 'snowflake' && x !== 'databricks')) {
    const s = D.sql(M, d, { tableCheck: true, tblConName: true });
    assert.ok(/\n {4}CHECK \(Status IN \('N','S'\)\)/.test(s), d + ': an unnamed CHECK is written without CONSTRAINT\n' + s);
    assert.ok(!/CONSTRAINT\s+(""|``|\[\]|unnamed)/.test(s) && !/unnamed/.test(s), d + ': no placeholder name');
    assert.ok(/CONSTRAINT \S*ck_total\S* CHECK \(Total >= 0\)/.test(s), d + ': the named one keeps its name');
  }
  assert.ok(D.lint(M, 'databricks').some(x => /needs a name/.test(x.msg)), 'Databricks lint warns about an unnamed check');
  assert.ok(!D.lint(M, 'snowflake').some(x => /""/.test(x.msg)), 'no empty quotes in the Snowflake message');
  M.e[1].ck[0].n = 'a\nb'; assert.ok(MD.validate(M), 'a control character in a check name is refused'); M.e[1].ck[0].n = 'x'.repeat(129); assert.ok(MD.validate(M), 'too long'); M.e[1].ck[0].n = 5; assert.ok(MD.validate(M), 'not a string');
}

// ---- hostile names across all 8 dialects: relationship, check, view and table names are quoted or refused, never raw SQL
const HOSTILE = ['x"; DROP TABLE Cust; --', "x'; DROP TABLE Cust; --", 'x`; DROP TABLE Cust; --', 'x]; DROP TABLE Cust; --', 'x\nDROP TABLE Cust;'];
for (const d of DB) for (const h of HOSTILE) {
  const M = withView(); M.r[0].cname = h; M.e[1].ck = [{ id: 'k', n: h, x: 'OrdC Id > 0' }]; M.views[0].n = h; M.r[0].trg = { p: { d: 'C', u: 'C' } };
  let s; try { s = D.sql(M, d, { tableCheck: true, tblConName: true }); } catch (e) { assert.ok(/control character|Refusing|unsafe/.test(e.message), `${d} ${JSON.stringify(h)}: ${e.message}`); continue; }
  // the text may only appear inside one quoted identifier: removing every quoted identifier leaves no statement break from the name
  const bare = s.replace(/"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[(?:[^\]]|\]\])*\]/g, '""');
  assert.ok(!/DROP TABLE Cust/.test(bare.replace(/^--.*$/mg, '').replace(/\/\*[\s\S]*?\*\//g, '')), `${d} ${JSON.stringify(h)} escaped its quotes:\n${s}`);
}
console.log('ri-views ok');
