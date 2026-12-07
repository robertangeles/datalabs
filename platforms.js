// @ts-check
// Database platform registry (pure data + lookups). A FAMILY (22 in Change Target Database, plus the two wizard-only document formats and our own SQLite) has VERSIONS;
// every version names the logical-to-physical datatype mapping it uses (maps: a grid of 66 cells in typemap.js LOGICAL_LIST order) and the dialect flags the DDL generator reads.
// One file per family in platforms/ registers itself here, so a later batch
// only adds the DDL rules (gen: true + dialect) to a family that is already listed. Physical models carry platform (family id), version (version name) and optionally mapping (a version
// of the same family whose system mapping applies); a physical model without them uses the DEFAULT version of its target dialect, so old files write the same script as before.
//
// family:  {id, name, dialect, gen, wizardOnly?, ours?, flags?, maps, versions}   dialect: the base SQL dialect (ddl.js DIALECTS) that writes the script, null while not generated (gen false)
// version: {name, map, def?, flags?}                                               def: the default version of its family for an old file's target
// grid keys (maps, rejects, map, legacy): internal slugs of family and version ('sqlserver-2019', a grid several versions share is named after the first; '<family>-legacy'); never saved (a model names its version)
// flags (family flags, overridden by the version's; absent = what the dialect does):
//   ident    identity style: 'none' | 'redshift' | 'db2' | 'db2z' (default: the dialect's own)       identNN  the NOT NULL stays on an identity column
//   quoteAll every name is quoted whatever the option says (Firebird)   quoteCons the constraint names of the keys are quoted whatever the option says (Redshift)   conBare a plain key constraint name is never quoted (Firebird)
//   fkMax    the longest automatic foreign key name (the parent part is cut, never the number)   fkNoKw   `FOREIGN KEY <name> (...)`: the name follows FOREIGN KEY, no CONSTRAINT keyword (Db2 z/OS)
//   modLayout 'zos': the Compare/Merge modify script is written in Db2 z/OS's layout (compare.js zosOf)
//   ckNoName ckColFirst ckTlOnly   the CHECK rules of PostgreSQL 13-16, MySQL 8 and Snowflake are the built-in behaviour of their dialects (ddl.js CK_DIALECT); a version of those dialects that has its own platform sets them here (true / false)
//   pkTail   text after PRIMARY KEY (...)         pkIndex  a unique index per primary key is written as well as the constraint        fkTail   text after a foreign key
//   noInherit the platform has no table inheritance (Redshift)   views    false: no views (the View tools are greyed)               tabs     the Table Editor's extra tabs (data only)
//   bareCase a plain name stays bare whatever its case (a PostgreSQL-dialect platform that folds names itself)   riAct [delete actions, update actions] the platform writes
//   idxFmt   'teradata': CREATE INDEX name (cols) ON table   tableHead text after the table name (Teradata: NO FALLBACK)   tsKw the table-space keyword after the table ('' none, 'IN')   dropIdx 'dotted' | 'on': how DROP INDEX names the table
//   ident also 'sybase' (IDENTITY) and 'teradata' (GENERATED ... after NOT NULL)   noComments no comment statement   noPrincipals no CREATE USER / ROLE (Sybase ASE)
//   goTight  no blank line before the delimiter `go` (Sybase ASE)   bitNotNull  a column of type bit is NOT NULL (Sybase ASE)
//   gen      defaults of Generate Database options on this platform           lock   the option names of gen the wizard cannot change (the platform has no such choice)
// family.rejects {gridKey: [logical type names]}: the cells of that grid whose physical type a real server refuses (the script writes them all the same; lint warns, the script does not change). The engine tests
//   (test/engines.js, oracle.engine.js, db2.engine.js) run every cell against a real server and fail on a cell that is refused but not listed here, or listed but accepted. A grid with no entry lists none (not run against a server).
// version.legacy: the key of the grid an old file (no platform named) keeps: null cells are written as typed, as before platforms existed
//   ours     flag names not known for this version itself (copied from another version of the family)
/** @typedef {(string | null)[]} PlatformGrid 66 physical type cells in LOGICAL_LIST order (null: a cell an old file's grid leaves open) */
/** @typedef {{ name: string, map: string, def?: boolean, legacy?: string, flags?: Object<string, any> }} PlatformVersion */
/** @typedef {{ id: string, name: string, dialect: string | null, gen: boolean, wizardOnly?: boolean, ours?: boolean, why?: string, flags?: Object<string, any>, maps: Object<string, PlatformGrid>, rejects?: Object<string, string[]>, versions: PlatformVersion[] }} PlatformFamily */
const PLAT = (() => {
  const ORDER = ['redshift', 'databricks', 'firebird', 'generic', 'bigquery', 'greenplum', 'hive', 'db2', 'sqlserver', 'mysql', 'oracle',
    'postgres', 'snowflake', 'sybase-asa', 'sybase-ase', 'teradata', 'mongodb', 'json', 'sqlite'];
  const fams = /** @type {Map<string, PlatformFamily>} */ (new Map()), cache = new Map();
  const mergeFlags = (a = {}, b = {}) => ({ ...a, ...b, ...(a.gen || b.gen ? { gen: { ...a.gen, ...b.gen } } : {}), ...(a.lock || b.lock ? { lock: [...new Set([...(b.lock || a.lock || [])])] } : {}) });
  /** @param {PlatformFamily} f */
  function register(f) {
    if (!f || typeof f.id !== 'string' || !Array.isArray(f.versions) || !f.versions.length) throw new Error('bad platform family');
    fams.set(f.id, f); cache.clear();
  }
  const families = (o = {}) => ORDER.map(id => fams.get(id)).filter(f => f && (o.wizard || !f.wizardOnly) && (!o.gen || f.gen));
  const family = id => fams.get(id) || null, version = (f, name) => (typeof f === 'string' ? family(f) : f) && (typeof f === 'string' ? family(f) : f).versions.find(v => v.name === name) || null;
  const idOf = (f, v) => f.id + '|' + v.name;
  const gridOf = (f, key) => ({ grid: (f.maps && f.maps[key]) || null, rejects: (f.rejects && f.rejects[key]) || [] }); // the datatype grid of a family's map and the cells a real server refuses
  function make(f, v, mapping) {
    const mv = (mapping && version(f, mapping)) || v, key = idOf(f, v) + '|' + (mv === v ? '' : mv.name);
    if (!cache.has(key)) cache.set(key, { id: idOf(f, v), family: f, version: v, dialect: f.dialect, flags: mergeFlags(f.flags, v.flags), ...gridOf(f, mv.map), def: !!v.def });
    return cache.get(key);
  }
  // The version an old file's target means: the family whose dialect it is, and that family's default version (the version today's script follows).
  const DEFAULT_FAMILY = { postgres: 'postgres', mysql: 'mysql', sqlite: 'sqlite', oracle: 'oracle', sqlserver: 'sqlserver', db2: 'db2', databricks: 'databricks', snowflake: 'snowflake' };
  // legacy: the grid an old file keeps (only the cells of the old Type Test; a null cell is written as typed), so its script does not change; a model that names a version gets the full grid.
  function defaultProfile(d) { const f = family(DEFAULT_FAMILY[d] || 'postgres'), v = f.versions.find(x => x.def) || f.versions[0], p = make(f, v); return v.legacy ? { ...p, ...gridOf(f, v.legacy) } : p; }
  // The profile of a physical model: its platform and version when they name a generated family of this dialect, else the default of the dialect. mapping: a version of the same family.
  function resolve(d, platform, ver, mapping) {
    const f = family(platform), v = f && f.gen && f.dialect === d && version(f, ver);
    return v ? make(f, v, mapping) : defaultProfile(d);
  }
  const profileById = id => { const [fid, vn] = String(id).split('|'), f = family(fid), v = f && version(f, vn); return v && f.gen ? make(f, v) : null; };
  // For a loaded model: null when platform / version / mapping are consistent with the target, else what is wrong.
  function problem(target, platform, ver, mapping) {
    if (platform === undefined && ver === undefined && mapping === undefined) return null;
    const f = typeof platform === 'string' && family(platform);
    if (!f || !f.gen || f.dialect !== target) return 'unknown database platform for this target';
    if (!version(f, ver)) return 'unknown database platform version';
    if (mapping !== undefined && !version(f, mapping)) return 'unknown datatype mapping';
    return null;
  }
  // For a loaded model: null unless its version (or datatype mapping) is text this family no longer has (a version removed at its vendor's end of support, or any other), then {version, mapping}
  // to use instead: the family's oldest remaining version (the first in the list), mapping undefined = the version's own. A family that is gone or not generated is not touched: validate() refuses it.
  function migrated(target, platform, ver, mapping) {
    const f = typeof platform === 'string' && family(platform);
    if (!f || !f.gen || f.dialect !== (target || 'postgres')) return null;
    const gone = n => typeof n === 'string' && !version(f, n), lost = gone(ver), lostMap = gone(mapping);
    return lost || lostMap ? { version: lost ? f.versions[0].name : ver, mapping: lostMap ? undefined : mapping } : null;
  }
  const label = p => p.version.name; // the document bar and the wizards name a platform by its version's name
  return { register, families, family, version, idOf, defaultProfile, resolve, profileById, problem, migrated, label, DEFAULT_FAMILY };
})();
if (typeof module !== 'undefined') {
  module.exports = PLAT; // (set before the families load: each one requires this file back)
  // eslint-disable-next-line no-undef -- Node only (inside typeof module)
  const fs = require('fs'), path = require('path'), dir = path.join(__dirname, 'platforms');
  for (const f of fs.readdirSync(dir).sort()) if (/^[\w-]+\.js$/.test(f)) require(path.join(dir, f));
}
