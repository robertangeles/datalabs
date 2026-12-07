// @ts-check
// Logical datatypes and their physical mapping per platform (data + one lookup). Pure.
// The 66-entry logical list of the attribute editor. The physical side per platform version is in platforms/ (the cells of the
// default versions of today's 7 targets are the Type Test). A cell is the physical type as written in the script. {L} = the column's length (default 18), {P}/{S} = precision/scale (default 10/0),
// {L=n} / {P=n} / {S=n}: the same with that default.
const PLATS = typeof require === 'function' ? require('./platforms.js') : PLAT;
const LOGICAL_LIST = ['ARRAY', 'BIGINT', 'BINARY', 'BIT', 'CHAR', 'COUNTER', 'DATE', 'DATETIME', 'DATETIMEOFFSET', 'DATETIMN', 'DECIMAL', 'DECIMALN', 'DOUBLE PRECISION', 'FLOAT', 'FLOAT4', 'FLOAT8', 'FLOATN', 'GEOGRAPHY', 'GEOMETRY', 'HIERARCHYID', 'LARGE BINARY', 'INTEGER', 'INTERVAL', 'INTN', 'JSON', 'JSON_BOOLEAN', 'JSON_INTEGER', 'JSON_NUMBER', 'JSON_OBJECT', 'JSON_STRING', 'LONG VARCHAR', 'MLSLABEL', 'MONEY', 'MONEYN', 'NCHAR', 'LARGE NTEXT', 'NUMERIC', 'NUMERICN', 'NVARCHAR', 'OBJECT', 'PICTURE', 'RANGEDATE', 'RANGEINT4', 'RANGEINT8', 'RANGENUMBER', 'RANGETIMESTAMP', 'RANGETIMESTAMPTZ', 'REAL', 'ROWID', 'ROWVERSION', 'SERIAL', 'SMALLDATETIME', 'SMALLINT', 'SMALLMONEY', 'TEXT', 'TIME', 'TIMESTAMP', 'TIMESTAMPTZ', 'TIMESTAMP LOCAL TZ', 'TINYINT', 'UUID', 'VARBINARY', 'VARCHAR', 'VARIANT', 'VECTOR', 'XML'];
// The mapping itself is data: platforms/<family>.js (one grid of 66 cells per version, loaded through platforms.js); the default version of a dialect answers when a model names no version.
// SQLite: storage classes by family.
const SQLITE = {};
for (const [k, names] of Object.entries({ INTEGER: ['BIGINT', 'INTEGER', 'SMALLINT', 'TINYINT', 'BIT', 'SERIAL', 'COUNTER', 'INTN'], REAL: ['FLOAT', 'FLOAT4', 'FLOAT8', 'FLOATN', 'DOUBLE PRECISION', 'REAL'],
  NUMERIC: ['DECIMAL', 'DECIMALN', 'NUMERIC', 'NUMERICN', 'MONEY', 'MONEYN', 'SMALLMONEY'], BLOB: ['BINARY', 'VARBINARY', 'LARGE BINARY', 'PICTURE'] })) for (const n of names) SQLITE[n] = k;
// The earlier names of renamed logical types: a model saved with them is converted on load (renamedType, model.js migratePlatforms); lookups still accept them.
const RENAMED = { 'IMAGE/LONG BINARY': 'LARGE BINARY', 'VARBINARY/BLOB': 'VARBINARY', 'NTEXT/LONG NVARCHAR': 'LARGE NTEXT', 'REAL/SMALLFLOAT': 'REAL', 'ROWID/VARCHAR': 'ROWID', 'SERIAL/INTEGER': 'SERIAL',
  'TIME/DATETIME': 'TIME', 'TIMESTAMP/DATE': 'TIMESTAMP', 'MLSLABEL/VARCHAR': 'MLSLABEL', UNIQUEID: 'UUID', TIMESTAMPTZL: 'TIMESTAMP LOCAL TZ' };
// Names older models used: they keep exporting. (IMAGE ... SMALLFLOAT: the halves of the old slash names that are not a type of their own.)
const ALIAS = { BOOLEAN: 'BIT', BOOL: 'BIT', BLOB: 'VARBINARY', INT: 'INTEGER', INT4: 'INTEGER', DOUBLE: 'DOUBLE PRECISION', NUMBER: 'NUMERIC', STRING: 'VARCHAR', VARCHAR2: 'VARCHAR', DATETIME2: 'DATETIME', CLOB: 'TEXT',
  IMAGE: 'LARGE BINARY', 'LONG BINARY': 'LARGE BINARY', NTEXT: 'LARGE NTEXT', 'LONG NVARCHAR': 'LARGE NTEXT', SMALLFLOAT: 'REAL', ...RENAMED };

const argsOf = s => /^\s*([A-Za-z][A-Za-z0-9_ /]*?)\s*(?:\(\s*([^)]*)\))?\s*$/.exec(s || '');
const upName = name => String(name).toUpperCase().replace(/\s+/g, ' ').trim();
// The logical name behind a typed one: exact or an old name; null when unknown.
/** @param {string} name @returns {string | null} */
function logicalName(name) {
  const n = upName(name);
  if (LOGICAL_LIST.includes(n)) return n;
  return ALIAS[n] ? logicalName(ALIAS[n]) : null;
}
// A type text written with a renamed logical type, in the new name with its own (arguments): 'timestamp/date(3)' -> 'TIMESTAMP(3)'; any other text as it is.
const renamedType = t => { if (typeof t !== 'string') return t; const i = t.indexOf('('), head = i < 0 ? t : t.slice(0, i), n = RENAMED[upName(head.trim())]; return n ? n + head.slice(head.trimEnd().length) + (i < 0 ? '' : t.slice(i)) : t; };
// Logical type text ('VARCHAR(10)') -> physical type text for one platform. A type with no mapping on that platform is written as typed (MySQL ARRAY, Snowflake FLOAT4).
/** @param {string} t @param {string} d dialect @param {{ dialect: string, grid: (string | null)[] | null }} [prof] PLAT profile @returns {string} */
function mapLogical(t, d, prof) {
  const m = argsOf(t); if (!m) return t || '';
  const key = logicalName(m[1]); if (!key) return t;
  if (d === 'sqlite') return SQLITE[key] || 'TEXT';
  const grid = (prof && prof.dialect === d ? prof : PLATS.defaultProfile(d)).grid, cell = grid && grid[LOGICAL_LIST.indexOf(key)];
  if (cell == null) return t; // (null: a cell an old file's grid leaves open)
  const a = (m[2] || '').split(',').map(s => s.trim()).filter(s => /^\d+$/.test(s)), use = { L: a[0], P: a[0], S: a[1] }, dflt = { L: 18, P: 10, S: 0 };
  // A stored length is printed as it is on every platform; the editor's 0 means its own default 18 (CHAR(0) -> CHAR(18), DECIMAL(0,0) -> DECIMAL(18,0)), not the grid's
  const nz = x => (x === '0' ? '18' : x);
  return cell.replace(/\{([LPS])(?:=(\d+))?\}/g, (_, k, n) => (k === 'S' ? use.S : nz(use[k])) || n || dflt[k]);
}
// Identity applies to the integer and exact numeric families only (INTEGER BIGINT SMALLINT TINYINT DECIMAL NUMERIC).
const IDENTITY_TYPES = ['INTEGER', 'BIGINT', 'SMALLINT', 'TINYINT', 'DECIMAL', 'NUMERIC'];
const logicalOf = t => { const m = argsOf(t); return m ? logicalName(m[1]) : null; }; // the LOGICAL_LIST entry a typed type text means, or null
const identityType = t => IDENTITY_TYPES.includes(logicalOf(t));

if (typeof module !== 'undefined') module.exports = { LOGICAL_LIST, ALIAS, logicalName, renamedType, logicalOf, mapLogical, identityType, IDENTITY_TYPES };
