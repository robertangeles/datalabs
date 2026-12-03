// Db2 LUW catalog reader (through db.js). `h` is db.js's kit: h.open(cfg) -> {conn, plain} with conn.rows(sql, params) -> [{COLUMN: value}] (rows capped by db.js) and conn.close(), h.plainWarning(cfg), h.redact(e, password), h.skipped, h.riWord, h.riActions.
// READ-ONLY twice over: every statement is a fixed SELECT over SYSCAT/SYSIBM views that ends in FOR READ ONLY WITH UR (the server reads without locks and refuses a write), and the schema names travel as parameters, never in the text.
// Nothing is committed and no statement but these SELECTs is sent (test/db-db2.test.js checks each one). The login needs only SELECT on the SYSCAT views (PUBLIC has it by default); the catalog shows only what the login may see.
// introspect(cfg, opts) -> {schema, warnings} (the neutral schema documented in reverse.js); listSchemas(cfg) -> {schemas, warnings}. Names are exactly as the catalog holds them (quoted mixed case included).
module.exports = h => {
  const quote = n => (/^[A-Z][A-Z0-9_$#@]*$/.test(n) ? n : `"${n.replace(/"/g, '""')}"`);
  const key = (...p) => p.join('\0'), str = v => (typeof v === 'string' ? v.trim() : '');
  const push = (m, k, v) => { (m.get(k) || m.set(k, []).get(k)).push(v); };
  const RO = ' FOR READ ONLY WITH UR', FREE_TEXT = ['REMARKS', 'DFLT', 'GENTEXT', 'X', 'TEXT']; // the columns whose text is kept exactly as stored (every other string loses the blanks the catalog pads names with: db.js)
  const TEXT = col => `CAST(SUBSTR(${col}, 1, 8000) AS VARCHAR(8000))`; // the CLOB columns of the catalog (a CHECK, a generated column's expression): their first 8000 characters, as a plain string
  // physical type text as the DDL would write it. LENGTH is bytes for CHARACTER/VARCHAR/CLOB/BLOB (STRINGUNITSLENGTH in the unit the column was declared with) and precision for DECIMAL
  const typeText = c => {
    const t = c.TYPENAME, ts = c.TYPESCHEMA, len = Number(c.LENGTH), sc = Number(c.SCALE);
    if (ts && ts !== 'SYSIBM') return `${quote(ts)}.${quote(t)}`; // a user-defined distinct type
    if (t === 'DECIMAL') return `DECIMAL(${len},${sc})`;
    if (t === 'DECFLOAT') return `DECFLOAT(${len === 8 ? 16 : 34})`;
    if (t === 'TIMESTAMP') return `TIMESTAMP(${sc})`;
    if (t === 'CHARACTER' || t === 'VARCHAR') {
      const units = c.TYPESTRINGUNITS === 'CODEUNITS32' ? `${Number(c.STRINGUNITSLENGTH)} CODEUNITS32` : String(len);
      return `${t}(${units})${Number(c.CODEPAGE) === 0 ? ' FOR BIT DATA' : ''}`;
    }
    if (['GRAPHIC', 'VARGRAPHIC', 'CLOB', 'BLOB', 'DBCLOB', 'BINARY', 'VARBINARY'].includes(t)) return `${t}(${len})`;
    return t; // SMALLINT, INTEGER, BIGINT, REAL, DOUBLE, DATE, TIME, BOOLEAN, XML, LONG VARCHAR ...
  };
  const lost = k => (k.ENFORCED === 'N' ? 'NOT ENFORCED' : '');
  const VIEW_NAME = String.raw`(?:"(?:[^"]|"")+"|[^\s."(]+)`;
  const VIEW_HEAD = new RegExp(String.raw`^\s*CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+${VIEW_NAME}(?:\s*\.\s*${VIEW_NAME})?\s*(?:\([^)]*\)\s*)?AS\b([\s\S]*)$`, 'i'); // Db2 keeps the whole CREATE VIEW statement; the model keeps the body
  const RULE = { C: 'cascade', N: 'set null', R: 'restrict' }; // DELETERULE / UPDATERULE: A (no action) is the default and has no clause
  const CLASS = [['materialized query table(s)', r => r.TYPE === 'S'], ['temporary table(s)', r => r.TYPE === 'G'], ['typed or hierarchy table(s)', r => r.TYPE === 'H' || r.TYPE === 'U'], ['nickname(s)', r => r.TYPE === 'N'], ['detached table(s)', r => r.TYPE === 'L'], ['alias(es)', r => r.TYPE === 'A']];

  // One read-only session: fn(run, plain) with run(sql, params) -> rows. Every driver error passes through redact (the password never leaves), and the connection is always closed.
  async function session(cfg, fn) {
    const { conn, plain } = await h.open(cfg);
    try { return await fn((sql, params = []) => conn.rows(sql + RO, params, FREE_TEXT), plain); }
    catch (e) { throw h.redact(plain ? h.tagPlain(e, cfg) : e, cfg.password); } finally { await conn.close().catch(() => {}); }
  }
  const SYSTEM_SCHEMAS = "SCHEMANAME NOT LIKE 'SYS%' AND SCHEMANAME NOT IN ('NULLID', 'SQLJ', 'DB2GSE', 'IBM_RTMON')";

  async function listSchemas(cfg) { // -> {schemas, warnings}: the plain-connection notice travels with the list
    return session(cfg, async (run, plain) => ({ schemas: (await run(`SELECT SCHEMANAME FROM SYSCAT.SCHEMATA WHERE ${SYSTEM_SCHEMAS} ORDER BY SCHEMANAME`)).map(r => r.SCHEMANAME), warnings: plain ? [h.plainWarning(cfg)] : [] }));
  }

  async function introspect(cfg, opts = {}) {
    return session(cfg, async (run, plain) => {
      const given = opts.schemas || cfg.schemas;
      const list = given && given.length ? [...new Set(given)] : [cfg.schema || (await run('SELECT CURRENT SCHEMA AS S FROM SYSIBM.SYSDUMMY1'))[0].S.trim()], multi = list.length > 1;
      const IN = col => `${col} IN (${list.map(() => '?').join(', ')})`, q = (cols, from, owner, extra = '') => run(`SELECT ${cols} FROM ${from} WHERE ${IN(owner)}${extra}`, list);
      let version = ''; try { version = str((await run('SELECT SERVICE_LEVEL AS V FROM SYSIBMADM.ENV_INST_INFO'))[0].V); } catch { /* the view needs SELECT on SYSIBMADM: no version, no note */ }
      const warnings = [...h.versionNotice('db2', version), ...(plain ? [h.plainWarning(cfg)] : [])], L = t => (multi ? `${t.schema}.${t.name}` : t.name), q2 = (o, n) => (multi ? `${o}.${n}` : n);

      // ---- tables: what is not an ordinary table is counted per class and left out
      const out = new Map(CLASS.map(([w]) => [w, 0])), byName = new Map();
      const trows = await q('TABSCHEMA, TABNAME, TYPE, TABLEORG, REMARKS', 'SYSCAT.TABLES', 'TABSCHEMA', " AND TYPE <> 'V' AND TYPE <> 'W' ORDER BY TABSCHEMA, TABNAME");
      if (trows.length > h.LIMITS.tables) throw h.tablesCapError();
      let columnOrganized = 0;
      for (const r of trows) {
        const c = CLASS.find(([, test]) => test(r));
        if (c) { out.set(c[0], out.get(c[0]) + 1); continue; }
        if (r.TABLEORG === 'C') columnOrganized++;
        byName.set(key(r.TABSCHEMA, r.TABNAME), { name: r.TABNAME, ...(multi ? { schema: r.TABSCHEMA } : {}), columns: [], pk: [], uniques: [], fks: [], indexes: [], checks: [], unread: [], cols: new Set(), comment: str(r.REMARKS) || undefined });
      }
      if (!byName.size) warnings.push(`No tables found in schema ${list.map(x => `"${x}"`).join(', ')} (a login sees only the objects it has privileges on${list.some(x => x !== x.toUpperCase()) ? '; names are case-sensitive and an unquoted one is stored in upper case' : ''}).`);
      for (const [w, n] of out) warnings.push(...h.skipped(n, w));
      if (columnOrganized) warnings.push(`${columnOrganized} column-organized table(s) imported as ordinary tables (the organization is not modelled).`);
      const tab = (schema, name) => byName.get(key(schema, name));

      // ---- columns, identity, defaults
      for (const c of await q(`TABSCHEMA, TABNAME, COLNAME, TYPESCHEMA, TYPENAME, LENGTH, SCALE, NULLS, "DEFAULT" AS DFLT, IDENTITY, GENERATED, ${TEXT('TEXT')} AS GENTEXT, REMARKS, CODEPAGE, TYPESTRINGUNITS, STRINGUNITSLENGTH, HIDDEN`,
        'SYSCAT.COLUMNS', 'TABSCHEMA', ' ORDER BY TABSCHEMA, TABNAME, COLNO')) {
        const t = tab(c.TABSCHEMA, c.TABNAME); if (!t) continue; // (a view's column, or a table left out)
        const on = `${L(t)}.${c.COLNAME}`, dflt = str(c.DFLT), identity = c.IDENTITY === 'Y', generated = !identity && str(c.GENERATED) === 'A';
        if (generated) { warnings.push(`Generated column ${on}: imported as a plain column.`); t.unread.push({ text: `generated column ${c.COLNAME} (its expression)` }); }
        if (str(c.HIDDEN)) { warnings.push(`Implicitly hidden column ${on}: imported as a visible column.`); t.unread.push({ text: `column ${c.COLNAME} is IMPLICITLY HIDDEN` }); }
        if (identity && c.GENERATED !== 'A') { warnings.push(`Column ${on}: GENERATED BY DEFAULT AS IDENTITY not imported as such (imported as a plain column).`); t.unread.push({ text: `identity column ${c.COLNAME} (GENERATED BY DEFAULT AS IDENTITY)` }); }
        t.cols.add(c.COLNAME);
        t.columns.push({ name: c.COLNAME, type: typeText(c), nullable: c.NULLS !== 'N', ai: identity && c.GENERATED === 'A', def: identity || generated || !dflt || /^NULL$/i.test(dflt) ? undefined : dflt, comment: str(c.REMARKS) || undefined });
      }

      // ---- constraints: a key's columns come from KEYCOLUSE (a foreign key's own columns, and the parent key's through REFKEYNAME)
      const consCols = new Map();
      for (const r of await q('TABSCHEMA, TABNAME, CONSTNAME, COLNAME, COLSEQ', 'SYSCAT.KEYCOLUSE', 'TABSCHEMA', ' ORDER BY TABSCHEMA, TABNAME, CONSTNAME, COLSEQ')) push(consCols, key(r.TABSCHEMA, r.TABNAME, r.CONSTNAME), r.COLNAME);
      const refs = new Map();
      for (const r of await q('TABSCHEMA, TABNAME, CONSTNAME, REFKEYNAME, REFTABSCHEMA, REFTABNAME, DELETERULE, UPDATERULE', 'SYSCAT.REFERENCES', 'TABSCHEMA')) refs.set(key(r.TABSCHEMA, r.TABNAME, r.CONSTNAME), r);
      const checkNames = new Set();
      for (const k of await q('TABSCHEMA, TABNAME, CONSTNAME, TYPE, ENFORCED', 'SYSCAT.TABCONST', 'TABSCHEMA', " AND TYPE IN ('P', 'U', 'F', 'K') ORDER BY TABSCHEMA, TABNAME, CONSTNAME")) {
        const t = tab(k.TABSCHEMA, k.TABNAME); if (!t) continue; // (a view's, or a table left out)
        if (k.TYPE === 'K') { checkNames.add(key(k.TABSCHEMA, k.TABNAME, k.CONSTNAME)); continue; }
        const cols = consCols.get(key(k.TABSCHEMA, k.TABNAME, k.CONSTNAME)) || [], what = k.TYPE === 'P' ? 'Primary key' : k.TYPE === 'U' ? 'Unique constraint' : 'Foreign key', nm = `${what} ${k.CONSTNAME} on ${L(t)}`;
        if (!cols.length || !cols.every(c => t.cols.has(c))) { warnings.push(`${nm}: it uses a column that is not imported; skipped.`); continue; }
        const l = lost(k);
        if (k.TYPE === 'F') {
          const r = refs.get(key(k.TABSCHEMA, k.TABNAME, k.CONSTNAME)), ref = r && tab(r.REFTABSCHEMA, r.REFTABNAME), inList = r && list.includes(r.REFTABSCHEMA);
          if (!r || !ref) { warnings.push(`${nm}(${cols}) references ${r ? `${r.REFTABSCHEMA}.${r.REFTABNAME}` : 'a table it cannot read'}, which is not ${inList ? 'imported' : multi ? 'in the selected schemas' : 'in this schema'}; skipped.${inList || multi || !r ? '' : ' Select both schemas on the first page to keep it.'}`); continue; }
          const refCols = consCols.get(key(r.REFTABSCHEMA, r.REFTABNAME, r.REFKEYNAME)) || ref.pk; // (the parent key is a constraint; a unique index is the rare other case: then the parent's primary key is the best reading)
          t.fks.push({ name: k.CONSTNAME, cols, refTable: ref.name, ...(multi ? { refSchema: ref.schema } : {}), refCols, ...h.riActions(h.riWord(RULE[r.DELETERULE]), h.riWord(RULE[r.UPDATERULE])) });
          if (l) warnings.push(`${nm}: ${l} not imported (the relationship is imported as an enforced key).`);
        } else {
          if (k.TYPE === 'P') { t.pk = cols; t.pkName = k.CONSTNAME; } else t.uniques.push({ name: k.CONSTNAME, cols });
          if (l) warnings.push(`${nm}: ${l} not imported.`);
        }
      }
      for (const k of await q(`TABSCHEMA, TABNAME, CONSTNAME, ${TEXT('TEXT')} AS X`, 'SYSCAT.CHECKS', 'TABSCHEMA', ' ORDER BY TABSCHEMA, TABNAME, CONSTNAME')) {
        const t = tab(k.TABSCHEMA, k.TABNAME), x = t && str(k.X); if (!t || !x || !checkNames.has(key(k.TABSCHEMA, k.TABNAME, k.CONSTNAME))) continue;
        t.checks.push({ name: k.CONSTNAME, x });
      }

      // ---- indexes: a plain index on columns only is imported; everything else is named as not imported (its name stays taken). The index behind a primary key or unique constraint is the key itself (SYSTEM_REQUIRED).
      const icols = new Map();
      for (const r of await q('INDSCHEMA, INDNAME, COLNAME, COLSEQ, COLORDER', 'SYSCAT.INDEXCOLUSE', 'INDSCHEMA', ' ORDER BY INDSCHEMA, INDNAME, COLSEQ')) push(icols, key(r.INDSCHEMA, r.INDNAME), r);
      for (const i of await q('INDSCHEMA, INDNAME, TABSCHEMA, TABNAME, UNIQUERULE, INDEXTYPE, SYSTEM_REQUIRED', 'SYSCAT.INDEXES', 'TABSCHEMA', ' ORDER BY TABSCHEMA, INDNAME')) {
        const t = tab(i.TABSCHEMA, i.TABNAME);
        if (!t || Number(i.SYSTEM_REQUIRED) > 0) continue;
        const cs = icols.get(key(i.INDSCHEMA, i.INDNAME)) || [];
        const cls = str(i.INDEXTYPE) !== 'REG' ? `${str(i.INDEXTYPE).toLowerCase()} index` : cs.some(c => c.COLORDER === 'I') ? 'with INCLUDE columns' : cs.some(c => c.COLORDER === 'D') ? 'descending' : '';
        if (cls || !cs.length || !cs.every(c => t.cols.has(c.COLNAME))) { warnings.push(`Index ${i.INDNAME} on ${L(t)} (${cls || 'it uses a column that is not imported'}) is not imported.`); t.unread.push({ text: `index ${i.INDNAME} (${cls || 'unreadable'})`, index: i.INDNAME }); continue; }
        t.indexes.push({ name: i.INDNAME, cols: cs.map(c => c.COLNAME), unique: i.UNIQUERULE === 'U' || i.UNIQUERULE === 'P' });
      }

      // ---- views: TEXT is the whole CREATE VIEW statement (the body is kept); what each reads comes from the dependency catalog
      const vrows = await q('VIEWSCHEMA, VIEWNAME, TEXT', 'SYSCAT.VIEWS', 'VIEWSCHEMA', ' ORDER BY VIEWSCHEMA, VIEWNAME'), reads = new Map();
      const known = new Set([...byName.values()].map(t => q2(t.schema, t.name)).concat(vrows.map(v => q2(v.VIEWSCHEMA, v.VIEWNAME))));
      for (const r of await q('TABSCHEMA, TABNAME, BSCHEMA, BNAME', 'SYSCAT.TABDEP', 'TABSCHEMA', " AND DTYPE = 'V' AND BTYPE IN ('T', 'V')")) push(reads, q2(r.TABSCHEMA, r.TABNAME), q2(r.BSCHEMA, r.BNAME));
      const views = [];
      for (const v of vrows) {
        const label = L({ schema: v.VIEWSCHEMA, name: v.VIEWNAME }), m = VIEW_HEAD.exec(str(v.TEXT));
        if (!m || !m[1].trim()) { warnings.push(`View ${label}: its text could not be read; skipped.`); continue; }
        views.push({ name: v.VIEWNAME, ...(multi ? { schema: v.VIEWSCHEMA } : {}), sql: m[1].trim(), deps: [...new Set(reads.get(q2(v.VIEWSCHEMA, v.VIEWNAME)) || [])].filter(n => known.has(n)) });
      }

      // ---- what exists and is not read: sequences (not an identity column's own), triggers
      const seqs = (await q('SEQSCHEMA, SEQNAME', 'SYSCAT.SEQUENCES', 'SEQSCHEMA', " AND SEQTYPE = 'S'")).length;
      const trigs = await q('TRIGSCHEMA, TRIGNAME, TABSCHEMA, TABNAME', 'SYSCAT.TRIGGERS', 'TRIGSCHEMA', ' ORDER BY TRIGSCHEMA, TRIGNAME');
      for (const g of trigs) { const t = tab(g.TABSCHEMA, g.TABNAME); if (t) t.unread.push({ text: `trigger ${g.TRIGNAME}` }); }
      warnings.push(...h.skipped(seqs, 'sequence(s) (a default that reads one is kept as text)'), ...h.skipped(trigs.length, 'trigger(s) (a value a trigger assigns is not a default)'));

      const tables = [...byName.values()].map(({ cols, ...t }) => t);
      return { schema: { tables, views, has: { names: true, comments: true, checks: true } }, warnings }; // checks: true because Db2 keeps a CHECK's text as written
    });
  }
  return { introspect, listSchemas };
};
