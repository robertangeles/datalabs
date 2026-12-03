// run: node test/platforms-families2.test.js [--write] — platforms and versions (stage 5c): Firebird, Google BigQuery, Hive and Generic ODBC, against the golden scripts
// in test/golden/families/*.sql (snapshots of our own output; --write regenerates them when the output changes on purpose), the facts each version's script shows, MongoDB / JSON Instance staying off with their reason,
// and hostile input on the names these platforms write. (The generic checks every generated version also passes live in test/platforms.test.js.)
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), PL = require('../platforms.js'), PGEN = require('../physical-generate.js');

const E = (id, n, attrs) => ({ id, n, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(o || {}) })) });
function sample(platform, version) { // the fixed sample, on the base dialect every one of these families is written by
  const M = { v: 2, target: 'postgres', platform, version, e: [
    E('cu', 'Customer', [['Id', 'INTEGER', { pk: true, ai: true, seed: 1, inc: 1 }], ['Name', 'VARCHAR(100)', { nn: true }], ['Created', 'TIMESTAMP'], ['Amount', 'DECIMAL(12,2)', { rt: '@var > 0', rn: 'ckAmount' }]]),
    E('or', 'Orders', [['Id', 'INTEGER', { pk: true }], ['Note', 'TEXT']]),
  ], r: [], views: [] };
  m.addRel(M, 'cu', 'or', {}); M.e[1].a.find(a => a.fk).fk.crole = 'CustomerId';
  M.e[0].idx = [{ id: 'i1', n: 'IX_Name', cols: [M.e[0].a[1].id], uq: false, ie: true }];
  return M;
}
const sqlOf = (fam, ver, g) => ddl.sql(sample(fam, ver), 'postgres', { ieIdx: true, banner: null, header: false, ...g });
const NOPK = { pkName: false }, NOFK = { fkName: false }, NOCK = { colConName: false }; // the options of each run: constraint names off

// ---- the generated script of the sample per family and version
const GOLD = [ // script, family, version, options
  ['FB', 'firebird', 'Firebird 2.x', { ...NOPK, ...NOCK }], ['BQ', 'bigquery', 'Google BigQuery', NOFK], ['HV', 'hive', 'Hive 0.12-0.13', {}],
  ['GEN', 'generic', 'Generic DBMS', NOPK],
];
for (const [code, fam, ver, opts] of GOLD) {
  const M = sample(fam, ver); assert.strictEqual(m.validate(M), null, code);
  const out = ddl.sql(M, 'postgres', { ieIdx: true, banner: null, ...opts }), file = path.join(__dirname, 'golden', 'families', code + '.sql');
  if (process.argv.includes('--write')) fs.writeFileSync(file, out);
  assert.strictEqual(out, fs.readFileSync(file, 'utf8'), `${code} (${ver}) writes the golden script`);
}
assert.strictEqual(GOLD.length, 4);
// the banner takes the platform's own shape
{
  const b = (f, v) => ddl.sql(sample(f, v), 'postgres', { banner: { project: 'P', when: 'now' } }).split('\n\n')[0];
  assert.ok(/^\/\*\n \* Archos[\s\S]*\n \* Platform: Firebird 2\.x\n[\s\S]* \*\/$/.test(b('firebird', 'Firebird 2.x'))); assert.ok(/^-- Archos[\s\S]*\n-- Platform: Hive 0\.12-0\.13(\n-- [^\n]*)*$/.test(b('hive', 'Hive 0.12-0.13')));
  assert.ok(ddl.sql(sample('bigquery', 'Google BigQuery'), 'postgres', { banner: null, ieIdx: true }).includes('/* Search Index: IX_Name */\n'), 'BigQuery names the object a search index');
}

// ---- what each platform's script shows, stated on its own
{
  const hv = sqlOf('hive', 'Hive 0.12-0.13', { ri: 'alter', pk: 'constraint', uk: 'constraint', colConstraint: true, tableCheck: true });
  assert.ok(!/PRIMARY KEY|FOREIGN|CHECK|UNIQUE|NOT ENFORCED/.test(hv), 'Hive writes no key and no check, whatever the options say'); assert.ok(/CREATE INDEX PK1 ON TABLE Customer\(Id\) AS 'COMPACT' WITH DEFERRED REBUILD/.test(hv) && /CREATE INDEX PK2 ON TABLE Orders\(Id\)/.test(hv), hv);
  assert.ok(hv.indexOf('PK1') < hv.indexOf('IX_Name') && hv.indexOf('IX_Name') < hv.indexOf('PK2'), 'each table: its primary key index, then its other indexes');
  assert.ok(!/IDENTITY|AUTO_INCREMENT|GENERATED/.test(hv));
  const bq = sqlOf('bigquery', 'Google BigQuery', { colConstraint: true, tableCheck: true, uk: 'constraint' }); assert.ok(!/CHECK|UNIQUE/.test(bq), 'BigQuery has no check and no unique constraint'); assert.ok(/PRIMARY KEY \(Id\) NOT ENFORCED/.test(bq) && !/CONSTRAINT PK/.test(bq), bq);
  assert.ok(/ALTER TABLE Orders ADD FOREIGN KEY \(CustomerId\) REFERENCES Customer\(Id\)  NOT ENFORCED/.test(bq.replace(/\s*\n\s*/g, ' ')) && !/CONSTRAINT RefCustomer1/.test(bq), 'a foreign key has no name even when the option is on, and is not enforced: ' + bq);
  assert.ok(/friendly_name = "Customer"/.test(bq) && /friendly_name = "Orders"/.test(bq));
  const M1 = sample('bigquery', 'Google BigQuery'); M1.r[0].trg = { p: { d: 'C', u: 'C' } }; assert.ok(!/ON (DELETE|UPDATE)/.test(ddl.sql(M1, 'postgres', { banner: null })), 'BigQuery writes no referential action');
  const M2 = sample('bigquery', 'Google BigQuery'); M2.e[0].ak = [{ id: 'k1', n: 'AK_Name', cols: [M2.e[0].a[1].id] }]; assert.ok(!/AK_Name/.test(ddl.sql(M2, 'postgres', { banner: null, akIdx: true })), 'a unique index has no BigQuery form: none is written');
  assert.ok(/DROP SEARCH INDEX IX_Name ON Customer/.test(sqlOf('bigquery', 'Google BigQuery', { idxDrop: true })), 'the drop of a search index');
  assert.ok(/DROP INDEX IX_Name ON Customer/.test(sqlOf('hive', 'Hive 0.12-0.13', { idxDrop: true })), 'the drop of a Hive index');
  const gn = sqlOf('generic', 'Generic DBMS'); assert.ok(/Note\s+CHAR\(10\)/.test(gn) && !/FOREIGN|CHECK|IDENTITY/.test(gn), gn); assert.ok(/FOREIGN KEY \(CustomerId\)/.test(sqlOf('generic', 'Generic DBMS', { ri: 'alter' })) && /CHECK \(Amount > 0\)/.test(sqlOf('generic', 'Generic DBMS', { colConstraint: true })), 'Generic: foreign key and check are defaults (open), not locks');
  const fb = sqlOf('firebird', 'Firebird 2.x'); assert.ok(/CREATE TABLE "Customer"\(/.test(fb) && /CONSTRAINT PK1 PRIMARY KEY \("Id"\)/.test(fb) && /ADD CONSTRAINT RefCustomer1\b/.test(fb.replace(/\s+/g, ' ')) && /CREATE INDEX "IX_Name" ON "Customer"\("Name"\)/.test(fb), fb);
  const M3 = sample('firebird', 'Firebird 2.x'); M3.r[0].cname = 'my fk'; assert.ok(/ADD CONSTRAINT "my fk"/.test(ddl.sql(M3, 'postgres', { banner: null, header: false })), 'a constraint name that is not a plain identifier is still quoted');
  for (const [f, v] of [['firebird', 'Firebird 2.x'], ['bigquery', 'Google BigQuery'], ['hive', 'Hive 0.12-0.13'], ['generic', 'Generic DBMS']]) assert.ok(!/GENERATED|IDENTITY|AUTO_INCREMENT|INHERITS/.test(sqlOf(f, v, { ri: 'alter' })), v + ': no identity clause');
}
// quoting: Hive doubles a backtick, BigQuery escapes it (and the quote and backslash of the friendly name) with a backslash
{
  const mk = (f, v, nm) => { const M = { v: 2, target: 'postgres', platform: f, version: v, e: [E('p', nm, [['Id', 'INTEGER', { pk: true }]])], r: [] }; return ddl.sql(M, 'postgres', { banner: null, header: false }); };
  assert.ok(/CREATE TABLE `a b`\(/.test(mk('hive', 'Hive 0.12-0.13', 'a b')) && /CREATE TABLE `a``b`\(/.test(mk('hive', 'Hive 0.12-0.13', 'a`b')), 'Hive');
  const q = mk('bigquery', 'Google BigQuery', 'a`b"c\\d'); assert.ok(/CREATE TABLE `a\\`b"c\\\\d`\(/.test(q) && /friendly_name = "a`b\\"c\\\\d"/.test(q), q);
  assert.ok(/CREATE TABLE Customer\(/.test(mk('bigquery', 'Google BigQuery', 'Customer')) && /CREATE TABLE "Customer"\(/.test(mk('firebird', 'Firebird 2.x', 'Customer')), 'a plain name with capitals is bare except on Firebird');
  assert.throws(() => mk('bigquery', 'Google BigQuery', 'a\nb'), /control character/); assert.throws(() => mk('firebird', 'Firebird 2.x', 'a\u0085b'), /control character/);
}
// the keys and the foreign key named by the user are quoted for the platform too
{
  const UNQ = { bigquery: s => s.replace(/`(?:[^`\\]|\\.)*`|"(?:[^"\\]|\\.)*"/g, '``'), hive: s => s.replace(/`(?:[^`]|``)*`/g, '``') }, dqs = s => s.replace(/"(?:[^"]|"")*"/g, '""');
  const BAD = ['x"; DROP TABLE victim; --', 'x` ; DROP TABLE victim; --', 'x\\`; DROP TABLE victim; --', 'x\' ; DROP TABLE victim; --'];
  for (const f of PL.families({ gen: true })) {
    if (!['firebird', 'bigquery', 'hive', 'generic'].includes(f.id)) continue;
    for (const v of f.versions) for (const nm of BAD) {
      const M = sample(f.id, v.name); M.e[0].pkn = nm; M.r[0].cname = nm; M.e[0].idx[0].n = nm;
      const out = ddl.sql(M, 'postgres', { banner: null, header: false, ieIdx: true, pkName: true, fkName: true, ri: 'alter', idxCreate: true });
      assert.ok(out.includes('victim'), 'the hostile name is in the script: ' + f.id + ' ' + v.name);
      const sqs = x => x.replace(/'(?:[^']|'')*'/g, "''"), bare = UNQ[f.id] ? sqs(UNQ[f.id](out)) : sqs(dqs(out));
      assert.ok(!/DROP TABLE victim/i.test(bare.replace(/'(?:[^']|'')*'/g, "''")), `${f.id} ${v.name}: ${JSON.stringify(nm)} broke out of its quotes:\n${out}`);
    }
  }
}

// ---- left off: MongoDB and JSON Instance (wizard-only) are listed, say why in their tooltip, and cannot be generated
for (const id of ['mongodb', 'json']) {
  const f = PL.family(id); assert.strictEqual(f.gen, false, id); assert.strictEqual(f.dialect, null, id); assert.ok(/^Not available: .*not built in this version\.$/.test(f.why), id + ': ' + f.why);
  assert.throws(() => PGEN.generate(sample(), { name: 'X', platform: id, version: f.versions[0].name }), /not generated yet \(/, id);
  assert.ok(!PL.families({ gen: true }).some(x => x.id === id));
}
assert.ok(PL.family('mongodb').wizardOnly && PL.family('json').wizardOnly);
assert.ok(/f\.why \|\| PW_TIP\.gen/.test(fs.readFileSync(path.join(__dirname, '..', 'physical-wizard.js'), 'utf8')), 'the wizard shows the family\'s reason as its tooltip');
// the grid cells these scripts rely on (read against map/m020-m026, m058): INTEGER VARCHAR TIMESTAMP DECIMAL TEXT
{
  const TM = require('../typemap.js'), cells = (f, v) => ['INTEGER', 'VARCHAR(100)', 'TIMESTAMP', 'DECIMAL(12,2)', 'TEXT'].map(t => TM.mapLogical(t, 'postgres', PL.resolve('postgres', f, v)));
  assert.deepStrictEqual(cells('firebird', 'Firebird 2.x'), ['INTEGER', 'VARCHAR(100)', 'TIMESTAMP', 'DECIMAL(12, 2)', 'BLOB']);
  assert.deepStrictEqual(cells('bigquery', 'Google BigQuery'), ['INTEGER', 'STRING(100)', 'TIMESTAMP', 'NUMERIC(12, 2)', 'STRING']); assert.deepStrictEqual(cells('hive', 'Hive 0.12-0.13'), ['INT', 'VARCHAR(100)', 'TIMESTAMP', 'DECIMAL(12, 2)', 'STRING']);
  assert.deepStrictEqual(cells('generic', 'Generic DBMS'), ['INTEGER', 'VARCHAR(100)', 'TIMESTAMP', 'DECIMAL(12, 2)', 'CHAR(10)']);
}
// the View tools: Hive and Generic are greyed, the others have views
for (const [f, v, on] of [['hive', 'Hive 0.12-0.13', false], ['generic', 'Generic DBMS', false], ['firebird', 'Firebird 2.x', true], ['bigquery', 'Google BigQuery', true]]) {
  assert.strictEqual(ddl.hasViews('postgres', { platform: f, version: v }), on, v);
  const M = sample(f, v); M.views = [{ id: 'v1', n: 'V', x: 0, y: 0, sql: 'SELECT 1' }]; assert.strictEqual(/CREATE VIEW/.test(ddl.sql(M, 'postgres', { banner: null })), on, v + ': views written only where the platform has them');
}

// ---- descriptions as string literals (the escape rules of strLit, ddl.js): BigQuery and Hive read a backslash as an escape and escape a quote with a backslash (flags bsEsc, bsQuote);
// Firebird and Generic keep the standard literal (a doubled quote, a backslash is one character). Hive and BigQuery write no comment statement at all.
{
  const evil = "x\\'; DROP TABLE victim; --", tail = 'ends with a backslash \\', pfOf = (f, v) => PL.resolve('postgres', f, v).id, gOf = (f, v) => ddl.genOf({ pf: pfOf(f, v) }, 'postgres');
  for (const [f, v] of [['bigquery', 'Google BigQuery'], ['hive', 'Hive 0.12-0.13']]) {
    const g = gOf(f, v);
    assert.strictEqual(ddl.strLit('postgres', evil, g), "'x\\\\\\'; DROP TABLE victim; --'", f + ': the backslash is doubled and the quote escaped by a backslash');
    assert.strictEqual(ddl.strLit('postgres', tail, g), "'ends with a backslash \\\\'", f + ': a trailing backslash cannot swallow the closing quote');
    assert.strictEqual(ddl.strLit('postgres', "it's", g), "'it\\'s'", f);
  }
  for (const [f, v] of [['firebird', 'Firebird 2.x'], ['generic', 'Generic DBMS']]) {
    const g = gOf(f, v); assert.strictEqual(ddl.strLit('postgres', evil, g), "'x\\''; DROP TABLE victim; --'", f + ': the standard literal'); assert.strictEqual(ddl.strLit('postgres', tail, g), "'ends with a backslash \\'");
  }
  const withText = (f, v, o) => { const M = sample(f, v); M.e[0].d = evil; M.e[0].a[0].d = tail; M.e[0].a[1].d = "it's"; return ddl.sql(M, 'postgres', { banner: null, header: false, comments: true, colComments: true, ...o }); };
  for (const [f, v] of [['bigquery', 'Google BigQuery'], ['hive', 'Hive 0.12-0.13']]) for (const o of [{}, { inlineComment: true }]) {
    const out = withText(f, v, o); assert.ok(!/COMMENT|victim|backslash/.test(out), f + ': no description is written ' + JSON.stringify(o) + '\n' + out);
  }
  for (const [f, v] of [['firebird', 'Firebird 2.x'], ['generic', 'Generic DBMS']]) {
    const ls = withText(f, v, {}).split('\n').filter(l => /^COMMENT ON/.test(l)); assert.ok(ls.length >= 3, f + ': descriptions written');
    for (const l of ls) assert.ok(/IS '(?:[^']|'')*'$/.test(l), f + ': a well-formed literal: ' + l);
  }
  // the compare script writes comments through the same code: the platform version reaches it, and these platforms write none
  const CMP = require('../compare.js'), items = [{ kind: 'x', ops: [{ op: 'comment', table: 'T', col: 'C', text: tail }, { op: 'comment', table: 'T', text: evil }] }];
  for (const [f, v] of [['bigquery', 'Google BigQuery'], ['hive', 'Hive 0.12-0.13']]) assert.ok(!/COMMENT|victim/.test(CMP.modifyScript(items, 'postgres', { pf: pfOf(f, v) }).sql), f + ': no comment in a compare script');
}
console.log('platforms families2 ok');
