// Db2 checks for test/engines.js: the generated DDL executed by a throwaway Db2 Community Edition under rootless Podman (DB2_PODMAN=1). Own container and volume names, 127.0.0.1 and a random port only; never touches another container.
// Client: the CLP inside the container (`db2 -t -x -f`). The app ends every statement with a `;` on its own line, which is the CLP's default -t terminator, so no --#SET TERMINATOR is needed. -s stops at the first error (a rejected statement rejects with the server's own text, "SQL0530N ...");
// +c is not needed: the CLP autocommits DDL and DML alike. Db2 for z/OS and for i have no server here: the z/OS grid is not run (see the note at the end).
const { execFileSync, spawn } = require('child_process');
const fs = require('fs');
const crypto = require('crypto');
const assert = require('assert');

const NAME = 'er-db2-test', VOL = 'er-db2-vol', IMAGE = process.env.DB2_IMAGE || 'icr.io/db2_community/db2:latest', DB = 'testdb';
exports.available = process.env.DB2_PODMAN === '1';

const freeMb = () => +/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))[1] / 1024;

const start = async () => {
  const pw = 'Aa1' + crypto.randomBytes(12).toString('hex'), env = { ...process.env, DB2INST1_PASSWORD: pw }; // the password travels by environment, never in an argument list or the output
  const podman = (...a) => execFileSync('podman', a, { stdio: 'pipe', timeout: 120000, env }).toString();
  const stop = () => { try { podman('rm', '-f', '-t', '1', '-v', NAME); } catch {} try { podman('volume', 'rm', '-f', VOL); } catch {} };
  if (freeMb() < 6000) throw new Error('less than 6000 MB of RAM available: not starting Db2');
  const port = 56000 + Math.floor(Math.random() * 100);
  // Rootless Podman mounts a volume nosuid, and db2start then fails with SQL1041N/SQL1641N (its setuid programs): the volume is mounted with suid,dev. --privileged is what the image documents.
  podman('volume', 'create', VOL);
  podman('run', '-d', '--name', NAME, '--privileged', '--memory=6g', '--memory-swap=6g', '-p', `127.0.0.1:${port}:50000`, '-v', `${VOL}:/database:suid,dev`, '-e', 'LICENSE=accept', '-e', 'DB2INST1_PASSWORD', '-e', 'DBNAME=' + DB, '-e', 'AUTOCONFIG=false', '-e', 'ARCHIVE_LOGS=false', IMAGE);
  process.once('exit', stop);
  for (let t = 0; t < 450; t++) { // up to 900 s for the first start (it creates the database)
    if (freeMb() < 6000) { stop(); throw new Error('RAM available fell below 6000 MB while Db2 started'); }
    if (/Setup has completed/.test(podman('logs', NAME))) { const o = { pw, port, stop }; await query(o, 'values 1;'); return o; }
    await new Promise(r => setTimeout(r, 2000));
  }
  stop(); throw new Error('Db2 did not become ready');
};

// Runs a script through the CLP as the instance owner, connected to the database. `schema`: the schema the script runs in (created by fresh()). `keep` (a batch of independent statements) continues after errors, and the caller reads the SQLnnnnN lines.
// (every successful SET SCHEMA/DDL statement answers DB20000I, which query() drops)
const RUN = 'cat > /tmp/in.sql; db2 -o- connect to ' + DB + ' >/dev/null || exit 9; db2 -t -x $OPTS -f /tmp/in.sql; rc=$?; db2 -o- terminate >/dev/null; exit $rc';
const query = (o, sql, { schema, keep = false } = {}) => new Promise((res, rej) => {
  const p = spawn('podman', ['exec', '-i', NAME, 'su', '-', 'db2inst1', '-c', `OPTS=${keep ? '' : '-s'}; ${RUN}`], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  p.on('close', code => { out = out.split(o.pw).join('***').replace(/^DB20000I.*\n/gm, '').trim(); (code && !keep) ? rej(new Error(out)) : res(out); });
  p.stdin.end((schema ? `SET SCHEMA ${schema};\n` : '') + sql + '\n');
});

exports.run = async ({ ddl, sample, CMT, note, typemap }) => {
  if (!exports.available) return note('db2', 'UNVERIFIED (set DB2_PODMAN=1 to run the generated DDL in Db2 Community Edition under rootless Podman; the unit tests only check the text)');
  const o = await start(); let n = 0, S;
  const q = (sql, opts) => query(o, sql, { schema: S, ...opts });
  const fresh = async () => { S = 'S' + ++n; await query(o, `CREATE SCHEMA ${S};`); return S; }; // a new schema per run: a constraint name is unique within one, so nothing needs dropping
  try {
    const level = (await query(o, 'SELECT service_level FROM TABLE(sysproc.env_get_inst_info());')).trim();
    for (const version of [null, 'IBM Db2 for LUW 11.x-12.x']) {
      const M = sample(); M.target = 'db2'; if (version) Object.assign(M, { platform: 'db2', version });
      M.r.find(r => r.p === 'emp').opt = true;
      assert.deepStrictEqual(ddl.lint(M, 'db2').filter(x => x.level === 'error'), []);
      const tag = version || 'legacy grid', sql = ddl.sql(M, 'db2', CMT);
      await fresh(); await q(sql);
      assert.strictEqual(await q(`SELECT count(*) FROM syscat.tables WHERE tabschema = '${S}' AND type = 'T';`), '10', tag);
      assert.strictEqual(await q(`SELECT count(*) FROM syscat.references WHERE tabschema = '${S}';`), '8', tag);
      assert.strictEqual(await q(`SELECT constname FROM syscat.tabconst WHERE tabschema = '${S}' AND tabname = 'CUSTOMER' AND type = 'P';`), 'PK1', 'the primary key keeps its modelled name');
      assert.strictEqual(await q(`SELECT constname FROM syscat.references WHERE tabschema = '${S}' AND tabname = 'Customer Order';`), 'REFCUSTOMER1', 'and so does the foreign key');
      await q("INSERT INTO Customer (Email) VALUES ('a@x');");
      assert.strictEqual(await q('SELECT Id FROM Customer;'), '1', 'identity assigned an id');
      await assert.rejects(q("INSERT INTO Customer (Id, Email) VALUES (5, 'b@x');"), /SQL0798N/, 'GENERATED ALWAYS refuses an explicit id');
      await q('INSERT INTO "Customer Order" (Customer_Id) VALUES (1);');
      await assert.rejects(q('INSERT INTO "Customer Order" (Customer_Id) VALUES (99);'), /SQL0530N/, 'FK enforced');
      await assert.rejects(q('INSERT INTO "Customer Order" (Customer_Id) VALUES (NULL);'), /SQL0407N/, 'mandatory parent => NOT NULL');
      await assert.rejects(q("INSERT INTO Customer (Email) VALUES ('a@x');"), /SQL0803N/, 'unique enforced');
      await assert.rejects(q('DELETE FROM Customer;'), /SQL0532N/, 'a parent with children cannot go');
      await q('INSERT INTO Employee ("Parent Id") VALUES (NULL);'); // recursive FK is nullable
      await q('INSERT INTO Party (Id) VALUES (DEFAULT);');
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (7);'), /SQL0530N/, 'subtype key must exist in supertype');
      await q("INSERT INTO Person (Party_Id, Name) VALUES (1, 'p');");
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (1);'), /SQL0803N/, 'subtype key is the PK');
      assert.strictEqual(await q(`SELECT constname FROM syscat.tabconst WHERE tabschema = '${S}' AND tabname = 'PERSON' AND type = 'P';`), 'PK8');
      const col = (t, c) => q(`SELECT rtrim(typename) || '(' || length || ',' || scale || ')' FROM syscat.columns WHERE tabschema = '${S}' AND tabname = '${t}' AND colname = '${c}';`);
      assert.strictEqual(await col('CUSTOMER', 'EMAIL'), 'VARCHAR(120,0)'); assert.strictEqual(await col('PRODUCT', 'PRICE'), 'DECIMAL(10,2)');
      assert.strictEqual(await col('CUSTOMER', 'ACTIVE'), 'BOOLEAN(1,0)', 'the logical BOOLEAN');
      assert.strictEqual(await q(`SELECT remarks FROM syscat.columns WHERE tabschema = '${S}' AND tabname = 'CUSTOMER' AND colname = 'EMAIL';`), "Login address (it's unique) \\ really", 'column comment with a quote and a backslash survives');
      assert.strictEqual(await q(`SELECT remarks FROM syscat.tables WHERE tabschema = '${S}' AND tabname = 'CUSTOMER';`), 'A person who buys things');
      assert.strictEqual(await q(`SELECT uniquerule FROM syscat.indexes WHERE tabschema = '${S}' AND indname = 'IX_PRODUCT_SKU';`), 'U', 'unique index created');
      assert.strictEqual(await q(`SELECT identity FROM syscat.columns WHERE tabschema = '${S}' AND tabname = 'CUSTOMER' AND colname = 'ID';`), 'Y');
      assert.strictEqual(await q('SELECT count(*) FROM "Expensive Products";'), '0', 'the view is valid against its table');
      // every logical type, one column each, in one session that goes on after an error (each table in a schema of its own): the server accepts what the grid maps, and only the unmapped/placeholder ones are rejected
      const types = typemap.LOGICAL_LIST, script = [], want = [];
      for (const [i, t] of types.entries()) {
        const T = { v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true, ai: true }, { id: 'c', n: 'C', t, pk: false }] }], r: [], views: [], target: 'db2' }; if (version) Object.assign(T, { platform: 'db2', version });
        script.push(`CREATE SCHEMA T${n}X${i};`, `SET SCHEMA T${n}X${i};`, `VALUES '@@${t}';`, ddl.sql(T, 'db2', { header: false }));
        if (ddl.lint(T, 'db2').some(x => x.refused)) want.push(t);
      }
      const bad = [], errs = {}; let cur;
      for (const l of (await query(o, script.join('\n'), { keep: true })).split('\n')) { const g = /^@@(.+)$/.exec(l); if (g) cur = g[1]; else if (cur && /^SQL\d+N/.test(l) && !errs[cur]) { bad.push(cur); errs[cur] = l.trim(); } }
      assert.ok(want.length, tag + ': some cells are marked'); assert.deepStrictEqual(bad, want, tag + ': the server refuses what is marked (platforms/db2.js rejects) and nothing else (rejected: ' + JSON.stringify(errs) + ')');
    }
    note(`db2: DDL executes in a real server (${level}; legacy grid, LUW 11.x-12.x); FKs, NOT NULL, UNIQUE, identity, PK names, comments, view, types behave`, 'VERIFIED');
  } finally { o.stop(); }
};

// The cells the server rejects are listed once, in platforms/db2.js (`rejects`, with the SQL codes seen): ddl.js lint warns about them, and the loop above fails on a cell that is refused but not marked or marked but accepted.
