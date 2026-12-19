// run: MYSQL_HOME=<extracted MySQL tarball> node test/mysql.advisory.live.js
// The real mysql2 driver against a real server, under the server-side condition of a mysql2 query()-escaping advisory:
//   GHSA-f763-mv98-7rv9  the server's sql_mode has NO_BACKSLASH_ESCAPES         (fixed in 3.25.0)
// (GHSA-jxvc-9hcf-fw42, non-UTF-8 charsets, is not here yet: GBK characters ending in the 0x5C byte before a quote round-trip on
//  3.24.6 too, so that guess at its trigger proves nothing. It needs the upstream test's bytes, as the tedious control did.)
// Each case sends a hostile value through a `?` placeholder (the path db.introspectMysql uses) and asserts it comes back byte for byte,
// as one value, with no injected column. A driver that escapes the wrong way returns a different value, an extra column, or a syntax error.
// Synthetic values only. The server is the throwaway one from test/mysqlcluster.js (own temp dir, 127.0.0.1, no password).
'use strict';
const assert = require('assert');
const myc = require('./mysqlcluster');
// MYSQL2_FROM=<dir with node_modules/mysql2>: run the same cases against another mysql2 (the negative control on 3.24.6)
const mysql = require(require.resolve('mysql2/promise', { paths: [process.env.MYSQL2_FROM || __dirname] }));

if (!myc.available) { console.log('UNVERIFIED mysql advisory cases: set MYSQL_HOME to an extracted MySQL Community Server tarball'); process.exit(1); }

const cases = [
  {
    name: 'NO_BACKSLASH_ESCAPES (GHSA-f763-mv98-7rv9)',
    server: ['--sql-mode=NO_BACKSLASH_ESCAPES'],
    conn: { charset: 'utf8mb4' },
    // with NO_BACKSLASH_ESCAPES a backslash is an ordinary character, so a driver that escapes ' as \' ends the string early
    value: "a\\' UNION SELECT 'INJECTED-1' -- ",
  },
];

(async () => {
  let failed = 0;
  console.log(`mysql2 ${require(require.resolve('mysql2/package.json', { paths: [process.env.MYSQL2_FROM || __dirname] })).version}`);
  for (const c of cases) {
    const my = await myc.start(c.server);
    let conn;
    try {
      conn = await mysql.createConnection({ host: '127.0.0.1', port: my.port, user: 'root', ...c.conn, multipleStatements: false });
      const [[mode]] = await conn.query('SELECT @@SESSION.sql_mode AS m, @@character_set_connection AS cs');
      const [rows, fields] = await conn.query('SELECT ? AS v', [c.value]);
      const want = c.value;
      assert.strictEqual(fields.length, 1, 'one column, nothing injected');
      assert.strictEqual(rows.length, 1, 'one row, nothing injected');
      assert.strictEqual(rows[0].v, want, 'the value round-trips unchanged');
      console.log(`PASS      ${c.name} [sql_mode=${mode.m || '(none)'}; connection charset ${mode.cs}]`);
    } catch (e) {
      failed++;
      console.log(`FAIL      ${c.name}\n  ${String(e.message).split('\n').slice(0, 6).join('\n  ')}`);
    } finally {
      if (conn) await conn.end().catch(() => {});
      my.stop();
    }
  }
  console.log(`\n${cases.length - failed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
