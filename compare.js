// Schema comparison (pure). diffSchemas(from, to, d) -> selectable change items that transform `from` into `to`.
//   scriptFor(items, d)     -> SQL that applies the items to a database shaped like `from`
//   applyToModel(M, items)  -> applies the same items to a model (merge)
// Tables/columns/indexes/views match by `key` (model ids, so renames are detected) when both sides have one, else by name.
// Every item is {id, kind, table, label, ops:[{phase, op, ...}], destructive?, risky?}; ops run in phase order.
const CMP = (() => {
  const node = typeof require === 'function';
  const D = node ? require('./ddl.js') : { commentStmts, canon, colDef, colParts, tableChecks, riClause, emitTable, emitFk, emitIndex, emitView, quoteId, strLit, fold, LAKE, TX, tname, cname, physName };
  const PL = node ? require('./platforms.js') : PLAT; // the platform version's flags (a script written for Db2 z/OS has its own layout: modLayout)
  const R = node ? require('./reverse.js') : { tableToEntity, linkForeignKey, columnToAttr, toLogical, setPn, setPhys };
  const LABEL = { mysql: 'MySQL', oracle: 'Oracle', db2: 'Db2' };
  const MD = node ? require('./model.js') : { linkOf, fkNul, termText, uid, delEntity, delAttr, delRel, detachRel, CONTROL, fragmentProblem, viewProblem, balanced, addRel, setRelType, syncFks, relType, relCardText, typeSrc, tableNameFor, aiUntrace, aiCopyHoldback };
  const DICT = node ? require('./dictionary.js') : DDO;
  const lc = s => String(s).toLowerCase();
  const CG = { comments: true, colComments: true, inlineComment: true, tableCheck: true, owner: true }; // a comparison script carries everything it compared: comments and checks too
  const list = a => a.join(', ');
  const keyOf = (i, s, cs) => s.fks.find(k => lc(k.name) === lc(i.name) && lc(list(k.cols)) === lc(list(cs))); // the foreign key of s that the server made index i for (same name and columns)
  const oneLine = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' '); // text that goes into a `--` comment must not be able to start a new line

  // The OTHER side of a comparison comes from a database or file we do not control. Refuse it if anything in it could end up as live SQL
  // (view bodies are recreated into scripts) or break out of a comment (names with line breaks). Returns a problem string or null.
  const chkProblem = x => (typeof x !== 'string' ? 'is not text' : MD.fragmentProblem(x) || (/;/.test(x) ? 'contains a semicolon' : null)); // a CHECK condition is raw SQL: one expression, nothing that could end the statement
  function checkSchema(S) {
    const bad = (what, s) => MD.CONTROL.test(String(s)) ? `${what} "${oneLine(s).slice(0, 40)}" contains a control character` : null;
    for (const t of S.tables) {
      const p = bad('Table name', t.name) || bad('Primary key name', t.pkName || '') || t.columns.map(c => bad('Column name', c.name) || MD.fragmentProblem(c.type || '') && `Type of ${t.name}.${c.name} ${MD.fragmentProblem(c.type || '')}` || (c.def && MD.fragmentProblem(c.def) && `Default of ${t.name}.${c.name} ${MD.fragmentProblem(c.def)}`)).find(Boolean)
        || (t.checks || []).map(c => bad('Check constraint name', c.name || '') || (chkProblem(c.x) && `Check constraint ${oneLine(c.name || '')} on ${oneLine(t.name)} ${chkProblem(c.x)}`)).find(Boolean)
        || ['pre', 'post'].map(k => t[k] !== undefined && MD.fragmentProblem(t[k], { script: true }) && `${k === 'pre' ? 'Pre' : 'Post'}-SQL of ${oneLine(t.name)} ${MD.fragmentProblem(t[k], { script: true })}`).find(Boolean)
        || t.fks.map(f => bad('Foreign key name', f.name || '') || bad('Referenced table', f.refTable)).find(Boolean) || t.uniques.map(u => bad('Unique constraint name', u.name || '')).find(Boolean) || t.indexes.map(i => bad('Index name', i.name)).find(Boolean);
      if (p) return p;
    }
    for (const v of S.views) { const p = bad('View name', v.name) || (MD.viewProblem(v.sql) && `View ${oneLine(v.name)}: SQL ${MD.viewProblem(v.sql)}`); if (p) return p; }
    return null;
  }

  // Defaults are written differently by engines (casts, parentheses, case, now() vs CURRENT_TIMESTAMP): compare a normal form.
  function normDef(s, d) {
    if (s === undefined || s === null || s === '') return '';
    const t = String(s).split(/('(?:[^']|'')*')/).map((seg, i) => (i % 2 ? seg
      : lc(seg).replace(/::\s*[a-z_][a-z0-9_ ]*(\(\s*\d+\s*(,\s*\d+\s*)?\))?(\[\])?/g, '').replace(/\s+/g, ' ')))
      .join('').trim();
    let u = t;
    while (/^\(.*\)$/.test(u) && MD.balanced(u.slice(1, -1))) u = u.slice(1, -1).trim();
    // MySQL preserves precision inside expression defaults; only bare defaults inherit the column precision in our DDL.
    if (d === 'mysql' && u !== t) {
      const clock = /^(?:now\(\s*(\d*)\s*\)|current[_ ]timestamp(?:\(\s*(\d*)\s*\))?)$/.exec(u);
      if (clock) return `(current_timestamp(${clock[1] || clock[2] || '0'}))`;
    }
    return u.replace(/^current (date|time)$/, 'current_$1').replace(/^(now\(\d*\)|current[_ ]timestamp(\(\d*\))?|getdate\(\)|sysdatetime\(\))$/, 'current_timestamp').replace(/^(-?\d+)\.0+$|^(-?\d+\.\d*[1-9])0+$/, '$1$2'); // a server stores DEFAULT 0 of a DECIMAL(10,2) as 0.00 (MySQL)
  }
  const normView = s => lc(s).replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();

  // Pair two lists: by forced pairs, then by key (identity, detects renames), then by name (case-insensitive unless ci === false).
  function pair(from, to, nameOf, ci = true, forced) {
    const nm = x => (ci ? lc(nameOf(x)) : String(nameOf(x)));
    const used = new Set(), pairs = [], rest = [], byKey = new Map(from.filter(x => x.key).map(x => [x.key, x])), fNames = new Map(from.map(f => [nm(f), f]));
    const forcedTo = new Map();
    if (forced) for (const t of to) { const f = forced.get(nm(t)); if (f && fNames.get(f) && !forcedTo.has(f)) forcedTo.set(f, t); }
    for (const [fn, t] of forcedTo) { const f = fNames.get(fn); used.add(f); pairs.push([f, t]); }
    const usedT = new Set([...forcedTo.values()]);
    // An independent physical model's objects carry src, the id of the logical object they were made from: logical-to-physical matches on that first (the key of one is the src of the other, either way round), then by name.
    const bySrc = new Map(from.filter(x => x.src).map(x => [x.src, x]));
    for (const t of to) { if (usedT.has(t)) continue; const f = (t.key && byKey.get(t.key)) || (t.src && byKey.get(t.src)) || (t.key && bySrc.get(t.key)); if (f && !used.has(f)) { used.add(f); pairs.push([f, t]); } else rest.push(t); }
    const byName = new Map(from.filter(f => !used.has(f)).map(f => [nm(f), f])), onlyTo = [];
    for (const t of rest) { const f = byName.get(nm(t)); if (f && !used.has(f)) { used.add(f); pairs.push([f, t]); } else onlyTo.push(t); }
    return { pairs, onlyFrom: from.filter(f => !used.has(f)), onlyTo };
  }

  // A column that disappears while one of the same type appears beside it is probably a rename the database cannot tell us about (a column read back from
  // a database has no model id). Two heuristics, for two different consequences:
  //  - likelyRenames (here, every platform): a lone dropped and a lone added column of the same type and nullability. The script still drops and adds, since guessing
  //    a rename could keep old data under a new meaning, but the business term can safely follow, so say so: {added column -> dropped column} for the pairs that are
  //    unambiguous and where the dropped column names a term.
  //  - colPairs (MySQL, a side without model keys: a live database or a SQL file; see keyless): a lone dropped and a lone added KEY column of the same type, auto-increment flag and place in the key
  //    are paired as a rename (RENAME COLUMN, with a 'probable rename' note), because dropping and adding a key column loses its data and ADD COLUMN ... AUTO_INCREMENT is refused (ERROR 1075).
  const TERM_TAG = 'dbx_business_glossary_term';
  function likelyRenames(f, C) {
    const sig = c => `${D.canon(c.type)}|${!!c.nullable}`, by = list => { const m = new Map(); for (const c of list) m.set(sig(c), [...(m.get(sig(c)) || []), c]); return m; };
    const gone = by(C.onlyFrom), came = by(C.onlyTo), out = new Map();
    for (const [k, [x, ...more]] of gone) { const [y, ...rest] = came.get(k) || []; if (y && !more.length && !rest.length && x.tags && x.tags[TERM_TAG] && !(y.tags && y.tags[TERM_TAG])) out.set(y, x); }
    return out;
  }

  // ---- the compared properties (Compare and Merge wizard, page 3; the physical Objects tree). `impl: false` = shown, not compared by Archos DataLabs.
  // Node ids: a node's children are its sub-properties. A cleared parent clears its children. `def: false` = unchecked by default.
  const N = (id, label, kids, o = {}) => ({ id, label, ...(kids && kids.length ? { kids } : {}), ...o });
  const L = (id, label, o = {}) => N(id, label, null, o);
  const NI = (label, o = {}) => ({ id: null, label, impl: false, ...o }); // a compared property that this app has no data for
  const CMP_PROPS = [
    N('tbl', 'Tables', [
      N('col', 'Columns', [L('col.datatype', 'Datatype'), NI('Domain'), L('col.nullability', 'Nullability'), L('col.identity', 'Identity'), L('col.default', 'Default Text'), NI('Constraints'), L('col.definition', 'Definition'), NI('Notes'), NI('Sequence'), NI('Hidden'),
        L('col.name', 'Column Name'), NI('Attribute Name'), NI('Naming Conventions'), NI('Freeze Names'), NI('Security Properties'), NI('Custom Properties'), NI('Allowed Values'), NI('Physical Only'),
        N(null, 'Source Column Remap Properties', ['Direct Source Trans. Logic', 'Direct Source Trans. Desc.', 'Secondary Source Trans. Logic', 'Secondary Source Trans. Desc.', 'Direct Target Trans. Logic', 'Direct Target Trans. Desc.', 'Secondary Target Trans. Logic', 'Secondary Target Trans. Desc.'].map(l => NI(l)), { impl: false }),
        N(null, 'Size Estimate Metrics', [NI('Average Width'), NI('Percent Null')], { impl: false, def: false })]),
      N('rel', 'Relationships', [L('rel.name', 'Relationship Name'), NI('Relationship Business Name'), NI('Cardinality'), NI('Do Not Generate', { def: false }), NI('Phrases'), NI('Triggers'), NI('Definition'), NI('Notes'), NI('Custom Properties'), L('rel.po', 'Physical Only'), L('rel.nck', 'NoCheck'), L('rel.nfr', 'Not For Replication')]),
      N('idx', 'Indexes', [L('idx.name', 'Name'), NI('Index Options'), NI('Storage Location'), L('idx.cols', 'Col. Seq.'), NI('Custom Properties'), NI('Physical Only'), NI('Collect Statistics', { def: false })]),
      N(null, 'Triggers', [NI('Custom Properties')], { impl: false, def: false }),
      L('tbl.storage', 'Storage Location'), NI('Storage Parameters'), L('tbl.note', 'Notes'), L('tbl.definition', 'Definition'), L('tbl.pk', 'Primary Keys'), L('tbl.constraints', 'Constraints'), L('tbl.name', 'Table Name'), L('tbl.entname', 'Entity Name'), NI('Owner Name'), L('tbl.pre', 'Pre-SQL'), L('tbl.post', 'Post-SQL'),
      NI('Naming Conventions'), L('tbl.frz', 'Freeze Names'), NI('Security Properties'), NI('Custom Properties'), NI('Lines', { def: false }), NI('Display Settings', { def: false }), N('tbl.po', 'Physical Only', [L('tbl.dng', 'Do Not Generate', { def: false })]), NI('Row Count', { def: false }), NI('Average Row Size', { def: false }),
    ]),
    N('view', 'Views', [NI('Owner Name'), NI('Comments'), NI('Pre-SQL'), NI('Post-SQL'), NI('Security Properties'), NI('Custom Properties'), NI('Physical Only'), NI('Lines')], { def: false }),
    N(null, 'Functions', ['Owner Name', 'Description', 'Custom Properties', 'Lines'].map(l => NI(l)), { impl: false, def: false }),
    N(null, 'Sequences', ['Owner Name', 'Pre-SQL', 'Post-SQL', 'Custom Properties', 'Lines'].map(l => NI(l)), { impl: false, def: false }),
    N(null, 'Shapes', [NI('Lines'), NI('Custom Properties')], { impl: false, def: false }),
    N(null, 'Entity Groups', ['Logical Name', 'Physical Name', 'Definition', 'Notes', 'Anchor', 'Contained Objects', 'Security Properties', 'Custom Properties'].map(l => NI(l)), { impl: false, def: false }),
    N(null, 'Table Reshaping', [NI('Description')], { impl: false, def: false }),
  ];
  // The Objects tree of a LOGICAL model (the same page with the logical wording: Logical Only instead of Physical Only, no Storage / Pre-SQL / Post-SQL / Index Options). `impl` as above.
  // the last node (Data Dictionary) adds the dictionary objects this app models to the comparison, off by default.
  const CMP_LOGICAL = [
    N('tbl', 'Tables', [
      N('col', 'Columns', [L('col.datatype', 'Datatype'), L('col.domain', 'Domain'), L('col.nullability', 'Nullability'), N('col.identity', 'Identity', [NI('Identity Properties')]), L('col.default', 'Default Text'), N(null, 'Constraints', [NI('Name'), NI('Value')], { impl: false }), L('col.definition', 'Definition'), L('col.notes', 'Notes'), L('col.sequence', 'Sequence No'), NI('Hidden'),
        L('col.name', 'Column Name'), L('col.attname', 'Attribute Name'), NI('Naming Conventions'), L('col.frz', 'Freeze Names'), NI('Security Properties'), NI('Custom Properties'), L('col.refval', 'Allowed Values'),
        N(null, 'Source Column Remap Properties', ['Direct Source Trans. Logic', 'Direct Source Trans. Desc.', 'Secondary Source Trans. Logic', 'Secondary Source Trans. Desc.', 'Direct Target Trans. Logic', 'Direct Target Trans. Desc.', 'Secondary Target Trans. Logic', 'Secondary Target Trans. Desc.'].map(l => NI(l)), { impl: false }), L('col.lo', 'Logical Only')]),
      N('rel', 'Relationships', [L('rel.name', 'Relationship Name'), L('rel.bname', 'Relationship Business Name'), L('rel.card', 'Cardinality'), L('rel.phrases', 'Phrases'), NI('Triggers'), L('rel.definition', 'Definition'), L('rel.notes', 'Notes'), NI('Custom Properties'), L('rel.lo', 'Logical Only')]),
      N(null, 'Indexes', [NI('Name'), NI('Col. Seq.'), NI('Custom Properties'), NI('Logical Only')], { impl: false }),
      L('tbl.note', 'Notes'), L('tbl.definition', 'Definition'), NI('Primary Keys'), NI('Constraints'), L('tbl.name', 'Table Name'), L('tbl.entname', 'Entity Name'), L('tbl.owner', 'Owner Name'), NI('Object Permission', { def: false }), NI('Naming Conventions'), L('tbl.frz', 'Freeze Names'), NI('Security Properties'), NI('Custom Properties'), NI('Lines', { def: false }), NI('Display Settings', { def: false }), L('tbl.lo', 'Logical Only'),
    ]),
    N(null, 'Views', ['Owner Name', 'Comments', 'Object Permission', 'Security Properties', 'Custom Properties', 'Logical Only', 'Lines'].map(l => NI(l)), { impl: false, def: false }),
    N(null, 'User', [NI('Description'), NI('Custom Properties')], { impl: false, def: false }), N(null, 'Role', [NI('Description'), NI('Custom Properties')], { impl: false, def: false }),
    N(null, 'Shapes', [NI('Lines'), NI('Custom Properties')], { impl: false, def: false }),
    N(null, 'Entity Groups', ['Logical Name', 'Physical Name', 'Definition', 'Notes', 'Anchor', 'Contained Objects', 'Security Properties', 'Custom Properties'].map(l => NI(l)), { impl: false, def: false }),
    N('dict', 'Data Dictionary (Archos DataLabs)', [L('dict.domain', 'Domains'), L('dict.default', 'Default Values'), L('dict.rule', 'Validation Rules'), L('dict.refval', 'Allowed Values'), L('dict.att', 'Custom Properties')], { def: false }),
  ];
  // The leaf ids that are on by default (a node is on when its `def` is not false and its parent is on).
  function defaultProps(tree = CMP_PROPS, on = true, out = new Set()) {
    for (const n of tree) { const me = on && n.def !== false; if (n.id && me && n.impl !== false) out.add(n.id); if (n.kids) defaultProps(n.kids, me, out); }
    return out;
  }
  // The General Options tab: [id, label, default]
  const CMP_GENERAL = [['mergeOnlySelected', 'Merge only the selected objects', false], ['matchNative', 'Match native attributes to foreign keys', true], ['deleteNative', 'Delete the native attribute when it matches a foreign key', true], ['ignoreCase', 'Ignore case when comparing names', false], ['ignoreBinding', 'Ignore bound defaults when merging column defaults', false]];
  const CMP_NEW = [['noDefs', 'Exclude Definitions', false], ['noNotes', 'Exclude Notes', false], ['noAtt', 'Exclude Custom Properties', false]];

  // ---- schema facets: what each side can tell us (a SQLite file has no comments or constraint names; a database we read may not report CHECK constraints)
  const normChk = x => { let u = lc(String(x)).replace(/\s+/g, ' ').trim(); while (/^\(.*\)$/.test(u) && MD.balanced(u.slice(1, -1))) u = u.slice(1, -1).trim(); return u; };
  const colText = c => `${c.name} ${c.type || 'untyped'}${c.nullable ? '' : ' NOT NULL'}${c.def ? ' DEFAULT ' + c.def : ''}${c.ai ? ' IDENTITY' : ''}`;
  const fkText = x => `${x.name ? x.name + ': ' : ''}(${list(x.cols)}) → ${x.refTable}(${list(x.refCols || [])})`;
  const idxText = i => `${i.unique ? 'unique ' : ''}${i.name} (${list(i.cols)})`;
  const chkText = c => `${c.name ? c.name + ': ' : ''}${c.x}`;

  // The table-level properties of a physical model's tables (the Entity Name, Notes, Pre-SQL and Post-SQL rows): [property id, key on the schema table, label]. The schema table gets `ent` and `note` from addModelFacts.
  const PHYS_PROPS = [['tbl.entname', 'ent', 'Entity Name'], ['tbl.note', 'note', 'Notes'], ['tbl.pre', 'pre', 'Pre-SQL'], ['tbl.post', 'post', 'Post-SQL'], ['tbl.storage', 'ts', 'TABLESPACE'], ['tbl.frz', 'frz', 'Freeze Names'], ['tbl.po', 'po', 'Physical Only'], ['tbl.dng', 'dngf', 'Do Not Generate']];
  // The flags of a relationship that a physical comparison compares: [property id, key on the schema foreign key, label]. ddl.js writes nck / nfr (SQL Server) and po into the schema's foreign keys.
  const FK_PROPS = [['rel.po', 'po', 'Physical Only'], ['rel.nck', 'nck', 'NoCheck'], ['rel.nfr', 'nfr', 'Not For Replication']];
  // A comparison of a physical model against its LOGICAL model has no Physical Only / NoCheck / Not For Replication options: a logical table and relationship have none of these.
  const FLAG_LABELS = new Set(['Physical Only', 'NoCheck', 'Not For Replication']), FLAG_IDS = new Set(['tbl.po', 'tbl.dng', 'rel.po', 'rel.nck', 'rel.nfr']);
  const withoutFlags = tree => tree.filter(n => !FLAG_LABELS.has(n.label)).map(n => (n.kids ? { ...n, kids: withoutFlags(n.kids) } : n));
  const propsWithoutFlags = props => new Set([...props].filter(id => !FLAG_IDS.has(id)));
  // Physical Only tables are not offered in a physical-vs-logical comparison, nor does the logical entity made from one find a partner: it shows as missing on the physical side.
  const withoutPhysicalOnly = S => ({ ...S, tables: S.tables.filter(t => t.po !== 'Yes') });
  function addModelFacts(M, S) { // a schema read from a MODEL knows its entities' names and notes (a database or SQL file does not: those rows are only compared when both sides know them)
    for (const t of S.tables) { const e = M.e.find(x => x.id === t.key); if (e) { t.ent = e.n; t.note = e.note || ''; t.pre = t.pre || ''; t.post = t.post || ''; t.ts = (e.st && e.st.ts) || ''; t.frz = e.frz ? 'Yes' : 'No'; t.po = e.po ? 'Yes' : 'No'; t.dngf = e.dng ? 'Yes' : 'No'; } }
    S.has = { ...S.has, props: true }; return S;
  }
  // The LOGICAL side of a logical-vs-physical comparison: the schema the logical model derives for this platform (ddl.js physicalSchema of the model without its independent lists), with the table-level facts
  // read the same way. A table the logical model has no entity for is a junction table (a non-specific relationship resolved): its entity is named after the table, as the independent model's is.
  function addLogicalFacts(M, S) {
    addModelFacts(M, S);
    for (const t of S.tables) if (t.ent === undefined) Object.assign(t, { ent: t.name, note: '', pre: '', post: '', ts: '', frz: 'No', po: 'No', dngf: 'No' });
    return S;
  }
  // A row for a table or column the physical model has and the logical one cannot have (no source id): an expected difference, tagged `po` so it is not mistaken for drift. rows: compareModels' rows; mine: the physical (current) schema.
  function markPhysicalOnly(rows, mine) {
    const bare = new Set(mine.tables.filter(t => !t.src).map(t => lc(t.name))), cols = new Map(mine.tables.map(t => [lc(t.name), new Set(t.columns.filter(c => !c.src).map(c => lc(c.name)))]));
    for (const r of rows) {
      if (r.side !== 'cur') continue; const o = [...((r.a && r.a.ops) || []), ...((r.b && r.b.ops) || [])].find(x => x.table); if (!o) continue;
      const tn = typeof o.table === 'string' ? o.table : o.table && o.table.name;
      if (r.kind === 'add-table' && bare.has(lc(tn))) r.po = true; else if (r.kind === 'add-column' && o.col && (cols.get(lc(tn)) || new Set()).has(lc(o.col.name))) r.po = true;
    }
    return rows;
  }
    // The differences that bring `from` to `to`. Legacy call (no opts.props): the original set of comparisons, names matched ignoring case.
  // Wizard call: opts.props = Set of property ids to compare, opts.cur = 'from' | 'to' (which side is the current model, for direction-free row keys),
  // opts.ignoreCase, opts.forced = Map(to-side name -> from-side name) of forced table matches (normalised like names).
  function diffSchemas(from, to, d, opts = {}) {
    const items = [], notes = [], seen = new Map();
    const W = opts.props instanceof Set, on = id => !W || opts.props.has(id), won = id => W && opts.props.has(id), ci = !W || !!opts.ignoreCase;
    const H = k => W && !!(from.has && from.has[k] && to.has && to.has[k]) && !(k === 'comments' && d === 'sqlite') && !(k === 'checks' && d === 'snowflake');
    const curFrom = opts.cur === 'from', HP = W && !!(from.has && from.has.props && to.has && to.has.props); // HP: both sides come from a model, so the table-level properties (Entity Name, Notes, Pre-SQL, Post-SQL) are known
    let tcur = null; // the current side's name of the table being compared (row keys and grouping use it)
    const rk = (cls, det) => `${cls}|${lc(tcur)}|${lc(det)}`;
    const add = (kind, table, detail, label, ops, flags = {}) => {
      let id = `${kind}|${lc(table)}|${lc(detail)}`; const n = seen.get(id) || 0; seen.set(id, n + 1); if (n) id += '|' + n;
      items.push({ id, kind, table, label, ops, ...(W ? { tc: tcur === null ? table : tcur } : {}), ...flags });
    };
    const compareViews = opts.compareViewSql !== undefined ? opts.compareViewSql : d === 'sqlite';
    // Compare Options (Entity Editor): an entity can be left out entirely, or have its indexes / foreign keys left out
    const skip = new Set([...from.tables, ...to.tables].filter(t => t.cmpx && t.cmpx.all).map(t => lc(t.name)));
    if (skip.size) { from = { ...from, tables: from.tables.filter(t => !skip.has(lc(t.name))) }; to = { ...to, tables: to.tables.filter(t => !skip.has(lc(t.name))) }; }
    const tbl = on('tbl'), colOn = tbl && on('col');
    const T = tbl ? pair(from.tables, to.tables, t => t.name, ci, opts.forced) : { pairs: [], onlyFrom: [], onlyTo: [] };
    // from-side names -> to-side names, so constraints compare correctly across renames
    const tmap = new Map(T.pairs.map(([f, t]) => [lc(f.name), t.name])), cmap = new Map();
    const keyless = (f, t) => d === 'mysql' && !(f.key && t.key); // a MySQL table pair with no model keys (ids) on a side: read from a live database or a SQL file
    const colPairs = (f, t) => {
      const C = pair(f.columns, t.columns, c => c.name, ci), at = (x, c) => x.pk.findIndex(k => lc(k) === lc(c.name));
      // A side without model keys (a live database, a SQL file) has no column ids. A key column that goes while one of the same type, auto-increment and place in its key arrives is that column renamed: dropping and adding it loses its data, and ADD COLUMN ... AUTO_INCREMENT is refused (ERROR 1075).
      const [a, ...ma] = C.onlyFrom.filter(c => at(f, c) >= 0), [b, ...mb] = C.onlyTo.filter(c => at(t, c) >= 0);
      if (keyless(f, t) && a && b && !ma.length && !mb.length && at(f, a) === at(t, b) && D.canon(a.type) === D.canon(b.type) && !!a.ai === !!b.ai) {
        C.pairs.push([a, b]); C.onlyFrom = C.onlyFrom.filter(c => c !== a); C.onlyTo = C.onlyTo.filter(c => c !== b); C.guess = b;
      }
      return C;
    };
    for (const [f, t] of T.pairs) cmap.set(lc(f.name), new Map(colPairs(f, t).pairs.map(([a, b]) => [lc(a.name), b.name])));
    const mapT = n => tmap.get(lc(n)) || n;
    const mapC = (table, names) => names.map(c => (cmap.get(lc(table)) && cmap.get(lc(table)).get(lc(c))) || c);
    const lake = d === 'databricks'; // a Databricks foreign key names no referenced columns
    const fkSig = (table, fk, mapped) => `${lc(list(mapped ? mapC(table, fk.cols) : fk.cols))}>${lc(mapped ? mapT(fk.refTable) : fk.refTable)}(${lake ? '' : lc(list(mapped ? mapC(fk.refTable, fk.refCols) : fk.refCols))})`;
    const own = fk => `${lc(list(fk.cols))}>${lc(fk.refTable)}(${lake ? '' : lc(list(fk.refCols))})`; // a foreign key's own spelling: the same from either side
    const isUnique = (t, cs) => t.uniques.some(u => lc(list(u.cols)) === lc(list(cs))) || lc(list(t.pk)) === lc(list(cs));
    // Against a MySQL side without model keys (a live database or a parsed SQL file): it cannot tell UNIQUE from a unique index, and the server makes an index named as the key for each foreign key (even MyISAM, which then drops the key); neither is a separate fact.
    // An index of a foreign key (same name and columns, here or on the other side) is ignored, except on the side whose key is being dropped: it goes with the key.
    const myUniques = (x, noKeys) => { const seen = new Set(); return !noKeys ? x.uniques : [...x.uniques, ...x.indexes.filter(i => i.unique)].filter(u => { const k = lc(list(u.cols)); return !seen.has(k) && seen.add(k); }); }; // (one fact per column list)
    const myIndexes = (x, noKeys, implicit) => (!noKeys ? x.indexes : x.indexes.filter(i => !i.unique && !implicit(i)));

    const lead = (a, cs) => cs.length <= a.length && cs.every((c, i) => lc(c) === lc(a[i])); // cs are the first columns of a
    let leaving = new Set(); // the unique keys and indexes of the table being compared that this script drops (or drops and creates again): they serve no key while the others are dropped
    const idKey = j => `${lc(j.name || '')}|${lc(list(j.cols))}`;
    const serves = (x, i, cs) => lead(x.pk, cs) || [...x.uniques, ...x.indexes].some(j => lc(list(j.cols)) !== lc(list(i.cols)) && !leaving.has(idKey(j)) && lead(j.cols, cs)); // an index of x other than i, and not dropped too, that a foreign key on cs can use
    // MySQL refuses to change the type or auto-increment of a column a foreign key uses (ERROR 1833, 3780), or to drop a primary key one needs (1553): those keys of both sides (matched by `ok`) are dropped first and added back afterwards, once per key (scriptFor).
    // The key comes back as the database has it (`k`, its columns and table under their new names), not as the target defines it: a rename or an action the user did not tick is not applied here; a ticked rename is applied by byPhase.
    // A key without a name cannot be dropped (MANUAL), so it is not added back either: that would be a second key beside the one the person has not dropped.
    const bounce = (f, ok) => d !== 'mysql' ? [] : from.tables.flatMap(y => y.fks.filter(k => (y === f && ok(k.cols)) || (lc(k.refTable) === lc(f.name) && ok(k.refCols))).flatMap(k => {
      const p = T.pairs.find(([a]) => a === y), x = p && p[1].fks.find(z => fkSig(p[1].name, z) === fkSig(y.name, k, true)); // (a key that goes or arrives is another item's)
      const key = `${lc(y.name)}|${k.name ? lc(k.name) : '?' + fkSig(y.name, k)}`, drop = { phase: 11, op: 'dropFk', table: y.name, name: k.name, fk: k, aux: true, key };
      return !x ? [] : !k.name ? [drop] : [drop, { phase: 101, op: 'addFk', table: p[1].name, fk: { ...k, cols: mapC(y.name, k.cols), refTable: mapT(k.refTable), refCols: mapC(k.refTable, k.refCols) }, unique: isUnique(p[1], x.cols), aux: true, key }];
    }));
    // MySQL refuses to drop an index that a foreign key still needs unless another index serves it (ERROR 1553): the keys are dropped first and added back after the indexes of the target exist (phase 101; a key of the table itself gets an
    // index of its own when it is added). A key of another table must find a primary or unique key on exactly its referenced columns in the target (`t`; MySQL 8.4 refuses any other, ERROR 6125), else there is no valid script: MANUAL (`orphan`: the key's name).
    const exact = (a, b) => a.length === b.length && lead(a, b);
    // A foreign key of an InnoDB table (the live side's engine is read when it is not InnoDB) to a table of the database that is not InnoDB: refused. (A key on a MyISAM table is accepted and dropped, pinned.)
    const nonInno = (child, fk) => { const p = d === 'mysql' && !child.engine && T.pairs.find(([, y]) => lc(y.name) === lc(fk.refTable)); return p ? p[0].engine : undefined; };
    const hasExact = (x, cs) => exact(x.pk, cs) || myUniques(x, true).some(j => exact(j.cols, cs));
    const orphanOf = (need, t, only = () => true) => need.find(o => o.op === 'addFk' && lc(o.fk.refTable) === lc(t.name) && !hasExact(t, o.fk.refCols) && only(o));
    const fkNeeds = (f, t, i) => {
      const need = bounce(f, cs => lead(i.cols, cs) && !serves(f, i, cs)), orphan = orphanOf(need, t);
      return { ops: orphan ? [] : need, orphan: orphan && orphan.fk.name };
    };

    for (const t of T.onlyFrom) { tcur = t.name; add('drop-table', t.name, '', `Drop table ${t.name}`, [{ phase: 55, op: 'dropTable', name: t.name }], { destructive: true, rk: rk('T', t.name), show: [t.name, ''] }); }
    for (const t of T.onlyTo) {
      tcur = t.name; const par = rk('T', t.name);
      add('add-table', t.name, '', `Create table ${t.name}`, [{ phase: 70, op: 'createTable', table: t }, ...(H('comments') && on('tbl.definition') ? commentOps(t) : [])], { rk: par, show: ['', t.name] });
      if (on('rel')) for (const fk of t.fks) add('add-fk', t.name, fkSig(t.name, fk), `Add foreign key ${t.name}(${list(fk.cols)}) → ${fk.refTable}`,
        [{ phase: 95, op: 'addFk', table: t.name, fk, unique: isUnique(t, fk.cols), inlined: d === 'sqlite', ...(nonInno(t, fk) && { engine: nonInno(t, fk) }) }], { ...(d === 'sqlite' ? { note: 'created together with the table' } : {}), rk: rk('F', own(fk)), parent: par, show: ['', fkText(fk)] });
      if (on('idx')) for (const i of t.indexes) add('add-index', t.name, i.name, `Create index ${i.name} on ${t.name}`, [{ phase: 100, op: 'createIndex', table: t.name, index: i }], { rk: rk('I', i.name), parent: par, show: ['', idxText(i)] });
    }
    for (const [f, t] of T.pairs) {
      const noKeys = keyless(f, t), name = t.name, C = colOn ? colPairs(f, t) : { pairs: [], onlyFrom: [], onlyTo: [] };
      tcur = curFrom ? f.name : t.name;
      if (on('tbl.name') && lc(f.name) !== lc(t.name)) add('rename-table', f.name, t.name, `Rename table ${f.name} → ${t.name}`, [{ phase: 60, op: 'renameTable', from: f.name, to: t.name }], { rk: rk('T', tcur), show: [f.name, t.name] });
      else if (on('tbl.name') && W && ci === false && f.name !== t.name) add('rename-table', f.name, t.name, `Rename table ${f.name} → ${t.name}`, [{ phase: 60, op: 'renameTable', from: f.name, to: t.name }], { rk: rk('T', tcur), show: [f.name, t.name] });
      if (HP) for (const [id, key, label] of PHYS_PROPS) if (won(id) && (f[key] || '') !== (t[key] || '')) add('alter-prop', name, id, `Change ${label} of table ${name}`, [{ phase: 112, op: 'setProp', cls: 'entity', table: name, ftable: f.name, prop: id, value: t[key] || '' }],
        { rk: rk('Pr', id), show: [`${label}: ${f[key] || ''}`, `${label}: ${t[key] || ''}`], raw: [f[key] || '', t[key] || ''], long: ['note', 'pre', 'post'].includes(key) });
      // (MySQL refuses to drop the last column of a table, ERROR 1090: when every column is replaced, the new ones are added first, as the Modify Database script does)
      for (const c of C.onlyFrom) add('drop-column', f.name, c.name, `Drop column ${f.name}.${c.name}`, [{ phase: d === 'mysql' && !C.pairs.length && C.onlyTo.length ? 76 : 50, op: 'dropColumn', table: f.name, name: c.name, ftable: f.name }], { destructive: true, rk: rk('C', c.name), show: [colText(c), ''] });
      const gone = likelyRenames(f, C);
      for (const c of C.onlyTo) add('add-column', name, c.name, `Add column ${name}.${c.name} (${c.type || 'untyped'}${c.nullable ? '' : ', NOT NULL'})`,
        [{ phase: 75, op: 'addColumn', table: name, col: c, ftable: f.name, at: t.columns.indexOf(c), mid: t.columns.slice(t.columns.indexOf(c) + 1).some(x => C.pairs.some(([, ct]) => ct === x)), ...(gone.has(c) ? { renameOf: { table: f.name, col: gone.get(c).name } } : {}) }, ...(H('comments') && on('col.definition') && c.comment ? [{ phase: 110, op: 'comment', table: name, col: c.name, text: c.comment, tbl: t }] : [])],
        { ...(!c.nullable && !c.def && !c.ai ? { risky: 'A NOT NULL column without a default fails when the table has rows.' } : {}), ...(gone.has(c) ? { note: `looks like a rename of ${gone.get(c).name} (merging into the model keeps its business term)` } : {}), rk: rk('C', c.name), show: ['', colText(c)] });
      const aiKey = d === 'mysql' && f.columns.some(c => c.ai && f.pk.some(k => lc(k) === lc(c.name))); // MySQL keeps an AUTO_INCREMENT column in a key: DROP PRIMARY KEY on its own is refused (ERROR 1075)
      const keyGone = aiKey && f.pk.every(k => C.onlyFrom.some(c => lc(c.name) === lc(k))); // every key column is dropped: the key goes with them (DROP COLUMN comes first), and DROP PRIMARY KEY would fail (ERROR 1091)
      for (const [cf, ct] of C.pairs) {
        const cc = curFrom ? cf.name : ct.name, cxc = { ...cf.cmpx, ...ct.cmpx }; // the attribute's Compare Options (Datatype, Nullability, Identity ...): differences in a ticked property are ignored; all ticked = Do not compare object
        const inF = f.pk.some(k => lc(k) === lc(cf.name)), inT = t.pk.some(k => lc(k) === lc(ct.name));
        if (['dt', 'dom', 'nul', 'idn', 'idp'].every(k => cxc[k])) continue;
        if (on('col.name') && (lc(cf.name) !== lc(ct.name) || (W && !ci && cf.name !== ct.name))) add('rename-column', name, ct.name, `Rename column ${name}.${cf.name} → ${ct.name}`, [{ phase: 65, op: 'renameColumn', table: name, from: cf.name, to: ct.name, ftable: f.name }], { ...(C.guess === ct ? { note: `probable rename: key column ${cf.name} and ${ct.name} have the same type and place in the key, and a database has no column ids; renamed, so the data stays` } : {}), rk: rk('Cn', cc), show: [cf.name, ct.name] });
        const ch = {};
        if (on('col.datatype') && !cxc.dt && D.canon(cf.type) !== D.canon(ct.type)) ch.type = true;
        if (on('col.nullability') && !cxc.nul && cf.nullable !== ct.nullable) ch.nullable = true;
        if (on('col.default') && normDef(cf.def, d) !== normDef(ct.def, d)) ch.def = true;
        if (on('col.identity') && !cxc.idn && !!cf.ai !== !!ct.ai) ch.ai = true;
        const cm = H('comments') && on('col.definition') && (cf.comment || '') !== (ct.comment || ''), late = d === 'mysql' && ch.ai && ct.ai && !inF && inT; // (late: after the key change, which is written after the column changes)
        if (Object.keys(ch).length || cm) {
          const parts = [ch.type && `type ${cf.type || 'untyped'} → ${ct.type || 'untyped'}`, ch.nullable && (ct.nullable ? 'allow NULL' : 'NOT NULL'), ch.def && `default ${cf.def || 'none'} → ${ct.def || 'none'}`, ch.ai && (ct.ai ? 'auto-increment on' : 'auto-increment off'), cm && 'definition changed'].filter(Boolean);
          // PostgreSQL refuses to change the type of a column a view uses: drop those views first and recreate them afterwards
          const viewOps = ch.type && d === 'postgres' ? from.views.filter(v => !MD.viewProblem(v.sql)).filter(v => new RegExp('\\b' + f.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(v.sql))
            .flatMap(v => [{ phase: 30, op: 'dropView', name: v.name, aux: 'view' }, { phase: 105, op: 'createView', view: v, aux: 'view' }]) : [];
          add('alter-column', name, ct.name, `Change ${name}.${ct.name}: ${parts.join('; ')}${viewOps.length ? ' (dependent views are dropped and recreated)' : ''}`,
            [...(Object.keys(ch).length ? [{ phase: late ? 86 : 80, op: 'alterColumn', table: name, from: cf, to: ct, changes: ch, ftable: f.name, ...(late && { late }) }] : []),
              // (MySQL: a column that leaves a key that holds an AUTO_INCREMENT column keeps NOT NULL until the key is changed, in one statement at phase 85: it is modified again after)
              ...(aiKey && ch.nullable && ct.nullable && t.pk.length && inF && !inT ? [{ phase: 87, op: 'alterColumn', table: name, from: cf, to: ct, changes: ch, ftable: f.name, late: true, aux: true }] : []), ...(cm ? [{ phase: 110, op: 'comment', table: name, col: ct.name, text: ct.comment || '', tbl: t, from: cf, to: ct }] : []), ...viewOps, ...(ch.type || ch.ai ? bounce(f, cs => cs.some(c => lc(c) === lc(cf.name))) : [])],
            { ...(ch.type || (ch.nullable && !ct.nullable) ? { risky: 'Existing rows may not convert or may contain NULLs.' } : {}), rk: rk('C', cc), show: [colText(cf), colText(ct)] });
        }
      }
      if (on('tbl.pk') && lc(list(mapC(f.name, f.pk))) !== lc(list(t.pk))) { // (a key of another table that the new key cannot serve: MANUAL, the key and the primary key stay as they are)
        // (a server that accepts a key on a non-unique key, `has.fkAnyKey`: 8.0, or restrict_fk_on_non_standard_key=OFF, takes the key back as it is; a file or a model says nothing, so it is the strict 8.4 rule. Only a key that the old primary key served exactly is made worse by this script)
        const need = bounce(f, cs => lead(f.pk, cs)), bad = !(from.has && from.has.fkAnyKey) && orphanOf(need, t, o => hasExact(f, need.find(x => x.op === 'dropFk' && x.key === o.key).fk.refCols)), orphan = bad && bad.fk.name;
        add('change-pk', name, '', `Change primary key of ${name}: (${list(f.pk)}) → (${list(t.pk)})`,
        [...(f.pk.length ? [{ phase: 40, op: 'dropPk', table: f.name, name: f.pkName, cols: f.pk, ...(aiKey && { aiKey, joined: !!t.pk.length, keyGone }), ...(bad && { orphan }) }] : []), ...(t.pk.length ? [{ phase: 85, op: 'addPk', table: name, cols: t.pk, pkName: t.pkName, ...(aiKey && { aiKey, keyGone }), ...(bad && { orphan }) }] : []),
          ...(bad ? [] : need)], { risky: 'Changing a primary key can fail on existing data and breaks foreign keys that use it.', rk: rk('PK', ''), show: [`(${list(f.pk)})`, `(${list(t.pk)})`] }); }
      else if (on('tbl.pk') && H('names') && d !== 'mysql' && f.pk.length && t.pk.length && f.pkName && t.pkName && lc(f.pkName) !== lc(t.pkName))
        add('rename-constraint', name, 'pk', `Rename primary key ${f.pkName} → ${t.pkName} on ${name}`, [{ phase: 66, op: 'renameConstraint', table: name, from: f.pkName, to: t.pkName, what: 'pk', cols: t.pk }], { rk: rk('PK', ''), show: [f.pkName, t.pkName] });
      // The unique keys and indexes compared first: which of them this script drops decides whether a foreign key still has an index (ERROR 1553: two redundant indexes dropped together each looked like the other's stand-in).
      const none = { pairs: [], onlyFrom: [], onlyTo: [] }, cx = { ...f.cmpx, ...t.cmpx };
      const tk = new Set(t.fks.map(k => fkSig(name, k))), fcols = i => mapC(f.name, i.cols), kf = i => keyOf(i, f, fcols(i)), kt = i => keyOf(i, t, i.cols);
      const U = on('tbl.constraints') ? pair(myUniques(f, noKeys).map(u => ({ ...u, sig: lc(list(mapC(f.name, u.cols))) })), myUniques(t, noKeys).map(u => ({ ...u, sig: lc(list(u.cols)) })), u => u.sig) : none;
      // (an index the target also defines under that name, with other columns, is not "the key's own": the server may have made it, or a person; the pair is rebuilt: DROP INDEX then CREATE INDEX, else the name is taken, ERROR 1061)
      const tIdx = cx.idx ? [] : myIndexes(t, noKeys, i => kt(i) || keyOf(i, f, i.cols)), tNames = new Set(tIdx.map(i => lc(i.name)));
      const I = on('idx') ? pair(cx.idx ? [] : myIndexes(f, noKeys, i => !tNames.has(lc(i.name)) && (kt(i) || (kf(i) && tk.has(fkSig(f.name, kf(i), true))))), tIdx, i => i.name, ci) : none;
      const rebuilt = I.pairs.filter(([a, b]) => (on('idx.cols') && lc(list(mapC(f.name, a.cols))) !== lc(list(b.cols))) || !!a.unique !== !!b.unique || (on('idx.name') && lc(a.name) !== lc(b.name)));
      leaving = new Set([...U.onlyFrom, ...I.onlyFrom, ...rebuilt.map(([a]) => a)].map(idKey));
      if (on('tbl.constraints')) {
        for (const u of U.onlyFrom) {
          const { ops, orphan } = fkNeeds(f, t, u);
          add('drop-unique', f.name, u.sig, `Drop unique (${list(u.cols)}) on ${f.name}`, [{ phase: 25, op: 'dropUnique', table: f.name, name: u.name, cols: u.cols, ...(orphan && { orphan }) }, ...ops], { rk: rk('U', list(u.cols)), show: [`(${list(u.cols)})`, ''] });
        }
        for (const u of U.onlyTo) add('add-unique', name, u.sig, `Add unique (${list(u.cols)}) on ${name}`, [{ phase: 90, op: 'addUnique', table: name, cols: u.cols }], { risky: 'Fails if existing rows contain duplicates.', rk: rk('U', list(u.cols)), show: ['', `(${list(u.cols)})`] });
        if (H('checks') && f.checks && t.checks) {
          const fc = [...f.checks], tc2 = [...t.checks], matched = [];
          for (const y of [...tc2]) { const i = fc.findIndex(x => normChk(x.x) === normChk(y.x)); if (i >= 0) { matched.push([fc[i], y]); fc.splice(i, 1); tc2.splice(tc2.indexOf(y), 1); } }
          const alt = [];
          for (const y of [...tc2]) { const i = y.name ? fc.findIndex(x => x.name && lc(x.name) === lc(y.name)) : -1; if (i >= 0) { alt.push([fc[i], y]); fc.splice(i, 1); tc2.splice(tc2.indexOf(y), 1); } }
          for (const x of fc) add('drop-check', f.name, x.name || normChk(x.x), `Drop check constraint ${chkText(x)} on ${f.name}`, [{ phase: 22, op: 'dropCheck', table: f.name, check: x }], { rk: rk('K', x.name || normChk(x.x)), show: [chkText(x), ''] });
          for (const y of tc2) add('add-check', name, y.name || normChk(y.x), `Add check constraint ${chkText(y)} on ${name}`, [{ phase: 92, op: 'addCheck', table: name, check: y }], { risky: 'Fails if existing rows violate the constraint.', rk: rk('K', y.name || normChk(y.x)), show: ['', chkText(y)] });
          for (const [x, y] of alt) add('alter-check', name, y.name, `Change check constraint ${y.name} on ${name}: ${x.x} → ${y.x}`, [{ phase: 22, op: 'dropCheck', table: f.name, check: x }, { phase: 92, op: 'addCheck', table: name, check: y }], { risky: 'Fails if existing rows violate the constraint.', rk: rk('K', curFrom ? x.name : y.name), show: [chkText(x), chkText(y)] });
          if (H('names')) for (const [x, y] of matched) if (x.name && y.name && lc(x.name) !== lc(y.name)) add('rename-constraint', name, 'ck:' + y.name, `Rename check constraint ${x.name} → ${y.name} on ${name}`,
            [{ phase: 66, op: 'renameConstraint', table: name, from: x.name, to: y.name, what: 'ck', check: y, fromCheck: x }], { rk: rk('K', curFrom ? x.name : y.name), show: [x.name, y.name] });
        }
      }
      if (on('rel')) {
        const cx = { ...f.cmpx, ...t.cmpx };
        const F = pair((cx.fk ? [] : f.fks).map(x => ({ ...x, sig: fkSig(f.name, x, true) })), (cx.fk ? [] : t.fks).map(x => ({ ...x, sig: fkSig(name, x) })), x => x.sig);
        // A live MyISAM table stores no foreign keys: a key the other side has can never be added (the server accepts the clause and drops it, so Compare offered it forever), so those keys are not offered; ONE note per table says how to make them storable.
        const myi = x => d === 'mysql' && /^myisam$/i.test(x.engine || '');
        if (myi(f) || myi(t)) { if (myi(f) && F.onlyTo.length) add('add-fk', f.name, 'myisam', `Foreign keys of MyISAM table ${f.name} cannot be stored (${F.onlyTo.length})`, [{ phase: 95, op: 'myisamFks', table: f.name, fks: F.onlyTo.map(x => x.name || list(x.cols)) }], { rk: rk('F', 'myisam'), show: ['', `${F.onlyTo.length} foreign key(s)`] }); F.onlyFrom = []; F.onlyTo = []; }
        for (const x of F.onlyFrom) add('drop-fk', f.name, x.sig, `Drop foreign key ${f.name}(${list(x.cols)}) → ${x.refTable}`, [{ phase: 10, op: 'dropFk', table: f.name, name: x.name, fk: x }], { rk: rk('F', own(x)), show: [fkText(x), ''] });
        for (const x of F.onlyTo) add('add-fk', name, x.sig, `Add foreign key ${name}(${list(x.cols)}) → ${x.refTable}`, [{ phase: 95, op: 'addFk', table: name, fk: x, unique: isUnique(t, x.cols), ...(nonInno(f, x) && { engine: nonInno(f, x) }) }], { risky: 'Fails if existing rows violate the constraint.', rk: rk('F', own(x)), show: ['', fkText(x)] });
        if (HP) for (const [id, key, label] of FK_PROPS) if (won(id)) for (const [x, y] of F.pairs) if (!!x[key] !== !!y[key]) // a flag-only difference has no SQL: it changes the model only
          add('alter-prop', name, `${id}|${y.sig}`, `Change ${label} of foreign key ${name}(${list(y.cols)})`, [{ phase: 112, op: 'setFkFlag', table: name, ftable: f.name, fk: y, flag: key, value: !!y[key] }], { rk: rk('F', own(curFrom ? x : y) + '|' + key), show: [`${label}: ${x[key] ? 'Yes' : 'No'}`, `${label}: ${y[key] ? 'Yes' : 'No'}`] });
        if (H('names') && on('rel.name')) for (const [x, y] of F.pairs) if (x.name && y.name && lc(x.name) !== lc(y.name))
          add('rename-constraint', name, 'fk:' + y.name, `Rename foreign key ${x.name} → ${y.name} on ${name}`, [{ phase: 66, op: 'renameConstraint', table: name, from: x.name, to: y.name, what: 'fk', fk: y, fromFk: x, ftable: f.name, unique: isUnique(t, y.cols), ...(d === 'mysql' && { key: `${lc(f.name)}|${lc(x.name)}` }) }], { rk: rk('F', own(curFrom ? x : y)), show: [fkText(x), fkText(y)], rename: { table: name, from: x.name, to: y.name } });
      }
      if (on('idx')) {
        for (const i of I.onlyFrom) { const { ops, orphan } = fkNeeds(f, t, i); add('drop-index', f.name, i.name, `Drop index ${i.name} on ${f.name}`, [{ phase: 20, op: 'dropIndex', table: f.name, name: i.name, cols: i.cols, ...(orphan && { orphan }) }, ...ops], { rk: rk('I', i.name), show: [idxText(i), ''] }); }
        // (an index of the database this comparison cannot read (descending, prefix, expression, FULLTEXT) is not absent: the same name would be refused, ERROR 1061)
        for (const i of I.onlyTo) { const u = (f.unread || []).find(x => x.index && lc(x.index) === lc(i.name)); add('add-index', name, i.name, `Create index ${i.name} on ${name}`, [{ phase: 100, op: 'createIndex', table: name, index: i, ...(u && { opaque: u.text }) }], { rk: rk('I', i.name), show: ['', idxText(i)] }); }
        for (const [a, b] of rebuilt) // (an index that is hidden stays hidden: INVISIBLE / IGNORED)
        { const { ops, orphan } = fkNeeds(f, t, a); add('alter-index', name, b.name, `Rebuild index ${b.name} on ${name}`, [{ phase: 20, op: 'dropIndex', table: f.name, name: a.name, cols: a.cols, ...(orphan && { orphan }) }, { phase: 100, op: 'createIndex', table: name, index: a.hidden ? { ...b, hidden: a.hidden } : b, ...(orphan && { orphan }) }, ...ops], { rk: rk('I', curFrom ? a.name : b.name), show: [idxText(a), idxText(b)] }); }
      }
      if (H('comments') && on('tbl.definition') && (f.comment || '') !== (t.comment || '')) add('alter-comment', name, '', `Change definition of table ${name}`, [{ phase: 110, op: 'comment', table: name, text: t.comment || '', tbl: t }], { rk: rk('D', ''), show: [f.comment || '', t.comment || ''] });
    }
    tcur = null;
    const V = on('view') ? pair(from.views, to.views, v => v.name, ci) : { pairs: [], onlyFrom: [], onlyTo: [] };
    for (const v of V.onlyFrom) add('drop-view', v.name, '', `Drop view ${v.name}`, [{ phase: 30, op: 'dropView', name: v.name }], { rk: `V|${lc(v.name)}`, show: [v.name, ''] });
    for (const v of V.onlyTo) add('add-view', v.name, '', `Create view ${v.name}`, [{ phase: 105, op: 'createView', view: v }], { rk: `V|${lc(v.name)}`, show: ['', v.name] });
    for (const [a, b] of V.pairs) {
      const vk = `V|${lc(curFrom ? a.name : b.name)}`;
      if (lc(a.name) !== lc(b.name)) add('rename-view', a.name, b.name, `Rename view ${a.name} → ${b.name}`, [{ phase: 30, op: 'dropView', name: a.name }, { phase: 105, op: 'createView', view: b }], { rk: vk, show: [a.name, b.name] });
      else if (compareViews && normView(a.sql) !== normView(b.sql)) add('replace-view', a.name, '', `Change definition of view ${a.name}`, [{ phase: 30, op: 'dropView', name: a.name }, { phase: 105, op: 'createView', view: b }], { rk: vk, show: [a.name, b.name] });
    }
    if (!compareViews && V.pairs.length) notes.push('Definitions of views that exist on both sides are not compared: the database rewrites view SQL, so a text comparison would report false differences.');
    return { items, notes };
  }
  // COMMENT ops for a table created by a comparison: its definition and its columns' (MySQL and Databricks write column comments inside the CREATE TABLE).
  function commentOps(t) { return [...(t.comment ? [{ phase: 110, op: 'comment', table: t.name, text: t.comment, tbl: t }] : []), ...t.columns.filter(c => c.comment).map(c => ({ phase: 110, op: 'comment', table: t.name, col: c.name, text: c.comment, tbl: t, to: c, fresh: true }))]; }

  // ---------------- SQL ----------------
  const MAN = reason => ({ manual: reason });
  // ALTER COLUMN for Oracle, SQL Server and Db2. Returns statements and/or MAN() entries. Anything these engines cannot do in place is MANUAL, never guessed.
  // Databricks and Snowflake: one statement per change. (Databricks changes types only where the table's column mapping and widening rules allow it.)
  function alterLake(o, d, T, col) {
    const c = o.to, ch = o.changes, sf = d === 'snowflake', out = [];
    if (ch.type) out.push(sf ? `ALTER TABLE ${T} ALTER COLUMN ${col} SET DATA TYPE ${c.type};` : `ALTER TABLE ${T} ALTER COLUMN ${col} TYPE ${c.type};`);
    if (ch.nullable) out.push(`ALTER TABLE ${T} ALTER COLUMN ${col} ${c.nullable ? 'DROP' : 'SET'} NOT NULL;`);
    if (ch.def) out.push(c.def ? `ALTER TABLE ${T} ALTER COLUMN ${col} SET DEFAULT ${c.def};` : `ALTER TABLE ${T} ALTER COLUMN ${col} DROP DEFAULT;`);
    if (ch.ai) out.push(MAN(`${sf ? 'Snowflake' : 'Databricks'} cannot switch ${o.table}.${c.name} to or from an identity column. Recreate the column.`));
    return out.length ? out : MAN(`Nothing to run for ${o.table}.${c.name}.`);
  }
  function alterOther(o, d, T, col) {
    const c = o.to, ch = o.changes, q = n => D.quoteId(d, n), out = [];
    if (d === 'oracle') { // one MODIFY; NULL / NOT NULL only when it changes (Oracle rejects restating the current state)
      const parts = [ch.type && c.type, ch.def && (c.def ? `DEFAULT ${c.def}` : 'DEFAULT NULL'), ch.nullable && (c.nullable ? 'NULL' : 'NOT NULL')].filter(Boolean);
      if (parts.length) out.push(`ALTER TABLE ${T} MODIFY (${col} ${parts.join(' ')});`);
      if (ch.ai) out.push(MAN(`Oracle: switching ${o.table}.${c.name} ${c.ai ? 'to' : 'off'} an identity column needs ALTER TABLE ... MODIFY (...${c.ai ? ' GENERATED BY DEFAULT AS IDENTITY' : ' DROP IDENTITY'}) after checking the column's data and default; not generated.`));
    } else if (d === 'sqlserver') {
      if (ch.type && o.from && o.from.def) out.push(MAN(`SQL Server refuses to change the type of ${o.table}.${c.name} while it has a DEFAULT constraint (Msg 5074): drop that constraint, run ALTER COLUMN ${col} ${c.type} ${c.nullable ? 'NULL' : 'NOT NULL'}, and add the default back.`)); // (a live database does not tell the constraint's name)
      else if (ch.type || ch.nullable) out.push(`ALTER TABLE ${T} ALTER COLUMN ${col} ${c.type} ${c.nullable ? 'NULL' : 'NOT NULL'};`); // the type and nullability are always restated together
      if (ch.def) out.push(MAN(`SQL Server keeps a default as a named constraint: drop the old DEFAULT constraint of ${o.table}.${c.name} and ${c.def ? 'add DEFAULT ' + c.def : 'leave it dropped'}.`));
      if (ch.ai) out.push(MAN(`SQL Server cannot add or remove IDENTITY on the existing column ${o.table}.${c.name}. Recreate the column or the table.`));
    } else { // db2
      if (ch.type) out.push(`ALTER TABLE ${T} ALTER COLUMN ${col} SET DATA TYPE ${c.type};`);
      if (ch.nullable) out.push(`ALTER TABLE ${T} ALTER COLUMN ${col} ${c.nullable ? 'DROP' : 'SET'} NOT NULL;`);
      if (ch.def) out.push(c.def ? `ALTER TABLE ${T} ALTER COLUMN ${col} SET DEFAULT ${c.def};` : `ALTER TABLE ${T} ALTER COLUMN ${col} DROP DEFAULT;`);
      if (ch.type || ch.nullable) out.push(`CALL SYSPROC.ADMIN_CMD(${D.strLit(d, 'REORG TABLE ' + q(o.table))});`); // Db2 leaves the table reorg-pending after these changes
      if (ch.ai) out.push(MAN(`Db2: switching ${o.table}.${c.name} ${c.ai ? 'to' : 'off'} an identity column is not generated. Recreate the column.`));
    }
    return out;
  }
  const hasRename = d => d === 'postgres' || d === 'oracle' || d === 'snowflake';
  // A definition (comment) change or a new table's comments. MySQL and Databricks write them inside CREATE TABLE / ALTER COLUMN; SQLite has none.
  function commentSql(o, d, g) {
    if (d === 'sqlite') return [];
    // A PostgreSQL-dialect target whose platform version is unknown may read a backslash in a literal as an escape (PostgreSQL 8.x, Redshift, Greenplum): the text is not written, it becomes a MANUAL note.
    if (d === 'postgres' && !g.pf && /\\/.test(String(o.text))) throw new Error('A description with a backslash is not written for a PostgreSQL-family target whose platform version is unknown (its literals may read a backslash as an escape); add it by hand.');
    const T = D.quoteId(d, o.table), q = n => D.quoteId(d, n);
    if (d === 'mysql') {
      if (o.fresh) return [];
      if (!o.col) return `ALTER TABLE ${T} COMMENT = ${D.strLit(d, o.text)};`;
      const c = (o.tbl.columns.find(x => x.name === o.col)) || o.to; return c ? `ALTER TABLE ${T} MODIFY COLUMN ${D.colDef({ ...c, comment: o.text }, d, g)};` : [];
    }
    if (d === 'databricks' && o.col) return o.fresh ? [] : `ALTER TABLE ${T} ALTER COLUMN ${q(o.col)} COMMENT ${D.strLit(d, o.text)};`;
    const t = { name: o.table, comment: o.col ? undefined : o.text, columns: o.col ? [{ name: o.col, comment: o.text }] : [] };
    const r = D.commentStmts(t, d, { ...g, comments: true, colComments: true }, n => D.quoteId(d, n));
    return [...r.col, ...r.tbl].map(x => x + ';');
  }
  // Db2 for z/OS 13.x (flag modLayout 'zos', ZOS13_modify.sql): every table and column name double-quoted (a constraint name only when it needs it), the table without its key, the key as ADD CONSTRAINT
  // + a unique index (Alter Index SQL), the foreign key unnamed and ENFORCED, each statement ending in a blank line and a line with only `;`. The type's name in lower case, its size as it is (integer, clob(1M)).
  const zosOf = g => ((g.pf && PL.profileById(g.pf)) || { flags: {} }).flags.modLayout === 'zos';
  const ZQ = n => String(n).split('.').map(p => '"' + p.replace(/"/g, '""') + '"').join('.'), ZC = a => a.map(ZQ).join(', ');
  function zosCreate(t, d, g) {
    const parts = t.columns.map(c => { const [, ty, rest] = D.colParts(c, d, g); return [ZQ(c.name), ty.replace(/^[^(]*/, x => x.toLowerCase()), String(rest || '').replace('\n\u0001', ' ')]; }), w1 = Math.max(...parts.map(p => p[0].length)) + 1, w2 = Math.max(0, ...parts.filter(p => p[2]).map(p => p[1].length)) + 2; // (the type column is as wide as the longest type that has something after it)
    const lines = [...parts.map(([n, ty, r]) => n.padEnd(w1) + (r ? ty.padEnd(w2) + r : ty)), ...t.uniques.map(u => `UNIQUE (${ZC(u.cols)})`), ...D.tableChecks(t, d, g)];
    return `CREATE TABLE ${ZQ(t.name)}\n(\n    ${lines.join(',\n    ')}\n)\n\n;`;
  }
  const zosPkIndex = (o, d, g) => (o.pkName ? `\nCREATE UNIQUE INDEX ${D.quoteId(d, o.pkName, g)}\n    ON ${ZQ(o.table)}(${ZC(o.cols)})\n    GBPCACHE CHANGED\n    PADDED\n    CLOSE YES\n\n;` : null);
  const createSql = (t, d, g, o) => D.emitTable(t, d, g, o) + (d === 'postgres' ? '\nWITH (\n    OIDS=false\n);' : ';');
  // A key read from a live database names its referential actions in words (db.js: the neutral schema of the reverse engineer); the generator writes the model's codes. Written as read, a key added back would lose its ON DELETE / ON UPDATE.
  const RI_CODE = { RESTRICT: 'R', CASCADE: 'C', 'SET NULL': 'SN', 'SET DEFAULT': 'SD' };
  const riCodes = fk => ({ ...fk, ...(RI_CODE[fk.onDelete] && { onDelete: RI_CODE[fk.onDelete] }), ...(RI_CODE[fk.onUpdate] && { onUpdate: RI_CODE[fk.onUpdate] }) });
  function opSql(o, d, g = CG) {
    if (o.fk && (o.fk.onDelete || o.fk.onUpdate)) o = { ...o, fk: riCodes(o.fk) };
    const q = n => D.quoteId(d, n), T = typeof o.table === 'string' ? q(o.table) : undefined, cs = a => a.map(q).join(', '); // createTable carries the table object, not a name
    switch (o.op) {
      case 'createTable': { const k = (o.table.checks || []).find(c => chkProblem(c.x)); if (k) return MAN(`CREATE TABLE ${o.table.name}: its CHECK condition ${chkProblem(k.x)}; not written.`); return zosOf(g) ? zosCreate(o.table, d, g) : createSql(o.table, d, g); } // PostgreSQL: WITH (OIDS=false) (accepted by every supported version)
      case 'dropTable': return `DROP TABLE ${q(o.name)};`;
      case 'renameTable':
        if (d === 'sqlserver') return `EXEC sp_rename ${D.strLit(d, q(o.from))}, ${D.strLit(d, o.to)};`; // the new name is given unquoted, or the brackets become part of it
        return d === 'mysql' || d === 'db2' ? `RENAME TABLE ${q(o.from)} TO ${q(o.to)};` : `ALTER TABLE ${q(o.from)} RENAME TO ${q(o.to)};`;
      case 'addColumn':
        if (d === 'sqlite' && (o.col.ai || (!o.col.nullable && !o.col.def))) return MAN(`SQLite cannot add column ${o.table}.${o.col.name} (NOT NULL without a default, or auto-increment). Recreate the table.`);
        return `ALTER TABLE ${T} ADD ${d === 'oracle' || d === 'sqlserver' ? '' : 'COLUMN '}${D.colDef(o.col, d, g)};`; // Oracle and SQL Server have no COLUMN keyword here
      case 'dropColumn': return `ALTER TABLE ${T} DROP COLUMN ${q(o.name)};`;
      case 'renameColumn': return d === 'sqlserver' ? `EXEC sp_rename ${D.strLit(d, q(o.table) + '.' + q(o.from))}, ${D.strLit(d, o.to)}, N'COLUMN';` : `ALTER TABLE ${T} RENAME COLUMN ${q(o.from)} TO ${q(o.to)};`;
      case 'alterColumn': {
        const c = o.to, col = q(c.name), ch = o.changes;
        if (d === 'sqlite') return MAN(`SQLite cannot alter column ${o.table}.${c.name}. Recreate the table.`);
        if (d === 'mysql') return `ALTER TABLE ${T} MODIFY COLUMN ${D.colDef(c, d, g)};`;
        if (D.LAKE[d]) return alterLake(o, d, T, col);
        if (d === 'oracle' || d === 'sqlserver' || d === 'db2') return alterOther(o, d, T, col);
        // PostgreSQL cannot always cast an existing default to the new type: drop it first and put it back afterwards
        const parkDef = ch.type && o.from.def;
        return [
          parkDef && `ALTER TABLE ${T} ALTER COLUMN ${col} DROP DEFAULT;`,
          ch.type && `ALTER TABLE ${T} ALTER COLUMN ${col} TYPE ${c.type} USING ${col}::${c.type};`,
          ch.nullable && `ALTER TABLE ${T} ALTER COLUMN ${col} ${c.nullable ? 'DROP' : 'SET'} NOT NULL;`,
          (ch.def || parkDef) && (c.def ? `ALTER TABLE ${T} ALTER COLUMN ${col} SET DEFAULT ${c.def};` : !parkDef && `ALTER TABLE ${T} ALTER COLUMN ${col} DROP DEFAULT;`),
          ch.ai && (c.ai ? `ALTER TABLE ${T} ALTER COLUMN ${col} ADD GENERATED BY DEFAULT AS IDENTITY;` : `ALTER TABLE ${T} ALTER COLUMN ${col} DROP IDENTITY IF EXISTS;\nALTER TABLE ${T} ALTER COLUMN ${col} DROP DEFAULT;`),
        ].filter(Boolean).join('\n');
      }
      case 'dropPk':
        if (o.orphan) return MAN(`The primary key of ${o.table} is not changed: foreign key ${o.orphan} needs a primary or unique key on exactly the columns it references, and the new key is not one (MySQL 8.4 refuses to add the key back, ERROR 6125, after the key was dropped). Add such a unique key, or drop the foreign key, and change the primary key by hand.`);
        if (o.aiKey) return o.joined || o.keyGone ? [] : MAN(`MySQL refuses to drop the primary key of ${o.table} while it holds an AUTO_INCREMENT column. Remove the auto-increment and the key by hand.`); // (a new key drops and adds it in one statement, below)
        if (d === 'mysql' || d === 'oracle' || d === 'db2' || D.LAKE[d]) return `ALTER TABLE ${T} DROP PRIMARY KEY;`;
        if (d === 'postgres' && o.name) return `ALTER TABLE ${T} DROP CONSTRAINT IF EXISTS ${q(o.name)} CASCADE;`; // with CASCADE once: PostgreSQL refuses the word repeated
        if (d === 'sqlserver' && o.name) return `ALTER TABLE ${T} DROP CONSTRAINT ${q(o.name)};`;
        return MAN(`Cannot drop the primary key of ${o.table}: ${d === 'sqlite' ? 'SQLite cannot alter keys. Recreate the table' : 'its constraint name is unknown'}.`);
      case 'pkIndex': return zosPkIndex(o, d, g) || [];
      case 'addPk': if (o.orphan) return []; if (o.aiKey) return `ALTER TABLE ${T} ${o.keyGone ? '' : 'DROP PRIMARY KEY, '}ADD PRIMARY KEY (${cs(o.cols)});`; if (zosOf(g)) return `\nALTER TABLE ${ZQ(o.table)}\n    ADD ${g.named && o.pkName ? 'CONSTRAINT ' + D.quoteId(d, o.pkName, g) + ' ' : ''}PRIMARY KEY(${ZC(o.cols)})\n\n;`; if (g.named && o.pkName && d !== 'mysql' && d !== 'sqlite') return `ALTER TABLE ${T} ADD CONSTRAINT ${q(o.pkName)} PRIMARY KEY (${cs(o.cols)});`; if (d === 'databricks') return `ALTER TABLE ${T} ADD CONSTRAINT ${q('pk_' + String(o.table).split('.').pop())} PRIMARY KEY (${cs(o.cols)});`; return d === 'sqlite' ? MAN(`SQLite cannot add a primary key to ${o.table}. Recreate the table.`) : `ALTER TABLE ${T} ADD PRIMARY KEY (${cs(o.cols)});`;
      case 'addUnique': if (d === 'databricks') return MAN(`DataLabs does not export UNIQUE constraints for Databricks, so ${o.table}(${cs(o.cols)}) is not in the script.`); return d === 'sqlite' ? `CREATE UNIQUE INDEX ${q('uq_' + o.table + '_' + o.cols.join('_'))} ON ${T} (${cs(o.cols)});` : `ALTER TABLE ${T} ADD ${d === 'mysql' && o.name ? `CONSTRAINT ${q(o.name)} ` : ''}UNIQUE (${cs(o.cols)});`; // (MySQL: o.name, the name of a key of a table rebuilt here, is the name of its index)
      case 'dropUnique':
        if (o.orphan) return MAN(`MySQL refuses to drop the unique key (${list(o.cols)}) of ${o.table}: foreign key ${o.orphan} needs an index on those columns and the target has none. Add an index, or drop the foreign key, by hand.`);
        if (!o.name) return MAN(`Cannot drop the unique constraint (${list(o.cols)}) on ${o.table}: its name is unknown.`);
        return d === 'mysql' ? `ALTER TABLE ${T} DROP INDEX ${q(o.name)};` : d === 'sqlite' ? `DROP INDEX ${q(o.name)};` : `ALTER TABLE ${T} DROP CONSTRAINT ${q(o.name)};`;
      case 'myisamFks': return MAN(`Table ${o.table} is a MyISAM table, which stores no foreign keys: ${o.fks.length} foreign key(s) (${o.fks.slice(0, 5).join(', ')}${o.fks.length > 5 ? ', ...' : ''}) are not created. Convert the table by hand first: ALTER TABLE ${T} ENGINE=INNODB; then compare again.`);
      case 'addFk': if (o.engine) return MAN(`Foreign key ${o.fk.name || ''} of ${o.table} is not created: ${o.fk.refTable} is a ${o.engine} table, and a foreign key can only reference an InnoDB table (ERROR 1824). Convert ${o.fk.refTable} to InnoDB by hand first.`); if (D.LAKE[d]) return `ALTER TABLE ${T} ADD CONSTRAINT ${q(o.fk.name || D.fold(d, 'fk_' + String(o.table).split('.').pop() + '_' + o.fk.cols.join('_')))} FOREIGN KEY (${cs(o.fk.cols)}) REFERENCES ${q(o.fk.refTable)} (${cs(o.fk.refCols)});`; if (zosOf(g)) return `\nALTER TABLE ${ZQ(o.table)}\n    ADD \n    FOREIGN KEY (${ZC(o.fk.cols)})\n    REFERENCES ${ZQ(o.fk.refTable)} (${ZC(o.fk.refCols)})${D.riClause(d, o.fk, g)}\n    ${PL.profileById(g.pf).flags.fkTail.slice(1)}\n\n;`; if (d === 'sqlite') return MAN(`SQLite cannot add a foreign key to the existing table ${o.table}. Recreate the table.`);
        // a created SQL Server foreign key writes WITH NOCHECK (unnamed; ; ends it, as every statement of these scripts) and never NOT FOR REPLICATION or a NOCHECK CONSTRAINT batch. Oracle's flags are written as in Generate Database.
        if (d === 'sqlserver' && o.fk.nck) return `ALTER TABLE ${T}\n    WITH NOCHECK\n    ADD \n    FOREIGN KEY (${cs(o.fk.cols)})\n    REFERENCES ${q(o.fk.refTable)} (${cs(o.fk.refCols)})${D.riClause(d, o.fk, g)};`;
        return D.emitFk({ name: o.table }, d === 'sqlserver' ? { ...o.fk, nfr: false } : o.fk, d) + ';';
      case 'dropFk':
        if (d === 'sqlite' || !o.name) return MAN(`Cannot drop the foreign key ${o.table}(${list(o.fk.cols)}) → ${o.fk.refTable}: ${d === 'sqlite' ? 'SQLite cannot alter foreign keys. Recreate the table' : 'its constraint name is unknown'}.${o.aux && !o.name ? ' The script does not add it back (it would be a second key if this one is not dropped): drop it by hand before the changes below, and add it again by hand after them.' : ''}`);
        return d === 'mysql' ? `ALTER TABLE ${T} DROP FOREIGN KEY ${q(o.name)};` : `ALTER TABLE ${T} DROP CONSTRAINT ${q(o.name)};`;
      case 'createIndex': if (o.opaque) return MAN(`Index ${o.index.name} of ${o.table} is not created: the database already has an index of that name that this comparison cannot read (${o.opaque}), and the server refuses a second one (ERROR 1061). Drop it and create the model's index by hand if they should match.`); if (o.orphan) return MAN(`Index ${o.index.name} of ${o.table} is not created: the index it replaces cannot be dropped (foreign key ${o.orphan} needs it), so it would be a duplicate. Do both by hand.`); if (D.LAKE[d]) return MAN(`${d === 'databricks' ? 'Databricks' : 'Snowflake'} has no indexes: ${o.index.name} on ${o.table} is not created.`); return D.emitIndex({ name: o.table }, o.index, d) + (d === 'mysql' && /^(INVISIBLE|IGNORED)$/.test(o.index.hidden) ? ' ' + o.index.hidden : '') + ';';
      case 'dropIndex': if (o.orphan) return MAN(`MySQL refuses to drop index ${o.name} of ${o.table}: foreign key ${o.orphan} needs an index on those columns and the target has none. Add an index, or drop the foreign key, by hand.`); if (D.LAKE[d]) return MAN(`${d === 'databricks' ? 'Databricks' : 'Snowflake'} has no indexes: ${o.name} cannot be dropped.`); return d === 'mysql' || d === 'sqlserver' ? `DROP INDEX ${q(o.name)} ON ${T};` : `DROP INDEX ${q(o.name)};`;
      case 'renameConstraint':
        if (d === 'sqlserver') return `EXEC sp_rename ${D.strLit(d, q(o.from))}, ${D.strLit(d, o.to)}, N'OBJECT';`;
        if (hasRename(d)) return `ALTER TABLE ${T} RENAME CONSTRAINT ${q(o.from)} TO ${q(o.to)};`;
        if (o.what === 'fk') return [].concat(opSql({ op: 'dropFk', table: o.ftable || o.table, name: o.from, fk: o.fromFk }, d, g), opSql({ op: 'addFk', table: o.table, fk: o.fk, unique: o.unique }, d, g)); // no RENAME CONSTRAINT here: recreate it under the new name
        if (o.what === 'ck') return [].concat(opSql({ op: 'dropCheck', table: o.table, check: o.fromCheck }, d, g), opSql({ op: 'addCheck', table: o.table, check: o.check }, d, g));
        return [].concat(opSql({ op: 'dropPk', table: o.table, name: o.from, cols: o.cols }, d, g), opSql({ op: 'addPk', table: o.table, cols: o.cols, pkName: o.to }, d, g));
      case 'addCheck':
        if (chkProblem(o.check.x)) return MAN(`The CHECK condition of ${o.check.name || 'an unnamed constraint'} on ${o.table} ${chkProblem(o.check.x)}; not written.`);
        if (d === 'sqlite' || d === 'snowflake') return MAN(`${d === 'sqlite' ? 'SQLite cannot add' : 'Snowflake has no'} CHECK constraint${o.check.name ? ' ' + o.check.name : ''} on ${o.table}.`);
        return `ALTER TABLE ${T} ADD ${o.check.name ? 'CONSTRAINT ' + q(o.check.name) + ' ' : ''}CHECK (${o.check.x});`;
      case 'dropCheck':
        if (!o.check.name) return MAN(`Cannot drop the unnamed CHECK constraint (${o.check.x}) on ${o.table}: its name is unknown.`);
        if (d === 'sqlite' || d === 'snowflake') return MAN(`${d === 'sqlite' ? 'SQLite cannot drop' : 'Snowflake has no'} CHECK constraint ${o.check.name} on ${o.table}.`);
        return d === 'mysql' ? `ALTER TABLE ${T} DROP CHECK ${q(o.check.name)};` : `ALTER TABLE ${T} DROP CONSTRAINT ${q(o.check.name)};`;
      case 'setProp': case 'setFkFlag': return []; // a model property (Entity Name, Notes, Pre-SQL ...): no SQL, it changes the model only
      case 'comment': return commentSql(o, d, g);
      case 'createView': return D.emitView(o.view, d);
      case 'dropView': return `DROP VIEW ${q(o.name)};`;
    }
    throw new Error('unknown operation ' + o.op);
  }
  const safeSql = (o, d, g) => { try { return opSql(o, d, g); } catch (e) { return MAN(String(e.message || e)); } }; // a name or text the exporter refuses becomes a MANUAL note, never a statement
  const byPhase = (items, merge) => { // (merge: the ops go to a model, not into SQL: a rename is not absorbed by the key's drop and add) (an op with a `key` once, at its latest phase: several items may need the same foreign key dropped and added back, each after its own prerequisites)
    const all = items.flatMap(i => i.ops.map(o => ({ o, item: i }))), last = new Map();
    for (const e of all) if (e.o.key && !((last.get(e.o.op + e.o.key) || { o: { phase: -1 } }).o.phase >= e.o.phase)) last.set(e.o.op + e.o.key, e);
    const renamed = new Map(all.filter(e => e.o.op === 'renameConstraint' && e.o.key && e.o.fk).map(e => [e.o.key, e.o.fk.name])); // a key renamed and also dropped and added back (only when that rename is among the items: an unticked one is not applied) comes back under its new name
    return all.filter(e => (!e.o.key || last.get(e.o.op + e.o.key) === e) && !(!merge && e.o.op === 'renameConstraint' && last.has('dropFk' + e.o.key)))
      .map(e => (e.o.op === 'addFk' && e.o.aux && renamed.has(e.o.key) ? { ...e, o: { ...e.o, fk: { ...e.o.fk, name: renamed.get(e.o.key) } } } : e)).sort((a, b) => a.o.phase - b.o.phase);
  };

  // A script that drops foreign keys and adds them back (MySQL: a column or key they depend on changes). The server does not roll DDL back, so a failure in between leaves them dropped: say so, and name them.
  const bounceNote = (names, rerun) => names.length && `MySQL DDL is not transactional: this script drops and adds back the foreign key(s) ${[...new Set(names)].slice(0, 8).map(oneLine).join(', ')}${new Set(names).size > 8 ? ', ...' : ''}. If it stops part-way they stay dropped: run ${rerun} for them again.`;
  // Both MODIFY and rebuilding via INSERT ... SELECT convert through the session zone.
  // Hold the whole selection: other generated steps can depend on the conversion.
  const mysqlTzHold = (ops, d) => {
    if (d !== 'mysql') return null;
    const base = c => String(c.type || '').replace(/\(.*$/, '').trim().toUpperCase();
    const conflicts = new Map();
    for (const o of ops) {
      // MySQL MODIFY restates the type for defaults, nullability and comments as well as explicit type changes.
      if (!(o.op === 'alterColumn' || o.op === 'comment' && o.col) || !o.from || !o.to || !['TIMESTAMP:DATETIME', 'DATETIME:TIMESTAMP'].includes(`${base(o.from)}:${base(o.to)}`)) continue;
      const key = JSON.stringify([o.table, o.to.name]);
      if (!conflicts.has(key) || o.changes?.type) conflicts.set(key, o);
    }
    const manual = [...conflicts.values()].map(o => oneLine(`MySQL: ${o.table}.${o.to.name} would change from ${o.from.type} to ${o.to.type}. Conversion uses the session's time_zone and can cause data loss. ` + (o.changes?.type
      ? `Choose the intended zone (UTC by this tool's convention), check ranges and values, and migrate manually.`
      : `Datatype change was not selected. Apply the selected property change manually using the existing ${o.from.type} type.`) + ' Deselect this row to generate the other statements separately.'));
    return manual.length ? { sql: `-- MySQL schema update held for manual migration. No statements generated.\n${manual.map(m => `-- MANUAL: ${m}`).join('\n')}\n`, manual } : null;
  };
  function scriptFor(items, d, opts = {}) {
    const ops = byPhase(items), held = mysqlTzHold(ops.map(x => x.o), d); if (held) return held;
    const out = [], manual = [];
    for (const { o } of ops) {
      if (o.inlined) continue; // already part of its CREATE TABLE
      for (const s of [].concat(safeSql(o, d, opts.pf ? { ...CG, pf: opts.pf } : undefined))) { // an operation may need several statements (opts.pf: the platform version, so its literal rules apply)
        if (typeof s === 'object') { const m = oneLine(s.manual); manual.push(m); out.push(`-- MANUAL: ${m}`); } else { out.push(s); if (d === 'sqlserver' && s.startsWith('GO\n')) out.push('GO'); } // names are untrusted: a line break would end the comment; (CREATE VIEW must be alone in its batch: what follows, such as COMMIT, would become part of the view)
      }
    }
    const begin = D.TX[d], tx = opts.transaction !== false && begin && out.some(s => !s.startsWith('--'));
    const notes = [
      manual.length && 'Statements marked MANUAL could not be generated for this database.',
      !begin && `${LABEL[d] || d} commits DDL statements immediately; a failure part-way leaves earlier changes applied.`,
      bounceNote(ops.filter(e => e.o.op === 'addFk' && e.o.aux).map(e => `${e.o.table}.${e.o.fk.name}`), 'their ADD CONSTRAINT statements at the end of the script'),
      d === 'sqlserver' && out.some(s => s.startsWith('GO\n')) && 'GO lines separate batches (SSMS, sqlcmd and Azure Data Studio understand them); any other client needs the script split at them.',
      d === 'sqlserver' && out.some(s => / DROP COLUMN /.test(s)) && 'SQL Server refuses DROP COLUMN while the column has a DEFAULT constraint, a CHECK constraint or an index: drop those first.',
    ].filter(Boolean).map(n => '\n-- ' + n).join('');
    const head = `-- Archos DataLabs schema update (${d}). Review before running.${notes}`;
    return { sql: [head, tx && begin, ...out, tx && 'COMMIT;'].filter(Boolean).join('\n') + '\n', manual };
  }

  // ---------------- the Compare and Merge wizard: rows, resolutions, the Modify Database script ----------------
  // Rows join the two one-way differences on their direction-free key `rk`. a = what turns the TARGET into the current model (Merge into Target / Delete from Target),
  // b = what turns the CURRENT model into the target (Merge into Current / Delete from Current).
  const RES = { ignore: 'Ignore', toTarget: 'Merge into Target -->', toCurrent: 'Merge into Current <--', delTarget: 'Delete from Target -->', delCurrent: 'Delete from Current <--' };
  const ONLY_IN = k => (/^(add|create)-/.test(k) ? 'to' : /^drop-/.test(k) ? 'from' : null);
  // A schema read from an SQL file keeps the owner each table was written with (ddlparse `owner`, `refOwner`). The compare model names an owned table `owner.table`, as the physical schema of a model names its tables,
  // so an owned table pairs with its counterpart instead of being dropped and re-created. A platform's default owner (public, dbo) is the same as no owner.
  const DEFAULT_OWNER = { postgres: 'public', sqlserver: 'dbo' };
  function ownedSchema(S, d) {
    const dflt = DEFAULT_OWNER[d], own = o => (o && lc(o) !== dflt ? o + '.' : '');
    if (!S.tables.some(t => t.owner || (t.fks || []).some(f => f.refOwner))) return S;
    return { ...S, tables: S.tables.map(({ owner, ...t }) => ({ ...t, name: own(owner) + t.name, fks: t.fks.map(({ refOwner, ...f }) => ({ ...f, refTable: own(refOwner) + f.refTable })) })) };
  }
  function compareModels(cur, tgt, d, opts = {}) {
    const ci = !!opts.ignoreCase, nm = s => (ci ? lc(s) : String(s)), pairs = opts.forced || [];
    const fA = new Map(pairs.map(([c, t]) => [nm(c), nm(t)])), fB = new Map(pairs.map(([c, t]) => [nm(t), nm(c)])); // run A: to = current (key = current name), run B: to = target
    const A = diffSchemas(tgt, cur, d, { ...opts, cur: 'to', forced: fA }), B = diffSchemas(cur, tgt, d, { ...opts, cur: 'from', forced: fB });
    const rows = new Map(), put = (it, run) => { let k = it.rk || it.id; for (let n = 1; rows.has(k) && rows.get(k)[run]; n++) k = (it.rk || it.id) + '#' + n; const r = rows.get(k) || { id: k }; r[run] = it; rows.set(k, r); };
    A.items.forEach(it => put(it, 'a')); B.items.forEach(it => put(it, 'b'));
    const out = [...rows.values()].map(r => {
      const x = r.a || r.b, only = ONLY_IN(x.kind), curHas = r.a ? only !== 'from' : only !== 'to', tgtHas = r.a ? only !== 'to' : only !== 'from';
      const side = curHas && tgtHas ? 'both' : curHas ? 'cur' : 'tgt';
      const curTxt = r.a ? r.a.show[1] : r.b.show[0], tgtTxt = r.a ? r.a.show[0] : r.b.show[1];
      const raw = r.a ? r.a.raw && [r.a.raw[1], r.a.raw[0]] : r.b.raw;
      return { id: r.id, kind: x.kind, table: x.tc, label: (r.a || r.b).label, side, cur: curTxt, tgt: tgtTxt, a: r.a, b: r.b, res: 'ignore', parent: x.parent, note: x.note, risky: x.risky, destructive: x.destructive, ...(x.long ? { long: true, raw } : {}) };
    });
    // a parent id in `parent` is a row key of the same run; make them row ids
    const ids = new Set(out.map(r => r.id)); out.forEach(r => { if (r.parent && !ids.has(r.parent)) delete r.parent; });
    return { rows: out, notes: [...new Set([...A.notes, ...B.notes])] };
  }
  // The resolutions a row offers (Ignore plus Merge/Delete in each direction that has an operation).
  function resolutions(r) {
    const l = ['ignore'];
    if (r.side === 'cur') { if (r.b) l.push('delCurrent'); if (r.a) l.push('toTarget'); }
    else if (r.side === 'tgt') { if (r.b) l.push('toCurrent'); if (r.a) l.push('delTarget'); }
    else { if (r.a) l.push('toTarget'); if (r.b) l.push('toCurrent'); }
    return l;
  }
  const isTargetRes = v => v === 'toTarget' || v === 'delTarget', isCurrentRes = v => v === 'toCurrent' || v === 'delCurrent';
  // Items to run on each side for the chosen resolutions. A child of a row that is not itself resolved the same way is left out of the script (the parent table would not exist).
  function chosen(rows) {
    const byId = new Map(rows.map(r => [r.id, r])), ok = r => !r.parent || (byId.get(r.parent) && byId.get(r.parent).res === r.res) || (byId.get(r.parent) && byId.get(r.parent).side === 'both');
    const items = k => rows.filter(r => (k === 'a' ? isTargetRes(r.res) : isCurrentRes(r.res)) && ok(r)).map(r => r[k]).filter(it => it && it.ops.length); // a folder-like row (an entity whose children differ) has no operation of its own
    return { target: items('a'), current: items('b') };
  }
  // Setting a row sets what depends on it (children of a table) and what it depends on (the table of a child).
  function setResolution(rows, id, v) {
    const r = rows.find(x => x.id === id); if (!r || !resolutions(r).includes(v)) return false;
    const up = x => { for (const dep of [x.parent, x.needs]) { const p = dep && rows.find(y => y.id === dep); if (p && v !== 'ignore' && p.res === 'ignore' && resolutions(p).includes(v)) p.res = v; } }; // needs: the other entity a relationship joins, when that entity is itself one-sided
    r.res = v; up(r);
    for (const c of rows) if (c.parent === id && resolutions(c).includes(v)) { c.res = v; up(c); }
    return true;
  }

  // The Modify Database script: fixed phases in this order: drop referencing constraints, drop other constraints, standard alter table,
  // drop / rename / create table, insert data (the rows of a rebuilt table), add constraints, add referencing foreign keys, add comments.
  // A table with a datatype change is REBUILT (extended alter): the old table is renamed with an `_<8 hex>` suffix, the new one created, the rows copied by INSERT ... SELECT
  // over the columns both have, then the old copy is dropped; its keys are dropped before and added after.
  // A foreign key that is dropped and re-added in the same script is renamed by re-adding it under the new name (RENAME CONSTRAINT on a dropped constraint fails),
  // and `CASCADE` is written once.
  const SECS = ['Drop views', 'Drop foreign keys', 'Drop other constraints', 'Alter tables', 'Rebuild tables', 'Copy data', 'Add constraints', 'Alter indexes', 'Add foreign keys', 'Add comments', 'Add views'];
  const PLACE = { dropView: [0, 0], dropFk: [1, 1], dropPk: [2, 1], dropUnique: [2, 2], dropCheck: [2, 3], renameTable: [3, 0], renameColumn: [3, 1], dropIndex: [3, 2], alterColumn: [3, 3], addColumn: [3, 4], dropColumn: [3, 5], renameConstraint: [3, 6],
    createTable: [4, 2], dropTable: [4, 3], addPk: [6, 1], addUnique: [6, 2], addCheck: [6, 3], createIndex: [6, 4], addFk: [8, 0], myisamFks: [8, 0], comment: [9, 0], createView: [10, 0] };
  const userSql = (what, t, text) => { const p = MD.fragmentProblem(String(text), { script: true }); if (p) return { manual: `${what} of ${oneLine(t)} ${p}; not written.` }; const b = String(text).trimEnd(); return `-- ${what} for ${oneLine(t)} (hand-written)\n` + b + (/;\s*$/.test(b) ? '' : /--[^\n\r]*$/.test(b) ? '\n;' : ';'); };
  function modifyScript(items, d, o = {}) {
    const bad = o.target && checkSchema(o.target); if (bad) return { sql: `-- Archos DataLabs schema update (${d}). Review before running.\n-- MANUAL: ${oneLine(bad)}; nothing was written.\n`, manual: [oneLine(bad)] };
    const g = { ...CG, inlineComment: false, named: true, ...(o.pf ? { pf: o.pf } : {}) }, q = n => D.quoteId(d, n), rows = [], manual = [], hex = o.rand || (() => Math.random().toString(16).slice(2).padEnd(8, '0').slice(0, 8));
    let ops = byPhase(items).map(x => x.o); if (ops.length && ops.every(op => op.op === 'setFkFlag')) return { sql: '', manual }; // a flag-only difference writes no script at all (the file is 0 bytes)
    const held = mysqlTzHold(ops, d); if (held) return held;
    const push = (sec, sub, table, st) => rows.push({ sec, sub, table: lc(table || ''), st, i: rows.length });
    const emit = (sec, sub, table, op) => { for (const s of [].concat(safeSql(op, d, g))) push(sec, sub, table, s); if (op.op === 'addPk' && zosOf(g)) for (const s of [].concat(safeSql({ ...op, op: 'pkIndex' }, d, g))) push(7, 0, table, s); }; // Db2 z/OS: the key's unique index follows it, in its own section
    // ---- rebuilt tables
    const rebuilt = new Map(), bn = []; // (bn: the foreign keys this script drops and adds back, for the note in the header) a datatype change rebuilds the table; so does a column added in the MIDDLE of it, while a column added after the existing ones is a plain ADD COLUMN
    if (o.rebuild && o.target) for (const op of ops) if ((op.op === 'alterColumn' && op.changes.type) || (op.op === 'addColumn' && op.mid)) { const F = o.target.tables.find(t => lc(t.name) === lc(op.ftable)); if (F && !rebuilt.has(lc(F.name))) rebuilt.set(lc(F.name), { F, cons: [], newName: F.name }); }
    const mine = op => op.ftable && rebuilt.get(lc(op.ftable));
    for (const op of ops) { const r = mine(op); if (r && ['alterColumn', 'addColumn', 'dropColumn', 'renameColumn'].includes(op.op)) r.cons.push(op); }
    ops = ops.filter(op => !(mine(op) && ['alterColumn', 'addColumn', 'dropColumn', 'renameColumn'].includes(op.op)));
    for (const r of rebuilt.values()) {
      const ren = ops.find(op => op.op === 'renameTable' && lc(op.from) === lc(r.F.name)); if (ren) { r.newName = ren.to; ops.splice(ops.indexOf(ren), 1); }
      const dp = ops.find(op => op.op === 'dropPk' && lc(op.table) === lc(r.F.name)), ap = ops.find(op => op.op === 'addPk' && (lc(op.table) === lc(r.newName)));
      const refused = [dp, ap].some(op => op && op.orphan); // (MySQL 8.4: the new key would leave a foreign key without its exact key, see change-pk: the table is rebuilt with its old key and the MANUAL note stands in for the change)
      r.pk = refused || !(dp || ap) ? r.F.pk : (ap ? ap.cols : []); r.pkName = ap && !refused ? ap.pkName : r.F.pkName; ops = ops.filter(op => op !== dp && op !== ap);
      if (refused) emit(2, 1, r.F.name, dp);
    }
    // (a rebuilt table is created again, so the index that replaces one a foreign key needs is not a duplicate there: it is written, before the keys come back)
    // (the same for an index of the database this comparison could not read: the old table, and that index with it, is gone)
    ops = ops.map(op => op.op === 'createIndex' && (op.orphan || op.opaque) && [...rebuilt.values()].some(r => lc(r.F.name) === lc(op.table) || lc(r.newName) === lc(op.table)) ? { ...op, orphan: undefined, opaque: undefined } : op);
    const dropped = (opn, table, name) => ops.some(op => op.op === opn && lc(op.table) === lc(table) && op.name && name && lc(op.name) === lc(name)) || ops.some(op => op.op === opn && op.check && lc(op.table) === lc(table) && name && op.check.name && lc(op.check.name) === lc(name));
    const colsOf = r => r.cols || (r.cols = (() => { // the columns the rebuilt table has: its own, after this script's column changes
      const cols = r.F.columns.map(c => ({ ...c, from: c.name }));
      for (const op of r.cons) {
        if (op.op === 'dropColumn') { const i = cols.findIndex(c => lc(c.name) === lc(op.name)); if (i >= 0) cols.splice(i, 1); }
        else if (op.op === 'renameColumn') { const c = cols.find(c => lc(c.name) === lc(op.from)); if (c) c.name = op.to; }
        else if (op.op === 'addColumn') cols.splice(Number.isInteger(op.at) && op.at >= 0 ? Math.min(op.at, cols.length) : cols.length, 0, { ...op.col, from: null });
        else { const c = cols.find(c => lc(c.name) === lc(op.to.name) || lc(c.name) === lc(op.from.name)); if (c) Object.assign(c, op.to, { from: c.from }); }
      }
      return cols;
    })()), namesOf = r => new Set(colsOf(r).map(c => lc(c.name)));
    for (const r of rebuilt.values()) {
      const F = r.F, tmpLast = lastPart(F.name) + '_' + hex(), tmp = F.name.includes('.') ? F.name.slice(0, F.name.lastIndexOf('.') + 1) + tmpLast : tmpLast, key = F.name;
      const cols = colsOf(r), has = cs => cs.every(c => namesOf(r).has(lc(c)));
      // foreign keys that reference or belong to the table
      const fks = []; for (const t of o.target.tables) for (const fk of t.fks) if (lc(fk.refTable) === lc(F.name) || t === F) fks.push({ t, fk });
      const readd = [];
      for (const { t, fk } of fks) {
        if (d !== 'sqlite' && t !== F && rebuilt.has(lc(t.name))) continue; // a key between two rebuilt tables belongs to the one that owns it: it is dropped and added back once, there
        if (fk.name && dropped('dropFk', t.name, fk.name)) continue; // another change already drops it
        const rn = ops.find(op => op.op === 'renameConstraint' && op.what === 'fk' && lc(op.table) === lc(t.name) && lc(op.from) === lc(fk.name));
        if (rn) ops.splice(ops.indexOf(rn), 1); // it is re-added under its new name below, instead of renaming a constraint that was dropped
        const nf = rn ? rn.fk : fk, tn = t === F ? r.newName : t.name;
        emit(1, 1, t.name, { op: 'dropFk', table: t.name, name: fk.name, fk });
        const ref = rebuilt.get(lc(fk.refTable)); // (the referenced table may be rebuilt too: its new name and its new columns)
        if (!((t === F ? has(fk.cols) : true) && (!ref || fk.refCols.every(c => namesOf(ref).has(lc(c)))))) { const m = `Foreign key ${fk.name || ''} of ${t.name} uses a column that no longer exists; it is not recreated.`; manual.push(m); push(8, 1, tn, `-- MANUAL: ${oneLine(m)}`); continue; }
        const same = (a, b) => a.length === b.length && a.every((c, i) => lc(c) === lc(b[i])); // (below: the key had an exact key on those columns and the new table has none)
        if (d === 'mysql' && !(o.target.has && o.target.has.fkAnyKey) && ref && (same(ref.F.pk, fk.refCols) || ref.F.uniques.some(u => same(u.cols, fk.refCols))) && !same(ref.pk, fk.refCols) && !ref.F.uniques.some(u => same(u.cols, fk.refCols))) { const m = `Foreign key ${fk.name || ''} of ${t.name} is not recreated: the new ${ref.newName} has no primary or unique key on exactly (${fk.refCols.join(', ')}), and MySQL 8.4 refuses it (ERROR 6125). Add one, then create the key by hand.`; manual.push(m); push(8, 1, tn, `-- MANUAL: ${oneLine(m)}`); continue; }
        readd.push({ tn, fk: { ...nf, refTable: ref ? ref.newName : nf.refTable }, unique: false }); bn.push(`${tn}.${nf.name || '(unnamed)'}`);
      }
      // (MySQL: key and index names belong to their table, so nothing is dropped before the rename, and the key goes into CREATE TABLE: DROP PRIMARY KEY of an AUTO_INCREMENT column and a CREATE TABLE of one without its key are both refused, ERROR 1075)
      if (r.F.pk.length && r.F.pkName && d !== 'sqlite' && d !== 'mysql') emit(2, 1, key, { op: 'dropPk', table: F.name, name: F.pkName, cols: F.pk });
      for (const u of F.uniques) if (u.name && d !== 'sqlite' && d !== 'mysql') emit(2, 2, key, { op: 'dropUnique', table: F.name, name: u.name, cols: u.cols });
      for (const c of F.checks || []) if (c.name && d !== 'sqlite') emit(2, 3, key, { op: 'dropCheck', table: F.name, check: c });
      for (const i of F.indexes) if (d !== 'mysql' && !dropped('dropIndex', F.name, i.name)) emit(3, 2, key, { op: 'dropIndex', table: F.name, name: i.name });
      // (MySQL, a table read from a live database: what the importer could not read is not in `F`, so the new table lacks it; the engine is kept: a MyISAM table does not become InnoDB)
      if (d === 'mysql' && F.unread && F.unread.length) push(4, 0.5, key, { manual: `Table ${F.name} is rebuilt from what this comparison can read, so the new table will not have: ${F.unread.slice(0, 20).map(u => u.text).join('; ')}${F.unread.length > 20 ? `; and ${F.unread.length - 20} more` : ''}. Re-create them by hand after the script runs.` });
      emit(4, 1, key, { op: 'renameTable', from: F.name, to: tmpLast });
      const inline = d === 'sqlite', pkIn = inline || d === 'mysql';
      push(4, 2, key, createSql({ ...F, name: r.newName, columns: cols.map(({ from, ...c }) => c), pk: pkIn ? r.pk : [], pkName: r.pkName, uniques: inline ? F.uniques.filter(u => has(u.cols)) : [], checks: inline ? F.checks || [] : [], fks: inline ? readd.filter(x => x.tn === r.newName).map(x => x.fk) : [], indexes: [], pre: undefined, post: undefined }, d, g, { engine: F.engine }));
      const keep = cols.filter(c => c.from), ins = (a, f) => keep.map(c => q(f ? c.from : c.name)).join(', ');
      if (keep.length) { // an identity column must be allowed to take the copied values: PostgreSQL OVERRIDING SYSTEM VALUE, SQL Server IDENTITY_INSERT (an ALWAYS identity refuses explicit ids)
        const idn = keep.some(c => c.ai), body = `INSERT INTO ${q(r.newName)}\n( ${ins(0, false)} )${idn && d === 'postgres' ? '\nOVERRIDING SYSTEM VALUE' : ''}\nSELECT\n${ins(0, true)}\nFROM ${q(tmp)};`;
        push(5, 0, key, idn && d === 'sqlserver' ? `SET IDENTITY_INSERT ${q(r.newName)} ON;\n${body}\nSET IDENTITY_INSERT ${q(r.newName)} OFF;` : body);
      }
      push(5, 1, key, `DROP TABLE ${q(tmp)};`);
      if (!inline) {
        if (r.pk.length && has(r.pk) && !pkIn) emit(6, 1, key, { op: 'addPk', table: r.newName, cols: r.pk, pkName: r.pkName });
        for (const u of F.uniques) if (has(u.cols) && !dropped('dropUnique', F.name, u.name)) emit(6, 2, key, { op: 'addUnique', table: r.newName, cols: u.cols, ...(d === 'mysql' && u.name && { name: u.name }) });
        for (const c of F.checks || []) if (!dropped('dropCheck', F.name, c.name)) emit(6, 3, key, { op: 'addCheck', table: r.newName, check: c });
      }
      // (MySQL: the index a server made for a foreign key (same name and columns) comes back with the key, under the key's name: written here it would stay behind when the key is renamed)
      for (const i of F.indexes) if (has(i.cols) && !dropped('dropIndex', F.name, i.name) && !(d === 'mysql' && keyOf(i, F, i.cols))) emit(6, 4, key, { op: 'createIndex', table: r.newName, index: i });
      if (!inline) for (const x of readd) emit(8, 0, x.tn, { op: 'addFk', table: x.tn, fk: x.fk, unique: x.unique });
      const cm = [...(F.comment ? [{ op: 'comment', table: r.newName, text: F.comment, tbl: F }] : []), ...cols.filter(c => c.comment).map(c => ({ op: 'comment', table: r.newName, col: c.name, text: c.comment, tbl: F, to: c, fresh: true }))];
      for (const op of cm) if (!ops.some(x => x.op === 'comment' && lc(x.table) === lc(r.newName) && lc(x.col || '') === lc(op.col || ''))) emit(9, 0, key, op); // a comment another change sets wins
    }
    // ---- everything else, in its phase. A table renamed in this script is called by its new name from the standard alter phase on.
    const ren = new Map(ops.filter(op => op.op === 'renameTable').map(op => [lc(op.from), op.to]));
    const pre = o.pre !== false, post = o.post !== false;
    for (const op of ops) {
      if (op.inlined) continue;
      const [sec, sub] = op.late ? [6, 5] : PLACE[op.op] || [3, 7], t = typeof op.table === 'string' ? op.table : (op.name || '');
      const o2 = sec === 3 && ren.has(lc(op.table || '')) && ['dropIndex', 'dropColumn'].includes(op.op) ? { ...op, table: ren.get(lc(op.table)) } : op;
      if (op.op === 'createTable') {
        if (pre && op.table.pre) push(4, 1.5, op.table.name, userSql('Pre-SQL', op.table.name, op.table.pre));
        emit(sec, sub, op.table.name, o2); if (zosOf(g) && op.table.pk.length) emit(6, 1, op.table.name, { op: 'addPk', table: op.table.name, cols: op.table.pk, pkName: op.table.pkName }); if (post && op.table.post) push(4, 2.5, op.table.name, userSql('Post-SQL', op.table.name, op.table.post));
        continue;
      }
      emit(sec, sub, op.op === 'dropTable' ? op.name : t, o2);
    }
    const out = [];
    for (let s = 0; s < SECS.length; s++) {
      const rs = rows.filter(r => r.sec === s).sort((a, b) => (s === 4 ? (a.table < b.table ? -1 : a.table > b.table ? 1 : 0) : 0) || a.sub - b.sub || a.i - b.i); if (!rs.length) continue;
      const body = rs.map(r => { if (typeof r.st === 'object') { const m = oneLine(r.st.manual); manual.push(m); return `-- MANUAL: ${m}`; } return r.st; });
      out.push(`-- ${SECS[s]}\n\n${body.join('\n\n')}`);
    }
    const begin = D.TX[d], tx = o.transaction !== false && begin && out.length > 0;
    const notes = [manual.length && 'Statements marked MANUAL could not be generated for this database.', !begin && `${LABEL[d] || d} commits DDL statements immediately; a failure part-way leaves earlier changes applied.`,
      d === 'mysql' && bounceNote([...bn, ...ops.filter(op => op.op === 'addFk' && op.aux).map(op => `${op.table}.${op.fk.name}`)], 'their ADD CONSTRAINT statements in "Add foreign keys"'),
      rebuilt.size && 'Tables with a datatype change are rebuilt: the old table is renamed, the rows copied into the new one, and the old copy dropped.'].filter(Boolean).map(n => '\n-- ' + n).join('');
    const parts = [`-- Archos DataLabs schema update (${d}). Review before running.${notes}`]; if (tx) parts.push(begin); if (out.length) parts.push('', out.join('\n\n')); if (tx) parts.push('COMMIT;');
    return { sql: parts.join('\n') + '\n', manual };
  }
  const lastPart = n => String(n).split('.').pop();

  // ---------------- merge into a model ----------------
  function applyToModel(M, items, d) {
    const warnings = [], E = n => M.e.find(e => lc(D.tname(e)) === lc(n)), A = (e, n) => e && e.a.find(a => lc(D.cname(a)) === lc(n));
    const fkAttrs = r => M.e.flatMap(e => e.a).filter(a => MD.linkOf(a, r.id));
    const free = () => { const k = M.e.length; return { x: 60 + (k % 4) * 240, y: Math.max(40, ...M.e.map(e => e.y + 28 + Math.max(1, e.a.length) * 20 + 4)) + 60 }; };
    // A probable rename (see likelyRenames): when the old column is dropped in this same merge, its business term moves to the column that replaces it.
    const carry = new Map();
    for (const { o } of byPhase(items)) if (o.op === 'addColumn' && o.renameOf && items.some(i => i.ops.some(p => p.op === 'dropColumn' && lc(p.table) === lc(o.renameOf.table) && lc(p.name) === lc(o.renameOf.col)))) {
      const old = A(E(o.renameOf.table), o.renameOf.col), t = old && MD.termText(M)(old); if (t) carry.set(o, { gt: t, gi: old.gi });
    }
    for (const { o } of byPhase(items, true)) {
      if (o.aux) continue; // script-only housekeeping (e.g. recreating views around a type change)
      const e = o.table && typeof o.table === 'string' ? E(o.table) : null;
      const need = what => { warnings.push(`${o.op}: ${what} not found in the model; skipped.`); };
      switch (o.op) {
        case 'dropFk': {
          const r = M.r.find(r => e && r.c === e.id && fkAttrs(r).map(a => lc(D.cname(a))).join() === o.fk.cols.map(lc).join());
          r ? MD.detachRel(M, r.id) : need('foreign key'); break;
        }
        case 'dropIndex': if (e) e.idx = (e.idx || []).filter(i => lc(i.pn || D.physName(i.n)) !== lc(o.name)); else need('table'); break;
        case 'dropUnique': {
          if (!e) { need('table'); break; }
          if (o.cols.length === 1) {
            const a = A(e, o.cols[0]); if (a && a.uq) a.uq = false; else if (d === 'mysql') e.idx = (e.idx || []).filter(i => !(i.uq && i.cols.length === 1 && a && i.cols[0] === a.id)); // (MySQL: a unique index is the same fact as UNIQUE)
            M.r.filter(r => r.c === e.id && r.card === '1:1' && fkAttrs(r).length === 1 && A(e, o.cols[0]) && MD.linkOf(A(e, o.cols[0]), r.id)).forEach(r => { r.card = '1:N'; });
          } else e.idx = (e.idx || []).filter(i => !(i.uq && lc(i.cols.map(c => D.cname(MD_attr(M, c))).join()) === o.cols.map(lc).join()));
          break;
        }
        case 'dropView': M.views = (M.views || []).filter(v => lc(v.pn || D.physName(v.n)) !== lc(o.name)); break;
        case 'dropPk': if (e) e.a.forEach(a => { a.pk = false; }); else need('table'); break;
        case 'dropColumn': { const a = A(e, o.name); a ? MD.delAttr(M, a.id) : need('column'); break; }
        case 'dropTable': { const t = E(o.name); t ? MD.delEntity(M, t.id) : need('table'); break; }
        case 'renameTable': { const t = E(o.from) || E(o.to); t ? R.setPhys(t, o.to, d) : need('table'); break; }
        case 'renameColumn': { const a = A(e, o.from) || A(e, o.to); a ? R.setPhys(a, o.to, d) : need('column'); break; }
        case 'createTable': {
          const r = R.tableToEntity({ ...o.table, indexes: [] }, d); // indexes arrive as their own items
          if (o.table.aiHeld) r.e.aiUnknown = true;
          r.e.a.forEach((a, i) => { if (o.table.columns[i].aiHeld) a.aiHide = true; });
          Object.assign(r.e, free()); M.e.push(r.e); MD.aiUntrace(M); warnings.push(...r.warnings); break;
        }
        case 'addColumn': if (e) { const a = R.columnToAttr(o.col, d), c = carry.get(o); if (c && !a.gt) { a.gt = c.gt; if (c.gi) a.gi = c.gi; } if (o.col.aiHeld) a.aiHide = true; e.a.push(a); MD.aiUntrace(M); } else need('table'); break;
        case 'alterColumn': {
          const a = A(e, o.to.name); if (!a) { need('column'); break; }
          const c = o.to, ch = o.changes;
          if (ch.type && (!a.fk || a.fk.ov)) { // a foreign key column copies its parent's type unless its datatype was edited (fk.ov)
            const l = R.toLogical(c.type, d); a.t = l.t; if (l.pt) a.pt = { ...(a.pt || {}), ...l.pt }; else if (a.pt) { delete a.pt[d]; if (!Object.keys(a.pt).length) delete a.pt; } }
          if (ch.nullable) setNullable(M, a, c.nullable, fkAttrs);
          if (ch.def) { if (c.def) a.def = c.def; else delete a.def; }
          if (ch.ai) { if (c.ai) a.ai = true; else delete a.ai; }
          break;
        }
        case 'addPk': if (e) e.a.forEach(a => { if (o.cols.some(c => lc(c) === lc(D.cname(a)))) { a.pk = true; delete a.nn; } }); else need('table'); break;
        case 'addUnique': {
          if (!e) { need('table'); break; }
          if (o.cols.length === 1) { const a = A(e, o.cols[0]); a ? (a.uq = true) : need('column'); }
          else { const ids = o.cols.map(c => A(e, c)).filter(Boolean).map(a => a.id); if (ids.length === o.cols.length) (e.idx = e.idx || []).push({ id: MD.uid(), n: `uq_${o.table}_${o.cols.join('_')}`, cols: ids, uq: true }); else need('column'); }
          break;
        }
        case 'addFk': { const r = R.linkForeignKey(M, o.table, o.fk, o.unique); if (r.warning) warnings.push(r.warning); else if (!r.duplicate) for (const k of FK_PROPS.map(x => x[1])) if (o.fk[k]) r.rel[k] = true; break; } // (the flags the created foreign key had come with it)
        case 'setFkFlag': {
          const t = e || E(o.ftable), r = t && M.r.find(r => r.c === t.id && fkAttrs(r).map(a => lc(D.cname(a))).join() === o.fk.cols.map(lc).join());
          if (!r) need('foreign key'); else if (o.value) r[o.flag] = true; else delete r[o.flag]; break;
        }
        case 'createIndex': {
          if (!e) { need('table'); break; }
          const ids = o.index.cols.map(c => A(e, c)).filter(Boolean).map(a => a.id);
          if (ids.length !== o.index.cols.length) { need('index column'); break; }
          const ix = { id: MD.uid(), n: o.index.name, cols: ids, uq: !!o.index.unique }; R.setPn(ix, o.index.name, d); (e.idx = e.idx || []).push(ix); break;
        }
        case 'renameConstraint': {
          if (!e) { need('table'); break; }
          if (o.what === 'pk') e.pkn = o.to;
          else if (o.what === 'ck') { const c = (e.ck || []).find(c => lc(c.n) === lc(o.from)); c ? (c.n = o.to) : need('check constraint'); }
          else { const r = M.r.find(r => r.c === e.id && fkAttrs(r).map(a => lc(D.cname(a))).join() === o.fk.cols.map(lc).join()); r ? (r.cname = o.to, delete r.cfz) : need('foreign key'); }
          break;
        }
        case 'setProp': { const t = e || E(o.ftable), p = LP.entity.find(x => x.id === o.prop); if (t && p) p.set(t, o.value, M, m => warnings.push(m)); else need('table'); break; }
        case 'comment': {
          if (!e) { need('table'); break; }
          const tgt = o.col ? A(e, o.col) : e; if (!tgt) { need('column'); break; }
          if (o.text) tgt.d = o.text; else delete tgt.d; break;
        }
        case 'addCheck': if (e) (e.ck = e.ck || []).push({ id: MD.uid(), n: o.check.name || '', x: o.check.x }); else need('table'); break;
        case 'dropCheck': if (e) e.ck = (e.ck || []).filter(c => !(o.check.name ? lc(c.n) === lc(o.check.name) : normChk(c.x) === normChk(o.check.x))); else need('table'); break;
        case 'createView': { const v = { id: MD.uid(), n: o.view.name, sql: o.view.sql, x: 60 + (M.views.length % 4) * 240, y: 40 }; R.setPn(v, o.view.name, d); (M.views = M.views || []).push(v); break; }
      }
    }
    // consistency after the batch: relationships without columns are gone; "identifying" follows the key flags
    M.r = M.r.filter(r => r.card === 'N:M' || fkAttrs(r).length); // N:M has no FK columns until it is resolved into a junction table
    M.r.filter(r => r.card !== 'N:M').forEach(r => { const as = fkAttrs(r); r.ident = as.every(a => a.pk); });
    return warnings;
  }
  const MD_attr = (M, id) => M.e.flatMap(e => e.a).find(a => a.id === id);
  // Nullability of an FK column is also governed by its relationship (optional parent). Keep the other columns' state explicit.
  function setNullable(M, a, nullable, fkAttrs) {
    if (!a.fk) { if (nullable) delete a.nn; else if (!a.pk) a.nn = true; return; }
    if (MD.fkNul(a) !== undefined) { a.fk.nul = !!nullable; return; } // its own Allow Nulls override (fk.nul) decides, not the relationship
    const r = M.r.find(r => r.id === a.fk.rel), as = fkAttrs(r);
    as.forEach(x => { x.nn = x.pk || x.nn || !r.opt ? true : undefined; if (x.nn === undefined) delete x.nn; }); // freeze the current state
    if (nullable) { delete a.nn; if (!a.pk) r.opt = true; else a.nn = true; }
    else a.nn = true;
    if (as.every(x => x.pk || x.nn)) r.opt = false;
  }

  // ---------------- comparing LOGICAL models ----------------
  // The results tree of a logical comparison is Logical > Entities > <entity> > (property rows, Attributes, Relationships); every row defaults to Ignore and offers the same resolutions as a physical row
  // (Merge into Target / Merge into Current / Delete ...). There is no SQL: Merge into Target changes the target MODEL file, Merge into Current the open model. One pass joins the two directions:
  // a = what turns the TARGET into the current model, b = what turns the CURRENT model into the target. Every operation names the object it changes by {key: model id, name} on the side it is applied to.
  // a foreign key column is compared through its relationship, not as an attribute; indexes, alternate keys, check constraints and subtype relationships are not compared yet.
  const isFk = a => !!(a.fk && !a.fk.nat);
  const gone = v => v === undefined || v === null || v === false || v === '';
  const P = (id, label, get, set, o = {}) => ({ id, label, get, set, val: o.val || get, ...(o.long ? { long: true } : {}) });
  const fld = (id, label, f, o) => P(id, label, x => (x[f] === undefined ? '' : String(x[f])), (x, v) => { if (v) x[f] = v; else delete x[f]; if (f === 'cname') delete x.cfz; }, o); // (a merged constraint name is typed text, not a frozen default)
  const flg = (id, label, f) => P(id, label, x => (x[f] ? 'Yes' : 'No'), (x, v) => { if (v === 'Yes') x[f] = true; else delete x[f]; });
  const byId = (list, id) => (list || []).find(x => x.id === id);
  const nameOfId = (list, id) => { const x = byId(list, id); return x ? x.n : ''; };
  const byNm = (list, n) => (list || []).find(x => lc(x.n) === lc(n));
  const clone = o => JSON.parse(JSON.stringify(o));
  // the compared properties per class: P(id of the Objects-tree checkbox, row label, get(object, model) = display text, set(object, carried value, model, warn), {val(object, model) = the value an operation carries})
  const LP = {
    entity: [fld('tbl.entname', 'Entity Name', 'n'), fld('tbl.name', 'Table Name', 'pn'), fld('tbl.owner', 'Owner Name', 'sc'), fld('tbl.definition', 'Definition', 'd', { long: true }), fld('tbl.note', 'Notes', 'note', { long: true }),
      fld('tbl.pre', 'Pre-SQL', 'pre', { long: true }), fld('tbl.post', 'Post-SQL', 'post', { long: true }), flg('tbl.frz', 'Freeze Names', 'frz'), flg('tbl.lo', 'Logical Only', 'lo'), flg('tbl.po', 'Physical Only', 'po'), flg('tbl.dng', 'Do Not Generate', 'dng'),
      P('tbl.storage', 'TABLESPACE', e => (e.st && e.st.ts) || '', (e, v) => { if (v) (e.st = e.st || {}).ts = v; else if (e.st) { delete e.st.ts; if (!Object.keys(e.st).length) delete e.st; } })],
    attr: [fld('col.attname', 'Attribute Name', 'n'), fld('col.name', 'Column Name', 'pn'),
      P('col.datatype', 'Datatype', (a, M) => MD.typeSrc(M, a).t || '', (a, v, M, w) => { if (a.dom && !(a.ov && a.ov.dt)) w(`The datatype of ${a.n} comes from its domain; it was not changed.`); else a.t = v; }),
      P('col.domain', 'Domain', (a, M) => nameOfId(M.domains, a.dom), (a, v, M, w) => { if (!v) { if (a.dom) DICT.setBound(M, 'domain', a.dom, 'attr', a.id, false); return; } const d = byNm(M.domains, v); if (d) a.dom = d.id; else w(`The domain ${v} does not exist in the model; the domain of ${a.n} was not changed.`); }),
      P('col.nullability', 'Nullability', a => (a.pk || a.nn ? 'NOT NULL' : 'NULL'), (a, v) => { if (a.pk) return; if (v === 'NOT NULL') a.nn = true; else delete a.nn; }),
      P('col.sequence', 'Sequence No', (a, M, e) => String(e.a.indexOf(a) + 1), (a, v, M, w, e) => { const i = e.a.indexOf(a), j = Math.min(Math.max(+v - 1, 0), e.a.length - 1); e.a.splice(i, 1); e.a.splice(j, 0, a); }), // a column whose position changed is a row, 'Sequence No: 5 | Sequence No: 6' (the position counts every column of the entity)
      flg('col.identity', 'Identity', 'ai'), fld('col.default', 'Default Text', 'def'), fld('col.definition', 'Definition', 'd', { long: true }), fld('col.notes', 'Notes', 'note', { long: true }),
      P('col.refval', 'Allowed Values', (a, M) => nameOfId(M.refvals, a.rv), (a, v, M, w) => { if (!v) { delete a.rv; return; } const r = byNm(M.refvals, v); if (r) a.rv = r.id; else w(`The allowed value ${v} does not exist in the model; ${a.n} was not changed.`); }),
      flg('col.frz', 'Freeze Names', 'frz'), flg('col.lo', 'Logical Only', 'lo')],
    rel: [fld('rel.name', 'Relationship Name', 'cname'), fld('rel.bname', 'Relationship Business Name', 'bn'),
      P('rel.card', 'Cardinality', r => `${MD.relCardText(r)} (${{ ident: 'Identifying', nonid: 'Non-Identifying', nm: 'Non-Specific' }[MD.relType(r)]})`,
        (r, v, M) => { if (MD.relType(r) !== v.type) MD.setRelType(M, r.id, v.type); for (const k of ['opt', 'copt', 'cd', 'cn']) if (v[k] === undefined) delete r[k]; else r[k] = v[k]; }, { val: r => ({ type: MD.relType(r), opt: r.opt, copt: r.copt, cd: r.cd, cn: r.cn }) }),
      P('rel.phrases', 'Phrases', r => `${r.vp || ''} / ${r.vc || ''}`, (r, v) => { for (const k of ['vp', 'vc']) if (v[k]) r[k] = v[k]; else delete r[k]; }, { val: r => ({ vp: r.vp, vc: r.vc }) }),
      fld('rel.definition', 'Definition', 'd', { long: true }), fld('rel.notes', 'Notes', 'note', { long: true }), flg('rel.lo', 'Logical Only', 'lo')],
  };
  // The data dictionary objects this app models: compared by name; a reference to another dictionary object (a domain's default, a folder ...) is neither compared nor copied.
  const DK = { domain: ['domains', 'Domain', 'Domains'], default: ['defaults', 'Default Value', 'Default Values'], rule: ['rules', 'Validation Rule', 'Validation Rules'], refval: ['refvals', 'Allowed Value', 'Allowed Values'], att: ['atts', 'Custom Property', 'Custom Properties'] };
  const DSKIP = new Set(['id', 'fo', 'par', 'df', 'ru', 'rv', 'udt', 'nt', 'ab', 'sv', 'ty']);
  const DLABEL = { n: 'Name', t: 'Datatype', x: 'Text', d: 'Definition', nn: 'Allow Nulls', def: 'Default', an: 'Attribute Name', cn: 'Column Name', k: 'Kind', min: 'Minimum', max: 'Maximum', items: 'Values', not: 'Excluded', vt: 'Value Type', v: 'Value', opts: 'Options', type: 'Custom Property Type', rp: 'Receive Parent Modifications' };
  const dview = (kind, o, M) => { const v = {}; for (const [k, x] of Object.entries(o)) if (!DSKIP.has(k) && !gone(x)) v[k] = x; if (kind === 'att') { const t = nameOfId(M.atypes, o.ty); if (t) v.type = t; } return v; };
  const dtxt = x => (x === undefined ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x));
  // operation phases (a renamed object is renamed last, so the other operations still find it by its old name; dictionary objects come first, an attribute's domain is then there)
  const PH = { addDict: 5, setDict: 6, delRel: 10, delAttr: 20, delEnt: 30, addEnt: 40, addAttr: 50, set: 60, addRel: 70, delDict: 85, rename: 90 };
  const phOf = id => (/\.(entname|attname)$/.test(id) ? PH.rename : PH.set);

  // cur, tgt: models. opts: {props: Set of checked property ids, ignoreCase, forced: [[current entity name, target entity name]], forcedA: [[current entity name, current attribute, target attribute]],
  // selCur / selTgt: Sets of the entity names to compare (undefined = all), all: also list entities without differences}. Returns {rows, notes} like compareModels.
  function compareLogical(cur, tgt, opts = {}) {
    const ci = !!opts.ignoreCase, nm = s => (ci ? lc(s) : String(s)), on = id => opts.props.has(id), ref = o => ({ key: o.id, name: o.n }), ents = new Map(), forced = opts.forced || [], forcedA = opts.forcedA || [];
    const Ev = (M, sel) => M.e.filter(e => !sel || sel.has(e.n)).map(e => ({ key: e.id, name: e.n, e }));
    const attrsOf = e => e.a.filter(a => !isFk(a)).map(a => ({ key: a.id, name: a.n, a }));
    const copies = M => {
      const held = MD.aiCopyHoldback(M), attr = a => ({ ...clone(a), ...(held.columns.has(a.id) ? { aiHide: true } : {}) });
      return { attr, entity: e => ({ ...clone(e), a: e.a.map(attr), ...(held.tables.has(e.id) ? { aiUnknown: true } : {}) }) };
    };
    const from = copies(cur), to = copies(tgt);
    const row = r => ({ res: 'ignore', ...r });
    // a one-sided attribute or relationship also lists EVERY property as a child row that follows its Resolution; the other side shows the property names without values. A property we do not model is a blank row.
    const info = (head, pairs, side) => pairs.map(([lab, v], i) => row({ id: `I|${head.id}|${i}`, cls: 'prop', lbl: head.lbl, kind: 'info', grp: head.grp, lvl: head.lvl + 1, parent: head.id, info: true, side, label: lab, cur: `${lab}: ${side === 'cur' ? v : ''}`, tgt: `${lab}: ${side === 'tgt' ? v : ''}`, a: { ops: [] }, b: { ops: [] } }));
    const yn = b => (b ? 'Yes' : 'No'), BLANK = ['MinItems', 'MaxItems', 'Examples'], TRANS = ['Direct Source Trans. Logic', 'Direct Source Trans. Desc.', 'Secondary Source Trans. Logic', 'Secondary Source Trans. Desc.', 'Direct Target Trans. Logic', 'Direct Target Trans. Desc.', 'Secondary Target Trans. Logic', 'Secondary Target Trans. Desc.'];
    const attrInfo = (a, e, M) => [['Attribute Name', a.n], ['Logical Rolename', (a.fk && a.fk.role) || ''], ['Column Name', a.pn || ''], ['Data Type', MD.typeSrc(M, a).t || ''], ['Sequence No', String(e.a.indexOf(a) + 1)], ['Attribute Definition', a.d || ''], ['Note', a.note || ''], ['Logical Only', yn(a.lo)], ['Domain', nameOfId(M.domains, a.dom)], ['Default', a.def || ''], ['Rule', nameOfId(M.rules, a.ru)], ['Length', ''], ['Scale', ''],
      ...BLANK.map(l => [l, '']), ['Identity', yn(a.ai)], ...TRANS.map(l => [l, '']), ['Nullability', a.pk || a.nn ? 'Not Nullable' : 'Nullable'], ['Hidden', 'No'], ['Primary Key', a.pk ? 'Part of Primary Key' : 'Not Part of Primary Key'], ['Foreign Key', a.fk ? 'Part of Foreign Key' : 'Not Part of Foreign Key'], ['Freeze Names', yn(a.frz)]];
    const relInfo = r => [['Relationship Name', r.cname || ''], ['Relationship Type', { ident: 'Identifying', nonid: 'NonIdentifying', nm: 'NonSpecific' }[MD.relType(r)]], ['Propagated Key', r.pkey ? 'Alternate Key' : 'Primary Key'], ['Verb Phrase', r.vp || ''], ['Inverse Verb Phrase', r.vc || ''], ['Definition', r.d || ''], ['Notes', r.note || ''], ['Logical Only', yn(r.lo)],
      ['Optionality', r.opt ? 'Optional' : 'Mandatory'], ['Child Cardinality', r.cd ? ({ zo: 'Zero or One' }[r.cd] || String(r.cd)) : 'None'], ['Child Insert/Update Trigger', ''], ['Parent Delete/Update Trigger', ''], ['Relationship Business Name', r.bn || ''], ['Parent/Child Optionality', 'N/A'], ['Containing', yn(r.cnt && r.cnt.c)], ['Parent is Container', yn(r.cnt && r.cnt.p)]];
    const propRows = (cls, pid, lvl, x, y, rf, lbl, ex, ey) => LP[cls].filter(p => on(p.id)).map(p => ({ p, cv: p.get(x, cur, ex), tv: p.get(y, tgt, ey) })).filter(d => d.cv !== d.tv).map(({ p, cv, tv }) => row({
      id: `P|${pid}|${p.id}`, cls: 'prop', lbl, kind: 'alter-prop', lvl, parent: pid, label: p.label, side: 'both', cur: `${p.label}: ${cv}`, tgt: `${p.label}: ${tv}`, ...(p.long ? { long: true, raw: [cv, tv] } : {}),
      a: { ops: [{ op: 'lSet', phase: phOf(p.id), cls, ...rf(y), prop: p.id, value: p.val(x, cur, ex) }] }, b: { ops: [{ op: 'lSet', phase: phOf(p.id), cls, ...rf(x), prop: p.id, value: p.val(y, tgt, ey) }] } }));
    // ---- entities: only on one side, or on both (a row only when something below it differs)
    const tbl = on('tbl'), colOn = tbl && on('col'), relOn = tbl && on('rel'); // an unticked Tables / Columns / Relationships node leaves that whole class out
    const EN = pair(tbl ? Ev(cur, opts.selCur) : [], tbl ? Ev(tgt, opts.selTgt) : [], x => x.name, ci, new Map(forced.map(([c, t]) => [nm(t), nm(c)])));
    // a one-sided entity lists its properties as rows and the folders Attributes and Primary Key (every attribute of it follows the entity's Resolution)
    const oneSided = (head, e, M, side) => [...info(head, [['Entity Name', e.n], ['Table Name', MD.tableNameFor(e)], ['Owner Name', e.sc || ''], ['Definition', e.d || ''], ['Note', e.note || ''], ['Logical Only', yn(e.lo)], ['Freeze Names', yn(e.frz)]], side),
      ...['Attributes', 'Primary Key'].flatMap(g => attrsOf(e).filter(z => g === 'Attributes' || z.a.pk).map(z => row({ id: `G|${head.id}|${g}|${nm(z.name)}`, cls: 'attr', lbl: 'Attribute', kind: 'info', grp: g, lvl: 3, parent: head.id, side, cur: side === 'cur' ? z.name : '', tgt: side === 'tgt' ? z.name : '', label: `Attribute ${e.n}.${z.name}`, a: { ops: [] }, b: { ops: [] } })))];
    for (const x of EN.onlyFrom) { const id = `E|${nm(x.name)}`; ents.set(id, { name: x.name, cs: nm(x.name), kids: [], head: row({ id, cls: 'entity', lbl: 'Entity', kind: 'add-entity', lvl: 1, side: 'cur', cur: x.name, tgt: '', label: `Entity ${x.name}`,
      a: { ops: [{ op: 'lAddEntity', phase: PH.addEnt, ent: from.entity(x.e) }] }, b: { ops: [{ op: 'lDelEntity', phase: PH.delEnt, ref: ref(x.e) }] } }) }); ents.get(id).kids.push(...oneSided(ents.get(id).head, x.e, cur, 'cur')); }
    for (const y of EN.onlyTo) { const id = `E|${nm(y.name)}`; ents.set(id, { name: y.name, ts: nm(y.name), kids: [], head: row({ id, cls: 'entity', lbl: 'Entity', kind: 'drop-entity', lvl: 1, side: 'tgt', cur: '', tgt: y.name, label: `Entity ${y.name}`, destructive: true,
      a: { ops: [{ op: 'lDelEntity', phase: PH.delEnt, ref: ref(y.e) }] }, b: { ops: [{ op: 'lAddEntity', phase: PH.addEnt, ent: to.entity(y.e) }] } }) }); ents.get(id).kids.push(...oneSided(ents.get(id).head, y.e, tgt, 'tgt')); }
    for (const [x, y] of EN.pairs) {
      const id = `E|${nm(x.name)}`, kids = propRows('entity', id, 2, x.e, y.e, o => ({ ref: ref(o) }), 'Entity');
      const fa = new Map(forcedA.filter(f => nm(f[0]) === nm(x.name)).map(f => [nm(f[2]), nm(f[1])])), AT = colOn ? pair(attrsOf(x.e), attrsOf(y.e), z => z.name, ci, fa) : { pairs: [], onlyFrom: [], onlyTo: [] };
      for (const z of AT.onlyFrom) { const h = row({ id: `A|${id}|${nm(z.name)}`, cls: 'attr', lbl: 'Attribute', kind: 'add-attr', grp: 'Attributes', lvl: 3, parent: id, side: 'cur', cur: z.name, tgt: '', label: `Attribute ${x.name}.${z.name}`,
        a: { ops: [{ op: 'lAddAttr', phase: PH.addAttr, ent: ref(y.e), attr: from.attr(z.a) }] }, b: { ops: [{ op: 'lDelAttr', phase: PH.delAttr, ent: ref(x.e), ref: ref(z.a) }] } }); kids.push(h, ...info(h, attrInfo(z.a, x.e, cur), 'cur')); }
      for (const w of AT.onlyTo) { const h = row({ id: `A|${id}|${nm(w.name)}`, cls: 'attr', lbl: 'Attribute', kind: 'drop-attr', grp: 'Attributes', lvl: 3, parent: id, side: 'tgt', cur: '', tgt: w.name, label: `Attribute ${y.name}.${w.name}`, destructive: true,
        a: { ops: [{ op: 'lDelAttr', phase: PH.delAttr, ent: ref(y.e), ref: ref(w.a) }] }, b: { ops: [{ op: 'lAddAttr', phase: PH.addAttr, ent: ref(x.e), attr: to.attr(w.a) }] } }); kids.push(h, ...info(h, attrInfo(w.a, y.e, tgt), 'tgt')); }
      for (const [z, w] of AT.pairs) {
        const aid = `A|${id}|${nm(z.name)}`, pr = propRows('attr', aid, 4, z.a, w.a, o => ({ ent: ref(o === z.a ? x.e : y.e), ref: ref(o) }), 'Attribute', x.e, y.e).map(r => ({ ...r, grp: 'Attributes' }));
        if (!pr.length && opts.all) kids.push(row({ id: aid, cls: 'attr', lbl: 'Attribute', kind: 'attr', grp: 'Attributes', lvl: 3, parent: id, side: 'both', cur: z.name, tgt: w.name, label: `Attribute ${x.name}.${z.name}`, a: { ops: [] }, b: { ops: [] }, same: true })); // listed without differences (Show only differences off)
        if (pr.length) kids.push(row({ id: aid, cls: 'attr', lbl: 'Attribute', kind: 'attr', grp: 'Attributes', lvl: 3, parent: id, side: 'both', cur: z.name, tgt: w.name, label: `Attribute ${x.name}.${z.name}`, a: { ops: [] }, b: { ops: [] } }), ...pr);
      }
      if (opts.all && !kids.some(k => !k.same)) { // with Show only differences off an equal entity expands to its property rows (grey, no resolution) and the folders Attributes and Primary Key
        const eq = (g, lab, v, i) => row({ id: `Q|${id}|${g}|${i}`, cls: 'prop', lbl: 'Entity', kind: 'info', grp: g, lvl: 2, parent: id, info: true, same: true, side: 'both', label: lab, cur: `${lab}: ${v(x.e)}`, tgt: `${lab}: ${v(y.e)}`, a: { ops: [] }, b: { ops: [] } });
        kids.unshift(...[['Entity Name', e => e.n], ['Table Name', e => MD.tableNameFor(e)], ['Owner Name', e => e.sc || ''], ['Definition', e => e.d || ''], ['Note', e => e.note || ''], ['Logical Only', e => yn(e.lo)], ['Freeze Names', e => yn(e.frz)]].map(([l, v], i) => eq('', l, v, i)));
        for (const [z, w] of AT.pairs) if (z.a.pk) kids.push(row({ id: `K|${id}|${nm(z.name)}`, cls: 'attr', lbl: 'Attribute', kind: 'attr', grp: 'Primary Key', lvl: 3, parent: id, side: 'both', cur: z.name, tgt: w.name, label: `Attribute ${x.name}.${z.name}`, a: { ops: [] }, b: { ops: [] }, same: true }));
      }
      ents.set(id, { name: x.name, cs: nm(x.name), ts: nm(y.name), kids, head: row({ id, cls: 'entity', lbl: 'Entity', kind: 'entity', lvl: 1, side: 'both', cur: x.name, tgt: y.name, label: `Entity ${x.name}`, a: { ops: [] }, b: { ops: [] } }) });
    }
    // ---- relationships: under their child entity; joined by model id, then by the names of the entities
    const inSel = (sel, e) => !!e && (!sel || sel.has(e.n));
    const rels = (M, sel) => { const seen = new Map(); return M.r.filter(r => !r.sc).map(r => ({ r, pe: M.e.find(e => e.id === r.p), ce: M.e.find(e => e.id === r.c) })).filter(x => inSel(sel, x.pe) && inSel(sel, x.ce)).map(({ r, pe, ce }) => {
      const base = `${pe.n}-${ce.n}`, n = seen.get(base) || 0; seen.set(base, n + 1); return { key: r.id, name: n ? `${base}#${n}` : base, r, pe, ce }; }); };
    // (a relationship is listed under its child as `from -> <Parent>`)
    const RL = relOn ? pair(rels(cur, opts.selCur), rels(tgt, opts.selTgt), x => x.name, ci) : { pairs: [], onlyFrom: [], onlyTo: [] };
    const entOf = (side, e) => [...ents.values()].find(z => z[side] === nm(e.n)), rtxt = x => `from -> ${x.pe.n}`, rref = x => ({ key: x.r.id, p: x.pe.n, c: x.ce.n });
    const needs = (side, e) => { const h = (entOf(side, e) || {}).head; return h && h.kind !== 'entity' ? h.id : undefined; }; // the parent entity of a relationship, when that entity exists on one side only
    const relHead = (z, x, kind, side, extra) => row({ needs: needs(side === 'tgt' ? 'ts' : 'cs', x.pe), id: `R|${nm(x.name)}`, cls: 'rel', lbl: 'Relationship', kind, grp: 'Relationships', lvl: 3, parent: z.head.id, side, label: `Relationship ${x.name}`, ...extra });
    for (const x of RL.onlyFrom) { const z = entOf('cs', x.ce); if (z) { const h = relHead(z, x, 'add-rel', 'cur', { cur: rtxt(x), tgt: '', a: { ops: [{ op: 'lAddRel', phase: PH.addRel, p: ref(x.pe), c: ref(x.ce), rel: clone(x.r) }] }, b: { ops: [{ op: 'lDelRel', phase: PH.delRel, ref: rref(x) }] } }); z.kids.push(h, ...info(h, relInfo(x.r), 'cur')); } }
    for (const y of RL.onlyTo) { const z = entOf('ts', y.ce); if (z) { const h = relHead(z, y, 'drop-rel', 'tgt', { cur: '', tgt: rtxt(y), destructive: true, a: { ops: [{ op: 'lDelRel', phase: PH.delRel, ref: rref(y) }] }, b: { ops: [{ op: 'lAddRel', phase: PH.addRel, p: ref(y.pe), c: ref(y.ce), rel: clone(y.r) }] } }); z.kids.push(h, ...info(h, relInfo(y.r), 'tgt')); } }
    for (const [x, y] of RL.pairs) {
      const z = entOf('cs', x.ce); if (!z) continue;
      const hid = `R|${nm(x.name)}`, pr = propRows('rel', hid, 4, x.r, y.r, o => ({ ref: rref(o === x.r ? x : y) }), 'Relationship').map(r => ({ ...r, grp: 'Relationships' }));
      if (pr.length) z.kids.push(relHead(z, x, 'rel', 'both', { cur: rtxt(x), tgt: rtxt(y), a: { ops: [] }, b: { ops: [] } }), ...pr);
    }
    const out = [];
    for (const z of [...ents.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)))) if (z.head.kind !== 'entity' || z.kids.length) { if (z.head.kind === 'entity' && z.kids.every(k => k.same)) z.head.same = true; out.push(z.head, ...z.kids); }
    if (opts.all && tbl) for (const e of cur.e) if ((!opts.selCur || opts.selCur.has(e.n)) && !out.some(r => r.cls === 'entity' && nm(r.cur) === nm(e.n))) out.push(row({ id: `E|${nm(e.n)}`, cls: 'entity', lbl: 'Entity', kind: 'entity', lvl: 1, side: 'both', cur: e.n, tgt: e.n, label: `Entity ${e.n}`, a: { ops: [] }, b: { ops: [] }, same: true }));
    // ---- the data dictionary
    for (const [kind, [lk, one, many]] of Object.entries(DK)) {
      if (!on('dict.' + kind)) continue;
      const L = M => (M[lk] || []).map(o => ({ key: o.id, name: o.n, o })), D = pair(L(cur), L(tgt), x => x.name, ci), did = x => `D|${kind}|${nm(x.name)}`;
      const atype = (M, o) => (kind === 'att' ? { atype: clone(byId(M.atypes, o.ty) || { n: '' }) } : {});
      for (const x of D.onlyFrom) out.push(row({ id: did(x), cls: 'dict', lbl: one, kind: 'add-dict', sec: many, lvl: 1, side: 'cur', cur: x.name, tgt: '', label: `${one} ${x.name}`,
        a: { ops: [{ op: 'lAddDict', phase: PH.addDict, kind, obj: clone(x.o), ...atype(cur, x.o) }] }, b: { ops: [{ op: 'lDelDict', phase: PH.delDict, kind, ref: ref(x.o) }] } }));
      for (const y of D.onlyTo) out.push(row({ id: did(y), cls: 'dict', lbl: one, kind: 'drop-dict', sec: many, lvl: 1, side: 'tgt', cur: '', tgt: y.name, label: `${one} ${y.name}`, destructive: true,
        a: { ops: [{ op: 'lDelDict', phase: PH.delDict, kind, ref: ref(y.o) }] }, b: { ops: [{ op: 'lAddDict', phase: PH.addDict, kind, obj: clone(y.o), ...atype(tgt, y.o) }] } }));
      for (const [x, y] of D.pairs) {
        const vx = dview(kind, x.o, cur), vy = dview(kind, y.o, tgt), id = did(x), ks = [...new Set([...Object.keys(vx), ...Object.keys(vy)])].filter(k => dtxt(vx[k]) !== dtxt(vy[k]));
        if (!ks.length) continue;
        out.push(row({ id, cls: 'dict', lbl: one, kind: 'dict', sec: many, lvl: 1, side: 'both', cur: x.name, tgt: y.name, label: `${one} ${x.name}`, a: { ops: [] }, b: { ops: [] } }));
        for (const k of ks) { const lab = DLABEL[k] || k, ph = k === 'n' ? PH.rename : PH.setDict; out.push(row({ id: `P|${id}|${k}`, cls: 'prop', lbl: one, kind: 'alter-prop', sec: many, lvl: 2, parent: id, label: lab, side: 'both', cur: `${lab}: ${dtxt(vx[k])}`, tgt: `${lab}: ${dtxt(vy[k])}`,
          a: { ops: [{ op: 'lSetDict', phase: ph, kind, ref: ref(y.o), field: k, value: vx[k] }] }, b: { ops: [{ op: 'lSetDict', phase: ph, kind, ref: ref(x.o), field: k, value: vy[k] }] } })); }
      }
    }
    return { rows: out, notes: ['Foreign key columns are compared through their relationships. Indexes, alternate keys, check constraints and subtype relationships are not compared.'] };
  }

  // Apply logical items to a model (merge into the current model, or into a copy of the target file's model). Returns warnings. Operations run in phase order.
  // o: {matchNative, deleteNative (a new relationship's foreign key takes over a native attribute of the same name: unified, or replacing it), noDefs, noNotes, noAtt (new objects come over without them)}.
  function applyLogical(M, items, o = {}) {
    const warnings = [], W = m => warnings.push(m), find = (list, r) => (list || []).find(x => x.id === r.key) || (list || []).find(x => lc(x.n) === lc(r.name)), E = r => find(M.e, r), en = id => M.e.find(e => e.id === id);
    const R = r => M.r.find(x => x.id === r.key) || M.r.find(x => lc((en(x.p) || {}).n || '') === lc(r.p) && lc((en(x.c) || {}).n || '') === lc(r.c));
    const free = () => { const k = M.e.length; return { x: 60 + (k % 4) * 240, y: Math.max(40, ...M.e.map(e => e.y + 28 + Math.max(1, e.a.length) * 20 + 4)) + 60 }; };
    const LISTS = [['dom', 'domains'], ['df', 'defaults'], ['ru', 'rules'], ['rv', 'refvals'], ['udt', 'udts'], ['nt', 'nsts']];
    const scrub = x => { // a reference to a dictionary object this model does not have is dropped (the object itself is a data dictionary row of its own)
      for (const [f, l] of LISTS) if (x[f] && !byId(M[l], x[f])) delete x[f];
      for (const [f, l] of [['ab', 'atts'], ['sv', 'secprops']]) if (x[f]) { x[f] = x[f].filter(i => byId(M[l], i.id)); if (!x[f].length) delete x[f]; }
      if (x.att) { x.att = Object.fromEntries(Object.entries(x.att).filter(([k]) => byId(M.attach, k))); if (!Object.keys(x.att).length) delete x.att; }
      if (o.noDefs) delete x.d;
      if (o.noNotes) delete x.note;
      if (o.noAtt) { delete x.ab; delete x.att; }
    };
    const fresh = a => { const c = clone(a); delete c.fk; scrub(c); if (M.e.some(e => e.a.some(x => x.id === c.id))) c.id = MD.uid(); return c; };
    for (const { o: op } of byPhase(items)) {
      const miss = what => W(`${op.op}: ${what} not found in the model; skipped.`);
      switch (op.op) {
        case 'lAddEntity': {
          if (E({ key: op.ent.id, name: op.ent.n })) { W(`Entity ${op.ent.n} already exists; skipped.`); break; }
          const e = clone(op.ent), keep = new Set(e.a.filter(a => !isFk(a)).map(a => a.id));
          e.a = e.a.filter(a => keep.has(a.id)); delete e.no; scrub(e); e.a.forEach(a => { delete a.fk; scrub(a); });
          if (e.idx) e.idx = e.idx.filter(i => i.cols.every(c => keep.has(c)));
          if (e.ak) e.ak = e.ak.filter(k => k.cols.every(c => keep.has(c)));
          if (e.st) for (const k of ['part', 'clu']) if (e.st[k]) e.st[k] = e.st[k].filter(c => keep.has(c));
          if (M.e.some(x => x.id === e.id)) e.id = MD.uid();
          Object.assign(e, free()); M.e.push(e); break;
        }
        case 'lDelEntity': { const e = E(op.ref); if (e) MD.delEntity(M, e.id); else miss('entity'); break; }
        case 'lAddAttr': {
          const e = E(op.ent); if (!e) { miss('entity'); break; }
          if (e.a.some(a => lc(a.n) === lc(op.attr.n))) { W(`${e.n} already has an attribute ${op.attr.n}; skipped.`); break; }
          e.a.push(fresh(op.attr)); break;
        }
        case 'lDelAttr': { const e = E(op.ent), a = e && find(e.a, op.ref); if (a) MD.delAttr(M, a.id); else miss('attribute'); break; }
        case 'lAddRel': {
          const p = E(op.p), c = E(op.c); if (!p || !c) { miss('entity of the relationship'); break; }
          const rl = op.rel, resolve = {};
          // the option text only says "Match Native to Foreign Attribute"; a native PRIMARY KEY column of the child is never taken over (it is the child's own identity)
          if (o.matchNative !== false) for (const k of p.a.filter(a => a.pk)) if (c.a.some(a => a.n === k.n && !a.fk && !a.pk)) resolve[k.id] = { action: o.deleteNative !== false ? 'replace' : 'unify' };
          const r = MD.addRel(M, p.id, c.id, { ident: rl.ident, opt: rl.opt, card: rl.card === 'N:M' ? 'N:M' : '1:N', cd: rl.cd, cn: rl.cn, resolve });
          if (!r) { W(`The relationship ${p.n} - ${c.n} could not be created (a recursive relationship needs a role name).`); break; }
          for (const f of ['cname', 'bn', 'vp', 'vc', 'lo', 'po', 'nck', 'nfr', 'trg', 'copt']) if (rl[f] !== undefined) r[f] = clone(rl[f]);
          if (rl.cname !== undefined) { if (rl.cfz) r.cfz = true; else delete r.cfz; } // a frozen default name travels with its name (it is not typed text)
          if (rl.d && !o.noDefs) r.d = rl.d;
          if (rl.note && !o.noNotes) r.note = rl.note;
          break;
        }
        case 'lDelRel': { const r = R(op.ref); if (r) MD.delRel(M, r.id); else miss('relationship'); break; }
        case 'lSet': {
          const x = op.cls === 'entity' ? E(op.ref) : op.cls === 'attr' ? (E(op.ent) && find(E(op.ent).a, op.ref)) : R(op.ref), p = LP[op.cls].find(q => q.id === op.prop);
          if (x && p) p.set(x, op.value === undefined ? op.value : clone({ v: op.value }).v, M, W, op.cls === 'attr' ? E(op.ent) : undefined); else miss(op.cls);
          break;
        }
        case 'lAddDict': {
          const l = DK[op.kind][0], list = M[l] || (M[l] = []);
          if (byNm(list, op.obj.n)) { W(`${DK[op.kind][1]} ${op.obj.n} already exists; skipped.`); break; }
          const x = clone(op.obj); for (const k of DSKIP) if (k !== 'id' && !(k === 'ty' && op.kind === 'att')) delete x[k];
          if (list.some(y => y.id === x.id)) x.id = MD.uid();
          if (op.kind === 'att') { const t = op.atype; let at = byNm(M.atypes, t.n); if (!at && t.n) { at = clone(t); if (byId(M.atypes, at.id)) at.id = MD.uid(); (M.atypes = M.atypes || []).push(at); } if (at) x.ty = at.id; else delete x.ty; }
          list.push(x); break;
        }
        case 'lDelDict': { const x = find(M[DK[op.kind][0]], op.ref); if (x) DICT.del(M, op.kind, x.id); else miss('data dictionary object'); break; }
        case 'lSetDict': {
          const x = find(M[DK[op.kind][0]], op.ref); if (!x) { miss('data dictionary object'); break; }
          if (op.field === 'type') { const t = byNm(M.atypes, op.value); if (t) x.ty = t.id; else W(`The custom property type ${op.value} does not exist in the model; ${x.n} was not changed.`); break; }
          if (gone(op.value)) delete x[op.field]; else x[op.field] = clone({ v: op.value }).v;
          break;
        }
      }
    }
    MD.syncFks(M);
    return warnings;
  }

  // ---------------- merge into the TARGET model file (Finish asks "Do you want to save the changes to <file>?") ----------------
  // Pure: the items are applied to a COPY of the target file's model (physical model `pmId` active) with the same engine as a merge into the current model.
  // The copy is checked with the model's own checks (deps.validate); nothing is returned for a model that fails them. deps: {validate, sync (glossary), activatePhysical}.
  function mergeIntoFile(file, pmId, items, d, deps) {
    const X = JSON.parse(JSON.stringify(file));
    if (pmId && !deps.activatePhysical(X, pmId)) return { error: 'The target model was not found in the file.' };
    if (d && (X.target || 'postgres') !== d) return { error: `The target model is for another database (${X.target || 'postgres'}); only a model for the same database (${d}) can be changed by this comparison.` };
    const W = (pmId && deps.mount && deps.mount(X)) || X; // an independent target physical model is changed through its own lists (model.js mountOwned), never the logical ones
    const warnings = (deps.apply || applyToModel)(W, items, d); deps.sync(W); // deps.apply: the logical merge (applyLogical) for a comparison of logical models
    if (deps.rootOf) deps.rootOf(W);
    const bad = deps.validate(X); if (bad) return { error: 'The merge would produce an invalid target model (' + bad + '); the target file was not changed.' };
    if (pmId && file.pm) deps.activatePhysical(X, file.pm); // the file keeps the physical model it had active
    return { model: X, warnings };
  }
  // Rails for writing another model file. io = {fs, path, sha}. The caller names the file `p` (one the user picked) and the digest `expect` of the text it was loaded from.
  // Refuses (nothing written) when: the file is not a plain writable file, it changed since it was loaded, or the backup (a timestamped copy next to it, never overwriting) cannot be made.
  // The new text goes to a temp file in the same folder and is renamed over the file, so a crash never leaves a half-written model.
  function writeTarget(io, p, text, o = {}) {
    const { fs, path, sha } = io, name = path.basename(p);
    let real, st, old;
    try { real = fs.realpathSync(p); st = fs.statSync(real); if (!st.isFile()) return { error: `${name} is not a file; nothing was written.` }; fs.accessSync(real, fs.constants.W_OK); old = fs.readFileSync(real, 'utf8'); }
    catch (e) { return { error: e.code === 'EACCES' || e.code === 'EPERM' || e.code === 'EROFS' ? `${name} is read-only (or its folder is); nothing was written.` : `Cannot read ${name}: ${e.message}; nothing was written.` }; }
    if (sha(old) !== o.expect) return { error: `${name} changed on disk since it was loaded; nothing was written. Run the comparison again.` };
    const stamp = (o.now || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.(\d+)Z$/, '-$1').replace('T', '-'), dir = path.dirname(real), tmp = path.join(dir, `.${path.basename(real)}.${stamp}.tmp`);
    let backup = null;
    try {
      if (o.backup) { backup = `${real}.${stamp}.bak`; fs.copyFileSync(real, backup, fs.constants.COPYFILE_EXCL); }
      fs.writeFileSync(tmp, text, { flag: 'wx', mode: st.mode & 0o777 }); fs.renameSync(tmp, real);
    } catch (e) { try { fs.unlinkSync(tmp); } catch {} return { error: `Cannot write ${name}: ${e.message}; the file was not changed.` }; }
    return { path: real, backup, sha: sha(text) };
  }

  // The Report... of the results grid: one row per result node, text `<Kind>: <name>` per side, the resolution between, `Does Not Exist` for the missing side; a table is followed by its children.
  // OPEN: property rows under each node (Owner Name, Data Type, Sequence No ...) are not listed; the rows here are the differences this comparison has.
  const REPORT_KIND = [[/view/, 'View'], [/table/, 'Table'], [/column/, 'Column'], [/index/, 'Index'], [/fk|constraint/, 'Relationship'], [/check/, 'Check Constraint'], [/unique|pk/, 'Key'], [/comment/, 'Definition']]; // rename-constraint = a foreign key's name
  function reportRows(rows, keep = () => true) {
    if (rows.some(r => r.cls)) { // a comparison of logical models: the rows are already in tree order
      const side = (r, txt, has) => (r.cls === 'prop' ? txt : `${r.lbl}: ${has ? txt : 'Does Not Exist'}`); // (`Attribute: Does Not Exist`; a property row of a one-sided object keeps its name with no value)
      return rows.filter(r => !r.same).filter(keep).map(r => [side(r, r.cur, r.side !== 'tgt'), RES[r.res], side(r, r.tgt, r.side !== 'cur')]);
    }
    const kind = k => (REPORT_KIND.find(([re]) => re.test(k)) || [0, 'Property'])[1], side = (r, txt, has) => (has ? `${kind(r.kind)}: ${txt}` : 'Does Not Exist');
    const by = new Map(); for (const r of rows) { if (/^V\|/.test(r.id)) continue; const k = lc(r.table); if (!by.has(k)) by.set(k, { name: r.table, head: null, kids: [] }); const g = by.get(k); if (/^T\|/.test(r.id)) g.head = r; else g.kids.push(r); }
    const ordered = [...[...by.values()].sort((a, b) => String(a.name).localeCompare(String(b.name))).flatMap(g => [g.head, ...g.kids]).filter(Boolean), ...rows.filter(r => /^V\|/.test(r.id))];
    return ordered.filter(keep).map(r => [side(r, r.cur, r.side !== 'tgt'), RES[r.res], side(r, r.tgt, r.side !== 'cur')]);
  }
  // SQL Difference (the viewer of a long text that differs): the two texts as lines, each marked same / only in the current model / only in the target; hunks = where the differences start.
  // This is a plain line diff.
  function lineDiff(cur, tgt) {
    const a = String(cur || '').split(/\r\n|\r|\n/), b = String(tgt || '').split(/\r\n|\r|\n/), out = [];
    if (a.length * b.length > 4e6) return [...a.map(t => ({ k: 'cur', t })), ...b.map(t => ({ k: 'tgt', t }))]; // too long for the table below: show both whole
    const L = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    let i = 0, j = 0;
    while (i < a.length && j < b.length) { if (a[i] === b[j]) { out.push({ k: 'same', t: a[i] }); i++; j++; } else if (L[i + 1][j] >= L[i][j + 1]) out.push({ k: 'cur', t: a[i++] }); else out.push({ k: 'tgt', t: b[j++] }); }
    while (i < a.length) out.push({ k: 'cur', t: a[i++] }); while (j < b.length) out.push({ k: 'tgt', t: b[j++] });
    return out;
  }
  return { withoutFlags, propsWithoutFlags, withoutPhysicalOnly, compareLogical, applyLogical, addModelFacts, addLogicalFacts, markPhysicalOnly, CMP_LOGICAL, reportRows, lineDiff, diffSchemas, scriptFor, applyToModel, mergeIntoFile, writeTarget, normDef, opSql, checkSchema, ownedSchema, compareModels, resolutions, chosen, setResolution, modifyScript, CMP_PROPS, CMP_GENERAL, CMP_NEW, defaultProps, RES, isTargetRes, isCurrentRes };
})();
if (typeof module !== 'undefined') module.exports = CMP;
