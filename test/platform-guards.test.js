// run: node test/platform-guards.test.js [--write] — the script differences found for a 30-table model on the platforms that were not yet compared,
// stated one rule per assertion on a small INVENTED model (no table or column name of the compared model is used here). The platforms that already matched keep their script byte for byte
// (test/golden/guards/guards.json, a snapshot of our own output on an invented model; --write regenerates it when the output changes on purpose).
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), PL = require('../platforms.js');
const E = (id, n, attrs, o) => ({ id, n, x: 0, y: 0, ...(o || {}), a: attrs.map(([an, t, ao], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(ao || {}) })) });
const lines = s => s.replace(/\r/g, '').split('\n');
const BAN = { banner: { project: 'P', when: 'D' } };

// Five parents whose names are 39..43 characters (the two-character key `kN`: the primary key index line is 31 + name characters, the foreign key's REFERENCES line 29 + the parent's), a child with a foreign key to each,
// and a table with a numeric, a bit and a text column whose entity name differs from its table name.
const LONG = n => 'z' + 'o'.repeat(n - 1);
function model(fam, ver, opt = {}) {
  const parents = [39, 40, 41, 42, 43].map((n, i) => E('p' + (i + 1), LONG(n), [['k' + (i + 1), 'BIGINT', { pk: true }]], { sc: i === 4 ? 'a_much_longer_plant_name' : 'plant' }));
  const M = { v: 2, target: PL.family(fam).dialect, platform: fam, version: ver, e: [...parents,
    E('ch', 'Child', [['k0', 'BIGINT', { pk: true }]], { sc: 'floor' }),
    E('cr', 'Cold Room', [['k6', 'BIGINT', { pk: true }], ['temp_limit', 'NUMERIC(10,2)'], ['is_active', 'BIT'], ['label', 'VARCHAR(30)']], { pn: 'cold_room', sc: 'floor' })], r: [], views: [], ...opt };
  for (const p of parents) m.addRel(M, p.id, 'ch', {});
  assert.strictEqual(m.validate(M), null); return M;
}
const out = (fam, ver, g = {}, opt) => { const M = model(fam, ver, opt); return ddl.sql(M, M.target, { ...BAN, ri: 'alter', ...g }); };
const ZOS = ['db2', 'IBM Db2 for z/OS 13.x'], LUW = ['db2', 'IBM Db2 for LUW 11.x-12.x'];
const T = [LONG(39), LONG(40), LONG(41), LONG(42), LONG(43)];

// 1. Db2 LUW: the Platform line says IBM, automatic foreign key names are cut to 18 characters, the number whole (the cut part is the parent's)
{
  const s = out(...LUW);
  assert.ok(/^-- Platform: IBM Db2 for LUW 11\.x-12\.x$/m.test(s.replace(/\r/g, '')), 'Platform line');
  const names = [...s.matchAll(/ADD CONSTRAINT (\w+)/g)].map(x => x[1]);
  assert.deepStrictEqual(names, [1, 2, 3, 4, 5].map(n => 'Refzooooooooooooo' + n), 'Ref + 14 parent characters + the number: 18 characters');
  const M = model(...LUW); for (let i = 0; i < 5; i++) m.addRel(M, 'p1', 'ch', { resolve: { k1: { action: 'role', name: 'r' + i } } });
  assert.ok(m.validate(M) === null && /ADD CONSTRAINT Refzoooooooooooo10 /.test(ddl.sql(M, 'db2', { banner: null, ri: 'alter' })), 'two digits leave one parent character fewer');
}

// 2. Db2 z/OS: a line that would pass 71 characters breaks before the word that does not fit (the spaces before it stay), a line of exactly 71 is followed by an empty line, the index name is qualified with the owner
{
  const s = out(...ZOS).replace(/\r/g, ''), o = out(...ZOS, { owner: true }).replace(/\r/g, '');
  // the index line is 70, 71, 72, 73, 74 characters for the five parents
  assert.ok(s.includes(`CREATE UNIQUE INDEX PK1 ON ${T[0]}(k1)\n;`), '70: whole');
  assert.ok(s.includes(`CREATE UNIQUE INDEX PK2 ON ${T[1]}(k2)\n\n;`), '71: whole, then an empty line');
  for (const i of [2, 3, 4]) assert.ok(s.includes(`CREATE UNIQUE INDEX PK${i + 1} ON \n${T[i]}(k${i + 1})\n;`), `${72 + i - 2}: the table moves to the next line, the space after ON stays`);
  // the REFERENCES line is 68..72 characters: whole up to 71 (71: empty line after), 72 puts ENFORCED on its own line
  assert.ok(s.includes(`    REFERENCES ${T[2]}(k3)  ENFORCED\n;`) && s.includes(`    REFERENCES ${T[3]}(k4)  ENFORCED\n\n;`), '70 whole; 71 whole and an empty line');
  assert.ok(s.includes(`    REFERENCES ${T[4]}(k5)  \nENFORCED\n;`), '72: ENFORCED alone, both spaces stay at the end of the first line');
  // Generate Owner: the owner in front of the index name (banner too) and of the table
  assert.ok(o.includes('-- Index: plant.PK1\n') && o.includes(`CREATE UNIQUE INDEX plant.PK1 ON \nplant.${T[0]}(k1)\n;`), 'owner-qualified index name, the table moves once the owner is in front');
  assert.ok(o.includes('CREATE UNIQUE INDEX floor.PK6 ON floor.Child(k0)\n;'), 'a short one stays on one line');
  assert.ok(o.includes(`    REFERENCES plant.${T[1]}(k2)  \nENFORCED\n;`), 'with the owner ENFORCED no longer fits');
  assert.ok(o.includes(`    REFERENCES \na_much_longer_plant_name.${T[4]}(k5)  \nENFORCED\n;`), 'a table that does not fit breaks after REFERENCES, the rest starts at column 1 (and ENFORCED breaks again)');
  assert.ok(!/CREATE UNIQUE INDEX plant\./.test(s), 'no owner without the option');
}

// 3. Snowflake: bare names and no CREATE SCHEMA / CREATE TAG / SET TAG unless the model declares its schemas (model.json import); Generate Owner qualifies the names only
{
  const s = out('snowflake', 'Snowflake'), o = out('snowflake', 'Snowflake', { owner: true });
  assert.ok(/^CREATE TABLE Child\(/m.test(s) && !/SCHEMA|TAG|floor\./.test(s), 'bare names, no schema or tag statement');
  assert.ok(/^CREATE TABLE floor\.Child\(/m.test(o) && !/SCHEMA|TAG/.test(o), 'Generate Owner: qualified names, still no schema or tag statement');
  assert.ok(s.indexOf('CREATE TABLE Child(') < s.indexOf('CREATE TABLE cold_room('), 'ordered by the name written');
  const D = out('snowflake', 'Snowflake', {}, { schemas: [{ n: 'plant' }, { n: 'floor' }] });
  assert.ok(/CREATE SCHEMA IF NOT EXISTS plant/.test(D) && /CREATE TABLE plant\./.test(D) && /SET TAG/.test(D), 'a model that declares schemas keeps them: schemas, qualified names, tags');
}

// 4. Redshift: bare table and column names, quoted constraint names; the Quote option quotes everything
{
  const s = out('redshift', 'Amazon Redshift');
  assert.ok(/CREATE TABLE cold_room\(\n    k6 +bigint +NOT NULL,/.test(s) && /CONSTRAINT "PK[0-9]+" PRIMARY KEY \(k6\)/.test(s) && /ADD CONSTRAINT "Ref[a-z]+1" /.test(s), s);
  const q = out('redshift', 'Amazon Redshift', { quote: true });
  assert.ok(/CREATE TABLE "cold_room"\(\n    "k6" +bigint +NOT NULL,/.test(q) && /CONSTRAINT "PK[0-9]+" PRIMARY KEY \("k6"\)/.test(q), 'Quote ticked');
}

// 5. Teradata: NUMERIC(10,2) is NUMBER(10, 2); the columns pad to the longest type
{
  const s = out('teradata', 'Teradata 15.x');
  assert.ok(/ {4}temp_limit +NUMBER\(10, 2\),/.test(s) && !/NUMBER\(0\)/.test(s), s);
  assert.ok(/ {4}k6 {12}BIGINT {11}NOT NULL,/.test(s), 'the type column is as wide as NUMBER(10, 2) + 4');
}

// 6. Sybase ASE: bit is NOT NULL, `go` follows the closing bracket directly
{
  const s = out('sybase-ase', 'Sybase ASE 15').replace(/\r/g, '');
  assert.ok(/ {4}is_active +bit +NOT NULL,/.test(s) && / {4}label +varchar\(30\) +NULL,/.test(s) && / {4}temp_limit +numeric\(10, 2\) +NULL,/.test(s), s);
  assert.ok(/\n\)\ngo\n/.test(s) && !/\n\)\n\ngo/.test(s), 'no blank line before go');
  assert.ok(/\n\)\n\ngo\n/.test(out('sqlserver', 'Microsoft SQL Server 2022').replace(/\r/g, '')), 'SQL Server keeps its blank line');
}

// 7. Firebird: the primary key's constraint name is bare (every other name quoted)
{
  const s = out('firebird', 'Firebird 2.x');
  assert.ok(/CONSTRAINT PK[0-9]+ PRIMARY KEY \("k6"\)/.test(s) && /CREATE TABLE "cold_room"\(/.test(s) && !/CONSTRAINT "PK/.test(s), s);
}

// 8. Generic DBMS: no constraint name for a primary or a foreign key, whatever the two boxes say
{
  const s = out('generic', 'Generic DBMS', { pkName: true, fkName: true });
  assert.ok(/ {4}PRIMARY KEY \(k6\)/.test(s) && !/CONSTRAINT/.test(s) && /ALTER TABLE Child ADD \n {4}FOREIGN KEY \(k1\)\n {4}REFERENCES /.test(s.replace(/\r/g, '')), s);
}

// 9. BigQuery: friendly_name is the entity's name
{
  const s = out('bigquery', 'Google BigQuery');
  assert.ok(/friendly_name = "Cold Room"/.test(s) && /friendly_name = "Child"/.test(s) && !/friendly_name = "cold_room"/.test(s));
}

// 10. Synapse: a primary key name only when its box is ticked (default off)
{
  const syn = 'Microsoft Azure Synapse Analytics';
  assert.ok(/ {4}PRIMARY KEY NONCLUSTERED \(k6\) NOT ENFORCED/.test(out('sqlserver', syn)) && /CONSTRAINT PK[0-9]+ PRIMARY KEY NONCLUSTERED \(k6\) NOT ENFORCED/.test(out('sqlserver', syn, { pkName: true })));
}

// 11. PostgreSQL, Generate Objects To Multiple Files + Implement via CREATE TABLE: owner-qualified file names, file ends, a trailing space after the key of a table with foreign keys
{
  const M = model('postgres', 'PostgreSQL 13.x-16.x'), f = ddl.sqlFiles(M, 'postgres', { ...BAN, ri: 'create', owner: false }), by = Object.fromEntries(f.map(x => [x.name, x.text]));
  assert.deepStrictEqual(Object.keys(by).sort(), ['Header.sql', 'Tables/floor.Child.sql', 'Tables/floor.cold_room.sql', ...T.map((t, i) => 'Tables/' + (i === 4 ? 'a_much_longer_plant_name' : 'plant') + '.' + t + '.sql')].sort());
  assert.ok(/^-- Archos[^]*[^\n]\n\n$/.test(by['Header.sql']), 'Header.sql ends with one empty line');
  for (const k of Object.keys(by)) if (k !== 'Header.sql') assert.ok(by[k].endsWith(';\n\n\n\n') && !by[k].endsWith(';\n\n\n\n\n'), k + ': ; and three empty lines');
  assert.ok(/CREATE TABLE "Child"\(/.test(by['Tables/floor.Child.sql']) && /\n    CONSTRAINT "PK6" PRIMARY KEY \(k0\), \n    CONSTRAINT "Ref/.test(by['Tables/floor.Child.sql']), 'the name inside is bare (owner off); the key of a table with foreign keys ends `, `');
  assert.ok(/PRIMARY KEY \(k6\)\n\)/.test(by['Tables/floor.cold_room.sql']), 'no foreign key: no trailing space');
}

// ---- the platforms that already matched (default and owner) keep their script
const GOLD = path.join(__dirname, 'golden', 'guards', 'guards.json');
const KEEP = [['ORA19', 'oracle', 'Oracle 19c'], ['ORA26', 'oracle', 'Oracle 26ai'], ['MYSQL8', 'mysql', 'MySQL 8.x'], ['GP', 'greenplum', 'Greenplum 4.x'], ['ASA', 'sybase-asa', 'Sybase Adaptive Server IQ 16'], ['DBR', 'databricks', 'Databricks'], ['HIVE', 'hive', 'Hive 0.12-0.13'],
  ['PG', 'postgres', 'PostgreSQL 13.x-16.x'], ['MSS2017', 'sqlserver', 'Microsoft SQL Server 2017'], ['MSS2019', 'sqlserver', 'Microsoft SQL Server 2019'], ['MSS2022', 'sqlserver', 'Microsoft SQL Server 2022'], ['MSS2025', 'sqlserver', 'Microsoft SQL Server 2025'],
  ['AZSQL', 'sqlserver', 'Microsoft Azure SQL DB'], ['SYNPK0', 'sqlserver', 'Microsoft Azure Synapse Analytics']];
const cur = {}; for (const [k, fam, ver] of KEEP) for (const owner of [false, true]) cur[k + (owner ? '_owner' : '')] = out(fam, ver, { owner }).replace(/\r/g, '');
if (process.argv.includes('--write')) { fs.mkdirSync(path.dirname(GOLD), { recursive: true }); fs.writeFileSync(GOLD, JSON.stringify(cur, null, 1) + '\n'); console.log('wrote ' + Object.keys(cur).length); process.exit(0); }
const gold = JSON.parse(fs.readFileSync(GOLD, 'utf8'));
assert.deepStrictEqual(Object.keys(gold), Object.keys(cur));
for (const k of Object.keys(cur)) assert.strictEqual(cur[k], gold[k], k + ': the script is the one that matched');
console.log('platform-guards ok');
