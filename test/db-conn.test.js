// run: node test/db-conn.test.js — db.parseConn for the four live kinds (the page is not trusted): ports, schema defaults, the SQL Server authentication allow-list (checked before any driver loads),
// the Oracle service name, the saved-password key per kind, and the skeleton readers. Also the test helpers the introspector tests share: assertNeutralSchema and assertReadOnlySql.
const assert = require('assert');
const db = require('../db.js'), { assertNeutralSchema, assertReadOnlySql } = require('./fixtures');

const loaded = () => Object.keys(require.cache).filter(k => /node_modules[\\/](tedious|oracledb)[\\/]/.test(k));
const ok = { host: 'h.example.com', user: 'u', database: 'd' }, pc = o => db.parseConn({ ...ok, ...o });
(async () => {
  // ---- kinds, default ports and schemas (PostgreSQL and MySQL are as they were)
  assert.deepStrictEqual(['postgres', 'mysql', 'sqlserver', 'oracle'].map(kind => pc({ kind }).port), [5432, 3306, 1433, 1521]);
  assert.deepStrictEqual(['postgres', 'mysql', 'sqlserver', 'oracle'].map(kind => pc({ kind }).schema), ['public', 'public', 'dbo', ''], 'Oracle: empty, resolved from the session by the introspector');
  assert.strictEqual(pc({ kind: 'sqlserver', port: '14330' }).port, 14330); assert.strictEqual(pc({ kind: 'oracle', schema: 'HR' }).schema, 'HR');
  for (const kind of ['sqlserver', 'oracle']) for (const port of [0, 65536, 'x', 1.5]) assert.throws(() => pc({ kind, port }), /port must be 1-65535/, kind + port);
  for (const k of ['DB2', 'db2s', 'SQLSERVER', 'mssql', '', undefined, null, 5, ['oracle'], { toString: () => 'oracle' }, '__proto__', 'constructor', 'toString']) assert.throws(() => pc({ kind: k }), /unknown database kind/, String(k));
  // several schemas in one run: PostgreSQL, SQL Server, Oracle (one schema stays the default); MySQL ignores the list
  for (const kind of ['postgres', 'sqlserver', 'oracle']) {
    assert.deepStrictEqual(pc({ kind, schemas: ['a', 'b', 'a'] }).schemas, ['a', 'b'], kind); assert.strictEqual(pc({ kind, schemas: ['a', 'a'] }).schemas, undefined); assert.strictEqual(pc({ kind, schemas: ['a'] }).schema, 'a');
    assert.throws(() => pc({ kind, schemas: 'a' }), /schemas is not valid/); assert.throws(() => pc({ kind, schemas: [5, 6] }), /schema is not valid/);
  }
  assert.strictEqual(pc({ kind: 'mysql', schemas: ['a', 'b'] }).schemas, undefined);

  // ---- SQL Server authentication: SQL login and NTLM only; everything else fails before a driver is loaded
  assert.strictEqual(loaded().length, 0, 'nothing loads a driver at require time: ' + loaded());
  const ms = o => pc({ kind: 'sqlserver', ...o });
  for (const a of [undefined, null, '', 'default']) { const r = ms({ authentication: a }); assert.deepStrictEqual([r.authentication, r.domain], ['default', undefined], 'SQL login: ' + a); }
  assert.deepStrictEqual([ms({ authentication: 'ntlm' }).authentication, ms({ authentication: 'ntlm' }).domain], ['ntlm', ''], 'the domain is optional'); assert.strictEqual(ms({ authentication: 'ntlm', domain: 'CORP' }).domain, 'CORP');
  assert.strictEqual(ms({ authentication: 'default', domain: 'CORP' }).domain, undefined, 'a domain belongs to NTLM only'); assert.throws(() => ms({ authentication: 'ntlm', domain: 5 }), /domain is not valid/);
  const AAD = ['azure-active-directory-default', 'azure-active-directory-password', 'azure-active-directory-access-token', 'azure-active-directory-msi-vm', 'azure-active-directory-msi-app-service', 'azure-active-directory-service-principal-secret',
    'azure-active-directory', 'Azure-Active-Directory-Default', 'azure-active-directory-default ', 'token-credential', 'ntlm ', 'NTLM', 'Default', ' default', 'kerberos', 'integrated', 'sspi', '*', 'x'.repeat(5000)];
  for (const a of AAD) assert.throws(() => ms({ authentication: a, password: 'p' }), /Invalid connection: authentication is not supported/, a.slice(0, 40));
  for (const a of [5, true, {}, { type: 'ntlm' }, { type: 'azure-active-directory-default' }, ['ntlm'], ['default']]) assert.throws(() => ms({ authentication: a }), /authentication is not supported/, JSON.stringify(a));
  assert.strictEqual(loaded().length, 0, 'a rejected authentication never loaded tedious or oracledb: ' + loaded());
  assert.strictEqual(pc({ kind: 'postgres', authentication: 'azure-active-directory-default' }).authentication, undefined, 'only SQL Server has an authentication field');

  // ---- Oracle: the service name only
  for (const d of [undefined, null, '']) assert.throws(() => pc({ kind: 'oracle', database: d }), /service name is required.*SID is not supported/, String(d));
  for (const d of ['a b', 'x/y', 'x?y=1', 'x(y)', 'a;b', 'a\nb', 'tcps://x']) assert.throws(() => pc({ kind: 'oracle', database: d }), /service name contains unexpected characters/, JSON.stringify(d));
  assert.throws(() => pc({ kind: 'oracle', database: 'a\0b' }), /service name contains unexpected characters/); assert.throws(() => pc({ kind: 'oracle', database: 5 }), /database is not valid/); assert.throws(() => pc({ kind: 'oracle', database: 'x'.repeat(129) }), /database is not valid/);
  for (const d of ['ORCLPDB1', 'xepdb1', 'sales.example.com', 'svc_1-a$#']) assert.strictEqual(pc({ kind: 'oracle', database: d }).database, d);
  assert.throws(() => pc({ kind: 'oracle', ssl: true, sslInsecure: true }), /always verify the server certificate/, 'no way to skip verification for Oracle');
  assert.strictEqual(pc({ kind: 'oracle', ssl: true }).sslInsecure, false); assert.strictEqual(pc({ kind: 'oracle', ssl: false, sslInsecure: true }).sslInsecure, false); assert.strictEqual(pc({ kind: 'sqlserver', ssl: true, sslInsecure: true }).sslInsecure, true, 'SQL Server may skip it');
  assert.throws(() => pc({ kind: 'sqlserver', database: '' }), /database is required/); assert.throws(() => pc({ kind: 'oracle', host: 'a b' }), /host contains unexpected/);

  // ---- the saved-password key: per kind, per login (an NTLM login is not the SQL login of the same name); PostgreSQL and MySQL keys are unchanged
  const key = o => db.connKey(pc(o));
  assert.strictEqual(key({ kind: 'postgres' }), 'db:postgres:u@h.example.com:5432/d'); assert.strictEqual(key({ kind: 'mysql' }), 'db:mysql:u@h.example.com:3306/d');
  // SQL Server and Oracle: the fields as a JSON array, so no value can be read as another field (a SQL login `D\u` is not the NTLM login u of domain D)
  assert.strictEqual(key({ kind: 'sqlserver' }), 'db:sqlserver:["default","","u","h.example.com",1433,"d"]'); assert.strictEqual(key({ kind: 'oracle', database: 'SVC' }), 'db:oracle:["u","h.example.com",1521,"SVC"]');
  assert.strictEqual(key({ kind: 'sqlserver', authentication: 'ntlm', domain: 'CORP' }), 'db:sqlserver:["ntlm","CORP","u","h.example.com",1433,"d"]');
  assert.notStrictEqual(key({ kind: 'sqlserver', user: 'D\\u' }), key({ kind: 'sqlserver', authentication: 'ntlm', domain: 'D', user: 'u' }), 'a SQL login D\\u is not NTLM domain D, user u');
  assert.notStrictEqual(key({ kind: 'sqlserver', user: 'a","b', domain: 'x', authentication: 'ntlm' }), key({ kind: 'sqlserver', user: 'b', domain: 'x","a', authentication: 'ntlm' }), 'a quote in a value is escaped: it cannot move a field boundary');
  assert.strictEqual(new Set([key({ kind: 'postgres' }), key({ kind: 'mysql', port: 5432 }), key({ kind: 'sqlserver', port: 5432 }), key({ kind: 'oracle', port: 5432 }), key({ kind: 'sqlserver', port: 5432, authentication: 'ntlm' })]).size, 5);
  assert.strictEqual(db.connKey(pc({ kind: 'sqlserver', secretKey: 'ignored' })), key({ kind: 'sqlserver' }), 'the key does not depend on the page-supplied secretKey or the password');

  // ---- the SQL Server reader is covered by test/db-mssql.test.js (a fake driver); here it only has to be exported, and exporting it loads no driver
  assert.ok(typeof db.introspectSqlserver === 'function' && typeof db.listSchemasSqlserver === 'function');
  assert.strictEqual(loaded().length, 0, 'exporting a reader loads no driver');

  // ---- assertNeutralSchema: strict
  const good = () => ({ tables: [{ name: 't', comment: undefined, columns: [{ name: 'id', type: 'int', nullable: false, ai: true, def: undefined }, { name: 'p', type: 'int', nullable: true, ai: false, def: '0', comment: 'c' }], pk: ['id'], pkName: 'PK1', uniques: [{ name: 'u', cols: ['p'] }],
    fks: [{ name: 'f', cols: ['p'], refTable: 't', refCols: ['id'], onDelete: 'CASCADE' }], indexes: [{ name: 'ix', cols: ['p'], unique: false }], checks: [{ name: 'c', x: 'p > 0' }], unread: [{ text: 'x' }] }], views: [{ name: 'v', sql: 'SELECT 1', deps: ['t'] }], has: { names: true, comments: true, checks: false } });
  assertNeutralSchema(good());
  const bad = (what, mut) => { const s = good(); mut(s); assert.throws(() => assertNeutralSchema(s), assert.AssertionError, what); };
  bad('unknown field on a table', s => { s.tables[0].owner = 'x'; }); bad('unknown field on a column', s => { s.tables[0].columns[0].default = '1'; }); bad('unknown top-level field', s => { s.schemas = []; });
  bad('missing nullable', s => { delete s.tables[0].columns[0].nullable; }); bad('missing ai', s => { delete s.tables[0].columns[0].ai; }); bad('missing pk', s => { delete s.tables[0].pk; }); bad('missing views', s => { delete s.views; });
  bad('wrong type: nullable', s => { s.tables[0].columns[0].nullable = 'YES'; }); bad('wrong type: type', s => { s.tables[0].columns[0].type = 5; }); bad('wrong type: pk', s => { s.tables[0].pk = 'id'; }); bad('null def', s => { s.tables[0].columns[0].def = null; });
  bad('a lowercase action', s => { s.tables[0].fks[0].onDelete = 'cascade'; }); bad('empty fk columns', s => { s.tables[0].fks[0].cols = []; }); bad('fk column counts differ', s => { s.tables[0].fks[0].refCols = ['id', 'x']; });
  bad('pk names a missing column', s => { s.tables[0].pk = ['nope']; }); bad('index names a missing column', s => { s.tables[0].indexes[0].cols = ['nope']; }); bad('duplicate column', s => { s.tables[0].columns[1].name = 'ID'; });
  bad('duplicate table', s => { s.tables.push(JSON.parse(JSON.stringify(s.tables[0]))); }); bad('unknown has flag', s => { s.has.props = true; }); bad('empty view sql', s => { s.views[0].sql = ''; }); bad('not an object', s => { s.tables[0] = null; });

  // ---- assertReadOnlySql
  for (const s of ['SELECT 1', '  select * from sys.tables;', 'WITH a AS (SELECT 1 AS x) SELECT x FROM a', 'SELECT name, update_referential_action_desc, delete_referential_action_desc FROM sys.foreign_keys', "SELECT 'a;b; DROP TABLE x' AS t FROM dual",
    'SELECT "insert" FROM t', '-- note\nSELECT 1 /* delete */', 'SET NOCOUNT ON', 'set transaction read only', 'SET TRANSACTION ISOLATION LEVEL READ UNCOMMITTED;', 'SET LOCK_TIMEOUT 5000', 'SET SESSION TRANSACTION READ ONLY']) assertReadOnlySql(s);
  for (const s of ['DROP TABLE x', 'INSERT INTO t VALUES (1)', 'SELECT 1; DROP TABLE x', 'SELECT 1;\nDELETE FROM t', 'WITH a AS (SELECT 1) DELETE FROM t', 'SELECT * INTO #t FROM sys.tables', 'SELECT * FROM t FOR UPDATE', 'EXEC sp_who', 'EXECUTE sp_help', "SELECT 1; SET NOCOUNT ON",
    'SET IDENTITY_INSERT t ON', 'SET TRANSACTION READ WRITE', 'ALTER SESSION SET CURRENT_SCHEMA = x', 'BEGIN DELETE FROM t; END;', 'UPDATE t SET a = 1', 'CALL p()', 'MERGE INTO t USING s ON 1=1 WHEN MATCHED THEN DELETE', 'SELECT 1 FROM t /* ok */; ; x', '', '  ', 5, null, undefined, 'SET NOCOUNT ON; DELETE FROM t'])
    assert.throws(() => assertReadOnlySql(s), assert.AssertionError, String(s));
  // the servers this build was verified against (db.js VERIFIED): each reader's own mock test pins its note; PostgreSQL has no mock reader, so the rule is pinned here, and unreadable text is reported, not trusted
  const outside = (kind, raw) => db.versionNotice(kind, raw).length === 1;
  assert.deepStrictEqual(['16.4', '18.1'].map(v => db.versionNotice('postgres', v)), [[], []]); assert.ok(['17.2', '15.9', '9.6.24', '19.0'].every(v => outside('postgres', v)));
  assert.strictEqual(db.versionNotice('postgres', '14.10')[0], 'Server PostgreSQL 14.10 was not verified (verified: PostgreSQL 16 and 18): the import may be incomplete.');
  // strict: silent for exactly the servers that ran, a note for every other one (older, newer, a fork); what a real server calls its version, per product
  const MATRIX = { postgres: [['15.9', 0], ['16.4', 1], ['17.2', 0], ['18.1', 1]],
    sqlserver: [['13.0.7000.253', 0], ['14.0.3570.2', 1], ['15.0.4510.2', 1], ['16.0.4325.4', 1], ['17.0.1000.7', 0]],
    oracle: [['11.2.0.4.0', 0], ['12.1.0.2.0', 0], ['19.0.0.0.0', 0], ['21.3.0.0.0', 0], ['23.26.4.0.0', 1]],
    db2: [['DB2 v10.5.0.11', 0], ['DB2 v11.1.4.4', 0], ['DB2 v11.5.9.0', 0], ['DB2 v12.1.0.0', 1], ['DB2 v12.1.5.0', 1], ['DB2 v12.2.0.0', 0]],
    mysql: [['5.7.44', 0], ['8.0.15', 0], ['8.0.16', 1], ['8.0.46', 1], ['8.1.0', 0], ['8.4.13', 1], ['9.7.4', 1], ['10.11.6-MariaDB-1:10.11.6+maria~ubu2204', 0], ['5.5.5-10.4.32-MariaDB', 0]] };
  for (const [kind, rows] of Object.entries(MATRIX)) for (const [v, verified] of rows) assert.strictEqual(db.versionNotice(kind, v).length, verified ? 0 : 1, `${kind} ${v}: ${verified ? 'verified, silent' : 'not verified, one note'}`);
  assert.deepStrictEqual(Object.values(db.VERIFIED).map(v => v.list), ['PostgreSQL 16 and 18', 'MySQL 8.0, 8.4 and 9.x (8.0.46, 8.4.13 and 9.7.4 ran; other patch levels from 8.0.16 are inferred)', 'SQL Server 2017, 2019 and 2022', 'Oracle Database 23ai (Free 23.26)', 'Db2 LUW 12.1 (12.1.5 ran; other 12.1 levels are inferred)'], 'the verified list, as the README states it');
  assert.deepStrictEqual([db.versionNotice('sqlserver', undefined), db.versionNotice('oracle', ''), db.versionNotice('mysql', null)], [[], [], []], 'a server that did not say: no note');
  assert.ok(outside('sqlserver', 'garbage') && /Server SQL Server garbage was not verified/.test(db.versionNotice('sqlserver', 'garbage')[0]), 'text that is no version is shown as it is, never taken as verified');
  assert.ok(Object.keys(db.VERIFIED).sort().join() === 'db2,mysql,oracle,postgres,sqlserver' && Object.values(db.VERIFIED).every(v => /\d/.test(v.list)));
  // ---- the file of saved passwords (main.js setSecret/getSecret use db.createSecretFile): concurrent saves lose no update, a failed save does not block the next, the file is owner-only (0600) even where it replaces a wider one
  const fs = require('fs'), os = require('os'), path = require('path'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-secrets-')), file = path.join(dir, 'secrets.json');
  try {
    fs.writeFileSync(file, '{"db:old":"o"}', { mode: 0o644 }); fs.chmodSync(file, 0o644); // (an older build wrote it with the default mode)
    const sf = db.createSecretFile(file), slow = (v, ms) => async () => { await new Promise(r => setTimeout(r, ms)); return v; };
    await Promise.all([sf.put('db:a', slow('A', 40)), sf.put('db:b', slow('B', 5)), sf.put('db:c', async () => 'C')]); // (the slow first save would be overwritten by a later read-modify-write that did not wait for it)
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { 'db:old': 'o', 'db:a': 'A', 'db:b': 'B', 'db:c': 'C' }, 'no update lost');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, 'owner-only, also over a file that was 0644'); // (Windows has no POSIX mode bits: it reports 0666 and relies on the profile folder's ACL; found by the real-Windows CI run) assert.ok(!fs.existsSync(file + '.tmp'), 'no temporary file left');
    await assert.rejects(sf.put('db:x', async () => { throw new Error('keyring locked'); }), /keyring locked/); await sf.put('db:d', async () => 'D');
    assert.deepStrictEqual([sf.get('db:d'), sf.get('db:x'), sf.get('db:a')], ['D', undefined, 'A'], 'a failed save is skipped and the queue goes on');
    const neighbours = { 'db:a': 'A', 'db:b': 'B' }, before = Buffer.from('{ "db:a": "A", "db:b": "B" }\n');
    fs.writeFileSync(file, before);
    const { readFileSync, writeFileSync } = fs;
    let inject = true, writes = 0, produced = false;
    try {
      fs.readFileSync = (name, options) => {
        if (name === file && inject) { inject = false; throw Object.assign(new Error('synthetic read detail'), { code: 'EIO' }); }
        return readFileSync(name, options);
      };
      fs.writeFileSync = (name, data, options) => {
        if (name === file || name === file + '.tmp') writes++;
        return writeFileSync(name, data, options);
      };
      const failed = sf.put('db:x', async () => { produced = true; return 'X'; });
      const queued = sf.put('db:e', async () => {
        assert.strictEqual(writes, 0, 'a read failure must not attempt a rewrite');
        assert.deepStrictEqual(readFileSync(file), before, 'a read failure must preserve the exact original bytes');
        return 'E';
      });
      const results = await Promise.allSettled([assert.rejects(failed, { message: 'Cannot read the saved secret store.' }), queued]);
      for (const result of results) if (result.status === 'rejected') throw result.reason;
      assert.strictEqual(inject, false, 'the injected read fault fired');
      assert.strictEqual(produced, false, 'a failed read must not produce a new value');
      assert.strictEqual(writes, 1, 'only the queued save writes');
      assert.deepStrictEqual(JSON.parse(readFileSync(file, 'utf8')), { ...neighbours, 'db:e': 'E' });
    } finally { fs.readFileSync = readFileSync; fs.writeFileSync = writeFileSync; }
    for (const invalid of ['synthetic malformed content', '[1]', 'null'].map(s => Buffer.from(s))) {
      fs.writeFileSync(file, invalid);
      assert.strictEqual(sf.get('db:a'), undefined, 'an invalid file reads as empty');
      await assert.rejects(sf.put('db:e', async () => 'E'), { message: 'Cannot read the saved secret store.' });
      assert.deepStrictEqual(fs.readFileSync(file), invalid, 'an invalid file is not replaced');
    }
    const invalidUtf8 = Buffer.concat([Buffer.from('{"db:a":"'), Buffer.from([0xff]), Buffer.from('"}')]);
    fs.writeFileSync(file, invalidUtf8);
    assert.strictEqual(sf.get('db:a'), '\ufffd', 'lookups keep their existing decoding');
    await assert.rejects(sf.put('db:e', async () => 'E'), { message: 'Cannot read the saved secret store.' });
    assert.deepStrictEqual(fs.readFileSync(file), invalidUtf8, 'a save must not silently replace invalid UTF-8 bytes');
    const firstFile = path.join(dir, 'none.json'), first = db.createSecretFile(firstFile);
    assert.strictEqual(first.get('k'), undefined, 'no file yet');
    await first.put('k', async () => 'v');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(firstFile, 'utf8')), { k: 'v' });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  console.log('db conn tests passed');
})().catch(e => { console.error(e); process.exit(1); });
