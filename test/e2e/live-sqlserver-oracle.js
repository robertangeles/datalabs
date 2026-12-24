// Browser tests: live SQL Server and Oracle in the Reverse Engineer wizard and the Compare wizard.
// The first round needs no server (the connection form per kind). The two rounds that drive the real wizards need a real server in rootless Podman, one container at a time, 127.0.0.1 and a random port:
//   MSSQL_PODMAN=1  SQL Server (default mcr.microsoft.com/mssql/server:2022-latest, container er-mssql-ui; MSSQL_IMAGE=...:2017-latest or :2019-latest runs another version, its tag joins the container name)
//   ORACLE_PODMAN=1 Oracle Database Free (container-registry.oracle.com/database/free:latest-lite, container er-oracle-ui2)
//   MYSQL_HOME=<an extracted MySQL Community tarball> (an isolated mysqld on 127.0.0.1 and a random port, no container)
// Without the variable the round throws Skip: the runner prints `SKIPPED <round>: <reason>` and counts it as unverified, never as a pass. A round that ran prints its server version in the PASS line. The databases are the odd ones of test/mssql.live.engine.js, test/oracle.live.engine.js and test/mysql.engine.js.
const assert = require('assert'), fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const { Skip, launch, stub, tmp, until, cmd } = require('../helpers');
const fx = require('../fixtures');

const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const WRONG = 'Wrong-Pw-9x!';
const gone = name => { try { execFileSync('podman', ['rm', '-f', '-t', '1', name], { stdio: 'ignore', timeout: 60000 }); } catch { /* none */ } };
// the connection page of the Reverse Engineer dialog
const fill = async (page, kind, s) => {
  await page.selectOption('#imp-kind', kind); await page.fill('#imp-host', s.host || '127.0.0.1'); await page.setChecked('#imp-plain', !!s.plain); await page.fill('#imp-port', String(s.port)); await page.fill('#imp-database', s.database); await page.fill('#imp-user', s.user); await page.fill('#imp-password', s.pw);
  if (await page.isVisible('#imp-schema')) await page.fill('#imp-schema', s.schema || ''); // (MySQL has no schema field: a database is the schema)
};
const notesText = page => page.evaluate(() => notes.join('\n'));
const OUTSIDE = /was not verified \(verified: /; // (db.js versionNotice: the one note a server that was not verified gets)
// the Compare wizard against a live database: target page -> options (or the error text). schemas: the ones to pick from the list ("Several schemas…"), none = the Schema field
async function compareTo(page, kind, s, schemas) {
  await page.selectOption('#viewmode', 'physical'); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
  await page.check('#cw-body input[value=live]'); await page.selectOption('#cw-db', kind);
  const conn = async () => { await page.fill('#cw-host', s.host || '127.0.0.1'); await page.setChecked('#cw-plain', !!s.plain); await page.fill('#cw-port', String(s.port)); await page.fill('#cw-database', s.database); await page.fill('#cw-user', s.user); await page.fill('#cw-password', s.pw); };
  await conn();
  if (schemas) { await page.click('#cw-schemas-load'); await until(page, () => document.getElementById('cw-schemas').options.length > 0); if (s.plain) assert.strictEqual(await page.textContent('#cw-schemas-note'), require('../../db.js').plainWarning({ kind, host: s.host }), 'the Compare wizard\'s list of schemas carries the plain-connection notice'); await page.selectOption('#cw-schemas', schemas); await page.fill('#cw-password', s.pw); } // (the list asks, then forgets the password)
  await page.click('#cw-next'); await until(page, () => cw.page !== 'target' || document.getElementById('cw-err').textContent.length > 0, undefined, 30000);
  const err = await page.evaluate(() => document.getElementById('cw-err').textContent); assert.strictEqual(err, '', 'the target was read: ' + err);
}
// The TLS policy and the plain-connection notice in both wizards, on a real server. 'localhost.' is not a loopback name for db.js (the trailing dot) but reaches the same published 127.0.0.1 port, so the policy applies as it does to a remote host.
// refusal (a server with no TLS: the Oracle Free listener has no TCPS): nothing ticked stops the connection with the refusal. With No encryption ticked the connection is plain and the notice is never lost: beside the list of schemas, in the error of a wrong password,
// in the notes of an import, and on the pages of the Compare wizard that follow the live target.
async function plainNotices(page, kind, s, { refusal } = {}) {
  const PN = require('../../db.js').plainWarning({ kind, host: 'localhost.' }), P = { ...s, host: 'localhost.', plain: true }, errText = () => page.evaluate(() => document.getElementById('imp-err').textContent);
  if (refusal) {
    await cmd(page, 'import'); await fill(page, kind, { ...s, host: 'localhost.' }); await page.click('#imp-go'); await until(page, () => document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
    const e = await errText(); assert.ok(e.startsWith('The server localhost. does not offer TLS: tick "No encryption" to connect without it.') && !(s.pw && e.includes(s.pw)) && !e.includes(PN), 'nothing ticked, no TLS: the connection stops: ' + e);
    await page.click('#imp-cancel');
  }
  await cmd(page, 'import'); await fill(page, kind, P);
  const hasList = await page.isVisible('#imp-schemas-load'); let first;
  if (hasList) { await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0, undefined, 30000); assert.strictEqual(await page.textContent('#imp-schemas-note'), PN, 'the list of schemas carries the notice'); first = await page.locator('#imp-schemas option').first().getAttribute('value'); }
  await page.fill('#imp-password', WRONG); await page.click('#imp-go'); await until(page, () => document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
  const bad = await errText(), stopped = kind === 'mysql' && /server key could not be trusted without TLS/.test(bad);
  assert.ok((stopped ? !bad.includes(PN) : bad.endsWith(` (${PN})`)) && !bad.includes(WRONG) && !(s.pw && bad.includes(s.pw)), 'a wrong password only carries the plaintext notice if login was not stopped first: ' + bad);
  await page.fill('#imp-password', s.pw); await page.click('#imp-go'); await until(page, () => document.getElementById('imp').open === false, undefined, 30000);
  assert.ok((await notesText(page)).split('\n').includes(PN), 'the notes of the import hold the notice');
  await page.selectOption('#viewmode', 'physical'); await compareTo(page, kind, P, hasList ? [first] : undefined); // (with a list: the Compare wizard's own schema list shows the notice too)
  assert.ok((await page.locator('.cw-live-notes').innerText()).split('\n').includes(PN), 'the Compare wizard shows the reader\'s notices (the plain-connection notice among them) on the pages after the live target'); await until(page, () => cw.page === 'options'); await page.click('#cw-cancel');
}
// options -> objects -> results. ignoreCase: true/false = tick/untick the General Options box by hand; undefined = leave the default (ticked for Oracle and Db2, which store CUSTOMER where the model says Customer; off for the others)
const toResults = async (page, ignoreCase) => {
  for (const p of ['options', 'objects']) { await until(page, p => cw.page === p, p); if (p === 'options' && ignoreCase !== undefined) { await page.click('#cw-body [data-ctab=general]'); await page.setChecked('#cw-body input[data-g=ignoreCase]', ignoreCase); } await page.click('#cw-next'); }
  await until(page, () => cw.page === 'results');
};

module.exports = test => {
  // ---- no server: what the form shows for each kind
  test('live-ui: the connection form knows SQL Server, Oracle and Db2 (ports, schemas, service name, authentication, no skip-verification for Oracle and Db2), in the Reverse Engineer dialog and in the Compare wizard', async () => {
    const { app, page } = await launch(tmp(), { panel: false });
    const WANT = { // port placeholder, schema placeholder, the label of the database field, schema rows, authentication row, skip-verification row (and its reason)
      postgres: { port: '5432', schema: 'public', label: 'Database', schemas: true, auth: false, insecure: true },
      mysql: { port: '3306', schema: '', label: 'Database', schemas: false, auth: false, insecure: true },
      sqlserver: { port: '1433', schema: 'dbo', label: 'Database', schemas: true, auth: true, insecure: true },
      oracle: { port: '1521', schema: "the login's own schema", label: 'Service name', schemas: true, auth: false, insecure: false },
      db2: { port: '50000', schema: "the login's own schema", label: 'Database', schemas: true, auth: false, insecure: false } };
    const check = async (p, kind) => {
      const w = WANT[kind], vis = id => page.isVisible(`#${p}-${id}`), at = (id, a) => page.getAttribute(`#${p}-${id}`, a), msg = `${p} ${kind}`;
      assert.strictEqual(await at('port', 'placeholder'), w.port, msg + ' port'); assert.strictEqual(await at('schema', 'placeholder'), w.schema, msg + ' schema placeholder');
      assert.strictEqual(await page.textContent(`#${p}-dblabel`), w.label, msg + ' label');
      assert.deepStrictEqual([await vis('schema-row'), await vis('schemas-load')], [w.schemas, w.schemas], msg + ' schema rows');
      assert.strictEqual(await vis('auth-row'), w.auth, msg + ' authentication row'); assert.strictEqual(await vis('domain-row'), false, msg + ' no domain until NTLM');
      assert.strictEqual(await vis('insecure-row'), w.insecure, msg + ' skip verification'); assert.strictEqual(await vis('insecure-note'), !w.insecure, msg + ' the reason is shown instead');
      if (!w.insecure) assert.ok(/always verifies the server certificate/.test(await page.textContent(`#${p}-insecure-note`)), msg + ' the one-line reason');
      assert.strictEqual(await page.getAttribute(`#${p}-database`, 'placeholder'), kind === 'oracle' ? 'e.g. FREEPDB1' : kind === 'db2' ? 'e.g. TESTDB' : '', msg);
    };
    await cmd(page, 'import');
    for (const kind of Object.keys(WANT)) { await page.selectOption('#imp-kind', kind); await check('imp', kind); }
    assert.deepStrictEqual(await page.locator('#imp-kind option').evaluateAll(o => o.map(x => x.value)), ['sqlite', 'postgres', 'mysql', 'sqlserver', 'oracle', 'db2'], 'Db2 (LUW, experimental) is offered beside the others');
    // SQL Server: a SQL login or NTLM (the domain only for NTLM); the other kinds send neither field
    await page.selectOption('#imp-kind', 'sqlserver'); await page.fill('#imp-host', 'h'); await page.fill('#imp-database', 'd'); await page.fill('#imp-user', 'u');
    assert.deepStrictEqual(await page.locator('#imp-auth option').allTextContents(), ['SQL login', 'Windows (NTLM) - not verified'], 'NTLM cannot be tried against a Linux SQL Server: its label says so');
    assert.deepStrictEqual(await page.evaluate(() => { const c = impConn(); return [c.authentication, c.domain]; }), ['default', ''], 'a SQL login by default');
    await page.selectOption('#imp-auth', 'ntlm'); assert.strictEqual(await page.isVisible('#imp-domain-row'), true); await page.fill('#imp-domain', 'CORP');
    assert.deepStrictEqual(await page.evaluate(() => { const c = impConn(); return [c.authentication, c.domain]; }), ['ntlm', 'CORP']);
    await page.selectOption('#imp-kind', 'postgres'); assert.strictEqual(await page.evaluate(() => 'authentication' in impConn() || 'domain' in impConn()), false, 'only SQL Server sends an authentication');
    // Oracle never sends "skip certificate verification", even if it was ticked for another kind
    await page.check('#imp-ssl'); await page.check('#imp-insecure'); assert.strictEqual(await page.evaluate(() => impConn().sslInsecure), true, 'PostgreSQL: skip verification reaches the connection');
    await page.selectOption('#imp-kind', 'oracle'); assert.deepStrictEqual(await page.evaluate(() => { const c = impConn(); return [c.ssl, c.sslInsecure]; }), [true, false], 'Oracle: TLS yes, skipping the certificate check never');
    await page.selectOption('#imp-kind', 'db2'); await page.check('#imp-ssl'); assert.deepStrictEqual(await page.evaluate(() => { const c = impConn(); return [c.kind, c.ssl, c.sslInsecure]; }), ['db2', true, false], 'Db2: TLS yes, skipping the certificate check never');
    // the schemas listed belong to the kind that was chosen
    await page.evaluate(() => { document.getElementById('imp-schemas').innerHTML = '<option>x</option>'; document.getElementById('imp-schemas').hidden = false; });
    await page.selectOption('#imp-kind', 'sqlserver'); assert.deepStrictEqual(await page.evaluate(() => [document.getElementById('imp-schemas').options.length, document.getElementById('imp-schemas').hidden]), [0, true]);
    await page.click('#imp-cancel');
    // the Compare wizard's live target: the same rules
    await page.selectOption('#viewmode', 'physical'); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
    await page.check('#cw-body input[value=live]');
    assert.deepStrictEqual(await page.locator('#cw-db option').evaluateAll(o => o.map(x => x.value)), ['sqlite', 'postgres', 'mysql', 'sqlserver', 'oracle', 'db2']);
    for (const kind of Object.keys(WANT)) { await page.selectOption('#cw-db', kind); await check('cw', kind); }
    await page.selectOption('#cw-db', 'sqlserver'); await page.selectOption('#cw-auth', 'ntlm'); assert.strictEqual(await page.isVisible('#cw-domain-row'), true); await page.fill('#cw-domain', 'CORP');
    await page.fill('#cw-host', 'h'); await page.fill('#cw-database', 'd'); await page.fill('#cw-user', 'u');
    await page.evaluate(() => { const s = document.getElementById('cw-schemas'); s.innerHTML = '<option>a</option><option>b</option><option>c</option>'; s.hidden = false; });
    await page.selectOption('#cw-schemas', ['a', 'c']);
    assert.deepStrictEqual(await page.evaluate(() => { const c = dbConn('cw', 'sqlserver'); return [c.schemas, c.authentication, c.domain]; }), [['a', 'c'], 'ntlm', 'CORP'], 'the Compare wizard sends every schema picked, and the authentication');
    await page.selectOption('#cw-db', 'oracle'); assert.deepStrictEqual(await page.evaluate(() => { const c = dbConn('cw', 'oracle'); return [c.sslInsecure, 'authentication' in c]; }), [false, false]);
    await page.click('#cw-cancel'); await close(app);
  });

  // ---- no server: Compare's Ignore Case. Oracle and Db2 write every name in upper case (CUSTOMER where the model says Customer), so the wizard offers the option ticked for them; the other kinds keep it off; the user's own choice always wins
  test('live-ui: the Compare wizard starts Ignore Case ticked for an Oracle or Db2 target and unticked for the others, and keeps what the user chose', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const f = path.join(tmp(), 'src.sql'); fs.writeFileSync(f, 'CREATE TABLE T1 (ID INTEGER NOT NULL, PRIMARY KEY (ID));\n');
    await page.evaluate(m => { load(m, null, true); }, fx.sample());
    const general = () => page.evaluate(() => cw.general.ignoreCase), ticked = async () => { await page.click('#cw-body [data-ctab=general]'); return page.isChecked('#cw-body input[data-g=ignoreCase]'); };
    const toOptions = async dialect => { // the target page -> the options page, against an SQL file of that platform
      await page.check('#cw-body input[value=sql]'); await page.selectOption('#cw-dialect', dialect); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
      await page.click('#cw-next'); await until(page, () => cw.page === 'options' || document.getElementById('cw-err').textContent.length > 0); assert.strictEqual(await page.evaluate(() => cw.page), 'options', dialect + ': ' + await page.textContent('#cw-err'));
    };
    await page.selectOption('#viewmode', 'physical'); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
    const seen = {};
    for (const d of ['postgres', 'oracle', 'db2', 'mysql', 'sqlserver', 'oracle']) { await toOptions(d); seen[d] = [await general(), await ticked()]; await page.click('#cw-back'); await until(page, () => cw.page === 'target'); }
    assert.deepStrictEqual(seen, { postgres: [false, false], oracle: [true, true], db2: [true, true], mysql: [false, false], sqlserver: [false, false] }, 'the default follows the target platform, in the model and on the page');
    // the user unticks it for Oracle: back and forth keeps that; so does a platform that would tick it
    await toOptions('oracle'); await ticked(); await page.uncheck('#cw-body input[data-g=ignoreCase]'); await page.click('#cw-back'); await until(page, () => cw.page === 'target');
    await toOptions('db2'); assert.strictEqual(await general(), false, 'what the user chose is kept'); await page.click('#cw-back'); await until(page, () => cw.page === 'target');
    assert.deepStrictEqual(errs, []); await page.click('#cw-cancel'); await close(app);
  });

  // ---- a real SQL Server
  test('live-mssql: the Reverse Engineer and Compare wizards on a real SQL Server (2022; MSSQL_IMAGE for 2017 or 2019) (schema list, Import, the wizard pages, notes, wrong password, remembered password, no version note, Compare converges)', async () => {
    const msc = require('../mssqlcluster');
    if (!msc.available) throw new Skip('MSSQL_PODMAN=1 is not set (the wizards were not run against a real SQL Server)');
    gone(msc.containerName('er-mssql-ui')); const ms = await msc.start('er-mssql-ui');
    try {
      const q = (sql, d = 'master') => msc.query(ms, 'SET QUOTED_IDENTIFIER ON\ngo\n' + sql, d);
      const fresh = d => q(`IF DB_ID('${d}') IS NOT NULL DROP DATABASE ${d}\ngo\nCREATE DATABASE ${d}`);
      for (let t = 0; ; t++) { try { await q('SELECT 1'); break; } catch (e) { if (t > 30) throw e; await new Promise(r => setTimeout(r, 2000)); } } // ("ready for client connections" comes a moment before the SA login works)
      await fresh('odd'); await q(require('../mssql.live.engine').ODD, 'odd');
      const M = fx.sample(); M.target = 'sqlserver'; M.r.find(r => r.p === 'emp').opt = true; M.e.flatMap(e => e.a).find(a => a.n === 'Joined').t = 'DATETIME'; // (as test/mssql.live.engine.js: the server refuses a TIMESTAMP default)
      const S = d => ({ port: ms.port, database: d, user: 'sa', pw: ms.pw });
      const ver = await q("SELECT CAST(SERVERPROPERTY('ProductVersion') AS varchar(32))"); // (the text the reader gives the version note: a real value in the shape it parses, so "no note" below is "verified", not "unread")
      assert.ok(/^(14|15|16)\.\d+\.\d+\.\d+$/.test(ver) && require('../../db.js').versionNotice('sqlserver', ver).length === 0, ver); console.log('   SQL Server ' + ver + ' (' + msc.image + ')'); // (2017, 2019 or 2022: the versions this suite verified)
      const ud = tmp(), { app, page } = await launch(ud, { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await stub(app, 'showMessageBox', { response: 0 });
      await app.evaluate(({ safeStorage }) => { // a keyring that works under the test display: the real setSecret/getSecret run on top of it
        safeStorage.isAsyncEncryptionAvailable = async () => true; safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
        safeStorage.encryptStringAsync = async v => Buffer.from(String(v).split('').reverse().join('')); safeStorage.decryptStringAsync = async b => ({ result: Buffer.from(b).toString().split('').reverse().join(''), shouldReEncrypt: false });
      });
      // page 1: the schema list, a wrong password, then the import of one schema
      await cmd(page, 'import'); await fill(page, 'sqlserver', S('odd'));
      await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0);
      assert.deepStrictEqual(await page.locator('#imp-schemas option').allTextContents(), ['dbo', 'hr', 'Sales Ops'], 'the system schemas and the fixed roles are not offered');
      await page.fill('#imp-password', WRONG); await page.click('#imp-go'); await until(page, () => document.getElementById('imp-err').textContent.length > 0);
      const bad = await page.textContent('#imp-err'); assert.ok(/Login failed for user 'sa'/.test(bad) && !bad.includes(WRONG) && !bad.includes(ms.pw), 'a wrong password shows the server\'s message and never a password: ' + bad);
      assert.strictEqual(await page.evaluate(() => document.getElementById('imp').open), true, 'the dialog stays open'); assert.strictEqual(await page.inputValue('#imp-password'), '', 'the field is cleared');
      await page.fill('#imp-password', ms.pw); await page.check('#imp-remember'); await page.click('#imp-go'); await until(page, () => M.e.length > 0, undefined, 30000);
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.views.length, M.target]), [9, 6, 1, 'sqlserver'], 'the odd database, schema dbo: nine tables, six keys, one view');
      let notes = await notesText(page);
      for (const w of ['1 trigger(s) not imported.', '1 stored procedure(s)/function(s) not imported.', 'Index ix_desc on Cust [odd] (descending) is not imported.', 'View v_secret: its definition is encrypted; skipped.', 'Column Cust [odd].Cust Id: IDENTITY(5,2) seed and increment not imported.']) assert.ok(notes.includes(w), w + '\n' + notes);
      assert.ok(!OUTSIDE.test(notes), 'SQL Server 2022 is a verified server: no version note\n' + notes);
      assert.ok((await page.evaluate(() => document.getElementById('toast').textContent)).startsWith('Imported 9 table(s), 6 relationship(s), 1 view(s).'));
      assert.ok((await page.evaluate(() => checksHtml())).includes('Import notes') && (await page.evaluate(() => checksHtml())).includes('1 trigger(s) not imported.'), 'the notes are in the model checks panel');
      assert.ok(!fs.readFileSync(path.join(ud, 'secrets.json'), 'utf8').includes(ms.pw), 'the saved password is stored encrypted'); assert.strictEqual(fs.statSync(path.join(ud, 'secrets.json')).mode & 0o777, 0o600, 'the file of saved passwords is owner-only');
      // the remembered password: a blank password reads with the saved one (the key is per kind, user, host, port and database)
      await cmd(page, 'import'); await fill(page, 'sqlserver', { ...S('odd'), pw: '' }); await page.click('#imp-go'); await until(page, () => document.getElementById('imp').open === false, undefined, 30000);
      assert.strictEqual(await page.evaluate(() => M.e.length), 9, 'the saved password was used');
      // the wizard pages: three schemas at once, with the key between them
      await cmd(page, 'import'); await fill(page, 'sqlserver', S('odd')); await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0);
      await page.selectOption('#imp-schemas', ['dbo', 'hr', 'Sales Ops']); await page.fill('#imp-password', ms.pw); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; });
      assert.strictEqual(await page.inputValue('#rv input[readonly] >> nth=2'), 'dbo, hr, Sales Ops', 'the owner list names the schemas');
      await page.check('#rv [data-rvinc=views]'); await page.click('#rv-next'); const listed =await page.locator('#rv [data-rvlist=s] option').allTextContents();
      assert.ok(listed.includes('Sales Ops.Deal') && listed.includes('hr.Emp') && listed.includes('dbo.Cust [odd]') && listed.length === 11, listed.join());
      await page.click('#rv-next'); await page.click('#rv-next'); await page.click('#rv-finish'); await until(page, () => M.e.length === 11);
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.views.length]), [11, 8, 2], 'three schemas: eleven tables, eight keys (the two between schemas included), two views');
      assert.ok(await page.evaluate(() => M.e.some(e => e.sc === 'Sales Ops' && e.n === 'Deal')), 'each table keeps its schema');
      notes = await notesText(page); assert.ok(!/not in the selected schemas/.test(notes) && !OUTSIDE.test(notes), notes);
      // Compare: against the three schemas (every one is sent), then the unchanged model against its own database
      await page.evaluate(m => { load(m, null, true); }, M);
      const rt = await page.evaluate(() => sql(M, M.target, { comments: true, colComments: true })); await fresh('rt'); await q(rt, 'rt'); // (the script of the model as the app holds it: its own names for the keys)
      await compareTo(page, 'sqlserver', S('odd'), ['dbo', 'hr', 'Sales Ops']);
      assert.ok(await page.evaluate(() => ['Deal', 'Emp', 'Region'].every(n => cw.other.tables.some(t => t.name === n))), 'the tables of all three schemas were read');
      await page.click('#cw-cancel');
      await compareTo(page, 'sqlserver', S('odd'), ['dbo']); assert.ok(await page.evaluate(() => !cw.other.tables.some(t => t.name === 'Deal') && cw.other.tables.some(t => t.name === 'Region')), 'one schema picked: one schema read'); await page.click('#cw-cancel');
      await compareTo(page, 'sqlserver', S('rt')); await toResults(page);
      assert.deepStrictEqual(await page.evaluate(() => cw.rows.map(r => r.kind + ':' + (r.cur || r.tgt))), [], 'the unchanged model and its own database have no difference');
      assert.ok(!(await page.evaluate(() => document.documentElement.innerHTML)).includes(ms.pw), 'no password in the page'); assert.deepStrictEqual(errs, []);
      await page.click('#cw-cancel'); await plainNotices(page, 'sqlserver', S('odd')); assert.deepStrictEqual(errs, []); await close(app);
      return `SQL Server ${ver}`;
    } finally { ms.stop(); }
  }, 900000);

  // ---- a real Oracle Database Free
  test('live-oracle: the Reverse Engineer and Compare wizards on a real Oracle Database Free (schema list, Import, the wizard pages, notes, wrong password, remembered password, no version note, no skip-verification, Compare converges)', async () => {
    const ora = require('../oracle.live.engine');
    if (!ora.available) throw new Skip('ORACLE_PODMAN=1 is not set (the wizards were not run against a real Oracle)');
    gone('er-oracle-ui2'); const o = await ora.start('er-oracle-ui2');
    try {
      const q = (sql, opts) => ora.query(o, sql, opts);
      const f = await q("SELECT regexp_replace(file_name, '[^/]+$', 'erts.dbf') FROM dba_data_files WHERE ROWNUM = 1;", { sys: true });
      await q(`CREATE TABLESPACE ERTS DATAFILE '${f}' SIZE 50M AUTOEXTEND ON NEXT 10M MAXSIZE 1G;`, { sys: true });
      await ora.fresh(o); await q(ora.ODD); await q(ora.ODD2, { user: ora.USER2 });
      const S = { port: o.port, database: ora.PDB, user: ora.USER, pw: o.pw };
      let oraVer; { const db = require('../../db.js'), { conn } = await db.openOracle(db.parseConn({ kind: 'oracle', host: '127.0.0.1', port: o.port, user: ora.USER, password: o.pw, database: ora.PDB })); // (the text the reader gives the version note: a real value in the shape it parses, so "no note" below is "verified", not "unread")
        try { assert.ok(/^23\.\d+(\.\d+)*$/.test(conn.oracleServerVersionString) && db.versionNotice('oracle', conn.oracleServerVersionString).length === 0, String(conn.oracleServerVersionString)); oraVer = conn.oracleServerVersionString; } finally { await conn.close(); } }
      const ud = tmp(), { app, page } = await launch(ud, { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await stub(app, 'showMessageBox', { response: 0 });
      await app.evaluate(({ safeStorage }) => {
        safeStorage.isAsyncEncryptionAvailable = async () => true; safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
        safeStorage.encryptStringAsync = async v => Buffer.from(String(v).split('').reverse().join('')); safeStorage.decryptStringAsync = async b => ({ result: Buffer.from(b).toString().split('').reverse().join(''), shouldReEncrypt: false });
      });
      await cmd(page, 'import'); await fill(page, 'oracle', S);
      assert.strictEqual(await page.textContent('#imp-dblabel'), 'Service name'); assert.strictEqual(await page.isVisible('#imp-insecure'), false, 'Oracle always verifies the certificate: no way to skip it'); assert.ok(await page.isVisible('#imp-insecure-note'));
      await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0, undefined, 30000);
      const listed = await page.locator('#imp-schemas option').allTextContents(); assert.ok(listed.includes('ERTEST') && listed.includes('ERTEST2') && !listed.some(x => /^(SYS|SYSTEM|XDB)$/.test(x)), listed.join());
      await page.fill('#imp-password', WRONG); await page.click('#imp-go'); await until(page, () => document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
      const bad = await page.textContent('#imp-err'); assert.ok(/ORA-01017/.test(bad) && !bad.includes(WRONG) && !bad.includes(o.pw), 'a wrong password shows the server\'s message and never a password: ' + bad);
      assert.strictEqual(await page.evaluate(() => document.getElementById('imp').open), true); assert.strictEqual(await page.inputValue('#imp-password'), '');
      await page.fill('#imp-password', o.pw); await page.check('#imp-remember'); await page.click('#imp-go'); await until(page, () => M.e.length > 0, undefined, 30000);
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.views.length, M.target]), [4, 3, 1, 'oracle'], 'the odd database, the login\'s own schema: four tables, three keys, one view (the schema field was blank)');
      let notes = await notesText(page);
      for (const w of ['1 materialized view(s) not imported.', '1 temporary table(s) not imported.', 'Index IX_DESC on CHILD (descending) is not imported.', 'Index IX_FN on CHILD (function-based) is not imported.', '1 trigger(s) (a value a trigger assigns is not a default) not imported.']) assert.ok(notes.includes(w), w + '\n' + notes);
      assert.ok(!OUTSIDE.test(notes), 'Oracle Database Free 23.26 is a verified server: no version note\n' + notes);
      assert.ok((await page.evaluate(() => document.getElementById('toast').textContent)).startsWith('Imported 4 table(s), 3 relationship(s), 1 view(s).'));
      assert.ok(!fs.readFileSync(path.join(ud, 'secrets.json'), 'utf8').includes(o.pw), 'the saved password is stored encrypted');
      await cmd(page, 'import'); await fill(page, 'oracle', { ...S, pw: '' }); await page.click('#imp-go'); await until(page, () => document.getElementById('imp').open === false, undefined, 30000);
      assert.strictEqual(await page.evaluate(() => M.e.length), 4, 'the saved password was used');
      await cmd(page, 'import'); await fill(page, 'oracle', S); await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0, undefined, 30000);
      await page.selectOption('#imp-schemas', ['ERTEST', 'ERTEST2']); await page.fill('#imp-password', o.pw); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; }, undefined, 30000);
      assert.strictEqual(await page.inputValue('#rv input[readonly] >> nth=2'), 'ERTEST, ERTEST2', 'the owner list names both schemas');
      await page.check('#rv [data-rvinc=views]'); await page.click('#rv-next'); const objs =await page.locator('#rv [data-rvlist=s] option').allTextContents(); assert.ok(objs.includes('ERTEST2.XCHILD') && objs.includes('ERTEST.Parent Tab') && objs.length === 5, objs.join());
      await page.click('#rv-next'); await page.click('#rv-next'); await page.click('#rv-finish'); await until(page, () => M.e.length === 5);
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.views.length]), [5, 4, 2], 'two schemas: five tables, four keys (the one between schemas included), two views');
      assert.ok(await page.evaluate(() => M.e.some(e => e.sc === 'ERTEST2' && e.n === 'XCHILD')), 'each table keeps its schema'); notes = await notesText(page); assert.ok(!/not in the selected schemas/.test(notes) && !OUTSIDE.test(notes), notes);
      // Compare: both schemas of the odd database are read; then the unchanged model against its own database
      const M2 = fx.sample(); M2.target = 'oracle'; M2.r.find(r => r.p === 'emp').opt = true;
      await page.evaluate(m => { load(m, null, true); }, M2);
      await compareTo(page, 'oracle', S, ['ERTEST', 'ERTEST2']); assert.ok(await page.evaluate(() => ['CHILD', 'XCHILD'].every(n => cw.other.tables.some(t => t.name === n))), 'the tables of both schemas were read');
      assert.strictEqual(await page.isVisible('#cw-insecure-row'), false, 'the Compare wizard does not offer skipping the certificate check for Oracle either'); await page.click('#cw-cancel');
      await ora.fresh(o, [ora.USER]); await q(await page.evaluate(() => sql(M, M.target, { comments: true, colComments: true }))); // (the script of the model as the app holds it)
      await compareTo(page, 'oracle', S); await until(page, () => cw.page === 'options'); await page.click('#cw-body [data-ctab=general]');
      assert.strictEqual(await page.isChecked('#cw-body input[data-g=ignoreCase]'), true, 'Oracle stores CUSTOMER where the model says Customer: Ignore Case starts ticked');
      await toResults(page); // (nothing ticked by hand)
      assert.deepStrictEqual(await page.evaluate(() => cw.rows.map(r => r.kind + ':' + (r.cur || r.tgt))), [], 'the unchanged model and its own database have no difference, with Ignore Case as the wizard offers it'); await page.click('#cw-cancel');
      await compareTo(page, 'oracle', S); await toResults(page, false);
      assert.ok((await page.evaluate(() => cw.rows.length)) > 0, 'the user can untick it: then every table is "different", CUSTOMER in the database, Customer in the model');
      assert.ok(!(await page.evaluate(() => document.documentElement.innerHTML)).includes(o.pw), 'no password in the page'); assert.deepStrictEqual(errs, []);
      await page.click('#cw-cancel'); await plainNotices(page, 'oracle', S, { refusal: true }); assert.deepStrictEqual(errs, []); await close(app);
      return `Oracle Database ${oraVer}`;
    } finally { o.stop(); }
  }, 1500000);

  // ---- a real MySQL (an isolated mysqld from an extracted Community tarball)
  test('live-mysql: a cold password login shows verified TLS guidance and imports after enabling TLS', async () => {
    const myc = require('../mysqlcluster');
    if (!myc.available) throw new Skip('MYSQL_HOME is not set (MySQL TLS import was not run)');
    const my = await myc.start([], true);
    let app;
    try {
      const login = { host: 'localhost', port: my.port, database: 'tls_test', user: 'schema_reader', pw: 'fixture-password' };
      await myc.query(my, "CREATE DATABASE tls_test; CREATE TABLE tls_test.tls_table (id INT PRIMARY KEY); CREATE USER 'schema_reader'@'%' IDENTIFIED BY 'fixture-password' REQUIRE SSL; GRANT SELECT ON tls_test.* TO 'schema_reader'@'%'");
      const launched = await launch(tmp(), { panel: false, env: { SSL_CERT_FILE: my.cert } });
      app = launched.app; const { page } = launched;
      await stub(app, 'showMessageBox', { response: 0 });
      await cmd(page, 'import'); await fill(page, 'mysql', login); await page.click('#imp-go');
      await until(page, () => document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
      const refusal = await page.textContent('#imp-err');
      assert.match(refusal, /Use TLS.*certificate verification enabled.*DNS name/);
      assert.ok(!refusal.includes(login.pw));
      assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'the refused login cannot import anything');
      await page.check('#imp-ssl'); assert.strictEqual(await page.evaluate(() => impConn().sslInsecure), false);
      await page.fill('#imp-password', login.pw);
      await page.click('#imp-go'); await until(page, () => M.e.length > 0 || document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
      assert.strictEqual(await page.textContent('#imp-err'), '');
      assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['tls_table']);
    } finally { try { if (app) await close(app); } finally { my.stop(); } }
  }, 120000);
  test('live-mysql: the Reverse Engineer and Compare wizards on a real MySQL (Import of the odd database, notes, no version note, the unchanged model against its own database converges)', async () => {
    const myc = require('../mysqlcluster');
    if (!myc.available) throw new Skip('MYSQL_HOME is not set (the wizards were not run against a real MySQL)');
    const my = await myc.start();
    try {
      const q = (sql, d = 't') => myc.query(my, sql, d), eng = require('../mysql.engine');
      await q('DROP DATABASE IF EXISTS t; CREATE DATABASE t; DROP DATABASE IF EXISTS other; CREATE DATABASE other; CREATE TABLE other.o (id INT PRIMARY KEY)', ''); await q(eng.ODD); await q(eng.ODD_X);
      const ver = await q('SELECT VERSION()', ''); assert.ok(require('../../db.js').versionNotice('mysql', ver).length === 0, ver); console.log('   MySQL ' + ver);
      const S = { port: my.port, database: 't', user: 'root', pw: '' };
      const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await stub(app, 'showMessageBox', { response: 0 });
      await cmd(page, 'import'); await fill(page, 'mysql', S); await page.click('#imp-go'); await until(page, () => M.e.length > 0 || document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
      assert.strictEqual(await page.textContent('#imp-err'), '', 'the import ran'); assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.views.length, M.target]), [6, 6, 1, 'mysql'], 'the odd database: six tables, six keys (the key into another database is not one of them), one view');
      const notes = await notesText(page);
      for (const w of ['1 CHECK constraint(s) not imported.', 'Index ix_desc on Odd Table (descending) is not imported.', 'Index ix_func on Odd Table (expression) is not imported.', 'Index ft_t on Odd Table (FULLTEXT) is not imported.', 'Foreign key xdb(oid) references database other; skipped.', 'Generated column Odd Table.g: imported as a plain column.',
        '1 MyISAM table(s) (nopk): MyISAM stores no foreign keys, so the relationships of these tables are not read.']) assert.ok(notes.includes(w), w + '\n' + notes);
      assert.ok(!OUTSIDE.test(notes), 'MySQL 8.4 is a verified server: no version note\n' + notes);
      assert.ok((await page.evaluate(() => document.getElementById('toast').textContent)).startsWith('Imported 6 table(s), 6 relationship(s), 1 view(s).'));
      assert.deepStrictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Odd Table').a.filter(a => a.pk).map(a => a.n)), ['Weird`Name', 'a b'], 'the quoted names of the composite key');
      // Compare: the unchanged model against the database written from it (nothing ticked: MySQL keeps case)
      const M2 = fx.sample(); M2.target = 'mysql'; Object.assign(M2, { platform: 'mysql', version: 'MySQL 8.x' }); M2.r.find(r => r.p === 'emp').opt = true;
      await page.evaluate(m => { load(m, null, true); }, M2);
      await q('DROP DATABASE t; CREATE DATABASE t', ''); await q(await page.evaluate(() => sql(M, M.target, { comments: true, colComments: true })));
      await compareTo(page, 'mysql', S); await until(page, () => cw.page === 'options'); await page.click('#cw-body [data-ctab=general]');
      assert.strictEqual(await page.isChecked('#cw-body input[data-g=ignoreCase]'), false, 'MySQL: Ignore Case stays as it was (unticked)'); await toResults(page);
      assert.deepStrictEqual(await page.evaluate(() => cw.rows.map(r => r.kind + ':' + (r.cur || r.tgt))), [], 'the unchanged model and its own database have no difference');
      await page.click('#cw-cancel'); await plainNotices(page, 'mysql', S); assert.deepStrictEqual(errs, []); await close(app);
      return `MySQL ${ver}`;
    } finally { my.stop(); }
  }, 300000);
  // ---- a real Db2 LUW (the server is started by the caller: .github/workflows/db2-live.yml; DB2_HOST, DB2_PORT, DB2_USER, DB2_PASSWORD, DB2_DATABASE)
  test('live-db2: the Reverse Engineer and Compare wizards on a real Db2 LUW (schema list, Import, the notes, wrong password, Compare reads it, no version note)', async () => {
    const E = process.env; if (!E.DB2_HOST || !E.DB2_PASSWORD) throw new Skip('DB2_HOST and DB2_PASSWORD are not set (the wizards were not run against a real Db2)');
    const s = { host: E.DB2_HOST, port: Number(E.DB2_PORT || 50000), database: E.DB2_DATABASE || 'testdb', user: E.DB2_USER || 'db2inst1', pw: E.DB2_PASSWORD, schema: 'ARCH_UI' };
    const driver = require('@justybase/db2'), c = driver.newConfig(); Object.assign(c, { host: s.host, port: s.port, database: s.database, user: s.user, password: s.pw, useSsl: false, timeoutMs: 15000 });
    const admin = await driver.Db2Connection.connect(c), drop = async () => { for (const x of ['DROP VIEW ARCH_UI.V1', 'DROP TABLE ARCH_UI.ORDERS', 'DROP TABLE ARCH_UI.CUSTOMER', 'DROP SCHEMA ARCH_UI RESTRICT']) await admin.execute(x).catch(() => {}); };
    try {
      await drop(); for (const x of ['CREATE SCHEMA ARCH_UI', 'CREATE TABLE ARCH_UI.CUSTOMER (ID INTEGER NOT NULL GENERATED ALWAYS AS IDENTITY, NAME VARCHAR(50) NOT NULL, CONSTRAINT PK_C PRIMARY KEY (ID))',
        'CREATE TABLE ARCH_UI.ORDERS (ID INTEGER NOT NULL, CUST INTEGER NOT NULL, CONSTRAINT PK_O PRIMARY KEY (ID), CONSTRAINT FK_O FOREIGN KEY (CUST) REFERENCES ARCH_UI.CUSTOMER (ID))', 'CREATE VIEW ARCH_UI.V1 AS SELECT ID, NAME FROM ARCH_UI.CUSTOMER']) await admin.execute(x);
      const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await stub(app, 'showMessageBox', { response: 0 });
      await cmd(page, 'import'); await fill(page, 'db2', s);
      await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0, undefined, 30000);
      const listed = await page.locator('#imp-schemas option').allTextContents(); assert.ok(listed.includes('ARCH_UI') && !listed.some(x => /^SYS/.test(x)), listed.join());
      await page.fill('#imp-password', WRONG); await page.click('#imp-go'); await until(page, () => document.getElementById('imp-err').textContent.length > 0, undefined, 30000);
      const bad = await page.textContent('#imp-err'); assert.ok(/authentication failed/i.test(bad) && !bad.includes(WRONG) && !bad.includes(s.pw), 'a wrong password shows the server\'s message and never a password: ' + bad);
      assert.strictEqual(await page.evaluate(() => document.getElementById('imp').open), true, 'the dialog stays open'); assert.strictEqual(await page.inputValue('#imp-password'), '', 'the field is cleared');
      await page.fill('#imp-password', s.pw); await page.click('#imp-go'); await until(page, () => M.e.length > 0, undefined, 30000);
      assert.deepStrictEqual(await page.evaluate(() => [M.e.length, M.r.length, M.views.length, M.target]), [2, 1, 1, 'db2'], 'two tables, the key between them, one view');
      const notes = await notesText(page); assert.ok(!OUTSIDE.test(notes), 'Db2 12.1.5 is a verified server: no version note\n' + notes);
      assert.ok((await page.evaluate(() => document.getElementById('toast').textContent)).startsWith('Imported 2 table(s), 1 relationship(s), 1 view(s).'));
      await compareTo(page, 'db2', s, ['ARCH_UI']); assert.ok(await page.evaluate(() => ['CUSTOMER', 'ORDERS'].every(n => cw.other.tables.some(t => t.name === n))), 'Compare read the tables');
      assert.ok(!(await page.evaluate(() => document.documentElement.innerHTML)).includes(s.pw), 'no password in the page'); await page.click('#cw-cancel'); assert.deepStrictEqual(errs, []); await close(app);
      return 'Db2 ' + (await admin.query('SELECT SERVICE_LEVEL FROM SYSIBMADM.ENV_INST_INFO')).rows[0][0].trim();
    } finally { await drop(); await admin.close().catch(() => {}); }
  }, 300000);
};
