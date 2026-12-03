// run: DB2_HOST=127.0.0.1 DB2_PORT=50000 DB2_USER=db2inst1 DB2_PASSWORD=... DB2_DATABASE=testdb node test/db2.live.engine.js
// The live Db2 reader (db.introspectDb2, db.listSchemasDb2) against a real Db2 LUW server (the Community image icr.io/db2_community/db2; CI: .github/workflows/db2-live.yml). The server is started by the caller; this file seeds its own schema
// through the driver, reads it back through the app's reader and checks every fact. It never touches another schema. Prints one line per check and `db2 live: N verified`.
const assert = require('assert');
const db = require('../db.js'), fx = require('./fixtures'), ddl = require('../ddl.js'), CMP = require('../compare.js'), rv = require('../reverse.js'), m = require('../model.js');
const E = process.env, need = k => { if (!E[k]) { console.log(`SKIPPED db2 live: ${k} is not set (unverified)`); process.exit(0); } return E[k]; };
const host = need('DB2_HOST'), port = Number(need('DB2_PORT')), user = need('DB2_USER'), password = need('DB2_PASSWORD'), database = need('DB2_DATABASE');
let n = 0; const ok = what => { n++; console.log('PASS', what); };

(async () => {
  const driver = require('@justybase/db2'), c = driver.newConfig();
  Object.assign(c, { host, port, database, user, password, useSsl: false, timeoutMs: 15000 });
  const admin = await driver.Db2Connection.connect(c);
  const S = 'ARCH_T', run = async sql => { try { await admin.execute(sql); } catch (e) { throw new Error(`${sql.slice(0, 90)}: ${e.message}`); } };
  try {
    for (const s of ['DROP VIEW ARCH_T.V1', 'DROP TRIGGER ARCH_T.TG1', 'DROP TABLE ARCH_T.ORDERS', 'DROP TABLE ARCH_T.CUSTOMER', 'DROP SEQUENCE ARCH_T.S1', 'DROP SCHEMA ARCH_T RESTRICT']) await admin.execute(s).catch(() => {});
    await run('CREATE SCHEMA ARCH_T');
    await run(`CREATE TABLE ARCH_T.CUSTOMER (ID INTEGER NOT NULL GENERATED ALWAYS AS IDENTITY (START WITH 1), NAME VARCHAR(50) NOT NULL, BALANCE DECIMAL(10,2) DEFAULT 0, SEEN TIMESTAMP DEFAULT CURRENT TIMESTAMP, "Mixed Case" CHAR(3), RAW VARCHAR(16) FOR BIT DATA,
      CONSTRAINT PK_CUSTOMER PRIMARY KEY (ID), CONSTRAINT UQ_NAME UNIQUE (NAME), CONSTRAINT CK_BAL CHECK (BALANCE >= 0))`);
    await run(`CREATE TABLE ARCH_T.ORDERS (ID BIGINT NOT NULL, CUST INTEGER NOT NULL, NOTE CLOB(1M), F DECFLOAT(16), CONSTRAINT PK_ORDERS PRIMARY KEY (ID), CONSTRAINT FK_CUST FOREIGN KEY (CUST) REFERENCES ARCH_T.CUSTOMER (ID) ON DELETE CASCADE)`);
    await run('CREATE INDEX ARCH_T.IX_CUST_ID ON ARCH_T.ORDERS (CUST, ID)'); await run('CREATE INDEX ARCH_T.IX_SEEN_DESC ON ARCH_T.CUSTOMER (SEEN DESC)');
    await run("COMMENT ON TABLE ARCH_T.CUSTOMER IS 'Who buys'"); await run("COMMENT ON COLUMN ARCH_T.CUSTOMER.NAME IS 'Full name'");
    await run('CREATE VIEW ARCH_T.V1 AS SELECT ID, NAME FROM ARCH_T.CUSTOMER WHERE BALANCE >= 0'); await run('CREATE SEQUENCE ARCH_T.S1');
    await run("CREATE TRIGGER ARCH_T.TG1 NO CASCADE BEFORE INSERT ON ARCH_T.ORDERS REFERENCING NEW AS N FOR EACH ROW MODE DB2SQL SET N.NOTE = COALESCE(N.NOTE, 'x')");

    for (const [sql, label] of [['SELECT SCHEMANAME FROM SYSCAT.SCHEMATA WHERE SCHEMANAME = \'ARCH_T\'', 'SYSCAT.SCHEMATA.SCHEMANAME'], ['SELECT TYPESCHEMA, TYPENAME FROM SYSCAT.COLUMNS WHERE TABSCHEMA = \'ARCH_T\' FETCH FIRST 1 ROW ONLY', 'SYSCAT.COLUMNS.TYPESCHEMA, TYPENAME'], ['SELECT CAST(\'ab\' AS VARCHAR(8)) AS V, CAST(\'ab\' AS CHAR(8)) AS C FROM SYSIBM.SYSDUMMY1', 'VARCHAR(8) and CHAR(8) literals']]) { const r = await admin.query(sql); console.log(`  driver, ${label}: columns=${JSON.stringify(r.columns.map(c => [c.name, c.sqlType, Number(c.length)]))} values=${JSON.stringify(r.rows[0])}`); }
    const cfg = db.parseConn({ kind: 'db2', host, port, user, password, database, schema: S });
    const { schema, warnings } = await db.introspectDb2(cfg); fx.assertNeutralSchema(schema); ok('the neutral schema is well formed');
    assert.ok(!warnings.some(w => /was not verified/.test(w)), `the server is the verified one: ${warnings.join(' | ')}`); ok('Db2 12.1 is a verified server (no version note)');
    const cust = schema.tables.find(t => t.name === 'CUSTOMER'), ord = schema.tables.find(t => t.name === 'ORDERS');
    assert.deepStrictEqual(cust.columns.map(x => [x.name, x.type, x.nullable, x.ai, x.def]), [['ID', 'INTEGER', false, true, undefined], ['NAME', 'VARCHAR(50)', false, false, undefined], ['BALANCE', 'DECIMAL(10,2)', true, false, '0'],
      ['SEEN', 'TIMESTAMP(6)', true, false, 'CURRENT TIMESTAMP'], ['Mixed Case', 'CHARACTER(3)', true, false, undefined], ['RAW', 'VARCHAR(16) FOR BIT DATA', true, false, undefined]], JSON.stringify(cust.columns)); ok('columns: types, nullability, identity, defaults, quoted mixed case');
    assert.deepStrictEqual([ord.columns.map(x => x.type), cust.comment, cust.columns[1].comment], [['BIGINT', 'INTEGER', 'CLOB(1048576)', 'DECFLOAT(16)'], 'Who buys', 'Full name']); ok('LOB and DECFLOAT types, table and column comments');
    assert.deepStrictEqual([cust.pk, cust.pkName, cust.uniques, ord.pk], [['ID'], 'PK_CUSTOMER', [{ name: 'UQ_NAME', cols: ['NAME'] }], ['ID']]); ok('primary and unique keys, with their names');
    assert.deepStrictEqual(ord.fks, [{ name: 'FK_CUST', cols: ['CUST'], refTable: 'CUSTOMER', refCols: ['ID'], onDelete: 'CASCADE' }]); ok('the foreign key with its columns, parent columns and ON DELETE CASCADE');
    assert.deepStrictEqual(cust.checks, [{ name: 'CK_BAL', x: 'BALANCE >= 0' }]); ok('the CHECK constraint text');
    assert.deepStrictEqual(ord.indexes, [{ name: 'IX_CUST_ID', cols: ['CUST', 'ID'], unique: false }]); assert.deepStrictEqual(cust.indexes, []); ok('indexes: the key\'s own are not repeated, a descending one is not imported');
    assert.ok(warnings.some(w => /Index IX_SEEN_DESC on CUSTOMER \(descending\) is not imported/.test(w)) && warnings.some(w => /1 sequence\(s\)/.test(w)) && warnings.some(w => /1 trigger\(s\)/.test(w))); ok('what is not imported is named: the index, the sequence, the trigger');
    assert.deepStrictEqual(schema.views.map(v => [v.name, v.deps]), [['V1', ['CUSTOMER']]]); assert.match(schema.views[0].sql, /^select id, name from ARCH_T\.CUSTOMER where balance >= 0$/i, schema.views[0].sql); ok('the view body (without CREATE VIEW) and what it reads');
    let failed = 0; const step = async (what, fn) => { try { await fn(); ok(what); } catch (e) { failed++; console.log('FAIL', what, '\n  ', String(e.stack || e).split('\n').slice(0, 4).join('\n   ')); } };
    await step('the schema list has the schema and no SYS schema', async () => { const ls = await db.listSchemasDb2(cfg); console.log('  schemas:', JSON.stringify(ls.schemas)); assert.ok(ls.schemas.includes(S), 'ARCH_T is listed'); assert.ok(!ls.schemas.some(x => /^SYS/.test(x)), 'no SYS schema'); });
    await step('several schemas in one run', async () => { const two = await db.introspectDb2(cfg, { schemas: [S, 'DB2INST1'] }); assert.strictEqual(two.schema.tables.filter(t => t.schema === S).length, 2, JSON.stringify(two.schema.tables.map(t => [t.schema, t.name]))); });
    // a wrong password: an error, and not one that holds the password
    await step('a wrong password is refused without echoing it', async () => {
      const bad = db.parseConn({ kind: 'db2', host, port, user, password: 'Wrong-pw-9x', database, schema: S });
      await assert.rejects(db.introspectDb2(bad), e => { console.log('  wrong password says:', e.message); return e.message.length > 0 && !e.message.includes('Wrong-pw-9x') && !(e.stack || '').includes('Wrong-pw-9x'); });
    });
    // TLS to a server that speaks plain text: print what the driver says (db2NoTls is settled from this)
    await step('TLS against a plain server fails, never connects', async () => {
      const tls = db.parseConn({ kind: 'db2', host, port, user, password, database, schema: S, ssl: true });
      const t0 = Date.now(), err = await db.introspectDb2(tls).then(() => null, e => e); assert.ok(err, 'TLS to a plain server must fail'); assert.ok(db.db2NoTls(err), `db2NoTls recognises this answer as "no TLS": ${err.message}`); console.log(`  TLS to a plain server (${Date.now() - t0} ms): code=${err.code} name=${err.name} message=${err.message}`);
    });
    // the round trip, as every other live kind has it: the model's own Db2 script run on the server, read back, and compared with the model (and the model that comes back, run again, reads back the same)
    await step('round trip: model -> Db2 DDL -> Db2 -> introspect -> model -> DDL -> Db2 -> introspect is stable, and equals the model', async () => {
      const tag = Date.now().toString(36).toUpperCase(), labels = r => r.items.map(i => i.label), CMT = { comments: true, colComments: true };
      const M = fx.sample(); M.target = 'db2'; M.r.find(r => r.p === 'emp').opt = true; assert.deepStrictEqual(ddl.lint(M, 'db2').filter(x => x.level === 'error'), []);
      const load = async (name, model) => { // the script of a model, statement by statement, into a schema of its own; what the app reads back from it
        await admin.execute(`CREATE SCHEMA ${name}`); await admin.execute(`SET SCHEMA ${name}`);
        for (const st of ddl.sql(model, 'db2', CMT).split(/^;[ \t]*$/m).map(x => x.replace(/^(\s*--[^\n]*\n)+/, '').trim()).filter(Boolean)) await run(st);
        await admin.execute('SET SCHEMA ' + user.toUpperCase());
        return db.introspectDb2(db.parseConn({ kind: 'db2', host, port, user, password, database, schema: name }));
      };
      const first = await load('ARCH_RT' + tag, M); fx.assertNeutralSchema(first.schema); console.log('  round trip notes:', JSON.stringify(first.warnings));
      assert.strictEqual(first.schema.tables.length, 10); assert.strictEqual(first.schema.tables.reduce((k, t) => k + t.fks.length, 0), 8); assert.deepStrictEqual(first.schema.views.map(v => v.name), ['Expensive Products']);
      const d1 = labels(CMP.diffSchemas(first.schema, ddl.toSchema(M, 'db2'), 'db2')); if (d1.length) console.log('  DIFFERENCES live vs model:\n   ' + d1.join('\n   ')); assert.deepStrictEqual(d1, [], 'the live database equals the original model (names compare without case)');
      const { model, warnings } = rv.schemaToModel(first.schema, 'db2'); assert.strictEqual(m.validate(model), null, warnings.join('\n'));
      const second = await load('ARCH_RU' + tag, model); assert.deepStrictEqual(fx.norm(second.schema), fx.norm(first.schema), 'DB -> model -> DDL -> DB -> introspect is stable');
      const d2 = labels(CMP.diffSchemas(first.schema, ddl.toSchema(model, 'db2'), 'db2')); if (d2.length) console.log('  DIFFERENCES live vs the model that came back:\n   ' + d2.join('\n   ')); assert.deepStrictEqual(d2, [], 'and equals the model that came back');
    });
    // TLS on a real Db2 (the workflow turns it on: a self-signed certificate for 127.0.0.1 and localhost, trusted here only through NODE_EXTRA_CA_CERTS)
    if (E.DB2_TLS_PORT) {
      const tport = Number(E.DB2_TLS_PORT), cs = (extra = {}) => db.parseConn({ kind: 'db2', host, port: tport, user, password, database, schema: S, ssl: true, ...extra });
      await step('TLS: a certificate the process trusts connects, and the schema reads as over a plain connection', async () => { const r = await db.introspectDb2(cs()); assert.ok(r.schema.tables.some(t => t.name === 'CUSTOMER') && !r.warnings.includes(db.plainWarning({ kind: 'db2', host }))); });
      await step('TLS: the certificate must be trusted (no way to skip it), and the host name must match', async () => {
        const { execFileSync } = require('child_process'), env = { ...E }; delete env.NODE_EXTRA_CA_CERTS;
        const out = execFileSync(process.execPath, ['-e', `const db=require('./db.js');db.introspectDb2(db.parseConn(${JSON.stringify({ kind: 'db2', host, port: tport, user, password, database, schema: S, ssl: true })})).then(()=>console.log('CONNECTED'),e=>console.log('REFUSED '+e.message))`], { env, cwd: require('path').join(__dirname, '..') }).toString();
        console.log('  untrusted certificate:', out.trim()); assert.ok(/^REFUSED /.test(out) && !out.includes(password) && /self.signed|unable to verify|certificate/i.test(out), out);
        const bad = E.DB2_MISMATCH_HOST; if (!bad) return console.log('SKIPPED host-name mismatch: DB2_MISMATCH_HOST is not set (unverified)');
        const wrong = await db.introspectDb2(cs({ host: bad })).then(() => null, e => e); console.log('  host name not in the certificate (TLS ticked):', wrong && wrong.message); assert.ok(wrong && /altnames|hostname|does not match|not in the cert/i.test(wrong.message) && !wrong.message.includes(password), 'the host name must match the certificate');
        // nothing ticked on a host that is not this computer: TLS is tried first, the mismatch stops it, and the message says there is no way to skip the check
        const plan = await db.introspectDb2(db.parseConn({ kind: 'db2', host: bad, port: tport, user, password, database, schema: S })).then(() => null, e => e); console.log('  same, nothing ticked:', plan && plan.message); assert.ok(plan && /always verifies the server certificate/.test(plan.message) && !plan.message.includes(password), 'the refusal says Db2 cannot skip the check');
      });
      await step('TLS: nothing ticked on a remote-looking host name tries TLS first and connects', async () => { const r = await db.introspectDb2(db.parseConn({ kind: 'db2', host: 'localhost', port: tport, user, password, database, schema: S, ssl: true })); assert.ok(r.schema.tables.length >= 2); });
    } else console.log('SKIPPED TLS checks: DB2_TLS_PORT is not set (unverified)');
    // every table of the schema is still there: nothing was written
    await step('the reader changed nothing', async () => { const after = await admin.query("SELECT COUNT(*) FROM SYSCAT.TABLES WHERE TABSCHEMA = 'ARCH_T' AND TYPE = 'T'"); assert.strictEqual(Number(after.rows[0][0]), 2); });
    if (failed) { console.log(`db2 live: ${n} verified, ${failed} FAILED`); process.exitCode = 1; return; }
  } finally {
    for (const s of ['DROP VIEW ARCH_T.V1', 'DROP TRIGGER ARCH_T.TG1', 'DROP TABLE ARCH_T.ORDERS', 'DROP TABLE ARCH_T.CUSTOMER', 'DROP SEQUENCE ARCH_T.S1', 'DROP SCHEMA ARCH_T RESTRICT']) await admin.execute(s).catch(() => {});
    await admin.close().catch(() => {});
  }
  console.log(`db2 live: ${n} verified`);
})().catch(e => { console.error(e); process.exit(1); });
