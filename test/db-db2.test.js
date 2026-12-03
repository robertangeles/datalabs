// run: node test/db-db2.test.js — the live Db2 reader (db-db2.js) against a stand-in connection: what it reads from catalog rows, what it reports as not imported (the exact warnings), that every statement it sends is a read-only
// catalog query with the schema names as parameters, and that the password never leaves it in an error. (Against a real server: test/db2.live.engine.js. The driver itself is not needed here: the reader takes its connection from db.js.)
const assert = require('assert');
const fx = require('./fixtures'), db = require('../db.js');

const sent = [];
const reader = (rows, { fail = [], plain = false, closed = { n: 0 } } = {}) => require('../db-db2.js')({
  LIMITS: db.LIMITS, rowsCapError: () => new Error('cap'), tablesCapError: () => new Error('tables cap'), tagPlain: (e) => e, plainWarning: () => 'PLAIN', redact: db.redact, scrub: db.scrub,
  skipped: (n, what) => (n ? [`${n} ${what} not imported.`] : []), riWord: db.riWord, riActions: (d, u) => ({ ...(d ? { onDelete: d } : {}), ...(u ? { onUpdate: u } : {}) }), versionNotice: db.versionNotice,
  open: async () => ({ plain, conn: {
    async rows(sql, params, verbatim) {
      assert.deepStrictEqual(verbatim, ['REMARKS', 'DFLT', 'GENTEXT', 'X', 'TEXT'], 'the free-text columns are kept as stored');
      assert.ok(/^\s*SELECT\b/i.test(sql) && /\bFOR READ ONLY WITH UR\s*$/.test(sql), `not a read-only catalog query: ${sql}`);
      assert.ok(!/;/.test(sql), 'one statement');
      fx.assertReadOnlySql(sql.replace(/\bFOR READ ONLY WITH UR\b/, ''));
      assert.ok(!/MYSCHEMA|OTHER/.test(sql), 'the schema names travel as parameters, never in the text');
      assert.strictEqual((sql.match(/\?/g) || []).length, params.length, `one parameter per marker: ${sql}`);
      sent.push({ sql, params });
      const f = fail.find(([re]) => re.test(sql)); if (f) throw f[1];
      const hit = Object.entries(rows).find(([re]) => new RegExp(re).test(sql));
      return hit ? hit[1] : [];
    },
    async close() { closed.n++; },
  } }),
});
const cfg = (extra = {}) => db.parseConn({ kind: 'db2', host: '127.0.0.1', user: 'u', password: 'pw-secret-9', database: 'TESTDB', schema: 'MYSCHEMA', ...extra });

const S = 'MYSCHEMA';
const col = (tab, name, type, o = {}) => ({ TABSCHEMA: S, TABNAME: tab, COLNAME: name, TYPESCHEMA: 'SYSIBM', TYPENAME: type, LENGTH: 4, SCALE: 0, NULLS: 'Y', DFLT: null, IDENTITY: 'N', GENERATED: ' ', GENTEXT: null, REMARKS: null, CODEPAGE: 1208, TYPESTRINGUNITS: null, STRINGUNITSLENGTH: null, HIDDEN: ' ', ...o });
const base = (over = {}) => ({
  'SERVICE_LEVEL': [{ V: 'DB2 v12.1.5.0' }],
  'FROM SYSCAT.TABLES': [
    { TABSCHEMA: S, TABNAME: 'CUSTOMER', TYPE: 'T', TABLEORG: 'R', REMARKS: 'Who buys' }, { TABSCHEMA: S, TABNAME: 'ORDERS', TYPE: 'T', TABLEORG: 'R', REMARKS: null },
    { TABSCHEMA: S, TABNAME: 'MQT1', TYPE: 'S', TABLEORG: 'R', REMARKS: null }, { TABSCHEMA: S, TABNAME: 'AL', TYPE: 'A', TABLEORG: 'R', REMARKS: null }, { TABSCHEMA: S, TABNAME: 'COLUMNAR', TYPE: 'T', TABLEORG: 'C', REMARKS: null },
  ],
  'FROM SYSCAT.COLUMNS': [
    col('CUSTOMER', 'ID', 'INTEGER', { NULLS: 'N', IDENTITY: 'Y', GENERATED: 'A' }), col('CUSTOMER', 'NAME', 'VARCHAR', { LENGTH: 50, REMARKS: 'Full name', NULLS: 'N' }),
    col('CUSTOMER', 'BALANCE', 'DECIMAL', { LENGTH: 10, SCALE: 2, DFLT: '0' }), col('CUSTOMER', 'SEEN', 'TIMESTAMP', { LENGTH: 10, SCALE: 6, DFLT: 'CURRENT TIMESTAMP' }),
    col('CUSTOMER', 'RAWBITS', 'VARCHAR', { LENGTH: 16, CODEPAGE: 0 }), col('CUSTOMER', 'WIDE', 'VARCHAR', { LENGTH: 200, TYPESTRINGUNITS: 'CODEUNITS32', STRINGUNITSLENGTH: 50 }),
    col('CUSTOMER', 'MONEY', 'MONEYTYPE', { TYPESCHEMA: 'MYSCHEMA' }), col('CUSTOMER', 'TOTAL', 'INTEGER', { GENERATED: 'A', GENTEXT: 'A + B' }), col('CUSTOMER', 'AUTO2', 'INTEGER', { IDENTITY: 'Y', GENERATED: 'D' }),
    col('ORDERS', 'ID', 'BIGINT', { NULLS: 'N' }), col('ORDERS', 'CUST', 'INTEGER'), col('ORDERS', 'NOTE', 'CLOB', { LENGTH: 1048576 }), col('ORDERS', 'F', 'DECFLOAT', { LENGTH: 8 }),
    col('MQT1', 'X', 'INTEGER'), col('COLUMNAR', 'X', 'INTEGER'),
  ],
  'FROM SYSCAT.KEYCOLUSE': [
    { TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'SQL1', COLNAME: 'ID', COLSEQ: 1 }, { TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'UQ_NAME', COLNAME: 'NAME', COLSEQ: 1 },
    { TABSCHEMA: S, TABNAME: 'ORDERS', CONSTNAME: 'PK_O', COLNAME: 'ID', COLSEQ: 1 }, { TABSCHEMA: S, TABNAME: 'ORDERS', CONSTNAME: 'FK_C', COLNAME: 'CUST', COLSEQ: 1 },
  ],
  'FROM SYSCAT.REFERENCES': [{ TABSCHEMA: S, TABNAME: 'ORDERS', CONSTNAME: 'FK_C', REFKEYNAME: 'SQL1', REFTABSCHEMA: S, REFTABNAME: 'CUSTOMER', DELETERULE: 'C', UPDATERULE: 'A' }],
  'FROM SYSCAT.TABCONST': [
    { TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'SQL1', TYPE: 'P', ENFORCED: 'Y' }, { TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'UQ_NAME', TYPE: 'U', ENFORCED: 'Y' },
    { TABSCHEMA: S, TABNAME: 'ORDERS', CONSTNAME: 'PK_O', TYPE: 'P', ENFORCED: 'Y' }, { TABSCHEMA: S, TABNAME: 'ORDERS', CONSTNAME: 'FK_C', TYPE: 'F', ENFORCED: 'N' },
    { TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'CK_BAL', TYPE: 'K', ENFORCED: 'Y' },
  ],
  'FROM SYSCAT.CHECKS': [{ TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'CK_BAL', X: 'BALANCE >= 0' }, { TABSCHEMA: S, TABNAME: 'CUSTOMER', CONSTNAME: 'NOT_A_CHECK', X: 'ignored' }],
  'FROM SYSCAT.INDEXCOLUSE': [
    { INDSCHEMA: S, INDNAME: 'IX_NAME', COLNAME: 'NAME', COLSEQ: 1, COLORDER: 'A' }, { INDSCHEMA: S, INDNAME: 'IX_DESC', COLNAME: 'SEEN', COLSEQ: 1, COLORDER: 'D' },
    { INDSCHEMA: S, INDNAME: 'IX_O', COLNAME: 'CUST', COLSEQ: 1, COLORDER: 'A' }, { INDSCHEMA: S, INDNAME: 'IX_O', COLNAME: 'ID', COLSEQ: 2, COLORDER: 'A' },
  ],
  'FROM SYSCAT.INDEXES': [
    { INDSCHEMA: S, INDNAME: 'SQLPK', TABSCHEMA: S, TABNAME: 'CUSTOMER', UNIQUERULE: 'P', INDEXTYPE: 'REG', SYSTEM_REQUIRED: 1 }, { INDSCHEMA: S, INDNAME: 'IX_NAME', TABSCHEMA: S, TABNAME: 'CUSTOMER', UNIQUERULE: 'D', INDEXTYPE: 'REG', SYSTEM_REQUIRED: 0 },
    { INDSCHEMA: S, INDNAME: 'IX_DESC', TABSCHEMA: S, TABNAME: 'CUSTOMER', UNIQUERULE: 'D', INDEXTYPE: 'REG', SYSTEM_REQUIRED: 0 }, { INDSCHEMA: S, INDNAME: 'IX_O', TABSCHEMA: S, TABNAME: 'ORDERS', UNIQUERULE: 'U', INDEXTYPE: 'REG', SYSTEM_REQUIRED: 0 },
  ],
  'FROM SYSCAT.VIEWS': [{ VIEWSCHEMA: S, VIEWNAME: 'V1', TEXT: 'CREATE VIEW MYSCHEMA.V1 (A, B) AS SELECT ID, NAME FROM MYSCHEMA.CUSTOMER' }, { VIEWSCHEMA: S, VIEWNAME: 'V2', TEXT: 'something else' }],
  'FROM SYSCAT.TABDEP': [{ TABSCHEMA: S, TABNAME: 'V1', BSCHEMA: S, BNAME: 'CUSTOMER' }],
  'FROM SYSCAT.SEQUENCES': [{ SEQSCHEMA: S, SEQNAME: 'S1' }],
  'FROM SYSCAT.TRIGGERS': [{ TRIGSCHEMA: S, TRIGNAME: 'TG1', TABSCHEMA: S, TABNAME: 'ORDERS' }],
  ...over,
});

(async () => {
  // ---- parseConn / connKey
  assert.strictEqual(cfg().kind, 'db2'); assert.strictEqual(cfg().port, 50000); assert.strictEqual(cfg().schema, 'MYSCHEMA');
  assert.strictEqual(db.parseConn({ kind: 'db2', host: 'h', user: 'u', database: 'D' }).schema, '', 'no schema given: the login\'s own, resolved by the reader');
  assert.throws(() => db.parseConn({ kind: 'db2', host: 'h', user: 'u' }), /database name is required/);
  assert.throws(() => db.parseConn({ kind: 'db2', host: 'h', user: 'u', database: 'a b;drop' }), /unexpected characters/);
  assert.throws(() => db.parseConn({ kind: 'db2', host: 'h', user: 'u', database: 'D', ssl: true, sslInsecure: true }), /always verify/);
  assert.strictEqual(db.connKey(cfg()), 'db:db2:["u","127.0.0.1",50000,"TESTDB"]');
  assert.notStrictEqual(db.connKey(cfg()), db.connKey(cfg({ user: 'u","127.0.0.1' })), 'no value can be read as another field');
  assert.deepStrictEqual(db.versionNotice('db2', 'DB2 v12.1.5.0'), []); assert.match(db.versionNotice('db2', 'DB2 v11.5.9.0')[0], /not verified/);
  assert.strictEqual(db.tlsPlan(cfg({ host: 'db.example.com' })), 'verified', 'a remote Db2 never gets a plain password without the explicit choice');
  assert.strictEqual(db.tlsPlan(cfg()), 'off');

  // ---- what is read
  const closed = { n: 0 }, { schema, warnings } = await reader(base(), { closed }).introspect(cfg());
  fx.assertNeutralSchema(schema); assert.strictEqual(closed.n, 1, 'the connection is closed');
  assert.deepStrictEqual(schema.tables.map(t => t.name), ['CUSTOMER', 'ORDERS', 'COLUMNAR'], 'ordinary tables only (the MQT and the alias are counted, not imported)');
  const cust = schema.tables[0], ord = schema.tables[1];
  assert.deepStrictEqual(cust.columns.map(c => [c.name, c.type, c.nullable, c.ai, c.def]), [
    ['ID', 'INTEGER', false, true, undefined], ['NAME', 'VARCHAR(50)', false, false, undefined], ['BALANCE', 'DECIMAL(10,2)', true, false, '0'], ['SEEN', 'TIMESTAMP(6)', true, false, 'CURRENT TIMESTAMP'],
    ['RAWBITS', 'VARCHAR(16) FOR BIT DATA', true, false, undefined], ['WIDE', 'VARCHAR(50 CODEUNITS32)', true, false, undefined], ['MONEY', 'MYSCHEMA.MONEYTYPE', true, false, undefined],
    ['TOTAL', 'INTEGER', true, false, undefined], ['AUTO2', 'INTEGER', true, false, undefined]]);
  assert.deepStrictEqual(ord.columns.map(c => c.type), ['BIGINT', 'INTEGER', 'CLOB(1048576)', 'DECFLOAT(16)']);
  assert.strictEqual(cust.comment, 'Who buys'); assert.strictEqual(cust.columns[1].comment, 'Full name');
  assert.deepStrictEqual([cust.pk, cust.pkName, cust.uniques, ord.pk], [['ID'], 'SQL1', [{ name: 'UQ_NAME', cols: ['NAME'] }], ['ID']]);
  assert.deepStrictEqual(ord.fks, [{ name: 'FK_C', cols: ['CUST'], refTable: 'CUSTOMER', refCols: ['ID'], onDelete: 'CASCADE' }]);
  assert.deepStrictEqual(cust.checks, [{ name: 'CK_BAL', x: 'BALANCE >= 0' }]);
  assert.deepStrictEqual(cust.indexes, [{ name: 'IX_NAME', cols: ['NAME'], unique: false }], 'the key\'s own index and the descending one are not imported as indexes');
  assert.deepStrictEqual(ord.indexes, [{ name: 'IX_O', cols: ['CUST', 'ID'], unique: true }]);
  assert.deepStrictEqual(schema.views, [{ name: 'V1', sql: 'SELECT ID, NAME FROM MYSCHEMA.CUSTOMER', deps: ['CUSTOMER'] }]);
  for (const w of ['1 materialized query table(s) not imported.', '1 alias(es) not imported.', '1 column-organized table(s) imported as ordinary tables (the organization is not modelled).',
    'Generated column CUSTOMER.TOTAL: imported as a plain column.', 'Column CUSTOMER.AUTO2: GENERATED BY DEFAULT AS IDENTITY not imported as such (imported as a plain column).',
    'Foreign key FK_C on ORDERS: NOT ENFORCED not imported (the relationship is imported as an enforced key).', 'Index IX_DESC on CUSTOMER (descending) is not imported.', 'View V2: its text could not be read; skipped.',
    '1 sequence(s) (a default that reads one is kept as text) not imported.', '1 trigger(s) (a value a trigger assigns is not a default) not imported.']) assert.ok(warnings.includes(w), `missing: ${w}\n${warnings.join('\n')}`);
  assert.ok(!warnings.some(x => /not verified/.test(x)), 'Db2 12.1.5 is the verified server');
  assert.ok(cust.unread.some(u => /GENERATED BY DEFAULT AS IDENTITY/.test(u.text)) && ord.unread.some(u => /trigger TG1/.test(u.text)));
  assert.ok(sent.every(s => s.params.every(p => p === S)) && sent.every(s => s.params.length === 1 || /CURRENT SCHEMA|ENV_INST_INFO/.test(s.sql)), 'the schema is the only parameter');

  // ---- several schemas, the default schema, a server that is not the verified one, a plain connection, the schema list
  sent.length = 0; const multi = await reader(base({ 'SERVICE_LEVEL': [{ V: 'DB2 v11.5.9.0' }] }), { plain: true }).introspect(cfg(), { schemas: [S, 'OTHER'] });
  assert.deepStrictEqual(sent.find(s => /SYSCAT\.TABLES/.test(s.sql)).params, [S, 'OTHER']); assert.ok(multi.schema.tables.every(t => t.schema === S), 'tables carry their schema when several are read');
  assert.match(multi.warnings[0], /Server Db2 11\.5\.9\.0 was not verified/); assert.ok(multi.warnings.includes('PLAIN'));
  sent.length = 0; await reader(base({ 'CURRENT SCHEMA': [{ S: 'DB2INST1   ' }] })).introspect(cfg({ schema: '' })); assert.deepStrictEqual(sent.find(s => /SYSCAT\.TABLES/.test(s.sql)).params, ['DB2INST1'], 'the login\'s own schema when none is given');
  const ls = await reader({ 'SYSCAT.SCHEMATA': [{ SCHEMANAME: 'APP' }, { SCHEMANAME: 'DB2INST1' }] }, { plain: true }).listSchemas(cfg()); assert.deepStrictEqual(ls, { schemas: ['APP', 'DB2INST1'], warnings: ['PLAIN'] });
  const noVersion = await reader(base(), { fail: [[/ENV_INST_INFO/, new Error('SQL0551N not authorized')]] }).introspect(cfg()); assert.ok(!noVersion.warnings.some(x => /not verified/.test(x)), 'no version, no note');

  // ---- a failure never carries the password out, and the connection still closes
  const c2 = { n: 0 }; await assert.rejects(reader(base(), { closed: c2, fail: [[/SYSCAT\.COLUMNS/, new Error('boom with pw-secret-9 inside')]] }).introspect(cfg()), e => !/pw-secret-9/.test(e.message + e.stack) && /boom with \*\*\* inside/.test(e.message));
  assert.strictEqual(c2.n, 1);

  // ---- db.js's own connection (db.openDb2) over a stand-in driver: padding, row cap, LOB text, the stalled-handshake message, the password out of errors
  const real = require.resolve('@justybase/db2'), calls = [];
  const col = (name, sqlType) => ({ name, sqlType });
  const fake = (rowsOut, { fail } = {}) => { require.cache[real] = { id: real, filename: real, loaded: true, exports: {
    newConfig: () => ({}),
    Db2Connection: { connect: async c => { calls.push(c); if (fail) throw fail; return { close: async () => { calls.push('closed'); }, async *queryStreamWithParams(sql, params, o) { calls.push({ sql, params, o }); yield* rowsOut; } }; } },
  } }; };
  const c1 = db.parseConn({ kind: 'db2', host: '127.0.0.1', user: 'u', password: 'pw-secret-9', database: 'TESTDB' });
  fake([{ columns: [col('S', 448), col('N', 448), col('K', 453), col('T', 408)], values: ['ARCH_T  ', 'a name  ', null, { stream: async function* () { yield 'CREATE VIEW '; yield 'x'; } }] }]);
  const { conn, plain } = await db.openDb2(c1); const got = await conn.rows('SELECT 1', ['p'], ['N']); await conn.close();
  assert.deepStrictEqual(got, [{ S: 'ARCH_T', N: 'a name  ', K: null, T: 'CREATE VIEW x' }], 'a name loses the catalog\'s blank padding; a column named as free text keeps its text exactly; a CLOB stream is read');
  assert.deepStrictEqual([calls[0].useSsl, calls[0].host, calls[0].database, calls[0].password, plain, calls[1].params, calls[1].o.timeoutMs, calls[2]], [false, '127.0.0.1', 'TESTDB', 'pw-secret-9', undefined, ['p'], 30000, 'closed']);
  const lim = db.LIMITS.rows; db.LIMITS.rows = 2; fake([1, 2, 3].map(i => ({ columns: [col('A', 496)], values: [i] })));
  await assert.rejects((await db.openDb2(c1)).conn.rows('SELECT 1'), /returned more than 2 rows/); db.LIMITS.rows = lim;
  fake([], { fail: new Error('the server said pw-secret-9') }); await assert.rejects(db.openDb2(c1), e => !/pw-secret-9/.test(e.message) && /\*\*\*/.test(e.message));
  fake([], { fail: new Error('DB2 TLS handshake timed out after 10000 ms') });
  await assert.rejects(db.openDb2(db.parseConn({ kind: 'db2', host: 'db.example.com', user: 'u', database: 'D' })), /did not complete a TLS handshake: it probably does not offer TLS.*Tick "No encryption"/s);
  assert.ok(db.db2NoTls(new Error('DB2 TLS handshake timed out after 10000 ms')) && !db.db2NoTls(new Error('self-signed certificate')) && !db.db2NoTls(new Error('DB2 authentication failed (SECCHKCD=15)')));
  fake([], { fail: new Error('DB2 TLS handshake timed out after 10000 ms') }); calls.length = 0;
  await assert.rejects(db.openDb2(db.parseConn({ kind: 'db2', host: 'db.example.com', user: 'u', database: 'D', plain: true })), /\(The connection to db\.example\.com was not encrypted/); assert.strictEqual(calls.length, 1, 'with No encryption ticked one plain connection is tried (and noted), never a TLS retry');
  delete require.cache[real];
  // ---- Compare reads Db2's spellings as the model's: its special registers have a space, and a LOB's size is stored in bytes (both found by the real server's round trip)
  const CMP = require('../compare.js'), D = require('../ddl.js');
  for (const [a, b] of [['CURRENT TIMESTAMP', 'CURRENT_TIMESTAMP'], ['CURRENT TIMESTAMP', 'now()'], ['CURRENT DATE', 'CURRENT_DATE'], ['CURRENT TIME', 'current_time']]) assert.strictEqual(CMP.normDef(a), CMP.normDef(b), `${a} = ${b}`);
  assert.notStrictEqual(CMP.normDef('CURRENT DATE'), CMP.normDef('CURRENT_TIMESTAMP'));
  for (const [a, b] of [['CLOB(1M)', 'CLOB(1048576)'], ['BLOB(2K)', 'blob(2048)'], ['DBCLOB(1G)', 'DBCLOB(1073741824)']]) assert.strictEqual(D.canon(a), D.canon(b), `${a} = ${b}`);
  assert.notStrictEqual(D.canon('CLOB(1M)'), D.canon('CLOB(1K)'));
  console.log('db-db2 ok');
})().catch(e => { console.error(e); process.exit(1); });
