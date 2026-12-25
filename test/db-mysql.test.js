// run: node test/db-mysql.test.js — the live MySQL / MariaDB importer (db.introspectMysql) against a fake connection: what it reads, what it records as unread, and that only "this server has no such
// table or column" means a feature is absent: a dead connection or a missing privilege is an error, never a quiet "no invisible indexes". (Against real servers: test/mysql.engine.js.)
const assert = require('assert');
const db = require('../db.js'), { assertReadOnlySql } = require('./fixtures');

// The importer opens its own connection through mysql2: the fake takes that module's place for this run. `fail` maps a regex of the SQL to the error it raises.
const real = require.resolve('mysql2/promise');
let fake;
const sqlErr = (errno, code, message) => Object.assign(new Error(message), { errno, code });
const install = (rows, fail = []) => {
  const calls = [];
  fake = { createConnection: async () => ({
    query: async (q) => {
      const sql = typeof q === 'string' ? q : q.sql; assertReadOnlySql(sql); calls.push(sql); // (every statement of every test)
      const f = fail.find(([re]) => re.test(sql)); if (f) throw f[1];
      const hit = Object.entries(rows).find(([re]) => new RegExp(re).test(sql));
      return [hit ? hit[1] : []];
    },
    end: async () => {},
  }) };
  require.cache[real] = { id: real, filename: real, loaded: true, exports: fake };
  return calls;
};
const conn = db.parseConn({ kind: 'mysql', host: '127.0.0.1', port: 3306, user: 'u', database: 'd' });
const col = (t, name, type, o = {}) => ({ t, name, type, nullable: 'YES', def: null, extra: '', comment: '', coll: null, ...o });
const base = (over = {}) => ({
  'SCHEMATA': [{ c: 'utf8mb4_0900_ai_ci' }],
  'TABLE_COMMENT': [{ name: 'a', comment: '', engine: 'InnoDB', coll: 'utf8mb4_0900_ai_ci' }, { name: 'm', comment: '', engine: 'MyISAM', coll: 'latin1_swedish_ci' }],
  'FROM information_schema.COLUMNS': [col('a', 'id', 'int', { nullable: 'NO' }), col('a', 'x', 'int'), col('a', 'g', 'int', { extra: 'VIRTUAL GENERATED' }), col('a', 'ts', 'timestamp', { extra: 'DEFAULT_GENERATED on update CURRENT_TIMESTAMP', def: 'CURRENT_TIMESTAMP' }),
    col('a', 's', 'varchar(20)', { coll: 'latin1_swedish_ci' }), col('m', 'id', 'int', { nullable: 'NO' })],
  'IS_VISIBLE': [{ t: 'a', name: 'ix_hidden' }],
  'SEQ_IN_INDEX': [
    { t: 'a', name: 'PRIMARY', nu: 0, seq: 1, col: 'id', sub: null, kind: 'BTREE', dir: 'A' }, { t: 'a', name: 'ix_x', nu: 1, seq: 1, col: 'x', sub: null, kind: 'BTREE', dir: 'A' },
    { t: 'a', name: 'ix_hidden', nu: 1, seq: 1, col: 'ts', sub: null, kind: 'BTREE', dir: 'A' }, { t: 'a', name: 'ix_desc', nu: 1, seq: 1, col: 'x', sub: null, kind: 'BTREE', dir: 'D' },
    { t: 'a', name: 'ix_pre', nu: 1, seq: 1, col: 's', sub: 5, kind: 'BTREE', dir: 'A' }, { t: 'a', name: 'ft', nu: 1, seq: 1, col: 's', sub: null, kind: 'FULLTEXT', dir: null }],
  'information_schema.PARTITIONS': [{ t: 'a', n: 3 }],
  ...over,
});
const read = async (rows, fail) => { install(rows, fail); try { return await db.introspectMysql(conn); } finally { delete require.cache[real]; } };

(async () => {
  // ---- what is read, and what is kept as unread
  const { assertNeutralSchema } = require('./fixtures');
  const r = await read(base()), A =r.schema.tables.find(t => t.name === 'a'), M = r.schema.tables.find(t => t.name === 'm');
  assertNeutralSchema(r.schema);
  assert.deepStrictEqual(A.indexes.map(i => i.name), ['ix_x', 'ix_hidden']);
  assert.strictEqual(A.indexes.find(i => i.name === 'ix_hidden').hidden, 'INVISIBLE', 'an INVISIBLE index is read as an index, and the schema says it is hidden (a rebuild writes the keyword again)');
  assert.strictEqual(A.indexes.find(i => i.name === 'ix_x').hidden, undefined);
  assert.deepStrictEqual(A.unread.map(u => u.text), ['generated column g (its expression)', 'ON UPDATE CURRENT_TIMESTAMP of column ts', 'collation latin1_swedish_ci of column s', 'index ix_desc (descending)', 'index ix_pre (prefix)', 'index ft (FULLTEXT)', 'partitioning (3 partition(s))']);
  assert.deepStrictEqual(A.unread.filter(u => u.index).map(u => u.index), ['ix_desc', 'ix_pre', 'ft'], 'an index the importer skips is named, so a script cannot create another of that name');
  assert.strictEqual(A.engine, undefined, 'InnoDB is the default and is not recorded'); assert.strictEqual(M.engine, 'MyISAM'); assert.deepStrictEqual(M.unread.map(u => u.text), ['collation latin1_swedish_ci of the table and its columns']);
  assert.ok(r.warnings.includes('Index ix_desc on a (descending) is not imported.') && r.warnings.includes('Index ix_hidden on a: INVISIBLE not imported.') && r.warnings.includes('Generated column a.g: imported as a plain column.'), r.warnings.join('\n'));
  assert.ok(r.warnings.some(w => /^1 MyISAM table\(s\) \(m\)/.test(w)) && r.warnings.includes('1 partitioned table(s) are imported as plain tables; their partitioning and 3 partition(s) are not imported.'), r.warnings.join('\n'));

  // ---- triggers and CHECK constraints belong to a table that a script may rebuild: each is kept on its table with its definition (the count in the warnings stays); a server without the view has none
  const own = x => x.schema.tables.find(t => t.name === 'a').unread.map(u => u.text).filter(s => /^(CHECK|trigger)/.test(s));
  const withTc = { 'information_schema.TRIGGERS': [{ t: 'a', name: 'trg', timing: 'BEFORE', ev: 'INSERT', body: 'SET NEW.x = 1' }, { t: 'gone', name: 'trg2', timing: 'AFTER', ev: 'DELETE', body: 'x' }], 'information_schema.CHECK_CONSTRAINTS': [{ t: 'a', name: 'ck', body: '(`x` > 0)' }] };
  const tcr = await read(base(withTc)); assertNeutralSchema(tcr.schema);
  assert.deepStrictEqual(own(tcr), ['CHECK constraint ck: (`x` > 0)', 'trigger trg (BEFORE INSERT): SET NEW.x = 1']);
  assert.ok(tcr.warnings.includes('1 CHECK constraint(s) not imported.') && tcr.warnings.includes('2 trigger(s) not imported.'), tcr.warnings.join('\n'));
  assert.deepStrictEqual(own(await read(base(withTc), [[/information_schema\.CHECK_CONSTRAINTS/, sqlErr(1109, 'ER_UNKNOWN_TABLE', "Unknown table 'CHECK_CONSTRAINTS' in information_schema")]])), ['trigger trg (BEFORE INSERT): SET NEW.x = 1'], 'no CHECK view (MySQL before 8.0.16): no CHECKs');
  await assert.rejects(read(base(withTc), [[/information_schema\.CHECK_CONSTRAINTS/, sqlErr(1142, 'ER_TABLEACCESS_DENIED_ERROR', 'SELECT command denied')]]), err => err.errno === 1142, 'a privilege problem is an error, not "no CHECKs"');

  // ---- whether the server accepts a foreign key on a non-unique key (8.0, MariaDB, or 8.4 with restrict_fk_on_non_standard_key=OFF): the schema says so, and a server that cannot tell is the strict one
  const fkAny = async (rows, fail) => (await read(base(rows), fail)).schema.has.fkAnyKey;
  assert.strictEqual(await fkAny({ 'restrict_fk_on_non_standard_key': [{ r: 1 }] }), undefined); assert.strictEqual(await fkAny({ 'restrict_fk_on_non_standard_key': [{ r: 'ON' }] }), undefined);
  assert.strictEqual(await fkAny({ 'restrict_fk_on_non_standard_key': [{ r: 0 }] }), true); assert.strictEqual(await fkAny({}), undefined);
  assert.strictEqual(await fkAny({}, [[/restrict_fk_on_non_standard_key/, sqlErr(1193, 'ER_UNKNOWN_SYSTEM_VARIABLE', "Unknown system variable 'restrict_fk_on_non_standard_key'")]]), true, 'no such variable: the server accepts it');
  await assert.rejects(read(base(), [[/restrict_fk_on_non_standard_key/, sqlErr(-1, 'PROTOCOL_CONNECTION_LOST', 'Connection lost')]]), err => err.code === 'PROTOCOL_CONNECTION_LOST');

  // ---- defaults: an expression default is wrapped in its own parentheses, but `(a)+(b)` is not wrapped by its first and last
  const def = async (v, extra = 'DEFAULT_GENERATED', type = 'int') => (await read(base({ 'FROM information_schema.COLUMNS': [col('a', 'c', type, { def: v, extra })] }))).schema.tables.find(t => t.name === 'a').columns[0].def;
  assert.strictEqual(await def('(a)+(b)'), '((a)+(b))');
  assert.strictEqual(await def('uuid()'), '(uuid())');
  assert.strictEqual(await def('(a+b)'), '(a+b)', 'already wrapped');
  assert.strictEqual(await def('((a)+(b))'), '((a)+(b))');
  assert.strictEqual(await def("(')')"), "(')')", 'a parenthesis inside text does not count');
  assert.strictEqual(await def('5', ''), '5'); assert.strictEqual(await def("it's", '', 'varchar(9)'), "'it''s'");

  // ---- an absent feature is not an error: servers before 8.0 have no IS_VISIBLE (1054), and MariaDB has IGNORED instead
  const noVis = [/IS_VISIBLE/, sqlErr(1054, 'ER_BAD_FIELD_ERROR', "Unknown column 'IS_VISIBLE' in 'where clause'")];
  let x = await read(base({ 'IGNORED': [{ t: 'a', name: 'ix_x' }] }), [noVis]);
  assert.strictEqual(x.schema.tables[0].indexes.find(i => i.name === 'ix_x').hidden, 'IGNORED', 'MariaDB: an ignored index'); assert.ok(x.warnings.includes('Index ix_x on a: IGNORED not imported.'));
  x = await read(base(), [noVis, [/IGNORED/, sqlErr(1054, 'ER_BAD_FIELD_ERROR', "Unknown column 'IGNORED'")]]);
  assert.ok(x.schema.tables[0].indexes.every(i => !i.hidden) && !x.warnings.some(w => /INVISIBLE|IGNORED/.test(w)), 'a server with neither column has no hidden indexes');
  x = await read(base(), [[/information_schema\.PARTITIONS/, sqlErr(1109, 'ER_UNKNOWN_TABLE', "Unknown table 'PARTITIONS' in information_schema")], [/information_schema\.EVENTS/, sqlErr(1146, 'ER_NO_SUCH_TABLE', "Table doesn't exist")]]);
  assert.ok(!x.warnings.some(w => /partition/.test(w)), 'no partitions table: nothing to report');

  // ---- the server's version: verified servers (MySQL 8.0.16 and later in 8.0, 8.4, 9.x) say nothing; MariaDB, 5.7, 8.0.15 and the 8.1 to 8.3 innovation releases get ONE note at the top (db.js VERIFIED), and the rest of the import is the same
  const VER = 'MySQL 8.0, 8.4 and 9.x (8.0.46, 8.4.13 and 9.7.4 ran; other patch levels from 8.0.16 are inferred)', note = v => `Server ${v} was not verified (verified: ${VER}): the import may be incomplete.`;
  const baseWarnings = (await read(base({ 'SELECT VERSION': [{ v: '8.4.0' }] }))).warnings;
  for (const v of ['8.0.16', '8.0.46', '8.0.36-0ubuntu0.22.04.1', '8.4.0', '8.4.13', '9.1.0', '9.7.4']) assert.deepStrictEqual((await read(base({ 'SELECT VERSION': [{ v }] }))).warnings, baseWarnings, v + ': verified');
  for (const [raw, shown] of [['10.11.6-MariaDB-1:10.11.6+maria~ubu2204', 'MariaDB 10.11.6'], ['5.5.5-10.4.32-MariaDB', 'MariaDB 10.4.32'], ['5.7.44', 'MySQL 5.7.44'], ['8.0.15', 'MySQL 8.0.15'], ['8.1.0', 'MySQL 8.1.0'], ['8.3.0', 'MySQL 8.3.0'], ['10.0.0', 'MySQL 10.0.0']]) {
    const w = (await read(base({ 'SELECT VERSION': [{ v: raw }] }))).warnings;
    assert.deepStrictEqual(w, [note(shown), ...baseWarnings], raw + ': one note, at the top, the rest unchanged');
  }
  assert.strictEqual(db.VERIFIED.mysql.list, VER);

  // ---- anything else is an error that reaches the caller
  const lost =sqlErr(-1, 'PROTOCOL_CONNECTION_LOST', 'Connection lost: The server closed the connection.'), denied = sqlErr(1142, 'ER_TABLEACCESS_DENIED_ERROR', 'SELECT command denied to user');
  for (const [what, re] of [['the invisible-index query', /IS_VISIBLE/], ['the partitions query', /information_schema\.PARTITIONS/], ['a count of triggers', /information_schema\.TRIGGERS/], ['the default collation', /SCHEMATA/]])
    for (const e of [lost, denied]) await assert.rejects(read(base(), [[re, e]]), err => err === e, `${what}: ${e.code} is not "feature absent"`);
  // (MariaDB: IS_VISIBLE absent, then the IGNORED query dies: that is an error too, not "no hidden indexes")
  await assert.rejects(read(base(), [noVis, [/IGNORED/, lost]]), err => err === lost);
  // ---- the TLS policy (S1): a remote host, nothing ticked: TLS first (verified); a server without SSL stops the connection (an attacker can rewrite the unauthenticated answer too); only "No encryption" connects plain, with the notice
  const remote = o => db.parseConn({ kind: 'mysql', host: 'db.example.com', port: 3306, user: 'u', password: 'pw-secret-9', database: 'd', ...o });
  const opened = [], wrapped = (rows, failTls, failPlain) => { install(rows); const inner = fake.createConnection; fake.createConnection = async o => { opened.push(o.ssl); if (o.ssl && failTls) throw failTls; if (!o.ssl && failPlain) throw failPlain; return inner(o); }; };
  // Marker certificates: a verified connection must carry both stores, the default roots and the OS trust store.
  const nodeTls = require('node:tls'), realCAs = nodeTls.getCACertificates, verifiedSsl = { rejectUnauthorized: true, ca: ['default-ca', 'system-ca'], verifyIdentity: true };
  const noSsl = Object.assign(new Error('Server does not support secure connection'), { code: 'HANDSHAKE_NO_SSL_SUPPORT' });
  try {
    nodeTls.getCACertificates = type => [`${type}-ca`];
    opened.length = 0; wrapped(base(), noSsl);
    await assert.rejects(db.introspectMysql(remote({})), e => e.message === 'The server db.example.com does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)'); assert.deepStrictEqual(opened, [verifiedSsl], 'no plain connection after the refusal');
    opened.length = 0; const p = await db.introspectMysql(remote({ plain: true })); assert.deepStrictEqual(opened, [undefined], 'No encryption: one plain connection'); assert.strictEqual(p.warnings[0], db.plainWarning(remote({ plain: true })), 'the notice leads');
    // S2: an error after a plain connection carries the notice
    install(base(), [[/information_schema\.COLUMNS/, new Error('Query inactivity timeout')]]);
    await assert.rejects(db.introspectMysql(remote({ plain: true })), e => /^Query inactivity timeout \(The connection to db\.example\.com was not encrypted \(No encryption is ticked\)/.test(e.message) && e.message.endsWith('plain text.)'), 'a query error');
    wrapped(base(), null, Object.assign(new Error("Access denied for user 'u'"), { code: 'ER_ACCESS_DENIED_ERROR' })); await assert.rejects(db.introspectMysql(remote({ plain: true })), e => /^Access denied for user 'u' \(The connection to db\.example\.com was not encrypted/.test(e.message), 'a wrong password');
    await assert.rejects(read(base(), [[/information_schema\.COLUMNS/, new Error('boom')]]), e => e.message === 'boom', 'a local connection adds nothing');

    // ---- review t_8627bf15: a password login without TLS that mysql2 3.27 refuses (caching_sha2_password / sha256_password full login: the server's RSA key cannot be fetched safely) stays refused.
    // The message says what works, never the driver's advice to switch key retrieval on; one connection, nothing retried or changed; no plain-text notice (the login stopped before the password was sent).
    const driverText = plugin => `Server requested authentication using ${plugin}, which needs the server's RSA public key. Retrieving that key over a connection without TLS lets anyone on the network path substitute their own key and recover the password, so it is disabled by default. Connect over TLS (\`ssl\` option), provide the trusted key with the \`serverPublicKey\` option, or set \`allowPublicKeyRetrieval\` to \`true\` to accept this risk.`;
    const keyRefused = (plugin = 'caching_sha2_password') => Object.assign(new Error(driverText(plugin)), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED', fatal: true });
    const keyMsg = plugin => `This MySQL account uses ${plugin}, which needs TLS for a password login: without TLS the server's key cannot be trusted, so the login was stopped and the password was NOT sent in clear text. Select "Use TLS" and keep certificate verification enabled. The MySQL server must present a certificate that DataLabs can verify.`;
    const local = o => db.parseConn({ kind: 'mysql', host: '127.0.0.1', port: 3306, user: 'u', password: 'pw-secret-9', database: 'd', ...o });
    const seen = [], refuse = err => { install(base()); fake.createConnection = async o => { seen.push(o); throw err; }; };
    for (const [host, opts] of [['192.0.2.1', {}], ['2001:db8::1', {}], ['127.0.0.1', { ssl: true }], ['[::1]', { ssl: true }]]) {
      refuse(new Error('must not dial an IP when verified TLS is required'));
      await assert.rejects(db.introspectMysql(remote({ host, ...opts })), { code: 'MYSQL_TLS_IP_IDENTITY_UNAVAILABLE' });
      assert.deepStrictEqual(seen, [], 'IP identity unavailable: must not connect or retry');
    }
    for (const [what, cfg, plugin] of [['this computer', local({}), 'caching_sha2_password'], ['localhost', local({ host: 'localhost' }), 'caching_sha2_password'], ['a remote host, No encryption', remote({ plain: true }), 'caching_sha2_password'],
      ['sha256_password, No encryption', remote({ plain: true }), 'sha256_password']]) {
      seen.length = 0; refuse(keyRefused(plugin));
      await assert.rejects(db.introspectMysql(cfg), e => {
        assert.strictEqual(e.code, 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED', what + ': the code is kept');
        assert.ok(!/allowPublicKeyRetrieval|serverPublicKey|accept this risk/.test(e.message), what + ': not the driver advice'); assert.ok(!/crossed the network|pw-secret-9/.test(e.message), what + ': no plain-text notice, no password');
        assert.doesNotMatch(e.message, /skip certificate verification|mysql_native_password/i, what + ': no advice to weaken authentication');
        assert.match(e.message, /Use TLS.*certificate verification enabled.*certificate that DataLabs can verify/i, what + ': recommend verified TLS without promising OS trust-store support');
        assert.strictEqual(e.message, keyMsg(plugin), what);
        return true;
      }, what);
      assert.strictEqual(seen.length, 1, what + ': exactly one connection, no retry'); assert.strictEqual(seen[0].ssl, undefined, what + ': the connection the user chose (no TLS), nothing changed');
    }
    // (an unknown plugin name in the driver text: the account is still named after the 8.x default; a frozen driver error is not touched)
    seen.length = 0; refuse(Object.freeze(Object.assign(new Error('needs the key'), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' })));
    await assert.rejects(db.introspectMysql(local({})), e => e.message === keyMsg('caching_sha2_password') && e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED'); assert.strictEqual(seen.length, 1);
    // other plain failures keep the notice unchanged (S2 above), and TLS failures are not touched
    seen.length = 0; refuse(Object.assign(new Error("Access denied for user 'u'"), { code: 'ER_ACCESS_DENIED_ERROR' }));
    await assert.rejects(db.introspectMysql(remote({ plain: true })), e => e.message === `Access denied for user 'u' (${db.plainWarning(remote({ plain: true }))})`); assert.strictEqual(seen.length, 1);
    seen.length = 0; refuse(Object.assign(new Error('self-signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }));
    await assert.rejects(db.introspectMysql(remote({})), e => e.code === 'DEPTH_ZERO_SELF_SIGNED_CERT' && /DNS name.*certificate chain and trust/.test(e.message) && !/Skip certificate verification|No encryption/.test(e.message)); assert.deepStrictEqual(seen.map(o => o.ssl), [verifiedSsl], 'no plain retry after a TLS failure');
    seen.length = 0; await assert.rejects(db.introspectMysql(remote({ ssl: true })), e => e.code === 'DEPTH_ZERO_SELF_SIGNED_CERT'); assert.deepStrictEqual(seen.map(o => o.ssl), [verifiedSsl], 'Use TLS: verified, one connection');

    // ---- review t_8627bf15 A4: no connection ever asks for the server's key, whatever is ticked; the TLS options are the policy's (verified unless "Skip certificate verification" is ticked)
    for (const [what, cfg, ssl] of [['remote, nothing ticked', remote({}), verifiedSsl], ['Use TLS', remote({ ssl: true }), verifiedSsl],
      ['Use TLS, skip verification', remote({ ssl: true, sslInsecure: true }), { rejectUnauthorized: false }], ['No encryption', remote({ plain: true }), undefined], ['this computer', local({}), undefined],
      ['localhost, Use TLS', local({ host: 'localhost', ssl: true }), verifiedSsl], ['loopback IP, explicit skip', local({ ssl: true, sslInsecure: true }), { rejectUnauthorized: false }]]) {
      seen.length = 0; install(base()); const inner = fake.createConnection; fake.createConnection = async o => { seen.push(o); return inner(o); };
      await db.introspectMysql(cfg);
      assert.strictEqual(seen.length, 1, what + ': one connection'); assert.deepStrictEqual(seen[0].ssl, ssl, what + ': ssl');
      for (const k of ['allowPublicKeyRetrieval', 'serverPublicKey']) { assert.ok(!(k in seen[0]), `${what}: no ${k}`); assert.ok(!(seen[0].ssl && k in seen[0].ssl), `${what}: no ${k} in ssl`); }
    }
  } finally { nodeTls.getCACertificates = realCAs; delete require.cache[real]; }
  // ---- S3: a query returns at most db.LIMITS.rows rows, a run reads at most db.LIMITS.tables tables (the table query itself is limited to one more)
  const keep = { ...db.LIMITS };
  try {
    db.LIMITS.rows = 3; await assert.rejects(read(base({ 'FROM information_schema.COLUMNS': [1, 2, 3, 4].map(i => col('a', 'c' + i, 'int')) })), e => /^A catalog query returned more than 3 rows: this import reads at most that many per query\. Select fewer schemas/.test(e.message));
    db.LIMITS.rows = keep.rows; db.LIMITS.tables = 1; const calls2 = install(base()); await assert.rejects(db.introspectMysql(conn).finally(() => delete require.cache[real]), e => e.message === 'The selected schemas hold more than 1 tables: this import reads at most that many per run. Select fewer schemas and import in parts.');
    assert.ok(calls2.some(s => /FROM information_schema\.TABLES[^]*LIMIT 2$/.test(s)), 'the table query asks for one row more than the cap');
    db.LIMITS.tables = 2; assert.strictEqual((await read(base())).schema.tables.length, 2, 'exactly the cap is read');
  } finally { Object.assign(db.LIMITS, keep); }
  await require('./mysql-tls-handshake.js')();
  console.log('db mysql importer tests passed');
})().catch(e => { console.error(e); process.exit(1); });
