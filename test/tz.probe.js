// Time-zone probe (evidence, not part of npm test): writes one known instant into a column of every temporal logical type, as each platform grid maps it,
// on a real server, and reads it back in a different session time zone. Shows per cell whether the date, the time, the fractions, the offset and the instant survive.
// Usage: node test/tz.probe.js <mysql|postgres|sqlserver|oracle> ; the connection comes from the environment (see RUN below). Prints one JSON line per cell.
// The written value: 2026-03-29 01:30:00.123456(7) at +05:30 (= 2026-03-28 20:00:00.123456 UTC). Write session zone +11:00, read session zone UTC.
'use strict';
const { spawnSync } = require('child_process');
const TM = require('../typemap.js'), PL = require('../platforms.js');
const TYPES = ['DATE', 'DATETIME', 'DATETIMEOFFSET', 'DATETIMN', 'SMALLDATETIME', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ', 'TIMESTAMP LOCAL TZ', 'ROWVERSION'];
const d = process.argv[2], fam = PL.families({ gen: true }).find(f => f.id === d && f.dialect === d);
if (!fam) { console.error('usage: node test/tz.probe.js <mysql|postgres|sqlserver|oracle>'); process.exit(2); }
const sh = (cmd, args, input, env) => { const r = spawnSync(cmd, args, { input, encoding: 'utf8', env: { ...process.env, ...env } }); return { ok: r.status === 0 && !/^(ERROR|Msg \d+|ORA-|SP2-)/m.test(r.stdout + r.stderr), out: (r.stdout + r.stderr).trim() }; };
const RUN = {
  // MYSQL_SOCK: the socket of a throwaway server (test/mysqlcluster.js); MYSQL_BIN: its bin directory
  mysql: (ty) => sh(process.env.MYSQL_BIN + '/mysql', ['--no-defaults', '-S', process.env.MYSQL_SOCK, '-uroot', '--batch', '--raw', '--skip-column-names'],
    `DROP DATABASE IF EXISTS tzp; CREATE DATABASE tzp; USE tzp; CREATE TABLE p (c ${ty}); SET time_zone='+11:00';
     INSERT INTO p VALUES ('2026-03-29 01:30:00.123456+05:30'); SET time_zone='+00:00'; SELECT CAST(c AS CHAR) FROM p;`),
  // PGDATABASE etc.: a scratch database on a local server
  postgres: (ty) => sh('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1'],
    `SET client_min_messages=warning; DROP TABLE IF EXISTS tzp; CREATE TABLE tzp (c ${ty}); SET TIME ZONE 'Etc/GMT-11';
     INSERT INTO tzp VALUES ('2026-03-29 01:30:00.123456+05:30'); SET TIME ZONE 'UTC'; SELECT c::text FROM tzp; DROP TABLE tzp;`),
  // MSSQL_CONTAINER / MSSQL_SQLCMD / SQLCMDPASSWORD: a throwaway container (test/mssqlcluster.js). SQL Server has no session zone: the offset is the only zone there is.
  sqlserver: (ty) => sh('podman', ['exec', '-i', '-e', 'SQLCMDPASSWORD', process.env.MSSQL_CONTAINER, process.env.MSSQL_SQLCMD, '-S', 'localhost', '-U', 'sa', '-C', '-b', '-h', '-1', '-W'],
    `SET NOCOUNT ON; IF OBJECT_ID('dbo.tzp') IS NOT NULL DROP TABLE dbo.tzp; CREATE TABLE dbo.tzp (c ${ty});\nGO\nINSERT INTO dbo.tzp VALUES ('2026-03-29T01:30:00.1234567+05:30');\nGO\nSELECT CAST(c AS nvarchar(60)) FROM dbo.tzp;\nGO\n`),
  // ORACLE_CONTAINER / ORACLE_PWD: a throwaway container (test/oracle.engine.js), as SYSTEM in FREEPDB1
  oracle: (ty) => sh('podman', ['exec', '-i', process.env.ORACLE_CONTAINER, 'sqlplus', '-L', '-S', '/nolog'],
    `WHENEVER SQLERROR EXIT FAILURE\nCONNECT system/"${process.env.ORACLE_PWD}"@//localhost:1521/FREEPDB1\nSET HEADING OFF FEEDBACK OFF PAGESIZE 0 LINESIZE 200\n` +
    `ALTER SESSION SET NLS_DATE_FORMAT='YYYY-MM-DD HH24:MI:SS';\nALTER SESSION SET NLS_TIMESTAMP_FORMAT='YYYY-MM-DD HH24:MI:SS.FF9';\nALTER SESSION SET NLS_TIMESTAMP_TZ_FORMAT='YYYY-MM-DD HH24:MI:SS.FF9 TZH:TZM';\n` +
    `BEGIN EXECUTE IMMEDIATE 'DROP TABLE tzp PURGE'; EXCEPTION WHEN OTHERS THEN NULL; END;\n/\nCREATE TABLE tzp (c ${ty});\nALTER SESSION SET TIME_ZONE='+11:00';\n` +
    `INSERT INTO tzp VALUES (TIMESTAMP '2026-03-29 01:30:00.123456 +05:30');\nALTER SESSION SET TIME_ZONE='+00:00';\nSELECT CAST(c AS VARCHAR2(80)) FROM tzp;\nDROP TABLE tzp PURGE;\nEXIT\n`),
};
// TZ_PROPOSAL=1: the cells proposed in test/tz-proposal.json instead of today's (only the grids and types it names)
const PROPOSAL = process.env.TZ_PROPOSAL === '1' ? require('./tz-proposal.json').cells : null;
for (const [grid] of Object.entries(fam.maps)) {
  if (PROPOSAL && !PROPOSAL[grid]) continue;
  const g = fam.maps[grid].slice(); if (PROPOSAL) for (const [n, c] of Object.entries(PROPOSAL[grid])) g[TM.LOGICAL_LIST.indexOf(n)] = c;
  const prof = { dialect: d, grid: g };
  for (const t of TYPES) {
    if (PROPOSAL && !PROPOSAL[grid][t]) continue;
    const ty = TM.mapLogical(t, d, prof); if (g[TM.LOGICAL_LIST.indexOf(t)] == null) continue;
    const r = RUN[d](ty); console.log(JSON.stringify({ dialect: d, grid, logical: t, physical: ty, ok: r.ok, out: r.out.split('\n').filter(Boolean).slice(-2).join(' | ') }));
  }
}
