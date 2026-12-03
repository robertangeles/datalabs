// Data lineage (pure): which column in which system feeds which column in another. Systems are named things outside this model (a CRM, a
// warehouse, a file drop); their tables and columns are plain NAMES (optionally a snapshot loaded from a model file, database file or SQL).
// Objects of THIS model are referenced by id, so renames never break a mapping.
//   M.systems = [{id, n, kind, type?, conn?, d?, tables?: [{id?, n, en?, o?, d?, lin?, cols: [name | {n, t?, nn?, pk?, d?}]}]}]   "Other Sources". type: flat|logical|other|physical
//                (Data Source Type). kind (database|file|api|report|other) is older: api and report have no type of their own, so they stay as a label on type 'other'
//   M.flows   = [{id, from: EP, to: EP, rule?, d?, lv?}] a column mapping (the attribute editor's Direct/Secondary Sources/Targets); rule = Transformation, d = Transformation Description,
//                lv = 'secondary' (absent = direct)
//   EP        = {e: entityId, a?: attrId}               an entity (or one of its columns) in this model
//             | {s: systemId, t: table, c?: column}     a table (or column) in another system;   no a / c = the whole table
//   M.dmp     = [{id, m: 'L' | physical model id, sl?: 'both', tl?: 'both', sync?, src?: {d?: [ref], s?: [ref]}, tgt?: {d?, s?}}]   Data Movement Properties of one model; ref = {s: systemId} | {m: model}
//   M.dmrules = [{id, n, type, x? | v? | items?, di?}]   Data Movement Rules; bound to a table, column, transformation or source table by {r: ruleId, v?: that object's own value} in its lin.rules / rules
//   M.dflows  = [{id, n, d?, cm: [{id, ep: table EP, x, y}], tr: [{id, n, type?, biz?, code?, in: [column EP], out: [column EP], rules?, ab?, x, y}], st: [{id, a, b}]}]   Data Lineage data flows
//   e.lin / a.lin = {freq?, last?, rules?}              how often the data is sourced, when it was last, the rules bound
const LIN = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { uid, ent, attr, type, ruleValueProblem, pruneLineage };
  const DDL = node ? require('./ddl.js') : { tname, cname };
  const KINDS = ['database', 'file', 'api', 'report', 'other'];
  const LIMITS = { systems: 200, tables: 5000, cols: 2000, flows: 20000, nodes: 500, depth: 25 };
  // The lists, in their order
  const SRC_TYPES = [['flat', 'Flat File'], ['logical', 'Logical'], ['other', 'Other'], ['physical', 'Physical']];
  const KIND_OF = { physical: 'database', flat: 'file', logical: 'other', other: 'other' };
  const CONN_FIELDS = [['host', 'Host'], ['svc', 'Server/Service'], ['port', 'Port'], ['dbms', 'DBMS Type'], ['ver', 'DBMS Version'], ['path', 'Location/Path'], ['ftype', 'File Type'], ['enc', 'Encoding']];
  const CONN_ON = { physical: ['host', 'svc', 'port', 'dbms', 'ver'], flat: ['path', 'ftype', 'enc'], logical: [], other: CONN_FIELDS.map(f => f[0]) }; // which connectivity fields each type enables
  const DBMS = ['Amazon Redshift', 'Databricks', 'Firebird', 'Generic ODBC', 'Google BigQuery', 'Greenplum', 'Hive', 'IBM DB2', 'Microsoft SQL Server', 'MySQL', 'Oracle', 'PostgreSQL', 'Snowflake', 'Sybase SQL Anywhere', 'Sybase SQL Server System', 'Teradata'];
  const DBMS_VER = { PostgreSQL: ['PostgreSQL 13.x-16.x'] }; // versions past their vendor's end of support are not offered
  const TR_TYPES = ['Business Rule', 'Calculation', 'Direct Map', 'Group By', 'Hard Code', 'Look up', 'Select Into']; // plus <unspecified> (no type); a new type name may be typed
  const RULE_TYPES = [['archive', 'Archive Rule'], ['backup', 'Backup Rule'], ['create', 'Create Rule'], ['deletion', 'Deletion Rule'], ['recovery', 'Recovery Rule'], ['update', 'Update Rule'], ['boolean', 'Boolean'], ['date', 'Date'], ['file', 'External File Path'], ['numeric', 'Numeric'], ['text', 'Text'], ['list', 'Text List'], ['time', 'Time']];
  const ruleTypeLabel = t => (RULE_TYPES.find(x => x[0] === t) || [0, t])[1];
  const isTextRule = t => ['archive', 'backup', 'create', 'deletion', 'recovery', 'update', 'text'].includes(t);
  const lc = s => String(s).toLowerCase();
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const isLocal = ep => ep.e !== undefined;

  const system = (M, id) => (M.systems || []).find(s => s.id === id);
  // One table, whichever side it is on: a stable text key (columns of one table share it).
  const tableKey = ep => (isLocal(ep) ? 'L:' + ep.e : 'X:' + ep.s + ':' + lc(ep.t));
  const key = ep => tableKey(ep) + ':' + (isLocal(ep) ? ep.a || '' : lc(ep.c || ''));
  // Does the object `a` include (or equal, or belong to) `b`? A table-level end covers all of its columns.
  const covers = (a, b) => tableKey(a) === tableKey(b) && (!(isLocal(a) ? a.a : a.c) || !(isLocal(b) ? b.a : b.c) || key(a) === key(b));

  // A readable description of an endpoint: {system, table, col, ok}.
  function describe(M, ep) {
    if (isLocal(ep)) {
      const e = MD.ent(M, ep.e), a = ep.a && e && e.a.find(x => x.id === ep.a);
      if (!e || (ep.a && !a)) return { system: 'This model', table: '(missing)', col: ep.a ? '(missing)' : '', ok: false };
      return { system: 'This model', table: e.n, col: a ? a.n : '', phys: { table: DDL.tname(e), col: a ? DDL.cname(a) : '' }, ok: true };
    }
    const s = system(M, ep.s);
    return { system: s ? s.n : '(missing system)', table: ep.t, col: ep.c || '', ok: !!s };
  }
  const label = (M, ep) => { const d = describe(M, ep); return `${d.system} · ${d.table}${d.col ? '.' + d.col : ''}`; };

  // Everything upstream ('up': what feeds it), downstream ('down': what it feeds) or both of `start`. Cycle-safe and bounded.
  // -> {nodes: [{key, ep, depth}], edges: [flow], truncated}. depth: 0 = start, negative = upstream, positive = downstream.
  function trace(M, start, dir = 'both', opts = {}) {
    const maxDepth = Math.min(opts.maxDepth || LIMITS.depth, LIMITS.depth), maxNodes = Math.min(opts.maxNodes || LIMITS.nodes, LIMITS.nodes);
    const nodes = new Map([[key(start), { key: key(start), ep: start, depth: 0 }]]), edges = new Map();
    let truncated = false;
    for (const d of dir === 'both' ? ['up', 'down'] : [dir]) {
      const seen = new Set([key(start)]); let frontier = [start];
      for (let depth = 1; frontier.length && depth <= maxDepth; depth++) {
        const next = [];
        for (const ep of frontier) for (const f of M.flows || []) {
          const [here, there] = d === 'down' ? [f.from, f.to] : [f.to, f.from];
          if (!covers(here, ep)) continue;
          edges.set(f.id, f);
          const k = key(there);
          if (seen.has(k)) continue;
          if (nodes.size >= maxNodes && !nodes.has(k)) { truncated = true; continue; }
          seen.add(k); next.push(there);
          const n = nodes.get(k), dd = d === 'down' ? depth : -depth;
          if (!n) nodes.set(k, { key: k, ep: there, depth: dd }); else if (Math.abs(dd) < Math.abs(n.depth)) n.depth = dd;
        }
        frontier = next;
      }
      if (frontier.length) truncated = true;
    }
    return { nodes: [...nodes.values()], edges: [...edges.values()], truncated };
  }

  // Columns of an entity that nothing feeds, when something feeds the entity at all (so it is a target worth completing).
  function unmapped(M, entityId) {
    const e = MD.ent(M, entityId), into = (M.flows || []).filter(f => isLocal(f.to) && f.to.e === entityId);
    if (!e || !into.length) return { target: false, cols: [] };
    const whole = into.some(f => !f.to.a);
    return { target: true, cols: whole ? [] : e.a.filter(a => !into.some(f => f.to.a === a.id)).map(a => a.n) };
  }

  // ---- building
  function addSystem(M, spec) {
    const s = { id: MD.uid(), n: String(spec.n), kind: KINDS.includes(spec.kind) ? spec.kind : 'other' };
    if (spec.d) s.d = String(spec.d);
    if (spec.tables) s.tables = spec.tables;
    (M.systems = M.systems || []).push(s);
    return s;
  }
  function endpointProblem(M, ep) {
    if (!ep || typeof ep !== 'object') return 'an end of the mapping is missing';
    if (isLocal(ep)) { const e = MD.ent(M, ep.e); return !e ? 'an entity of this model does not exist' : ep.a && !e.a.some(a => a.id === ep.a) ? 'a column of this model does not exist' : null; }
    return !system(M, ep.s) ? 'a system does not exist' : typeof ep.t !== 'string' || !ep.t ? 'a table name is missing' : null;
  }
  // from / to are endpoints. Throws on a bad endpoint or a mapping from something to itself.
  function addFlow(M, from, to, opts = {}) {
    const bad = endpointProblem(M, from) || endpointProblem(M, to);
    if (bad) throw new Error('addFlow: ' + bad);
    if (key(from) === key(to)) throw new Error('addFlow: a mapping needs two different ends');
    const f = { id: MD.uid(), from, to };
    if (opts.rule) f.rule = String(opts.rule);
    if (opts.d) f.d = String(opts.d);
    if (opts.lv === 'secondary') f.lv = 'secondary';
    (M.flows = M.flows || []).push(f);
    return f;
  }
  // The structure of a model as a system's table list (physical names, which is what other systems know).
  const snapshot = model => model.e.map(e => ({ n: DDL.tname(e), cols: e.a.map(DDL.cname) }));

  // ---- sources (Other Sources)
  const typeOf = s => s.type || { database: 'physical', file: 'flat' }[s.kind] || 'other'; // a system made before types existed: its kind says what it is
  const colName = c => (typeof c === 'string' ? c : c.n);
  const tableOf = (s, name) => ((s && s.tables) || []).find(t => lc(t.n) === lc(name));
  // Data Source Properties: spec = {n, type, d?, conn?, kind?}. kind is only kept when it says more than the type (api, report).
  function setSystem(M, s, spec) {
    if (spec.n !== undefined) s.n = String(spec.n);
    if (spec.type !== undefined) { s.type = SRC_TYPES.some(x => x[0] === spec.type) ? spec.type : 'physical'; if (!(s.type === 'other' && ['api', 'report'].includes(s.kind))) s.kind = KIND_OF[s.type]; }
    if (spec.d !== undefined) { if (spec.d) s.d = String(spec.d); else delete s.d; }
    if (spec.conn) { const c = {}; for (const [k] of CONN_FIELDS) if (spec.conn[k]) c[k] = String(spec.conn[k]); if (Object.keys(c).length) s.conn = c; else delete s.conn; }
    return s;
  }
  function addSource(M, spec) { // a new source: the Type list's default is Physical
    const s = addSystem(M, { n: spec.n, kind: KIND_OF[SRC_TYPES.some(x => x[0] === spec.type) ? spec.type : 'physical'] });
    return setSystem(M, s, { type: spec.type || 'physical', d: spec.d, conn: spec.conn });
  }
  // A table in a source (New Table...): {n, en?, o?, d?, cols: [{n, t?, nn?, pk?, d?}]}. A primary key column is never nullable.
  function addSourceTable(M, sysId, spec) {
    const s = system(M, sysId); if (!s) throw new Error('addSourceTable: a system does not exist');
    if (!String(spec.n || '').trim()) throw new Error('addSourceTable: the table needs a name');
    if (tableOf(s, spec.n)) throw new Error('addSourceTable: the source already has a table called ' + spec.n);
    const t = { id: MD.uid(), n: String(spec.n).trim() };
    for (const k of ['en', 'o', 'd']) if (spec[k]) t[k] = String(spec[k]);
    t.cols = (spec.cols || []).map(c => { const o = typeof c === 'string' ? { n: c } : { ...c }; if (o.pk) { o.pk = true; delete o.nn; } return o; });
    (s.tables = s.tables || []).push(t);
    return t;
  }
  // ---- Data Movement Rules
  function addRule(M, spec) {
    const n = String(spec.n || '').trim(), type = spec.type || 'archive';
    if (!n) throw new Error('addRule: the rule needs a name');
    if (!RULE_TYPES.some(x => x[0] === type)) throw new Error('addRule: unknown rule type ' + type);
    if ((M.dmrules || []).some(r => lc(r.n) === lc(n))) throw new Error('addRule: there is already a rule called ' + n);
    const r = { id: MD.uid(), n, type };
    if (type === 'list') { if (spec.items && spec.items.length) { r.items = spec.items.map(String); if (spec.di !== undefined) r.di = spec.di; } }
    else if (isTextRule(type)) { if (spec.x) r.x = String(spec.x); } else if (spec.v !== undefined && spec.v !== '') r.v = String(spec.v);
    const bad = Object.entries({ x: r.x, v: r.v }).find(([, v]) => v !== undefined && MD.ruleValueProblem(type, v));
    if (bad) throw new Error(`addRule: the value ${MD.ruleValueProblem(type, bad[1])}`);
    (M.dmrules = M.dmrules || []).push(r);
    return r;
  }
  function delRule(M, id) { M.dmrules = (M.dmrules || []).filter(r => r.id !== id); if (!M.dmrules.length) delete M.dmrules; MD.pruneLineage(M); }
  // What a rule says, for the Value column: the text, True/False, the default item of a list ...
  function ruleValue(r, v) {
    if (r.type === 'list') return v !== undefined ? v : (r.items || [])[r.di || 0] || '';
    const x = v !== undefined ? v : isTextRule(r.type) ? r.x : r.v;
    return x === undefined ? '' : r.type === 'boolean' ? (x === 'true' ? 'True' : 'False') : String(x);
  }
  // The rules bound to an object (anything with lin.rules, or a transformation's rules), with its own value where it overrides: [{rule, v?, shown}]
  const boundRules = (M, rules) => (rules || []).map(b => { const rule = (M.dmrules || []).find(r => r.id === b.r); return rule && { rule, ...(b.v !== undefined ? { v: b.v } : {}), shown: ruleValue(rule, b.v) }; }).filter(Boolean);
  // bind / unbind on a LIST OWNER: the array that holds the bindings ({r, v?}); returns the new array (undefined when empty)
  const bindRule = (list, ruleId, v) => (list || []).some(b => b.r === ruleId) ? list : [...(list || []), { r: ruleId, ...(v !== undefined ? { v } : {}) }];
  const unbindRule = (list, ruleId) => { const l = (list || []).filter(b => b.r !== ruleId); return l.length ? l : undefined; };
  const overrideRule = (list, ruleId, v) => (list || []).map(b => (b.r === ruleId ? (v === undefined || v === '' ? { r: b.r } : { r: b.r, v }) : b));
  // ---- Data Movement Properties (registration of source and target models)
  const localModels = M => [{ m: 'L', n: 'Logical' }, ...(M.physical || []).map(p => ({ m: p.id, n: p.n }))];
  const regOf = (M, m) => (M.dmp || []).find(p => p.m === m);
  const refKey = r => (r.s !== undefined ? 's' + r.s : 'm' + r.m);
  // side: 'src' | 'tgt', lv: 'd' | 's'
  function register(M, m, side, lv, ref) {
    if (!localModels(M).some(x => x.m === m)) throw new Error('register: no such model');
    if (ref.s !== undefined && !system(M, ref.s)) throw new Error('register: a source does not exist');
    if (ref.m !== undefined && !localModels(M).some(x => x.m === ref.m)) throw new Error('register: no such model to register');
    let p = regOf(M, m); if (!p) (M.dmp = M.dmp || []).push(p = { id: MD.uid(), m });
    p[side] = p[side] || {}; const l = (p[side][lv] = p[side][lv] || []);
    if (!l.some(r => refKey(r) === refKey(ref))) l.push(ref.s !== undefined ? { s: ref.s } : { m: ref.m });
    return p;
  }
  function unregister(M, m, side, lv, ref) {
    const p = regOf(M, m); if (!p || !p[side] || !p[side][lv]) return;
    p[side][lv] = p[side][lv].filter(r => refKey(r) !== refKey(ref)); if (!p[side][lv].length) delete p[side][lv]; if (!Object.keys(p[side]).length) delete p[side];
  }
  const registered = (M, m, side, lv) => ((regOf(M, m) || {})[side] || {})[lv] || [];
  const refLabel = (M, r) => (r.s !== undefined ? (system(M, r.s) || { n: '(missing system)' }).n : (localModels(M).find(x => x.m === r.m) || { n: '(missing model)' }).n);
  // ---- column mappings of one column or table (the attribute editor's four lists)
  const lvOf = f => f.lv || 'direct';
  const sourcesOf = (M, ep, lv = 'direct') => (M.flows || []).filter(f => lvOf(f) === lv && covers(f.to, ep));
  const targetsOf = (M, ep, lv = 'direct') => (M.flows || []).filter(f => lvOf(f) === lv && covers(f.from, ep));
  // Replace the mappings of one list: side 'source' = mappings INTO ep, 'target' = out of it; picks = the other ends [{ep, ...}] that should be there. A mapping that stays keeps its text unless
  // new text is given. Returns the mappings now in the list.
  function setMappings(M, ep, side, lv, picks, text = {}) {
    const mine = f => lvOf(f) === lv && key(side === 'source' ? f.to : f.from) === key(ep), other = f => (side === 'source' ? f.from : f.to);
    const want = new Map(picks.map(p => [key(p), p]));
    M.flows = (M.flows || []).filter(f => !mine(f) || want.has(key(other(f))));
    const kept = new Set((M.flows || []).filter(mine).map(f => key(other(f))));
    for (const f of (M.flows || []).filter(mine)) { if (text.rule !== undefined) { if (text.rule) f.rule = String(text.rule); else delete f.rule; } if (text.d !== undefined) { if (text.d) f.d = String(text.d); else delete f.d; } }
    for (const [k, p] of want) if (!kept.has(k)) { const f = side === 'source' ? addFlow(M, p, ep, { rule: text.rule, d: text.d }) : addFlow(M, ep, p, { rule: text.rule, d: text.d }); if (lv === 'secondary') f.lv = 'secondary'; }
    if (!M.flows.length) delete M.flows;
    return (M.flows || []).filter(mine);
  }
  // ---- Data Lineage data flows
  const dflow = (M, id) => (M.dflows || []).find(d => d.id === id);
  function addDataFlow(M, spec) {
    const n = String(spec.n || '').trim(); if (!n) throw new Error('addDataFlow: the data flow needs a name');
    const df = { id: MD.uid(), n, tr: [], cm: [], st: [] }; if (spec.d) df.d = String(spec.d);
    (M.dflows = M.dflows || []).push(df); return df;
  }
  function delDataFlow(M, id) { M.dflows = (M.dflows || []).filter(d => d.id !== id); if (!M.dflows.length) delete M.dflows; }
  const tableEp = ep => (isLocal(ep) ? { e: ep.e } : { s: ep.s, t: ep.t });
  // Drag a table onto the window: a component. The same table is not added twice (it is returned).
  function addComponent(M, df, ep, x = 40, y = 40) {
    const t = tableEp(ep), bad = endpointProblem(M, t); if (bad) throw new Error('addComponent: ' + bad);
    const had = df.cm.find(c => tableKey(c.ep) === tableKey(t)); if (had) return had;
    const c = { id: MD.uid(), ep: t, x: Math.round(x), y: Math.round(y) }; df.cm.push(c); return c;
  }
  function addTransformation(M, df, spec = {}) {
    let n = String(spec.n || '').trim(); if (!n) { let i = 1; while (df.tr.some(t => lc(t.n) === 'transformation' + i)) i++; n = 'Transformation' + i; }
    const t = { id: MD.uid(), n, x: Math.round(spec.x || 0), y: Math.round(spec.y || 0), in: [], out: [] };
    if (spec.type) t.type = String(spec.type); (df.tr).push(t); return t;
  }
  function connectStream(M, df, a, b) {
    const ends = new Set([...df.cm.map(c => c.id), ...df.tr.map(t => t.id)]);
    if (!ends.has(a) || !ends.has(b)) throw new Error('connectStream: both ends must be on the data flow');
    if (a === b) throw new Error('connectStream: a stream needs two different ends');
    const had = df.st.find(s => s.a === a && s.b === b); if (had) return had;
    const s = { id: MD.uid(), a, b }; df.st.push(s); return s;
  }
  // The tables with a stream INTO a transformation (dir 'in') or out of it ('out'), each with its columns: what the Inputs / Outputs tree offers
  function ioOffered(M, df, tr, dir) {
    const ids = df.st.filter(s => (dir === 'in' ? s.b === tr.id : s.a === tr.id)).map(s => (dir === 'in' ? s.a : s.b));
    return ids.map(id => df.cm.find(c => c.id === id)).filter(Boolean).map(c => ({ comp: c, table: describe(M, c.ep), cols: tableColumns(M, c.ep) }));
  }
  // Every column of a table: [{ep (column end), n, t, pk, fk}]
  function tableColumns(M, ep) {
    if (isLocal(ep)) { const e = MD.ent(M, ep.e); return e ? e.a.map(a => ({ ep: { e: e.id, a: a.id }, n: a.n, t: MD.type(M, a), pk: !!a.pk, fk: !!a.fk })) : []; }
    const t = tableOf(system(M, ep.s), ep.t); return t ? t.cols.map(c => ({ ep: { s: ep.s, t: t.n, c: colName(c) }, n: colName(c), t: (c && c.t) || '', pk: !!(c && c.pk), fk: false })) : [];
  }
  function setIO(M, df, tr, dir, eps) {
    const offered = ioOffered(M, df, tr, dir === 'out' ? 'out' : 'in'), ok = new Set(offered.flatMap(o => o.cols.map(c => key(c.ep))));
    const bad = eps.find(ep => !ok.has(key(ep))); if (bad) throw new Error('setIO: a column is not of a table connected to this transformation');
    tr[dir === 'out' ? 'out' : 'in'] = eps.map(ep => ({ ...ep }));
  }
  const compIds = df => new Set(df.cm.map(c => c.id));
  function delStream(df, id) { df.st = df.st.filter(s => s.id !== id); }
  function delTransformation(df, id) { df.tr = df.tr.filter(t => t.id !== id); df.st = df.st.filter(s => s.a !== id && s.b !== id); }
  // Deleting a component takes its streams, and drops its columns from the inputs / outputs of the transformations it was connected to
  function delComponent(M, df, id) {
    const c = df.cm.find(x => x.id === id); if (!c) return;
    df.cm = df.cm.filter(x => x.id !== id); df.st = df.st.filter(s => s.a !== id && s.b !== id);
    for (const t of df.tr) for (const k of ['in', 'out']) t[k] = t[k].filter(ep => tableKey(ep) !== tableKey(c.ep));
  }
  // The data flows, transformations, streams and rules that touch an object of this model (for Where Used)
  function dflowUses(M, entityId) {
    const out = [];
    for (const df of M.dflows || []) {
      if (df.cm.some(c => c.ep.e === entityId)) out.push({ df, what: 'table' });
      for (const t of df.tr) if ([...t.in, ...t.out].some(ep => ep.e === entityId)) out.push({ df, what: 'transformation', tr: t });
    }
    return out;
  }

  // ---- report blocks (report.js: {table: {title, cols, rows}}; a cell is text, or {pre} for code). Everything is escaped by the report writer.
  const sourceLabel = s => { const ty = (SRC_TYPES.find(x => x[0] === typeOf(s)) || [0, typeOf(s)])[1]; return ['api', 'report'].includes(s.kind) ? `${ty} (${s.kind}, Archos DataLabs)` : ty; };
  const levelOf = f => (f.lv === 'secondary' ? 'Secondary' : 'Direct');
  const table = (title, cols, rows) => ({ table: { title, cols, rows } });
  const ruleRows = (M, list) => boundRules(M, list).map(b => [b.rule.n, ruleTypeLabel(b.rule.type), b.shown]);
  function entityBlocks(M, e) {
    const out = [], lin = e.lin || {}, maps = (M.flows || []).filter(f => [f.from, f.to].some(ep => ep.e === e.id));
    if (lin.freq || lin.last) out.push(table(`${e.n} Data Sourcing`, ['How often is the data sourced', 'When was it last sourced'], [[lin.freq || 'Unknown', lin.last || 'Unknown']]));
    out.push(table(`${e.n} Transfer Details Rules`, ['Name', 'Type', 'Rule Text/Value'], ruleRows(M, lin.rules || [])));
    if (maps.length) out.push(table(`${e.n} Column Remaps`, ['From', 'To', 'Level', 'Transformation Logic', 'Transformation Description'], maps.map(f => [label(M, f.from), label(M, f.to), levelOf(f), f.rule || '', f.d || ''])));
    return out;
  }
  const bindCount = (M, id) => M.e.filter(e => ((e.lin || {}).rules || []).some(b => b.r === id)).length + M.e.reduce((n, e) => n + e.a.filter(a => ((a.lin || {}).rules || []).some(b => b.r === id)).length, 0) + (M.dflows || []).reduce((n, df) => n + df.tr.filter(t => (t.rules || []).some(b => b.r === id)).length, 0);
  const ruleBlocks = M => ((M.dmrules || []).length ? [table('Transfer Details Rules', ['Name', 'Type', 'Rule Text/Value', 'Bound objects'], M.dmrules.map(r => [r.n, ruleTypeLabel(r.type), ruleValue(r), String(bindCount(M, r.id))]))] : []);
  function dmpBlocks(M) {
    const rows = [];
    for (const p of M.dmp || []) for (const [side, word] of [['src', 'Source'], ['tgt', 'Target']]) for (const [lv, lw] of [['d', 'Direct'], ['s', 'Secondary']]) for (const r of ((p[side] || {})[lv] || [])) rows.push([refLabel(M, { m: p.m }), word, lw, refLabel(M, r)]);
    return rows.length ? [table('Transfer Details', ['Model', 'Direction', 'Level', 'Registered model or source'], rows)] : [];
  }
  const ioText = (M, l) => l.map(ep => { const d = describe(M, ep); return d.table + (d.col ? '.' + d.col : ''); }).join('; ');
  const dflowBlocks = M => (M.dflows || []).map(df => table(`Data Flow ${df.n}`, ['Transformation', 'Type', 'Inputs', 'Outputs', 'Business Definition', 'Code Definition'], df.tr.map(t => [t.n, t.type || '<unspecified>', ioText(M, t.in), ioText(M, t.out), t.biz || '', { pre: t.code || '' }])));
  // ---- output
  const cell = v => { v = String(v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }; // a spreadsheet must not run a cell as a formula
  function csv(M) {
    const rows = [['From system', 'From table', 'From column', 'To system', 'To table', 'To column', 'Transformation', 'Description']];
    for (const f of M.flows || []) { const a = describe(M, f.from), b = describe(M, f.to); rows.push([a.system, a.table, a.col, b.system, b.table, b.col, f.rule || '', f.d || '']); }
    return rows.map(r => r.map(cell).join(',')).join('\n') + '\n';
  }
  const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  // A self-contained <svg>: upstream on the left, the start in the middle, downstream on the right.
  function svg(M, tr) {
    if (!tr.nodes.length) return '<p class="muted">Nothing to show.</p>';
    const W = 230, H = 42, GX = 90, GY = 16, by = new Map();
    for (const n of tr.nodes) { if (!by.has(n.depth)) by.set(n.depth, []); by.get(n.depth).push(n); }
    const depths = [...by.keys()].sort((a, b) => a - b), pos = new Map();
    for (const d of depths) by.get(d).sort((a, b) => label(M, a.ep).localeCompare(label(M, b.ep))).forEach((n, i) => pos.set(n.key, { x: 20 + (d - depths[0]) * (W + GX), y: 20 + i * (H + GY) }));
    const width = 40 + depths.length * (W + GX) - GX, height = 40 + Math.max(...depths.map(d => by.get(d).length)) * (H + GY) - GY;
    const edge = f => {
      const a = tr.nodes.find(n => covers(f.from, n.ep) && covers(n.ep, f.from)) || tr.nodes.find(n => covers(f.from, n.ep)), b = tr.nodes.find(n => covers(f.to, n.ep) && covers(n.ep, f.to)) || tr.nodes.find(n => covers(f.to, n.ep));
      if (!a || !b) return '';
      const p = pos.get(a.key), q = pos.get(b.key), x1 = p.x + W, y1 = p.y + H / 2, x2 = q.x, y2 = q.y + H / 2, c = Math.max(30, Math.abs(x2 - x1) / 2);
      return `<path class="ln" d="M${x1} ${y1}C${x1 + c} ${y1} ${x2 - c} ${y2} ${x2} ${y2}" marker-end="url(#arr)"><title>${esc(f.rule || 'no transformation described')}</title></path>`;
    };
    const box = n => {
      const d = describe(M, n.ep), p = pos.get(n.key);
      return `<g transform="translate(${p.x},${p.y})"><rect class="nb${n.depth === 0 ? ' st' : ''}${d.ok ? '' : ' bad'}" width="${W}" height="${H}" rx="4"/><text class="sm" x="8" y="15">${esc(clip(d.system + ' · ' + d.table, 34))}</text><text class="t" x="8" y="33">${esc(clip(d.col || '(whole table)', 30))}</text><title>${esc(label(M, n.ep))}</title></g>`;
    };
    const css = '.nb{fill:#fff;stroke:#445}.nb.st{fill:#fff6d6;stroke:#a60;stroke-width:2}.nb.bad{stroke:#a11;stroke-dasharray:4 3}text{font:12px system-ui,sans-serif;fill:#222}.sm{font-size:10px;fill:#667}.t{font-weight:600}.ln{fill:none;stroke:#445;stroke-width:1.4}';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" style="max-width:100%;height:auto"><style>${css}</style><defs><marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0L10 5L0 10z" fill="#445"/></marker></defs>${(tr.edges.map(edge)).join('')}${tr.nodes.map(box).join('')}</svg>`;
  }
  // The documentation section. esc turns text into safe HTML; '' when the model has no lineage.
  function reportHtml(M, e = esc) {
    const S = M.systems || [], F = M.flows || [];
    if (!S.length && !F.length && !(M.dmrules || []).length && !(M.dflows || []).length) return '';
    const text = s => e(s || '').replace(/\n/g, '<br>');
    const blockHtml = b => `<h3>${e(b.table.title)}</h3><table><tr>${b.table.cols.map(c => `<th>${e(c)}</th>`).join('')}</tr>${b.table.rows.map(r => `<tr>${r.map(c => (c && typeof c === 'object' ? `<td><pre>${e(c.pre)}</pre></td>` : `<td>${text(c)}</td>`)).join('')}</tr>`).join('')}</table>`;
    return `<h2 id="lineage">Data lineage</h2>
      <h3>Systems</h3><table><tr><th>System</th><th>Type</th><th>Tables known</th><th>Description</th></tr>${S.map(s => `<tr><td>${e(s.n)}</td><td>${e(sourceLabel(s))}</td><td>${(s.tables || []).length || ''}</td><td>${text(s.d)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">None.</td></tr>'}</table>
      <h3>Mappings</h3><table><tr><th>From</th><th>To</th><th>Level</th><th>Transformation</th><th>Description</th></tr>${F.map(f => `<tr><td>${e(label(M, f.from))}</td><td>${e(label(M, f.to))}</td><td>${levelOf(f)}</td><td>${text(f.rule)}</td><td>${text(f.d)}</td></tr>`).join('') || '<tr><td colspan="5" class="muted">None.</td></tr>'}</table>${[...ruleBlocks(M), ...dmpBlocks(M), ...dflowBlocks(M)].map(blockHtml).join('')}`;
  }

  return { sourceLabel, entityBlocks, ruleBlocks, dmpBlocks, dflowBlocks, SRC_TYPES, KIND_OF, CONN_FIELDS, CONN_ON, DBMS, DBMS_VER, TR_TYPES, RULE_TYPES, ruleTypeLabel, isTextRule, typeOf, colName, tableOf, setSystem, addSource, addSourceTable, addRule, delRule, ruleValue, boundRules, bindRule, unbindRule, overrideRule,
    localModels, regOf, register, unregister, registered, refLabel, sourcesOf, targetsOf, setMappings, dflow, addDataFlow, delDataFlow, addComponent, addTransformation, connectStream, ioOffered, tableColumns, setIO, compIds, delStream, delTransformation, delComponent, dflowUses,
    KINDS, LIMITS, isLocal, key, tableKey, covers, describe, label, trace, unmapped, addSystem, addFlow, endpointProblem, snapshot, csv, svg, reportHtml };
})();
if (typeof module !== 'undefined') module.exports = LIN;
