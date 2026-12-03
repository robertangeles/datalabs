// Oracle catalog reader (oracledb thin mode, through db.js). `h` is db.js's kit: h.open(cfg) -> {conn, plain}, h.plainWarning(cfg), h.redact(e, password), h.skipped, h.riWord, h.riActions.
// READ-ONLY: the first statement of every session is SET TRANSACTION READ ONLY (one consistent snapshot, and the server refuses any write), then only SELECTs from ALL_* views with `owner IN (:s0, ...)`.
// introspect(cfg, opts) -> {schema, warnings} (the neutral schema documented in reverse.js); listSchemas(cfg) -> {schemas: [name], warnings} (the plain-connection notice). Caps (db.js LIMITS): maxRows = LIMITS.rows + 1 per query, at most LIMITS.tables tables. Names are exactly as the catalog holds them (quoted mixed case included).
// LONG columns (DATA_DEFAULT, SEARCH_CONDITION, TEXT, COLUMN_EXPRESSION) are selected as they are (thin mode returns them as strings) and are only ever filtered in JS: SQL cannot use them in a WHERE.
module.exports = h => {
  const quote = n => (/^[A-Z][A-Z0-9_$#]*$/.test(n) ? n : `"${n.replace(/"/g, '""')}"`);
  const key = (...p) => p.join('\0'), str = v => (typeof v === 'string' ? v.trim() : '');
  const push = (m, k, v) => { (m.get(k) || m.set(k, []).get(k)).push(v); };
  // physical type text as the DDL would write it
  const typeText = c => {
    const t = c.DATA_TYPE, p = c.DATA_PRECISION, s = c.DATA_SCALE;
    if (c.DATA_TYPE_OWNER && c.DATA_TYPE_OWNER !== 'SYS') return `${quote(c.DATA_TYPE_OWNER)}.${quote(t)}`;
    if (t === 'NUMBER') return p == null ? (s == null ? 'NUMBER' : `NUMBER(*,${s})`) : `NUMBER(${p},${s == null ? 0 : s})`;
    if (t === 'FLOAT') return p == null || p === 126 ? 'FLOAT' : `FLOAT(${p})`;
    if (t === 'VARCHAR2' || t === 'CHAR') return c.CHAR_USED === 'C' ? `${t}(${c.CHAR_LENGTH} CHAR)` : `${t}(${c.DATA_LENGTH})`;
    if (t === 'NVARCHAR2' || t === 'NCHAR') return `${t}(${c.CHAR_LENGTH})`;
    if (t === 'RAW' || t === 'UROWID') return `${t}(${c.DATA_LENGTH})`;
    return t; // DATE, CLOB, TIMESTAMP(6) [WITH TIME ZONE], INTERVAL DAY(2) TO SECOND(6), BINARY_DOUBLE ... already carry their precision in DATA_TYPE
  };
  // what a constraint carries that the model cannot hold (the constraint itself is imported as enforced and immediate)
  const lost = k => [k.DEFERRABLE === 'DEFERRABLE' && `DEFERRABLE${k.DEFERRED === 'DEFERRED' ? ' INITIALLY DEFERRED' : ''}`, k.STATUS === 'DISABLED' && 'DISABLE', k.VALIDATED === 'NOT VALIDATED' && 'NOVALIDATE'].filter(Boolean).join(' ');
  const NOT_NULL = /^\s*("(?:[^"]|"")+"|\w+)\s+IS\s+NOT\s+NULL\s*$/i; // the system-generated check behind a NOT NULL column: already the column's flag
  const PLAIN_COL = /^\s*"(?:[^"]|"")+"\s*$/; // an index expression that is only a column (what a DESC column looks like)

  // One read-only session: SET TRANSACTION READ ONLY first, then fn(run). Every driver error passes through redact (the password never leaves), and the connection is always closed.
  async function session(cfg, fn) {
    const { conn, plain } = await h.open(cfg);
    try {
      conn.callTimeout = 30000; conn.module = 'archos-datalabs';
      await conn.execute('SET TRANSACTION READ ONLY');
      const OBJ = require('oracledb').OUT_FORMAT_OBJECT;
      return await fn(async (sql, binds = {}) => { // maxRows: one row more than the cap, so a result that reaches it is known to be cut (oracledb's own default is unlimited)
        const rows = (await conn.execute(sql, binds, { outFormat: OBJ, maxRows: h.LIMITS.rows + 1 })).rows;
        if (rows.length > h.LIMITS.rows) throw h.rowsCapError();
        return rows;
      }, plain, conn.oracleServerVersionString); // (the driver knows the server's version from the connect: no round trip)
    } catch (e) { throw h.redact(plain ? h.tagPlain(e, cfg) : e, cfg.password); } finally { await conn.close().catch(() => {}); }
  }

  async function listSchemas(cfg) { // -> {schemas, warnings}: the plain-connection notice travels with the list
    return session(cfg, async (run, plain) => ({ schemas: (await run("SELECT USERNAME FROM ALL_USERS WHERE ORACLE_MAINTAINED = 'N' ORDER BY USERNAME")).map(r => r.USERNAME), warnings: plain ? [h.plainWarning(cfg)] : [] }));
  }

  async function introspect(cfg, opts = {}) {
    return session(cfg, async (run, plain, version) => {
      const given = opts.schemas || cfg.schemas;
      const list = given && given.length ? [...new Set(given)] : [cfg.schema || (await run("SELECT SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS S FROM DUAL"))[0].S], multi = list.length > 1;
      const binds = Object.fromEntries(list.map((s, i) => ['s' + i, s])), IN = col => `${col} IN (${list.map((_, i) => ':s' + i).join(', ')})`;
      const q = (cols, from, owner, extra = '') => run(`SELECT ${cols} FROM ${from} WHERE ${IN(owner)}${extra}`, binds);
      const warnings = [...h.versionNotice('oracle', version), ...(plain ? [h.plainWarning(cfg)] : [])], L =t => (multi ? `${t.schema}.${t.name}` : t.name), q2 = (o, n) => (multi ? `${o}.${n}` : n);

      // ---- tables: what is not an ordinary table is counted per class and left out
      const mviews = new Set((await q('OWNER, MVIEW_NAME', 'ALL_MVIEWS', 'OWNER')).map(r => key(r.OWNER, r.MVIEW_NAME)));
      const CLASS = [['recycle-bin table(s)', r => r.TABLE_NAME.startsWith('BIN$')], ['materialized view(s)', r => mviews.has(key(r.OWNER, r.TABLE_NAME))], ['nested table(s)', r => r.NESTED === 'YES'], ['temporary table(s)', r => r.TEMPORARY === 'Y'],
        ['index-organized table(s)', r => !!r.IOT_TYPE], ['partitioned table(s)', r => r.PARTITIONED === 'YES'], ['table(s) holding a domain index (Oracle Text and the like)', r => r.SECONDARY === 'Y']];
      const out = new Map(CLASS.map(([w]) => [w, 0])), byName = new Map();
      const trows = await q('OWNER, TABLE_NAME, NESTED, TEMPORARY, IOT_TYPE, PARTITIONED, SECONDARY', 'ALL_TABLES', 'OWNER', ' ORDER BY OWNER, TABLE_NAME');
      if (trows.length > h.LIMITS.tables) throw h.tablesCapError();
      for (const r of trows) {
        const c = CLASS.find(([, test]) => test(r));
        if (c) out.set(c[0], out.get(c[0]) + 1);
        else byName.set(key(r.OWNER, r.TABLE_NAME), { name: r.TABLE_NAME, ...(multi ? { schema: r.OWNER } : {}), columns: [], pk: [], uniques: [], fks: [], indexes: [], checks: [], unread: [], cols: new Set() });
      }
      if (!byName.size) warnings.push(`No tables found in schema ${list.map(x => `"${x}"`).join(', ')} (a login sees only the objects it has privileges on${list.some(x => x !== x.toUpperCase()) ? '; names are case-sensitive and an unquoted one is stored in upper case' : ''}).`);
      for (const [w, n] of out) warnings.push(...h.skipped(n, w));
      const tab = (owner, name) => byName.get(key(owner, name));
      for (const r of await q('OWNER, TABLE_NAME, COMMENTS', 'ALL_TAB_COMMENTS', 'OWNER', " AND TABLE_TYPE = 'TABLE' AND COMMENTS IS NOT NULL")) { const t = tab(r.OWNER, r.TABLE_NAME); if (t) t.comment = r.COMMENTS; }
      const colComment = new Map((await q('OWNER, TABLE_NAME, COLUMN_NAME, COMMENTS', 'ALL_COL_COMMENTS', 'OWNER', ' AND COMMENTS IS NOT NULL')).map(r => [key(r.OWNER, r.TABLE_NAME, r.COLUMN_NAME), r.COMMENTS]));

      // ---- columns, identity, defaults
      const ident = new Map(), identSeq = new Set();
      for (const r of await q('OWNER, TABLE_NAME, COLUMN_NAME, GENERATION_TYPE, SEQUENCE_NAME', 'ALL_TAB_IDENTITY_COLS', 'OWNER')) { ident.set(key(r.OWNER, r.TABLE_NAME, r.COLUMN_NAME), r.GENERATION_TYPE); identSeq.add(key(r.OWNER, r.SEQUENCE_NAME)); }
      for (const c of await q('OWNER, TABLE_NAME, COLUMN_NAME, DATA_TYPE, DATA_TYPE_OWNER, DATA_LENGTH, DATA_PRECISION, DATA_SCALE, CHAR_LENGTH, CHAR_USED, NULLABLE, DATA_DEFAULT, VIRTUAL_COLUMN, HIDDEN_COLUMN, USER_GENERATED, DEFAULT_ON_NULL',
        'ALL_TAB_COLS', 'OWNER', ' ORDER BY OWNER, TABLE_NAME, INTERNAL_COLUMN_ID')) {
        const t = tab(c.OWNER, c.TABLE_NAME); if (!t) continue; // (a view's column, or a table left out)
        if (c.HIDDEN_COLUMN === 'YES' && c.USER_GENERATED === 'NO') continue; // the system column behind a function-based index; the index is reported
        const gen = ident.get(key(c.OWNER, c.TABLE_NAME, c.COLUMN_NAME)), dflt = str(c.DATA_DEFAULT), on = `${L(t)}.${c.COLUMN_NAME}`;
        if (c.VIRTUAL_COLUMN === 'YES') { warnings.push(`Generated column ${on}: imported as a plain column.`); t.unread.push({ text: `generated column ${c.COLUMN_NAME} (its expression)` }); }
        if (c.HIDDEN_COLUMN === 'YES') { warnings.push(`Invisible column ${on}: imported as a visible column.`); t.unread.push({ text: `column ${c.COLUMN_NAME} is INVISIBLE` }); }
        if (gen && gen !== 'ALWAYS') { const w = `GENERATED BY DEFAULT${c.DEFAULT_ON_NULL === 'YES' ? ' ON NULL' : ''} AS IDENTITY`; warnings.push(`Column ${on}: ${w} not imported as such (imported as a plain column).`); t.unread.push({ text: `identity column ${c.COLUMN_NAME} (${w})` }); }
        const def = gen || c.VIRTUAL_COLUMN === 'YES' || !dflt || /^NULL$/i.test(dflt) ? undefined : dflt; // an identity column's default is its own sequence; a generated column's is its expression
        if (def && c.DEFAULT_ON_NULL === 'YES') warnings.push(`Column ${on}: DEFAULT ON NULL not imported (imported as a plain default).`);
        t.cols.add(c.COLUMN_NAME);
        t.columns.push({ name: c.COLUMN_NAME, type: typeText(c), nullable: c.NULLABLE !== 'N', ai: gen === 'ALWAYS', def, comment: colComment.get(key(c.OWNER, c.TABLE_NAME, c.COLUMN_NAME)) || undefined });
      }

      // ---- constraints
      const consCols = new Map();
      for (const r of await q('OWNER, CONSTRAINT_NAME, COLUMN_NAME, POSITION', 'ALL_CONS_COLUMNS', 'OWNER', ' ORDER BY OWNER, CONSTRAINT_NAME, POSITION')) push(consCols, key(r.OWNER, r.CONSTRAINT_NAME), r.COLUMN_NAME);
      const backing = new Set(); // the indexes that exist because of a primary key or unique constraint: one fact, not two
      for (const k of await run(`SELECT c.OWNER, c.CONSTRAINT_NAME, c.CONSTRAINT_TYPE, c.TABLE_NAME, c.R_OWNER, c.R_CONSTRAINT_NAME, r.TABLE_NAME AS R_TABLE, c.DELETE_RULE, c.STATUS, c.DEFERRABLE, c.DEFERRED, c.VALIDATED, c.INDEX_OWNER, c.INDEX_NAME
        FROM ALL_CONSTRAINTS c LEFT JOIN ALL_CONSTRAINTS r ON r.OWNER = c.R_OWNER AND r.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME WHERE ${IN('c.OWNER')} AND c.CONSTRAINT_TYPE IN ('P', 'U', 'R') ORDER BY c.OWNER, c.CONSTRAINT_NAME`, binds)) {
        const t = tab(k.OWNER, k.TABLE_NAME); if (!t) continue; // (a view's, or a table left out)
        if (k.INDEX_NAME) backing.add(key(k.INDEX_OWNER || k.OWNER, k.INDEX_NAME));
        const cols = consCols.get(key(k.OWNER, k.CONSTRAINT_NAME)) || [], what = k.CONSTRAINT_TYPE === 'P' ? 'Primary key' : k.CONSTRAINT_TYPE === 'U' ? 'Unique constraint' : 'Foreign key', nm = `${what} ${k.CONSTRAINT_NAME} on ${L(t)}`;
        if (!cols.length || !cols.every(c => t.cols.has(c))) { warnings.push(`${nm}: it uses a column that is not imported; skipped.`); continue; }
        const l = lost(k);
        if (k.CONSTRAINT_TYPE === 'R') {
          const ref = tab(k.R_OWNER, k.R_TABLE), inList = list.includes(k.R_OWNER);
          if (!ref) { warnings.push(`${nm}(${cols}) references ${k.R_OWNER}.${k.R_TABLE}, which is not ${inList ? 'imported' : multi ? 'in the selected schemas' : 'in this schema'}; skipped.${inList || multi ? '' : ' Select both schemas on the first page to keep it.'}`); continue; }
          t.fks.push({ name: k.CONSTRAINT_NAME, cols, refTable: ref.name, ...(multi ? { refSchema: ref.schema } : {}), refCols: consCols.get(key(k.R_OWNER, k.R_CONSTRAINT_NAME)) || [], ...h.riActions(h.riWord(k.DELETE_RULE)) }); // (Oracle has no ON UPDATE)
          if (l) warnings.push(`${nm}: ${l} not imported (the relationship is imported as an enforced, immediate key).`);
        } else {
          if (k.CONSTRAINT_TYPE === 'P') { t.pk = cols; t.pkName = k.CONSTRAINT_NAME; } else t.uniques.push({ name: k.CONSTRAINT_NAME, cols });
          if (l) warnings.push(`${nm}: ${l} not imported.`);
        }
      }
      for (const k of await q('OWNER, CONSTRAINT_NAME, TABLE_NAME, SEARCH_CONDITION, STATUS, DEFERRABLE, DEFERRED, VALIDATED', 'ALL_CONSTRAINTS', 'OWNER', " AND CONSTRAINT_TYPE = 'C' ORDER BY OWNER, CONSTRAINT_NAME")) {
        const t = tab(k.OWNER, k.TABLE_NAME), x = t && str(k.SEARCH_CONDITION); if (!t || !x || NOT_NULL.test(x)) continue;
        t.checks.push({ name: k.CONSTRAINT_NAME, x });
        const l = lost(k); if (l) warnings.push(`CHECK constraint ${k.CONSTRAINT_NAME} on ${L(t)}: ${l} not imported.`);
      }

      // ---- indexes: a plain B-tree index on columns only is imported; everything else is named as not imported (its name stays taken, so a script cannot create another of that name)
      const icols = new Map(), iexpr = new Map();
      for (const r of await q('INDEX_OWNER, INDEX_NAME, COLUMN_NAME, DESCEND', 'ALL_IND_COLUMNS', 'TABLE_OWNER', ' ORDER BY INDEX_OWNER, INDEX_NAME, COLUMN_POSITION')) push(icols, key(r.INDEX_OWNER, r.INDEX_NAME), r);
      for (const r of await q('INDEX_OWNER, INDEX_NAME, COLUMN_EXPRESSION', 'ALL_IND_EXPRESSIONS', 'TABLE_OWNER', ' ORDER BY INDEX_OWNER, INDEX_NAME, COLUMN_POSITION')) push(iexpr, key(r.INDEX_OWNER, r.INDEX_NAME), str(r.COLUMN_EXPRESSION));
      for (const i of await q('OWNER, INDEX_NAME, TABLE_OWNER, TABLE_NAME, INDEX_TYPE, UNIQUENESS, VISIBILITY', 'ALL_INDEXES', 'TABLE_OWNER', ' ORDER BY TABLE_OWNER, INDEX_NAME')) {
        const t = tab(i.TABLE_OWNER, i.TABLE_NAME);
        if (!t || i.INDEX_NAME.startsWith('BIN$') || ['LOB', 'IOT - TOP'].includes(i.INDEX_TYPE) || backing.has(key(i.OWNER, i.INDEX_NAME))) continue;
        const cs = icols.get(key(i.OWNER, i.INDEX_NAME)) || [], ex = iexpr.get(key(i.OWNER, i.INDEX_NAME)) || [];
        const cls = /^BITMAP/.test(i.INDEX_TYPE) ? 'bitmap' : ex.some(x => !PLAIN_COL.test(x)) ? 'function-based' : ex.length || cs.some(c => c.DESCEND === 'DESC') ? 'descending' : i.INDEX_TYPE === 'NORMAL' ? '' : i.INDEX_TYPE.toLowerCase();
        if (cls || !cs.length || !cs.every(c => t.cols.has(c.COLUMN_NAME))) { warnings.push(`Index ${i.INDEX_NAME} on ${L(t)} (${cls || 'it uses a column that is not imported'}) is not imported.`); t.unread.push({ text: `index ${i.INDEX_NAME} (${cls || 'unreadable'})`, index: i.INDEX_NAME }); continue; }
        if (i.VISIBILITY === 'INVISIBLE') warnings.push(`Index ${i.INDEX_NAME} on ${L(t)}: INVISIBLE not imported.`);
        t.indexes.push({ name: i.INDEX_NAME, cols: cs.map(c => c.COLUMN_NAME), unique: i.UNIQUENESS === 'UNIQUE' });
      }

      // ---- views: TEXT is the body; what each reads comes from the dependency catalog, not from the text
      const vrows = await q('OWNER, VIEW_NAME, TEXT', 'ALL_VIEWS', 'OWNER', ' ORDER BY OWNER, VIEW_NAME'), reads = new Map();
      const known = new Set([...byName.values()].map(t => q2(t.schema, t.name)).concat(vrows.map(v => q2(v.OWNER, v.VIEW_NAME))));
      for (const r of await q('OWNER, NAME, REFERENCED_OWNER, REFERENCED_NAME', 'ALL_DEPENDENCIES', 'OWNER', " AND TYPE = 'VIEW' AND REFERENCED_TYPE IN ('TABLE', 'VIEW')")) push(reads, q2(r.OWNER, r.NAME), q2(r.REFERENCED_OWNER, r.REFERENCED_NAME));
      const views = [];
      for (const v of vrows) {
        const sql = str(v.TEXT); if (!sql) { warnings.push(`View ${L({ schema: v.OWNER, name: v.VIEW_NAME })}: its text could not be read; skipped.`); continue; }
        views.push({ name: v.VIEW_NAME, ...(multi ? { schema: v.OWNER } : {}), sql, deps: [...new Set(reads.get(q2(v.OWNER, v.VIEW_NAME)) || [])].filter(n => known.has(n)) });
      }

      // ---- what exists and is not read: sequences (not an identity column's own), triggers
      const seqs = (await q('SEQUENCE_OWNER, SEQUENCE_NAME', 'ALL_SEQUENCES', 'SEQUENCE_OWNER')).filter(s => !identSeq.has(key(s.SEQUENCE_OWNER, s.SEQUENCE_NAME))).length;
      const trigs = await q('OWNER, TRIGGER_NAME, TRIGGER_TYPE, TRIGGERING_EVENT, TABLE_OWNER, TABLE_NAME', 'ALL_TRIGGERS', 'OWNER', ' ORDER BY OWNER, TRIGGER_NAME');
      for (const g of trigs) { const t = tab(g.TABLE_OWNER, g.TABLE_NAME); if (t) t.unread.push({ text: `trigger ${g.TRIGGER_NAME} (${g.TRIGGER_TYPE} ${g.TRIGGERING_EVENT.trim()})` }); }
      warnings.push(...h.skipped(seqs, "sequence(s) (not an identity column's own; a default that reads one is kept as text)"), ...h.skipped(trigs.length, 'trigger(s) (a value a trigger assigns is not a default)'));

      const tables = [...byName.values()].map(({ cols, ...t }) => ({ ...t, comment: t.comment || undefined }));
      return { schema: { tables, views, has: { names: true, comments: true, checks: true } }, warnings }; // checks: true because Oracle keeps a CHECK's text exactly as written (verified: inner whitespace and case survive), unlike PostgreSQL which rewrites it
    });
  }
  return { introspect, listSchemas };
};
