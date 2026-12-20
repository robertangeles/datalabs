// run: node test/db.tls.test.js — the TLS policy (security review L6, S1): a remote host gets TLS first (certificate verified) and, when the server offers none, the connection STOPS with an error that names the way out;
// a plain connection to a remote host happens only when "No encryption" is ticked, and its notice is then always returned; loopback stays plain; "Use TLS" requires it. Loopback only: a fake PostgreSQL server that records what the client opened with.
const assert = require('assert'), net = require('net');
const db = require('../db.js');

const conn = o => db.parseConn({ kind: 'postgres', host: '127.0.0.1', port: 5432, user: 'u', database: 'd', ...o });
(async () => {
  // ---- the plan
  for (const h of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]']) assert.strictEqual(db.tlsPlan(conn({ host: h })), 'off', h);
  for (const h of ['db.example.com', '10.0.0.5', '192.168.1.2', '0.0.0.0', 'localhost.example.com', '127.0.0.1.example.com']) assert.strictEqual(db.tlsPlan(conn({ host: h })), 'verified', h);
  assert.strictEqual(db.tlsPlan(conn({ host: 'db.example.com', ssl: true })), 'require'); assert.strictEqual(db.tlsPlan(conn({ host: '127.0.0.1', ssl: true })), 'require', 'asking for TLS is honoured on loopback too');
  assert.strictEqual(db.tlsPlan(conn({ host: 'db.example.com', plain: true })), 'off', 'no encryption is an explicit choice'); assert.strictEqual(db.tlsPlan(conn({ host: 'db.example.com', plain: true, ssl: true })), 'require', 'TLS wins over plain');
  assert.strictEqual(conn({ plain: true }).plain, true); assert.strictEqual(conn({}).plain, false); assert.strictEqual(conn({ plain: 'yes' }).plain, false);
  // ---- a remote host, nothing ticked: TLS first; a server without TLS STOPS the connection (no silent plain retry); only the explicit tick connects plain, and then the notice is always returned
  let calls = []; const open = (failWith) => async ssl => { calls.push(ssl); if (ssl && failWith) throw failWith; return { ssl }; };
  const noTls = e => /does not support SSL/.test(e.message), c = conn({ host: 'db.example.com' });
  let r = await db.openWithTls(c, open(), noTls); assert.deepStrictEqual(calls, [{ rejectUnauthorized: true }]); assert.ok(!r.plain, 'the server had TLS: nothing to warn about');
  calls = []; await assert.rejects(db.openWithTls(c, open(new Error('The server does not support SSL connections')), noTls), e => e.message === 'The server db.example.com does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)');
  assert.deepStrictEqual(calls, [{ rejectUnauthorized: true }], 'no plain connection was attempted after the refusal');
  calls = []; r = await db.openWithTls(conn({ host: 'db.example.com', plain: true }), open(new Error('The server does not support SSL connections')), noTls); assert.deepStrictEqual(calls, [false]); assert.strictEqual(r.plain, true, 'No encryption ticked: connects plain, with the notice');
  assert.ok(/not encrypted/i.test(db.plainWarning(c)) && db.plainWarning(c).includes('db.example.com'), db.plainWarning(c));
  calls = []; r = await db.openWithTls(conn({ host: '127.0.0.1', plain: true }), open(), noTls); assert.ok(!r.plain, 'this computer: no notice, whatever is ticked');
  // a failure of a plain connection keeps the notice (a wrong password or a timeout does not undo what crossed the network); the server refusing in the pre-login (EENCRYPT) sent nothing
  const lost = new Error('password authentication failed for user "u"'); await assert.rejects(db.openWithTls(conn({ host: 'db.example.com', plain: true }), async () => { throw lost; }, noTls), e => e.message.startsWith('password authentication failed') && e.message.endsWith(`(${db.plainWarning(conn({ host: 'db.example.com', plain: true }))})`));
  await assert.rejects(db.openWithTls(conn({ host: 'db.example.com', plain: true }), async () => { throw Object.assign(new Error('Server requires encryption'), { code: 'EENCRYPT' }); }, noTls), e => e.message === 'Server requires encryption');
  // (MySQL refusing to fetch the server key without TLS also stops the login before the password is sent: no notice; db-mysql.test.js has the message)
  await assert.rejects(db.openWithTls(conn({ host: 'db.example.com', plain: true }), async () => { throw Object.assign(new Error('needs TLS'), { code: 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' }); }, noTls), e => e.message === 'needs TLS');
  await assert.rejects(db.openWithTls(conn({ host: '127.0.0.1' }), async () => { throw new Error('refused'); }, noTls), e => e.message === 'refused');
  calls = []; await assert.rejects(db.openWithTls(c, open(Object.assign(new Error('self signed certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' })), noTls), /self signed certificate.*Skip certificate verification/s); assert.deepStrictEqual(calls, [{ rejectUnauthorized: true }], 'a certificate problem is never answered by dropping to plain text');
  calls = []; await db.openWithTls(conn({ host: 'db.example.com', ssl: true, sslInsecure: true }), open(), noTls); assert.deepStrictEqual(calls, [{ rejectUnauthorized: false }]);
  calls = []; await assert.rejects(db.openWithTls(conn({ host: 'db.example.com', ssl: true }), open(new Error('The server does not support SSL connections')), noTls), /does not support SSL/); assert.deepStrictEqual(calls, [{ rejectUnauthorized: true }], 'required TLS never falls back');
  calls = []; await db.openWithTls(conn({ host: '127.0.0.1' }), open(), noTls); assert.deepStrictEqual(calls, [false]); calls = []; await db.openWithTls(conn({ host: "db.example.com", plain: true }), open(), noTls); assert.deepStrictEqual(calls, [false]);

  // ---- the real client against a server that has no TLS (answers 'N' to SSLRequest, then refuses the login): what it opened with, in order
  const seen = []; const srv = net.createServer(s => { s.on('data', b => { if (b.length === 5 && b[0] === 88) return; /* Terminate */ const kind = b.length === 8 && b.readInt32BE(4) === 80877103 ? 'ssl' : 'startup'; seen.push(kind);
    if (kind === 'ssl') s.write('N'); else { const m = Buffer.from('SFATAL\0C28000\0Mfake: stop\0\0'); const h = Buffer.alloc(5); h.write('E'); h.writeInt32BE(m.length + 4, 1); s.end(Buffer.concat([h, m])); } }); s.on('error', () => {}); });
  await new Promise(res => srv.listen(0, '127.0.0.1', res)); const port = srv.address().port;
  const run = async o => { seen.length = 0; let err; try { await db.introspectPostgres(conn({ port, ...o })); } catch (e) { err = e.message; } return { seen: [...seen], err }; };
  let x = await run({ host: '127.0.0.1' }); assert.deepStrictEqual(x.seen, ['startup'], 'loopback: plain from the start'); assert.ok(/fake: stop/.test(x.err));
  x = await run({ host: '0.0.0.0' }); assert.deepStrictEqual(x.seen, ['ssl'], 'a remote host: TLS asked for, the server answers N: the connection stops, no plain startup is sent'); assert.ok(/^The server 0\.0\.0\.0 does not offer TLS: tick "No encryption"/.test(x.err), x.err);
  x = await run({ host: '0.0.0.0', ssl: true }); assert.deepStrictEqual(x.seen, ['ssl'], 'Use TLS: no plain connection afterwards'); assert.ok(/does not support SSL/i.test(x.err), x.err);
  x = await run({ host: '0.0.0.0', plain: true }); assert.deepStrictEqual(x.seen, ['startup'], 'No encryption: no TLS attempt'); assert.ok(/fake: stop/.test(x.err) && x.err.endsWith(`(${db.plainWarning(conn({ host: '0.0.0.0' }))})`), 'the error of a plain connection carries the notice: ' + x.err);
  srv.close();

  // ---- the warning: PostgreSQL/MySQL keep their text; SQL Server says what tedious really does (encrypt off announces "encryption not supported": the login is not TLS-protected either, TDS only scrambles the password)
  const old = h => `The connection to ${h} was not encrypted (No encryption is ticked): the password and the schema crossed the network in plain text.`;
  assert.strictEqual(db.plainWarning(conn({ host: 'db.example.com' })), old('db.example.com')); assert.strictEqual(db.plainWarning(conn({ kind: 'mysql', host: 'h' })), old('h')); assert.strictEqual(db.plainWarning(conn({ kind: 'oracle', host: 'h', database: 's' })), old('h'));
  const mw = db.plainWarning(conn({ kind: 'sqlserver', host: 'db.example.com' }));
  assert.ok(/not encrypted/.test(mw) && mw.includes('db.example.com') && /reversible/.test(mw) && /schema crossed the network in plain text/.test(mw) && !/password and the schema/.test(mw) && !/still encrypted/i.test(mw), mw);

  // ---- SQL Server: the ssl argument of openWithTls -> tedious encrypt / trustServerCertificate. The driver is a fake that records its configuration, listeners and closes.
  const fakeModule = (name, exports) => { const p = require.resolve(name); require.cache[p] = { id: p, filename: p, loaded: true, exports }; return () => { delete require.cache[p]; }; };
  const PW = 'pw-S3cret!', listeners = []; let tcfgs = [], fails = [], closed = 0;
  class FakeConnection { constructor(c) { tcfgs.push(c); } on(ev) { listeners.push(ev); } connect(cb) { const f = fails.shift(); setImmediate(() => cb(f)); } close() { closed++; } }
  const restoreMssql = fakeModule('tedious', { Connection: FakeConnection });
  const ms = o => db.parseConn({ kind: 'sqlserver', host: 'db.example.com', user: 'sa', password: PW, database: 'd', ...o });
  const enc = () => tcfgs.map(c => [c.options.encrypt, c.options.trustServerCertificate]);
  const noEnc = Object.assign(new Error("Server did not negotiate encryption, but the 'encrypt' config option is set to `true`. Set 'encrypt' to `false` to allow unencrypted connections."), { code: 'EENCRYPT' });
  const attempt = async (cfg, ...f) => { tcfgs = []; fails = f; closed = 0; return db.openSqlserver(cfg).then(r => r, e => e); };
  let o = await attempt(ms({}));
  assert.deepStrictEqual(enc(), [[true, false]], 'a remote host, nothing ticked: encrypted, certificate verified'); assert.ok(o.conn instanceof FakeConnection && !o.plain);
  await attempt(ms({ ssl: true })); assert.deepStrictEqual(enc(), [[true, false]], 'Use TLS: verified');
  await attempt(ms({ ssl: true, sslInsecure: true })); assert.deepStrictEqual(enc(), [[true, true]], 'Skip certificate verification: encrypted, certificate trusted');
  await attempt(ms({ plain: true })); assert.deepStrictEqual(enc(), [[false, false]], 'No encryption'); await attempt(ms({ host: '127.0.0.1' })); assert.deepStrictEqual(enc(), [[false, false]], 'loopback: plain');
  o = await attempt(ms({}), noEnc, undefined); assert.deepStrictEqual(enc(), [[true, false]], 'the server has no TLS (a rewritten pre-login answer looks the same): no second, plain attempt'); assert.ok(o instanceof Error && /^The server db\.example\.com does not offer TLS: tick "No encryption" to connect without it\./.test(o.message), o.message); assert.strictEqual(closed, 1);
  o = await attempt(ms({ plain: true })); assert.deepStrictEqual(enc(), [[false, false]]); assert.strictEqual(o.plain, true, 'No encryption ticked on a remote host: plain, with the notice'); o = await attempt(ms({ host: '127.0.0.1', plain: true })); assert.ok(!o.plain, 'this computer: no notice');
  o = await attempt(ms({ ssl: true }), noEnc); assert.strictEqual(o.code, 'EENCRYPT'); assert.strictEqual(tcfgs.length, 1, 'required TLS never falls back'); assert.strictEqual(closed, 1, 'a failed connection is closed');
  o = await attempt(ms({}), Object.assign(new Error('Failed to connect to db.example.com:1433 - self-signed certificate'), { code: 'ESOCKET' })); assert.strictEqual(tcfgs.length, 1, 'a certificate problem never goes plain'); assert.ok(/Skip certificate verification/.test(o.message), o.message);
  await attempt(ms({}), Object.assign(new Error('Login failed for user'), { code: 'ELOGIN' })); assert.strictEqual(tcfgs.length, 1, 'a failed login is not "no TLS"');
  o = await attempt(ms({ plain: true }), Object.assign(new Error("Server requires encryption, set 'encrypt' config option to `true`."), { code: 'EENCRYPT' })); assert.ok(/Tick "Use TLS"/.test(o.message), o.message);
  // what is sent: SQL login by default, NTLM with its domain; the port and database; no debug listener, ever
  await attempt(ms({ port: 14330 })); const t0 = tcfgs[0]; assert.deepStrictEqual([t0.server, t0.options.port, t0.options.database, t0.authentication.type, t0.authentication.options], ['db.example.com', 14330, 'd', 'default', { userName: 'sa', password: PW }]);
  await attempt(ms({ authentication: 'ntlm', domain: 'CORP' })); assert.deepStrictEqual(tcfgs[0].authentication, { type: 'ntlm', options: { userName: 'sa', password: PW, domain: 'CORP' } });
  assert.ok(listeners.length && listeners.every(l => l === 'error'), 'only the error listener is attached: ' + listeners);
  // the password never leaves the driver call: message, stack, cause and AggregateError members are scrubbed in place
  const leaky = Object.assign(new Error(`Login failed for user 'sa' (password ${PW})`), { code: 'ELOGIN', cause: new Error(`inner ${PW}`) }); leaky.stack = `Error: ${PW}\n    at x`;
  o = await attempt(ms({}), leaky); assert.ok(!o.message.includes(PW) && o.message.includes('***') && !o.stack.includes(PW) && !o.cause.message.includes(PW), [o.message, o.stack, o.cause.message].join(' | '));
  const agg = new AggregateError([new Error(`refused ${PW}`)], ''); o = await attempt(ms({}), agg); assert.ok(!o.errors[0].message.includes(PW) && o.errors[0].message.includes('***'));
  assert.ok(!db.scrub(agg, PW).includes(PW) && db.scrub(agg, PW).includes('***'), 'an AggregateError has no message of its own: the text of its members is scrubbed'); assert.strictEqual(db.scrub(leaky, PW), `Login failed for user 'sa' (password ***)`);
  restoreMssql();

  // ---- Oracle (thin mode): ssl only selects tcps://; the certificate is always verified; a thick-mode client is refused; native network encryption gets its own message
  const ocalls = []; let ofails = [], thin = true, oclosed = 0; const odb = { get thin() { return thin; }, getConnection: async p => { ocalls.push(p); const f = ofails.shift(); if (f) throw f; return { close: async () => { oclosed++; } }; } };
  const restoreOra = fakeModule('oracledb', odb);
  const or = o2 => db.parseConn({ kind: 'oracle', host: 'db.example.com', user: 'scott', password: PW, database: 'ORCLPDB1', ...o2 });
  const oatt = async (cfg, ...f) => { ocalls.length = 0; ofails = f; oclosed = 0; return db.openOracle(cfg).then(r => r, e => e); };
  const cs = () => ocalls.map(p => p.connectString);
  o = await oatt(or({})); assert.deepStrictEqual(cs(), ['tcps://db.example.com:1521/ORCLPDB1'], 'a remote host, nothing ticked: TCPS first'); assert.ok(!o.plain);
  await oatt(or({ ssl: true })); assert.deepStrictEqual(cs(), ['tcps://db.example.com:1521/ORCLPDB1']); await oatt(or({ plain: true, port: 1522 })); assert.deepStrictEqual(cs(), ['db.example.com:1522/ORCLPDB1']); await oatt(or({ host: 'localhost' })); assert.deepStrictEqual(cs(), ['localhost:1521/ORCLPDB1']);
  await oatt(or({ host: '::1', ssl: true })); assert.deepStrictEqual(cs(), ['tcps://[::1]:1521/ORCLPDB1'], 'an IPv6 host is bracketed in the connect string');
  assert.ok(ocalls.every(p => p.sslServerDNMatch === true && p.user === 'scott' && p.password === PW && !p.connectString.includes(PW)), 'the host name is always matched; the password is not part of the connect string');
  o = await oatt(or({}), Object.assign(new Error('NJS-506: connection to host db.example.com port 1521 encountered TLS handshake failure. (CONNECTION_ID=x)\nClient network socket disconnected before secure TLS connection was established'), { code: 'NJS-506' }), undefined); /* (the text a real Free listener without TCPS produced) */ assert.deepStrictEqual(cs(), ['tcps://db.example.com:1521/ORCLPDB1'], 'a listener without TCPS (the socket is closed in the handshake: an attacker can do the same): the connection stops, no plain attempt'); assert.ok(o instanceof Error && /^The server db\.example\.com does not offer TLS: tick "No encryption"/.test(o.message), o.message);
  o = await oatt(or({ plain: true })); assert.deepStrictEqual(cs(), ['db.example.com:1521/ORCLPDB1']); assert.strictEqual(o.plain, true, 'No encryption ticked: plain, with the notice'); o = await oatt(or({ host: 'localhost', plain: true })); assert.ok(!o.plain, 'this computer: no notice');
  o = await oatt(or({}), new Error('self-signed certificate in certificate chain')); assert.strictEqual(ocalls.length, 1, 'a certificate problem never goes plain'); assert.ok(/cannot skip the check/.test(o.message) && !/Skip certificate verification/.test(o.message), 'Oracle offers no way to skip verification: ' + o.message);
  await oatt(or({}), new Error('ORA-01017: invalid username/password; logon denied')); assert.strictEqual(ocalls.length, 1, 'a failed login is not "no TLS"');
  await oatt(or({ ssl: true }), new Error('NJS-500: connection to Oracle Database was closed or broken')); assert.strictEqual(ocalls.length, 1, 'required TLS never falls back');
  o = await oatt(or({ plain: true }), new Error(`NJS-533: Advanced Networking Option service negotiation failed. Native Network Encryption and DataIntegrity only supported in node-oracledb thick mode.\nCause: ORA-12660 ${PW}`));
  assert.ok(/^The server enforces Oracle native network encryption/.test(o.message) && /thin driver/.test(o.message) && !o.message.includes(PW), o.message);
  thin = false; o = await oatt(or({ plain: true })); assert.ok(/thin mode/.test(o.message) && oclosed === 1, 'thick mode: refused, and the connection is closed'); thin = true;
  const oleak = Object.assign(new Error(`ORA-01017 for ${PW}`), { cause: new Error(`x ${PW}`) }); o = await oatt(or({}), oleak, oleak); assert.ok(!o.message.includes(PW) && !o.cause.message.includes(PW));
  restoreOra();
  // ---- PostgreSQL against a fake pg client: the schema list carries the plain notice (S2), an error after a plain connection carries it, and the caps (S3)
  let pgRows = {}, pgFail = null; const pgSeen = [];
  class FakePg { constructor(o) { this.o = o; } async connect() { pgSeen.push(this.o.ssl); } async end() {}
    async query(sql) { if (pgFail && pgFail.test(sql)) throw Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
      if (/server_version_num/.test(sql)) return { rows: [{ server_version_num: '160000' }] }; const hit = Object.entries(pgRows).find(([re]) => new RegExp(re).test(sql)); return { rows: hit ? hit[1] : [] }; } }
  const restorePg = fakeModule('pg', { Client: FakePg }), P = o => conn({ host: 'db.example.com', password: 'pw-secret-9', ...o }), PNOTE = o => db.plainWarning(P(o));
  try {
    pgRows = { 'nspname AS name': [{ name: 'public' }, { name: 'crm' }] };
    assert.deepStrictEqual(await db.listSchemasPostgres(P({})), { schemas: ['public', 'crm'], warnings: [] }); assert.deepStrictEqual(pgSeen.splice(0), [{ rejectUnauthorized: true }]);
    assert.deepStrictEqual(await db.listSchemasPostgres(P({ plain: true })), { schemas: ['public', 'crm'], warnings: [PNOTE({ plain: true })] }, 'the notice travels with the list'); assert.deepStrictEqual(pgSeen.splice(0), [false]);
    assert.deepStrictEqual((await db.listSchemasPostgres(conn({ host: '127.0.0.1' }))).warnings, [], 'this computer: no notice'); pgSeen.length = 0;
    pgFail = /nspname AS name/; await assert.rejects(db.listSchemasPostgres(P({ plain: true })), e => /^canceling statement/.test(e.message) && e.message.endsWith(`(${PNOTE({ plain: true })})`), 'the schema list failing on a plain connection'); pgFail = /pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace\s+WHERE/;
    await assert.rejects(db.introspectPostgres(P({ plain: true })), e => e.message.endsWith(`(${PNOTE({ plain: true })})`), 'a catalog query failing on a plain connection'); await assert.rejects(db.introspectPostgres(P({})), e => !/not encrypted/.test(e.message), 'an encrypted connection adds nothing'); pgFail = null;
    const keep = { ...db.LIMITS }, rel = n => Array.from({ length: n }, (_, i) => ({ oid: i + 1, name: 't' + i, schema: 'public' })); pgRows = { 'obj_description': rel(3) };
    try {
      db.LIMITS.tables = 2; await assert.rejects(db.introspectPostgres(P({})), e => e.message === 'The selected schemas hold more than 2 tables: this import reads at most that many per run. Select fewer schemas and import in parts.');
      db.LIMITS.tables = 3; assert.strictEqual((await db.introspectPostgres(P({}))).schema.tables.length, 3, 'exactly the cap is read');
      db.LIMITS.rows = 2; await assert.rejects(db.introspectPostgres(P({})), e => /^A catalog query returned more than 2 rows: this import reads at most that many per query\. Select fewer schemas/.test(e.message));
    } finally { Object.assign(db.LIMITS, keep); }
  } finally { restorePg(); }
  console.log('db tls tests passed');
})().catch(e => { console.error(e); process.exit(1); });
