// Main-process database introspection. Everything here is READ-ONLY: SQLite files are loaded into memory (never written back),
// Postgres runs in BEGIN READ ONLY, MySQL sets the session read-only; SQL Server, Oracle and Db2 (db-mssql.js, db-oracle.js, db-db2.js) send catalog SELECTs only. Output is the neutral schema from reverse.js.
const fs = require('fs');
const { balanced } = require('./model.js'); // (pure; nothing it loads requires db.js)

const MAX_SQLITE_BYTES = 512 * 1024 * 1024;
// What a source holds but this import drops is reported per kind and only when it exists (no blanket sentence): a note must be true for the database it is shown for.
const skipped = (n, what) => (n ? [`${n} ${what} not imported.`] : []);
// A referential action of the source -> the neutral word reverse.js maps to the model's Trigger-tab actions; NO ACTION is the default (no clause), so it is absent.
const RI = { cascade: 'CASCADE', restrict: 'RESTRICT', 'set null': 'SET NULL', 'set default': 'SET DEFAULT' };
const riWord = w => RI[String(w || '').toLowerCase()];
const riActions = (d, u) => ({ ...(d ? { onDelete: d } : {}), ...(u ? { onUpdate: u } : {}) });
const PG_RI = { c: 'cascade', r: 'restrict', n: 'set null', d: 'set default' }; // pg_constraint.confdeltype / confupdtype ('a' = no action)

// ---------- connection validation (the page is not trusted to send arbitrary objects) ----------
// kind = the dialect name (finishImport and compare.js need no mapping). `schema` is the default schema; Oracle's is empty here: the introspector resolves it from the session (SYS_CONTEXT('USERENV','CURRENT_SCHEMA')).
const KINDS = { postgres: { port: 5432, schema: 'public' }, mysql: { port: 3306, schema: 'public' }, sqlserver: { port: 1433, schema: 'dbo' }, oracle: { port: 1521, schema: '' }, db2: { port: 50000, schema: '' } };
// SQL Server: SQL login ('default') and NTLM only. Every azure-active-directory-* type would start az/PowerShell processes or contact IMDS and Entra: outside the local-only model. Checked here, before any driver code is loaded.
const MSSQL_AUTH = ['default', 'ntlm'];
function parseConn(c) {
  const bad = m => { throw new Error('Invalid connection: ' + m); };
  if (!c || typeof c !== 'object') bad('missing');
  if (typeof c.kind !== 'string' || !Object.hasOwn(KINDS, c.kind)) bad('unknown database kind');
  const str = (v, name, max, req = true) => {
    if (v === undefined || v === null || v === '') { if (req) bad(name + ' is required'); return undefined; }
    if (typeof v !== 'string' || v.length > max || v.includes('\0')) bad(name + ' is not valid');
    return v;
  };
  const port = c.port === undefined || c.port === '' ? KINDS[c.kind].port : Number(c.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) bad('port must be 1-65535');
  let schemas; // PostgreSQL, SQL Server, Oracle: several schemas in one run (one schema stays the default)
  if (c.schemas !== undefined && ['postgres', 'sqlserver', 'oracle', 'db2'].includes(c.kind)) {
    if (!Array.isArray(c.schemas) || c.schemas.length > 100) bad('schemas is not valid');
    schemas = [...new Set(c.schemas.map(x => str(x, 'schema', 128)))];
    if (schemas.length < 2) { c = { ...c, schema: schemas[0] || c.schema }; schemas = undefined; }
  }
  const host = str(c.host, 'host', 253);
  if (!/^[\w.:\-[\]]+$/.test(host)) bad('host contains unexpected characters');
  let mssql = {};
  if (c.kind === 'sqlserver') {
    const authentication = c.authentication === undefined || c.authentication === null || c.authentication === '' ? 'default' : c.authentication;
    if (!MSSQL_AUTH.includes(authentication)) bad('authentication is not supported: SQL Server connects with a SQL login ("default") or NTLM only (Azure Active Directory and other types start other programs or contact cloud services)');
    mssql = { authentication, ...(authentication === 'ntlm' ? { domain: str(c.domain, 'domain', 128, false) || '' } : {}) };
  }
  if (c.kind === 'oracle') { // the service name only (host:port/service); there is no SID support, and no way to skip certificate verification
    if (c.database === undefined || c.database === null || c.database === '') bad('the service name is required (Oracle connects by service name, host:port/service; a SID is not supported)');
    if (typeof c.database === 'string' && !/^[\w.$#-]+$/.test(c.database)) bad('the service name contains unexpected characters');
    if (c.ssl === true && c.sslInsecure === true) bad('Oracle connections always verify the server certificate; skipping verification is not available');
  }
  if (c.kind === 'db2') { // the database name (as `db2 connect to`); the driver always verifies the certificate and the host name
    if (c.database === undefined || c.database === null || c.database === '') bad('the database name is required');
    if (typeof c.database === 'string' && !/^[\w.$#@-]+$/.test(c.database)) bad('the database name contains unexpected characters');
    if (c.ssl === true && c.sslInsecure === true) bad('Db2 connections always verify the server certificate; skipping verification is not available');
  }
  return {
    kind: c.kind, host, port, user: str(c.user, 'user', 128), database: str(c.database, 'database', 128),
    schema: str(c.schema, 'schema', 128, false) || KINDS[c.kind].schema, ...(schemas ? { schemas } : {}), ...mssql, password: str(c.password, 'password', 1024, false),
    secretKey: str(c.secretKey, 'secretKey', 512, false), ssl: c.ssl === true, sslInsecure: c.ssl === true && c.sslInsecure === true, plain: c.plain === true && c.ssl !== true, remember: c.remember === true,
  };
}
// The saved-password key. PostgreSQL and MySQL keep their original text byte for byte (saved passwords keep working); SQL Server and Oracle encode the fields as a JSON array, so no value can be read as another field
// (a SQL login `D\u` is not the NTLM login u of domain D).
const connKey = c => (c.kind === 'sqlserver' ? `db:sqlserver:${JSON.stringify([c.authentication, c.authentication === 'ntlm' ? c.domain : '', c.user, c.host, c.port, c.database])}`
  : c.kind === 'oracle' || c.kind === 'db2' ? `db:${c.kind}:${JSON.stringify([c.user, c.host, c.port, c.database])}` : `db:${c.kind}:${c.user}@${c.host}:${c.port}/${c.database}`);
// The file of saved passwords (main.js keeps one): put(key, produce) updates run one after another (a read-modify-write, so two saves at once lose no update, and a failed one does not stop the next), and the file is written
// with mode 0600 through a temporary file (owner only, never a moment of wider access). get(key) -> the stored value or undefined. `produce` returns the value to store (main.js encrypts there).
function createSecretFile(file) {
  const read = (forWrite = false) => {
    try {
      // Preserve lookup decoding; refuse to normalize damaged UTF-8 bytes on write.
      const text = forWrite ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(fs.readFileSync(file)) : fs.readFileSync(file, 'utf8');
      const o = JSON.parse(text);
      if (o && typeof o === 'object' && !Array.isArray(o)) return o;
    } catch (e) {
      if (e?.code === 'ENOENT') return {};
    }
    // A lookup can miss, but a save must not replace an unreadable or invalid store.
    if (forWrite) throw new Error('Cannot read the saved secret store.');
    return {};
  };
  let chain = Promise.resolve();
  const enqueue = mutate => { const job = chain.then(mutate); chain = job.catch(() => {}); return job; };
  const write = all => {
    const t = file + '.tmp';
    try { fs.writeFileSync(t, JSON.stringify(all), { mode: 0o600 }); fs.chmodSync(t, 0o600); fs.renameSync(t, file); }
    finally { fs.rmSync(t, { force: true }); }
  };
  const put = (key, produce) => enqueue(async () => { const all = read(true); all[key] = await produce(); write(all); });
  const remove = key => enqueue(() => {
    const all = read(true); // An unreadable file is not proof the key is absent.
    if (!Object.hasOwn(all, key)) return;
    const previous = all[key]; delete all[key]; write(all); return previous;
  });
  return { file, get: key => read()[key], put, remove };
}
// Resource caps of the live readers (one place; the unit tests lower them): what one catalog query may return and how many tables one run reads. A bigger database is read in parts: select fewer schemas.
const LIMITS = { rows: 1000000, tables: 200000 };
const rowsCapError = () => new Error(`A catalog query returned more than ${LIMITS.rows.toLocaleString('en-US')} rows: this import reads at most that many per query. Select fewer schemas and import in parts.`);
const tablesCapError = () => new Error(`The selected schemas hold more than ${LIMITS.tables.toLocaleString('en-US')} tables: this import reads at most that many per run. Select fewer schemas and import in parts.`);
// TLS: certificates are verified. Skipping verification is a separate, explicit opt-in (self-signed dev servers).
const tls = cfg => (cfg.ssl ? { rejectUnauthorized: !cfg.sslInsecure } : undefined);
// Encryption plan (review L6; the TLS policy). 'require': "Use TLS" (verified; skipping verification is its own option). 'off': this computer (127.x, ::1, localhost) or "No encryption", an explicit choice.
// 'verified' (every other host, nothing ticked): TLS with the certificate verified, and nothing else: a server that does not offer TLS stops the connection (an attacker who rewrites the unauthenticated "no TLS" answer must not get a silent
// plain retry), as does a certificate problem. A plain connection to a remote host happens only when the user ticks "No encryption", and its notice is then always returned.
const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[?::1\]?)$/i;
const tlsPlan = cfg => (cfg.ssl ? 'require' : cfg.plain || LOOPBACK.test(cfg.host) ? 'off' : 'verified');
// SQL Server: tedious announces "encryption not supported" (ENCRYPT_NOT_SUP) when encrypt is off, so not even the login packet is TLS-protected; TDS only scrambles the password reversibly (source of tedious 20.4.1, prelogin-payload.js).
const plainWarning = cfg => (cfg.kind === 'sqlserver'
  ? `The connection to ${cfg.host} was not encrypted (No encryption is ticked): the schema crossed the network in plain text, and the login was not TLS-protected either (TDS only scrambles the password with a reversible obfuscation).`
  : `The connection to ${cfg.host} was not encrypted (No encryption is ticked): the password and the schema crossed the network in plain text.`);
// A failure after (or while) a plain connection was made keeps the notice: a wrong password or a timeout does not undo what already crossed the network. (EENCRYPT: the server refused in the pre-login, nothing was sent.)
// (PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED: mysql2 stopped the login before the password was sent, see myKeyError; the plain-text notice would be false.)
const NOTHING_SENT = new Set(['EENCRYPT', 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED']);
const tagPlain = (e, cfg) => { if (e && typeof e === 'object' && !NOTHING_SENT.has(e.code)) try { e.message = `${scrub(e, cfg.password)} (${plainWarning(cfg)})`; } catch { /* a frozen error keeps its text */ } return e; };
// open(ssl) connects with ssl = false or the TLS options and returns the connection; noTls(error) tells "this server has no TLS" from every other failure.
async function openWithTls(cfg, open, noTls) {
  const plan = tlsPlan(cfg);
  if (plan === 'require') return { conn: await open(tls(cfg)) };
  if (plan === 'off') {
    const plain = cfg.plain && !LOOPBACK.test(cfg.host); // (this computer needs no notice)
    try { return { conn: await open(false), ...(plain ? { plain: true } : {}) }; } catch (e) { throw plain ? tagPlain(e, cfg) : e; }
  }
  try { return { conn: await open({ rejectUnauthorized: true }) }; } catch (e) {
    if (noTls(e)) throw new Error(cfg.kind === 'db2' ? `The server ${cfg.host} did not complete a TLS handshake: it probably does not offer TLS on this port (a stalled network looks the same). Tick "No encryption" to connect without it on a network you trust. (The password and the schema would cross the network in plain text.)`
      : `The server ${cfg.host} does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)`);
    if (e && e.code === 'MYSQL_TLS_IP_IDENTITY_UNAVAILABLE') throw e;
    if (/CERT|SELF.SIGNED|UNABLE_TO_(VERIFY|GET)|HOSTNAME/i.test(`${e && e.code} ${e && e.message}`)) {
      if (cfg.kind === 'mysql') e.message += ' (Use a DNS name listed in the server certificate and ask your DBA to check the certificate chain and trust.)';
      else e.message += cfg.kind === 'oracle' || cfg.kind === 'db2' ? ` (${cfg.kind === 'db2' ? 'Db2' : 'Oracle'} always verifies the server certificate and cannot skip the check: tick "No encryption" on a network you trust.)` : ' (Tick "Use TLS" and "Skip certificate verification" for a self-signed server, or "No encryption" on a network you trust.)';
    }
    throw e;
  }
}
const pgNoTls = e => /does not support SSL/i.test(String(e && e.message)), myNoTls = e => !!e && e.code === 'HANDSHAKE_NO_SSL_SUPPORT';
// MySQL password login without TLS (review t_8627bf15). An account on caching_sha2_password (the 8.x default) or sha256_password that needs a full login wants the password encrypted with the server's RSA key; without TLS
// mysql2 would have to fetch that key over the open connection, where anyone on the path can substitute their own and recover the password. mysql2 refuses (PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED) before the password is sent, and so do we:
// key retrieval is never switched on, no other connection is tried, and the user is told what works. (The driver's own text proposes switching retrieval on: it is not shown.)
const myKeyError = e => {
  const plugin = (/\b(caching_sha2_password|sha256_password)\b/.exec(String(e.message)) || [])[1] || 'caching_sha2_password';
  return Object.assign(new Error(`This MySQL account uses ${plugin}, which needs TLS for a password login: without TLS the server's key cannot be trusted, so the login was stopped and the password was NOT sent in clear text. `
    + 'Select "Use TLS" and keep certificate verification enabled. The MySQL server must present a certificate that DataLabs can verify.'), { code: e.code });
};
const myOpen = open => async ssl => { try { return await open(ssl); } catch (e) { throw e && e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' ? myKeyError(e) : e; } };
const pgClient = cfg => openWithTls(cfg, async ssl => { const { Client } = require('pg'); const c = new Client({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database, ssl,
  connectionTimeoutMillis: 10000, statement_timeout: 30000, query_timeout: 35000, application_name: 'archos-datalabs' }); try { await c.connect(); } catch (e) { c.end().catch(() => {}); throw e; } return c; }, pgNoTls);
// Driver errors can echo connection details; never let the password reach the UI.
// (an AggregateError, such as a refused connect to a name with several addresses, has an empty message: its members' messages are the text)
const scrub = (e, pw) => { const m = String((e && e.message) || (e && Array.isArray(e.errors) && e.errors.map(x => x && x.message).filter(Boolean).join('; ')) || (e && e.cause && e.cause.message) || e); return pw ? m.split(pw).join('***') : m; };
// The same at the driver boundary, in place: no message, stack, cause or AggregateError member leaves a driver call with the password in it (the caller's scrub() then only shapes the text).
const redact = (e, pw, depth = 0) => {
  if (!pw || !e || typeof e !== 'object' || depth > 4) return e;
  for (const k of ['message', 'stack']) if (typeof e[k] === 'string') try { e[k] = e[k].split(pw).join('***'); } catch { /* a frozen error keeps its text: scrub() still covers the message */ }
  redact(e.cause, pw, depth + 1); if (Array.isArray(e.errors)) for (const x of e.errors) redact(x, pw, depth + 1);
  return e;
};

// ---------- the servers this build was VERIFIED against (README, "Real-server verification"): the one list. "Verified" means the SERIES ran on the point release named here; other patch levels of a verified series are INFERRED, not run, and get no note.
// Every other server (older, newer, a fork) gets ONE note at the top of the reader's warnings; the import still runs.
// ok(the numbers of the version). PostgreSQL: 16 and 18 ran (test/engines.js). MySQL: the 8.0.46, 8.4.13 and 9.7.4 tarballs ran (test/mysql.engine.js); 8.0.16 to 8.0.45 and the other 8.4 and 9.x patch levels are inferred (the importer needs CHECK_CONSTRAINTS, 8.0.16); MariaDB and 5.7 never ran.
// SQL Server: 2017, 2019 and 2022 ran (test/mssql.live.engine.js, MSSQL_IMAGE); 2016 and 2025 did not. Oracle: Oracle Database Free 23.26 ran; 19c, 12.1 and the rest did not (the thin driver connects to 12.1 and later).
const VERIFIED = {
  postgres: { name: 'PostgreSQL', list: 'PostgreSQL 16 and 18', ok: ([a]) => a === 16 || a === 18 },
  mysql: { name: 'MySQL', list: 'MySQL 8.0, 8.4 and 9.x (8.0.46, 8.4.13 and 9.7.4 ran; other patch levels from 8.0.16 are inferred)', ok: ([a, b, c]) => a === 9 || (a === 8 && (b === 4 || (b === 0 && c >= 16))) }, // (MariaDB numbers its versions 10, 11, 12: never 8 or 9; the 8.1 to 8.3 innovation releases never ran)
  sqlserver: { name: 'SQL Server', list: 'SQL Server 2017, 2019 and 2022', ok: ([a]) => a >= 14 && a <= 16 },
  oracle: { name: 'Oracle', list: 'Oracle Database 23ai (Free 23.26)', ok: ([a]) => a === 23 },
  db2: { name: 'Db2', list: 'Db2 LUW 12.1 (12.1.5 ran; other 12.1 levels are inferred)', ok: ([a, b]) => a === 12 && b === 1 }, // Db2 for z/OS and for i have no server here and are not read
};
// -> [] for a verified server (or a server that did not say), else the one note. raw: what the server calls its version (MySQL VERSION(), SQL Server ProductVersion, Oracle's version string, PostgreSQL major.minor).
function versionNotice(kind, raw) {
  raw = String(raw === undefined || raw === null ? '' : raw).trim();
  if (!raw) return [];
  const v = VERIFIED[kind], maria = kind === 'mysql' && /mariadb/i.test(raw), m = (maria ? /(\d+\.\d+\.\d+)-MariaDB/i : /\d+(\.\d+)+/).exec(raw); // (MariaDB says 5.5.5-10.4.32-MariaDB: the number before the name is its own)
  const shown = m ? (maria ? m[1] : m[0]) : raw, numbers = (/\d+(\.\d+)*/.exec(shown) || [''])[0].split('.').map(Number);
  return v.ok(numbers) ? [] : [`Server ${maria ? 'MariaDB' : v.name} ${shown} was not verified (verified: ${v.list}): the import may be incomplete.`];
}

// ---------- SQL Server (tedious) and Oracle (oracledb, thin mode only): connections. The drivers load on first use, like pg and mysql2; the catalog reading is in db-mssql.js / db-oracle.js. ----------
// Both predicates come from the driver sources (tedious 20.4.1 connection.js performTlsNegotiation; oracledb 26.0.0 errors.js) and were then checked (Oracle: below; SQL Server: test/mssql.live.engine.js).
// SQL Server: SETTLED against SQL Server 2022 and a prelogin stub. tedious says EENCRYPT "Server did not negotiate encryption, but the 'encrypt' config option is set to `true`..." only when the server's PRELOGIN answer is not ON/REQ, i.e. a server
// that offers no TLS: a real SQL Server 2022 never answers so (it makes its own certificate), so the test sends that answer from a stub and a real server shows the other messages: an untrusted certificate is ESOCKET "self-signed certificate" (never "no TLS"),
// a server that forces encryption answers a plain client EENCRYPT "Server requires encryption, set 'encrypt' config option to `true`.", a wrong password is ELOGIN "Login failed for user '<user>'.".
const mssqlNoTls = e => !!e && e.code === 'EENCRYPT' && /did not negotiate encryption/i.test(String(e.message));
// Oracle: SETTLED on Oracle Database Free 26ai (test/oracle.live.engine.js). A TCPS connect to a listener that only speaks TCP (the Free listener has no TCPS) is answered by the listener closing the socket: NJS-506 "encountered TLS handshake failure"
// + "Client network socket disconnected before secure TLS connection was established". A certificate problem is the same NJS-506 with the certificate's own text ("self-signed certificate") and is never "no TLS". Any other shape (an RST,
// a proxy answering garbage) has not been seen: it is an error the user sees, never a quiet downgrade.
const oracleNoTls = e => { const t = `${e && e.code} ${e && e.message}`; return !!e && !/CERT|SELF.SIGNED|UNABLE_TO_|HOSTNAME|DN.MATCH|ALTNAME/i.test(t) && /NJS-506/.test(t) && /socket disconnected before secure TLS connection was established/i.test(t); };
async function mssqlConnect(cfg, ssl) {
  const { Connection } = require('tedious'); // (no 'debug' listener is ever attached: it prints packets, login included)
  let c;
  try {
    c = new Connection({ server: cfg.host, authentication: { type: cfg.authentication, options: { userName: cfg.user, password: cfg.password, ...(cfg.authentication === 'ntlm' ? { domain: cfg.domain } : {}) } },
      options: { port: cfg.port, database: cfg.database, encrypt: !!ssl, trustServerCertificate: !!(ssl && ssl.rejectUnauthorized === false), connectTimeout: 10000, requestTimeout: 30000, appName: 'archos-datalabs' } });
    c.on('error', () => {}); // a socket error after connecting surfaces through the pending request; an unhandled 'error' event would crash the main process
    await new Promise((res, rej) => c.connect(err => (err ? rej(err) : res())));
    return c;
  } catch (e) {
    if (c) try { c.close(); } catch { /* already closed */ }
    if (e && e.code === 'EENCRYPT' && /requires encryption/i.test(String(e.message))) e.message += ' (Tick "Use TLS", and "Skip certificate verification" for a self-signed server.)';
    else if (mssqlNoTls(e)) e.message += ' (This server offers no TLS: untick "Use TLS", or tick "No encryption" on a network you trust.)';
    throw e && e.code === 'EENCRYPT' ? e : redact(e, cfg.password); // (EENCRYPT is tedious's own fixed text, which cannot hold the password; redacting a short one would mangle it, and the no-TLS test above reads it)
  }
}
const mssqlClient = cfg => openWithTls(cfg, ssl => mssqlConnect(cfg, ssl), mssqlNoTls);
async function oracleConnect(cfg, ssl) { // ssl only selects tcps://: the certificate and host name are always verified (there is no way to skip it for Oracle)
  const oracledb = require('oracledb'), host = cfg.host.includes(':') && !cfg.host.startsWith('[') ? `[${cfg.host}]` : cfg.host;
  let c;
  try {
    c = await oracledb.getConnection({ user: cfg.user, password: cfg.password, connectString: `${ssl ? 'tcps://' : ''}${host}:${cfg.port}/${cfg.database}`, connectTimeout: 10, sslServerDNMatch: true });
    if (oracledb.thin !== true) throw new Error('Oracle thick mode is active: this app connects in thin mode only.'); // (initOracleClient is never called)
    return c;
  } catch (e) {
    if (c) await c.close().catch(() => {});
    if (/NJS-533|ORA-12660/.test(String(e && e.message))) e.message = 'The server enforces Oracle native network encryption, which the thin driver cannot use. Tick "Use TLS" to connect over TCPS, or ask the administrator to allow TLS. ' + e.message;
    throw redact(e, cfg.password);
  }
}
const oracleClient = cfg => openWithTls(cfg, ssl => oracleConnect(cfg, ssl), oracleNoTls);
// Db2 (@justybase/db2, a pure JavaScript DRDA client: no IBM client library, no native code; alpha software, pinned to one version). It loads on first use, so a failure to load it can touch no other kind. The driver always verifies the certificate
// and the host name (there is no way to skip it) and sends the password in clear text on a plain connection, which is why tlsPlan requires TLS for every host but this computer unless "No encryption" is ticked.
// db2NoTls: how a plain-text server answers a TLS client is settled by test/db2.live.engine.js. A stalled network gives the same timeout, so the message says "probably"; either way nothing connects until the person ticks "No encryption" themselves.
const db2NoTls = e => !!e && /TLS handshake timed out/i.test(String(e.message)); // observed against Db2 12.1.5 (test/db2.live.engine.js): a TLS client talking to a plain-text Db2 port gets no answer at all, and the driver gives up with 'DB2 TLS handshake timed out after N ms' (no error code)
const DB2_STALL_MS = 30000; // a reply that never comes (the driver has no read timeout of its own for the handshake): the connection is destroyed
async function db2Connect(cfg, ssl) {
  const driver = require('@justybase/db2'), c = driver.newConfig();
  Object.assign(c, { host: cfg.host, port: cfg.port, database: cfg.database, user: cfg.user, password: cfg.password || '', useSsl: !!ssl, timeoutMs: 10000, clientApplName: 'archos-datalabs' });
  let conn, late = false;
  const opening = driver.Db2Connection.connect(c).then(x => { if (late) { x.close().catch(() => {}); } else conn = x; return x; });
  let timer;
  try { await Promise.race([opening, new Promise((_, rej) => { timer = setTimeout(() => { late = true; rej(new Error(`The Db2 server did not finish the connection within ${DB2_STALL_MS / 1000} seconds.`)); }, DB2_STALL_MS); })]); } catch (e) { late = true; if (conn) conn.close().catch(() => {}); throw redact(e, cfg.password); } finally { clearTimeout(timer); }
  const text = async v => { // a CLOB arrives as a one-shot stream
    if (!v || typeof v !== 'object' || typeof v.stream !== 'function') return v;
    const parts = []; let n = 0; for await (const p of v.stream()) { n += p.length; if (n > 4 * 1024 * 1024) throw new Error('A catalog text is larger than 4 MB.'); parts.push(p); }
    return typeof parts[0] === 'string' ? parts.join('') : Buffer.concat(parts.map(p => Buffer.from(p))).toString('utf8');
  };
  return {
    async rows(sql, params = [], verbatim = []) { // [{COLUMN: value}], at most LIMITS.rows. The catalog pads names with blanks ('ARCH_T  ', 'SYSIBM  ': observed on Db2 12.1.5), so every string loses its trailing blanks except the columns named in `verbatim` (free text, which keeps them)
      const out = [];
      for await (const row of conn.queryStreamWithParams(sql, params, { timeoutMs: 30000 })) {
        if (out.length >= LIMITS.rows) throw rowsCapError();
        const o = {}; for (let i = 0; i < row.columns.length; i++) { const v = await text(row.values[i]), name = row.columns[i].name; o[name] = typeof v === 'string' && !verbatim.includes(name) ? v.replace(/ +$/, '') : v; }
        out.push(o);
      }
      return out;
    },
    close: () => conn.close(),
  };
}
const db2Client = cfg => openWithTls(cfg, ssl => db2Connect(cfg, ssl), db2NoTls);
const driverHelpers = { LIMITS, rowsCapError, tablesCapError, tagPlain, plainWarning, scrub, redact, skipped, riWord, riActions, versionNotice };
const mssqlReader = require('./db-mssql.js')({ ...driverHelpers, open: mssqlClient }), oracleReader = require('./db-oracle.js')({ ...driverHelpers, open: oracleClient }), db2Reader = require('./db-db2.js')({ ...driverHelpers, open: db2Client });

// ---------- SQLite ----------
async function introspectSqlite(bytes) {
  if (bytes.length > MAX_SQLITE_BYTES) throw new Error('SQLite file is larger than 512 MB.');
  if (bytes.length < 16 || Buffer.from(bytes.subarray(0, 16)).toString('latin1') !== 'SQLite format 3\0') throw new Error('Not a SQLite database file.');
  const SQL = await require('sql.js')();
  const db = new SQL.Database(bytes); // in memory: the file on disk is never touched
  try {
    const all = (sql) => { const r = db.exec(sql); return r.length ? r[0].values.map(v => Object.fromEntries(r[0].columns.map((c, i) => [c, v[i]]))) : []; };
    const Q = s => '"' + s.replace(/"/g, '""') + '"';
    const warnings = [], tables = [], views = [], bare = sql => String(sql || '').replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`[^`]*`|\[[^\]]*\]/g, ' '); // SQL text without comments, literals and quoted names
    let checkTables = 0;
    for (const t of all("SELECT name, sql FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")) {
      if (/^\s*CREATE\s+VIRTUAL/i.test(t.sql)) { warnings.push(`Virtual table ${t.name} is not imported.`); continue; }
      const cols = all(`PRAGMA table_info(${Q(t.name)})`);
      const pkCols = cols.filter(c => c.pk > 0).sort((a, b) => a.pk - b.pk);
      const autoinc = /\bAUTOINCREMENT\b/i.test(bare(t.sql)) && pkCols.length === 1; // the keyword itself, not a comment or a name that says it
      if (/\bCHECK\s*\(/i.test(bare(t.sql))) checkTables++;
      const out = { name: t.name, pk: pkCols.map(c => c.name), uniques: [], fks: [], indexes: [],
        columns: cols.map(c => ({ name: c.name, type: c.type || '', nullable: !c.notnull && !c.pk, def: c.dflt_value === null ? undefined : String(c.dflt_value), ai: autoinc && c.pk > 0 })) };
      const fkRows = all(`PRAGMA foreign_key_list(${Q(t.name)})`), byId = new Map();
      for (const f of fkRows) { if (!byId.has(f.id)) byId.set(f.id, []); byId.get(f.id).push(f); }
      for (const rows of byId.values()) { rows.sort((a, b) => a.seq - b.seq); out.fks.push({ cols: rows.map(r => r.from), refTable: rows[0].table, refCols: rows.every(r => r.to) ? rows.map(r => r.to) : [], ...riActions(riWord(rows[0].on_delete), riWord(rows[0].on_update)) }); }
      for (const ix of all(`PRAGMA index_list(${Q(t.name)})`)) {
        if (ix.origin === 'pk') continue;
        if (ix.partial) { warnings.push(`Partial index ${ix.name} is not imported.`); continue; }
        const info = all(`PRAGMA index_info(${Q(ix.name)})`).sort((a, b) => a.seqno - b.seqno);
        if (info.some(i => i.name === null)) { warnings.push(`Expression index ${ix.name} is not imported.`); continue; }
        const cs = info.map(i => i.name);
        if (ix.origin === 'u') out.uniques.push({ cols: cs }); else out.indexes.push({ name: ix.name, cols: cs, unique: !!ix.unique });
      }
      tables.push(out);
    }
    for (const v of all("SELECT name, sql FROM sqlite_master WHERE type='view' ORDER BY name")) {
      const m = /^\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?VIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"(?:[^"]|"")+"|`[^`]+`|\[[^\]]+\]|[^\s(]+)(?:\s*\([^)]*\))?\s+AS\s+([\s\S]*)$/i.exec(v.sql);
      if (m) views.push({ name: v.name, sql: m[1].trim() }); else warnings.push(`View ${v.name}: could not read its definition; skipped.`);
    }
    const trg = all("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger'")[0].n;
    if (checkTables) warnings.push(`CHECK constraints of ${checkTables} table(s) are not imported.`);
    warnings.push(...skipped(trg, 'trigger(s)'));
    return { schema: { tables, views }, warnings };
  } finally { db.close(); }
}

// ---------- PostgreSQL ----------
// One catalog column row -> a neutral column. An identity column (attidentity) is auto-numbered. A serial (its default calls nextval() of a sequence that the column OWNS, `owned`, from pg_depend)
// stays a serial type: auto-numbered by its type, not an identity. A plain `DEFAULT nextval('seq')` of a free sequence is just a default expression.
const SERIAL = { integer: 'serial', bigint: 'bigserial', smallint: 'smallserial' };
function pgColumn(c) {
  const serial = !c.identity && !!c.def && !!c.owned && /^nextval\(/i.test(c.def) && SERIAL[c.type], ai = !!c.identity;
  return { name: c.name, type: serial || c.type, nullable: !c.notnull, ai, ...(c.identity === 'd' ? { gbd: true } : {}), def: c.def && !serial && !c.generated ? c.def : undefined, comment: c.comment || undefined };
}
// One pg_constraint foreign-key row -> {fk, notes}. refTable/refSchema: the referenced table (already resolved); what the model cannot hold is named in a note instead of being dropped silently.
function pgForeignKey(k, table, cols, ref, refCols, multi) {
  const lost = [k.condeferrable && `DEFERRABLE${k.condeferred ? ' INITIALLY DEFERRED' : ''}`, !k.convalidated && 'NOT VALID', k.confmatchtype === 'f' && 'MATCH FULL'].filter(Boolean);
  return { fk: { name: k.name, cols, refTable: ref.name, ...(multi ? { refSchema: ref.schema } : {}), refCols, ...riActions(riWord(PG_RI[k.confdeltype]), riWord(PG_RI[k.confupdtype])) },
    notes: lost.length ? [`Foreign key ${k.name} on ${table}: ${lost.join(', ')} not imported (the relationship is imported as an enforced, immediate key).`] : [] };
}
// opts.viewDeps (the Reverse Engineer wizard): the tables of OTHER schemas that a view of the selected schemas reads are read too (flagged dep: true) and each view lists what it reads (deps).
async function introspectPostgres(cfg, opts = {}) {
  const { conn: client, plain } = await pgClient(cfg);
  try {
    await client.query('BEGIN TRANSACTION READ ONLY');
    const list = cfg.schemas && cfg.schemas.length > 1 ? cfg.schemas : [cfg.schema];
    const Q = async (sql, p = [list]) => { const rows = (await client.query(sql, p)).rows; if (rows.length > LIMITS.rows) throw rowsCapError(); return rows; }; // (checked when the driver has the rows: pg has no cursor here)
    const VDEP = `FROM pg_rewrite rw JOIN pg_class v ON v.oid=rw.ev_class JOIN pg_namespace vn ON vn.oid=v.relnamespace JOIN pg_depend d ON d.classid='pg_rewrite'::regclass AND d.objid=rw.oid AND d.refclassid='pg_class'::regclass
      JOIN pg_class t ON t.oid=d.refobjid AND t.oid<>v.oid JOIN pg_namespace tn ON tn.oid=t.relnamespace WHERE v.relkind='v' AND vn.nspname=ANY($1)`;
    const extra = opts.viewDeps ? (await Q(`SELECT DISTINCT t.oid ${VDEP} AND t.relkind IN ('r','p') AND NOT t.relispartition AND tn.nspname<>ALL($1) AND tn.nspname !~ '^pg_' AND tn.nspname<>'information_schema'`)).map(r => r.oid) : [],
      multi = list.length > 1 || extra.length > 0; // several schemas: the schema is kept as each table's owner
    const QT = sql => Q(sql, [list, extra]), extraSet = new Set(extra);
    const ver = Number((await Q('SHOW server_version_num', []))[0].server_version_num);
    const warnings = [...versionNotice('postgres', ver >= 100000 ? `${Math.floor(ver / 10000)}.${ver % 10000}` : `${Math.floor(ver / 10000)}.${Math.floor(ver / 100) % 100}.${ver % 100}`), ...(plain ? [plainWarning(cfg)] : [])];
    const rels = await QT(`SELECT c.oid, c.relname AS name, n.nspname AS schema, obj_description(c.oid, 'pg_class') AS comment FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE (n.nspname=ANY($1) OR c.oid=ANY($2::oid[])) AND c.relkind IN ('r','p') AND NOT c.relispartition ORDER BY n.nspname, c.relname LIMIT ${LIMITS.tables + 1}`);
    if (rels.length > LIMITS.tables) throw tablesCapError();
    if (!rels.length) warnings.push(`No tables found in schema ${list.map(x => `"${x}"`).join(', ')}.`);
    const byOid = new Map(rels.map(r => [r.oid, { name: r.name, ...(multi ? { schema: r.schema } : {}), ...(extraSet.has(r.oid) ? { dep: true } : {}), comment: r.comment || undefined, columns: [], pk: [], uniques: [], fks: [], indexes: [], checks: [], attn: new Map() }]));
    const cols = await QT(`SELECT a.attrelid AS oid, a.attnum, a.attname AS name, format_type(a.atttypid,a.atttypmod) AS type, a.attnotnull AS notnull,
        a.attidentity AS identity, ${ver >= 120000 ? 'a.attgenerated' : "''"} AS generated, pg_get_expr(d.adbin,d.adrelid) AS def, col_description(a.attrelid, a.attnum) AS comment,
        EXISTS (SELECT 1 FROM pg_depend u JOIN pg_depend o ON o.classid='pg_class'::regclass AND o.objid=u.refobjid AND o.refclassid='pg_class'::regclass AND o.refobjid=a.attrelid AND o.refobjsubid=a.attnum AND o.deptype='a'
          WHERE u.classid='pg_attrdef'::regclass AND u.objid=d.oid AND u.refclassid='pg_class'::regclass) AS owned
      FROM pg_attribute a JOIN pg_class c ON c.oid=a.attrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE (n.nspname=ANY($1) OR c.oid=ANY($2::oid[])) AND c.relkind IN ('r','p') AND NOT c.relispartition AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attrelid, a.attnum`);
    for (const c of cols) {
      const t = byOid.get(c.oid); if (!t) continue;
      if (c.generated) warnings.push(`Generated column ${t.name}.${c.name}: imported as a plain column.`);
      t.attn.set(c.attnum, c.name);
      t.columns.push(pgColumn(c));
    }
    let checks = 0, other = 0;
    const cons = await QT(`SELECT con.conrelid AS oid, con.contype, con.conname AS name, con.conkey, con.confkey, con.confrelid AS refoid, rn.nspname AS refschema, rc.relname AS reftable, con.confdeltype, con.confupdtype, con.confmatchtype, con.condeferrable, con.condeferred, con.convalidated,
        CASE WHEN con.contype='c' THEN pg_get_constraintdef(con.oid) END AS def
      FROM pg_constraint con JOIN pg_class c ON c.oid=con.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      LEFT JOIN pg_class rc ON rc.oid=con.confrelid LEFT JOIN pg_namespace rn ON rn.oid=rc.relnamespace
      WHERE (n.nspname=ANY($1) OR c.oid=ANY($2::oid[])) AND c.relkind IN ('r','p') AND NOT c.relispartition AND con.contype <> 'n'`); // 'n': a NOT NULL constraint (PostgreSQL 18), already the column's flag
    for (const k of cons) {
      const t = byOid.get(k.oid); if (!t) continue;
      const names = (k.conkey || []).map(n => t.attn.get(n));
      if ((k.contype === 'p' || k.contype === 'u') && k.condeferrable) warnings.push(`${k.contype === 'p' ? 'Primary key' : 'Unique constraint'} ${k.name} on ${t.name}: DEFERRABLE${k.condeferred ? ' INITIALLY DEFERRED' : ''} not imported.`);
      if (k.contype === 'p') { t.pk = names; t.pkName = k.name; }
      else if (k.contype === 'u') t.uniques.push({ name: k.name, cols: names });
      else if (k.contype === 'f') {
        const ref = byOid.get(k.refoid);
        if (!ref) { warnings.push(`Foreign key ${k.name} on ${t.name}(${names}) references ${k.refschema}.${k.reftable}, which is not in ${multi ? 'the selected schemas' : 'this schema'}; skipped.${multi ? '' : ' Select both schemas on the first page to keep it.'}`); continue; }
        const r = pgForeignKey(k, t.name, names, ref, (k.confkey || []).map(n => ref.attn.get(n)), multi);
        t.fks.push(r.fk); warnings.push(...r.notes);
      } else if (k.contype === 'c') {
        const m = /^CHECK \(([\s\S]*)\)(?: NOT VALID)?$/.exec(k.def || '');
        if (m) { t.checks.push({ name: k.name, x: m[1] }); if (!k.convalidated) warnings.push(`CHECK constraint ${k.name} on ${t.name}: NOT VALID not imported.`); } else checks++;
      } else other++;
    }
    if (checks) warnings.push(`${checks} CHECK constraint(s) could not be read.`);
    if (other) warnings.push(`${other} exclusion/other constraint(s) not imported.`);
    const idx = await QT(`SELECT i.indrelid AS oid, ic.relname AS name, i.indisunique AS "unique", i.indkey::int2[] AS keys, am.amname AS method,
        (i.indpred IS NOT NULL) AS partial, (i.indexprs IS NOT NULL) AS hasexpr
      FROM pg_index i JOIN pg_class ic ON ic.oid=i.indexrelid JOIN pg_am am ON am.oid=ic.relam JOIN pg_class c ON c.oid=i.indrelid JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE (n.nspname=ANY($1) OR c.oid=ANY($2::oid[])) AND c.relkind IN ('r','p') AND NOT c.relispartition AND NOT i.indisprimary
        AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.conindid=i.indexrelid AND k.contype IN ('u','p','x')) ORDER BY n.nspname, ic.relname`);
    for (const i of idx) {
      const t = byOid.get(i.oid); if (!t) continue;
      if (i.partial || i.hasexpr || i.method !== 'btree' || i.keys.includes(0)) { warnings.push(`Index ${i.name} on ${t.name} (${i.partial ? 'partial' : i.hasexpr || i.keys.includes(0) ? 'expression' : i.method}) is not imported.`); continue; }
      t.indexes.push({ name: i.name, cols: i.keys.map(n => t.attn.get(n)), unique: i.unique });
    }
    const q = (s, n) => (multi ? s + '.' : '') + n, known = new Set([...byOid.values()].map(t => q(t.schema, t.name))), reads = new Map();
    for (const r of await Q(`SELECT DISTINCT vn.nspname AS vs, v.relname AS vn, tn.nspname AS ts, t.relname AS tn ${VDEP} AND t.relkind IN ('r','p','v')`)) (reads.get(q(r.vs, r.vn)) || reads.set(q(r.vs, r.vn), []).get(q(r.vs, r.vn))).push(q(r.ts, r.tn)); // what each view reads, from pg_depend (not from its text)
    const vnames = (await Q('SELECT schemaname AS schema, viewname AS name FROM pg_views WHERE schemaname=ANY($1)')).map(v => q(v.schema, v.name));
    const views = (await Q('SELECT schemaname AS schema, viewname AS name, definition AS sql FROM pg_views WHERE schemaname=ANY($1) ORDER BY schemaname, viewname')).map(v => ({ name: v.name, ...(multi ? { schema: v.schema } : {}), sql: v.sql.trim(), deps: (reads.get(q(v.schema, v.name)) || []).filter(n => known.has(n) || vnames.includes(n)) }));
    // what exists in the schema(s) and is not read: counted in one query, reported only when present
    const gone = Object.fromEntries((await Q(`WITH ns AS (SELECT oid FROM pg_namespace WHERE nspname=ANY($1))
      SELECT 'matview' AS k, count(*)::int AS n FROM pg_class WHERE relkind='m' AND relnamespace IN (SELECT oid FROM ns)
      UNION ALL SELECT 'trigger', count(*)::int FROM pg_trigger tg JOIN pg_class c ON c.oid=tg.tgrelid WHERE c.relnamespace IN (SELECT oid FROM ns) AND NOT tg.tgisinternal
      UNION ALL SELECT 'sequence', count(*)::int FROM pg_class c WHERE c.relkind='S' AND c.relnamespace IN (SELECT oid FROM ns)
        AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.refclassid='pg_class'::regclass AND d.deptype IN ('a','i'))
      UNION ALL SELECT 'routine', count(*)::int FROM pg_proc p WHERE p.pronamespace IN (SELECT oid FROM ns) AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
      UNION ALL SELECT 'type', count(*)::int FROM pg_type t WHERE t.typtype IN ('e','d') AND t.typnamespace IN (SELECT oid FROM ns) AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid='pg_type'::regclass AND d.objid=t.oid AND d.deptype='e')
      UNION ALL SELECT 'partition', count(*)::int FROM pg_class WHERE relispartition AND relkind IN ('r','p') AND relnamespace IN (SELECT oid FROM ns)
      UNION ALL SELECT 'partitioned', count(*)::int FROM pg_class WHERE relkind='p' AND NOT relispartition AND relnamespace IN (SELECT oid FROM ns)
      UNION ALL SELECT 'inherits', count(DISTINCT i.inhrelid)::int FROM pg_inherits i JOIN pg_class c ON c.oid=i.inhrelid WHERE c.relkind='r' AND NOT c.relispartition AND c.relnamespace IN (SELECT oid FROM ns)`)).map(r => [r.k, r.n]));
    warnings.push(...skipped(gone.matview, 'materialized view(s)'), ...skipped(gone.trigger, 'trigger(s)'), ...skipped(gone.sequence, 'sequence(s) (not owned by a column)'), ...skipped(gone.routine, 'function(s)/procedure(s)'),
      ...(gone.type ? [`${gone.type} enum/domain type(s) are kept by name in the column types; their definitions are not imported.`] : []),
      ...(gone.inherits ? [`${gone.inherits} table(s) inherit from another table: they are imported as plain tables with all their columns; the inheritance is not imported.`] : []),
      ...(gone.partitioned ? [`${gone.partitioned} partitioned table(s) are imported as plain tables; their partitioning and ${gone.partition} partition(s) are not imported.`] : []));
    await client.query('ROLLBACK');
    return { schema: { tables: [...byOid.values()].map(({ attn, ...t }) => t), views, has: { names: true, comments: true, checks: false } }, warnings }; // checks: read for reverse engineering, but PostgreSQL rewrites the condition text, so a comparison cannot rely on it
  } catch (e) { throw plain ? tagPlain(e, cfg) : e; } finally { await client.end().catch(() => {}); }
}
// The schemas a PostgreSQL login can choose from (page 1 of the wizard) -> {schemas, warnings} (the plain-connection notice travels with the list); read-only like the rest.
async function listSchemasPostgres(cfg) {
  const { conn: client, plain } = await pgClient(cfg);
  try { return { schemas: (await client.query("SELECT nspname AS name FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY nspname")).rows.map(r => r.name), warnings: plain ? [plainWarning(cfg)] : [] }; } catch (e) { throw plain ? tagPlain(e, cfg) : e; } finally { await client.end().catch(() => {}); }
}

// ---------- MySQL / MariaDB ----------
async function introspectMysql(cfg) {
  const mysql = require('mysql2/promise');
  const { conn: c, plain } = await openWithTls(cfg, myOpen(ssl => {
    const verified = ssl && ssl.rejectUnauthorized === true;
    // mysql2 supplies neither a TLS host nor a servername for IP literals. On Node 24 the identity can then fall back to localhost, not the requested IP.
    if (verified && require('net').isIP(cfg.host.replace(/^\[(.*)\]$/, '$1'))) {
      throw Object.assign(new Error('MySQL/MariaDB cannot verify a TLS certificate by IP address. Use a DNS name listed in the server certificate.'), { code: 'MYSQL_TLS_IP_IDENTITY_UNAVAILABLE' });
    }
    // Packaged Electron ignores NODE_EXTRA_CA_CERTS: pass the OS trust store beside the default roots, without changing the Electron fuses.
    const ca = verified ? ['default', 'system'].flatMap(type => require('node:tls').getCACertificates(type)) : undefined;
    return mysql.createConnection({ host: cfg.host, port: cfg.port, user: cfg.user, password: cfg.password, database: cfg.database,
      ssl: verified ? { ...ssl, ca, verifyIdentity: true } : ssl || undefined, connectTimeout: 10000, multipleStatements: false });
  }), myNoTls);
  try {
    await c.query('SET SESSION TRANSACTION READ ONLY');
    const Q = async (sql) => { const rows = (await c.query({ sql, timeout: 30000 }, [cfg.database]))[0]; if (rows.length > LIMITS.rows) throw rowsCapError(); return rows; }; // (checked when the driver has the rows)
    // Only "this server has no such table or column" means the feature is absent (servers before 8.0 have no INVISIBLE indexes); a dead connection or a missing privilege is an error, not an answer.
    const absent = e => !!e && [1054, 1146, 1109].includes(e.errno); // ER_BAD_FIELD_ERROR, ER_NO_SUCH_TABLE, ER_UNKNOWN_TABLE (information_schema)
    const soft = async (sql) => { try { return await Q(sql); } catch (e) { if (absent(e)) return null; throw e; } };
    const warnings = plain ? [plainWarning(cfg)] : [], byName = new Map(), coll = new Map();
    warnings.unshift(...versionNotice('mysql', ((await Q('SELECT VERSION() AS v'))[0] || {}).v)); // (MariaDB says so in VERSION())
    // What the importer cannot read is kept on the table (`unread`, with the index name of an index), and its storage engine when it is not InnoDB: a Compare script that rebuilds the table, or writes an index of the same name, must not pretend it was not there.
    const unread = (t, text, index) => (t.unread || (t.unread = [])).push({ text, ...(index ? { index } : {}) });
    // MySQL 8.4+ refuses a foreign key on a non-unique key (ERROR 6125) unless restrict_fk_on_non_standard_key is OFF; 8.0 and MariaDB have no such variable (ERROR 1193) and accept it. A script that changes keys needs to know.
    const strictFk = await Q('SELECT @@restrict_fk_on_non_standard_key AS r').then(r => !r[0] || /^(1|ON)$/i.test(String(r[0].r)), e => { if (e && e.errno === 1193) return false; throw e; });
    const dbColl = ((await soft('SELECT DEFAULT_COLLATION_NAME AS c FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?')) || [])[0]; // what a table created by a script gets
    for (const t of await Q("SELECT TABLE_NAME AS name, TABLE_COMMENT AS comment, ENGINE AS engine, TABLE_COLLATION AS coll FROM information_schema.TABLES WHERE TABLE_SCHEMA=? AND TABLE_TYPE='BASE TABLE' ORDER BY 1 LIMIT " + (LIMITS.tables + 1))) {
      if (byName.size >= LIMITS.tables) throw tablesCapError();
      byName.set(t.name, { name: t.name, comment: t.comment || undefined, ...(t.engine && !/^innodb$/i.test(t.engine) ? { engine: t.engine } : {}), columns: [], pk: [], uniques: [], fks: [], indexes: [] });
      coll.set(t.name, t.coll);
      if (dbColl && t.coll && t.coll !== dbColl.c) unread(byName.get(t.name), `collation ${t.coll} of the table and its columns`);
    }
    const NUM = /^(tinyint|smallint|mediumint|int|integer|bigint|decimal|numeric|float|double|real|bit)\b/i;
    for (const k of await Q(`SELECT TABLE_NAME AS t, COLUMN_NAME AS name, COLUMN_TYPE AS type, IS_NULLABLE AS nullable, COLUMN_DEFAULT AS def, EXTRA AS extra, COLUMN_COMMENT AS comment, COLLATION_NAME AS coll
        FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME, ORDINAL_POSITION`)) {
      const t = byName.get(k.t); if (!t) continue;
      const extra = String(k.extra || '').toLowerCase(), generated = /generated/.test(extra) && !/default_generated/.test(extra);
      let def;
      if (k.def !== null && k.def !== undefined && !generated) {
        const s = String(k.def);
        def = /^current_timestamp(\(\d*\))?$/i.test(s) ? s
          : /default_generated/.test(extra) ? (/^\(.*\)$/s.test(s) && balanced(s.slice(1, -1)) ? s : `(${s})`) // an expression default needs its own parentheses (DEFAULT (uuid())); the server reports it without (`(a)+(b)` is not wrapped by its first and last)
          : /^bit\b/i.test(k.type) && /^b'[01]*'$/i.test(s) ? s // a bit literal, as the server reports it
          : NUM.test(k.type) && /^-?\d+(\.\d+)?$/.test(s) ? s : "'" + s.replace(/\\/g, '\\\\').replace(/'/g, "''") + "'"; // MySQL: backslash is an escape inside literals
      }
      if (generated) { warnings.push(`Generated column ${k.t}.${k.name}: imported as a plain column.`); unread(t, `generated column ${k.name} (its expression)`); }
      const upd = /on update (\S+)/i.exec(k.extra || ''); if (upd) { warnings.push(`Column ${k.t}.${k.name}: ON UPDATE ${upd[1]} not imported.`); unread(t, `ON UPDATE ${upd[1]} of column ${k.name}`); }
      if (dbColl && k.coll && k.coll !== dbColl.c && k.coll !== coll.get(k.t)) unread(t, `collation ${k.coll} of column ${k.name}`);
      t.columns.push({ name: k.name, type: k.type, nullable: String(k.nullable).toUpperCase() === 'YES', def, ai: /auto_increment/.test(extra), comment: k.comment || undefined });
    }
    const groups = new Map(), hidden = new Map(); // hidden: index -> the keyword that hides it (MySQL INVISIBLE; MariaDB IGNORED)
    for (const [column, test, word] of [['IS_VISIBLE', "'NO'", 'INVISIBLE'], ['IGNORED', "'YES'", 'IGNORED']]) {
      const rows = await soft(`SELECT DISTINCT TABLE_NAME AS t, INDEX_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? AND ${column}=${test}`);
      if (rows) { for (const r of rows) hidden.set(r.t + '\0' + r.name, word); break; }
    }
    for (const s of await Q(`SELECT TABLE_NAME AS t, INDEX_NAME AS name, NON_UNIQUE AS nu, SEQ_IN_INDEX AS seq, COLUMN_NAME AS col, SUB_PART AS sub, INDEX_TYPE AS kind, COLLATION AS dir
        FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=? ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`)) {
      const key = s.t + '\0' + s.name;
      if (!groups.has(key)) groups.set(key, { t: s.t, name: s.name, unique: !s.nu, rows: [] });
      groups.get(key).rows.push(s);
    }
    for (const g of groups.values()) {
      const t = byName.get(g.t); if (!t) continue;
      const cols = g.rows.map(r => r.col);
      if (g.name === 'PRIMARY') { t.pk = cols; t.pkName = 'PRIMARY'; continue; }
      const why = cols.some(c => c === null) ? 'expression' : g.rows.some(r => r.sub !== null) ? 'prefix' : !/^(BTREE|HASH)$/i.test(g.rows[0].kind) ? g.rows[0].kind : g.rows.some(r => r.dir === 'D') ? 'descending' : '';
      if (why) { warnings.push(`Index ${g.name} on ${g.t} (${why}) is not imported.`); unread(t, `index ${g.name} (${why})`, g.name); continue; }
      const word = hidden.get(g.t + '\0' + g.name);
      if (word) warnings.push(`Index ${g.name} on ${g.t}: ${word} not imported.`); // (read as a visible index; the schema keeps the keyword, so a rebuild writes it again)
      if (g.unique) { t.uniques.push({ name: g.name, cols }); if (word) unread(t, `${word} unique key ${g.name}`); } else t.indexes.push({ name: g.name, cols, unique: false, ...(word ? { hidden: word } : {}) });
    }
    const fkRows = new Map();
    for (const f of await Q(`SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS name, COLUMN_NAME AS col, ORDINAL_POSITION AS pos, REFERENCED_TABLE_NAME AS rt, REFERENCED_COLUMN_NAME AS rc, REFERENCED_TABLE_SCHEMA AS rs
        FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=? AND REFERENCED_TABLE_NAME IS NOT NULL ORDER BY TABLE_NAME, CONSTRAINT_NAME, ORDINAL_POSITION`)) {
      const key = f.t + '\0' + f.name;
      if (!fkRows.has(key)) fkRows.set(key, { name: f.name, t: f.t, rt: f.rt, rs: f.rs, cols: [], refCols: [] });
      const g = fkRows.get(key); g.cols.push(f.col); g.refCols.push(f.rc);
    }
    const rules = new Map((await Q('SELECT TABLE_NAME AS t, CONSTRAINT_NAME AS name, UPDATE_RULE AS u, DELETE_RULE AS d FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=?')).map(r => [r.t + '\0' + r.name, r]));
    for (const [key, g] of fkRows) {
      const t = byName.get(g.t); if (!t) continue;
      if (g.rs !== cfg.database) { warnings.push(`Foreign key ${g.t}(${g.cols}) references database ${g.rs}; skipped.`); continue; }
      const ru = rules.get(key) || {};
      t.fks.push({ name: g.name, cols: g.cols, refTable: g.rt, refCols: g.refCols, ...riActions(riWord(ru.d), riWord(ru.u)) });
    }
    const views = (await Q('SELECT TABLE_NAME AS name, VIEW_DEFINITION AS `sql` FROM information_schema.VIEWS WHERE TABLE_SCHEMA=? ORDER BY 1')).map(v => ({ name: v.name, sql: String(v.sql).trim() }));
    // CHECK constraints and triggers belong to a table and are lost when a script rebuilds it: each is kept on its table (`unread`) with its definition, so the rebuild's note can name it (a server without these views has none: absent, not an error)
    const clip = s => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > 300 ? s.slice(0, 300) + '...' : s; };
    const checks = (await soft("SELECT tc.TABLE_NAME AS t, tc.CONSTRAINT_NAME AS name, cc.CHECK_CLAUSE AS body FROM information_schema.TABLE_CONSTRAINTS tc JOIN information_schema.CHECK_CONSTRAINTS cc ON cc.CONSTRAINT_SCHEMA=tc.CONSTRAINT_SCHEMA AND cc.CONSTRAINT_NAME=tc.CONSTRAINT_NAME WHERE tc.CONSTRAINT_SCHEMA=? AND tc.CONSTRAINT_TYPE='CHECK' ORDER BY 1, 2")) || [];
    const triggers = (await soft('SELECT EVENT_OBJECT_TABLE AS t, TRIGGER_NAME AS name, ACTION_TIMING AS timing, EVENT_MANIPULATION AS ev, ACTION_STATEMENT AS body FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=? ORDER BY 1, 2')) || [];
    for (const r of checks) if (byName.has(r.t)) unread(byName.get(r.t), `CHECK constraint ${r.name}: ${clip(r.body)}`);
    for (const r of triggers) if (byName.has(r.t)) unread(byName.get(r.t), `trigger ${r.name} (${r.timing} ${r.ev}): ${clip(r.body)}`);
    for (const [label, n] of [['CHECK constraint(s)', checks.length], ['trigger(s)', triggers.length]]) if (n) warnings.push(`${n} ${label} not imported.`);
    for (const [label, sql] of [['stored routine(s)', 'SELECT count(*) AS n FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA=?'], ['event(s)', 'SELECT count(*) AS n FROM information_schema.EVENTS WHERE EVENT_SCHEMA=?']]) {
      const n = Number((((await soft(sql)) || [])[0] || {}).n); if (n) warnings.push(`${n} ${label} not imported.`);
    }
    const my = [...byName.values()].filter(t => /^myisam$/i.test(t.engine)).map(t => t.name);
    if (my.length) warnings.push(`${my.length} MyISAM table(s) (${my.slice(0, 5).join(', ')}${my.length > 5 ? ', ...' : ''}): MyISAM stores no foreign keys, so the relationships of these tables are not read.`);
    if (views.length && !require('./ddl.js').hasViews('mysql')) warnings.push(`${views.length} view(s) are imported into the model, but a MySQL script has no views: they are not written.`);
    const parts = (await soft('SELECT TABLE_NAME AS t, count(*) AS n FROM information_schema.PARTITIONS WHERE TABLE_SCHEMA=? AND PARTITION_NAME IS NOT NULL GROUP BY TABLE_NAME')) || []; // (servers without partitioning have no such table)
    if (parts.length) warnings.push(`${parts.length} partitioned table(s) are imported as plain tables; their partitioning and ${parts.reduce((s, r) => s + Number(r.n), 0)} partition(s) are not imported.`);
    for (const r of parts) if (byName.has(r.t)) unread(byName.get(r.t), `partitioning (${r.n} partition(s))`);
    return { schema: { tables: [...byName.values()], views, has: { names: true, comments: true, checks: false, ...(strictFk ? {} : { fkAnyKey: true }) } }, warnings };
  } catch (e) { throw plain ? tagPlain(e, cfg) : e; } finally { await c.end().catch(() => {}); }
}

module.exports = { createSecretFile, LIMITS, VERIFIED, versionNotice, tlsPlan, openWithTls, plainWarning, parseConn, connKey, scrub, redact, openSqlserver: mssqlClient, openOracle: oracleClient, openDb2: db2Client, introspectSqlite, introspectPostgres, introspectMysql, listSchemasPostgres, pgColumn, pgForeignKey, riWord,
  introspectSqlserver: mssqlReader.introspect, listSchemasSqlserver: mssqlReader.listSchemas, introspectOracle: oracleReader.introspect, listSchemasOracle: oracleReader.listSchemas, introspectDb2: db2Reader.introspect, listSchemasDb2: db2Reader.listSchemas, db2NoTls };
