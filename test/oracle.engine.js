// Oracle checks for test/engines.js: the generated DDL executed by a throwaway Oracle Database Free under rootless Podman (ORACLE_PODMAN=1). Own container name, 127.0.0.1 and a random port only; never touches another container.
// Client: the sqlplus inside the container, script on stdin. The app writes every statement as "...\n;" and every PL/SQL block as "...\n/", which is SQL*Plus's own syntax. WHENEVER SQLERROR EXIT stops at the first error.
const { execFileSync, spawn } = require('child_process');
const crypto = require('crypto');
const assert = require('assert');
const PL = require('../platforms.js');

const NAME = 'er-oracle-test', IMAGE = process.env.ORACLE_IMAGE || 'container-registry.oracle.com/database/free:latest-lite', PDB = 'FREEPDB1', USER = 'ERTEST';
exports.available = process.env.ORACLE_PODMAN === '1';

const start = async () => {
  const pw = 'Aa1' + crypto.randomBytes(12).toString('hex'), env = { ...process.env, ORACLE_PWD: pw }; // the password travels by environment, never in an argument list or the output
  const podman = (...a) => execFileSync('podman', a, { stdio: 'pipe', timeout: 120000, env }).toString();
  const stop = () => { try { podman('rm', '-f', '-t', '1', NAME); } catch {} };
  const port = 55900 + Math.floor(Math.random() * 100);
  podman('run', '-d', '--name', NAME, '--memory=4g', '--memory-swap=4g', '-p', `127.0.0.1:${port}:1521`, '-e', 'ORACLE_PWD', IMAGE);
  process.once('exit', stop);
  for (let t = 0; t < 300; t++) { // up to 600 s for the first start (it creates the database)
    if (/DATABASE IS READY TO USE!/.test(podman('logs', NAME))) return { pw, port, stop };
    await new Promise(r => setTimeout(r, 2000));
  }
  stop(); throw new Error('Oracle did not become ready');
};

// Runs a script through sqlplus: as the schema user by default, or as SYS inside the pluggable database. Resolves to the output, rejects with the server's own text ("ORA-02291: ...").
// `keep` (a batch of independent statements) continues after errors, and the caller reads the ORA- lines.
const query = (o, sql, { sys = false, keep = false } = {}) => new Promise((res, rej) => {
  const p = spawn('podman', ['exec', '-i', NAME, 'sqlplus', '-L', '-S', '/nolog'], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  p.on('close', code => { out = out.split(o.pw).join('***').trim(); (code && !keep) ? rej(new Error(out)) : res(out); }); // (the server echoes a failed statement, and CREATE USER carries the password)
  p.stdin.end([`WHENEVER SQLERROR ${keep ? 'CONTINUE' : 'EXIT FAILURE'}`, 'SET ECHO OFF FEEDBACK OFF HEADING OFF PAGESIZE 0 LINESIZE 2000 LONG 100000 TRIMSPOOL ON DEFINE OFF',
    sys ? `CONNECT sys/${o.pw}@localhost:1521/${PDB} AS SYSDBA` : `CONNECT ${USER}/${o.pw}@localhost:1521/${PDB}`, sql, 'EXIT'].join('\n') + '\n');
});

exports.run = async ({ ddl, sample, CMT, note, typemap }) => {
  if (!exports.available) return note('oracle', 'UNVERIFIED (set ORACLE_PODMAN=1 to run the generated DDL in Oracle Database Free under rootless Podman; the unit tests only check the text)');
  const o = await start(), q = (sql, opts) => query(o, sql, opts), xmlUnverified = new Set(); // the grids whose XML cell the image could not check
  const fresh = async () => q(`BEGIN FOR u IN (SELECT username FROM dba_users WHERE username = '${USER}') LOOP EXECUTE IMMEDIATE 'DROP USER ${USER} CASCADE'; END LOOP; END;\n/\n` +
    `CREATE USER ${USER} IDENTIFIED BY "${o.pw}" DEFAULT TABLESPACE ERTS QUOTA UNLIMITED ON ERTS;\nGRANT CREATE SESSION, CREATE TABLE, CREATE VIEW, CREATE SEQUENCE, CREATE TRIGGER, CREATE PROCEDURE, CREATE TYPE TO ${USER};`, { sys: true });
  try {
    const f = await q("SELECT regexp_replace(file_name, '[^/]+$', 'erts.dbf') FROM dba_data_files WHERE ROWNUM = 1;", { sys: true });
    await q(`CREATE TABLESPACE ERTS DATAFILE '${f}' SIZE 50M AUTOEXTEND ON NEXT 10M MAXSIZE 1G;`, { sys: true }); // the Free image's pluggable database defaults to SYSTEM, which refuses VECTOR columns (ORA-43853: not an automatic-segment-space tablespace)
    for (const version of [null, 'Oracle 19c', 'Oracle 26ai']) {
      const M = sample(); M.target = 'oracle'; if (version) Object.assign(M, { platform: 'oracle', version });
      M.r.find(r => r.p === 'emp').opt = true;
      assert.deepStrictEqual(ddl.lint(M, 'oracle').filter(x => x.level === 'error'), []);
      const tag = version || 'legacy grid', sql = ddl.sql(M, 'oracle', CMT);
      await fresh(); await q(sql);
      assert.strictEqual(await q("SELECT count(*) FROM user_tables;"), '10', tag);
      assert.strictEqual(await q("SELECT count(*) FROM user_constraints WHERE constraint_type = 'R';"), '8', tag);
      assert.strictEqual(await q("SELECT constraint_name FROM user_constraints WHERE table_name = 'CUSTOMER' AND constraint_type = 'P';"), 'PK1', 'the primary key keeps its modelled name');
      assert.strictEqual(await q("SELECT constraint_name FROM user_constraints WHERE table_name = 'Customer Order' AND constraint_type = 'R';"), 'REFCUSTOMER1', 'and so does the foreign key');
      await q("INSERT INTO Customer (Email) VALUES ('a@x');");
      assert.strictEqual(await q('SELECT Id FROM Customer;'), '1', 'identity assigned an id');
      await assert.rejects(q("INSERT INTO Customer (Id, Email) VALUES (5, 'b@x');"), /ORA-32795/, 'GENERATED ALWAYS refuses an explicit id');
      await q('INSERT INTO "Customer Order" (Customer_Id) VALUES (1);');
      await assert.rejects(q('INSERT INTO "Customer Order" (Customer_Id) VALUES (99);'), /ORA-02291/, 'FK enforced');
      await assert.rejects(q('INSERT INTO "Customer Order" (Customer_Id) VALUES (NULL);'), /ORA-01400/, 'mandatory parent => NOT NULL');
      await assert.rejects(q("INSERT INTO Customer (Email) VALUES ('a@x');"), /ORA-00001/, 'unique enforced');
      await assert.rejects(q('DELETE FROM Customer;'), /ORA-02292/, 'a parent with children cannot go');
      await q('INSERT INTO Employee ("Parent Id") VALUES (NULL);'); // recursive FK is nullable
      await q('INSERT INTO Party (Id) VALUES (DEFAULT);');
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (7);'), /ORA-02291/, 'subtype key must exist in supertype');
      await q("INSERT INTO Person (Party_Id, Name) VALUES (1, 'p');");
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (1);'), /ORA-00001.*PK8/s, 'subtype key is the PK');
      const col = (t, c) => q(`SELECT data_type || '(' || coalesce(nullif(char_length, 0), data_precision) || ',' || data_scale || ')' FROM user_tab_columns WHERE table_name = '${t}' AND column_name = '${c}';`);
      assert.strictEqual(await col('CUSTOMER', 'EMAIL'), 'VARCHAR2(120,)'); assert.strictEqual(await col('PRODUCT', 'PRICE'), 'NUMBER(10,2)');
      assert.strictEqual(await col('CUSTOMER', 'ACTIVE'), version === 'Oracle 26ai' ? 'BOOLEAN(,)' : 'NUMBER(1,0)', 'the logical BOOLEAN of each grid');
      assert.strictEqual(await q("SELECT comments FROM user_col_comments WHERE table_name = 'CUSTOMER' AND column_name = 'EMAIL';"), "Login address (it's unique) \\ really", 'column comment with a quote and a backslash survives');
      assert.strictEqual(await q("SELECT comments FROM user_tab_comments WHERE table_name = 'CUSTOMER';"), 'A person who buys things');
      assert.strictEqual(await q("SELECT uniqueness FROM user_indexes WHERE index_name = 'IX_PRODUCT_SKU';"), 'UNIQUE', 'unique index created');
      assert.strictEqual(await q('SELECT count(*) FROM "Expensive Products";'), '0', 'the view is valid against its table');
      assert.strictEqual(await q("SELECT generation_type FROM user_tab_identity_cols WHERE table_name = 'CUSTOMER';"), 'ALWAYS');
      // every logical type, one column each, in one session that goes on after an error: the server accepts what the grid maps, and only the unmapped/placeholder ones are rejected
      const types = typemap.LOGICAL_LIST, script = ['DROP TABLE IF EXISTS T PURGE;'], want = [], prof = version ? PL.resolve('oracle', 'oracle', version) : PL.defaultProfile('oracle');
      await fresh();
      for (const t of types) {
        const T = { v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true, ai: true }, { id: 'c', n: 'C', t, pk: false }] }], r: [], views: [], target: 'oracle' }; if (version) Object.assign(T, { platform: 'oracle', version });
        script.push('DROP TABLE IF EXISTS T PURGE;', 'PROMPT @@' + t, ddl.sql(T, 'oracle', { header: false }));
        if (ddl.lint(T, 'oracle').some(x => x.refused) || /\bIDENTITY\b/i.test(typemap.mapLogical(t, 'oracle', prof))) want.push(t); // marked (platforms/oracle.js rejects), or the cell is an IDENTITY of its own (legacy SERIAL): the harness's Id key is already the table's one identity column (ORA-30669)
      }
      const bad = [], errs = {}; let cur;
      for (const l of (await q(script.join('\n'), { keep: true })).split('\n')) { const g = /^@@(.+)$/.exec(l); if (g) cur = g[1]; else if (cur && /ORA-\d+|SP2-\d+/.test(l) && !errs[cur]) { bad.push(cur); errs[cur] = l.trim(); } }
      if (/unable to load XDB/.test(errs.XML)) { bad.splice(bad.indexOf('XML'), 1); xmlUnverified.add(tag); } // the lite image has no XML DB (ORA-00600 on any XMLType column); the full image takes it: the XML cell is then unchecked, and the note below says so
      assert.ok(want.length, tag + ': some cells are marked'); assert.deepStrictEqual(bad, want, tag + ': the server refuses what is marked and nothing else (rejected: ' + JSON.stringify(errs) + ')');
    }
    note('oracle: DDL executes in a real server (legacy grid, 19c, 26ai); FKs, NOT NULL, UNIQUE, identity, PK names, comments, view, types behave' + (xmlUnverified.size ? ', except the XML type' : ''), 'VERIFIED');
    if (xmlUnverified.size) note(`oracle: the XML type cell (${[...xmlUnverified].join(', ')})`, 'UNVERIFIED (this lite image has no XML DB, so a refused XMLType column proves nothing about the cell; run the full Oracle image)');
  } finally { o.stop(); }
};

// The cells the server rejects are listed once, in platforms/oracle.js (`rejects`, with the ORA- codes seen): ddl.js lint warns about them, and the loop above fails on a cell that is refused but not marked or marked but accepted.
