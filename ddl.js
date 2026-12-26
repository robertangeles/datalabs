// @ts-check
// Physical layer (pure): physical names, logical->physical types, per-dialect DDL, model lint.
// Logical names/types live on the model (e.n, a.n, a.t); physical overrides are e.pn, a.pn, a.pt[dialect].
// Generate Database: the script layout, names, quoting and option defaults.
// In the page the model functions are globals; list every one this file uses (a missing name only fails at call time).
const MD = typeof require === 'function' ? require('./model.js') : { colNameFor, setFkCol, tableNameFor, CONTROL, viewById, isStructured, termText, ent, attr, root, fkNul, relFkPairs, fkLinks, linkOf, fkCols, numberObjects, resolveNM, rawProblems, typeSrc, domainOf, udtOf, separatorLine, joinClientLines, physicalView, uid, ensurePhysical, activeView, aiCopyHoldback, ownedProblem, mountOwned, rootOf, ownedSources, syncFks, validate, activatePhysical };
const DNZ = typeof require === 'function' ? require('./denormalize.js') : DN; // the physical model's Denormalization Mappings, applied to the copy toSchema works on
const DC = typeof require === 'function' ? require('./dictionary.js') : DDO; // bound defaults, rules and user datatypes (dictionary.js)
const TM = typeof require === 'function' ? require('./typemap.js') : { LOGICAL_LIST, logicalName, logicalOf, mapLogical, identityType };
const PL = typeof require === 'function' ? require('./platforms.js') : PLAT; // the platform registry: version flags and mappings (platforms/)
const DIALECTS = ['postgres', 'mysql', 'sqlite', 'oracle', 'sqlserver', 'db2', 'databricks', 'snowflake'];
// Per-dialect facts. UPPER: the database folds unquoted names to upper case. NAMEMAX: longest identifier. TX: how a script starts a transaction (absent = DDL commits by itself, a script cannot be undone).
const UPPER = { oracle: true, db2: true, snowflake: true };
const NAMEMAX = { postgres: 63, mysql: 64, sqlite: Infinity, oracle: 128, sqlserver: 128, db2: 128, databricks: 255, snowflake: 255 };
const TX = { postgres: 'BEGIN;', sqlite: 'BEGIN;', sqlserver: 'BEGIN TRANSACTION;' };
const fold = (d, s) => s; // names are written as modelled (Snowflake gets `CREATE TABLE Customer(`); the database folds unquoted names itself
const PLATFORM = { postgres: 'PostgreSQL 13.x-16.x', mysql: 'MySQL 8.x', sqlite: 'SQLite', oracle: 'Oracle 26ai', sqlserver: 'Microsoft SQL Server 2022', db2: 'Db2 for LUW 11.x-12.x', databricks: 'Databricks', snowflake: 'Snowflake' };

// The two places that read how a relationship and its keys are stored (the relationship model is being reworked: one line to change):
const relDdl = r => ({ optional: !!r.opt, nm: r.card === 'N:M', name: r.cname || '' }); // optional: the FK columns may be NULL; nm: non-specific; name: a constraint name the user typed
const pkNameOf = e => e.pkn || 'PK' + e.no; // PK<n>, n = the entity's number (never reused)
const lastPart = n => String(n).split('.').pop();
// Ref<Parent, spaces as _><relationship number>. max (the platform's fkMax flag): the whole automatic name is cut to that many characters by shortening the parent part, never the number (Db2 z/OS: RefStor3, RefShi10, RefA13;
// three digits leave 2 characters, RefPa100). With 4 digits and more the prefix shrinks the same way down to nothing and the number is still never cut. A typed name (r.cname) is written as typed, on any platform.
const fkNameOf = (r, parentName, max) => { const n = relDdl(r).name; if (n) return n; const p = lastPart(parentName).replace(/\s/g, '_'), k = String(r.no); return 'Ref' + (max ? p.slice(0, Math.max(0, max - 3 - k.length)) : p) + k; };
const fkNameIn = (M, r, parentName) => fkNameOf(r, parentName, PL.resolve((M && M.target) || 'postgres', M && M.platform, M && M.version, M && M.mapping).flags.fkMax); // the name for the platform version of M
// The order of the foreign keys of one table: those whose Constraint Name field is empty first, in relationship-counter order (the default name follows the parent and keeps its counter slot), then those with any
// text in it (even the default text typed in, or the business name made the constraint name), by that text, case-insensitively. Rolenames, Business Name alone, cardinality and the like do not move one. Ties by counter.
const typed = r => (r.cfz ? '' : relDdl(r).name.trim().toLowerCase()); // (cfz: a default name frozen when a physical model was made independent: not typed)
const fkOrder = (a, b) => { const x = typed(a), y = typed(b); return (x ? 1 : 0) - (y ? 1 : 0) || (x < y ? -1 : x > y ? 1 : 0) || a.no - b.no; };
const fkIndexName = (parent, r) => 'Ref' + parent.no + r.no; // the index of a foreign key: Ref<parent entity number><relationship number>

// The default physical name is the logical name itself; a name that is not a plain identifier is quoted on export.
const physName = s => String(s).trim() || 'unnamed';
const tname = e => MD.tableNameFor(e); // (the same rule names the table and judges a new table name unique, model.js)
const cname = a => MD.colNameFor(a); // a foreign key's Default Column Rolename (unsynchronized) names its column in the physical model

// Logical -> physical types: the data is typemap.js (the 66 logical types, 7 platforms). A type that has no mapping is written as typed.
const LOGICAL_TYPES = TM.LOGICAL_LIST;
const PHYSICAL_TYPES = (d, X) => [...new Set(LOGICAL_TYPES.map(t => TM.mapLogical(t, d, X && PL.resolve(d, X.platform, X.version, X.mapping))))]; // X: a model or physical model entry whose platform version's grid applies
const mapType = TM.mapLogical;
// Physical type of a column: override for this dialect, else mapped from the root column's logical type (FKs follow their parent).
// The model may override how a logical type is written for one database (Govern > Datatype Mapping Editor): M.typemap = {postgres: {TIMESTAMP: 'TIMESTAMPTZ'}}.
// An override without parentheses keeps the column's own length, so VARCHAR -> NVARCHAR turns VARCHAR(120) into NVARCHAR(120).
function mapTypeM(M, t, d) {
  const tm = M && M.typemap && M.typemap[d], m = tm && /^\s*([A-Za-z][A-Za-z0-9 /]*?)\s*(\(.*\))?\s*$/.exec(t || '');
  if (m) { const name = m[1].toUpperCase().replace(/\s+/g, ' '), o = tm[name] || tm[TM.logicalName(name)]; if (o) return o.includes('(') ? o : o + (m[2] || ''); }
  return TM.mapLogical(t, d, PL.resolve(d, M && M.platform, M && M.version, M && M.mapping));
}
// A foreign key column of a serial parent is a plain integer (contact_note.note_id serial, its child columns integer): the numbering belongs to the parent's column only.
const SERIAL_BASE = { serial: 'integer', serial4: 'integer', bigserial: 'bigint', serial8: 'bigint', smallserial: 'smallint' };
const SELF_NUMBERING = /\s*\b(?:GENERATED\s+(?:ALWAYS|BY\s+DEFAULT(?:\s+ON\s+NULL)?)\s+AS\s+IDENTITY(?:\s*\([^)]*\))?|(?:IDENTITY|AUTO_?INCREMENT)(?:\s*\([^)]*\)|(?:\s+(?:START|INCREMENT)(?:\s+(?:WITH|BY))?\s*=?\s*-?\d+)+(?:\s+(?:NO)?ORDER)?)?)/gi;
const ptype = (M, a, d) => { // typeSrc: the root column, or its domain
  const r = MD.typeSrc(M, a), fk = a.fk && MD.root(M, a) !== a, p = r.pt && r.pt[d];
  const type = p || mapTypeM(M, fk && TM.logicalOf(r.t) === 'SERIAL' ? 'INTEGER' : r.t, d);
  return fk ? SERIAL_BASE[type.trim().toLowerCase()] || type.replace(SELF_NUMBERING, '') : type;
};

// ---- Generate Database options and their defaults (the same on every platform unless said)
const GEN = {
  create: true, drop: false, pre: true, post: true, comments: false, colComments: false, tblConName: true,
  colDefault: true, tableCheck: false, colConstraint: true, colConName: true, // Generate Column Constraint / Column Constraint Name
  rules: true, ruleMode: 'inline', ruleDrop: false, defaults: true, defMode: 'inline', defDrop: false, udts: true, udtDrop: false, // SQL Server only: Generate Rules / Defaults (inline, or CREATE RULE / CREATE DEFAULT + sp_bindrule / sp_bindefault), Generate User-defined Datatypes, and their DROP statements
  users: [], roles: [], // ids of the database users and roles written (SQL Server, Oracle): none unless ticked on the wizard's Users / Roles tabs
  pk: 'constraint', pkName: true, pkAlter: false, pkClustered: false, // pk: 'none' | 'index' | 'constraint'
  uk: 'constraint', ukName: true, ukAlter: false,                      // uk: 'none' | 'constraint'
  ri: 'alter', riOrder: 'dependency', fkName: true, fkSupply: true, fkDrop: false, // ri: 'none' | 'alter' | 'create' (FKs inside CREATE TABLE)
  idxCreate: true, idxDrop: false, idxUnique: true, idxNonunique: true,
  akIdx: false, ieIdx: false, fkIdx: false, // Generate Physical Indexes: alternate keys, inversion entries, foreign keys (the Generate Physical Model wizard's options; all OFF)
  quote: false, quoteMode: 'all',           // Enclose Names in Quotes + 'Enclose All Names' | 'conflict' (Enclose Names That Conflict Database Rules)
  owner: undefined,                         // Generate Owner (schema in front of the table); undefined = off; a model that declares schemas (model.json import) turns it on for Databricks and Snowflake
  header: true, verify: true, perms: false, // object header comments; SQL Server object creation verification; Generate object permission
  delim: undefined,                         // SQL Statement delimiter: 'go' on SQL Server, ';' elsewhere
  fkDng: false,                             // Generate FKs for 'Do Not Generate' Tables (the constraints that point at a table left out of the script; off by default)
  pf: '',                                   // the platform version's id (platforms.js idOf): its flags and option defaults; set from the model, never typed
  skip: null, banner: null, inlineComment: false, // skip: ids of the entities left out (the unticked tables); banner: {project, company?, author?, when?, version?} for the file's first comment (bannerOf); inlineComment: column comments inline (comparison scripts)
};
const GEN_ENUM = { pk: ['none', 'index', 'constraint'], uk: ['none', 'constraint'], ri: ['none', 'alter', 'create'], riOrder: ['dependency', 'alphabetical'], quoteMode: ['all', 'conflict'], ruleMode: ['inline', 'bind'], defMode: ['inline', 'bind'] };
// Options come from a saved model file: keep only the ones we know, with the right kind of value.
function cleanGen(g) {
  const o = {};
  for (const [k, v] of Object.entries(g && typeof g === 'object' ? g : {})) {
    if (!(k in GEN)) continue;
    if (k === 'skip' || k === 'users' || k === 'roles') { if (Array.isArray(v) && v.length <= 5000 && v.every(x => typeof x === 'string' && /^[\w-]{1,64}$/.test(x))) o[k] = v; }
    else if (k === 'banner') { if (v && typeof v === 'object' && typeof v.project === 'string') o[k] = { project: v.project, ...['company', 'author', 'when', 'version'].filter(f => typeof v[f] === 'string' && v[f]).reduce((a, f) => ({ ...a, [f]: v[f] }), {}) }; }
    else if (k === 'pf') { if (typeof v === 'string' && PL.profileById(v)) o[k] = v; }
    else if (k === 'delim') { if (typeof v === 'string' && /^(;|;;|go|GO|\/|\/\/|\$\$|@@)$/.test(v)) o[k] = v; }
    else if (GEN_ENUM[k]) { if (GEN_ENUM[k].includes(v)) o[k] = v; }
    else if (typeof v === 'boolean') o[k] = v;
  }
  return o;
}
const pfl = g => (g && g.pf && PL.profileById(g.pf)) || null, fl = g => (pfl(g) || {}).flags || {}; // the platform version a script is written for, and its flags
// The options of one platform version: its own defaults (the wizard offers no other choice where the option is locked).
const genOf = (g, d) => { const c = cleanGen(g), p0 = c.pf && PL.profileById(c.pf), pf = p0 && p0.dialect === d ? p0 : null, fg = (pf && pf.flags.gen) || {}, o = { ...GEN, ...fg, ...c, pf: pf ? c.pf : '' }; for (const k of (pf && pf.flags.lock) || []) o[k] = fg[k]; if (o.owner === undefined) o.owner = false; if (!o.delim) o.delim = d === 'sqlserver' ? 'go' : ';'; return o; };

// A structured view's SELECT: the selected columns (table alias . column, then the column's own alias, no AS), FROM the tables with their aliases comma-joined (no join condition),
// then WHERE / GROUP BY / HAVING as typed. A view with no columns has no SQL. A raw view (imported, typed) is its own sql.
/** @returns {{ sql: string, cols?: string[] } | null} */
function viewBody(M, v, d, g, qn, vname) {
  if (!MD.isStructured(v)) return v.sql && v.sql.trim() ? { sql: v.sql.trim().replace(/;+\s*$/, '') } : null;
  const row = id => v.tb.find(t => t.id === id), qa = x => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(x) ? x : quoteName(d, x, g)), qc = x => quoteName(d, x, g), // aliases are written as typed unless they are not plain identifiers (Cu, Ord, CustKey), column names quoted as the platform needs
     src = t => { const e = MD.ent(M, t.e), w = MD.viewById(M, t.e); return e ? ownerName(d, qn(e), g) : w ? ownerName(d, vname(w), g) : ''; };
  const colName = c => c.al || (c.a ? fold(d, cname(MD.attr(M, c.a))) : c.c ? srcCol(c) : '');
  const srcCol = c => { const w = MD.viewById(M, (row(c.t) || {}).e), k = w && (w.vc || []).find(x => x.id === c.c); return k ? (k.al || (k.a ? fold(d, cname(MD.attr(M, k.a))) : '')) : ''; };
  const clause = s => String(s).trim().replace(/[;\s]+$/, ''); // a second safeguard behind rawProblems: a clause never ends the statement
  const vcs = v.alpha ? [...(v.vc || [])].sort((a, b) => colName(a).toLowerCase().localeCompare(colName(b).toLowerCase())) : v.vc || []; // Column Sorting: Alphabetical Order
  const items = vcs.map(c => {
    const t = row(c.t); if (!t) return null;
    const ref = c.x !== undefined && c.x !== '' ? clause(c.x) : `${qa(t.al)}.${qc(c.a ? fold(d, cname(MD.attr(M, c.a))) : srcCol(c))}`;
    return ref + (c.al ? ' ' + qa(c.al) : '');
  }).filter(Boolean);
  if (!items.length || !v.tb.length) return null;
  const parts = [`SELECT ${v.dist ? 'DISTINCT ' : ''}${items.join(', ')}`, `FROM ${v.tb.map(t => `${src(t)} ${qa(t.al)}`).join(', ')}`];
  for (const [k, w] of [['w', 'WHERE'], ['g', 'GROUP BY'], ['h', 'HAVING']]) if (v[k] && clause(v[k])) parts.push(`${w} ${clause(v[k])}`);
  if (v.chk) parts.push('WITH CHECK OPTION');
  return { sql: parts.join('\n'), ...(v.cl ? { cols: vcs.filter(c => row(c.t)).map(c => colName(c)) } : {}) };
}
const dq = s => '"' + s.replace(/"/g, '""') + '"';
const bt = s => '`' + s.replace(/`/g, '``') + '`';
const bq = s => '`' + s.replace(/[\\`]/g, '\\$&') + '`'; // BigQuery: a quoted name escapes a backtick or backslash with a backslash
const bqStr = s => { if (MD.CONTROL.test(s)) throw new Error('Refusing to export: a name contains a control character (such as a line break)'); return '"' + s.replace(/[\\"]/g, '\\$&') + '"'; }; // a BigQuery text literal: a quote or backslash is escaped with a backslash
const QS = { dq, bt, bq }; // fl(g).qs: the identifier quote of a platform version where it is not its dialect's (Hive and BigQuery: backticks)
const QUOTE = { postgres: dq, sqlite: dq, oracle: dq, db2: dq, snowflake: dq, databricks: bt, mysql: bt, sqlserver: s => '[' + s.replace(/]/g, ']]') + ']' };
// Can this column be NULL? One rule, used by the schema and by lint. A column's domain can make it NOT NULL; an FK is NOT NULL when its relationship is mandatory; an identity column is always NOT NULL.
const isNullable = (M, a) => {
  const mand = a.fk && MD.fkLinks(a).some(l => { const r = M.r.find(x => x.id === l.rel); return r && !relDdl(r).optional; }), dm = MD.domainOf(M, a), ud = MD.udtOf(M, a), over = MD.fkNul(a);
  if (over !== undefined) return over; // Allow Nulls edited on the foreign key column: the relationship's existence is not recomputed
  return !(a.pk || a.nn || (dm && dm.nn) || (ud && ud.nn) || mand || isIdentity(M, a));
};
const isIdentity = (M, a) => !!a.ai && !a.fk && TM.identityType(MD.typeSrc(M, a).t); // Identity: integer and decimal types only

// Spelling-insensitive form of a type, so 'character varying(10)' and 'VARCHAR(10)' count as the same type.
const canon = s => String(s).toLowerCase().replace(/\s+/g, ' ').replace(/\s*\(\s*/g, '(').replace(/\s*,\s*/g, ',').replace(/\s*\)/g, ')').trim()
  .replace(/^character varying/, 'varchar').replace(/^character(?![a-z])/, 'char').replace(/ without time zone$/, '')
  .replace(/^(int|int4)(?![a-z])/, 'integer').replace(/^(bool|boolean)$/, 'tinyint(1)').replace(/^(double|float8)$/, 'double precision').replace(/^decimal/, 'numeric')
  .replace(/^(clob|blob|dbclob)\((\d+)([kmg])\)/, (_, t, n, u) => `${t}(${n * { k: 1024, m: 1048576, g: 1073741824 }[u]})`); // Db2 writes a LOB's size as CLOB(1M) and stores it as 1048576

// Model -> neutral schema (the format reverse.js and the introspectors produce) for one dialect: physical names and types,
// effective nullability, identity, uniques, indexes. This is the ONLY place those facts are derived; sql() and comparison both read it.
// Tables/columns/indexes/views carry `key` (the model id) so two models can be matched by identity, not just by name.
// The tables a physical model derives from its settings' model: a COPY with the non-specific relationships turned into junction tables, every object numbered, and the Denormalization Mappings applied.
// toSchema reads it, and materialize freezes it: one derivation, so an independent model starts exactly where the derived one was.
function derive(M0) {
  const bad = MD.rawProblems(M0); // never emit raw SQL that could smuggle a statement, whatever its source
  if (bad.length) throw new Error('Refusing to export: ' + bad[0].msg);
  const M = JSON.parse(JSON.stringify(M0));
  M.r.filter(r => relDdl(r).nm).forEach(r => MD.resolveNM(M, r.id));
  for (let again = true, n = 0; again && n < M.e.length + 2; n++) { again = false; const at = new Map(M.e.flatMap(e => e.a).map(a => [a.id, a])); for (const e of M.e) for (const a of e.a) { const k = a.fk && at.get(a.fk.ref); if (k && MD.setFkCol(a, k, e)) again = true; } } // a model that has not been through syncFks yet (an older file, a test) gets the parent-column default too
  MD.numberObjects(M); // the stable numbers that name PK<n> and Ref<Parent><n> (a model never saved through the app gets them here, in model order)
  DNZ.applyTo(M); // Denormalization Mappings: the tables the physical model really has
  return M;
}
function toSchema(M0, d = M0.target || 'postgres', gen0, holdback = undefined) {
  const prof = PL.resolve(d, M0.platform, M0.version, M0.mapping), pfx = prof.flags, dflt = prof.id === PL.defaultProfile(d).id, gen = genOf(dflt ? gen0 : { ...gen0, pf: prof.id }, d), M = derive(M0); // prof: the platform version this model's script is written for
  const src = o => (o.sourceId ? { src: o.sourceId } : {}); // an independent model's object says which logical one it was made from: Compare matches the logical model to it on that (compare.js pair), then by name
  if (holdback) DNZ.noteKeys(M);
  const tn = e => fold(d, tname(e)), cn = a => fold(d, cname(a)); // the only place physical names are folded for the export
  const lakeDecl = (M.schemas || []).length > 0 || !!M.catalog; // a model that declares schemas or a catalog (model.json import) gets the Databricks schema statements and tags
  const tt = MD.termText(M); // a column's business term, as the glossary spells it
  const scn = x => x + (M.sfx || ''); // the active physical model may add a suffix to every schema (dev, test ...)
  const qn = e => (e.sc && d !== 'sqlite' ? fold(d, scn(e.sc)) + '.' : '') + tn(e); // schema-qualified table name (a dot separates the parts); the script leaves the schema out unless Generate Owner is on
  // Tags: the ones the user set, plus the facts imported model files carry as derived tags (explicit tags win).
  const tagsOf = (o, derived) => { const t = { ...(o.tags || {}) }; for (const [k, v] of Object.entries(derived)) if (v && !(k in t)) t[k] = v; return Object.keys(t).length ? t : undefined; };
  const udts = new Map(), sqs = d === 'sqlserver', dictUsed = { default: new Map(), rule: new Map() }; // udts: user datatypes SQL Server creates as types; dictUsed: the defaults and rules written as objects
  // A grantee: a database user or role of this model (their script names), else the name as typed (the user's kind: 'user' / 'group' / role).
  const dbu = (M.dbusers || []).filter(u => u.n), dbr = (M.dbroles || []).filter(r => r.n), uname = u => String(u).trim().replace(/\s+/g, '_');
  const principal = (to, k) => { const x = String(to).trim(), lc = x.toLowerCase(), u = dbu.find(v => v.n.toLowerCase() === lc), r = !u && dbr.find(v => v.n.toLowerCase() === lc); return u ? { to: uname(u.n), k: 'user', u: true } : r ? { to: r.n, k: '' } : { to: x, k }; };
  // Logical Only relationship: no FK constraint and NO FK column in the physical model. Do Not Generate relationship: only its constraint is left out; Do Not Generate table: see emit.
  // Inherits (PostgreSQL, identifying): the child declares only what it does not inherit, has no FOREIGN KEY, and its key is its own columns; every former subtype link
  // becomes one when the physical model asks for inheritance (M.subinh, the Generate Physical Model wizard's "Inheritance Relationship").
  const lo = new Set(M.r.filter(r => r.lo).map(r => r.id)), inherits = r => d === 'postgres' && !pfx.noInherit && r.ident && r.p !== r.c && !r.lo && !!(r.inh || (M.subinh && r.sc));
  const tables = M.e.filter(e => !e.lo).map(e => { // a logical-only entity is not in the database
    const rels = M.r.filter(r => r.c === e.id && !MD.ent(M, r.p).lo && !lo.has(r.id)).sort((a, b) => a.no - b.no);
    const inhIds = new Set(rels.filter(inherits).map(r => r.id)), inhOnly = a => MD.fkLinks(a).length > 0 && MD.fkLinks(a).every(l => inhIds.has(l.rel));
    const own = e.a.filter(a => !(a.fk && !a.fk.nat && MD.fkLinks(a).every(l => lo.has(l.rel)))), declared = own.filter(a => !inhOnly(a)); // own: the columns this table has; declared: the ones its CREATE TABLE lists
    const pkAll = own.filter(a => a.pk), pk = declared.some(a => a.pk) ? declared.filter(a => a.pk) : pkAll, uniq = new Map();
    own.filter(a => a.uq).forEach(a => { const k = cn(a).toLowerCase(); if (!uniq.has(k)) uniq.set(k, { cols: [cn(a)] }); }); // an unnamed UNIQUE constraint; alternate keys are indexes (below)
    const isUc = k => k.uc && !k.lo && k.cols.length && k.cols.every(c => own.some(a => a.id === c));
    (e.ak || []).filter(isUc).forEach(k => { const cs = k.cols.map(c => cn(MD.attr(M, c))); uniq.set(cs.join('\0').toLowerCase(), { cols: cs, name: fold(d, k.pn || physName(k.n)) }); }); // an alternate key kept as a UNIQUE constraint (a reverse-engineered one): it keeps its name
    const ix = (k, i, unique) => ({ key: k, name: fold(d, i.pn || physName(i.n)), cols: i.cols.map(c => cn(MD.attr(M, c))), unique });
    const indexes = [
      ...(e.ak || []).filter(k => !k.uc && !k.lo && k.cols.length && String(k.n).trim() && k.cols.every(c => own.some(a => a.id === c))).map(k => ({ ...ix(k.id, k, true), kind: 'ak' })), // an alternate key becomes a unique index named as the user typed it
      ...(e.idx || []).filter(i => !i.lo && i.cols.length).map(i => ({ ...ix(i.id, i, !!i.uq), kind: i.ie ? 'ie' : 'idx' })),
      ...rels.map(r => ({ r, cols: MD.relFkPairs(M, r).map(x => MD.attr(M, x.col)) })).filter(x => x.cols.length).map(x => ({ key: 'fk:' + x.r.id, name: fkIndexName(MD.ent(M, x.r.p), x.r), cols: x.cols.map(cn), unique: false, kind: 'fk' })),
    ].filter(i => ({ ak: gen.akIdx, ie: gen.ieIdx, fk: gen.fkIdx, idx: true })[i.kind]);
    const held = holdback && [e.id, DNZ.sourceOf(e)].some(id => holdback.tables.has(id));
    return {
      key: e.id, ...src(e), no: e.no, name: qn(e), ...(pfx.friendlyName ? { entity: e.n } : {}), pkName: pkNameOf(e), ...(e.dng ? { dng: true } : {}), ...(inhIds.size ? { inherits: rels.filter(inherits).map(r => qn(MD.ent(M, r.p))) } : {}), comment: e.d || undefined, pk: pk.map(cn), uniques: d === 'databricks' ? [] : [...uniq.values()], // Databricks has no UNIQUE constraint (lint says so)
      ...(held ? { aiHeld: true } : {}),
      tags: tagsOf(e, { dbx_domain: (!LAKE[d] || lakeDecl) && e.sc && e.sc.toLowerCase(), dbx_subdomain: e.sub, dbx_data_type: e.cls, steward: e.steward, sec_classification: e.sec && e.sec.cls, pii: e.sec && e.sec.pii ? 'true' : undefined, compliance: e.sec && e.sec.law && e.sec.law.length ? e.sec.law.join(',') : undefined }),
      checks: (e.ck || []).map(c => ({ name: String(c.n).trim() ? fold(d, physName(c.n)) : '', x: c.x.trim() })), grants: (e.gr || []).map(g => ({ ...principal(g.to, g.k), priv: g.priv, ...(g.rv && g.rv.length ? { rv: g.rv } : {}) })), pre: e.pre && e.pre.trim() ? e.pre : undefined, post: e.post && e.post.trim() ? e.post : undefined,
      store: e.st ? { ts: e.st.ts, part: (e.st.part || []).map(c => cn(MD.attr(M, c))), clu: (e.st.clu || []).map(c => cn(MD.attr(M, c))), ...(d === 'oracle' && e.st.ora ? { ora: e.st.ora } : {}), ...(d === 'oracle' && e.st.pt ? { pt: { ...e.st.pt, cols: (e.st.pt.cols || []).map(c => cn(MD.attr(M, c))) } } : {}) } : undefined, cmpx: e.cx && Object.values(e.cx).some(Boolean) ? e.cx : undefined,
      columns: declared.map(a => {
        const ud = MD.udtOf(M, a), asType = ud && sqs && gen.udts, t = asType ? (udts.set(ud.id, ud), quoteName(d, fold(d, physName(ud.n)), gen)) : ptype(M, a, d), df = DC.ddlFacts(M, a, d, gen, dictUsed); // a bound default / rule (dictionary.js); SQL Server writes a user datatype by name
        const ai = isIdentity(M, a) && d !== 'databricks' && pfx.ident !== 'none' && !(d === 'sqlite' && !(a.pk && pk.length === 1)); // Databricks has no identity; SQLite: only a single-column key can auto-increment
        return { key: a.id, ...src(a), name: cn(a), type: t, nullable: isNullable(M, a) && !(pfx.bitNotNull && /^bit$/i.test(t)), def: df.def, ...(df.check && (gen.colConstraint || (ckf(gen, d, 'ckTlOnly', pfx) && gen.tableCheck)) ? { check: df.check, ...(a.rn && String(a.rn).trim() && gen.colConstraint ? { ckName: String(a.rn).trim() } : {}) } : {}), ...(df.bind ? { bind: df.bind } : {}), comment: a.d || undefined, ...(a.cx && Object.values(a.cx).some(Boolean) ? { cmpx: a.cx } : {}),
          ...(held || (holdback && [a.id, DNZ.originOf(a), ...DNZ.keysOf(a)].some(id => holdback.columns.has(id))) ? { aiHeld: true } : {}),
          ai, ...(ai && a.gbd ? { gbd: true } : {}), ...(ai && Number.isSafeInteger(a.seed) ? { seed: a.seed } : {}), ...(ai && Number.isSafeInteger(a.inc) ? { inc: a.inc } : {}), tags: tagsOf(a, { dbx_business_glossary_term: tt(a), steward: a.steward }) };
      }),
      fks: [...rels].sort(fkOrder).filter(r => !r.dng && !inhIds.has(r.id)).map(r => {
        const pairs = MD.relFkPairs(M, r), pe = MD.ent(M, r.p), t = r.trg && r.trg.p || {}; // (a recursive relationship's own-key columns are part of the foreign key)
        return pairs.length && { name: fkNameOf(r, qn(pe), pfx.fkMax), cols: pairs.map(x => cn(MD.attr(M, x.col))), refTable: qn(pe), refCols: pairs.map(x => cn(MD.attr(M, x.key))), no: r.no, ...(t.d ? { onDelete: t.d } : {}), ...(t.u ? { onUpdate: t.u } : {}), ...relFlags(r, d) };
      }).filter(Boolean),
      indexes: LAKE[d] ? [] : indexes, lakeIndexes: LAKE[d] ? indexes : undefined, // Snowflake/Databricks have no real indexes: what is written for them stays out of the comparison
    };
  });
  const vname = v => (v.sc && d !== 'sqlite' ? fold(d, scn(v.sc)) + '.' : '') + fold(d, v.pn || physName(v.n));
  const views = (M.views || []).filter(v => !v.lo && hasViews(d, M)).map(v => { const b = viewBody(M, v, d, gen, qn, vname); return b && { key: v.id, ...src(v), name: vname(v), sql: b.sql, ...(b.cols ? { cols: b.cols } : {}), ...(v.gr && v.gr.length ? { grants: v.gr.map(g => ({ ...principal(g.to, g.k), priv: g.priv, ...(g.rv && g.rv.length ? { rv: g.rv } : {}) })) } : {}) }; }).filter(Boolean); // a Logical Only view is not in the database
  const metrics = d === 'databricks' ? (M.metrics || []).map(v => ({ key: v.id, name: (v.sc ? fold(d, scn(v.sc)) + '.' : '') + fold(d, v.n), yaml: v.yaml.replace(/^\n+|\s+$/g, '') })) : [];
  const declared = new Map((M.schemas || []).map(x => [x.n.toLowerCase(), x])), used = [...new Set([...M.e.map(e => e.sc), ...(hasViews(d, M) ? M.views || [] : []).map(v => v.sc), ...(d === 'databricks' ? (M.metrics || []).map(v => v.sc) : [])].filter(Boolean))];
  const lakeDeclared = lakeDecl; // Databricks: no CREATE SCHEMA and no owner unless the box is ticked; a model that declares schemas (model.json import) keeps them
  const schemas = d === 'sqlite' || (LAKE[d] && !lakeDeclared) ? [] : [...(M.schemas || []).map(x => x.n), ...used.filter(n => !declared.has(n.toLowerCase()))].map(n => ({ name: fold(d, scn(n)), comment: (declared.get(n.toLowerCase()) || {}).d || undefined, tags: (declared.get(n.toLowerCase()) || {}).tags }));
  const procs = (M.procs || []).filter(p => p.sql.trim()).map(p => ({ key: p.id, kind: p.kind, name: p.n, sql: p.sql }));
  const types = [...udts.values()].map(u => ({ name: fold(d, physName(u.n)), base: mapTypeM(M, u.t, d), nn: !!u.nn }));
  const dictObjs = k => [...dictUsed[k].values()].map(o => ({ name: fold(d, physName(o.n)), x: o.x })).sort(byName), has = k => dictUsed[k].size > 0, onlyIds = (list, ids) => list.filter(x => ids.includes(x.id));
  const dbusers = (sqs || d === 'oracle') && !pfx.noPrincipals ? onlyIds(dbu, gen.users).map(u => ({ key: u.id, name: uname(u.n), ...(u.login ? { login: u.login } : {}), ...(u.pw ? { pw: u.pw } : {}), ...Object.fromEntries(['pwk', 'lock', 'expire', 'penc', 'dts', 'tts', 'prof'].filter(f => u[f]).map(f => [f, u[f]])) })) : [], dbroles = (sqs || d === 'oracle') && !pfx.noPrincipals ? onlyIds(dbr, gen.roles).map(r => ({ key: r.id, name: r.n, ...(r.pw ? { pw: r.pw } : {}), ...(r.ni ? { ni: true } : {}) })) : [];
  return { tables, ...(lakeDecl && LAKE[d] ? { lakeDeclared: true } : {}), ...(types.length ? { udts: types } : {}), ...(has('default') || has('rule') ? { dict: { defaults: dictObjs('default'), rules: dictObjs('rule') } } : {}), ...(dbusers.length ? { dbusers } : {}), ...(dbroles.length ? { dbroles } : {}), views, metrics, schemas, catalog: M.catalog ? fold(d, M.catalog) : undefined, has: { names: true, comments: true, checks: true }, ...(dflt ? {} : { pf: prof.id }), ...(procs.length ? { procs } : {}), ...(M.pp && !M.pp.off && (M.pp.pre || M.pp.post) ? { script: { pre: M.pp.pre || '', post: M.pp.post || '' } } : {}) }; // has: what a comparison may rely on this side to say
}

// ---- schema -> SQL. Script order: FK drops, table drops, CREATE TABLEs alphabetical (each with its comments and grants),
// PK/unique ALTERs, indexes, foreign keys as ALTER TABLE ... ADD CONSTRAINT (grouped by child table, by relationship number), views, procedures.
// SQLite cannot ALTER-add an FK, so its CREATE TABLE holds them.
// Names are quoted ONLY when the platform needs it: spaces/punctuation, a leading digit, and on PostgreSQL an upper-case letter;
// reserved words such as Order are NOT quoted unless the option 'Enclose Names in Quotes' is on ('all', or only the 'conflict'ing ones).
const RESERVED = new Set('ADD ALL ALTER AND ANY AS ASC BETWEEN BY CASE CHECK COLUMN CONSTRAINT CREATE CROSS CURRENT DEFAULT DELETE DESC DISTINCT DROP ELSE EXISTS FOR FOREIGN FROM FULL GRANT GROUP HAVING IN INDEX INNER INSERT INTERSECT INTO IS JOIN KEY LEFT LIKE LIMIT NOT NULL ON OR ORDER OUTER PRIMARY REFERENCES RIGHT SELECT SET TABLE THEN TO UNION UNIQUE UPDATE USER USING VALUES VIEW WHEN WHERE WITH'.split(' '));
const needsQuote = (d, s, g = {}) => {
  if ((g.quote && g.quoteMode !== 'conflict') || fl(g).quoteAll) return true; // Firebird quotes every name
  if (!(d === 'postgres' && !fl(g).bareCase ? /^[a-z_][a-z0-9_]*$/ : /^[A-Za-z_][A-Za-z0-9_]*$/).test(s)) return true; // a plain name: letters, digits, _ (no # or $: platforms read them differently)
  return (d === 'sqlite' || (g.quote && g.quoteMode === 'conflict')) && RESERVED.has(s.toUpperCase());
};
/** @param {string} d dialect @param {string} name @param {Object<string, any>} [g] Generate Database options @returns {string} */
const quoteName = (d, name, g) => { // ONE identifier (a column, constraint or index name may contain a dot)
  if (MD.CONTROL.test(name)) throw new Error('Refusing to export: a name contains a control character (such as a line break)'); // whatever the source of the name, it never reaches a script
  return needsQuote(d, name, g) ? (QS[fl(g).qs] || QUOTE[d])(name) : name;
};
// A table or view name as the script writes it: schema.table only with Generate Owner.
const ownerName = (d, name, g) => quoteId(d, g.owner ? name : lastPart(name), g);
/** @param {string} d dialect @param {string} name @param {Object<string, any>} [g] Generate Database options @returns {string} */
const quoteId = (d, name, g) => (name.includes('.') ? name.split('.') : [name]).map(p => quoteName(d, p, g)).join('.'); // a table name, possibly schema.table: each part on its own
// A text literal for descriptions/comments. These are DATA we escape ourselves (unlike types/defaults, which are checked raw SQL).
// MySQL treats backslash as an escape inside literals, PostgreSQL does not.
function strLit(d, s, g) {
  let t = String(s);
  if (MD.separatorLine(t)) throw new Error('Refusing to export: a text contains a line with only GO or /, or starting with : or !!, or a line with only a dot (SQL clients run these as commands).');
  // a description is free text: a line that starts with a client command word (HOST, source, @ ...) is joined to the line before it, so no client reads it as a command
  t = MD.joinClientLines(t);
  // SQL*Plus ends statement entry at a blank line and at a line with only a dot, so Oracle text is written without blank lines and a lone dot gets a no-break space
  if (d === 'oracle') t = t.replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n').replace(/(^|\n)([ \t]*)\.([ \t]*)(?=\n|$)/g, '$1$2 .$3');
  // MySQL and Snowflake read a backslash in a literal as an escape (written \\ ), and double the quote; Spark SQL (Databricks) escapes the quote with a backslash too.
  // A PostgreSQL-family platform whose literals read a backslash as an escape too (bsEsc in its platform flags: Redshift, Greenplum, from their PostgreSQL 8.x heritage) doubles it, so a comment cannot end its literal early.
  const bsq = d === 'databricks' || !!(g && fl(g).bsQuote), bs = d === 'mysql' || d === 'snowflake' || bsq || !!(g && fl(g).bsEsc); // bsQuote (platform flags: BigQuery, Hive): a quote is escaped with a backslash too, as Spark SQL does
  return (d === 'sqlserver' ? "N'" : "'") + t.replace(/\0/g, '').replace(bs ? /[\\']/g : /'/g, m => (m === '\\' ? '\\\\' : bsq ? "\\'" : "''")) + "'";
}
const LAKE = { databricks: true, snowflake: true };
const VIEWS = { mysql: false }; // platforms with no views (MySQL 8.x: the View tools are grey and the Generate Database wizard has no Views tab); every other platform has them
const hasViews = (d, M) => VIEWS[d] !== false && (PL.resolve(d, M && M.platform, M && M.version).flags.views !== false); // M: a model (its platform version may have no views either)
// The CHECK rules for PostgreSQL 13-16, MySQL 8 and Snowflake, which are the default versions of their dialects: a column-level CHECK drops its name (ckNoName); the columns' CHECKs come before the
// table's own (ckColFirst); Generate Column Constraint unticked still writes the column CHECKs, unnamed and table-level, when Generate Table-level Check Constraint is ticked (ckTlOnly, MySQL 8 only). A version with its own platform
// (g.pf, pfx) says so with the flag of the same name; the other platforms keep the earlier behaviour (named, the table's checks first).
const CK_DIALECT = { postgres: { ckNoName: 1, ckColFirst: 1 }, mysql: { ckNoName: 1, ckColFirst: 1, ckTlOnly: 1 }, snowflake: { ckNoName: 1 } };
const ckf = (g, d, k, flags = fl(g)) => (flags[k] !== undefined ? !!flags[k] : !(g && g.pf) && !!(CK_DIALECT[d] && CK_DIALECT[d][k]));
const writtenDef = (def, g) => g.colDefault !== false && def; // the default a column's DDL carries: none when Generate Column Default is off (colParts and lint's server-refusal check)
// MySQL requires the current-time DEFAULT and ON UPDATE functions to match the emitted column's precision.
const MY_CLOCK = String.raw`(CURRENT_TIMESTAMP|LOCALTIMESTAMP|LOCALTIME|NOW)(\s*\(\s*(?:0*([0-6]))?\s*\))?`;
const MY_TIME_DEFAULT = new RegExp(String.raw`^(\s*)${MY_CLOCK}(\s*)$`, 'i');
const MY_TIME_UPDATE = new RegExp(String.raw`^(ON\s+UPDATE\s+)${MY_CLOCK}(\s*)$`, 'i');
function myTimeUpdateAt(def) {
  // Find the clause boundary without parsing the preceding default. Quoted text/identifiers are single tokens, and an expression's parentheses keep its words out of scope.
  let depth = 0;
  for (const { 0: token, index } of def.matchAll(/'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*"|`(?:[^`]|``)*`|[()]|[\w$\u0080-\uffff]+/g)) {
    if (token === '(') depth++;
    else if (token === ')') depth--;
    else if (depth === 0 && /^ON$/i.test(token) && MY_TIME_UPDATE.test(def.slice(index))) return index;
  }
  return def.length;
}
const fspDef = (def, type, d, explicitMismatch) => {
  const n = d === 'mysql' && /^\s*(?:DATETIME|TIMESTAMP)(?:\s*\(\s*0*([0-6])\s*\))?\s*$/i.exec(String(type || ''));
  if (!n || !def) return def;
  const target = n[1] || '0', text = String(def), at = myTimeUpdateAt(text);
  const precision = (clause, lead, fn, args, digit, tail) => {
    if ((digit || '0') === target || (!args && /^now$/i.test(fn))) return clause;
    if (digit) explicitMismatch?.(digit, target);
    return `${lead}${fn}(${target})${tail}`;
  };
  return text.slice(0, at).replace(MY_TIME_DEFAULT, precision) + text.slice(at).replace(MY_TIME_UPDATE, precision);
};
const named = (g, n, body) => (!n ? body : `CONSTRAINT ${n} ${body}`); // a constraint with its name (already quoted)
const IMPLIES_NN = { oracle: 1, sqlserver: 1, mysql: 1, db2: 1, snowflake: 1, postgres: 1 }; // an identity column is written without NOT NULL there; Databricks keeps it
// One column as [name, type, rest] (the table layout pads them into columns). Identity per platform (PostgreSQL: GENERATED ALWAYS unless Generated by Default is ticked).
function colParts(c, d, g = {}) {
  const q = quoteName(d, c.name, g), s = c.seed ?? 1, i = c.inc ?? 1;
  let ty = c.type || '';
  const ist = fl(g).ident || d; // the identity syntax of the platform version; 'none': the platform writes no identity
  if (c.ai) ty += { postgres: ` GENERATED ${c.gbd ? 'BY DEFAULT' : 'ALWAYS'} AS IDENTITY (START WITH ${s} INCREMENT BY ${i})`, oracle: ` GENERATED ALWAYS AS IDENTITY (START WITH ${s} INCREMENT BY ${i} NOCYCLE)`, sqlserver: ` IDENTITY(${s},${i})`, mysql: ' AUTO_INCREMENT',
    db2: ` GENERATED ALWAYS AS IDENTITY (START WITH ${s}, INCREMENT BY ${i}, NO CACHE)`, snowflake: ` IDENTITY(${s},${i})`, redshift: ` IDENTITY(${s},${i})`,
    db2z: ` GENERATED ALWAYS AS IDENTITY (START \nWITH ${s}, INCREMENT BY ${i}, NO CACHE, NO CYCLE)` /* z/OS breaks the line after START (LUW does not) */,
    sybase: ' IDENTITY' /* Sybase ASE, ASA, IQ: no seed or increment */, teradata: ` GENERATED ${c.gbd ? 'BY DEFAULT' : 'ALWAYS'} AS IDENTITY (START WITH ${s} INCREMENT BY ${i})` /* written after NOT NULL */ }[ist] || '';
  const idTail = ist === 'teradata' && c.ai ? ty.slice((c.type || '').length).trim() : ''; if (idTail) ty = c.type || ''; // Teradata: the identity clause follows NOT NULL, the type stays plain
  const nn = c.ai && IMPLIES_NN[d] && !fl(g).identNN ? '' : d === 'sqlserver' ? (c.nullable ? 'NULL' : 'NOT NULL') : c.nullable ? '' : 'NOT NULL';
  const def = writtenDef(c.def, g) ? (d === 'db2' ? 'WITH DEFAULT ' : 'DEFAULT ') + fspDef(c.def, c.type, d) : '', cm = c.comment && g.colComments && !fl(g).noComments && (g.inlineComment || d === 'mysql' || d === 'databricks') ? 'COMMENT ' + strLit(d, c.comment, g) : '';
  const rest = (d === 'db2' || d === 'databricks' ? [nn, def, cm, idTail] : [def, nn, cm, idTail]).filter(Boolean).join(' ') + (c.check && !g.tableCheck && def && !nn && !cm ? ' ' : '') + (c.check && !g.tableCheck ? `\n\u0001${named(g, c.ckName && g.colConName && !ckf(g, d, 'ckNoName') && quoteName(d, c.ckName, g), `CHECK (${DC.ruleSql(c.check, q)})`)}` : ''); // an inline CHECK on its own line, aligned under the column name by tableStmt; named when the column has a constraint name
  return [q, ty, rest];
}
const colDef = (c, d, g) => colParts(c, d, g).filter(Boolean).join(' ').replace('\n\u0001', ' ');
const cols = (d, names, g) => names.map(n => quoteName(d, n, g)).join(', ');
// Referential actions (the relationship's Trigger tab, Parent Update / Parent Delete): each platform writes only the actions it has, a dropped one leaves no text at all
// (a plain FK), child-side Restrict writes nothing anywhere and no trigger is generated. RI_ACTIONS[platform] = [delete actions, update actions] it writes.
const RI_WORD = { R: 'RESTRICT', C: 'CASCADE', SN: 'SET NULL', SD: 'SET DEFAULT' };
const RI_ACTIONS = { postgres: ['R C SN SD', 'R C SN SD'], mysql: ['R C SN', 'R C SN'], snowflake: ['R C SN', 'R C SN'], oracle: ['C SN', ''], db2: ['R C SN', 'R'], sqlserver: ['C SN', 'C'], databricks: ['', ''],
  sqlite: ['R C SN SD', 'R C SN SD'] }; // sqlite: the PostgreSQL actions
// The relationship flags a platform writes: SQL Server NOCHECK / Not For Replication, Oracle Disable / Deferrable / Initially Deferred / NoValidate; no other platform has them. po (Physical Only) is carried for Compare only.
const REL_FLAGS = { sqlserver: ['nck', 'nfr'], oracle: ['dis', 'dfr', 'idf', 'nvl'] };
const relFlags = (r, d) => Object.fromEntries([...(REL_FLAGS[d] || []), 'po'].filter(k => r[k]).map(k => [k, true]));
// What follows REFERENCES parent(col): SQL Server `  NOT FOR REPLICATION`; Oracle two spaces, DEFERRABLE, then DISABLE and NOVALIDATE (Disable alone already writes DISABLE NOVALIDATE; NoValidate alone leaves the DISABLE slot empty, so three spaces).
const fkFlagText = (d, fk) => (d === 'sqlserver' ? (fk.nfr ? '  NOT FOR REPLICATION' : '')
  : d === 'oracle' ? (fk.dis || fk.nvl ? `  ${fk.dfr ? 'DEFERRABLE' + (fk.idf ? ' INITIALLY DEFERRED' : '') + ' ' : ''}${fk.dis ? 'DISABLE' : ''} NOVALIDATE` : fk.dfr ? `  DEFERRABLE${fk.idf ? ' INITIALLY DEFERRED' : ''}` : '') : '');
const riAllowed = (d, g) => (fl(g).riAct || RI_ACTIONS[d] || ['', '']).map(x => x.split(' ')); // [delete actions, update actions] the platform version's script writes
// The referential actions of a relationship's Trigger tab ({d, u}: action codes) that the script of platform d, in M's platform version, cannot write: ['ON UPDATE SET NULL', ...].
const riUnwritten = (M, d, t = {}) => { const [dl, up] = riAllowed(d, { pf: PL.resolve(d, M.platform, M.version, M.mapping).id }); return [['DELETE', t.d, dl], ['UPDATE', t.u, up]].filter(([, a, ok]) => a && !ok.includes(a)).map(([k, a]) => `ON ${k} ${RI_WORD[a]}`); };
function riClause(d, fk, g = {}) {
  const [dl, up] = riAllowed(d, g);
  const parts = [fk.onDelete && dl.includes(fk.onDelete) && ['ON DELETE', fk.onDelete], fk.onUpdate && up.includes(fk.onUpdate) && ['ON UPDATE', fk.onUpdate]].filter(Boolean);
  // SQL Server order: ON DELETE CASCADE ON UPDATE CASCADE but ON UPDATE CASCADE ON DELETE SET NULL: a Cascade clause comes first, otherwise ON DELETE first
  if (d === 'sqlserver') parts.sort((x, y) => Number(y[1] === 'C') - Number(x[1] === 'C'));
  return parts.map(([k, a]) => ` ${k} ${RI_WORD[a]}`).join('');
}
// A primary or foreign key's constraint name: conBare, a plain name is not quoted even where every other name is (Firebird); quoteCons, it is quoted though the other names are not (Redshift).
const conName = (d, n, g) => { const f = fl(g); return f.conBare && /^[A-Za-z_]\w*$/.test(n) ? n : f.quoteCons ? quoteName(d, n, { ...g, quote: true, quoteMode: 'all' }) : quoteName(d, n, g); };
const fkName = (d, fk, g) => (fk.name && g.fkName !== false && !fl(g).fkNoName ? conName(d, fk.name, g) : '');
// A foreign key in three pieces: [CONSTRAINT <name>], FOREIGN KEY (...), REFERENCES parent(...) and what follows it. fkClause joins them on one line or two (the Table Editor / inside CREATE TABLE); the script puts each on its own line (fkAlter).
const fkParts = (d, fk, g = {}, qt) => { const n = fkName(d, fk, g), nm = n && fl(g).fkNoKw;
  return [n && !nm ? `CONSTRAINT ${n}` : '', `FOREIGN KEY ${nm ? n + ' ' : ''}(${cols(d, fk.cols, g)})`, `REFERENCES ${(qt || (x => ownerName(d, x, g)))(fk.refTable)}${d === 'databricks' ? '' : `(${cols(d, fk.refCols, g)})`}${riClause(d, fk, g)}${fkFlagText(d, fk)}${fl(g).fkTail || ''}`]; };
/**
 * @param {string | boolean} [nl] truthy: the REFERENCES part on its own line
 * @param {(name: string) => string} [qt] quotes the parent table (default: ownerName)
 */
const fkClause = (d, fk, g = {}, nl = '', qt) => { const [c, f, r] = fkParts(d, fk, g, qt); return `${c ? c + ' ' : ''}${f}${nl ? '\n    ' : ' '}${r}`; };
// Oracle storage clauses after the table's closing parenthesis (Oracle 19c Table Editor > DDL, in this order): PCTFREE, PCTUSED, INITRANS, MAXTRANS, LOGGING | NOLOGGING, NOPARALLEL, STORAGE(...), CACHE | NOCACHE,
// ENABLE ROW MOVEMENT, PARTITION BY RANGE (cols)( ... ), COMPRESS | NOCOMPRESS. The Table Editor's DDL tab (o.tab) always shows the defaults LOGGING NOPARALLEL NOCACHE NOCOMPRESS and `USING INDEX LOGGING` under the key;
// the script (storage options unticked) has none of them, so it writes these clauses only once something is set on the Storage or Partitions tab.
// Not written: Parallel ticked, Temporary Table, Index Organized, External Table, partition types other than RANGE. The keyword order inside STORAGE after INITIAL and the partition separator follow Oracle's grammar.
const oraStorage = (st, tab) => {
  const o = (st && st.ora) || {}, pt = st && st.pt, parts = pt && pt.ty === 'RANGE' && (pt.cols || []).length && (pt.rows || []).length ? pt.rows : [], set = Object.keys(o).some(k => !['temp', 'org', 'onCommit', 'ext', 'par', 'parDeg', 'parInst'].includes(k)) || parts.length; // (the settings that are not written do not switch the clauses on)
  if (!set && !tab) return '';
  const stor = (x, dflt) => { const f = [...(x.initExt !== undefined ? [`INITIAL ${x.initExt}K`] : []), ...(x.nextExt !== undefined ? [`NEXT ${x.nextExt}K`] : []), ...(x.minExt !== undefined ? [`MINEXTENTS ${x.minExt}`] : []), ...(x.maxExt !== undefined ? [`MAXEXTENTS ${x.maxExt}`] : dflt ? ['MAXEXTENTS UNLIMITED'] : []), ...(x.pctInc !== undefined ? [`PCTINCREASE ${x.pctInc}`] : []), ...(x.freeLists !== undefined ? [`FREELISTS ${x.freeLists}`] : []), ...(x.freeGroups !== undefined ? [`FREELIST GROUPS ${x.freeGroups}`] : []), ...(x.buf ? [`BUFFER_POOL ${x.buf}`] : [])]; return f.length ? [`STORAGE(${f.join(' ')}\n    )`] : []; };
  const phys = x => [...(x.pctFree !== undefined ? [`PCTFREE ${x.pctFree}`] : []), ...(x.pctUsed !== undefined ? [`PCTUSED ${x.pctUsed}`] : []), ...(x.iniTrans !== undefined ? [`INITRANS ${x.iniTrans}`] : []), ...(x.maxTrans !== undefined ? [`MAXTRANS ${x.maxTrans}`] : [])];
  const part = parts.length ? [`PARTITION BY RANGE (${pt.cols.join(', ')})(\n${parts.map(r => ['PARTITION ' + r.n, `VALUES LESS THAN (${r.v})`, ...(r.ts ? ['TABLESPACE ' + r.ts] : []), r.nl ? 'NOLOGGING' : 'LOGGING', ...phys(r), ...stor(r, true)].join('\n')).join(',\n')}\n)`] : [];
  return '\n' + [...phys(o), o.nolog ? 'NOLOGGING' : 'LOGGING', 'NOPARALLEL', ...stor(o, false), o.cache ? 'CACHE' : 'NOCACHE', ...(o.rowMove ? ['ENABLE ROW MOVEMENT'] : []), ...part, o.compress ? 'COMPRESS' : 'NOCOMPRESS'].join('\n');
};
const pkClause = (t, d, g) => {
  const n = g.pkName && t.pkName && d !== 'mysql' ? conName(d, t.pkName, g) : ''; // MySQL: PRIMARY KEY (...) has no name
  const k = cols(d, t.pk, g);
  return named(g, n, `PRIMARY KEY${d === 'sqlserver' ? (g.pkClustered ? ' CLUSTERED' : ' NONCLUSTERED') : ''} (${k})${fl(g).pkTail ?? (d === 'snowflake' || d === 'databricks' ? ' ' : '')}`); // Snowflake ends the key with a space
};
// The tables FKs may sit inside: ordered parents first (cycles and self references fall back to alphabetical).
// Table order: case-insensitive, and per character punctuation (_ . space) before digits before letters, so `_gamma, 9nine, alpha, ALPHAX, Beta, beta_2, Beta2, BetaA, Zeta`;
// a prefix comes before its extension. Not byte order and not Intl (which differs by machine). Characters beyond ASCII rank as letters, by code point.
const collRank = c => (/[a-z]/.test(c) || c > '\u007f' ? 2 : /[0-9]/.test(c) ? 1 : 0);
const byName = (a, b) => {
  const x = a.name.toLowerCase(), y = b.name.toLowerCase();
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return collRank(x[i]) - collRank(y[i]) || (x[i] < y[i] ? -1 : 1);
  return x.length - y.length;
};
function dependencyOrder(ts, cmp = byName) {
  const out = [], done = new Set(), by = new Map(ts.map(t => [t.name, t])), visit = (t, path) => {
    if (done.has(t.name) || path.has(t.name)) return; path.add(t.name);
    for (const n of [...t.fks.map(f => f.refTable), ...(t.inherits || [])]) { const p = by.get(n); if (p && p !== t) visit(p, path); } // (INHERITS needs the parent first)
    done.add(t.name); out.push(t);
  };
  [...ts].sort(cmp).forEach(t => visit(t, new Set())); return out;
}
// Generate Table-level Check Constraint: the table's own checks first, then every column's check in column order, each as a line of the table (a named column check keeps its name)).
function tableChecks(t, d, g) {
  if (!g.tableCheck) return [];
  const line = (n, x) => named(g, n && quoteName(d, n, g), `CHECK (${x})`);
  const own = t.checks.map(c => ({ n: g.tblConName && c.name, x: c.x })), col = t.columns.filter(c => c.check).map(c => ({ n: g.colConName && c.ckName, x: DC.ruleSql(c.check, quoteName(d, c.name, g)) }));
  return (ckf(g, d, 'ckColFirst') ? [...col, ...own] : [...own, ...col]).map(c => line(c.n, c.x)); // the columns' checks first on PostgreSQL 13-16 and MySQL 8
}
// CREATE TABLE (no terminator). o.fks: the foreign keys go inside it (Table Editor DDL tab); o.qt: how the table name is written.
function tableStmt(t, d, g0, o = {}) {
  const g = genOf(g0, d), qt = o.qt || (n => ownerName(d, n, g));
  const inlinePk = d === 'sqlite' && t.pk.length === 1 && t.columns.some(c => c.name === t.pk[0] && c.ai); // SQLite AUTOINCREMENT must be inline
  const parts = t.columns.map(c => inlinePk && c.name === t.pk[0] ? [quoteName(d, c.name, g), 'INTEGER', 'PRIMARY KEY AUTOINCREMENT'] : colParts(c, d, g));
  const w1 = Math.max(...t.columns.map(c => c.name.length)) + 4, w2 = Math.max(...parts.map(p => p[1].length)) + (d === 'databricks' ? 6 : 4); // (Databricks: the type column is the longest type + 6)
  const lines = parts.map(([a, b, r]) => (a.padEnd(w1) + (r ? b.padEnd(w2) + r : b)).trimEnd().replace('\u0001', ' '.repeat(w1 + 4)));
  const checks = d !== 'databricks' ? tableChecks(t, d, g) : []; // Databricks: ALTER TABLE ... ADD CONSTRAINT (below)
  const ukOn = g.uk !== 'none' && !g.ukAlter, fksIn = o.fks || d === 'sqlite';
  const body = [...lines,
    ...(ukOn ? t.uniques.map(u => named(g, g.ukName && u.name ? conName(d, u.name, g) : '', `UNIQUE (${cols(d, u.cols, g)})`)) : []),
    ...checks,
    t.pk.length && !inlinePk && g.pk === 'constraint' && !g.pkAlter && pkClause(t, d, g) + (d === 'oracle' && o.tab ? '\n    USING INDEX\n        LOGGING' : ''),
    ...(fksIn && g.ri !== 'none' ? t.fks.map(f => fkClause(d, f, g, true, qt)) : []),
  ].filter(Boolean);
  const ts = t.store && t.store.ts ? quoteName(d, t.store.ts, g) : '', place = !ts ? '' : fl(g).tsKw !== undefined ? (fl(g).tsKw ? ` ${fl(g).tsKw} ${ts}` : '') : d === 'db2' ? ' IN ' + ts : d === 'sqlserver' ? ' ON ' + ts : d === 'sqlite' ? '' : ' TABLESPACE ' + ts; // db2: IN tablespace, SQL Server: ON filegroup
  const pkSp = (b, i) => (d === 'postgres' && !g.pf && o.script && fksIn && g.ri !== 'none' && t.fks.length && i === body.length - t.fks.length - 1 && b.includes('PRIMARY KEY') ? ', \n    ' : ',\n    '); // a key followed by foreign keys inside CREATE TABLE ends `, ` with a trailing space (PostgreSQL 13-16 only; the default version has no flags at this point, so it is the dialect's own rule)
  const head = `CREATE TABLE ${qt(t.name)}${fl(g).tableHead || ''}${d === 'databricks' ? '\n(' : '('}\n    ${body.map((b, i) => b + (i < body.length - 1 ? pkSp(b, i) : '')).join('')}\n)${t.inherits && t.inherits.length ? ` INHERITS (${t.inherits.map(n => qt(n)).join(', ')})${o.fks ? '' : ' '}` : ''}`; // the script ends the list with a space; the Table Editor's DDL tab has no space
  if (d === 'databricks') { const part = t.store && t.store.part && t.store.part.length ? `\nPARTITIONED BY (${cols(d, t.store.part, g)})` : '', clu = t.store && t.store.clu && t.store.clu.length ? `\nCLUSTER BY (${cols(d, t.store.clu, g)})` : ''; return head + (part || clu ? '\nUSING DELTA' : '') + part + clu; }
  if (d === 'snowflake') return head + (t.store && t.store.clu && t.store.clu.length ? ` CLUSTER BY (${cols(d, t.store.clu, g)})` : '');
  const opts = fl(g).friendlyName ? `\nOPTIONS( \n    friendly_name = ${bqStr(t.entity ?? lastPart(t.name))}\n)` : ''; // BigQuery writes the entity's name as the table's friendly name (the table's description is not written)
  const end = fl(g).tblEnd || ''; // (Hive: a blank line before the `;`)
  if (d === 'oracle') return head + end + place + oraStorage(t.store, o.tab) + opts;
  return head + end + (d === 'mysql' ? 'ENGINE=' + (/^[A-Za-z_]+$/.test(o.engine || '') ? o.engine.toUpperCase() : 'INNODB') + place + (t.comment && g.comments ? '\nCOMMENT=' + strLit(d, t.comment, g) : '') : place) + opts; // (MySQL: INNODB, not MYISAM, which drops foreign keys)
}
const emitTable = (t, d, g, o) => tableStmt(t, d, g, o); // o.engine: a MySQL table that is not InnoDB keeps its engine (a Compare script that rebuilds it)
const fkStmt = (t, fk, d, g0, qt) => { const g = genOf(g0, d); return `ALTER TABLE ${(qt || (n => ownerName(d, n, g)))(t.name)} ADD ${fkClause(d, fk, g, '', qt)}`; };
const emitFk = fkStmt;
// wrap72 (Db2 z/OS): a line that would pass 71 characters breaks before the word that does not fit, the spaces before it stay at the end of the line, the rest starts at column 1 (a last line of exactly 71 characters is followed by an empty line).
const wrapLines = (s, g, max = 71) => (!fl(g).wrap72 ? s : s.split('\n').map(l => { const out = []; let cur = ''; for (const w of l.match(/\s*\S+\s*/g) || [l]) { if (cur && cur.length + w.trimEnd().length > max) { out.push(cur); cur = w.trimStart(); } else cur += w; } return [...out, cur, ...(cur.length === max ? [''] : [])].join('\n'); }).join('\n'));
// The name an index is written with: Db2 z/OS qualifies it with the table's owner when Generate Owner is on.
const idxName = (d, t, i, g) => { const n = quoteName(d, i.name, g), k = t.name.lastIndexOf('.'); return fl(g).idxOwner && g.owner && k > 0 ? quoteId(d, t.name.slice(0, k), g) + '.' + n : n; };
// An index (no terminator), or null where the platform has none of that kind (Snowflake writes no unique index, Databricks only a bloom filter for the user's own non-unique ones).
function indexStmt(t, i, d, g0, qt) {
  const g = genOf(g0, d), q = qt || (n => ownerName(d, n, g));
  if (i.unique ? !g.idxUnique : !g.idxNonunique) return null;
  if (fl(g).idxFmt === 'hive') return `CREATE INDEX ${quoteName(d, i.name, g)} ON TABLE ${q(t.name)}(${cols(d, i.cols, g)}) AS 'COMPACT' WITH DEFERRED REBUILD`; // Hive has no unique index: the primary key's index is a plain one too
  if (fl(g).idxFmt === 'bigquery') return i.unique ? null : `CREATE SEARCH INDEX ${quoteName(d, i.name, g)} \nON ${q(t.name)} (${cols(d, i.cols, g)})`; // every index is a search index; a unique one has no BigQuery form
  if (d === 'databricks') return i.unique || i.kind === 'fk' ? null : `CREATE BLOOMFILTER INDEX\nON TABLE ${q(t.name)}\nFOR COLUMNS (${cols(d, i.cols, g)})`;
  if (d === 'snowflake' && i.unique) return null;
  if (fl(g).idxFmt === 'teradata') return `CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${quoteName(d, i.name, g)} (${cols(d, i.cols, g)}) ON ${q(t.name)}`; // the column list comes before ON
  return wrapLines(`CREATE ${i.unique ? 'UNIQUE ' : ''}INDEX ${idxName(d, t, i, g)} ON ${q(t.name)}(${cols(d, i.cols, g)})`, g);
}
const emitIndex = indexStmt;
// The Generate Database script writes `CREATE VIEW name   AS` (three spaces; the Table Editor's DDL tab one) and the optional column list after the name.
const viewStmt = (v, d, g = {}, script = false) => `CREATE VIEW ${ownerName(d, v.name, g)}${v.cols ? `(${cols(d, v.cols, g)})` : ''}${script && d !== 'oracle' ? '   ' : ' '}AS\n${d === 'oracle' ? v.sql.replace(/\r\n?/g, '\n').replace(/\n(?:[ \t]*\n)+/g, '\n') : v.sql}`;
// SQL Server: CREATE VIEW must be the first statement of its batch, so a GO line (understood by SSMS, sqlcmd and Azure Data Studio) precedes it. (Compare scripts use this; the generator ends every statement with its delimiter.)
// Oracle's SQL*Plus ends a statement at a blank line, so an Oracle view body is written without blank lines. A body that ends in a -- comment gets its ';' on the next line, or the comment would swallow it.
const emitView = (v, d) => `${d === 'sqlserver' ? 'GO\n' : ''}${viewStmt(v, d)}${/--[^\n\r]*$/.test(viewStmt(v, d)) ? '\n' : ''};`;
// Comments: PostgreSQL, Oracle, Db2, Snowflake and Databricks (table) use COMMENT ON; SQL Server extended properties; MySQL and Databricks columns are inline (colParts/tableStmt); SQLite has none. Column comments first, then the table's.
function commentStmts(t, d, g, qt) {
  const L = [], T = [], on = g.comments, cc = g.colComments, tq = qt(t.name);
  if (fl(g).noComments) return { col: L, tbl: T }; // the platform has no statement for them (Sybase ASE)
  if (d === 'sqlserver') {
    // plain 'text' literals, except the schema: a real server refuses '' (Msg 15600), so it is the schema the script qualifies the table with (Generate Owner: the part before the table's name),
    // else the one an unqualified CREATE TABLE lands in, the login's default schema: exec takes no function call, so `declare @schema... sysname = schema_name()` (named after the target: a Compare script holds several statements in one batch).
    const sq = x => strLit('postgres', x), p = t.name.split('.'), tl = sq(p.pop()), own = g.owner && p.length > 0, os = own ? sq(p.pop()) : '', ep = (val, col) => {
      const lv = col ? `'table', ${tl}, 'column', ${sq(col)}` : `'table', ${tl}, default, default`, v = '@schema' + [...t.name + '\0' + (col || '')].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0, 7).toString(36), sc = own ? os : v;
      return `${own ? '' : `declare ${v} sysname = schema_name()\n`}if exists (select * from ::fn_listextendedproperty('MS_Description', 'schema', ${sc}, ${lv})) BEGIN exec sys.sp_dropextendedproperty 'MS_Description', 'schema', ${sc}, ${col ? lv : `'table', ${tl}`} END\nexec sys.sp_addextendedproperty 'MS_Description', ${sq(val)}, 'schema', ${sc}, 'table', ${tl}${col ? `, 'column', ${sq(col)}` : ''}`;
    };
    if (cc) for (const c of t.columns) if (c.comment) L.push(ep(c.comment, c.name));
    if (on && t.comment) T.push(ep(t.comment));
  } else if (d === 'postgres' || d === 'oracle' || d === 'db2' || d === 'snowflake' || d === 'databricks') {
    if (cc && d !== 'databricks') for (const c of t.columns) if (c.comment) L.push(`COMMENT ON COLUMN ${tq}.${quoteName(d, c.name, g)} IS ${strLit(d, c.comment, g)}`);
    if (on && t.comment) T.push(`COMMENT ON TABLE ${tq} IS ${strLit(d, t.comment, g)}`);
  }
  return { col: L, tbl: T };
}
// Grants. One statement per privilege, the privileges of one grantee in alphabetical order whether granted or revoked, the users before the roles.
// Databricks has SELECT and MODIFY (INSERT, UPDATE and DELETE are all MODIFY) and no REFERENCES; ALTER and INDEX are Oracle's; Snowflake grants to roles; SQLite has no grants.
// The grantee is the name the user or role is created under, quoted when it needs it (not as typed: no database reads `TO Report User`).
const grantee = (d, g) => (/^public$/i.test(g.to) && !LAKE[d] && d !== 'mysql' ? 'PUBLIC' : d === 'databricks' ? bt(g.to) : d === 'snowflake' ? 'ROLE ' + dq(fold(d, g.to)) : d === 'mysql' ? strLit(d, g.to) : d === 'db2' ? (g.k === 'user' ? 'USER ' : g.k === 'group' ? 'GROUP ' : 'ROLE ') + dq(fold(d, g.to)) : quoteName(d, fold(d, g.to)));
function emitGrants(t, d, name, g, kind = 'TABLE') { // kind: the object word Snowflake and Databricks write (TABLE, or VIEW for a view's permissions)
  if (d === 'sqlite') return [];
  const isUser = x => (x.u || x.k === 'user' ? 0 : 1), tab = name || quoteId(d, t.name, g);
  return (t.grants || []).map((x, i) => [x, i]).sort((a, b) => isUser(a[0]) - isUser(b[0]) || a[1] - b[1]).flatMap(([x]) => {
    const ok = p => d === 'oracle' || (p !== 'ALTER' && p !== 'INDEX') && !(d === 'databricks' && p === 'REFERENCES'), word = p => (d === 'databricks' && p !== 'SELECT' ? 'MODIFY' : p);
    const items = [...new Set([...x.priv.filter(ok).map(p => 'GRANT ' + word(p)), ...(x.rv || []).filter(ok).map(p => 'REVOKE ' + word(p))])].sort((a, b) => (a.split(' ')[1] < b.split(' ')[1] ? -1 : a.split(' ')[1] > b.split(' ')[1] ? 1 : a < b ? -1 : 1));
    return items.map(it => { const [v, p] = it.split(' '); return `${v} ${p} ON ${LAKE[d] ? kind + ' ' : ''}${tab} ${v === 'GRANT' ? 'TO' : 'FROM'} ${grantee(d, x)}`; });
  });
}
// Procedures, functions and triggers are hand-written: the text is exported as typed. SQL Server needs its own batch (GO before), Oracle PL/SQL ends with a / line,
// the mysql client needs DELIMITER around a body that holds ;
function emitProc(p, d) {
  const b = p.sql.trimEnd(), head = `-- ${p.kind[0].toUpperCase() + p.kind.slice(1)} ${String(p.name).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')} (hand-written)\n`;
  const end = /;\s*$/.test(b) ? b : /--[^\n\r]*$/.test(b) ? b + '\n;' : b + ';';
  return head + (d === 'sqlserver' ? 'GO\n' + b : d === 'oracle' ? end + '\n/' : d === 'mysql' ? 'DELIMITER //\n' + b + '\n//\nDELIMITER ;' : end);
}
// Hand-written PreSQL / PostSQL: written as typed, with a terminator.
const userSql = (s, t, what) => `-- ${what} for ${String(t.name).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ')} (hand-written)\n` + (b => b + (/;\s*$/.test(b) ? '' : /--[^\n\r]*$/.test(b) ? '\n;' : ';'))(s.trimEnd());

// Text that goes into a comment or a string literal of the script: no line break, and nothing that could end a block comment or a literal.
const cmt = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\*\//g, '* /').replace(/\/\*/g, '/ *');
const lit = s => "'" + cmt(s).replace(/'/g, "''") + "'";
// The name OBJECT_ID reads: it parses its text as a quoted name, so a part holding [ ] or " must be bracket-quoted with ] doubled (an `'` is the literal's business: lit). A plain part stays as written.
const objectIdName = n => String(n).split('.').map(p => (/[[\]"]/.test(p) ? '[' + p.replace(/]/g, ']]') + ']' : p)).join('.');
const endStmt = (s, d, g) => (d === 'sqlserver' && !fl(g).goTight ? `${s}\n\n${g.delim}` : `${s}\n${g.delim}`); // goTight: no blank line before go (Sybase ASE)
// The whole script as pieces [{t: text, cls: kind of object, name}] (the multiple-files output writes one file per piece). Every statement ends with the delimiter on its own line
// (`go` after a blank line on SQL Server), each object has a header comment.
const dqIf = n => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : dq(n)); // SQL Server's dictionary objects: a plain name as it is, any other double-quoted
// An Oracle user as the User Wizard's DDL page writes it: the password clause, then one indented line per clause, PASSWORD EXPIRE before ACCOUNT LOCK; Password Encrypted writes the password as a double-quoted literal.
// (The tablespace and profile lines come before them.)
const oracleUser = (u, qn1 = n => quoteName('oracle', n, genOf({}, 'oracle'))) => `CREATE USER ${qn1(u.name === undefined ? u.n : u.name)}${u.pwk === 'external' ? ' IDENTIFIED EXTERNALLY' : u.pwk === 'global' ? " IDENTIFIED GLOBALLY AS ''" : u.pw ? ` IDENTIFIED BY ${u.penc ? dq(u.pw) : strLit('oracle', u.pw)}` : ''}${[u.dts && `DEFAULT TABLESPACE ${qn1(u.dts)}`, u.tts && `TEMPORARY TABLESPACE ${qn1(u.tts)}`, u.prof && `PROFILE ${qn1(u.prof)}`, u.expire && 'PASSWORD EXPIRE', u.lock && 'ACCOUNT LOCK'].filter(Boolean).map(c => `\n    ${c}`).join('')}`;
function emitParts(schema, d, g0) {
  if (schema.lakeDeclared && !(g0 && g0.owner !== undefined)) g0 = { ...(g0 || {}), owner: true }; // (a model that declares schemas qualifies its tables)
  const g = genOf(schema.pf ? { ...g0, pf: schema.pf } : g0, d), cat = LAKE[d] ? schema.catalog : undefined, qt = n => (cat ? quoteName(d, cat, g) + '.' : '') + ownerName(d, n, g), qn1 = n => quoteName(d, n, g), sqs = d === 'sqlserver';
  const done = s => ({ done: s }), term = s => (s.done !== undefined ? s.done : endStmt(s, d, g));
  const blk = d === 'sqlserver' || d === 'databricks' || !!fl(g).blk, head = (kind, name) => { if (!g.header) return ''; const k = kind.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()); return (blk ? `/* ${k}: ${cmt(name)} */` : `-- ${k}: ${cmt(name)}`) + '\n'; }; // blk: block comments (SQL Server, Databricks, Firebird, BigQuery)
  const out = [], put = (t, cls, name, file) => out.push({ t, cls, name, file }), block = (kind, name, stmts, cls = kind.toLowerCase(), file) => { const s = stmts.filter(Boolean); if (s.length) put(head(kind, name) + s.map(term).join('\n\n'), cls, name, file); }; // file: the name a multiple-files script names the file by (the table's owner-qualified name)
  const verify = (what, name, test) => done(`${test}\n    PRINT ${lit(`Created ${what.toLowerCase()} ${name}`)}\nELSE\n    PRINT ${lit(`Could not create ${what.toLowerCase()} ${name}`)}\n${g.delim}`);
  const shown = t => (g.owner ? t.name : lastPart(t.name)), byShown = (a, b) => byName({ name: shown(a) }, { name: shown(b) }) || byName(a, b); // tables are ordered by the name the script writes: the owner (schema) is no part of it unless Generate Owner is on
  const sel = schema.tables.filter(t => !(g.skip || []).includes(t.key) && !t.dng), alpha = [...sel].sort(byShown); // Do Not Generate: no CREATE TABLE, and (unless Generate FKs for 'Do Not Generate' Tables) no FK that points at it
  const inSel = new Set(schema.tables.filter(t => !(g.skip || []).includes(t.key) && (g.fkDng || !t.dng)).map(t => t.name)), fksOf = t => (g.ri === 'none' ? [] : t.fks.filter(f => inSel.has(f.refTable)));
  if (g.banner) { const b = g.banner, ln = ['Archos DataLabs' + (b.version ? ' ' + cmt(b.version) : ''), `Model:    ${cmt(b.project || 'Untitled')}`, `Platform: ${(schema.pf ? PL.profileById(schema.pf) : PL.defaultProfile(d)).version.name}`, ...(b.when ? [`Created:  ${cmt(b.when)}`] : []), ...(b.company ? [`Company:  ${cmt(b.company)}`] : []), ...(b.author ? [`Author:   ${cmt(b.author)}`] : [])];
    put(blk ? `/*\n${ln.map(x => ' * ' + x).join('\n')}\n */` : ln.map(x => '-- ' + x).join('\n'), 'header', ''); }
  if (schema.script && schema.script.pre) put(schema.script.pre.trimEnd(), 'header', ''); // the model's PreSQL: right after the header, before the first table (as typed)
  if (LAKE[d]) { // a catalog, schemas and (Snowflake) tag objects must exist before they are used
    const sf = d === 'snowflake', tagSchema = '_TAGS', tagKey = k => (sf ? (cat ? quoteName(d, cat, g) + '.' : '') + quoteName(d, tagSchema, g) + '.' + quoteName(d, k, g) : strLit(d, k)), sorted = o => Object.entries(o || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const setTags = (what, tags) => { const e = sorted(tags); return e.length ? (sf ? `${what} SET TAG ${e.map(([k, v]) => `${tagKey(k)} = ${strLit(d, v)}`).join(', ')}` : `${what} SET TAGS (${e.map(([k, v]) => `${strLit(d, k)} = ${strLit(d, v)}`).join(', ')})`) : null; };
    schema.setTags = setTags; schema.tagKey = tagKey;
    if (cat) block('CATALOG', qn1(cat), [sf ? `CREATE DATABASE IF NOT EXISTS ${qn1(cat)}` : `CREATE CATALOG IF NOT EXISTS ${qn1(cat)}`]);
    for (const sc of schema.schemas) block('SCHEMA', qt(sc.name), [`CREATE SCHEMA IF NOT EXISTS ${qt(sc.name)}${sc.comment ? (sf ? ' COMMENT = ' : ' COMMENT ') + strLit(d, sc.comment) : ''}`]);
    if (sf) { const keys = new Set(); for (const o of [...schema.schemas, ...schema.tables, ...schema.tables.flatMap(t => t.columns)]) sorted(o.tags).forEach(([k]) => keys.add(k));
      if (keys.size) { block('SCHEMA', qn1(tagSchema), [`CREATE SCHEMA IF NOT EXISTS ${(cat ? qn1(cat) + '.' : '') + qn1(tagSchema)}`]); for (const k of [...keys].sort()) block('TAG', k, [`CREATE TAG IF NOT EXISTS ${tagKey(k)}`]); } }
    for (const sc of schema.schemas) block('SCHEMA', qt(sc.name), [setTags(`ALTER SCHEMA ${qt(sc.name)}`, sc.tags)]);
  }
  // SQL Server: dropped types first, then the defaults and rules that columns are bound to (CREATE DEFAULT / CREATE RULE, each after its optional DROP), then the user datatypes.
  const arg = n => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(n) ? n : lit(n)), udts = sqs && g.udts ? schema.udts || [] : [];
  if (g.udtDrop) for (const u of udts) put(`EXEC sp_droptype  ${arg(u.name)}\n${g.delim}`, 'typedrop', u.name);
  for (const [kind, KW, list, drop] of [['default', 'DEFAULT', (schema.dict || {}).defaults, g.defDrop], ['rule', 'RULE', (schema.dict || {}).rules, g.ruleDrop]]) for (const o of sqs ? list || [] : []) {
    const n = dqIf(o.name), dropS = drop ? `IF OBJECT_ID(${lit(n)}) IS NOT NULL\nBEGIN\n    DROP ${KW} ${n}\n    PRINT ${lit(`Dropped ${kind} ${n}`)}\nEND\n${g.delim}\n` : '';
    put(`${dropS}CREATE ${KW} ${n} AS ${o.x}\n${g.delim}`, kind, o.name);
  }
  for (const u of udts) put(`CREATE TYPE ${quoteName(d, u.name, g)} FROM ${u.base.replace(/,\s+/g, ',')}${u.nn ? ' NOT NULL' : ''}\n${g.delim}`, 'type', u.name); // before the tables
  // database roles, then users (SQL Server, Oracle): the names in the header comments and in CREATE USER have their spaces replaced by underscores, a role's name is quoted when it needs it
  if (sqs || d === 'oracle') {
    const nmRole = n => (needsQuote(d, n, g) ? dq(n) : n), nl = s => done(`${s}\n${g.delim}`);
    for (const r of schema.dbroles || []) block('ROLE', r.name.replace(/\s+/g, '_'), [nl(`CREATE ROLE ${nmRole(r.name)}${d === 'oracle' ? (r.pw ? ` IDENTIFIED BY ${strLit(d, r.pw)}` : ' NOT IDENTIFIED') : ''}`)], 'role');
    for (const u of schema.dbusers || []) block('USER', u.name, [nl(sqs ? `CREATE USER ${qn1(u.name)}${u.login ? ` FOR LOGIN ${qn1(u.login)}` : ''}` : oracleUser(u, qn1))], 'user');
  }
  if (g.fkDrop) for (const t of alpha) for (const f of fksOf(t)) block('TABLE', qt(t.name), [`ALTER TABLE ${qt(t.name)}\nDROP ${d === 'mysql' ? 'FOREIGN KEY' : 'CONSTRAINT'} ${conName(d, f.name, g)}`], 'fk');
  if (g.drop) for (const t of alpha) block('TABLE', qt(t.name), [`DROP TABLE ${qt(t.name)}${d === 'oracle' ? ' CASCADE CONSTRAINTS' : ''}`], 'tabledrop', t.name);
  const inside = g.ri === 'create' || sel.some(t => t.inherits) ? (g.riOrder === 'alphabetical' && g.ri === 'create' ? alpha : dependencyOrder(sel, byShown)) : alpha;
  const atEnd = []; // SQL Server writes every table's permissions at the very end of the script
  for (const t of inside) {
    const tq = qt(t.name), cm = commentStmts(t, d, g, qt), stmts = [], gr = g.perms ? emitGrants(t, d, tq, g).map(x => `${x}\n${g.delim}`) : [], later = [];
    if (g.pre && t.pre) stmts.push(done(userSql(t.pre, t, 'PreSQL')));
    if (g.create) {
      stmts.push(tableStmt({ ...t, fks: fksOf(t) }, d, g, { qt, fks: g.ri === 'create', script: true }));
      if (sqs) { // the defaults, then the rules, this table's columns are bound to (sp_bindefault / sp_bindrule: the object, then "table.column")
        const tn = ownerName(d, t.name, g), binds = k => t.columns.flatMap(c => (c.bind || []).filter(b => b.kind === k).map(b => `EXEC ${k === 'default' ? 'sp_bindefault' : 'sp_bindrule'} ${dqIf(b.name)}, ${dq(tn + '.' + quoteName(d, c.name, g))}\n${g.delim}`));
        const all = [...binds('default'), ...binds('rule')]; if (all.length) stmts.push(done(all.join('\n')));
      }
      if (sqs && g.verify) { const wn = g.owner ? t.name : lastPart(t.name), v = verify('TABLE', wn, `IF OBJECT_ID(${lit(objectIdName(wn))}) IS NOT NULL`); stmts.push(done('\n'.repeat(fl(g).sysindexes ? 2 : 1) + v.done)); } // the name as CREATE TABLE writes it: the owner only with Generate Owner (es05); two blank lines after the CREATE batch (Sybase ASE three)
    }
    const split = gr.length && !sqs; // elsewhere the permissions follow the table and its column comments, the table comment comes after them
    stmts.push(...cm.col); (split ? later : stmts).push(...cm.tbl);
    if (sqs && gr.length) atEnd.push([t.name, gr]);
    if (d === 'databricks') for (const c of tableChecks(t, d, g)) (split ? later : stmts).push(`ALTER TABLE ${tq} ADD \n    ${c}`);
    if (g.post && t.post) (split ? later : stmts).push(done(userSql(t.post, t, 'PostSQL')));
    block('TABLE', tq, stmts, 'table', t.name);
    if (split) { put(gr.join('\n'), 'grant', t.name, t.name); if (later.length) put(later.map(term).join('\n\n'), 'table', t.name, t.name); }
  }
  const alters = [];
  for (const t of alpha) {
    if (g.pk === 'constraint' && g.pkAlter && t.pk.length) alters.push([t, `ALTER TABLE ${qt(t.name)} ADD ${pkClause(t, d, g)}`]);
    if (g.uk !== 'none' && g.ukAlter) for (const u of t.uniques) alters.push([t, `ALTER TABLE ${qt(t.name)} ADD ${named(g, g.ukName && u.name ? conName(d, u.name, g) : '', `UNIQUE (${cols(d, u.cols, g)})`)}`]);
  }
  for (const [t, s] of alters) block('TABLE', qt(t.name), [s], 'fk');
  const idxOf = t => [...t.indexes, ...(t.lakeIndexes || [])], pkIx = t => (fl(g).pkIndex && (g.pk === 'constraint' || fl(g).pkIndex === 'always') && t.pk.length ? [[t, { name: t.pkName, cols: t.pk, unique: true, kind: 'pk' }]] : []); // pkIndex (Db2 z/OS): the unique index behind each primary key, written before the table's other indexes
  const ixList = [...alpha.flatMap(t => [...pkIx(t), ...idxOf(t).filter(i => i.kind !== 'fk').map(i => [t, i])]), ...alpha.flatMap(t => idxOf(t).filter(i => i.kind === 'fk').map(i => [t, i]))];
  if (g.pk === 'index') for (const t of alpha) if (t.pk.length) ixList.unshift([t, { name: t.pkName, cols: t.pk, unique: true, kind: 'pk' }]);
  for (const [t, i] of ixList) {
    const create = g.idxCreate ? indexStmt(t, i, d, g, qt) : null, drop = g.idxDrop ? (fl(g).dropIdx === 'dotted' ? `DROP INDEX ${qt(t.name)}.${quoteName(d, i.name, g)}` : `DROP INDEX ${quoteName(d, i.name, g)}${fl(g).dropIdx === 'on' || (!fl(g).dropIdx && (d === 'mysql' || d === 'sqlserver')) ? ' ON ' + qt(t.name) : ''}`) : null; // dropIdx: Sybase writes table.index, Teradata index ON table
    const ver = create && d === 'sqlserver' && g.verify && done(`IF EXISTS (SELECT * FROM ${fl(g).sysindexes ? 'sysindexes WHERE id' : 'sys.indexes WHERE object_id'}=OBJECT_ID(${lit(objectIdName(t.name))}) AND name=${lit(i.name)})\n    PRINT ${lit(`Created index ${t.name}.${i.name}`)}\nELSE\n    PRINT ${lit(`Could not create index ${t.name}.${i.name}`)}\n${g.delim}`);
    block(fl(g).idxFmt === 'bigquery' ? 'SEARCH INDEX' : 'INDEX', idxName(d, t, i, g), [drop && fl(g).idxFmt === 'bigquery' ? drop.replace('DROP INDEX', 'DROP SEARCH INDEX') : drop, ver ? done(`${create}\n${g.delim}\n${ver.done}`) : create]); // SQL Server: the CREATE INDEX batch, then its verify block on the next line (goldens) // (BigQuery: the object is a search index)
  }
  // The script writes a foreign key on three lines, `ADD [CONSTRAINT name] ` (trailing space), FOREIGN KEY and REFERENCES indented four spaces, on every platform.
  // Databricks keeps the one-line form.
  const fkAlter = (t, f) => { const [c, k, r] = fkParts(d, f, g, qt); return done(wrapLines(`ALTER TABLE ${qt(t.name)} ${sqs && f.nck ? 'WITH NOCHECK ' : ''}ADD ${c ? c + ' ' : ''}\n    ${k}\n    ${r}`, g) + `\n${g.delim}`); };
  // NOCHECK also writes a second batch that switches the constraint off; with no constraint name written there is nothing to name, and several foreign keys of one table each get their batch right after their own
  const fkOff = (t, f) => (sqs && f.nck && f.name && g.fkName !== false ? [done(`ALTER TABLE ${qt(t.name)} NOCHECK CONSTRAINT ${quoteName(d, f.name, g)}\n${g.delim}`)] : []);
  if (g.ri === 'alter' && d !== 'sqlite') for (const t of alpha) block('TABLE', qt(t.name), fksOf(t).flatMap(f => [fkAlter(t, f), ...fkOff(t, f)]), 'fk');
  if (LAKE[d]) { // our additions: tags after the tables exist
    for (const t of alpha) { block('TABLE', qt(t.name), [schema.setTags(`ALTER TABLE ${qt(t.name)}`, t.tags), ...t.columns.map(c => schema.setTags(`ALTER TABLE ${qt(t.name)} ${d === 'snowflake' ? 'MODIFY COLUMN' : 'ALTER COLUMN'} ${qn1(c.name)}`, c.tags))], 'tag'); }
    delete schema.setTags; delete schema.tagKey;
  }
  for (const v of schema.views) block('VIEW', qt(v.name), [LAKE[d] ? `CREATE OR REPLACE VIEW ${qt(v.name)} AS\n${v.sql}` : viewStmt(v, d, g, true), ...(g.perms ? emitGrants(v, d, qt(v.name), g, 'VIEW').map(x => done(`${x}\n${g.delim}`)) : [])]); // a view's Permissions, written right after it
  for (const v of schema.metrics || []) block('VIEW', qt(v.name), [`CREATE OR REPLACE VIEW ${qt(v.name)}\nWITH METRICS\nLANGUAGE YAML\nAS $$\n${v.yaml}\n$$`]);
  for (const p of schema.procs || []) put(emitProc(p, d), 'proc', p.name);
  for (const [n, gr] of atEnd) put(gr.join('\n'), 'grant', n);
  if (schema.script && schema.script.post) put(schema.script.post.trimEnd(), 'postsql', ''); // the model's PostSQL: the last thing in the script
  return out;
}
// The header block's facts from the Diagram Properties: Model = the diagram Name (else the file name, else Untitled), Company and Author only when typed. when: the date text the caller writes; version: the app version.
const bannerOf = (M, when, file, version) => ({ project: M.name || file || 'Untitled', ...(version ? { version } : {}), ...(M.co ? { company: M.co } : {}), ...(M.au ? { author: M.au } : {}), ...(when ? { when } : {}) });
// Blank lines after a block, by what it holds (480 blocks in test/golden): the header one, a foreign key block two (also at the end of the script), a CREATE TABLE block three and an index block none.
// Hive and BigQuery write the table and index gaps differently (one, none): left at the three of before until their layout is modelled. SQL Server: GAP_SQLSERVER. Any other block: three.
const GAP = { header: 1, fk: 2 }, GAP_SEMI = { ...GAP, table: 3, index: 0 }, GAP_SQLSERVER = { ...GAP, table: 1, index: 1 }; const GAP_ONE = { ...GAP, table: 1, index: 0, 'search index': 0 }; // Databricks, Hive, BigQuery // SQL Server: es02 to es05 and the goldens (every `go` script): a table block 1, an index block 1, a foreign key block 2, also the last block of the file
function gapOf(schema, d, g0) { const g = genOf(schema.pf ? { ...g0, pf: schema.pf } : g0, d), gap = d === 'sqlserver' ? GAP_SQLSERVER : d === 'databricks' || /^(hive|bigquery)$/.test(fl(g).idxFmt) ? GAP_ONE : GAP_SEMI; return { gap, brk: p => '\n'.repeat((gap[p.cls] ?? 3) + 1) }; } // brk: the end of the block's last line, then its blank lines
/** @param {string} d dialect @returns {string} the whole script */
function emit(schema, d, g0) {
  const parts = emitParts(schema, d, g0), { gap, brk } = gapOf(schema, d, g0);
  return parts.map((p, i) => p.t + (i < parts.length - 1 || p.cls === 'fk' || (d === 'sqlserver' && gap[p.cls] !== undefined) ? brk(p) : '\n')).join('');
}
// Generate Objects To Multiple Files: a file ends with the blank lines the same block has in the single script (a table file of PostgreSQL: three, SQL Server: one; Header.sql: one); a table's file is named by its owner-qualified name whatever Generate Owner says (`loyalty.offer.sql`).
// Header.sql (the banner and the dropped types), then one file per object, in a folder per kind of object: Datatypes, Defaults, Rules,
// Tables (the table, its binds, comments and permissions), Roles, Users, Indexes, Foreign Keys, Views, Procedures, Other. A file name is the object's name with
// anything a path or a file system reads as more than a name replaced by _; a repeated name gets a number. Returns [{name: 'Tables/Customer.sql', text}].
const FILE_DIR = { type: 'Datatypes', default: 'Defaults', rule: 'Rules', table: 'Tables', grant: 'Tables', role: 'Roles', user: 'Users', index: 'Indexes', fk: 'Foreign Keys', view: 'Views', proc: 'Procedures' };
const safeFile = n => String(n).replace(/[/\\:*?"<>|\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '_').slice(0, 100) || '_';
function filesOf(schema, d, g0) {
  const parts = emitParts(schema, d, g0), { gap, brk } = gapOf(schema, d, g0), end = p => { const c = p.cls === 'grant' ? 'table' : p.cls; return gap[c] !== undefined ? brk({ cls: c }) : d === 'sqlserver' ? '\n\n' : '\n\n\n\n'; }, files = new Map(), taken = new Set(), name = (dir, n) => { let k = safeFile(n), i = 1; while (taken.has((dir + '/' + k).toLowerCase())) k = safeFile(n).slice(0, 96) + '_' + ++i; taken.add((dir + '/' + k).toLowerCase()); return `${dir}/${k}.sql`; };
  const header = parts.filter(p => p.cls === 'header' || p.cls === 'typedrop').map(p => p.t + end(p)), groups = new Map(); // (kind, name) -> file
  for (const p of parts) {
    if (p.cls === 'header' || p.cls === 'typedrop') continue;
    const dir = FILE_DIR[p.cls] || 'Other', key = (p.cls === 'grant' ? 'table' : p.cls === 'tabledrop' ? 'table' : p.cls) + '\u0000' + (p.file ?? p.name);
    let f = groups.get(key); if (!f) { f = { name: name(dir, p.file ?? (p.name || p.cls)), parts: [] }; groups.set(key, f); files.set(f.name, f); }
    if (p.cls === 'type') { const dr = parts.find(x => x.cls === 'typedrop' && x.name === p.name); if (dr) f.parts.push(dr.t + end(dr)); }
    f.parts.push(p.t + end(p));
  }
  return [{ name: 'Header.sql', text: header.join('') }, ...[...files.values()].map(f => ({ name: f.name, text: f.parts.join('') }))];
}
// The Entity Editor's DDL tab: ONE table with its foreign keys inside the CREATE TABLE, then its comments and permissions.
// It shows everything the table holds, so checks, comments and permissions are in it whatever the script options say.
function tableDdl(M, entityId, d = M.target || 'postgres', gen0) {
  const g0 = genOf({ ...gen0, ri: 'create', header: false, banner: null, tableCheck: true, comments: true, colComments: true, perms: true }, d), S = physicalSchema(M, null, d, g0), g = S.pf ? genOf({ ...g0, pf: S.pf }, d) : g0, t = S.tables.find(x => x.key === entityId); // (g: the options of the model's platform version)
  if (!t) return '';
  const fks = t.fks.filter(f => S.tables.some(x => x.name === f.refTable)), qt = n => ownerName(d, n, g), cm = commentStmts(t, d, g, qt);
  return [tableStmt({ ...t, fks }, d, g, { fks: true, tab: true }), ...cm.col, ...emitGrants(t, d, qt(t.name), g), ...cm.tbl].map(s => endStmt(s, d, g)).join('\n\n') + '\n';
}
// The View Editor's DDL tab: the CREATE VIEW of one view ('' while it has no columns or is Logical Only).
function viewDdl(M, viewId, d = M.target || 'postgres', gen0) {
  const g0 = genOf(gen0, d), S = physicalSchema(M, null, d, g0), g = S.pf ? genOf({ ...g0, pf: S.pf }, d) : g0, v = S.views.find(x => x.key === viewId);
  return v ? viewStmt(v, d, g) : '';
}
const sql = (M0, d = M0.target || 'postgres', g) => emit(physicalSchema(M0, null, d, g), d, g);
const sqlFiles = (M0, d = M0.target || 'postgres', g) => filesOf(physicalSchema(M0, null, d, g), d, g);
// The bytes of a saved Generate Database script: every line ends CRLF (the last one too), also the break after `START ` of a Db2 z/OS identity; the one exception is BigQuery, whose `)` before
// `OPTIONS( `, `OPTIONS( ` and `friendly_name` lines end LF only. Only the file gets these: the text above (preview, tests, the Table Editor's DDL tab) is LF. M: the model the script was written for (it names the platform).
const scriptFile = (text, M) => {
  const bq = !!(M && PL.resolve(M.target || 'postgres', M.platform, M.version, M.mapping).flags.friendlyName), L = String(text).split('\n');
  const lf = (l, i) => bq && (l === 'OPTIONS( ' || /^ {4}friendly_name = /.test(l) || (l === ')' && L[i + 1] === 'OPTIONS( '));
  return L.map((l, i) => (i === L.length - 1 ? l : l.replace(/\r$/, '') + (lf(l, i) ? '\n' : '\r\n'))).join('');
};
// The bytes of a saved Compare/Merge modify script: comment lines, blank lines and `;` lines end CRLF, the lines of a statement end LF; a blank line right after a blank line is the first
// line of a statement (the text of an ALTER or CREATE INDEX begins with an empty line) and ends LF. (A blank line inside a statement body ends CRLF here.)
const modifyFile = text => { const L = String(text).split('\n'); return L.map((l, i) => (i === L.length - 1 ? l : l + (/^(--.*|;|)$/.test(l) && !(l === '' && L[i - 1] === '') ? '\r\n' : '\n'))).join(''); };

// ---- THE accessor to a physical model's tables. Every reader (DDL, Generate Database, comparison, reports, capacity, the diagram, the mapping dialogs) gets a physical model's
// schema (physicalSchema) or its tables as a model (physicalModel) here and nowhere else; toSchema and DN.apply are the derivation behind it, and test/physical-accessor.test.js
// fails if another file names them. p: the id of a physical model of M, or null / undefined for the active one (the one M.target, M.catalog ... hold).
// TODAY a physical model is DERIVED live: its settings (physicalView, model.js) applied to the logical model, then its Denormalization Mappings (denormalize.js).
// An INDEPENDENT physical model carries p.owned (its own frozen tables with their own ids, model.js withOwned): the accessor hands readers those instead of deriving, and ONLY here
// (physicalView0, model.js physicalView and activeView are the one branch; no reader tests for owned itself). materialize is its only writer.
function physicalView0(M, p) { // the model whose active physical model is p (M itself when p is the active one and derives its tables)
  if (p == null || p === M.pm) return MD.activeView(M);
  if (!(M.physical || []).some(x => x.id === p)) throw new Error('There is no physical model ' + JSON.stringify(String(p)));
  return MD.physicalView(M, p);
}
const physicalSchema = (M, p, d, gen, forCompare = false) => {
  const X = physicalView0(M, p);
  const holdback = forCompare ? MD.aiCopyHoldback(MD.mountOwned({ ...MD.rootOf(M), pm: p ?? M.pm }) || X) : undefined;
  return toSchema(X, d === undefined ? X.target || 'postgres' : d, gen, holdback);
};
const physicalModel = (M, p) => DNZ.apply(physicalView0(M, p)); // {M, skipped, refused}: the physical model as its Denormalization Mappings leave it (M itself when it has none)

// ---- Make Independent: freeze what physicalModel derives into the entry's own lists (model.js: the data shape). ONE-WAY except by undo; the logical model's later edits do not reach it.
// p: the id of a physical model of M, or null for the active one (a model that lists none gets its first entry). Throws, changing nothing, when the model cannot be derived or is already independent.
function materialize(M, p) {
  M = MD.rootOf(M); // (another physical model of a file whose independent one is being edited: the file's own lists are the logical ones)
  const entry = p == null ? MD.ensurePhysical(M) : (M.physical || []).find(x => x.id === p);
  if (!entry) throw new Error('There is no physical model ' + JSON.stringify(String(p)));
  if (entry.owned) throw new Error(`${entry.n} is already independent.`);
  const D = derive(physicalView0(M, entry.id)), ids = new Map(), uid = MD.uid;
  // constraint names and numbers become literals: a later rename or renumbering of the logical model must not rename a constraint of this model
  for (const e of D.e) if (!e.pkn) e.pkn = pkNameOf(e);
  for (const r of D.r) { const pe = MD.ent(D, r.p); if (pe && !relDdl(r).name) { r.cname = fkNameIn(D, r, tname(pe)); r.cfz = true; } }
  // every object gets its own id; sourceId says which logical object it was made from (null: it exists only here: a junction table, a table a mapping made)
  const lg = new Set([...M.e.flatMap(e => [e.id, ...e.a.map(a => a.id), ...(e.idx || []).map(i => i.id), ...(e.ak || []).map(k => k.id)]), ...M.r.map(r => r.id), ...(M.views || []).map(v => v.id), ...(M.sc || []).map(c => c.id), ...(M.vr || []).map(v => v.id)]);
  const own = o => { const old = o.id; o.id = uid(); ids.set(old, o.id); o.sourceId = lg.has(old) ? old : lg.has(DNZ.sourceOf(o)) ? DNZ.sourceOf(o) : null; return o; } /* (a table a mapping split off names the table it came from) */, m = x => ids.get(x) || x, ms = l => l && l.map(m);
  DNZ.noteKeys(D); // before own() changes the ids
  for (const e of D.e) for (const a of e.a) { const k = DNZ.keysOf(a).filter(x => lg.has(x)); if (k.length) a.aiKey = k; }
  for (const e of D.e) { own(e); for (const a of e.a) { const f = DNZ.originOf(a); if (f !== a.id && lg.has(f)) a.aiFrom = f; own(a); } [...(e.idx || []), ...(e.ak || [])].forEach(own); }
  for (const x of [...D.r, ...(D.sc || []), ...(D.views || []), ...(D.vr || [])]) own(x);
  for (const e of D.e) {
    for (const a of e.a) if (a.fk) { a.fk.ref = m(a.fk.ref); a.fk.rel = m(a.fk.rel); if (a.fk.also) a.fk.also = a.fk.also.map(l => ({ ...l, ref: m(l.ref), rel: m(l.rel) })); }
    for (const i of [...(e.idx || []), ...(e.ak || [])]) i.cols = ms(i.cols);
    if (e.st) { if (e.st.part) e.st.part = ms(e.st.part); if (e.st.clu) e.st.clu = ms(e.st.clu); if (e.st.pt && e.st.pt.cols) e.st.pt = { ...e.st.pt, cols: ms(e.st.pt.cols) }; }
  }
  for (const r of D.r) { r.p = m(r.p); r.c = m(r.c); if (r.pkey) r.pkey = m(r.pkey); if (r.sk) r.sk = ms(r.sk); if (r.sc) r.sc = m(r.sc); }
  for (const c of D.sc || []) { c.p = m(c.p); if (c.disc) c.disc = m(c.disc); }
  for (const v of D.views || []) for (const t of v.tb || []) t.e = m(t.e);
  for (const v of D.views || []) for (const c of v.vc || []) if (c.a) c.a = m(c.a);
  for (const v of D.vr || []) { v.p = m(v.p); v.c = m(v.c); }
  const diagrams = (D.diagrams || []).map(g => ({ ...g, objs: g.objs.filter(o => ids.has(o.id)).map(o => ({ ...o, id: m(o.id) })), ...(g.ha ? { ha: Object.fromEntries(Object.entries(g.ha).filter(([k]) => ids.has(k)).map(([k, v]) => [m(k), ms(v)])) } : {}) }));
  const draw = (D.draw || []).map(o => ({ ...o, ...(o.a ? { a: m(o.a) } : {}), ...(o.b ? { b: m(o.b) } : {}) })), bdo = (D.bdo || []).map(b => ({ ...b, ents: ms(b.ents), ...(b.root ? { root: m(b.root) } : {}) }));
  const owned = { v: 1, entities: D.e, rels: D.r, counters: { e: D.seq.e || 0, r: D.seq.r || 0 }, ...Object.fromEntries([['sc', D.sc], ['views', D.views], ['vr', D.vr], ['diagrams', diagrams], ['draw', draw], ['bdo', bdo]].filter(([, l]) => l && l.length)) };
  const cand = { ...M, physical: M.physical.map(x => (x === entry ? { ...x, owned } : x)) };
  const bad = MD.ownedProblem(cand); if (bad) throw new Error('Cannot make the physical model independent: ' + bad);
  entry.owned = owned; delete entry.dn; // the mappings are baked in
  entry.aiOrigins = true; // every copied column names its source, so AI Assistant may trust a column without one to be new (model.js aiView)
  // shortcut: an older DataLabs that pastes into this model records no source, warn on file version if that ever matters
  if (entry.id === M.pm) delete M.dn; // (the working settings of the active model are a second copy of the entry's)
  return entry;
}

// ---- Editing an independent physical model WITHOUT the user interface (the app edits it through the working model, model.js mountOwned, which this uses too). fn(Y) changes Y like any model: Y.e, Y.r,
// helpers such as addRel / delEntity / setRole; foreign keys, numbers and sources are then brought into line for THIS model only, it is validated on its own, and a throw or a problem puts every
// byte back and throws the message. p: the id of the physical model, or null for the active one. The logical model and the other physical models are not in Y, so no edit can reach them.
function ownedEdit(M, p, fn) {
  const entry = (M.physical || []).find(x => x.id === (p == null ? M.pm : p));
  if (!entry || !entry.owned) throw new Error(`${entry ? entry.n : 'That physical model'} is not independent.`);
  const was = M.pm, before = JSON.stringify(M);
  try {
    if (entry.id !== M.pm) MD.activatePhysical(M, entry.id);
    const Y = MD.mountOwned(M); fn(Y); MD.syncFks(Y); MD.ownedSources(Y); MD.rootOf(Y);
    const bad = MD.validate(Y) || MD.ownedProblem(M, entry.id); if (bad) throw new Error(bad);
  } catch (e) { const back = JSON.parse(before); for (const k of Object.keys(M)) delete M[k]; Object.assign(M, back); throw e; }
  if (entry.id !== was) MD.activatePhysical(M, was);
}

// Problems that would make the DDL wrong, fail, or surprise. [{level:'error'|'warn', msg}]
const LOB = { oracle: t => /^(CLOB|NCLOB|BLOB|LONG|LONG RAW)$/.test(t), db2: t => /^(CLOB|BLOB|DBCLOB)$/.test(t), sqlserver: (t, ty) => /\(\s*MAX\s*\)/i.test(ty) || /^(TEXT|NTEXT|IMAGE|XML)$/.test(t) };
const SIZE = { oracle: { VARCHAR2: 4000, NVARCHAR2: 2000 }, sqlserver: { VARCHAR: 8000, CHAR: 8000, NVARCHAR: 4000, NCHAR: 4000 }, db2: { VARCHAR: 32672 } }; // longest declared length (bytes or characters, as the engine counts)
// What a real server refuses in the script as written. The script does not change; lint warns (level warn, refused: true; the message names the server, the column and the cause). Two sources, both decided where the facts are derived (ptype, isNullable, ddlFacts):
// the logical types whose cell in the platform version's grid is refused (platforms.js `rejects`, the one list the engine tests check against real servers), and these faults, which depend on the column. Each: {type, nullable, def} -> why, or ''.
const COL_FAULTS = { sqlserver: [
  c => (c.def && /^(timestamp|rowversion)$/i.test(String(c.type).replace(/\(.*$/, '').trim()) ? 'a DEFAULT on a timestamp (rowversion) column (Msg 1755)' : ''),
  c => (c.nullable && /\bIDENTITY\b/i.test(c.type) ? 'IDENTITY on a column that allows NULL (Msg 8147)' : ''),
] };
// Temporal semantic loss (datagov t_f2db2d15 D2, level info: the script is valid and runs; the column cannot keep everything the logical type means). Per dialect: [logical types, physical base types, why].
// Only the column's type as the platform writes it counts (MySQL has no type with an offset, so any DATETIME / TIMESTAMP holding these logical types loses it). Not flagged: PostgreSQL timestamptz for TIMESTAMPTZ (its canonical instant type).
const TZ_LOSS = { mysql: [
  [['DATETIMEOFFSET', 'TIMESTAMPTZ'], /^DATETIME$/, ty => `${ty} does not keep the writer's UTC offset (MySQL has no type with one), and keeps the instant only by convention: every writer's session must use time_zone '+00:00' (UTC).`],
  [['DATETIMEOFFSET', 'TIMESTAMPTZ'], /^TIMESTAMP$/, ty => `${ty} does not keep the writer's UTC offset (MySQL has no type with one); only the instant is kept.`],
  [['DATETIMEOFFSET', 'TIMESTAMPTZ', 'TIMESTAMP LOCAL TZ'], /^TIMESTAMP$/, ty => `MySQL ${ty} holds only 1970-01-01 00:00:01 to 2038-01-19 03:14:07 UTC; a later date (an expiry, a term) is refused or stored as zero.`],
] };
// An index on the same ordered column list as the table's primary key or a unique key (the constraint builds that index already). The script is not changed (SQL stays as written); lint says what the server does: Oracle ORA-01408 (the statement fails), Db2 SQL0605W (accepted, one index built).
const DUP_INDEX = { oracle: { level: 'error', refused: true, then: 'the server refuses it: ORA-01408; the statement fails' }, db2: { level: 'warn', then: 'the server accepts it with SQL0605W and builds one index' } };
// "2 error(s), 1 warning(s)" for a lint list, and ", 3 note(s)" when it has info items (temporal semantic loss: the script runs; nothing to fix, something to know).
const lintCounts = L => { const n = lv => L.filter(x => x.level === lv).length, info = n('info'); return `${n('error')} error(s), ${L.length - n('error') - info} warning(s)${info ? `, ${info} note(s)` : ''}`; };
function lint(M00, d = M00.target || 'postgres') {
  const M0 = MD.activeView(M00), M = JSON.parse(JSON.stringify(M0)); // (an independent physical model is linted as itself)
  M.r.filter(r => relDdl(r).nm).forEach(r => MD.resolveNM(M, r.id));
  // ids: the entities a finding is about (Review My Model filters a selection by them); none for a finding about the whole model
  let ids;
  const out = [], add = (level, msg, of = ids) => out.push({ level, msg, ...(of && { ids: of }) });
  const prof = PL.resolve(d, M.platform, M.version, M.mapping), faults = COL_FAULTS[d] || [], gen = genOf(M.gen, d), refuse = (at, why) => out.push({ level: 'warn', msg: `${at}: ${PL.label(prof)} refuses ${why}. The script is left as generated; change the column before running it.`, refused: true, ids });
  MD.rawProblems(M0).forEach(p => add('error', 'Unsafe SQL: ' + p.msg + '. Export is blocked until this is fixed.', p.id && [p.id]));
  const maxLen = NAMEMAX[d], seenT = new Map(), keyed = new Set(); // keyed: columns that are part of a key or an index
  for (const e of M.e) { e.a.filter(a => a.pk || a.uq).forEach(a => keyed.add(a.id)); (e.idx || []).forEach(i => i.cols.forEach(c => keyed.add(c))); }
  const tooLong = (kind, name, where) => { if (name.length > maxLen) add('error', `${kind} name "${name}"${where} is longer than ${maxLen} characters for ${d}.`); else if (d === 'oracle' && name.length > 30) add('warn', `${kind} name "${name}"${where} is longer than 30 characters; Oracle before 12.2 rejects it.`); };
  for (const e of M.e) {
    if (e.lo) continue; // logical only
    ids = [e.id];
    const t = fold(d, tname(e));
    const tk = t.toLowerCase(); // the database folds unquoted names, so names that differ only in case collide
    if (seenT.has(tk)) add('error', `Two entities map to table "${t}" (${seenT.get(tk).n} and ${e.n}).`, [seenT.get(tk).id, e.id]); else seenT.set(tk, e);
    tooLong('Table', t, '');
    if (!gen.owner && t.includes('.')) add('warn', `${e.n}: the part before the last dot of "${t}" is the owner, and Generate Owner is off, so the script writes the table as "${t.split('.').pop()}" and a script read back has no "${t.slice(0, t.lastIndexOf('.'))}".`);
    if (!e.a.some(a => a.pk)) add('warn', `${e.n} has no primary key.`);
    const seenC = new Set(), pks = e.a.filter(a => a.pk);
    for (const a of e.a) {
      const c = fold(d, cname(a)), ty = ptype(M, a, d), base = String(ty).replace(/\(.*$/, '').trim().toUpperCase(), size = +(/\(\s*(\d+)/.exec(ty) || [])[1], where = ` in ${e.n}`, at = `${e.n}.${a.n}`;
      if (seenC.has(c.toLowerCase())) add('error', `${e.n} has two columns named "${c}".`); seenC.add(c.toLowerCase());
      tooLong('Column', c, where);
      if (!String(ty).trim() && d !== 'sqlite') add('error', `${at} has no data type.`);
      if (!(d === 'sqlserver' && gen.udts && MD.udtOf(M, a))) { // (a user datatype is written by name: the server reads its own definition)
        const src = MD.typeSrc(M, a), lg = prof.rejects.length && TM.logicalOf(src.t);
        if (lg && prof.rejects.includes(lg) && ty === TM.mapLogical(src.t, d, prof)) refuse(at, `the datatype ${ty} (logical type ${lg})`); // (a type the model maps itself, Datatype Mapping or a physical type of the column, is the user's)
        for (const f of faults) { const why = f({ type: ty, nullable: isNullable(M, a), def: writtenDef(DC.ddlFacts(M, a, d, gen).def, gen) }); if (why) refuse(at, why); }
      }
      if (TZ_LOSS[d]) {
        const lg = TM.logicalOf(MD.typeSrc(M, a).t);
        for (const [lgs, re, why] of TZ_LOSS[d]) if (lg && lgs.includes(lg) && re.test(base)) add('info', `${at} (${lg}): ${why(ty)}`);
        const adjusted = new Set(), def = writtenDef(DC.ddlFacts(M, a, d, gen).def, gen);
        fspDef(def, ty, d, (from, to) => adjusted.add(`${from} to ${to}`));
        if (adjusted.size) add('info', `${at}: MySQL current-time DEFAULT or ON UPDATE precision is adjusted (${[...adjusted].join(', ')}) in generated DDL to match ${ty}. The model is unchanged.`);
      }
      if (a.ai && !isIdentity(M, a)) add('warn', `${at}: an identity column must be an integer or decimal type and not a foreign key; it is ignored.`);
      if (a.ai && d === 'sqlite' && pks.length > 1) add('warn', `${e.n}: SQLite auto-increment needs a single-column primary key; it is ignored.`);
      if (d === 'mysql' && /^(TEXT|BLOB|JSON)$/i.test(String(ty).replace(/\(.*$/, '')) && (a.pk || a.uq)) add('error', `${at}: MySQL cannot index ${ty} without a length.`);
      if (LOB[d] && keyed.has(a.id) && LOB[d](base, ty)) add('error', `${at}: ${ty} cannot be part of a key or index in ${d}.`);
      if (SIZE[d] && SIZE[d][base] && size > SIZE[d][base]) add('error', `${at}: ${ty} is longer than ${d} allows (${SIZE[d][base]}).`);
      if (d === 'sqlserver' || d === 'db2' || d === 'oracle') {
        if (isIdentity(M, a) && a.def) add('error', `${at}: an auto-increment column cannot also have a default in ${d}.`);
        if (a.uq && isNullable(M, a) && d !== 'oracle') add('warn', d === 'db2' ? `${at}: Db2 requires UNIQUE columns to be NOT NULL.` : `${at}: SQL Server allows only one NULL in a UNIQUE column.`);
      }
      if ((d === 'sqlserver' || d === 'db2') && /^(NUMERIC|DECIMAL)$/.test(base) && !/\(/.test(ty)) add('warn', `${at}: ${ty} without precision means ${d === 'db2' ? 'DECIMAL(5,0)' : 'NUMERIC(18,0)'} in ${d}; give it a precision.`);
      if (d === 'oracle') { const src = MD.typeSrc(M, a); if (/^TIME\b/i.test(src.t) && !(src.pt && src.pt[d])) add('warn', `${at}: Oracle has no TIME type; it is stored as DATE (the date part is ignored).`); }
    }
    for (const c of e.ck || []) if (d === 'databricks' && !String(c.n).trim()) add('warn', `${e.n}: a Databricks CHECK is added with ALTER TABLE ... ADD CONSTRAINT, which needs a name; the unnamed check "${String(c.x).trim().slice(0, 40)}" is written without one.`);
    for (const c of e.ck || []) if (d === 'snowflake') add('warn', `${e.n}: Snowflake has no CHECK constraints; ${c.n ? `"${c.n}"` : 'an unnamed one'} is not exported.`);
    if (e.gr && e.gr.some(g => [...g.priv, ...(g.rv || [])].some(p => p === 'ALTER' || p === 'INDEX')) && d !== 'oracle') add('warn', `${e.n}: ALTER and INDEX are Oracle privileges; they are left out for ${d}.`);
    if (e.gr && e.gr.length) { if (d === 'sqlite') add('warn', `${e.n}: SQLite has no GRANT; its permissions are not exported.`); if (d === 'databricks' && e.gr.some(g => g.priv.includes('REFERENCES'))) add('warn', `${e.n}: Databricks has no REFERENCES privilege; it is left out.`); }
    if (e.st) {
      if (d === 'databricks' && e.st.part && e.st.part.length && e.st.clu && e.st.clu.length) add('error', `${e.n}: Databricks cannot both partition and cluster a table.`);
      if (!LAKE[d] && ((e.st.part || []).length || (e.st.clu || []).length)) add('warn', `${e.n}: partition and cluster columns are only exported to Databricks and Snowflake.`);
      if (d === 'snowflake' && e.st.part && e.st.part.length) add('warn', `${e.n}: Snowflake has no partitioning; use cluster columns.`);
      if (e.st.ts && (LAKE[d] || d === 'sqlite')) add('warn', `${e.n}: ${d} has no tablespace; "${e.st.ts}" is not exported.`);
    }
    if (e.pre || e.post) add('warn', `${e.n}: hand-written ${[e.pre && 'PreSQL', e.post && 'PostSQL'].filter(Boolean).join(' and ')} is exported as written; check it for ${d}.`);
    for (const i of e.idx || []) {
      if (!i.cols.length) add('warn', `Index ${i.n} on ${e.n} has no columns and is not exported.`);
      if (seenT.has(fold(d, i.pn || physName(i.n)).toLowerCase()) && d === 'postgres') add('error', `Index "${i.n}" has the same name as a table (Postgres shares one namespace).`);
    }
  }
  ids = undefined;
  for (const r of M.r) if (!r.lo && !r.dng) for (const w of riUnwritten(M, d, r.trg && r.trg.p)) add('warn', `Relationship ${(MD.ent(M, r.p) || {}).n} -> ${(MD.ent(M, r.c) || {}).n}: ${w} is set, but the ${PL.label(prof)} script this tool writes cannot express it; the foreign key is written without it.`, [r.p, r.c]);
  if (DUP_INDEX[d] && !MD.rawProblems(M0).length) for (const t of toSchema(M, d, M.gen).tables) { // (the tables as the script writes them: the generator's own keys and indexes)
    const keys = new Map([...(t.pk.length ? [[t.pk.join('\0'), 'primary key']] : []), ...t.uniques.map(u => [u.cols.join('\0'), 'unique key'])]);
    for (const i of t.indexes) { const k = keys.get(i.cols.join('\0')); if (k) out.push({ level: DUP_INDEX[d].level, msg: `${t.name}: index ${i.name} is on the same columns (${i.cols.join(', ')}) as the ${k}; ${DUP_INDEX[d].then}.`, ids: [t.key], ...(DUP_INDEX[d].refused ? { refused: true } : {}) }); }
  }
  if (LAKE[d]) {
    for (const e of M.e) {
      ids = [e.id];
      if (d === 'snowflake' && (M.metrics || []).length && e === M.e[0]) add('warn', `${M.metrics.length} Databricks metric view(s) are not exported to Snowflake (it has its own semantic views).`, null);
      if (d === 'databricks' && ((e.ak || []).length || e.a.some(a => a.uq)) && !e.a.some(a => a.uq)) add('warn', `${e.n}: DataLabs does not export UNIQUE constraints for Databricks, so alternate keys are left out.`);
      if (d === 'databricks' && e.a.some(a => a.uq)) add('warn', `${e.n}: DataLabs does not export UNIQUE constraints for Databricks, so the constraint is left out.`);
      if (e.idx && e.idx.some(i => i.cols.length && (d === 'databricks' || i.uq))) add('warn', `${e.n}: ${d === 'databricks' ? 'Databricks writes only non-unique indexes (as bloom filters)' : 'Snowflake writes no unique indexes'}; the others are not exported.`);
      if (!e.sc && M.catalog) add('warn', `${e.n} has no schema, so it is created in the default schema of ${M.catalog}.`);
      const pk = e.a.filter(a => a.pk); if (pk.length && d === 'databricks' && pk.some(a => a.nn === false)) add('warn', `${e.n}: Databricks needs primary key columns to be NOT NULL.`);
      if (Object.keys(e.tags || {}).length > 20 && d === 'databricks') add('warn', `${e.n} has more than 20 tags; Databricks allows 20 per table.`);
      if (Object.keys(e.tags || {}).length > 50 && d === 'snowflake') add('error', `${e.n} has more than 50 tags; Snowflake allows 50 per object.`);
    }
  }
  ids = undefined;
  if ((M.dbusers || []).length + (M.dbroles || []).length && d !== 'sqlserver' && d !== 'oracle') add('warn', `Users and roles are written for SQL Server and Oracle only; they are not exported to ${d}.`);
  if (d === 'oracle' && (M.dbusers || []).some(u => u.pw)) add('warn', 'An Oracle user password is written into the script as typed (a quoted literal): keep real passwords out of the model.');
  for (const p of M.procs || []) {
    const w = `${p.kind[0].toUpperCase() + p.kind.slice(1)} ${p.n}`;
    if (!p.sql.trim()) add('warn', `${w} has no SQL and is not exported.`);
    else add('warn', `${w} is hand-written SQL, exported as written; check it for ${d}.`);
    if (d === 'sqlite' && p.kind !== 'trigger') add('warn', `SQLite has no stored ${p.kind}s: ${p.n} is not valid there.`);
    if (LAKE[d] && p.kind === 'trigger') add('warn', `${d === 'snowflake' ? 'Snowflake' : 'Databricks'} has no triggers: ${p.n} is not valid there.`);
  }
  if (!hasViews(d) && (M.views || []).some(v => !v.lo)) add('warn', `${PLATFORM[d]} has no views: the model's ${(M.views || []).filter(v => !v.lo).length} view(s) are not exported.`);
  else for (const v of M.views || []) if (!v.lo && !(MD.isStructured(v) ? v.tb.length && (v.vc || []).length : v.sql && v.sql.trim())) add('warn', `View ${v.n} has no SQL and is not exported.`);
  return out;
}
if (typeof module !== 'undefined') module.exports = { oracleUser, bannerOf, lintCounts, hasViews, RI_ACTIONS, riUnwritten, commentStmts, emitGrants, LAKE, GEN, GEN_ENUM, cleanGen, genOf, mapTypeM, UPPER, NAMEMAX, TX, PLATFORM, fold, isNullable, isIdentity, strLit, quoteId, quoteName, needsQuote, RESERVED, DIALECTS, physName, tname, cname, mapType, ptype, canon, toSchema, physicalSchema, physicalModel, materialize, ownedEdit, colDef, colParts, emit, emitParts, filesOf, sqlFiles, scriptFile, modifyFile, tableChecks, riClause, dqIf, emitTable, tableStmt, tableDdl, emitFk, emitIndex, emitView, viewDdl, sql, lint, LOGICAL_TYPES, PHYSICAL_TYPES, pkNameOf, fkNameOf, fkNameIn, fkIndexName };
