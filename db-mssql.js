// SQL Server catalog reader (tedious). `h` is db.js's connection kit: h.open(cfg) -> {conn, plain} (TLS plan applied), h.plainWarning(cfg), h.redact(e, password), h.skipped, h.riWord, h.riActions.
// introspect(cfg) -> {schema, warnings}: the neutral schema documented in reverse.js. listSchemas(cfg) -> {schemas: [name], warnings} (the plain-connection notice). Resource caps (db.js LIMITS): one query returns at most LIMITS.rows rows, one run reads at most LIMITS.tables tables.
// READ-ONLY: SQL Server has no read-only session, so the guarantee is the text: every statement below is a fixed SELECT/WITH over sys.* catalog views, the schema names travel as parameters (never in the text), and nothing is executed
// but these statements (test/db-mssql.test.js runs assertReadOnlySql on each one). The login needs only db_datareader (or CONNECT) plus VIEW DEFINITION: catalog views show only the objects the login may see, and a view's text needs
// VIEW DEFINITION, so a login without it gets a warning line instead of a silently smaller schema. Minimum server: SQL Server 2016 (sys.tables.temporal_type).
const { balanced } = require('./model.js');

const PARAMS = n => Array.from({ length: n }, (_, i) => `@s${i}`).join(', '); // @s0, @s1 ...: the selected schemas
const clip = s => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > 300 ? s.slice(0, 300) + '...' : s; };
const EXCLUDED = ['sys', 'INFORMATION_SCHEMA', 'guest', 'db_owner', 'db_accessadmin', 'db_securityadmin', 'db_ddladmin', 'db_backupoperator', 'db_datareader', 'db_datawriter', 'db_denydatareader', 'db_denydatawriter'];
const LIST_SCHEMAS = `SELECT s.name FROM sys.schemas s WHERE s.name NOT IN (${EXCLUDED.map(x => `'${x}'`).join(', ')}) ORDER BY s.name`;

// One catalog column row -> the type as T-SQL writes it. Character lengths are bytes in the catalog (nvarchar/nchar: half), -1 is MAX; the default scale 7 of the time types is the type's own default and stays unwritten (a model writes DATETIME2).
function typeText(n, c) {
  switch (n) {
    case 'char': case 'varchar': case 'binary': case 'varbinary': return `${n}(${c.len === -1 ? 'MAX' : c.len})`;
    case 'nchar': case 'nvarchar': return `${n}(${c.len === -1 ? 'MAX' : c.len / 2})`;
    case 'decimal': case 'numeric': return `${n}(${c.prec},${c.sc})`;
    case 'datetime2': case 'datetimeoffset': case 'time': return c.sc === 7 ? n : `${n}(${c.sc})`;
    default: return n; // (float is float(53) or real here; the rest take no arguments)
  }
}
// sys.default_constraints.definition: the server wraps what was typed in one pair of parentheses and a constant in a second (`((0))`, `(getdate())`, `('x')`). Back to the typed form when that is a number, a string or one function call;
// any other expression keeps its parentheses (a DEFAULT of an expression needs them).
function defaultText(raw) {
  const s = String(raw).trim();
  if (!/^\(.*\)$/s.test(s) || !balanced(s.slice(1, -1))) return s;
  const x = s.slice(1, -1).trim(), num = /^\((-?\d+(\.\d+)?)\)$/.exec(x);
  if (num) return num[1];
  if (/^-?\d+(\.\d+)?$/.test(x) || /^N?'(?:[^']|'')*'$/.test(x)) return x;
  if (/^[A-Za-z_]\w*\s*\(.*\)$/s.test(x) && balanced(x.slice(x.indexOf('(') + 1, -1))) return x;
  return s;
}
// A view's text without what precedes the body: comments before CREATE (the server keeps them in the definition), the CREATE VIEW header (qualified name, column list, WITH options) and AS.
const NAME_PART = String.raw`(?:\[(?:[^\]]|\]\])+\]|"(?:[^"]|"")+"|[^\s.(\[\]"]+)`;
const VIEW_HEAD = new RegExp(String.raw`^\s*(?:(?:/\*[\s\S]*?\*/|--[^\n]*)\s*)*CREATE\s+(?:OR\s+ALTER\s+)?VIEW\s+${NAME_PART}(?:\s*\.\s*${NAME_PART}){0,2}\s*(?:\([^)]*\)\s*)?(?:WITH\s+[A-Za-z_, ]+?\s+)?AS\b([\s\S]*)$`, 'i');

module.exports = h => {
  // One fixed statement with named parameters (every value is a string) -> the rows as plain objects. tedious loads on first use, like pg and mysql2.
  const run = (conn, sql, params = {}) => new Promise((res, rej) => {
    const { Request, TYPES } = require('tedious'), rows = [];
    const req = new Request(sql, err => (err ? rej(err) : res(rows)));
    for (const [k, v] of Object.entries(params)) req.addParameter(k, TYPES.NVarChar, v);
    req.on('row', cols => { // one query may return h.LIMITS.rows rows: the row after that stops the read (the rows already held are dropped with the connection)
      if (rows.length >= h.LIMITS.rows) { rej(h.rowsCapError()); try { conn.cancel(); } catch { /* a connection that cannot cancel is closed by the caller */ } return; }
      rows.push(Object.fromEntries(cols.map(c => [c.metadata.colName, c.value])));
    });
    conn.execSql(req);
  });
  const close = conn => { try { conn.close(); } catch { /* already closed */ } };

  async function listSchemas(cfg) { // -> {schemas, warnings}: the plain-connection notice travels with the list
    const { conn, plain } = await h.open(cfg);
    try { return { schemas: (await run(conn, LIST_SCHEMAS)).map(r => r.name), warnings: plain ? [h.plainWarning(cfg)] : [] }; } catch (e) { throw h.redact(plain ? h.tagPlain(e, cfg) : e, cfg.password); } finally { close(conn); }
  }

  async function introspect(cfg) {
    const { conn, plain } = await h.open(cfg);
    try {
      const list = cfg.schemas && cfg.schemas.length > 1 ? cfg.schemas : [cfg.schema], multi = list.length > 1, IN = `s.name IN (${PARAMS(list.length)})`;
      const params = Object.fromEntries(list.map((x, i) => [`s${i}`, x]));
      const Q = sql => run(conn, sql, params), warnings = plain ? [h.plainWarning(cfg)] : [], byOid = new Map();
      const unread = (t, text, index) => (t.unread || (t.unread = [])).push({ text, ...(index ? { index } : {}) });
      const q = t => (multi ? `${t.schema}.` : '') + t.name; // the name a note uses: owner-qualified when several schemas are read
      const probe = (await run(conn, "SELECT HAS_PERMS_BY_NAME(DB_NAME(), 'DATABASE', 'VIEW DEFINITION') AS v, CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(32)) AS ver"))[0]; // (one round trip: the permission and the server's version)
      warnings.unshift(...h.versionNotice('sqlserver', probe.ver));
      if (!probe.v) warnings.push('This login has no VIEW DEFINITION permission: SQL Server shows it only the objects it can see, so tables, columns, keys or views may be missing here, and the text of a view cannot be read.');

      const rels = await Q(`SELECT TOP (${h.LIMITS.tables + 1}) t.object_id AS oid, t.name, s.name AS [schema], t.is_memory_optimized AS mem, t.temporal_type AS temporal, hs.name AS hschema, h.name AS hname, CAST(ep.value AS nvarchar(max)) AS comment
        FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id LEFT JOIN sys.tables h ON h.object_id = t.history_table_id LEFT JOIN sys.schemas hs ON hs.schema_id = h.schema_id
        LEFT JOIN sys.extended_properties ep ON ep.class = 1 AND ep.major_id = t.object_id AND ep.minor_id = 0 AND ep.name = 'MS_Description'
        WHERE t.is_ms_shipped = 0 AND t.temporal_type <> 1 AND ${IN} ORDER BY s.name, t.name`);
      if (rels.length > h.LIMITS.tables) throw h.tablesCapError();
      if (!rels.length) warnings.push(`No tables found in schema ${list.map(x => `"${x}"`).join(', ')}.`);
      let temporal = 0;
      for (const r of rels) {
        const t = { name: r.name, ...(multi ? { schema: r.schema } : {}), comment: r.comment || undefined, columns: [], pk: [], uniques: [], fks: [], indexes: [] };
        if (r.temporal === 2) { temporal++; unread(t, `system-versioned temporal table (history table ${r.hschema}.${r.hname})`); }
        if (r.mem) { warnings.push(`Table ${q(t)} is memory-optimized: imported as a plain table.`); unread(t, 'memory-optimized table'); }
        byOid.set(r.oid, t);
      }

      for (const c of await Q(`SELECT c.object_id AS oid, c.name, ty.name AS tname, ty.is_user_defined AS udt, ts.name AS tschema, bt.name AS bname, c.max_length AS len, c.precision AS prec, c.scale AS sc, c.is_nullable AS nullable,
          c.is_identity AS ident, CAST(ic.seed_value AS nvarchar(40)) AS seed, CAST(ic.increment_value AS nvarchar(40)) AS inc, c.is_computed AS computed, cc.definition AS cdef, cc.is_persisted AS persisted,
          dc.definition AS def, CAST(ep.value AS nvarchar(max)) AS comment
        FROM sys.columns c JOIN sys.tables t ON t.object_id = c.object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
        JOIN sys.types ty ON ty.user_type_id = c.user_type_id JOIN sys.schemas ts ON ts.schema_id = ty.schema_id LEFT JOIN sys.types bt ON bt.user_type_id = ty.system_type_id AND ty.is_user_defined = 1
        LEFT JOIN sys.identity_columns ic ON ic.object_id = c.object_id AND ic.column_id = c.column_id LEFT JOIN sys.computed_columns cc ON cc.object_id = c.object_id AND cc.column_id = c.column_id
        LEFT JOIN sys.default_constraints dc ON dc.parent_object_id = c.object_id AND dc.parent_column_id = c.column_id
        LEFT JOIN sys.extended_properties ep ON ep.class = 1 AND ep.major_id = c.object_id AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'
        WHERE t.is_ms_shipped = 0 AND t.temporal_type <> 1 AND ${IN} ORDER BY c.object_id, c.column_id`)) {
        const t = byOid.get(c.oid); if (!t) continue;
        let type;
        if (c.udt) { type = c.tschema === 'dbo' ? c.tname : `${c.tschema}.${c.tname}`; warnings.push(`Column ${q(t)}.${c.name}: type ${type}${c.bname ? ` (based on ${typeText(c.bname, c)})` : ''} is kept by name; its definition is not imported.`); } else type = typeText(c.tname, c);
        if (c.computed) { warnings.push(`Computed column ${q(t)}.${c.name}: imported as a plain column.`); unread(t, `computed column ${c.name}${c.persisted ? ' (PERSISTED)' : ''}: ${clip(c.cdef)}`); }
        if (c.ident && (c.seed !== '1' || c.inc !== '1')) { warnings.push(`Column ${q(t)}.${c.name}: IDENTITY(${c.seed},${c.inc}) seed and increment not imported.`); unread(t, `IDENTITY(${c.seed},${c.inc}) of column ${c.name}`); }
        t.columns.push({ name: c.name, type, nullable: !!c.nullable, ai: !!c.ident, def: c.def === null || c.def === undefined ? undefined : defaultText(c.def), comment: c.comment || undefined });
      }

      const groups = new Map();
      for (const x of await Q(`SELECT i.object_id AS oid, i.index_id AS iid, i.name, i.type AS kind, i.is_unique AS [unique], i.is_primary_key AS pk, i.is_unique_constraint AS uqc, i.has_filter AS filtered, i.is_disabled AS disabled,
          ic.is_included_column AS incl, ic.is_descending_key AS dir, c.name AS col
        FROM sys.indexes i JOIN sys.tables t ON t.object_id = i.object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
        LEFT JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id LEFT JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        WHERE i.type > 0 AND i.is_hypothetical = 0 AND t.is_ms_shipped = 0 AND ${IN} ORDER BY i.object_id, i.index_id, ic.is_included_column, ic.key_ordinal, ic.index_column_id`)) {
        const key = `${x.oid}:${x.iid}`;
        if (!groups.has(key)) groups.set(key, { ...x, keys: [], dirs: [], incl: false });
        const g = groups.get(key);
        if (x.col !== null && x.col !== undefined) { if (x.incl) g.incl = true; else { g.keys.push(x.col); g.dirs.push(!!x.dir); } }
      }
      for (const g of groups.values()) {
        const t = byOid.get(g.oid); if (!t) continue;
        const desc = g.dirs.some(Boolean);
        if (g.pk || g.uqc) {
          if (desc) warnings.push(`${g.pk ? 'Primary key' : 'Unique constraint'} ${g.name} on ${q(t)}: descending columns not imported.`);
          if (g.pk) { t.pk = g.keys; t.pkName = g.name; } else t.uniques.push({ name: g.name, cols: g.keys });
          continue;
        }
        const why = { 3: 'XML', 4: 'spatial', 5: 'columnstore', 6: 'columnstore', 7: 'hash' }[g.kind] || (g.filtered ? 'filtered' : g.incl ? 'included columns' : desc ? 'descending' : '');
        if (why) { warnings.push(`Index ${g.name} on ${q(t)} (${why}) is not imported.`); unread(t, `index ${g.name} (${why})`, g.name); continue; }
        if (g.disabled) warnings.push(`Index ${g.name} on ${q(t)}: DISABLED not imported.`); // (read as an enabled index)
        t.indexes.push({ name: g.name, cols: g.keys, unique: !!g.unique });
      }

      const fks = new Map();
      for (const f of await Q(`SELECT f.object_id AS fid, f.parent_object_id AS oid, f.name, f.delete_referential_action_desc AS d, f.update_referential_action_desc AS u, f.is_disabled AS disabled, f.is_not_trusted AS untrusted, f.is_not_for_replication AS nfr,
          f.referenced_object_id AS refoid, rs.name AS refschema, rt.name AS reftable, pc.name AS col, rc.name AS refcol
        FROM sys.foreign_keys f JOIN sys.foreign_key_columns fc ON fc.constraint_object_id = f.object_id JOIN sys.tables t ON t.object_id = f.parent_object_id JOIN sys.schemas s ON s.schema_id = t.schema_id
        JOIN sys.columns pc ON pc.object_id = fc.parent_object_id AND pc.column_id = fc.parent_column_id JOIN sys.tables rt ON rt.object_id = f.referenced_object_id JOIN sys.schemas rs ON rs.schema_id = rt.schema_id
        JOIN sys.columns rc ON rc.object_id = fc.referenced_object_id AND rc.column_id = fc.referenced_column_id
        WHERE ${IN} ORDER BY f.object_id, fc.constraint_column_id`)) {
        if (!fks.has(f.fid)) fks.set(f.fid, { ...f, cols: [], refCols: [] });
        const g = fks.get(f.fid); g.cols.push(f.col); g.refCols.push(f.refcol);
      }
      for (const g of fks.values()) {
        const t = byOid.get(g.oid), ref = byOid.get(g.refoid); if (!t) continue;
        if (!ref) { warnings.push(`Foreign key ${g.name} on ${q(t)}(${g.cols}) references ${g.refschema}.${g.reftable}, which is not in ${multi ? 'the selected schemas' : 'this schema'}; skipped.${multi ? '' : ' Select both schemas on the first page to keep it.'}`); continue; }
        const lost = [g.disabled && 'DISABLED', !g.disabled && g.untrusted && 'NOT TRUSTED', g.nfr && 'NOT FOR REPLICATION'].filter(Boolean);
        if (lost.length) warnings.push(`Foreign key ${g.name} on ${q(t)}: ${lost.join(', ')} not imported (the relationship is imported as an enabled, trusted key).`);
        t.fks.push({ name: g.name, cols: g.cols, refTable: ref.name, ...(multi ? { refSchema: ref.schema } : {}), refCols: g.refCols, ...h.riActions(h.riWord(String(g.d).replace(/_/g, ' ')), h.riWord(String(g.u).replace(/_/g, ' '))) });
      }

      // What belongs to a table and is not read stays on it (`unread`, with its text); the counts are in the warnings, like the other importers.
      const checks = await Q(`SELECT k.parent_object_id AS oid, k.name, k.definition AS body FROM sys.check_constraints k JOIN sys.tables t ON t.object_id = k.parent_object_id JOIN sys.schemas s ON s.schema_id = t.schema_id WHERE t.is_ms_shipped = 0 AND ${IN} ORDER BY 1, 2`);
      const triggers = await Q(`SELECT tr.parent_id AS oid, tr.name, m.definition AS body FROM sys.triggers tr JOIN sys.tables t ON t.object_id = tr.parent_id JOIN sys.schemas s ON s.schema_id = t.schema_id LEFT JOIN sys.sql_modules m ON m.object_id = tr.object_id
        WHERE tr.parent_class = 1 AND tr.is_ms_shipped = 0 AND t.is_ms_shipped = 0 AND ${IN} ORDER BY 1, 2`);
      const parts = (await Q(`SELECT i.object_id AS oid, count(p.partition_number) AS n FROM sys.indexes i JOIN sys.data_spaces ds ON ds.data_space_id = i.data_space_id AND ds.type = 'PS'
        JOIN sys.partitions p ON p.object_id = i.object_id AND p.index_id = i.index_id JOIN sys.tables t ON t.object_id = i.object_id JOIN sys.schemas s ON s.schema_id = t.schema_id WHERE i.index_id IN (0, 1) AND ${IN} GROUP BY i.object_id`)).filter(r => byOid.has(r.oid));
      for (const r of checks) if (byOid.has(r.oid)) unread(byOid.get(r.oid), `CHECK constraint ${r.name}: ${clip(r.body)}`);
      for (const r of triggers) if (byOid.has(r.oid)) unread(byOid.get(r.oid), `trigger ${r.name}: ${r.body ? clip(r.body) : '(text not readable)'}`);
      for (const r of parts) unread(byOid.get(r.oid), `partitioning (${r.n} partition(s))`);
      const gone = Object.fromEntries((await Q(`SELECT 'routine' AS k, count(*) AS n FROM sys.objects o JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE o.is_ms_shipped = 0 AND o.type IN ('P', 'PC', 'FN', 'FS', 'FT', 'IF', 'TF') AND ${IN}
        UNION ALL SELECT 'sequence', count(*) FROM sys.sequences q JOIN sys.schemas s ON s.schema_id = q.schema_id WHERE ${IN}
        UNION ALL SELECT 'synonym', count(*) FROM sys.synonyms y JOIN sys.schemas s ON s.schema_id = y.schema_id WHERE ${IN}`)).map(r => [r.k, Number(r.n)]));
      const own = rs => rs.filter(r => byOid.has(r.oid)).length;
      warnings.push(...h.skipped(own(checks), 'CHECK constraint(s) (SQL Server rewrites their text)'), ...h.skipped(own(triggers), 'trigger(s)'), ...h.skipped(gone.routine, 'stored procedure(s)/function(s)'),
        ...h.skipped(gone.sequence, 'sequence(s)'), ...h.skipped(gone.synonym, 'synonym(s)'),
        ...(temporal ? [`${temporal} system-versioned temporal table(s) are imported as plain tables; the versioning and the history table are not imported.`] : []),
        ...(parts.length ? [`${parts.length} partitioned table(s) are imported as plain tables; their partitioning and ${parts.reduce((s, r) => s + Number(r.n), 0)} partition(s) are not imported.`] : []));

      const views = [];
      for (const v of await Q(`SELECT v.name, s.name AS [schema], m.definition AS body, ISNULL(OBJECTPROPERTY(v.object_id, 'IsEncrypted'), 0) AS encrypted FROM sys.views v JOIN sys.schemas s ON s.schema_id = v.schema_id LEFT JOIN sys.sql_modules m ON m.object_id = v.object_id
        WHERE v.is_ms_shipped = 0 AND ${IN} ORDER BY s.name, v.name`)) {
        const label = multi ? `${v.schema}.${v.name}` : v.name;
        if (v.body === null || v.body === undefined) { warnings.push(`View ${label}: ${v.encrypted ? 'its definition is encrypted' : 'its definition is not readable (VIEW DEFINITION is needed)'}; skipped.`); continue; }
        const m = VIEW_HEAD.exec(v.body);
        if (m && m[1].trim()) views.push({ name: v.name, ...(multi ? { schema: v.schema } : {}), sql: m[1].trim() }); else warnings.push(`View ${label}: could not read its definition; skipped.`);
      }
      return { schema: { tables: [...byOid.values()], views, has: { names: true, comments: true, checks: false } }, warnings };
    } catch (e) { throw h.redact(plain ? h.tagPlain(e, cfg) : e, cfg.password); } finally { close(conn); }
  }
  return { introspect, listSchemas };
};
