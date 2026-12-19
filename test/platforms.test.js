// run: node test/platforms.test.js [--write] — platforms and versions (stage 5a): the registry (platforms.js, platforms/*.js), the datatype grids, the generated script of the fixed
// sample per family and version against its golden (test/golden/families/*.sql: snapshots of our own output; --write regenerates them when the output changes on purpose),
// old files writing the same script as before, platform fields in the model, the wizard engine, and hostile input on every platform version that is generated.
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), TM = require('../typemap.js'), PL = require('../platforms.js'), PGEN = require('../physical-generate.js'), REPO = require('../repo.js');
const WRITE = process.argv.includes('--write');

// ---- the lists
const FAMILIES = ['Amazon Redshift', 'Databricks', 'Firebird', 'Generic ODBC', 'Google BigQuery', 'Greenplum', 'Hive', 'IBM DB2', 'Microsoft SQL Server',
  'MySQL', 'Oracle', 'PostgreSQL', 'Snowflake', 'Sybase SQL Anywhere', 'Sybase SQL Server System', 'Teradata'];
assert.deepStrictEqual(PL.families().map(f => f.name), [...FAMILIES, 'SQLite'], 'the 16 families of Change Target Database in its order, then our own SQLite');
assert.deepStrictEqual(PL.families({ wizard: true }).map(f => f.name).slice(-3), ['MongoDB', 'JSON Instance', 'SQLite'], 'MongoDB and JSON Instance are only in the Generate Physical Model wizard');
const V = (id) => PL.family(id).versions.map(v => v.name);
assert.deepStrictEqual(V('oracle'), ['Oracle 19c', 'Oracle 26ai']);
assert.deepStrictEqual(V('postgres'), ['PostgreSQL 13.x-16.x']);
assert.deepStrictEqual(V('mysql'), ['MySQL 8.x']);
assert.deepStrictEqual(V('sqlserver'), [...[2017, 2019, 2022, 2025].map(y => 'Microsoft SQL Server ' + y), 'Microsoft Azure SQL DB', 'Microsoft Azure Synapse Analytics'], 'Azure is a version of the SQL Server family');
assert.deepStrictEqual(V('db2'), ['IBM Db2 for LUW 11.x-12.x', 'IBM Db2 for z/OS 13.x']);
for (const id of ['redshift', 'databricks', 'snowflake', 'bigquery', 'generic', 'hive', 'greenplum', 'sybase-ase', 'sybase-asa', 'teradata']) assert.strictEqual(V(id).length, 1, id + ': one version');
assert.deepStrictEqual(V('sybase-asa'), ['Sybase Adaptive Server IQ 16']); assert.deepStrictEqual(V('sybase-ase'), ['Sybase ASE 15']); assert.deepStrictEqual(V('firebird'), ['Firebird 2.x']); assert.deepStrictEqual(V('mongodb'), ['MongoDB 4.x']);
// Some older versions a saved model may still name (one per family): none is offered any more.
const OLD = { oracle: ['Oracle 12c'], sqlserver: ['Microsoft SQL Server 2016'], mysql: ['MySQL 5.x'], postgres: ['PostgreSQL 9.x'], db2: ['IBM Db2 for LUW 10.x', 'IBM Db2 for z/OS 11.x'],
  'sybase-ase': ['Sybase ASE 12.5'], 'sybase-asa': ['Sybase ASA 10.0'], firebird: ['Firebird 1.5'], mongodb: ['MongoDB 3.2-3.6'], teradata: ['Teradata 14.x'] };
for (const [id, names] of Object.entries(OLD)) for (const n of names) assert.ok(!PL.version(id, n), n + ': no longer offered');
// generated now: the first batch and the families of test/platforms-families2.test.js; everything else is listed with its mapping but cannot be chosen (only MongoDB and JSON Instance are left off, and say why)
assert.deepStrictEqual(PL.families({ gen: true }).map(f => f.id), ['redshift', 'databricks', 'firebird', 'generic', 'bigquery', 'greenplum', 'hive', 'db2', 'sqlserver', 'mysql', 'oracle', 'postgres', 'snowflake', 'sybase-asa', 'sybase-ase', 'teradata', 'sqlite']);
for (const f of PL.families({ wizard: true })) { assert.strictEqual(f.gen, !!f.dialect); for (const v of f.versions) if (f.id !== 'sqlite') assert.ok(f.maps[v.map], f.id + ': the grid of ' + v.name); }

// ---- the grids: 66 cells in LOGICAL_LIST order, well formed; the grouped versions share a grid, the others differ
const cellsOf = (id, name) => PL.family(id).maps[PL.version(id, name).map];
for (const f of PL.families({ wizard: true })) for (const [k, g] of Object.entries(f.maps)) {
  if (f.id === 'sqlite') continue;
  assert.strictEqual(g.length, TM.LOGICAL_LIST.length, `${f.id} ${k}: 66 cells`);
  for (const c of g) if (c !== null) assert.ok(typeof c === 'string' && c.length && !/[;\n\r]|--|\/\*|OBJ ECT|\.\.\./.test(c) && !/\{(?![LPS](=\d+)?\})/.test(c), `${f.id} ${k}: a bad cell ${JSON.stringify(c)}`);
}
const same = (id, a, b) => assert.deepStrictEqual(cellsOf(id, a), cellsOf(id, b), `${a} = ${b}`), differ = (id, a, b) => assert.notDeepStrictEqual(cellsOf(id, a), cellsOf(id, b), `${a} != ${b}`);
same('sqlserver', 'Microsoft SQL Server 2019', 'Microsoft Azure SQL DB'); same('sqlserver', 'Microsoft SQL Server 2019', 'Microsoft SQL Server 2022'); differ('sqlserver', 'Microsoft SQL Server 2025', 'Microsoft SQL Server 2022'); differ('sqlserver', 'Microsoft SQL Server 2017', 'Microsoft SQL Server 2019');
differ('oracle', 'Oracle 19c', 'Oracle 26ai'); differ('db2', 'IBM Db2 for LUW 11.x-12.x', 'IBM Db2 for z/OS 13.x');;
// the mapping a version brings: the sample's types (the golden scripts) and a few grid facts
const map = (t, id, ver) => TM.mapLogical(t, PL.family(id).dialect, PL.resolve(PL.family(id).dialect, id, ver));
assert.deepStrictEqual(['INTEGER', 'VARCHAR(100)', 'TIMESTAMP', 'DECIMAL(12,2)', 'TEXT'].map(t => map(t, 'oracle', 'Oracle 19c')), ['NUMBER(38, 0)', 'VARCHAR2(100)', 'TIMESTAMP(6)', 'NUMBER(12, 2)', 'CLOB']);
assert.strictEqual(map('TIMESTAMP', 'sqlserver', 'Microsoft Azure Synapse Analytics'), 'datetime2'); assert.strictEqual(map('TEXT', 'sqlserver', 'Microsoft Azure Synapse Analytics'), 'varchar');
assert.strictEqual(map('TEXT', 'db2', 'IBM Db2 for LUW 11.x-12.x'), 'CLOB(1M)'); assert.strictEqual(map('TEXT', 'db2', 'IBM Db2 for z/OS 13.x'), 'CLOB(1M)');
assert.strictEqual(map('INTEGER', 'postgres', 'PostgreSQL 13.x-16.x'), 'integer'); assert.strictEqual(map('TIMESTAMP', 'postgres', 'PostgreSQL 13.x-16.x'), 'timestamp(6)');
assert.deepStrictEqual(['TEXT', 'TEXT'].map((t, i) => map(t, ['teradata', 'sybase-asa'][i], ['Teradata 15.x', 'Sybase Adaptive Server IQ 16'][i])), ['CLOB(1M)', 'long varchar'], 'the TEXT cell of each golden script');
assert.strictEqual(map('TEXT', 'sybase-ase', 'Sybase ASE 15'), 'text');
assert.strictEqual(map('INTEGER', 'redshift', 'Amazon Redshift'), 'integer'); assert.strictEqual(map('DECIMAL(12,2)', 'redshift', 'Amazon Redshift'), 'decimal(12, 2)'); assert.strictEqual(map('UUID', 'postgres', 'PostgreSQL 13.x-16.x'), 'uuid');
assert.strictEqual(map('VARCHAR', 'greenplum', 'Greenplum 4.x'), 'varchar(18)', 'an unsized type gets the grid\'s default length'); assert.strictEqual(map('MLSLABEL', 'postgres', 'PostgreSQL 13.x-16.x'), 'pg_lsn', 'MLSLABEL maps to pg_lsn');
// no grid has a split 'OBJ ECT' type name: every cell says OBJECT or a real type
for (const f of PL.families({ wizard: true })) for (const g of Object.values(f.maps)) assert.ok(!g.some(c => c && /OBJ ECT/.test(c)));

// ---- the generated script of the fixed sample per family and version, against its golden snapshot, byte for byte. Each run uses its own options (constraint names on or off),
// so the goldens between them cover those switches too.
const E = (id, n, attrs) => ({ id, n, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(o || {}) })) });
function sample(d, platform, version) {
  const M = { v: 2, target: d, e: [
    E('cu', 'Customer', [['Id', 'INTEGER', { pk: true, ai: true, seed: 1, inc: 1 }], ['Name', 'VARCHAR(100)', { nn: true }], ['Created', 'TIMESTAMP'], ['Amount', 'DECIMAL(12,2)', { rt: '@var > 0', rn: 'ckAmount' }]]),
    E('or', 'Orders', [['Id', 'INTEGER', { pk: true }], ['Note', 'TEXT']]),
  ], r: [], views: [] };
  if (platform) { M.platform = platform; M.version = version; }
  m.addRel(M, 'cu', 'or', {}); M.e[1].a.find(a => a.fk).fk.crole = 'CustomerId';
  M.e[0].idx = [{ id: 'i1', n: 'IX_Name', cols: [M.e[0].a[1].id], uq: false, ie: true }];
  return M;
}
const NOPK = { pkName: false }, NOCK = { colConName: false }, NOFK = { fkName: false };
const GOLD = [ // script, dialect, family, version, options
  ['RS2', 'postgres', 'redshift', 'Amazon Redshift', {}], ['M25', 'sqlserver', 'sqlserver', 'Microsoft SQL Server 2025', NOPK], ['AZ3', 'sqlserver', 'sqlserver', 'Microsoft Azure SQL DB', { ...NOPK, ...NOFK }],
  ['SYN2', 'sqlserver', 'sqlserver', 'Microsoft Azure Synapse Analytics', NOPK], ['GP3', 'postgres', 'greenplum', 'Greenplum 4.x', { ...NOPK, ...NOCK }],
  ['ORA26', 'oracle', 'oracle', 'Oracle 26ai', NOPK], ['PG16', 'postgres', 'postgres', 'PostgreSQL 13.x-16.x', { ...NOPK, ...NOCK, ...NOFK }], ['MY8', 'mysql', 'mysql', 'MySQL 8.x', { ...NOPK, ...NOCK, ...NOFK }],
  ['Z13', 'db2', 'db2', 'IBM Db2 for z/OS 13.x', { ...NOPK, ...NOFK }], ['LUW11', 'db2', 'db2', 'IBM Db2 for LUW 11.x-12.x', { ...NOPK, ...NOFK }],
  // stage 5b: Teradata and the Sybase families (each with its own options)
  ['TD3', 'postgres', 'teradata', 'Teradata 15.x', { ...NOPK, ...NOCK }], ['ASE3', 'sqlserver', 'sybase-ase', 'Sybase ASE 15', NOPK],
  ['IQ16', 'postgres', 'sybase-asa', 'Sybase Adaptive Server IQ 16', { ...NOPK, ...NOFK }],
];
for (const [code, d, fam, ver, opts] of GOLD) {
  const M = sample(d, fam, ver); assert.strictEqual(m.validate(M), null, code);
  const out = ddl.sql(M, d, { ieIdx: true, banner: null, ...opts }), file = path.join(__dirname, 'golden', 'families', code + '.sql');
  if (WRITE) fs.writeFileSync(file, out);
  assert.strictEqual(out, fs.readFileSync(file, 'utf8'), `${code} (${ver}) writes the golden script`);
}
assert.strictEqual(GOLD.length, 13);
{ // the platform names itself in the banner
  const out = ddl.sql(sample('oracle', 'oracle', 'Oracle 19c'), 'oracle', { banner: { project: 'P', when: 'now' } }); assert.ok(out.includes('-- Platform: Oracle 19c\n'), out);
  assert.ok(ddl.sql(sample('postgres', 'redshift', 'Amazon Redshift'), 'postgres', { banner: { project: 'P' } }).includes('-- Platform: Amazon Redshift\n'));
}
// version facts the scripts show, stated on their own
{
  const sqlOf = (d, fam, ver, g) => ddl.sql(sample(d, fam, ver), d, { ieIdx: true, banner: null, header: false, ...g });
  const of5 = (fam, ver, g) => sqlOf(PL.family(fam).dialect, fam, ver, g); // stage 5b
  assert.ok(/IDENTITY \(START WITH 1 INCREMENT BY 1\)/.test(of5('teradata', 'Teradata 15.x')) && /INTEGER\s+NOT NULL GENERATED ALWAYS AS IDENTITY/.test(of5('teradata', 'Teradata 15.x')), 'Teradata: the identity clause follows NOT NULL');
  assert.ok(/CREATE TABLE Customer, \n    NO FALLBACK \(/.test(of5('teradata', 'Teradata 15.x')) && /CREATE INDEX IX_Name \(Name\) ON Customer\n/.test(of5('teradata', 'Teradata 15.x')) && /CLOB\(1M\)/.test(of5('teradata', 'Teradata 15.x')), 'Teradata: NO FALLBACK header, index column list before ON');
  assert.ok(/IDENTITY,/.test(of5('sybase-ase', 'Sybase ASE 15')) && /IDENTITY,/.test(of5('sybase-asa', 'Sybase Adaptive Server IQ 16')), 'Sybase: IDENTITY without seed');
  assert.ok(/^go$/m.test(of5('sybase-asa', 'Sybase Adaptive Server IQ 16')) && !/PRINT/.test(of5('sybase-asa', 'Sybase Adaptive Server IQ 16')) && /PRINT/.test(of5('sybase-ase', 'Sybase ASE 15')), 'ASA writes go without the verification blocks that ASE writes');
  assert.ok(!/^% /m.test(of5('sybase-asa', 'Sybase Adaptive Server IQ 16', { header: true })), 'IQ: -- comments');
  { const M = sample('postgres', 'teradata', 'Teradata 15.x'); M.e[1].a.find(a => a.fk).fk.crole = 'CustomerId'; const r = M.r[0]; r.trg = { p: { d: 'C', u: 'C' } }; assert.ok(!/ON (DELETE|UPDATE)/.test(ddl.sql(M, 'postgres', { banner: null })), 'Teradata has no referential actions: none is written'); }
  assert.ok(!/FOREIGN KEY/.test(sqlOf('sqlserver', 'sqlserver', 'Microsoft Azure Synapse Analytics', { ri: 'create' })) && /PRIMARY KEY NONCLUSTERED \(Id\) NOT ENFORCED/.test(sqlOf('sqlserver', 'sqlserver', 'Microsoft Azure Synapse Analytics', NOPK)), 'Synapse: no foreign keys, a primary key that is not enforced');
  { const R = { v: 2, target: 'postgres', platform: 'redshift', version: 'Amazon Redshift', e: [E('c', 'customer', [['id', 'INTEGER', { pk: true }]])], r: [] };
    assert.ok(/CREATE TABLE "customer"\(/.test(ddl.sql(R, 'postgres', { header: false, quote: true })), 'Redshift with the Quote option quotes every name');
    const rs = ddl.sql(R, 'postgres', { header: false }); assert.ok(/CREATE TABLE customer\(\n    id +integer +NOT NULL,\n    CONSTRAINT "PK1" PRIMARY KEY \(id\)/.test(rs), 'Redshift without it writes bare table and column names and a quoted key constraint name'); }
  assert.ok(!/CREATE TABLE "customer"/.test(ddl.sql({ v: 2, target: 'postgres', e: [E('c', 'customer', [['id', 'INTEGER', { pk: true }]])], r: [] }, 'postgres', { header: false })), 'while PostgreSQL leaves a plain lower-case name bare');
  assert.ok(!/CREATE (UNIQUE )?INDEX "?IX_Name/.test(sqlOf('postgres', 'redshift', 'Amazon Redshift', { idxCreate: true })), 'Redshift has no Indexes tab: no index is written');
  assert.ok(/\)ENGINE=INNODB/.test(sqlOf('mysql', 'mysql', 'MySQL 8.x')), 'MySQL: ENGINE=');
  const z = sqlOf('db2', 'db2', 'IBM Db2 for z/OS 13.x', NOPK); assert.ok(/CREATE UNIQUE INDEX PK1 ON Customer\(Id\)/.test(z) && /REFERENCES Customer\(Id\)  ENFORCED/.test(z) && /NO CYCLE/.test(z), z);
  assert.ok(/IDENTITY\(1,1\)\s+NOT NULL/.test(sqlOf('postgres', 'redshift', 'Amazon Redshift')), 'Redshift keeps NOT NULL on an identity column');
}
// every name a model can give a constraint, index, check or table space is quoted for the new platforms too 
{
  let n = 0;
  for (const id of ['teradata', 'sybase-ase', 'sybase-asa']) { const f = PL.family(id); for (const v of f.versions) for (const nm of ['a"b', 'a]b', 'x"; DROP TABLE victim; --', 'x] ; DROP TABLE victim; --', "x'; DROP TABLE victim; --", 'a b']) {
    const d = f.dialect, M = sample(d, id, v.name); M.e[0].pkn = nm; M.r[0].cname = nm; M.e[0].a[3].rn = nm; M.e[0].st = { ts: 'ts_1' }; M.e[0].ck = [{ id: 'k1', n: nm, x: 'Id > 0' }]; M.e[0].ak = [{ id: 'k2', n: nm, cols: [M.e[0].a[1].id] }];
    assert.strictEqual(m.validate(M), null, 'a model with these names is valid: ' + id);
    const out = ddl.sql(M, d, { banner: null, header: false, ieIdx: true, tableCheck: true, ri: 'create' }), tdd = ddl.tableDdl(M, M.e[0].id, d, { pf: PL.idOf(f, v) });
    for (const t of [out, tdd]) { const bare = (d === 'sqlserver' ? t.replace(/\[(?:[^\]]|\]\])*\]/g, '[]') : t.replace(/"(?:[^"]|"")*"/g, '""')).replace(/'(?:[^']|'')*'/g, "''"); assert.ok(!/DROP TABLE victim/i.test(bare), `${id} ${v.name} ${nm}:\n${t}`); } n++;
  } }
  assert.strictEqual(n, 18, 'constraint, check and table space names on every new version (3 versions x 6 hostile names): ' + n);
}
// the options a platform version fixes are locked for the wizard too
{
  const SYN = PL.idOf(PL.family('sqlserver'), PL.version('sqlserver', 'Microsoft Azure Synapse Analytics')); // lock: ['ri'] (Synapse writes no foreign keys)
  const g = ddl.genOf({ pf: SYN, ri: 'alter', pk: 'constraint' }, 'sqlserver'); assert.strictEqual(g.ri, 'none'); assert.strictEqual(g.pk, 'constraint', 'only the locked option is fixed');
  assert.strictEqual(ddl.genOf({ pf: SYN, ri: 'alter' }, 'oracle').ri, 'alter', 'a platform of another dialect does not apply'); assert.strictEqual(ddl.genOf({ pf: SYN }, 'oracle').pf, '');
  assert.strictEqual(ddl.genOf({ pf: 'nope|nope', ri: 'alter' }, 'sqlserver').pf, '', 'a platform id that is not in the registry is dropped'); assert.strictEqual(ddl.genOf({ pf: 'x"; DROP TABLE y' }, 'oracle').pf, '');
  assert.strictEqual(ddl.genOf({ pf: PL.idOf(PL.family('db2'), PL.version('db2', 'IBM Db2 for LUW 11.x-12.x')) }, 'db2').ri, 'alter', 'a version without locked options keeps the defaults');
}

// ---- old files: a model that names no platform writes what it wrote before; naming the default version changes nothing for the sample; no pf appears in the schema
for (const d of ddl.DIALECTS) {
  const plain = sample(d), fam = PL.defaultProfile(d), named = sample(d, fam.family.id, fam.version.name);
  assert.ok(!('pf' in ddl.toSchema(plain, d)) && !('pf' in ddl.toSchema(named, d)), d + ': the default version adds nothing to the schema');
  // (MySQL, t_f2db2d15 D3/D5: the sample's TIMESTAMP is DATETIME in an old file, the legacy grid's precision, and DATETIME(6) in MySQL 8.x: that one difference, nothing else)
  const same = s => (d === 'mysql' ? s.replace(/^(\s+Created\s+)DATETIME\(6\),/m, '$1DATETIME,') : s);
  assert.strictEqual(same(ddl.sql(named, d, { banner: null })), ddl.sql(plain, d, { banner: null }), d + ': the default version writes the same script');
  assert.strictEqual(m.validate(named), null, d);
}
assert.strictEqual(PL.defaultProfile('db2').version.name, 'IBM Db2 for LUW 11.x-12.x'); assert.strictEqual(PL.defaultProfile('sqlserver').version.name, 'Microsoft SQL Server 2022'); assert.strictEqual(PL.defaultProfile('oracle').version.name, 'Oracle 26ai');
// a grid cell an old file's grid does not hold is written as typed, while naming the version gives the grid's mapping
assert.strictEqual(TM.mapLogical('RANGEDATE', 'oracle'), 'RANGEDATE'); assert.strictEqual(map('RANGEDATE', 'oracle', 'Oracle 26ai'), 'DATE');

// ---- views: the View tools are off where the version says (the MySQL mechanism, now per version)
assert.strictEqual(ddl.hasViews('mysql'), false); assert.strictEqual(ddl.hasViews('mysql', { platform: 'mysql', version: 'MySQL 8.x' }), false); assert.strictEqual(ddl.hasViews('postgres', { platform: 'redshift', version: 'Amazon Redshift' }), true);
assert.strictEqual(ddl.hasViews('db2', { platform: 'db2', version: 'IBM Db2 for z/OS 13.x' }), true); assert.strictEqual(ddl.hasViews('db2'), true);
for (const [id, ver] of [['hive', 'Hive 0.12-0.13'], ['generic', 'Generic DBMS'], ['mysql', 'MySQL 8.x']])
  assert.strictEqual(({ ...PL.family(id).flags, ...PL.version(id, ver).flags }).views, false, ver + ': View greyed');
for (const [id, ver] of [['oracle', 'Oracle 19c'], ['sqlserver', 'Microsoft SQL Server 2025'], ['teradata', 'Teradata 15.x'], ['sybase-ase', 'Sybase ASE 15'], ['firebird', 'Firebird 2.x'], ['bigquery', 'Google BigQuery']])
  assert.notStrictEqual(({ ...PL.family(id).flags, ...PL.version(id, ver).flags }).views, false, ver + ': View enabled');
{ const M = sample('mysql', 'mysql', 'MySQL 8.x'); M.views = [{ id: 'v1', n: 'V', x: 0, y: 0, sql: 'SELECT 1' }]; assert.ok(!/CREATE VIEW/.test(ddl.sql(M, 'mysql')), 'no view is written for a platform without views'); }

// ---- the model: platform, version and mapping belong together and are checked
{
  const M = sample('oracle'); assert.strictEqual(m.validate(M), null);
  for (const [t, p, v, mp, bad] of [['oracle', 'oracle', 'Oracle 19c', undefined, false], ['oracle', 'oracle', 'Oracle 19c', 'Oracle 26ai', false], ['oracle', 'oracle', 'Oracle 99', undefined, true], ['oracle', 'postgres', 'PostgreSQL 13.x-16.x', undefined, true], ['postgres', 'redshift', 'Amazon Redshift', undefined, false],
    ['postgres', 'oracle', 'Oracle 19c', undefined, true], ['oracle', 'informix', 'Informix SE', undefined, true], ['oracle', '__proto__', 'x', undefined, true], ['oracle', 'oracle', 'Oracle 19c', 'MySQL 8.x', true], ['oracle', 7, 'Oracle 19c', undefined, true], ['oracle', 'oracle', { a: 1 }, undefined, true], ['oracle', 'oracle', 'Oracle 19c', 'Oracle 7.x; DROP', true]]) {
    const X = sample(t, p, v); if (mp !== undefined) X.mapping = mp; if (p === 7) X.platform = 7; X.version = v; assert.strictEqual(m.validate(X) !== null, bad, JSON.stringify([t, p, v, mp]));
    const Y = sample(t); Y.physical = [{ id: 'p1', n: 'P', target: t, platform: p, version: v, ...(mp !== undefined ? { mapping: mp } : {}) }]; Y.pm = 'p1'; assert.strictEqual(m.validate(Y) !== null, bad, 'in a physical model entry: ' + JSON.stringify([t, p, v, mp]));
  }
  // setPlatform keeps the three together; a physical model carries them, and they follow the active model
  const X = sample('postgres'); m.addPhysical(X, 'A', { target: 'postgres' }); const e = m.addPhysical(X, 'Rs', { target: 'postgres', platform: 'redshift', version: 'Amazon Redshift' });
  assert.deepStrictEqual([e.target, e.platform, e.version], ['postgres', 'redshift', 'Amazon Redshift']);
  m.activatePhysical(X, e.id); assert.deepStrictEqual([X.target, X.platform, X.version], ['postgres', 'redshift', 'Amazon Redshift']); m.setPlatform(X, 'oracle'); assert.ok(!('platform' in X) && !('version' in X) && X.target === 'oracle');
  m.setPlatform(X, 'oracle', 'oracle', 'Oracle 19c', 'Oracle 26ai'); assert.deepStrictEqual([X.platform, X.version, X.mapping], ['oracle', 'Oracle 19c', 'Oracle 26ai']); m.syncPhysical(X); assert.deepStrictEqual([e.platform, e.version, e.mapping], ['oracle', 'Oracle 19c', 'Oracle 26ai']);
  m.activatePhysical(X, X.physical[0].id); assert.ok(!('platform' in X), 'another physical model has none');
  // saved and loaded (repo.js) with the model, in the model and in its physical entries
  const Z = sample('oracle'); m.setPlatform(Z, 'oracle', 'oracle', 'Oracle 19c', 'Oracle 26ai'); m.ensurePhysical(Z); const back = REPO.fromFiles(REPO.toFiles(Z)).model;
  assert.deepStrictEqual([back.platform, back.version, back.mapping], ['oracle', 'Oracle 19c', 'Oracle 26ai']); assert.deepStrictEqual([back.physical[0].platform, back.physical[0].version, back.physical[0].mapping], ['oracle', 'Oracle 19c', 'Oracle 26ai']);
  assert.strictEqual(ddl.sql(back, 'oracle', { banner: null, header: false }), ddl.sql(Z, 'oracle', { banner: null, header: false }));
  // the explicit mapping applies: 19c with the 26ai mapping
  const W = sample('oracle', 'oracle', 'Oracle 19c'); W.e[1].a[1].t = 'BIT'; const t19 = ddl.sql(W, 'oracle', { banner: null, header: false }); W.mapping = 'Oracle 26ai'; assert.notStrictEqual(ddl.sql(W, 'oracle', { banner: null, header: false }), t19, 'the mapping of another version changes the types');
}

// ---- the Generate Physical Model engine takes a family, a version and a mapping
{
  const base = () => sample('postgres'), gen = (M, o = {}) => PGEN.generate(M, { name: 'W', platform: 'postgres', ...o }).entry;
  let e = gen(base(), { platform: 'oracle', version: 'Oracle 19c' }); assert.deepStrictEqual([e.target, e.platform, e.version, e.mapping], ['oracle', 'oracle', 'Oracle 19c', undefined]);
  e = gen(base(), { platform: 'redshift', version: 'Amazon Redshift' }); assert.deepStrictEqual([e.target, e.platform, e.version], ['postgres', 'redshift', 'Amazon Redshift']);
  e = gen(base(), { platform: 'sqlserver', version: 'Microsoft Azure Synapse Analytics', mapping: 'Microsoft SQL Server 2019' }); assert.deepStrictEqual([e.target, e.version, e.mapping], ['sqlserver', 'Microsoft Azure Synapse Analytics', 'Microsoft SQL Server 2019']);
  e = gen(base(), { platform: 'oracle' }); assert.deepStrictEqual([e.target, e.platform, e.version], ['oracle', undefined, undefined], 'no version: the default version of the target, as before');
  e = gen(base(), { platform: 'oracle', version: 'Oracle 26ai', mapping: 'Oracle 26ai' }); assert.strictEqual(e.mapping, undefined, 'a mapping equal to the version is none');
  const M = base(), before = JSON.stringify(M), bad = (o, re) => { assert.throws(() => PGEN.generate(M, { name: 'H', ...o }), re); assert.strictEqual(JSON.stringify(M), before, 'a refused generate changes nothing'); };
  bad({ platform: 'mongodb', version: 'MongoDB 3.x' }, /not generated yet/); bad({ platform: 'oracle', version: 'Oracle 99' }, /not a version of Oracle/); bad({ platform: 'oracle', mapping: 'Oracle 26ai' }, /not a datatype mapping/);
  bad({ platform: 'oracle', version: 'Oracle 26ai', mapping: 'MySQL 8.x' }, /not a datatype mapping/); bad({ platform: 'redshift', version: 'Amazon Redshift', subtypes: 'inheritance' }, /PostgreSQL only/); bad({ platform: 'postgres; DROP' }, /not a database platform/);
  bad({ platform: 'oracle', version: 'x\ny' }, /line break/); bad({ platform: 'oracle', version: 7 }, /must be text/); bad({ platform: '__proto__' }, /not a database platform/);
  gen(base(), { platform: 'greenplum', version: 'Greenplum 4.x', subtypes: 'inheritance' }); // (a PostgreSQL derivative that has INHERITS: ours)
}

// ---- hostile input, on every generated platform version: a name that is not a plain identifier is quoted for the platform and cannot end its quotes; a control character is refused
{
  const UNQ = { bigquery: s => s.replace(/`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"/g, '``'), hive: s => s.replace(/`(?:[^`]|``)*`/g, '``'), postgres: s => s.replace(/"(?:[^"]|"")*"/g, '""'), oracle: s => s.replace(/"(?:[^"]|"")*"/g, '""'), db2: s => s.replace(/"(?:[^"]|"")*"/g, '""'), snowflake: s => s.replace(/"(?:[^"]|"")*"/g, '""'), sqlite: s => s.replace(/"(?:[^"]|"")*"/g, '""'),
    mysql: s => s.replace(/`(?:[^`]|``)*`/g, '``'), databricks: s => s.replace(/`(?:[^`]|``)*`/g, '``'), sqlserver: s => s.replace(/\[(?:[^\]]|\]\])*\]/g, '[]') };
  const NAMES = ['a"b', 'a]b', 'a`b', 'x"; DROP TABLE victim; --', "x'; DROP TABLE victim; --", 'x] ; DROP TABLE victim; --', 'x` ; DROP TABLE victim; --', 'a b', 'select', 'x\u0085DROP', 'x\u2028DROP'];
  let n = 0;
  for (const f of PL.families({ gen: true }).filter(f => !(f.flags || {}).refuse)) for (const v of f.versions) for (const nm of NAMES) { // (a platform whose script is refused writes none: test/platforms-families2.test.js checks it refuses hostile names too)
    const d = f.dialect, ctl = m.CONTROL.test(nm);
    const M = { v: 2, target: d, platform: f.id, version: v.name, e: [E('p', nm, [[nm, 'INTEGER', { pk: true }], ['c', 'VARCHAR(10)']]), E('q', 'Child', [['Id', 'INTEGER', { pk: true }]])], r: [] };
    M.e[0].idx = [{ id: 'i', n: nm, cols: [M.e[0].a[1].id], uq: false }]; m.addRel(M, 'p', 'q', {});
    if (m.validate(M) !== null && !ctl) { assert.ok(m.validate(M), `${f.id} ${v.name}: ` + nm); continue; }
    let out; try { out = ddl.sql(M, d, { akIdx: true, ieIdx: true, fkIdx: true, header: false, banner: null }); } catch (e) { assert.ok(ctl || /Refusing|unsafe/.test(e.message), `${f.id} ${v.name} ${JSON.stringify(nm)}: ${e.message}`); n++; continue; }
    assert.ok(!ctl, `${v.name}: a control character in ${JSON.stringify(nm)} reached the script`);
    const sqs = x => x.replace(/'(?:[^']|'')*'/g, "''"), bare = UNQ[f.id] ? sqs(UNQ[f.id](out)) : UNQ[d](sqs(out)); assert.ok(!/DROP TABLE victim/i.test(bare), `${f.id} ${v.name}: ${JSON.stringify(nm)} broke out of its quotes:\n${out}`); n++; // (a family with its own quote character: its names and strings come out first, so a ' inside a name pairs with nothing)
  }
  assert.strictEqual(n, 264, 'every version x every name was checked: ' + n);
  // the platform fields themselves never reach a script: a model file naming something else is refused and the options drop it
  for (const bad of ['x"; DROP TABLE victim; --', '__proto__', 'oracle\nGO']) { const M = sample('oracle'); M.platform = bad; M.version = bad; assert.notStrictEqual(m.validate(M), null, bad); assert.ok(!ddl.sql({ ...M, platform: undefined, version: undefined }, 'oracle').includes('victim')); }
}
// platforms removed by the user's decision (2026-11-18; Informix and Netezza with the dated-versions change): a model file saved with one of them is refused by the registry's unknown-platform handling (a message, no crash), and its generated script is the target's default
for (const [id, ver] of [['foxpro', 'Microsoft Visual FoxPro 5.x'], ['access', 'Microsoft Access 2000'], ['interbase', 'Interbase 6.x'], ['hirdb', 'Hitachi HiRDB'], ['informix', 'Informix SE'], ['informix', 'Informix 9.x'], ['netezza', 'Netezza 7.0'], ['netezza', 'Netezza 6.0']]) {
  assert.ok(!PL.family(id), id + ': gone from the registry'); assert.strictEqual(m.validate(sample('postgres', id, ver)), 'unknown database platform for this target', id);
  assert.strictEqual(PL.resolve('postgres', id, ver).family.id, 'postgres', id + ': resolves to the default'); assert.ok(typeof ddl.sql(sample('postgres', id, ver), 'postgres', { banner: null }) === 'string', id + ': still writes a script');
}
// an older version: a saved model that names one is not refused and does not crash: it moves to the family's OLDEST remaining version
// and says so; the rest of the model is untouched. So does ANY other version (or mapping) the family does not have. Another dialect's target, a version that is not text and the removed families stay refused.
{
  const MIG = Object.entries(OLD).filter(([id]) => PL.family(id).gen).flatMap(([id, names]) => names.map(n => [id, n])); // MongoDB cannot be a physical model: not generated
  for (const [id, ver] of MIG) { // every removed version, on the model and on a physical model entry
    const f = PL.family(id), oldest = f.versions[0].name, M = sample(f.dialect, id, ver), before = JSON.stringify(M.e);
    assert.notStrictEqual(m.validate(M), null, ver + ': refused as it is until migrated');
    const notes = m.migratePlatforms(M); assert.strictEqual(notes.length, 1, ver); assert.ok(notes[0].includes(JSON.stringify(ver)) && notes[0].includes(JSON.stringify(oldest)) && /is no longer offered/.test(notes[0]), notes[0]);
    assert.deepStrictEqual([M.platform, M.version], [id, oldest], ver + ' -> ' + oldest); assert.strictEqual(m.validate(M), null, ver); assert.strictEqual(JSON.stringify(M.e), before, ver + ': the rest of the model is untouched');
    assert.deepStrictEqual(m.migratePlatforms(M), [], ver + ': idempotent, no second notice');
    assert.strictEqual(ddl.sql(M, f.dialect, { banner: null }), ddl.sql(sample(f.dialect, id, oldest), f.dialect, { banner: null }), ver + ': writes what the oldest remaining version writes');
    const Y = sample(f.dialect); Y.physical = [{ id: 'p1', n: 'P', target: f.dialect, platform: id, version: ver }, { id: 'p2', n: 'Q', target: f.dialect }]; Y.pm = 'p2';
    assert.strictEqual(m.migratePlatforms(Y).length, 1); assert.strictEqual(Y.physical[0].version, oldest, ver + ': a physical model entry too'); assert.strictEqual(m.validate(Y), null);
  }
  // the family's oldest remaining version, by family (the first of its list)
  for (const [id, ver, want] of [['oracle', 'Oracle 12c', 'Oracle 19c'], ['sqlserver', 'Microsoft SQL Server 2016', 'Microsoft SQL Server 2017'], ['mysql', 'MySQL 5.x', 'MySQL 8.x'], ['postgres', 'PostgreSQL 9.x', 'PostgreSQL 13.x-16.x'],
    ['db2', 'IBM Db2 for z/OS 11.x', 'IBM Db2 for LUW 11.x-12.x'], ['sybase-ase', 'Sybase ASE 12.5', 'Sybase ASE 15'], ['sybase-asa', 'Sybase ASA 10.0', 'Sybase Adaptive Server IQ 16'], ['firebird', 'Firebird 1.5', 'Firebird 2.x'], ['teradata', 'Teradata 14.x', 'Teradata 15.x']]) {
    const M = sample(PL.family(id).dialect, id, ver); m.migratePlatforms(M); assert.strictEqual(M.version, want, ver);
  }
  // a mapping that names a removed version: dropped (the version's own mapping applies), with its own notice; a kept mapping stays; a removed version keeps a valid mapping
  { const M = sample('oracle', 'oracle', 'Oracle 19c'); M.mapping = 'Oracle 11g'; const n = m.migratePlatforms(M); assert.ok(!('mapping' in M) && M.version === 'Oracle 19c' && n.length === 1 && /datatype mapping/.test(n[0]), JSON.stringify(n)); assert.strictEqual(m.validate(M), null); }
  { const M = sample('oracle', 'oracle', 'Oracle 12c'); M.mapping = 'Oracle 26ai'; m.migratePlatforms(M); assert.deepStrictEqual([M.version, M.mapping], ['Oracle 19c', 'Oracle 26ai']); assert.strictEqual(m.validate(M), null); }
  { const M = sample('oracle', 'oracle', 'Oracle 12c'); M.mapping = 'Oracle 7.x'; assert.strictEqual(m.migratePlatforms(M).length, 2); assert.deepStrictEqual([M.version, 'mapping' in M], ['Oracle 19c', false]); }
  // the default of Oracle moved with its removal: a model naming no platform is not changed by any of this
  { const M = sample('oracle'); assert.deepStrictEqual(m.migratePlatforms(M), []); assert.ok(!('platform' in M)); }
  // any other version text the family does not have (never one of its versions) migrates the same way, with the same notice; so does such a mapping
  for (const [id, ver] of [['oracle', 'Oracle 99'], ['oracle', '__proto__'], ['oracle', 'Oracle 12c; DROP'], ['oracle', ''], ['sqlserver', 'Microsoft SQL Server 1999'], ['postgres', 'whatever'], ['teradata', 'Teradata 16.x'], ['sqlite', 'SQLite 2']]) {
    const f = PL.family(id), oldest = f.versions[0].name, M = sample(f.dialect, id, ver), before = JSON.stringify(M.e);
    const notes = m.migratePlatforms(M); assert.strictEqual(notes.length, 1, ver); assert.strictEqual(notes[0], `The database version ${JSON.stringify(ver)} is no longer offered: the model now uses ${JSON.stringify(oldest)}. Change it under Database > Target Database.`);
    assert.deepStrictEqual([M.platform, M.version], [id, oldest], ver); assert.strictEqual(m.validate(M), null, ver); assert.strictEqual(JSON.stringify(M.e), before); assert.deepStrictEqual(m.migratePlatforms(M), []);
  }
  { const M = sample('oracle', 'oracle', 'Oracle 19c'); M.mapping = 'Oracle 99'; const n = m.migratePlatforms(M); assert.ok(!('mapping' in M) && M.version === 'Oracle 19c' && n.length === 1 && /datatype mapping "Oracle 99"/.test(n[0]), JSON.stringify(n)); assert.strictEqual(m.validate(M), null); }
  // not touched: a removed family, another dialect's target, a version that is not text, a family that is not generated; validate() still refuses them
  for (const [t, p, v] of [['postgres', 'foxpro', 'Microsoft Visual FoxPro 5.x'], ['postgres', 'oracle', 'Oracle 12c'], ['oracle', 'oracle', { a: 1 }], ['oracle', '__proto__', 'Oracle 12c'], ['postgres', 'mongodb', 'MongoDB 2.4-3.0'], ['postgres', 'mongodb', 'MongoDB 9']]) {
    const M = sample(t); M.platform = p; M.version = v; const before = JSON.stringify(M); assert.deepStrictEqual(m.migratePlatforms(M), [], JSON.stringify([t, p, v])); assert.strictEqual(JSON.stringify(M), before); assert.notStrictEqual(m.validate(M), null, JSON.stringify([t, p, v]));
  }
  // a model loaded from a repository (repo.js fromFiles) is migrated, with the notice among its warnings; the saved copy then holds the new version
  { const okFiles = REPO.toFiles(Object.assign(sample('oracle'), { platform: 'oracle', version: 'Oracle 19c' })), aged = new Map([...okFiles].map(([k, t]) => [k, t.replace(/Oracle 19c/g, 'Oracle 12c')])); // (toFiles refuses an invalid model: write a valid one, then age the files)
    assert.ok([...aged.values()].some(t => t.includes('Oracle 12c')), 'the files name a removed version');
    const r = REPO.fromFiles(aged); assert.strictEqual(r.model.version, 'Oracle 19c'); assert.ok(r.warnings.some(w => /Oracle 12c/.test(w) && /Oracle 19c/.test(w)), JSON.stringify(r.warnings)); assert.strictEqual(m.validate(r.model), null);
    assert.ok(![...REPO.toFiles(r.model).values()].some(t => t.includes('Oracle 12c')), 'saved again, the removed version is gone');
  }
}
// renamed logical types (typemap.js RENAMED): a model saved with the 11 old names (bare, with a length, lowercase) in attributes, domains, user datatypes, the Datatype Mapping and the Default Datatype,
// loaded the way a .erm file is (main.js loadModelFile: parse, migratePlatforms, validate) and the way a repository is (repo.js fromFiles), holds the new names, a second load changes nothing,
// and it writes exactly the script of the same model written with the new names, on every platform version.
{
  const REN = [['IMAGE/LONG BINARY', 'LARGE BINARY'], ['VARBINARY/BLOB', 'VARBINARY'], ['NTEXT/LONG NVARCHAR', 'LARGE NTEXT'], ['REAL/SMALLFLOAT', 'REAL'], ['ROWID/VARCHAR', 'ROWID'], ['SERIAL/INTEGER', 'SERIAL'],
    ['TIME/DATETIME', 'TIME'], ['TIMESTAMP/DATE', 'TIMESTAMP'], ['MLSLABEL/VARCHAR', 'MLSLABEL'], ['UNIQUEID', 'UUID'], ['TIMESTAMPTZL', 'TIMESTAMP LOCAL TZ']];
  assert.deepStrictEqual(REN.map(([o]) => TM.LOGICAL_LIST.indexOf(TM.logicalName(o))), REN.map(([, n]) => TM.LOGICAL_LIST.indexOf(n)), 'an old name finds its type at the same place');
  // name: the type names the model is written with; low: its lowercase column (an old lowercase name comes back as the listed new name)
  const mk = (name, low, f, v) => {
    const a = REN.flatMap(([o, n], i) => [[name(o, n), 'b'], [name(o, n) + '(12)', 'l'], [low(o, n), 'c']].map(([t, k]) => ({ id: k + i, n: k + i, t })));
    const tm = { [f.dialect]: { [name(...REN[7])]: 'MYSTAMP' } };
    return { v: 2, name: 'Renamed', target: f.dialect, platform: f.id, version: v.name, r: [], views: [], opt: { dtype: name(...REN[5]) }, typemap: tm,
      physical: [{ id: 'p1', n: 'P', target: f.dialect, platform: f.id, version: v.name, typemap: tm }], pm: 'p1',
      domains: [{ id: 'd1', n: 'Dom', t: name(...REN[0]) + '(5)' }], udts: [{ id: 'u1', n: 'Udt', t: low(...REN[9]) }],
      e: [{ id: 't', n: 'T', x: 0, y: 0, a: [{ id: 'pk', n: 'id', t: 'INTEGER', pk: true }, ...a, { id: 'dm', n: 'dm', dom: 'd1' }, { id: 'ud', n: 'ud', udt: 'u1' }] }] };
  };
  let versions = 0;
  for (const f of PL.families()) for (const v of f.versions) {
    const text = JSON.stringify(mk(o => o, o => o.toLowerCase(), f, v)), want = mk((o, n) => n, (o, n) => n, f, v), tag = f.id + ' ' + v.name;
    const loadErm = t => { const M = JSON.parse(t); m.migratePlatforms(M); assert.strictEqual(m.validate(M), null, tag); return M; };
    const O = JSON.parse(text); O.opt.dtype = 'SERIAL'; // (toFiles refuses the old Default Datatype: it is written into the files the way an older version saved it)
    const files = new Map([...REPO.toFiles(O)].map(([k, t]) => [k, k === 'model.json' ? t.replace('"dtype": "SERIAL"', '"dtype": "SERIAL/INTEGER"') : t]));
    assert.ok(files.get('model.json').includes('SERIAL/INTEGER') && [...files.values()].some(t => t.includes('TIMESTAMPTZL')), tag + ': the files hold the old names');
    const M = loadErm(text), R = REPO.fromFiles(files).model;
    for (const X of [M, R]) {
      assert.deepStrictEqual(X.e[0].a.map(a => a.t), want.e[0].a.map(a => a.t), tag + ': attributes');
      assert.deepStrictEqual([X.domains[0].t, X.udts[0].t, X.opt.dtype, X.typemap, X.physical[0].typemap], [want.domains[0].t, want.udts[0].t, 'SERIAL', want.typemap, want.typemap], tag + ': domains, user datatypes, Default Datatype, Datatype Mapping');
      const again = JSON.stringify(X); m.migratePlatforms(X); assert.strictEqual(JSON.stringify(X), again, tag + ': a second load changes nothing');
      assert.strictEqual(ddl.sql(X, f.dialect, { banner: null }), ddl.sql(want, f.dialect, { banner: null }), tag + ': the same script as the model written with the new names');
    }
    if (f.gen) assert.ok(ddl.sql(M, f.dialect, { banner: null }).includes('MYSTAMP'), tag + ': the Datatype Mapping still applies');
    versions++;
  }
  assert.ok(versions > 20, 'every platform version: ' + versions);
  assert.deepStrictEqual(['timestamp/date (3)', 'Uniqueid', 'VARCHAR(10)', 'TIMESTAMP'].map(TM.renamedType), ['TIMESTAMP (3)', 'UUID', 'VARCHAR(10)', 'TIMESTAMP'], 'the arguments keep their spelling; other names are left as they are');
}
require('./platforms-families2.test.js'); // the next batch of families (stage 5c)
require('./platforms-flags.test.js'); // stage 5d flags
require('./platforms-layout.test.js'); // stage 5e
console.log('platforms ok');
