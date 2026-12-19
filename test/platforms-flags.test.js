// run: node test/platforms-flags.test.js [--write] — stage 5d: the platform flags that were marked `ours`, one assertion per fact,
// with the versions on both sides of each change. The golden scripts (test/golden/flags/*.sql) are snapshots of our own output; --write regenerates them when the output changes on purpose.
// (The foreign key name of Db2 z/OS and the PostgreSQL inheritance, `ours` here before, are settled in test/platforms-layout.test.js.)
// (The versions past their vendor's end of support were removed on 2026-11-18: their scripts, flags and assertions went with them.)
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), TM = require('../typemap.js'), PL = require('../platforms.js'), CMP = require('../compare.js');

const E = (id, n, attrs, o) => ({ id, n, x: 0, y: 0, ...(o || {}), a: attrs.map(([an, t, ao], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(ao || {}) })) });
const same = (code, text, msg) => { const file = path.join(__dirname, 'golden', 'flags', code + '.sql'); if (process.argv.includes('--write')) fs.writeFileSync(file, text); assert.strictEqual(text, fs.readFileSync(file, 'utf8'), msg); };

// ---- the Customer / Orders sample (Sample.model)
function sample(fam, ver) {
  const d = PL.family(fam).dialect, M = { v: 2, target: d, platform: fam, version: ver, e: [
    E('cu', 'Customer', [['Id', 'INTEGER', { pk: true, ai: true, seed: 1, inc: 1 }], ['Name', 'VARCHAR(100)', { nn: true }], ['Created', 'TIMESTAMP'], ['Amount', 'DECIMAL(12,2)', { rt: '@var > 0', rn: 'ckAmount' }]]),
    E('or', 'Orders', [['Id', 'INTEGER', { pk: true }], ['Note', 'TEXT']]),
  ], r: [], views: [] };
  m.addRel(M, 'cu', 'or', {}); M.e[1].a.find(a => a.fk).fk.crole = 'CustomerId';
  M.e[0].idx = [{ id: 'i1', n: 'IX_Name', cols: [M.e[0].a[1].id], uq: false, ie: true }];
  return M;
}
const OPT = { ieIdx: true, banner: null }, run = (fam, ver, g) => ddl.sql(sample(fam, ver), PL.family(fam).dialect, { ...OPT, ...g });

// ---- every golden script for the sample
const SCRIPTS = [['ORA19C', 'oracle', 'Oracle 19c'], ['MSS2019', 'sqlserver', 'Microsoft SQL Server 2019'], ['MSS2022', 'sqlserver', 'Microsoft SQL Server 2022'], ['ZOS13', 'db2', 'IBM Db2 for z/OS 13.x']];
for (const [code, fam, ver] of SCRIPTS) {
  const M = sample(fam, ver); assert.strictEqual(m.validate(M), null, code);
  same(code, ddl.sql(M, PL.family(fam).dialect, OPT), `${code} (${ver}) writes the golden script`);
}

// ---- Oracle: 19c writes the identity clause
assert.ok(/Id +NUMBER\(38, 0\) +GENERATED ALWAYS AS IDENTITY \(START WITH 1 INCREMENT BY 1 NOCYCLE\),/.test(run('oracle', 'Oracle 19c')), 'Oracle 19c: identity, no NOT NULL');
assert.ok(/Created +TIMESTAMP\(6\),/.test(run('oracle', 'Oracle 19c')));
assert.strictEqual(PL.version('oracle', 'Oracle 19c').flags, undefined, 'Oracle 19c: settled, no `ours` mark');

// ---- SQL Server: the index probe reads sys.indexes; IDENTITY(1,1); a blank line before `go`
for (const v of ['Microsoft SQL Server 2022', 'Microsoft SQL Server 2025']) { const s = run('sqlserver', v, { verify: true }); assert.ok(s.includes("IF EXISTS (SELECT * FROM sys.indexes WHERE object_id=OBJECT_ID('Customer') AND name='IX_Name')"), v + ': sys.indexes'); }
assert.ok(/Id +int +IDENTITY\(1,1\),/.test(run('sqlserver', 'Microsoft SQL Server 2022')), 'IDENTITY(1,1), no NULL token');
assert.ok(/NONCLUSTERED \(Id\)\n\)\n\ngo\n/.test(run('sqlserver', 'Microsoft SQL Server 2022')), 'a blank line before go');

// ---- Db2
const idLine = (v, rest) => run('db2', v, rest);
assert.ok(/IDENTITY \(START \nWITH 1, INCREMENT BY 1, NO CACHE, NO CYCLE\),/.test(idLine('IBM Db2 for z/OS 13.x')), 'z/OS 13: identity with NO CYCLE, the line broken after START');
assert.ok(/IDENTITY \(START WITH 1, INCREMENT BY 1, NO CACHE\),/.test(idLine('IBM Db2 for LUW 11.x-12.x')), 'LUW: one line');
// the unique index behind each primary key: z/OS 13, in the order PK1, IX_Name, PK2; none for LUW
assert.ok(/CREATE UNIQUE INDEX PK1 ON Customer\(Id\)[\s\S]*CREATE INDEX IX_Name[\s\S]*CREATE UNIQUE INDEX PK2 ON Orders\(Id\)/.test(idLine('IBM Db2 for z/OS 13.x')), 'z/OS 13: the unique primary key indexes');
assert.ok(!/CREATE UNIQUE INDEX PK1/.test(idLine('IBM Db2 for LUW 11.x-12.x')), 'LUW: no unique primary key index');
for (const v of ['IBM Db2 for z/OS 13.x', 'IBM Db2 for LUW 11.x-12.x']) assert.ok(/CONSTRAINT PK1 PRIMARY KEY \(Id\)/.test(idLine(v)), v + ': a named primary key');
assert.ok(/REFERENCES Customer\(Id\)  ENFORCED\n/.test(idLine('IBM Db2 for z/OS 13.x')), 'z/OS 13: ENFORCED, two spaces before it'); assert.ok(!/ENFORCED/.test(idLine('IBM Db2 for LUW 11.x-12.x')), 'LUW: no ENFORCED');
assert.strictEqual(PL.version('db2', 'IBM Db2 for z/OS 13.x').flags.ours, undefined, 'z/OS 13: settled, no `ours` mark');

// ---- the second sample: names, alternate keys, how a stored length is printed, and the name options unticked
function sample2(fam, ver) {
  const d = PL.family(fam).dialect, M = { v: 2, target: d, platform: fam, version: ver, e: [
    E('pa', 'Parent', [['ParentId', 'INTEGER', { pk: true }], ['Code', 'VARCHAR(10)', { nn: true }], ['Amt', 'DECIMAL(10,2)', { rt: '@var > 0' }]], { ak: [{ id: 'k1', n: 'AK_Code', cols: ['paCode_1'] }] }),
    E('ch', 'Child', [['ChildId', 'INTEGER', { pk: true }]]),
    E('le', 'LenTest', [['LenId', 'INTEGER', { pk: true }], ['c_len', 'CHAR(5)'], ['c_ed', 'CHAR(10)'], ['c_0', 'CHAR(0)'], ['v_len', 'VARCHAR(30)'], ['v_ed', 'VARCHAR(10)'], ['v_0', 'VARCHAR(0)'], ['t_text', 'TEXT'], ['p_pic', 'PICTURE'],
      ['d_len', 'DECIMAL(12,2)'], ['d_ed', 'DECIMAL(10,0)'], ['d_0', 'DECIMAL(0,0)'], ['ts', 'TIMESTAMP']]),
  ], r: [], views: [] };
  m.addRel(M, 'pa', 'ch', {}); return M;
}
const run2 = (code, fam, ver, g) => { const M = sample2(fam, ver); assert.strictEqual(m.validate(M), null, code); return ddl.sql(M, PL.family(fam).dialect, { akIdx: true, ieIdx: true, banner: null, ...g }); };
const N2 = [['N2ORA2', 'oracle', 'Oracle 19c'], ['N2MS', 'sqlserver', 'Microsoft SQL Server 2022'], ['N2DB2', 'db2', 'IBM Db2 for LUW 11.x-12.x']];
for (const [code, fam, ver] of N2) {
  const s = run2(code, fam, ver); same(code, s, `${code}: the names (PK<n>, Ref<Parent><n>, an unnamed check), the alternate key as an index, and the stored lengths as the golden script has them`);
  assert.ok(/PRIMARY KEY/.test(s) && /RefParent1/.test(s) && /AK_Code/.test(s), code);
}
// PK1/PK2/PK3 follow the entities' creation order, not the alphabetical order the tables are written in
{ const s = run2('N2ORA2', 'oracle', 'Oracle 19c'); assert.ok(/CONSTRAINT PK1 PRIMARY KEY \(ParentId\)/.test(s) && /CONSTRAINT PK2 PRIMARY KEY \(ChildId\)/.test(s) && /CONSTRAINT PK3 PRIMARY KEY \(LenId\)/.test(s) && /ADD CONSTRAINT RefParent1/.test(s)); assert.ok(/\n +CHECK \(Amt > 0\)/.test(s) && !/CONSTRAINT \w+ CHECK/.test(s), 'an unnamed check stays unnamed'); }
// a named check: kept by Oracle, SQL Server and Db2 (the sample's ckAmount)
for (const [fam, ver, kept] of [['oracle', 'Oracle 19c', true], ['sqlserver', 'Microsoft SQL Server 2022', true], ['db2', 'IBM Db2 for LUW 11.x-12.x', true]])
  assert.strictEqual(/CONSTRAINT ckAmount CHECK/.test(run(fam, ver)), kept, `${ver}: the check name is ${kept ? 'written' : 'dropped'}`);
// the name options unticked (Db2 LUW and Oracle 19c)
for (const [code, fam, ver] of [['N2DB2_off', 'db2', 'IBM Db2 for LUW 11.x-12.x'], ['N2ORA2_off', 'oracle', 'Oracle 19c']]) same(code, run2(code, fam, ver, { pkName: false, fkName: false }), code + ': no PK name, no FK name');
// a stored length is printed as it is on every platform; the editor's 0 is its default 18 (CHAR(0) -> CHAR(18), DECIMAL(0,0) -> DECIMAL(18,0)), never the platform grid's default
{
  const col = (fam, ver, t) => { const prof = PL.resolve(PL.family(fam).dialect, fam, ver); return TM.mapLogical(t, prof.dialect, prof); };
  const T = ['CHAR(5)', 'CHAR(10)', 'CHAR(0)', 'VARCHAR(30)', 'VARCHAR(10)', 'VARCHAR(0)', 'TEXT', 'PICTURE', 'DECIMAL(12,2)', 'DECIMAL(10,0)', 'DECIMAL(0,0)', 'TIMESTAMP'];
  const WANT = {
    'oracle|Oracle 19c': ['CHAR(5)', 'CHAR(10)', 'CHAR(18)', 'VARCHAR2(30)', 'VARCHAR2(10)', 'VARCHAR2(18)', 'CLOB', 'BLOB', 'NUMBER(12, 2)', 'NUMBER(10, 0)', 'NUMBER(18, 0)', 'TIMESTAMP(6)'],
    'postgres|PostgreSQL 13.x-16.x': ['character(5)', 'character(10)', 'character(18)', 'varchar(30)', 'varchar(10)', 'varchar(18)', 'text', 'bytea', 'decimal(12, 2)', 'decimal(10, 0)', 'decimal(18, 0)', 'timestamp(6)'],
    'mysql|MySQL 8.x': ['CHAR(5)', 'CHAR(10)', 'CHAR(18)', 'VARCHAR(30)', 'VARCHAR(10)', 'VARCHAR(18)', 'TEXT', 'BLOB', 'DECIMAL(12, 2)', 'DECIMAL(10, 0)', 'DECIMAL(18, 0)', 'DATETIME(6)'],
    'sqlserver|Microsoft SQL Server 2022': ['char(5)', 'char(10)', 'char(18)', 'varchar(30)', 'varchar(10)', 'varchar(18)', 'text', 'image', 'decimal(12, 2)', 'decimal(10, 0)', 'decimal(18, 0)', 'timestamp'],
    'db2|IBM Db2 for LUW 11.x-12.x': ['CHAR(5)', 'CHAR(10)', 'CHAR(18)', 'VARCHAR(30)', 'VARCHAR(10)', 'VARCHAR(18)', 'CLOB(1M)', 'BLOB(1M)', 'DECIMAL(12, 2)', 'DECIMAL(10, 0)', 'DECIMAL(18, 0)', 'TIMESTAMP(6)'],
  };
  for (const [k, want] of Object.entries(WANT)) { const [fam, ver] = k.split('|'); T.forEach((t, i) => assert.strictEqual(col(fam, ver, t), want[i], `${ver}: ${t}`)); }
  assert.strictEqual(col('db2', 'IBM Db2 for LUW 11.x-12.x', 'DECIMAL(12,2)'), 'DECIMAL(12, 2)', 'Db2: the mapping default DECIMAL(8,2) does not replace a stored (12,2)');
  assert.strictEqual(col('postgres', 'PostgreSQL 13.x-16.x', 'DECIMAL(5,0)'), 'decimal(5, 0)', 'a scale of 0 is a real scale: only a width of 0 means 18');
  assert.strictEqual(col('greenplum', 'Greenplum 4.x', 'VARCHAR'), 'varchar(18)', 'an unsized type (a model with no stored length) still gets the grid default');
}

// ---- the compare and modify scripts read the same flags through the platform profile (pf)
{
  const col = (n, o) => ({ name: n, type: 'INTEGER', nullable: false, ...o });
  const tbl = { name: 'T', columns: [col('Id', { ai: true, seed: 1, inc: 1 }), col('Amt', { type: 'DECIMAL(12,2)', check: '@var > 0', ckName: 'ck' })], pk: ['Id'], pkName: 'PK1', fks: [], indexes: [], uniques: [], checks: [] };
  const script = (fam, ver) => CMP.modifyScript([{ ops: [{ phase: 40, op: 'createTable', table: tbl }, { phase: 50, op: 'addColumn', table: 'T', ftable: 'T', col: col('N2', { ai: true, seed: 1, inc: 1 }) }] }], PL.family(fam).dialect, { pf: PL.idOf(PL.family(fam), PL.version(fam, ver)) }).sql;
  assert.ok(/\)ENGINE=INNODB;/.test(script('mysql', 'MySQL 8.x')), 'modify script: the MySQL table suffix');
  assert.ok(/CONSTRAINT ck CHECK/.test(script('mysql', 'MySQL 8.x')), 'modify script: MySQL 8.x writes the check with its name (kept)');
  assert.ok(/ADD N2 INTEGER GENERATED ALWAYS AS IDENTITY/.test(script('oracle', 'Oracle 19c')), 'modify script: an identity column on Oracle 19c');
  assert.ok(/ADD COLUMN N2 INTEGER GENERATED ALWAYS AS IDENTITY \(START \nWITH 1, INCREMENT BY 1, NO CACHE, NO CYCLE\)/.test(script('db2', 'IBM Db2 for z/OS 13.x')), 'modify script: Db2 z/OS identity');
}
console.log('platform flags ok');
