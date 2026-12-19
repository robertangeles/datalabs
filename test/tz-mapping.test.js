// Time-zone semantics of the temporal logical types, per platform grid (t_51a6f610). Pure: no server. Each cell is classed by what the physical type keeps:
//   offset   the instant and the writer's UTC offset   (SQL Server datetimeoffset, Oracle WITH TIME ZONE, Snowflake TIMESTAMP_TZ)
//   instant  the instant, shown in the session's zone  (PostgreSQL timestamptz, MySQL TIMESTAMP, Oracle WITH LOCAL TIME ZONE, Snowflake TIMESTAMP_LTZ)
//   wall     a date and a wall-clock time, no zone      (datetime/datetime2, PostgreSQL timestamp, MySQL DATETIME, Oracle TIMESTAMP/DATE, Snowflake TIMESTAMP_NTZ)
//   time / date / rowversion / ambiguous (Snowflake bare TIMESTAMP: its kind is the account's TIMESTAMP_TYPE_MAPPING) / unknown.
// Rules: a zoned logical type gets a zoned cell, a zone-less one a wall cell, and a `rejects` list never names a cell the server accepts (the live MySQL 8.4 failure).
// Live evidence of each class: test/tz.probe.js. Today this test FAILS on main (it is the reproduction); TZ_PROPOSAL=1 overlays test/tz-proposal.json (the native cells proposed for datagov) and must pass.
// Not in `npm test` until the grids change: main stays green.
'use strict';
const assert = require('assert');
const TM = require('../typemap.js'), PL = require('../platforms.js');
const PROPOSAL = process.env.TZ_PROPOSAL === '1' ? require('./tz-proposal.json') : null;

/** @param {string} d dialect @param {string} ty physical type text @returns {string} */
function kind(d, ty) {
  const t = ty.toLowerCase().replace(/\s+/g, ' ').trim(), base = t.replace(/\(\s*\d+\s*\)/g, '').trim();
  if (d === 'sqlserver') return /^datetimeoffset$/.test(base) ? 'offset' : /^(datetime2|datetime|smalldatetime)$/.test(base) ? 'wall' : /^(timestamp|rowversion)$/.test(base) ? 'rowversion' : base === 'time' ? 'time' : base === 'date' ? 'date' : 'unknown';
  if (d === 'oracle') return /^timestamp with time zone$/.test(base) ? 'offset' : /^timestamp with local time zone$/.test(base) ? 'instant' : /^(timestamp|date)$/.test(base) ? 'wall' : 'unknown';
  if (d === 'postgres') return /^(timestamptz|timestamp with time zone)$/.test(base) ? 'instant' : /^(timestamp|timestamp without time zone)$/.test(base) ? 'wall' : /^(time|timetz|time with(out)? time zone)$/.test(base) ? 'time' : base === 'date' ? 'date' : 'unknown';
  if (d === 'mysql') return base === 'timestamp' ? 'instant' : base === 'datetime' ? 'wall' : base === 'time' ? 'time' : base === 'date' ? 'date' : 'unknown';
  if (d === 'snowflake') return /^timestamp_tz$/.test(base) ? 'offset' : /^timestamp_ltz$/.test(base) ? 'instant' : /^(timestamp_ntz|datetime)$/.test(base) ? 'wall' : base === 'timestamp' ? 'ambiguous' : base === 'time' ? 'time' : base === 'date' ? 'date' : 'unknown';
  return 'unknown';
}
// Fractional seconds a cell drops: MySQL DATETIME/TIMESTAMP with no fsp (0), any explicit (0) on a type that carries fractions elsewhere.
const dropsFractions = (d, ty) => (d === 'mysql' && /^(datetime|timestamp)$/i.test(ty.trim())) || /^(datetimeoffset|datetime2|timestamp\w*)\s*\(\s*0\s*\)/i.test(ty.trim());

const ZONED_OFFSET = ['TIMESTAMPTZ', 'DATETIMEOFFSET'], ZONED_LOCAL = ['TIMESTAMP LOCAL TZ'], WALL = ['TIMESTAMP', 'DATETIME', 'DATETIMN', 'SMALLDATETIME'];
const FRACTIONAL = ['TIMESTAMP', 'DATETIME', 'DATETIMN', 'TIMESTAMPTZ', 'TIMESTAMP LOCAL TZ', 'DATETIMEOFFSET']; // SMALLDATETIME is minute precision by definition
// The platform keeps no offset at all: the instant is the most a cell can keep (a known loss, for datagov to accept or flag in lint; this test does not change the lossy-conversion policy).
const NO_OFFSET_TYPE = { mysql: true, postgres: true };
// Platform has no session-zone (LTZ) type: an offset cell keeps strictly more.
const NO_LOCAL_TYPE = { sqlserver: true };
const GRIDS = { mysql: ['mysql-8'], sqlserver: ['sqlserver-2017', 'sqlserver-2019', 'sqlserver-2025', 'sqlserver-synapse'], oracle: ['oracle-19c', 'oracle-26ai'], postgres: ['postgres-13-16'], snowflake: ['snowflake'] };

const fails = [], lossy = [];
for (const [id, grids] of Object.entries(GRIDS)) {
  const f = PL.families({ gen: true }).find(x => x.id === id); assert.ok(f, id);
  for (const g of grids) {
    const grid = f.maps[g].slice(), rejects = ((f.rejects || {})[g] || []).filter(n => !(PROPOSAL && (PROPOSAL.rejectsRemove[g] || []).includes(n)));
    if (PROPOSAL) for (const [n, cell] of Object.entries(PROPOSAL.cells[g] || {})) grid[TM.LOGICAL_LIST.indexOf(n)] = cell;
    const prof = { dialect: id, grid }, cell = n => TM.mapLogical(n, id, prof), k = n => kind(id, cell(n)), bad = (n, why) => fails.push(`${g} ${n} -> ${cell(n)} [${k(n)}]: ${why}`);
    for (const n of ZONED_OFFSET) { const c = k(n); if (c === 'offset') continue; if (c === 'instant' && NO_OFFSET_TYPE[id]) { lossy.push(`${g} ${n} -> ${cell(n)}: the writer's offset is not kept (${id} has no offset type)`); continue; } bad(n, 'a zoned type needs an offset (or, where none exists, an instant) cell'); }
    for (const n of ZONED_LOCAL) { const c = k(n); if (c === 'instant' || (c === 'offset' && NO_LOCAL_TYPE[id])) continue; bad(n, 'a local-time-zone type needs an instant cell'); }
    for (const n of WALL) if (k(n) !== 'wall') bad(n, 'a zone-less date-time needs a wall-clock date and time cell');
    for (const n of FRACTIONAL) if (dropsFractions(id, cell(n))) bad(n, 'fractional seconds are dropped');
    for (const n of rejects) { const c = kind(id, cell(n)); if (!['unknown', 'ambiguous'].includes(c)) bad(n, `listed in rejects, but ${cell(n)} is a real ${id} type the server accepts`); }
  }
}
for (const l of lossy) console.log('LOSSY (known, for datagov) ' + l);
if (fails.length) { for (const x of fails) console.log('MISMATCH ' + x); console.log(`${fails.length} time-zone mapping mismatch(es)${PROPOSAL ? ' WITH the proposal applied' : ' (main grids)'}`); process.exit(1); }
console.log(`tz-mapping: ${Object.values(GRIDS).flat().length} grids, no mismatch${PROPOSAL ? ' (proposal applied)' : ''}; ${lossy.length} known lossy cell(s)`);
