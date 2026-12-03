// Neutral schema -> model (pure). Introspectors (db.js) and the DDL parser (ddlparse.js) both produce a schema:
//   {tables:[{name, columns:[{name,type,nullable,def?,ai?}], pk:[colName], uniques:[{name?,cols:[]}],
//             fks:[{cols:[],refTable,refCols:[],onDelete?,onUpdate?,refSchema?}], indexes:[{name,cols:[],unique}]}], views:[{name,sql}]}
// The shape the live introspectors (db.js, db-mssql.js, db-oracle.js) return, as the code builds it (test/fixtures.js assertNeutralSchema checks it strictly; ? = may be absent, an own key set to undefined counts as absent):
//   {tables:[{name, schema?, dep?:true, comment?:str, engine?:str, columns:[{name, type:str, nullable:bool, ai:bool, def?:str (SQL text), gbd?:true, comment?:str}], pk:[colName] ([] = none), pkName?,
//             uniques:[{name?, cols:[]}], fks:[{name?, cols:[], refTable, refSchema?, refCols:[] (SQLite may leave []), onDelete?, onUpdate?}], indexes:[{name, cols:[], unique:bool, hidden?:'INVISIBLE'|'IGNORED'}],
//             checks?:[{name?, x:conditionText}] (PostgreSQL, Oracle), unread?:[{text, index?}] (MySQL, Oracle: what the importer could not read)}],
//    views:[{name, schema?, sql, deps?:[qualified names]}], has?:{names, comments, checks, fkAnyKey?}}   has = what this source states exactly (compare.js trusts only what both sides state); SQLite has none.
// Introspectors return {schema, warnings:[str]}. schema/dep/refSchema appear only when a run reads several schemas (dep: a table read only because a selected view reads it). DDL parsers may add schemas/metrics/tags (cloud dialects); live introspectors do not.
// A table or view may carry schema (the owner; only when a run reads several schemas): its key is qname(t) = 'schema.name'. onDelete/onUpdate: 'RESTRICT'|'CASCADE'|'SET NULL'|'SET DEFAULT' (absent = NO ACTION).
// Source facts are preserved: exact table/column/index names (as pn when the derived name differs),
// exact physical types (as pt[dialect] when the logical mapping would not reproduce them), defaults, auto-increment.
const RV = typeof require === 'function' ? { ...require('./model.js'), ...require('./ddl.js') } : { uid, validate, fkLinks, physName, mapType, canon, tname, cname, fold, fragmentProblem, setAttrOrder, riUnwritten, PLATFORM };

const PHYS2LOGICAL = {
  integer: 'INTEGER', int: 'INTEGER', int4: 'INTEGER', mediumint: 'INTEGER', smallint: 'SMALLINT', int2: 'SMALLINT', tinyint: 'SMALLINT',
  bigint: 'BIGINT', int8: 'BIGINT',
  'character varying': 'VARCHAR', varchar: 'VARCHAR', character: 'CHAR', char: 'CHAR', bpchar: 'CHAR',
  text: 'TEXT', tinytext: 'TEXT', mediumtext: 'TEXT', longtext: 'TEXT',
  boolean: 'BIT', bool: 'BIT', date: 'DATE', time: 'TIME', 'time without time zone': 'TIME',
  timestamp: 'TIMESTAMP', 'timestamp without time zone': 'TIMESTAMP', datetime: 'TIMESTAMP', 'timestamp with time zone': 'TIMESTAMP', timestamptz: 'TIMESTAMP',
  numeric: 'NUMERIC', decimal: 'NUMERIC', 'double precision': 'FLOAT', double: 'FLOAT', float: 'FLOAT', float8: 'FLOAT', real: 'FLOAT', float4: 'FLOAT',
  uuid: 'UUID', bytea: 'VARBINARY', blob: 'VARBINARY', tinyblob: 'VARBINARY', mediumblob: 'VARBINARY', longblob: 'VARBINARY', binary: 'VARBINARY', varbinary: 'VARBINARY',
  json: 'JSON', jsonb: 'JSON',
  serial: 'SERIAL', bigserial: 'BIGINT', smallserial: 'SMALLINT', // PostgreSQL serials: bigserial and smallserial keep their exact physical type (pt)
  // Oracle, SQL Server, Db2
  varchar2: 'VARCHAR', nvarchar2: 'VARCHAR', nvarchar: 'VARCHAR', nchar: 'CHAR', clob: 'TEXT', nclob: 'TEXT', ntext: 'TEXT', long: 'TEXT',
  number: 'NUMERIC', money: 'NUMERIC', smallmoney: 'NUMERIC', binary_double: 'FLOAT', binary_float: 'FLOAT', bit: 'BIT',
  datetime2: 'TIMESTAMP', smalldatetime: 'TIMESTAMP', datetimeoffset: 'TIMESTAMP', uniqueidentifier: 'UUID', image: 'VARBINARY',
  // Databricks, Snowflake
  string: 'TEXT', variant: 'JSON', timestamp_ntz: 'TIMESTAMP', timestamp_ltz: 'TIMESTAMP', timestamp_tz: 'TIMESTAMP', byteint: 'SMALLINT',
};
const ARGS = new Set(['VARCHAR', 'CHAR', 'NUMERIC']); // logical types that keep their (length/precision)

// Physical type text -> {t, pt?}. pt is set only when the logical type would not regenerate the exact physical type.
function toLogical(phys, dialect) {
  const raw = String(phys || '').trim();
  const m = /^([A-Za-z][A-Za-z0-9 _]*?)\s*(\(.*?\))?\s*(unsigned|zerofill|\s)*$/i.exec(raw);
  const key = m && m[1].toLowerCase().replace(/\s+/g, ' ');
  const lg = key && (/^tinyint$/.test(key) && m[2] === '(1)' ? 'BIT' : PHYS2LOGICAL[key]);
  const plain = m && m[2] && /^\(\s*\d+\s*(,\s*-?\d+\s*)?\)$/.test(m[2]); // (10) or (10,2); anything else, such as (MAX) or (50 CHAR), stays in the exact physical type
  const t = lg ? lg + (ARGS.has(lg) && plain ? m[2].replace(/\s+/g, '') : '') : raw;
  const out = { t };
  if (RV.canon(RV.mapType(t, dialect)) !== RV.canon(raw)) out.pt = { [dialect]: raw };
  return out;
}

// Left-to-right layers by FK depth; rows ordered by the average row of their parents to limit crossings.
function autoLayout(M, wOf = () => 180) { // wOf: box width of an entity (the page passes the real estimate so wide boxes do not overlap their neighbours)
  const H = e => 28 + Math.max(1, e.a.length) * 20 + 4, id2e = new Map(M.e.map(e => [e.id, e]));
  const depth = new Map(M.e.map(e => [e.id, 0]));
  for (let pass = 0; pass < M.e.length; pass++) { // relax edges; the pass cap makes cycles terminate
    let moved = false;
    for (const r of M.r) if (r.p !== r.c && depth.get(r.c) < depth.get(r.p) + 1 && depth.get(r.p) + 1 <= M.e.length) { depth.set(r.c, depth.get(r.p) + 1); moved = true; }
    if (!moved) break;
  }
  const layers = [];
  M.e.forEach(e => (layers[depth.get(e.id)] = layers[depth.get(e.id)] || []).push(e));
  const row = new Map(), MAXH = 2200, GAP = 36;
  let x = 60;
  for (const layer of layers) {
    if (!layer) continue;
    const bary = e => { const ps = M.r.filter(r => r.c === e.id && r.p !== e.id).map(r => row.get(r.p)).filter(v => v !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : 1e9; };
    layer.sort((a, b) => bary(a) - bary(b) || a.n.localeCompare(b.n));
    const COLW = Math.max(...layer.map(wOf)) + 80; // this layer is as wide as its widest box, plus room for the lines between layers
    let y = 40, col = 0;
    layer.forEach((e, i) => {
      if (y > 40 && y + H(e) > MAXH) { y = 40; col++; }
      e.x = x + col * COLW; e.y = y; row.set(e.id, i); y += H(e) + GAP;
    });
    x += (col + 1) * COLW;
  }
  (M.views || []).forEach((v, i) => { v.x = 60 + (i % 4) * 240; v.y = Math.max(0, ...M.e.map(e => e.y + H(e))) + 80 + Math.floor(i / 4) * 110; });
  return M;
}

// Lay out the entities (and views) of ONE diagram for the way they are drawn: `detail` ('all' | 'keys' | 'names') decides how tall the boxes are, wOf how wide.
// dg = a sub model, or null for the main diagram. Only positions change.
function arrangeDiagram(M, dg, detail, wOf) {
  const pos = id => (dg ? dg.objs.find(o => o.id === id) : M.e.find(e => e.id === id) || (M.views || []).find(v => v.id === id));
  const small = e => (detail === 'keys' ? e.a.filter(a => a.pk || a.fk) : detail === 'names' ? [] : e.a);
  const shim = { e: M.e.filter(e => pos(e.id)).map(e => ({ id: e.id, n: e.n, pn: e.pn, a: small(e), x: pos(e.id).x, y: pos(e.id).y })), r: M.r.filter(r => pos(r.p) && pos(r.c)).map(r => ({ id: r.id, p: r.p, c: r.c, card: r.card, opt: r.opt, ident: r.ident })),
    views: (M.views || []).filter(v => pos(v.id)).map(v => ({ id: v.id, x: pos(v.id).x, y: pos(v.id).y })) };
  autoLayout(shim, wOf);
  for (const o of [...shim.e, ...shim.views]) Object.assign(pos(o.id), { x: o.x, y: o.y });
  return M;
}

const lc = s => String(s).toLowerCase();
const qname = t => (t.schema ? t.schema + '.' : '') + t.name; // the key of a table or view of a run that reads several schemas
// dialect: Oracle and Db2 write names in upper case, so a name is derivable when the derived one, upper-cased, is the same.
const setPn = (o, name, dialect) => { if (RV.fold(dialect, RV.physName(name)) !== name) o.pn = name; else delete o.pn; }; // keep the exact physical name only when it cannot be derived

// Make an existing object's PHYSICAL name `name` (renames): keep an override only if its logical name would not derive it.
const setPhys = (o, name, dialect) => { if (RV.fold(dialect, RV.physName(o.n)) === name) delete o.pn; else o.pn = name; };

// Tags an imported model file carries as DERIVED facts (the exporter writes them back from these fields, so they are not kept as plain tags).
const TABLE_DERIVED = { dbx_data_type: 'cls', dbx_subdomain: 'sub', steward: 'steward' }, COLUMN_DERIVED = { dbx_business_glossary_term: 'gt', steward: 'steward' };
function takeTags(o, tags, derived) {
  const keep = {};
  for (const [k, v] of Object.entries(tags || {})) { if (k === 'dbx_domain' && derived === TABLE_DERIVED) continue; if (derived[k] && v) o[derived[k]] = v; else keep[k] = v; }
  if (Object.keys(keep).length) o.tags = keep;
}
// One schema column -> model attribute. Exact name, physical type override, default, auto-increment are all preserved.
function columnToAttr(c, dialect, { pk = false, uq = false } = {}) {
  const a = { id: RV.uid(), n: c.name, ...toLogical(c.type, dialect), pk };
  setPn(a, c.name, dialect);
  if (!c.nullable && !pk) a.nn = true;
  if (uq) a.uq = true;
  if (c.ai) a.ai = true;
  if (c.ai && c.gbd) a.gbd = true; // Generated by Default (PostgreSQL identity)
  if (c.def) a.def = c.def;
  if (c.comment) a.d = c.comment;
  if (c.tags) takeTags(a, c.tags, COLUMN_DERIVED);
  return a;
}
// One schema table -> {e, warnings}. Composite uniques become unique indexes; single-column uniques become the column flag.
function tableToEntity(t, dialect) {
  const warnings = [], dot = (dialect === 'databricks' || dialect === 'snowflake') ? t.name.indexOf('.') : -1, nm = dot > 0 ? t.name.slice(dot + 1) : t.name, e = { id: RV.uid(), n: nm, x: 0, y: 0, a: [] };
  if (dot > 0) e.sc = t.name.slice(0, dot); // schema.table
  setPn(e, nm, dialect);
  if (t.tags) takeTags(e, t.tags, TABLE_DERIVED);
  if (t.comment) e.d = t.comment;
  if (t.schema && dot < 0) e.sc = t.schema; // the schema the table was read from is its owner (kept as the Owner when a SQL file holds several schemas)
  const pk = new Set(t.pk.map(lc)), single = new Set(t.uniques.filter(u => u.cols.length === 1 && !u.name).map(u => lc(u.cols[0]))); // an unnamed single-column unique is the column flag
  const byName = new Map();
  for (const c of t.columns) { const a = columnToAttr(c, dialect, { pk: pk.has(lc(c.name)), uq: single.has(lc(c.name)) }); e.a.push(a); byName.set(lc(c.name), a); }
  const ids = names => { const as = names.map(c => byName.get(lc(c))).filter(Boolean); return as.length === names.length ? as.map(a => a.id) : null; };
  for (const u of t.uniques.filter(u => u.name || u.cols.length > 1)) {
    const cs = ids(u.cols);
    if (cs && u.name) { const k = { id: RV.uid(), n: u.name, cols: cs, uc: true }; setPn(k, u.name, dialect); (e.ak = e.ak || []).push(k); } // a named unique constraint is an alternate key that keeps its name and is written back as a constraint
    else if (cs) (e.idx = e.idx || []).push({ id: RV.uid(), n: `uq_${t.name}_${u.cols.join('_')}`, cols: cs, uq: true });
    else warnings.push(`Unique constraint on ${t.name}(${u.cols.join(', ')}) references unknown columns; skipped.`);
  }
  (t.checks || []).forEach((c, n) => { (e.ck = e.ck || []).push({ id: RV.uid(), n: c.name || '', x: c.x }); }); // an unnamed CHECK keeps an EMPTY name (none is generated); ddl.js and the Entity Editor must accept it
  for (const i of t.indexes) {
    const cs = ids(i.cols);
    if (!cs) { warnings.push(`Index ${i.name} on ${t.name} references unknown columns; skipped.`); continue; }
    const ix = { id: RV.uid(), n: i.name, cols: cs, uq: !!i.unique };
    setPn(ix, i.name, dialect);
    (e.idx = e.idx || []).push(ix);
  }
  return { e, warnings };
}
// Add a foreign key to the model: marks the child's EXISTING columns as FK columns of a new relationship.
// Entities/columns are found by physical name. unique: the FK columns are unique in the source (=> 1:1). Returns {rel} or {warning}.
// Does column `from`, following its foreign keys back to the parents it copies, come to column `to`? (a foreign key from `to` to `from` would then close a circle)
function feedsInto(M, from, to) {
  let at; const seen = new Set(); // (the lookup is made only when the parent column is itself a foreign key: most are plain keys)
  for (let x = from; x && !seen.has(x.id); ) { if (x === to) return true; seen.add(x.id); if (!x.fk) return false; x = (at = at || new Map(M.e.flatMap(e => e.a.map(a => [a.id, a])))).get(x.fk.ref); }
  return false;
}
function linkForeignKey(M, childTable, fk, unique) {
  const D = RV.tname, C = RV.cname;
  const qn = e => (e.sc ? e.sc + '.' : '') + D(e), ce = M.e.find(e => lc(qn(e)) === lc(childTable)), P = M.e.find(e => lc(qn(e)) === lc(fk.refTable));
  const label = `${childTable}(${fk.cols.join(', ')}) -> ${fk.refTable}`;
  if (!ce) return { warning: `Foreign key ${label}: child table is not in the model; skipped.` };
  if (!P) return { warning: `Foreign key ${label}: referenced table is not in the imported schema; skipped.` };
  const refCols = fk.refCols.length ? fk.refCols : P.a.filter(a => a.pk).map(C); // "REFERENCES t" without columns means t's primary key
  const as = fk.cols.map(c => ce.a.find(a => lc(C(a)) === lc(c))), ps = refCols.map(c => P.a.find(a => lc(C(a)) === lc(c)));
  if (!as.length || as.some(a => !a) || ps.some(p => !p) || as.length !== ps.length) return { warning: `Foreign key ${label}: columns do not resolve; skipped.` };
  const relsTo = a => RV.fkLinks(a).map(l => M.r.find(r => r.id === l.rel)).filter(r => r && r.p === P.id), same = as.every(a => a.fk && relsTo(a).length); // the same foreign key stated twice (a domain file and the cross-domain file): one is enough
  if (same) return { rel: relsTo(as[0])[0], duplicate: true };
  if (as.some(a => a.fk)) return { warning: `Foreign key ${label}: a column already belongs to another foreign key (the model allows one per column); skipped.` };
  if (as.some((a, i) => feedsInto(M, ps[i], a))) return { warning: `Foreign key ${label}: a column would take its value from itself (through the keys already imported); skipped.` }; // (the model copies a parent key into the child: a circle has no source)
  let pkey; // the parent key the relationship points at when it is not the primary key: an alternate key on exactly those columns (a key to a unique column is kept)
  if (!(ps.length === P.a.filter(a => a.pk).length && ps.every(p => p.pk))) {
    let k = (P.ak || []).find(k => k.cols.length === ps.length && k.cols.every((c, i) => c === ps[i].id));
    if (!k && ps.length === 1 && ps[0].uq) { delete ps[0].uq; k = { id: RV.uid(), n: `uq_${P.n}_${ps[0].n}`, cols: [ps[0].id], uc: true }; (P.ak = P.ak || []).push(k); } // an unnamed unique column becomes the named key
    if (!k) return { warning: `Foreign key ${label}: it references columns that are not the primary key or a unique key of ${fk.refTable}; skipped.` };
    pkey = k.id;
  }
  const pkIds = new Set(ce.a.filter(a => a.pk).map(a => a.id)), ids = as.map(a => a.id);
  const sameAsPk = ids.length === pkIds.size && ids.every(i => pkIds.has(i));
  const r = { id: RV.uid(), p: P.id, c: ce.id, ident: as.every(a => a.pk), card: sameAsPk || unique ? '1:1' : '1:N', opt: as.some(a => !a.pk && !a.nn), ...(pkey ? { pkey } : {}) };
  const rn = new RegExp('^Ref' + String(P.pn || P.n).replace(/\s/g, '_').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)$', 'i').exec(fk.name || ''); if (rn) r.no = +rn[1]; else if (fk.name) r.cname = fk.name; // a name that is not ours is kept as the relationship's constraint name
  const RI = { RESTRICT: 'R', CASCADE: 'C', 'SET NULL': 'SN', 'SET DEFAULT': 'SD' }, trg = {}, lost = []; // the relationship's Trigger tab (Parent Delete / Update); NO ACTION is the default: no clause
  for (const [k, key] of [['onDelete', 'd'], ['onUpdate', 'u']]) {
    const v = RI[fk[k]]; if (!v) continue;
    if (v === 'SN' && (r.ident || !r.opt)) { lost.push(`${k === 'onDelete' ? 'ON DELETE' : 'ON UPDATE'} SET NULL`); continue; } // the model allows Set Null only on an optional, non-identifying relationship
    (trg.p = trg.p || {})[key] = v;
  }
  if (trg.p) r.trg = trg;
  const unwritten = M.target && trg.p ? RV.riUnwritten(M, M.target, trg.p) : []; // kept in the model, but the script this tool writes for the platform cannot say it
  M.r.push(r);
  as.forEach((a, i) => { a.fk = { rel: r.id, ref: ps[i].id, ...(a.n !== ps[i].n && a.n.length <= 128 ? { role: a.n } : {}) }; if (a.n !== ps[i].n && a.n.length > 128 && a.pn === undefined) a.pn = a.n; }); // the source's column name is kept as the role name (a role is at most 128 characters: a longer name stays as the physical name)
  const notes = [...(lost.length ? [`Foreign key ${label}: ${lost.join(', ')} not imported (the relationship is mandatory or identifying, where the model does not allow Set Null).`] : []), ...(unwritten.length ? [`Foreign key ${label}: ${unwritten.join(', ')} is imported but the ${RV.PLATFORM[M.target] || M.target} script this tool writes cannot express it.`] : [])];
  return { rel: r, ...(notes.length ? { note: notes.join(' ') } : {}) };
}

// order: 'l' | 'p', the Attribute Order of the new model (undefined: the model is left as the source gave it, no setting) (Help > Options > Application > Column Order > Reverse Engineer): 'p' keeps the source's column sequence in the logical entity, 'l' groups the keys first. This model's physical model is derived from the logical one, so it follows that sequence (keeping the script order in the physical table after a Logical Order import would need an independent physical model).
function schemaToModel(schema, dialect, order) {
  const warnings = [...(schema.warnings || [])];
  const M = { v: 2, target: dialect, lines: 'orthogonal', e: [], r: [], views: [] };
  for (const t of schema.tables) { const r = tableToEntity(t, dialect); const pk = /^PK(\d+)$/i.exec(t.pkName || ''); if (pk) r.e.no = +pk[1]; else if (t.pkName && t.pk.length && dialect !== 'mysql') r.e.pkn = t.pkName; M.e.push(r.e); warnings.push(...r.warnings); } // a script from this app carries its constraint numbers: keep them so it round-trips
  for (const t of schema.tables) {
    for (const fk of t.fks) {
      const unique = t.uniques.some(u => u.cols.length === fk.cols.length && u.cols.every(c => fk.cols.some(f => lc(f) === lc(c))));
      const r = linkForeignKey(M, qname(t), { ...fk, ...(fk.refSchema ? { refTable: fk.refSchema + '.' + fk.refTable } : {}) }, unique);
      if (r.warning || r.note) warnings.push(r.warning || r.note);
    }
  }
  for (const v of schema.views) { const dot = (dialect === 'databricks' || dialect === 'snowflake') ? v.name.indexOf('.') : -1, o = { id: RV.uid(), n: dot > 0 ? v.name.slice(dot + 1) : v.name, sql: v.sql, x: 0, y: 0 }; if (dot > 0) o.sc = v.name.slice(0, dot); else if (v.schema) o.sc = v.schema; setPn(o, o.n, dialect); M.views.push(o); }
  for (const p of schema.procs || []) { // stored code and triggers are raw SQL objects; a trigger belongs to its table
    const e = p.table && M.e.find(e => lc((e.sc ? e.sc + '.' : '') + RV.tname(e)) === lc(p.table));
    if (p.kind === 'trigger' && !e) { warnings.push(`Trigger ${p.name}: its table ${p.table || ''} is not in the imported schema; skipped.`); continue; }
    const o = { id: RV.uid(), n: p.name, kind: p.kind, sql: p.sql, ...(e ? { e: e.id } : {}) };
    if (RV.fragmentProblem(p.sql, { script: true })) { warnings.push(`${p.kind} ${p.name}: ${RV.fragmentProblem(p.sql, { script: true })}; skipped.`); continue; }
    (M.procs = M.procs || []).push(o);
  }
  if (schema.catalog) M.catalog = schema.catalog;
  const withTables = new Set(M.e.map(e => (e.sc || '').toLowerCase())), sch = (schema.schemas || []).filter(x => x.name && !(dialect === 'snowflake' && x.name === '_TAGS' && !withTables.has('_tags'))).map(x => ({ n: x.name, ...(x.comment ? { d: x.comment } : {}), ...(x.tags && Object.keys(x.tags).length ? { tags: x.tags } : {}) }));
  if (sch.length) M.schemas = sch;
  if ((schema.metrics || []).length) M.metrics = schema.metrics.map(v => { const dot = v.name.indexOf('.'); return { id: RV.uid(), n: dot > 0 ? v.name.slice(dot + 1) : v.name, ...(dot > 0 ? { sc: v.name.slice(0, dot) } : {}), yaml: v.yaml }; });
  autoLayout(M); if (order) RV.setAttrOrder(M, order);
  const err = RV.validate(M);
  if (err) throw new Error('Import rejected: ' + err);
  return { model: M, warnings };
}

// Which tables and views of a neutral schema a reverse-engineering run keeps (the object pages of the Reverse Engineer Wizard). tables / views: names to keep (undefined: all of that kind);
// deps: also keep the tables and views that a kept view reads (the view's SQL is scanned for names: shortcut, a column that is named like a table also keeps that table).
// -> {schema, added: [names kept only because a view reads them], why: [[view, name]]}
const sqlNames = sql => { // the identifiers of a SQL text, outside comments and string literals
  const t = String(sql || '').replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'/g, ' ');
  return [...t.matchAll(/"((?:[^"]|"")+)"|`([^`]+)`|\[([^\]]+)\]|([A-Za-z_][\w$]*)/g)].map(m => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4]));
};
function restrictSchema(S, o = {}) {
  const keepT = new Set(o.tables === undefined ? S.tables.map(qname) : o.tables), keepV = new Set(o.views === undefined ? S.views.map(qname) : o.views), added = [], why = []; // why: [view, what it reads] for each object kept only because a view reads it
  if (o.deps) {
    const tn = new Map(S.tables.map(t => [lc(t.name), qname(t)])), vn = new Map(S.views.map(v => [lc(v.name), qname(v)])); // (the same name in two schemas: the last one is found)
    const tk = new Map(S.tables.map(t => [lc(qname(t)), qname(t)])), vk = new Map(S.views.map(v => [lc(qname(v)), qname(v)]));
    for (let again = true; again;) {
      again = false;
      for (const v of S.views) if (keepV.has(qname(v))) for (const id of v.deps || sqlNames(v.sql)) { // v.deps: what the source says the view reads (qualified names); else its text is scanned
        const t = v.deps ? tk.get(lc(id)) : tn.get(lc(id)), w = v.deps ? vk.get(lc(id)) : vn.get(lc(id));
        if (t && !keepT.has(t)) { keepT.add(t); added.push(t); why.push([qname(v), t]); again = true; }
        if (w && w !== qname(v) && !keepV.has(w)) { keepV.add(w); added.push(w); why.push([qname(v), w]); again = true; }
      }
    }
  }
  return { schema: { ...S, tables: S.tables.filter(t => keepT.has(qname(t))), views: S.views.filter(v => keepV.has(qname(v))) }, added, why };
}

if (typeof module !== 'undefined') module.exports = { qname, restrictSchema, toLogical, autoLayout, arrangeDiagram, schemaToModel, columnToAttr, tableToEntity, linkForeignKey, setPn, setPhys };
