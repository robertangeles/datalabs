// SQL DDL text -> neutral schema (see reverse.js). Handles CREATE TABLE / ALTER TABLE ... ADD / CREATE INDEX / CREATE VIEW in the
// postgres, mysql, sqlite, oracle, sqlserver, db2, databricks and snowflake dialects (incl. pg_dump / mysqldump / SSMS-generated scripts). Everything else is skipped and reported, never guessed.
// Unquoted identifiers keep their case, except postgres (folds to lower case) and oracle/db2 (fold to upper case); references always match case-insensitively.

// A file that cannot be read within its time budget fails with this error (parseDDL's third argument), never by freezing the caller.
const budgetError = ms => Object.assign(new Error(`The SQL file is too large or too complex to read within ${Math.round(ms / 1000)} seconds.`), { code: 'DDL_BUDGET' });

function tokenize(src, dialect, budget) {
  const T = [];
  let i = 0, steps = 0;
  const n = src.length, isW = c => /[\p{L}\p{N}_$]/u.test(c);
  while (i < n) {
    if (budget && (++steps & 8191) === 0 && Date.now() > budget.at) throw budgetError(budget.ms);
    let c = src[i], d = src[i + 1];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '-' && d === '-') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { const j = src.indexOf('*/', i + 2); i = j < 0 ? n : j + 2; continue; } // also MySQL /*! ... */
    if (dialect === 'sqlserver' && (c === 'N' || c === 'n') && d === "'") { i++; c = "'"; d = src[i + 1]; } // N'text' is a string; the prefix only picks the character set
    const s = i;
    if (dialect === 'sqlserver' && c === '[') { // [name], with ]] for a closing bracket inside
      let j = i + 1;
      for (; j < n; j++) { if (src[j] === ']') { if (src[j + 1] === ']') { j++; continue; } break; } }
      T.push({ k: 'q', v: src.slice(i + 1, j).split(']]').join(']'), s, e: j + 1 }); i = j + 1; continue;
    }
    if (c === '$' && d === '$' && (dialect === 'databricks' || dialect === 'snowflake')) { // $$ ... $$ (a YAML metric-view body, or a Snowflake string): one raw token
      const j = src.indexOf('$$', i + 2), e = j < 0 ? n : j; T.push({ k: 'r', v: src.slice(i + 2, e), s, e: Math.min(n, e + 2) }); i = Math.min(n, e + 2); continue;
    }
    if (c === "'") { // backslash escapes in MySQL, Databricks and Snowflake; elsewhere a backslash is literal
      let j = i + 1;
      for (; j < n; j++) {
        if (src[j] === '\\' && (dialect === 'mysql' || dialect === 'databricks' || dialect === 'snowflake')) { j++; continue; }
        if (src[j] === "'") { if (src[j + 1] === "'") { j++; continue; } break; }
      }
      T.push({ k: 's', v: src.slice(i + 1, j), s, e: j + 1 }); i = j + 1; continue;
    }
    if (c === '"' || c === '`') {
      let j = i + 1;
      for (; j < n; j++) { if (src[j] === c) { if (src[j + 1] === c) { j++; continue; } break; } }
      T.push({ k: 'q', v: src.slice(i + 1, j).split(c + c).join(c), s, e: j + 1 }); i = j + 1; continue;
    }
    if (c === '$') { // dollar-quoted body (postgres functions)
      const m = /^\$[A-Za-z_]*\$/.exec(src.slice(i, i + 40));
      if (m) { const j = src.indexOf(m[0], i + m[0].length); const e = j < 0 ? n : j + m[0].length; T.push({ k: 's', v: '', s, e }); i = e; continue; }
    }
    if (isW(c)) { let j = i + 1; while (j < n && isW(src[j])) j++; T.push({ k: /^\d/.test(c) ? 'n' : 'w', v: src.slice(i, j), s, e: j }); i = j; continue; }
    T.push({ k: 'p', v: c, s, e: i + 1 }); i++;
  }
  return T;
}

function splitStatements(src, dialect, budget) {
  const T = tokenize(src, dialect, budget), out = [];
  // Is token t alone on its line (apart from `after`)? Batch separators (GO, /) only count that way.
  // Tokens come in order, so line starts are found incrementally (each newline is looked for once) and a token that follows another one on the same line is known without looking at the text:
  // a script on one huge line costs no more than the same script on many lines (looking back for the line start from every token made it quadratic).
  let ls = 0, nl = src.indexOf('\n');
  const lineStart = t => { while (nl >= 0 && nl < t.s) { ls = nl + 1; nl = src.indexOf('\n', ls); } return ls; };
  const lineEnd = t => { if (nl < 0) return src.length; if (nl >= t.e) return nl; const j = src.indexOf('\n', t.e); return j < 0 ? src.length : j; };
  const first = (t, prev) => { const b = lineStart(t); return (!prev || prev.e <= b) && /^\s*$/.test(src.slice(b, t.s)); };
  const alone = (t, prev, after) => first(t, prev) && after.test(src.slice(t.e, lineEnd(t)));
  let cur = [], depth = 0;
  const flush = () => { if (cur.length) out.push(cur); cur = []; };
  for (let i = 0; i < T.length; i++) {
    const t = T[i], word = t.k === 'w' ? t.v.toUpperCase() : '';
    if (t.k === 'p' && t.v === '(') depth++;
    if (t.k === 'p' && t.v === ')') depth = Math.max(0, depth - 1);
    if (t.k === 'p' && t.v === ';' && depth === 0) { flush(); continue; }
    if (depth === 0 && dialect === 'sqlserver') {
      if (word === 'GO' && alone(t, T[i - 1], /^[ \t\d]*$/)) { flush(); continue; } // batch separator (SSMS, sqlcmd)
      // T-SQL does not need ';': a CREATE (or ALTER TABLE) that starts a line begins a new statement
      if (cur.length && (word === 'CREATE' || (word === 'ALTER' && T[i + 1] && T[i + 1].v.toUpperCase() === 'TABLE')) && first(t, T[i - 1])) flush();
    }
    if (depth === 0 && dialect === 'oracle' && t.k === 'p' && t.v === '/' && alone(t, T[i - 1], /^\s*$/)) { flush(); continue; } // SQL*Plus: a lone / runs the buffer
    cur.push(t);
  }
  flush();
  return out;
}

// pg_dump COPY data blocks are rows, not SQL: `COPY t (cols) FROM stdin;` at a line start, the rows, then a line holding only `\.`. Only the header is kept; an unterminated block is left alone.
// Each ';' and each terminator is searched for once (the one-regex form, `^COPY\b[^;]*\bFROM\s+stdin\s*;[\s\S]*?^\\\.\s*$`, searched the rest of the file again from every COPY: quadratic).
function dropCopyData(src) {
  const start = /^COPY\b/gim, end = /^\\\.\s*$/gm; let out = '', last = 0, m;
  while ((m = start.exec(src))) {
    const semi = src.indexOf(';', m.index); if (semi < 0) break; // no ';' left: no header either
    if (!/\bFROM\s+stdin\s*$/i.test(src.slice(m.index + 4, semi))) { start.lastIndex = semi + 1; continue; } // (the same ending would fail for every COPY before this ';')
    end.lastIndex = semi + 1; const e = end.exec(src); if (!e) break; // unterminated: it and every later one stay as they are
    out += src.slice(last, semi + 1); last = start.lastIndex = e.index + e[0].length;
  }
  return last ? out + src.slice(last) : src;
}

// opts.budgetMs: give up with a DDL_BUDGET error (a clear message, nothing partial) when reading takes longer than this.
function parseDDL(src, dialect = 'postgres', opts = {}) {
  const budget = opts.budgetMs > 0 ? { at: Date.now() + opts.budgetMs, ms: opts.budgetMs } : null;
  src = dropCopyData(src);
  const warnings = [], tables = new Map(), skipped = new Set(), views = [], procs = [], later = [], order = [], ignored = new Map(), unsupported = new Map(); // skipped: 'schema.table' of a table whose bare name an earlier table of another schema holds (only the first is kept: see CREATE TABLE)
  const LK = dialect === 'databricks' || dialect === 'snowflake', meta = { catalog: undefined, schemas: new Map(), metrics: [] };
  const up = t => (t && t.k === 'w' ? t.v.toUpperCase() : '');
  const isP = (t, v) => t && t.k === 'p' && t.v === v;
  const id = t => t.v; // names are kept as written: the export writes names as modelled, so a script round-trips (the database folds unquoted names itself)
  const bump = (m, k) => m.set(k, (m.get(k) || 0) + 1);
  // string literal token -> its text ('' is a quote; MySQL also has backslash escapes)
  const text = t => (dialect === 'mysql' || LK ? t.v.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t', r: '\r', 0: '' }[c] ?? c)) : t.v).replace(/''/g, "'");
  const key = s => s.toLowerCase();

  // qualified name at ts[i] -> {name, next}
  // For Databricks and Snowflake the schema stays part of the name (schema.table) and a third part is the catalog / database.
  function qname(ts, i) {
    const parts = [];
    while (ts[i] && (ts[i].k === 'w' || ts[i].k === 'q')) { parts.push(id(ts[i])); i++; if (isP(ts[i], '.')) i++; else break; }
    const name = parts.length ? parts[parts.length - 1] : null, schema = parts.length > 1 ? parts[parts.length - 2] : undefined, catalog = parts.length > 2 ? parts[parts.length - 3] : undefined;
    if (catalog && !meta.catalog) meta.catalog = catalog;
    return { name: LK && schema && name ? schema + '.' + name : name, bare: name, schema, catalog, next: i };
  }
  // ('k' = 'v', 'k2' = 'v2')   or   [db.sch.]k = 'v', k2 = 'v2' (Snowflake)  ->  {k: v}
  function tagPairs(ts, i) {
    const out = {}, paren = isP(ts[i], '('); if (paren) i++;
    while (i < ts.length && !(paren && isP(ts[i], ')'))) {
      let key; if (ts[i].k === 's') { key = text(ts[i]); i++; } else { const q = qname(ts, i); key = q.bare; i = q.next; }
      let val = ''; if (isP(ts[i], '=')) { i++; if (ts[i] && ts[i].k === 's') { val = text(ts[i]); i++; } else if (ts[i]) { val = ts[i].v; i++; } }
      if (key) out[key] = val; if (isP(ts[i], ',')) i++; else if (!(paren && isP(ts[i], ')'))) break;
    }
    return out;
  }
  // ( a, b ASC, c(10) ) -> {cols, next, ok}; ok=false when an element is an expression
  function colList(ts, i) {
    if (!isP(ts[i], '(')) return { cols: [], next: i, ok: false };
    const cols = []; let ok = true, depth = 0, j = i + 1, elem = [];
    const flush = () => {
      if (!elem.length) return;
      const [h, ...rest] = elem;
      const tail = rest.map(t => (t.k === 'w' ? t.v.toUpperCase() : t.v)).join(' ');
      if ((h.k === 'w' || h.k === 'q') && /^(\( \d+ \) )?(ASC|DESC)?( NULLS (FIRST|LAST))?$/.test(tail.trim()) ) cols.push(id(h)); else ok = false;
      elem = [];
    };
    for (; j < ts.length; j++) {
      const t = ts[j];
      if (isP(t, '(')) depth++;
      if (isP(t, ')')) { if (depth === 0) break; depth--; }
      if (isP(t, ',') && depth === 0) { flush(); continue; }
      elem.push(t);
    }
    flush();
    return { cols, next: j + 1, ok };
  }
  function skipGroup(ts, i) { // ts[i] is '(' -> index after matching ')'
    let depth = 0;
    for (; i < ts.length; i++) { if (isP(ts[i], '(')) depth++; else if (isP(ts[i], ')') && --depth === 0) return i + 1; }
    return i;
  }
  const raw = (ts, a, b) => src.slice(ts[a].s, ts[b - 1].e).replace(/\s+/g, ' ').trim();
  const refClause = (ts, i) => { // REFERENCES qname [(cols)] ...
    const q = qname(ts, i + 1);
    const l = isP(ts[q.next], '(') ? colList(ts, q.next) : { cols: [], next: q.next, ok: true };
    return { refTable: q.name, ...(!LK && q.schema ? { refOwner: q.schema } : {}), refCols: l.cols, next: l.next };
  };

  const OPT = new Set(['NOT', 'NULL', 'DEFAULT', 'PRIMARY', 'UNIQUE', 'REFERENCES', 'CHECK', 'CONSTRAINT', 'GENERATED', 'AUTO_INCREMENT', 'AUTOINCREMENT', 'COLLATE', 'COMMENT', 'ON']);
  const TYPE_STOP = new Set([...OPT, 'AS', 'IDENTITY', 'KEY', 'CHARSET']);

  function parseColumn(ts, t) {
    const col = { name: id(ts[0]), type: '', nullable: true };
    let i = 1, ts0 = i;
    while (i < ts.length) { // type: words and parenthesised args, until a column option
      const k = ts[i];
      if (isP(k, '(')) { i = skipGroup(ts, i); continue; }
      if (isP(k, '<')) { let dd = 0; for (; i < ts.length; i++) { if (isP(ts[i], '<')) dd++; else if (isP(ts[i], '>') && --dd === 0) { i++; break; } } continue; } // ARRAY<STRING>, MAP<..>, STRUCT<..>
      if ((k.k === 'w' && !TYPE_STOP.has(up(k)) && !(up(k) === 'CHARACTER' && up(ts[i + 1]) === 'SET') && !(up(k) === 'WITH' && up(ts[i + 1]) === 'DEFAULT')) || (k.k === 'q' && i === ts0)) { i++; continue; }
      break;
    }
    col.type = i > ts0 ? raw(ts, ts0, i).replace(/\s+\(/g, '(').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')') : '';
    if (dialect === 'sqlserver') col.type = col.type.replace(/\[([^\]]*)\]/g, '$1'); // SSMS writes types as [int], [nvarchar](50)
    const serial = { serial: 'INTEGER', serial4: 'INTEGER', bigserial: 'BIGINT', serial8: 'BIGINT', smallserial: 'SMALLINT' }[col.type.toLowerCase()];
    if (serial) { col.type = serial; col.ai = true; col.gbd = true; }
    let cn = ''; // CONSTRAINT <name> in front of the next constraint
    while (i < ts.length) {
      const w = up(ts[i]);
      if (w === 'NOT' && up(ts[i + 1]) === 'NULL') { col.nullable = false; i += 2; }
      else if (w === 'NULL') { i++; }
      else if (w === 'WITH' && up(ts[i + 1]) === 'DEFAULT') { i++; } // Db2: WITH DEFAULT expr
      else if (w === 'DEFAULT') {
        const a = i + 1; let depth = 0; i = a + 1; // the first token always belongs to the default (it may be NULL)
        if (isP(ts[a], '(')) i = skipGroup(ts, a);
        for (; i < ts.length; i++) {
          if (isP(ts[i], '(')) { depth++; continue; }
          if (isP(ts[i], ')')) { depth--; continue; }
          if (depth === 0 && OPT.has(up(ts[i])) && !(up(ts[i]) === 'NULL' && up(ts[i - 1]) === 'IS')) break; // a trailing NULL is the column's nullability; only `IS NULL` belongs to the default
        }
        const def = raw(ts, a, i);
        if (/^nextval\(/i.test(def)) { col.ai = true; col.gbd = true; } else if (!/^null$/i.test(def)) col.def = def;
      }
      else if (w === 'PRIMARY') { t.pk.push(col.name); if (cn) t.pkName = cn; cn = ''; col.nullable = false; i += up(ts[i + 1]) === 'KEY' ? 2 : 1; }
      else if (w === 'UNIQUE') { t.uniques.push({ ...(cn ? { name: cn } : {}), cols: [col.name] }); cn = ''; i += up(ts[i + 1]) === 'KEY' ? 2 : 1; }
      else if (w === 'REFERENCES') { const r = refClause(ts, i); t.fks.push({ ...(cn ? { name: cn } : {}), cols: [col.name], refTable: r.refTable, ...(r.refOwner ? { refOwner: r.refOwner } : {}), refCols: r.refCols }); cn = ''; i = r.next; }
      else if (w === 'AUTO_INCREMENT' || w === 'AUTOINCREMENT') { col.ai = true; i++; }
      else if (w === 'IDENTITY') { col.ai = true; i++; if (isP(ts[i], '(')) i = skipGroup(ts, i); } // SQL Server IDENTITY(seed, step)
      else if (w === 'GENERATED') {
        if (/ALWAYS|BY/.test(up(ts[i + 1])) && ts.slice(i, i + 8).some(x => up(x) === 'IDENTITY')) { col.ai = true; if (up(ts[i + 1]) === 'BY') col.gbd = true; i++; while (i < ts.length && up(ts[i]) !== 'IDENTITY') i++; i++; if (isP(ts[i], '(')) i = skipGroup(ts, i); }
        else { bump(unsupported, 'generated (computed) columns'); i++; }
      }
      else if (w === 'CHECK') { i++; if (isP(ts[i], '(')) { const e = skipGroup(ts, i); t.checks.push({ name: cn, x: raw(ts, i + 1, e - 1) }); i = e; } cn = ''; }
      else if (w === 'CONSTRAINT') { cn = ts[i + 1] ? id(ts[i + 1]) : ''; i += 2; }
      else if (w === 'COMMENT' && ts[i + 1] && ts[i + 1].k === 's') { col.comment = text(ts[i + 1]); i += 2; }
      else if (w === 'COLLATE' || w === 'COMMENT' || w === 'CHARSET') i += 2;
      else if (w === 'CHARACTER') i += 3;
      else if (w === 'ON') i += 3; // ON UPDATE expr
      else i++;
    }
    if (col.ai) col.nullable = false; // an identity column is never NULL (the script need not say so)
    return col;
  }

  // One CREATE TABLE item / ALTER ADD item that is a table-level constraint or index. Returns true if handled.
  function tableItem(ts, t) {
    let i = 0, cname;
    if (up(ts[0]) === 'CONSTRAINT') { cname = ts[1] ? id(ts[1]) : undefined; i = 2; } // (a script cut off after CONSTRAINT has no name)
    const w = up(ts[i]);
    const nameBefore = j => (ts[j] && !isP(ts[j], '(') && (ts[j].k === 'w' || ts[j].k === 'q') ? { n: id(ts[j]), j: j + 1 } : { n: undefined, j });
    const skipCl = j => (/^(CLUSTERED|NONCLUSTERED)$/.test(up(ts[j])) ? j + 1 : j); // SQL Server
    if (w === 'PRIMARY') { const l = colList(ts, skipCl(i + 2)); if (l.ok) { t.pk = l.cols; if (cname) t.pkName = cname; } else bump(unsupported, 'expression primary keys'); return true; }
    if (w === 'UNIQUE') {
      let j = i + 1; if (/^(KEY|INDEX)$/.test(up(ts[j]))) j++;
      j = skipCl(j);
      const nb = nameBefore(j), l = colList(ts, nb.j);
      if (l.ok) t.uniques.push({ name: cname || nb.n, cols: l.cols }); else bump(unsupported, 'expression unique constraints');
      return true;
    }
    if (w === 'FOREIGN') {
      const nb = nameBefore(i + 2), l = colList(ts, nb.j);
      let j = l.next; while (j < ts.length && up(ts[j]) !== 'REFERENCES') j++;
      if (j >= ts.length) { warnings.push(`Foreign key on ${t.name}: no REFERENCES clause; skipped.`); return true; }
      const r = refClause(ts, j), fkn = cname || nb.n; t.fks.push({ ...(fkn ? { name: fkn } : {}), cols: l.cols, refTable: r.refTable, ...(r.refOwner ? { refOwner: r.refOwner } : {}), refCols: r.refCols });
      return true;
    }
    if (w === 'CHECK') { const j = i + 1; if (isP(ts[j], '(')) { const e = skipGroup(ts, j); t.checks.push({ name: cname || '', x: raw(ts, j + 1, e - 1) }); } else bump(unsupported, 'CHECK constraints'); return true; }
    if (w === 'KEY' || w === 'INDEX') { const nb = nameBefore(i + 1), l = colList(ts, skipCl(nb.j)); if (l.ok) t.indexes.push({ name: nb.n || `ix_${t.name}_${l.cols.join('_')}`, cols: l.cols, unique: false }); else bump(unsupported, 'expression indexes'); return true; }
    if (/^(FULLTEXT|SPATIAL|EXCLUDE|PERIOD|LIKE)$/.test(w)) { bump(unsupported, w.toLowerCase() + ' table items'); return true; }
    return false;
  }

  function items(ts, i) { // split the top-level comma list inside ( ) starting at ts[i]
    const out = []; let cur = [], depth = 0;
    for (let j = i + 1; j < ts.length; j++) {
      const t = ts[j];
      if (isP(t, '(')) depth++;
      if (isP(t, ')')) { if (depth === 0) { if (cur.length) out.push(cur); return out; } depth--; }
      if (isP(t, ',') && depth === 0) { out.push(cur); cur = []; continue; }
      cur.push(t);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  const stmts = splitStatements(src, dialect, budget);
  let seen = 0;
  for (const ts of stmts) try {
    if (budget && (++seen & 255) === 0 && Date.now() > budget.at) throw budgetError(budget.ms);
    const w0 = up(ts[0]), w1 = up(ts[1]);
    if (w0 === 'CREATE') {
      let i = 1;
      while (/^(OR|REPLACE|TEMP|TEMPORARY|UNLOGGED|GLOBAL|LOCAL|ALGORITHM|DEFINER|SQL|FORCE|NOFORCE|EDITIONABLE|NONEDITIONABLE|CLUSTERED|NONCLUSTERED|BITMAP)$/.test(up(ts[i])) || (ts[i] && isP(ts[i], '='))) { // MySQL: ALGORITHM=UNDEFINED DEFINER=`a`@`b` SQL SECURITY DEFINER
        if (up(ts[i]) === 'ALGORITHM' || up(ts[i]) === 'DEFINER') { i += 3; if (isP(ts[i], '@')) i += 2; } else if (up(ts[i]) === 'SQL') i += 3; else i++;
      }
      const kind = up(ts[i]);
      if (LK && /^(CATALOG|DATABASE|SCHEMA)$/.test(kind)) { // Databricks: CATALOG, then DATABASE / SCHEMA catalog.schema.  Snowflake: DATABASE is the catalog, SCHEMA db.schema.
        i++; while (/^(IF|NOT|EXISTS)$/.test(up(ts[i]))) i++;
        const q = qname(ts, i); i = q.next;
        const isCat = kind === 'CATALOG' || (dialect === 'snowflake' && kind === 'DATABASE');
        if (isCat) { if (!meta.catalog) meta.catalog = q.bare; continue; }
        const sc = meta.schemas.get(key(q.bare)) || { name: q.bare }; meta.schemas.set(key(q.bare), sc);
        for (let j = i; j < ts.length; j++) if (up(ts[j]) === 'COMMENT') { const v = isP(ts[j + 1], '=') ? ts[j + 2] : ts[j + 1]; if (v && v.k === 's') sc.comment = text(v); break; }
        continue;
      }
      if (LK && kind === 'TAG') continue; // Snowflake: the tag object itself; its uses are what we read
      if (kind === 'TABLE') {
        i++; while (/^(IF|NOT|EXISTS)$/.test(up(ts[i]))) i++;
        const q = qname(ts, i), t = { name: q.name, ...(!LK && q.schema ? { owner: q.schema } : {}), columns: [], pk: [], uniques: [], fks: [], indexes: [], checks: [] };
        if (LK && q.schema && !meta.schemas.has(key(q.schema))) meta.schemas.set(key(q.schema), { name: q.schema });
        if (!q.name) { warnings.push('CREATE TABLE without a table name; skipped.'); continue; }
        if (!isP(ts[q.next], '(')) { bump(ignored, 'CREATE TABLE (no column list, e.g. AS SELECT / LIKE)'); continue; }
        const held = tables.get(key(t.name)); // the neutral schema keys a table by its bare name: a second schema's table of that name is skipped, never merged into (or over) the first
        if (held && held.owner && t.owner && key(held.owner) !== key(t.owner)) { warnings.push(`Table ${t.name} is defined in two schemas (${held.owner} and ${t.owner}); only ${held.owner}.${t.name} is imported, and ${t.owner}.${t.name} is skipped with its indexes, keys and descriptions.`); skipped.add(key(`${t.owner}.${t.name}`)); continue; }
        for (const it of items(ts, q.next)) { if (!it.length) continue; if (!tableItem(it, t)) { if (up(it[1]) === 'AS') bump(unsupported, 'computed columns (skipped)'); else t.columns.push(parseColumn(it, t)); } }
        const tail = ts.slice(skipGroup(ts, q.next)), ci = tail.findIndex(x => up(x) === 'COMMENT'); // MySQL table option: COMMENT='...'
        if (ci >= 0) { const s = isP(tail[ci + 1], '=') ? tail[ci + 2] : tail[ci + 1]; if (s && s.k === 's') t.comment = text(s); }
        tables.set(key(t.name), t); order.push({ table: t.name });
      } else if (kind === 'BLOOMFILTER') { // Databricks: CREATE BLOOMFILTER INDEX ON TABLE t FOR COLUMNS (c) has no index name
        i++; while (ts[i] && up(ts[i]) !== 'TABLE') i++; const tq = qname(ts, i + 1); i = tq.next; while (ts[i] && up(ts[i]) !== 'COLUMNS') i++;
        const l = colList(ts, i + 1); if (!l.ok) { bump(unsupported, 'expression indexes'); continue; }
        later.push({ table: tq.name, apply: t => t.indexes.push({ name: `ix_${String(t.name).split('.').pop()}_${l.cols.join('_')}`, cols: l.cols, unique: false }) });
      } else if (kind === 'UNIQUE' || kind === 'INDEX') {
        const unique = kind === 'UNIQUE'; if (unique) i++;
        while (/^(CLUSTERED|NONCLUSTERED|BITMAP)$/.test(up(ts[i]))) i++; // CREATE UNIQUE CLUSTERED INDEX
        i++; while (/^(CONCURRENTLY|IF|NOT|EXISTS)$/.test(up(ts[i]))) i++;
        const nm = qname(ts, i); i = nm.next;
        if (up(ts[i]) !== 'ON') { bump(unsupported, 'unrecognised CREATE INDEX forms'); continue; }
        i++; if (up(ts[i]) === 'ONLY') i++;
        const tq = qname(ts, i); i = tq.next;
        if (up(ts[i]) === 'USING') i += 2;
        const l = colList(ts, i);
        if (!l.ok) { bump(unsupported, 'expression indexes'); continue; }
        if (ts.slice(l.next).some(x => up(x) === 'WHERE')) { bump(unsupported, 'partial indexes'); continue; }
        later.push({ table: tq.name, own: tq.schema, apply: t => t.indexes.push({ name: nm.name, cols: l.cols, unique }) }); if (!skipped.has(key(`${tq.schema}.${tq.name}`))) order.push({ index: nm.name, table: tq.name });
      } else if (kind === 'VIEW' || kind === 'MATERIALIZED') {
        if (kind === 'MATERIALIZED') { i++; bump(unsupported, 'materialized views (imported as plain views)'); }
        i++; while (/^(IF|NOT|EXISTS)$/.test(up(ts[i]))) i++;
        const q = qname(ts, i); i = q.next;
        if (!q.name) { warnings.push('CREATE VIEW without a name; skipped.'); continue; }
        if (isP(ts[i], '(')) i = skipGroup(ts, i);
        if (LK && up(ts[i]) === 'WITH' && up(ts[i + 1]) === 'METRICS') { const r = ts.find(x => x.k === 'r'); if (r) meta.metrics.push({ name: q.name, yaml: r.v.replace(/^\n+|\s+$/g, '') }); else bump(unsupported, 'metric views without a $$ body'); continue; }
        if (up(ts[i]) !== 'AS') { bump(unsupported, 'unrecognised CREATE VIEW forms'); continue; }
        views.push({ name: q.name, sql: src.slice(ts[i + 1].s, ts[ts.length - 1].e).trim() });
      } else if (kind === 'FUNCTION' || kind === 'PROCEDURE' || kind === 'TRIGGER') { // stored code is kept as written (raw SQL object); a trigger is bound to its table
        i++; while (/^(IF|NOT|EXISTS)$/.test(up(ts[i]))) i++;
        const q = qname(ts, i); let table;
        if (kind === 'TRIGGER') for (let j = q.next; j < ts.length; j++) if (up(ts[j]) === 'ON') { table = qname(ts, j + 1).name; break; }
        if (!q.bare) { warnings.push(`CREATE ${kind} without a name; skipped.`); continue; }
        procs.push({ kind: kind.toLowerCase(), name: q.bare, ...(table ? { table } : {}), sql: src.slice(ts[0].s, ts[ts.length - 1].e).trim() });
      } else bump(ignored, `CREATE ${kind}`);
    } else if (LK && w0 === 'ALTER' && /^(SCHEMA|DATABASE)$/.test(w1)) {
      const q = qname(ts, 2); if (/^SET$/.test(up(ts[q.next])) && /^TAGS?$/.test(up(ts[q.next + 1]))) { const sc = meta.schemas.get(key(q.bare)) || { name: q.bare }; meta.schemas.set(key(q.bare), sc); sc.tags = { ...(sc.tags || {}), ...tagPairs(ts, q.next + 2) }; } else bump(ignored, `ALTER ${w1}`);
    } else if (w0 === 'ALTER' && w1 === 'TABLE') {
      let i = 2; while (/^(IF|EXISTS|ONLY)$/.test(up(ts[i]))) i++;
      const q = qname(ts, i);
      let rest = ts.slice(q.next);
      if (up(rest[0]) === 'WITH' && /^(CHECK|NOCHECK)$/.test(up(rest[1]))) rest = rest.slice(2); // SQL Server: WITH CHECK ADD CONSTRAINT ...
      if (up(rest[0]) === 'OWNER') continue;
      const acts = []; let cur = [], depth = 0;
      const oneAction = LK && ((up(rest[0]) === 'SET' && /^TAGS?$/.test(up(rest[1]))) || (up(rest[0]) === 'MODIFY' && ts.some((x, k) => up(x) === 'SET' && /^TAGS?$/.test(up(ts[k + 1]))))); // a Snowflake tag list is ONE action, though it has commas
      for (const t of rest) { if (isP(t, '(')) depth++; if (isP(t, ')')) depth--; if (isP(t, ',') && depth === 0 && !oneAction) { acts.push(cur); cur = []; } else cur.push(t); }
      acts.push(cur);
      for (const a of acts) {
        if (up(a[0]) === 'ALTER') { // pg_dump expresses serial/identity/not-null this way
          let b = a.slice(1); if (up(b[0]) === 'COLUMN') b = b.slice(1);
          const cn = b[0] && id(b[0]), what = b.slice(1).map(up).join(' ');
          const setCol = f => later.push({ table: q.name, own: q.schema, apply: t => { const c = t.columns.find(c => c.name.toLowerCase() === cn.toLowerCase()); if (c) f(c); else warnings.push(`ALTER COLUMN ${cn}: no such column in ${t.name}; skipped.`); } });
          if (/^SET DEFAULT/.test(what)) { const e = raw(b, 3, b.length); setCol(c => { if (/^nextval\(/i.test(e)) { c.ai = true; c.gbd = true; } else if (!/^null$/i.test(e)) c.def = e; }); }
          else if (/^ADD GENERATED/.test(what)) setCol(c => { c.ai = true; if (/^ADD GENERATED BY/.test(what)) c.gbd = true; });
          else if (/^SET NOT NULL/.test(what)) setCol(c => { c.nullable = false; });
          else if (/^DROP NOT NULL/.test(what)) setCol(c => { c.nullable = true; });
          else if (LK && /^SET TAGS?\b/.test(what)) { const tg = tagPairs(b, 3); setCol(c => { c.tags = { ...(c.tags || {}), ...tg }; }); }
          else bump(unsupported, 'ALTER COLUMN changes other than DEFAULT / NOT NULL / IDENTITY (not applied)');
          continue;
        }
        if (/^(CHECK|NOCHECK)$/.test(up(a[0])) && up(a[1]) === 'CONSTRAINT') continue; // SQL Server: enables/disables a constraint; nothing to model
        if (LK && up(a[0]) === 'MODIFY') { // Snowflake: MODIFY [COLUMN] c SET TAG k = 'v', ...
          const k = up(a[1]) === 'COLUMN' ? 2 : 1;
          if (a[k] && up(a[k + 1]) === 'SET' && /^TAGS?$/.test(up(a[k + 2]))) { const cn = id(a[k]), tg = tagPairs(a, k + 3); later.push({ table: q.name, own: q.schema, apply: t => { const c = t.columns.find(c => c.name.toLowerCase() === cn.toLowerCase()); if (c) c.tags = { ...(c.tags || {}), ...tg }; } }); } else bump(unsupported, 'ALTER TABLE MODIFY (not applied)');
          continue;
        }
        if (LK && up(a[0]) === 'SET' && /^TAGS?$/.test(up(a[1]))) { const tg = tagPairs(a, 2); later.push({ table: q.name, own: q.schema, apply: t => { t.tags = { ...(t.tags || {}), ...tg }; } }); continue; }
        if (LK && up(a[0]) === 'SET') { bump(unsupported, 'ALTER TABLE SET properties (not applied)'); continue; }
        if (up(a[0]) !== 'ADD') { bump(unsupported, `ALTER TABLE ${up(a[0]) || '?'} (not applied)`); continue; }
        let body = a.slice(1); if (up(body[0]) === 'COLUMN') body = body.slice(1);
        const bi = up(body[0]) === 'CONSTRAINT' ? 2 : 0, fi = up(body[bi]) === 'DEFAULT' ? body.findIndex((t, k) => k > bi && up(t) === 'FOR') : -1;
        if (fi > 0 && body[fi + 1]) { // SQL Server: ADD [CONSTRAINT n] DEFAULT expr FOR column
          const expr = raw(body, bi + 1, fi), cn = id(body[fi + 1]);
          later.push({ table: q.name, own: q.schema, apply: t => { const c = t.columns.find(c => c.name.toLowerCase() === cn.toLowerCase()); if (c) c.def = expr; else warnings.push(`DEFAULT for ${cn}: no such column in ${t.name}; skipped.`); } });
          continue;
        }
        if (isP(body[0], '(')) { // Oracle: ADD ( column or constraint, ... )
          for (const it of items(body, 0)) {
            if (!it.length) continue;
            if (/^(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK)$/.test(up(it[0]))) later.push({ table: q.name, own: q.schema, apply: t => { if (!tableItem(it, t)) bump(unsupported, 'unrecognised ALTER TABLE ADD forms'); } });
            else if (up(it[1]) === 'AS') bump(unsupported, 'computed columns (skipped)');
            else later.push({ table: q.name, own: q.schema, apply: t => { t.columns.push(parseColumn(it, t)); } });
          }
          continue;
        }
        if (/^(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|KEY|INDEX)$/.test(up(body[0]))) later.push({ table: q.name, own: q.schema, apply: t => { if (!tableItem(body, t)) bump(unsupported, 'unrecognised ALTER TABLE ADD forms'); } });
        else if (body.length) later.push({ table: q.name, own: q.schema, apply: t => { t.columns.push(parseColumn(body, t)); } }); // (a script cut off after ADD has no column)
      }
    } else if (LK && w0 === 'COMMENT' && w1 === 'ON' && /^(SCHEMA|DATABASE)$/.test(up(ts[2]))) {
      const q = qname(ts, 3); if (up(ts[q.next]) === 'IS' && ts[q.next + 1] && ts[q.next + 1].k === 's') { const sc = meta.schemas.get(key(q.bare)) || { name: q.bare }; meta.schemas.set(key(q.bare), sc); sc.comment = text(ts[q.next + 1]); }
    } else if (w0 === 'COMMENT' && w1 === 'ON' && /^(TABLE|COLUMN)$/.test(up(ts[2]))) { // PostgreSQL: COMMENT ON TABLE t IS '...'; COMMENT ON COLUMN t.c IS '...'
      const parts = []; let i = 3;
      while (ts[i] && (ts[i].k === 'w' || ts[i].k === 'q') && up(ts[i]) !== 'IS') { parts.push(id(ts[i])); i++; if (isP(ts[i], '.')) i++; else break; }
      if (up(ts[i]) !== 'IS' || !ts[i + 1]) continue;
      const val = ts[i + 1].k === 's' ? text(ts[i + 1]) : null, col = up(ts[2]) === 'COLUMN';
      if (col && parts.length < 2) continue;
      const tn = col ? parts.length - 1 : parts.length; // the table's parts: [catalog.][schema.]table (Databricks and Snowflake keep schema.table)
      later.push({ table: LK && tn >= 2 ? parts[tn - 2] + '.' + parts[tn - 1] : parts[tn - 1], ...(!LK && tn >= 2 ? { own: parts[tn - 2] } : {}), apply: t => {
        if (!col) { if (val) t.comment = val; else delete t.comment; return; }
        const c = t.columns.find(c => c.name.toLowerCase() === parts[parts.length - 1].toLowerCase());
        if (c) { if (val) c.comment = val; else delete c.comment; } else warnings.push(`COMMENT ON COLUMN ${t.name}.${parts[parts.length - 1]}: no such column; skipped.`);
      } });
    } else if ((w0 === 'EXEC' || w0 === 'EXECUTE' || w0 === 'IF' || w0 === 'DECLARE') && ts.some(t => t.k === 'w' && /^sp_addextendedproperty$/i.test(t.v))) { // SQL Server descriptions (SSMS writes them named, this app positional after a declare of the default schema and an exists check)
      const P = {}, ad = ts.findIndex(t => t.k === 'w' && /^sp_addextendedproperty$/i.test(t.v)), pos = []; // 'MS_Description', value, 'schema', 'sales' or the variable (read as ''), 'table', name[, 'column', name]
      for (let k = ad + 1; k < ts.length; k++) { if (ts[k].k === 's') pos.push(text(ts[k])); else if (isP(ts[k], '@') && ts[k + 1] && ts[k + 1].k === 'w' && !(ts[k + 2] && isP(ts[k + 2], '='))) { pos.push(''); k++; } }
      if (pos.length >= 6 && /^MS_Description$/i.test(pos[0]) && /^table$/i.test(pos[4])) Object.assign(P, { name: pos[0], value: pos[1], level0name: pos[3], level1type: pos[4], level1name: pos[5], ...(pos[6] ? { level2type: pos[6], level2name: pos[7] } : {}) });
      for (let k = 0; k + 3 < ts.length; k++) if (isP(ts[k], '@') && ts[k + 1].k === 'w' && isP(ts[k + 2], '=')) { const v = ts[k + 3]; P[ts[k + 1].v.toLowerCase()] = v.k === 's' ? text(v) : v.v; }
      if (/^MS_Description$/i.test(P.name || '') && /^table$/i.test(P.level1type || '') && P.level1name && P.value !== undefined) {
        const col = /^column$/i.test(P.level2type || '') ? P.level2name : null;
        if (col !== undefined) later.push({ table: P.level1name, own: P.level0name, apply: t => {
          if (!col) { t.comment = P.value; return; }
          const c = t.columns.find(c => c.name.toLowerCase() === col.toLowerCase());
          if (c) c.comment = P.value; else warnings.push(`Description of ${t.name}.${col}: no such column; skipped.`);
        } });
      } else bump(ignored, 'EXEC');
    } else if (w0 === 'CREATE' || !w0) continue;
    else bump(ignored, /^(DROP|ALTER|COMMENT)$/.test(w0) ? `${w0} ${w1}` : w0);
  } catch (e) { // one malformed statement must not abort the whole import
    if (e && e.code === 'DDL_BUDGET') throw e;
    warnings.push(`Could not parse a statement near "${src.slice(ts[0].s, ts[0].s + 60).replace(/\s+/g, ' ')}": skipped.`);
  }
  for (const l of later) {
    const t = tables.get(key(l.table || ''));
    if (l.own && skipped.has(key(`${l.own}.${l.table}`))) continue; // (belongs to the skipped table of another schema: already reported)
    if (t) l.apply(t); else warnings.push(`Statement refers to table "${l.table}", which is not defined in this file; skipped.`);
  }
  if (skipped.size) for (const t of tables.values()) t.fks = t.fks.filter(f => { const gone = f.refOwner && skipped.has(key(`${f.refOwner}.${f.refTable}`)); if (gone) warnings.push(`Foreign key on ${t.name} references ${f.refOwner}.${f.refTable}, which is skipped (two schemas define ${f.refTable}); the key is not imported.`); return !gone; });
  for (const o of order) if (o.index) { const t = tables.get(key(o.table || '')); if (t) o.table = t.name; } // an index statement names its table as the script spells it: the table's own name from here on
  for (const [k, c] of unsupported) warnings.push(`Not modeled: ${k} (${c}).`);
  const BENIGN = /^(IF|SET|INSERT|COPY|LOCK|UNLOCK|GRANT|REVOKE|SELECT|BEGIN|COMMIT|START|USE|EXEC|EXECUTE|PRINT|DELIMITER|DROP \w+|ALTER \w+|COMMENT \w+|ANALYZE|VACUUM|PRAGMA|CREATE (EXTENSION|SCHEMA)|TRUNCATE|DECLARE|END)$/i;
  const structural = [...ignored].filter(([k]) => !BENIGN.test(k));
  if (structural.length) warnings.push('Not imported: ' + structural.map(([k, c]) => `${k} (${c})`).join(', ') + '.');
  if (ignored.has('INSERT') || ignored.has('COPY')) warnings.push('Data rows (INSERT/COPY) are not imported.');
  return { statements: stmts.length, order, schema: { tables: [...tables.values()], views, ...(procs.length ? { procs } : {}), has: { names: true, comments: true, checks: true }, ...(LK ? { catalog: meta.catalog, schemas: [...meta.schemas.values()], metrics: meta.metrics } : {}) }, warnings };
}

if (typeof module !== 'undefined') module.exports = { parseDDL, tokenize, splitStatements, dropCopyData };
