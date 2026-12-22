// run: node test/mysql-tz.test.js — MySQL time-zone cells as the script writes them, the lint notes that declare their loss, and Compare's MANUAL step for a change of time-zone class
// (datagov decision t_f2db2d15: D1 cells, D2 info-level lint, D3 legacy grid + no silent ALTER, D4 DATETIME(6) with UTC by convention). Pure: no server (the live check is test/mysql.engine.js).
'use strict';
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), CMP = require('../compare.js');

const TYPES = [['ts', 'TIMESTAMP'], ['dt', 'DATETIME'], ['dn', 'DATETIMN'], ['sdt', 'SMALLDATETIME'], ['tz', 'TIMESTAMPTZ'], ['ltz', 'TIMESTAMP LOCAL TZ'], ['dto', 'DATETIMEOFFSET'], ['d', 'DATE'], ['tm', 'TIME']];
// an invented table with one column per temporal logical type; v8: MySQL 8.x (the default version), else an old file (no platform named: the legacy grid)
const model = (v8, extra = {}) => {
  const M = { v: 2, target: 'mysql', ...(v8 ? { platform: 'mysql', version: 'MySQL 8.x' } : {}), e: [{ id: 'ev', n: 'Event', x: 0, y: 0, a: [{ id: 'id', n: 'id', t: 'INTEGER', pk: true }, ...TYPES.map(([n, t]) => ({ id: n, n, t, ...(extra[n] || {}) }))] }], r: [], views: [] };
  assert.strictEqual(m.validate(M), null); return M;
};
const cols = M => Object.fromEntries(ddl.toSchema(M, 'mysql').tables[0].columns.map(c => [c.name, c.type]));
const create = M => ddl.sql(M, 'mysql', { banner: { project: 'P', when: 'D' } }).replace(/\r/g, '').match(/CREATE TABLE[\s\S]*?\n\)[^\n]*\n?;/)[0];

// 1. MySQL 8.x (D1, D4): zone-less date-times keep microseconds on a wall clock; TIMESTAMPTZ / DATETIMEOFFSET are DATETIME(6) (UTC by convention); TIMESTAMP LOCAL TZ is TIMESTAMP(6)
{
  const M = model(true);
  assert.deepStrictEqual(cols(M), { id: 'INT', ts: 'DATETIME(6)', dt: 'DATETIME(6)', dn: 'DATETIME(6)', sdt: 'DATETIME', tz: 'DATETIME(6)', ltz: 'TIMESTAMP(6)', dto: 'DATETIME(6)', d: 'DATE', tm: 'TIME' });
  const s = create(M); console.log('--- MySQL 8.x\n' + s);
  for (const [n, ty] of [['ts', 'DATETIME(6)'], ['tz', 'DATETIME(6)'], ['ltz', 'TIMESTAMP(6)'], ['dto', 'DATETIME(6)']]) assert.ok(new RegExp(`^\\s+${n}\\s+${ty.replace(/[()]/g, '\\$&')}`, 'm').test(s), `${n} ${ty} in\n${s}`);
}

// 2. old files (mysql-legacy, D3): only the class changes (TIMESTAMP and TIMESTAMPTZ were session-zone TIMESTAMP, now DATETIME); precision stays as the legacy grid had it
{
  const M = model(false), c = cols(M);
  assert.deepStrictEqual([c.ts, c.dt, c.tz, c.dto], ['DATETIME', 'DATETIME', 'DATETIME', 'DATETIME']);
  console.log('--- MySQL, old file (legacy grid)\n' + create(M));
}

// 3. lint (D2): no "refuses" warning for TIMESTAMPTZ / TIMESTAMP LOCAL TZ (the server accepts them: the PR #14 CI failure), and one info note per lossy column; nothing about the zone-less ones
{
  for (const v8 of [true, false]) {
    const L = ddl.lint(model(v8), 'mysql'), tz = L.filter(x => /\((TIMESTAMPTZ|TIMESTAMP LOCAL TZ|DATETIMEOFFSET)\)/.test(x.msg) || /refuses/.test(x.msg));
    console.log(`--- lint, ${v8 ? 'MySQL 8.x' : 'old file'}\n` + L.map(x => `${x.level}: ${x.msg}`).join('\n'));
    assert.ok(!L.some(x => x.refused), 'no column is refused');
    assert.ok(tz.every(x => x.level === 'info'), 'temporal loss is info, never a warning or an error');
    const by = n => tz.filter(x => x.msg.startsWith(`Event.${n} `)).map(x => x.msg);
    for (const n of ['tz', 'dto']) assert.ok(by(n).length === 1 && /UTC offset/.test(by(n)[0]) && /time_zone '\+00:00'/.test(by(n)[0]), `${n}: offset lost, UTC by convention: ${by(n)}`);
    if (v8) assert.ok(by('ltz').length === 1 && /2038-01-19 03:14:07 UTC/.test(by('ltz')[0]), `ltz: the TIMESTAMP range: ${by('ltz')}`);
    else assert.deepStrictEqual(by('ltz'), [], 'old file: TIMESTAMP LOCAL TZ is written as typed, not TIMESTAMP');
    for (const n of ['ts', 'dt', 'dn', 'sdt', 'd', 'tm']) assert.deepStrictEqual(by(n), [], `${n}: nothing to declare`);
    assert.strictEqual(ddl.lintCounts(L), `${L.filter(x => x.level === 'error').length} error(s), ${L.filter(x => x.level === 'warn').length} warning(s), ${tz.length} note(s)`);
  }
  assert.strictEqual(ddl.lintCounts([{ level: 'warn', msg: 'w' }]), '0 error(s), 1 warning(s)', 'no notes: the text is as before');
  // a column the user typed as MySQL TIMESTAMP for TIMESTAMPTZ keeps the instant (TIMESTAMP is one) but not the offset, and has the 2038 range
  const L = ddl.lint(model(true, { tz: { pt: { mysql: 'TIMESTAMP(3)' } } }), 'mysql').filter(x => x.msg.startsWith('Event.tz '));
  assert.ok(L.length === 2 && /only the instant is kept/.test(L[0].msg) && /2038/.test(L[1].msg), L.map(x => x.msg).join('\n'));
  // other dialects: no temporal note (PostgreSQL timestamptz is not flagged, D2)
  assert.deepStrictEqual(ddl.lint(model(true), 'postgres').filter(x => x.level === 'info'), []);
}

// 4. Compare (D3): TIMESTAMP <-> DATETIME is not a silent MODIFY: a MANUAL step that names the session time_zone and the possible data loss. A precision-only change stays a MODIFY.
{
  const live = model(true), S = ddl.toSchema(live, 'mysql'); S.tables[0].columns.find(c => c.name === 'ts').type = 'TIMESTAMP'; S.tables[0].columns.find(c => c.name === 'dt').type = 'DATETIME';
  const items = CMP.diffSchemas(S, ddl.toSchema(live, 'mysql'), 'mysql').items, r = CMP.scriptFor(items, 'mysql');
  console.log('--- Compare: database TIMESTAMP / DATETIME, model DATETIME(6)\n' + r.sql.replace(/\r/g, ''));
  assert.strictEqual(r.manual.length, 1, r.manual.join('\n'));
  assert.match(r.manual[0], /Event\.ts would change from TIMESTAMP to DATETIME\(6\).*time_zone.*data loss.*UTC.*migrate manually/);
  const stmts = r.sql.split('\n').filter(l => /^ALTER/.test(l));
  assert.deepStrictEqual(stmts, [], 'the selection is held, including dependent statements');
  assert.match(CMP.scriptFor(items.filter(i => i.ops.some(o => o.to?.name === 'dt')), 'mysql').sql, /^ALTER.*MODIFY COLUMN dt\s+DATETIME\(6\)/m, 'deselecting the conversion allows the precision-only MODIFY');
}
// 5. A current-time default carries the column's fractional precision (QA t_cc72ffc6): MySQL refuses DATETIME(6) DEFAULT CURRENT_TIMESTAMP (ERROR 1067 Invalid default value),
// and the same for ON UPDATE. The live check is test/mysql.engine.js (executes, Customer.Joined of the sample model).
{
  const line = (M, n) => create(M).split('\n').find(l => new RegExp(`^\\s+${n}\\s`).test(l)).replace(/\s+/g, ' ').trim().replace(/,$/, '');
  const now = def => ({ def });
  const M = model(true, { ts: now('CURRENT_TIMESTAMP'), dt: now('CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'), dn: now('now()'), ltz: now('LOCALTIMESTAMP()'), tz: now('CURRENT_TIMESTAMP(6)'), sdt: now('CURRENT_TIMESTAMP'), dto: now("'2040-01-01 00:00:00'") });
  assert.strictEqual(line(M, 'ts'), 'ts DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)');
  assert.strictEqual(line(M, 'dt'), 'dt DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6)', 'ON UPDATE too');
  assert.strictEqual(line(M, 'dn'), 'dn DATETIME(6) DEFAULT now(6)', 'NOW() is a synonym: same rule');
  assert.strictEqual(line(M, 'ltz'), 'ltz TIMESTAMP(6) DEFAULT LOCALTIMESTAMP(6)');
  assert.strictEqual(line(M, 'tz'), 'tz DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)', 'matching explicit precision is kept');
  assert.strictEqual(line(M, 'sdt'), 'sdt DATETIME DEFAULT CURRENT_TIMESTAMP', 'no precision on the column: none on the default');
  assert.strictEqual(line(M, 'dto'), "dto DATETIME(6) DEFAULT '2040-01-01 00:00:00'", 'a literal is untouched');
  // legacy grid (old file): DATETIME, as before
  assert.strictEqual(line(model(false, { ts: now('CURRENT_TIMESTAMP') }), 'ts'), 'ts DATETIME DEFAULT CURRENT_TIMESTAMP');
  // a quoted literal that names the function is not rewritten; other dialects are not touched
  assert.strictEqual(line(model(true, { ts: now("'CURRENT_TIMESTAMP'") }), 'ts'), "ts DATETIME(6) DEFAULT 'CURRENT_TIMESTAMP'");
  assert.ok(/ts\s+timestamp\(6\)\s+DEFAULT CURRENT_TIMESTAMP,/.test(ddl.sql(model(true, { ts: now('CURRENT_TIMESTAMP') }), 'postgres', {})), 'PostgreSQL: unchanged');
  // Compare writes the column through the same path (ALTER TABLE ... MODIFY COLUMN)
  const live = model(true), S = ddl.toSchema(live, 'mysql'), to = ddl.toSchema(model(true, { dt: now('CURRENT_TIMESTAMP') }), 'mysql');
  const r = CMP.scriptFor(CMP.diffSchemas(S, to, 'mysql').items, 'mysql');
  assert.ok(/MODIFY COLUMN dt\s+DATETIME\(6\)\s+DEFAULT CURRENT_TIMESTAMP\(6\)/.test(r.sql), r.sql);
  const migrated = model(true, {
    dt: now('CURRENT_TIMESTAMP(0)'), ts: now('NULL ON UPDATE CURRENT_TIMESTAMP'),
    tz: { pt: { mysql: 'TIMESTAMP(3)' }, def: 'CURRENT_TIMESTAMP(0) ON UPDATE NOW(6)' },
  });
  const before = JSON.stringify(migrated);
  assert.deepStrictEqual(['dt', 'ts', 'tz'].map(n => line(migrated, n)), [
    'dt DATETIME(6) DEFAULT CURRENT_TIMESTAMP(6)',
    'ts DATETIME(6) DEFAULT NULL ON UPDATE CURRENT_TIMESTAMP(6)',
    'tz TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE NOW(3)',
  ], 'explicit defaults match the emitted type, including the physical override, and NULL is retained');
  const notes = ddl.lint(migrated, 'mysql').filter(x => /precision.*DDL/.test(x.msg));
  assert.deepStrictEqual(notes.map(x => [x.level, x.msg.split(':')[0]]), [['info', 'Event.dt'], ['info', 'Event.tz']]);
  assert.strictEqual(JSON.stringify(migrated), before, 'SQL generation does not edit the stored type or default');
  const emit = (def, type = 'DATETIME(6)') => ddl.colDef({ name: 'at', type, nullable: true, def }, 'mysql');
  assert.strictEqual(emit("'2040-01-01 00:00:00' ON UPDATE NOW()"), "at DATETIME(6) DEFAULT '2040-01-01 00:00:00' ON UPDATE NOW(6)");
  assert.strictEqual(emit('20000101000000 ON UPDATE CURRENT_TIMESTAMP(3)'), 'at DATETIME(6) DEFAULT 20000101000000 ON UPDATE CURRENT_TIMESTAMP(6)', 'keep a numeric datetime default');
  assert.strictEqual(emit('"CURRENT_TIMESTAMP"'), 'at DATETIME(6) DEFAULT "CURRENT_TIMESTAMP"');
  assert.strictEqual(emit('`CURRENT_TIMESTAMP`'), 'at DATETIME(6) DEFAULT `CURRENT_TIMESTAMP`');
  assert.strictEqual(emit('(DATE(NOW()))'), 'at DATETIME(6) DEFAULT (DATE(NOW()))', 'non-clause expressions are not rewritten');
  assert.strictEqual(emit('CURRENT_TIMESTAMP(3)', 'DATETIME'), 'at DATETIME DEFAULT CURRENT_TIMESTAMP(0)');

  const expr = `(CAST(CONCAT('2000-01-01 ', LEFT("00:00:00 ) ON UPDATE NOW(0)", 8)) AS DATETIME))`;
  const literal = "_utf8mb4'2000-01-01 00:00:00'";
  const clauses = model(true, {
    dt: now('CURRENT_TIMESTAMP(00)'), ts: now(`${expr} ON UPDATE CURRENT_TIMESTAMP`),
    tz: { pt: { mysql: 'TIMESTAMP(3)' }, def: `${literal} oN  UpDaTe Now ( 00 )` },
  });
  const saved = JSON.stringify(clauses);
  const sql = create(clauses);
  assert.ok(sql.includes('DEFAULT CURRENT_TIMESTAMP(6)'), sql);
  assert.ok(sql.includes(`DEFAULT ${expr} ON UPDATE CURRENT_TIMESTAMP(6)`), sql);
  assert.ok(sql.includes(`DEFAULT ${literal} oN  UpDaTe Now(3)`), sql);
  const paddedNotes = ddl.lint(clauses, 'mysql').filter(x => /precision.*DDL/.test(x.msg));
  assert.deepStrictEqual(paddedNotes.map(x => [x.level, x.msg.split(':')[0]]), [['info', 'Event.dt'], ['info', 'Event.tz']]);
  assert.match(paddedNotes[0].msg, /adjusted \(0 to 6\).*DATETIME\(6\)/);
  assert.match(paddedNotes[1].msg, /adjusted \(0 to 3\).*TIMESTAMP\(3\)/);
  assert.strictEqual(JSON.stringify(clauses), saved, 'generation and lint preserve the entire stored model');
  assert.strictEqual(emit(expr), `at DATETIME(6) DEFAULT ${expr}`);
  assert.strictEqual(emit("'ON UPDATE NOW(0)'"), "at DATETIME(6) DEFAULT 'ON UPDATE NOW(0)'");
  assert.strictEqual(emit('CURRENT_TIMESTAMP(03)', 'TIMESTAMP(3)'), 'at TIMESTAMP(3) DEFAULT CURRENT_TIMESTAMP(03)', 'matching padded precision stays as written');
  assert.strictEqual(emit('LOCALTIME', 'TIMESTAMP(3)'), 'at TIMESTAMP(3) DEFAULT LOCALTIME(3)', 'bare LOCALTIME matches the emitted precision');
  assert.strictEqual(emit('(custom.CURRENT_TIMESTAMP())'), 'at DATETIME(6) DEFAULT (custom.CURRENT_TIMESTAMP())', 'a qualified call is not a top-level current-time default');
  const hidden = { name: 'at', type: 'TIMESTAMP(3)', nullable: true, def: 'CURRENT_TIMESTAMP ON UPDATE NOW()' };
  assert.strictEqual(ddl.colDef(hidden, 'mysql', { colDefault: false }), 'at TIMESTAMP(3)', 'disabling column defaults omits both DEFAULT and ON UPDATE');
}
console.log('mysql-tz: OK');
