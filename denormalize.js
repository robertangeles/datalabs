// Denormalization Mapping (pure): six wizards.
// Our physical model is DERIVED from the logical model, so a mapping is a declarative record on the physical model, M.dn (a copy per physical model, like M.target):
//   {id, kind, n (name), d? (description), ...}  applied in order to a COPY of the model when the physical model is derived (DDL, diagram, reports).
//   rollup   {parent, kids:[tableId], rep}            the parent absorbs the children's columns and foreign keys; the child's own key and its key to the parent go; rep = repeating-group count
//   rolldown {parent, kids:[tableId]}                 the parent's columns and keys merge into each child; the parent goes
//   hsplit   {t, parts:[{tn,en,own?,sub?}], drop?:["relId:k"]}            one table becomes parts.length identical tables (drop: relationships not kept, k = 1-based part)
//   vsplit   {t, parts:[...], cols:[[attrId]], drop?}                     the same, the non-key non-FK columns distributed over the parts (cols[k-1])
//   merge    {tabs:[tableId], base, tn, en, own?}      unrelated tables with identical keys become the base table (same-named columns are unified)
//   colmap   {col, to}                                  the column is copied to another table (undoes with the model like any edit)
// A table made by a mapping has a derived id (<table id>-s<k>), so the same mappings always give the same tables.
const DN = (() => {
  const MD = typeof require === 'function' ? require('./model.js') : { CONTROL, ent, typeSrc, fkLinks, fkKeys, setLinks, syncFks, delEntity, detachRel, delRel, numberObjects };
  const KINDS = ['rollup', 'rolldown', 'hsplit', 'vsplit', 'merge', 'colmap'];
  const TITLE = { rollup: 'Roll Up Denormalization', rolldown: 'Roll Down Denormalization', hsplit: 'Split by Rows', vsplit: 'Split by Columns', merge: 'Combine Tables', colmap: 'Column Remap' };
  const WORD = { rollup: 'Rollup', rolldown: 'Rolldown', hsplit: 'Split_by_Rows', vsplit: 'Split_by_Columns', merge: 'Combine_Tables', colmap: 'Column_Remap' };
  const MAX_PARTS = 50, MAX_REP = 50, MAX_RECORDS = 100, MAX_ID = 64;
  // The result is bounded, whatever the records say: chained mappings multiply (a roll up of a roll up repeats the repeated columns), so the SIZE of what a mapping would make is checked
  // before it is made. MAX_FACTOR bounds the product of the repeat counts (and of the part counts) of all the mappings of a physical model.
  const MAX_COLS_TABLE = 1000, MAX_COLS_MODEL = 50000, MAX_TABLES = 5000, MAX_FACTOR = 1000, MAX_NEW_TABLES = 500, MAX_NEW_COLS = 20000; // (the last two: what all the mappings together may ADD to the model they start from)
  const start = new WeakMap(); // the size a model had when its mappings began
  const from = new WeakMap(); // a table a split made -> the id of the table it was split from; Make Independent records it as the part's source (kept apart from the table: the derived model is unchanged)
  const orig = new WeakMap(); // a column a mapping copied -> the id of the column it was copied from; Make Independent records it (aiFrom) so AI Assistant keeps the source's marking
  const keys = new WeakMap(); // a column that is or was a foreign key -> the ids of the key columns it copied; kept when a mapping makes it a plain column (aiKey)
  const copied = (c, a) => { orig.set(c, orig.get(a) || a.id); if (keys.has(a)) keys.set(c, keys.get(a)); return c; };
  function noteKeys(X) {
    const cols = new Map(X.e.flatMap(e => e.a.map(a => [a.id, a])));
    for (const a of cols.values()) if (a.fk) keys.set(a, [...MD.fkKeys(cols, a, k => [orig.get(k) || k.id, ...(keys.get(k) || [])], new Set(keys.get(a)))]);
  }
  const sizeErr = () => Object.assign(new Error('size'), { size: true });
  const clone = o => JSON.parse(JSON.stringify(o));
  const tn = e => String(e.pn || e.n || '').trim(), cn = a => String(a.pn || a.n || '').trim();
  const gid = (a, b) => `${a}-${b}`;
  const linked = a => MD.fkLinks(a).length > 0;
  const nm = r => r.card !== 'N:M';
  // The next free column name of table e (case-insensitive): base, base_2, base_3 ... Every name handed out is remembered, so a loop over many columns stays linear.
  const namer = e => { const used = new Set(e.a.map(a => cn(a).toLowerCase())); return base => { let n = base, i = 2; while (used.has(n.toLowerCase())) n = base + '_' + i++; used.add(n.toLowerCase()); return n; }; };
  // A derived column id is the source id plus a suffix; chained mappings could make the same one twice, so every one made is checked against the ids in use.
  const idsOf = X => new Set(X.e.flatMap(e => e.a.map(a => a.id)));
  const freshId = (used, id) => { while (used.has(id)) id += '_'; used.add(id); return id; };
  const totals = X => X.e.reduce((t, e) => (t.cols += e.a.length, t), { cols: 0, tabs: X.e.length });
  // Throws (size) unless the model can take `cols` more columns and `tabs` more tables, and the tables named in `tables` stay within the column limit of one table.
  function need(X, cols, tabs, ...tables) { const t = totals(X), b = start.get(X) || t; if (t.cols + cols > Math.min(MAX_COLS_MODEL, b.cols + MAX_NEW_COLS) || t.tabs + tabs > Math.min(MAX_TABLES, b.tabs + MAX_NEW_TABLES) || tables.some(n => n > MAX_COLS_TABLE)) throw sizeErr(); }
  const relsBetween = (M, p, c) => M.r.filter(r => r.p === p && r.c === c && r.card !== 'N:M');
  const seq = X => X.seq || (X.seq = {});

  // ---- what each wizard may start from: two related tables = Roll Up + Roll Down; one table = Horizontal + Vertical Splits;
  // unrelated tables with identical key columns = Table Merges; a column = Column Mappings. M: the physical model as derived (apply(M)).
  // OPEN: whether "identical primary keys" compares names only (MrgA/MrgB had no key at all, and their one column had the same name).
  function available(M, tables, colId) {
    const out = { rollup: false, rolldown: false, hsplit: false, vsplit: false, merge: false, colmap: false };
    const ts = [...new Set(tables)].map(id => MD.ent(M, id)).filter(Boolean);
    if (colId && M.e.length > 1 && M.e.some(e => e.a.some(a => a.id === colId))) out.colmap = true;
    if (ts.length === 1) { out.hsplit = out.vsplit = true; return out; }
    if (ts.length < 2) return out;
    const pairs = (a, b) => relsBetween(M, a.id, b.id).length || relsBetween(M, b.id, a.id).length;
    const parent = ts.find(p => ts.every(c => c === p || relsBetween(M, p.id, c.id).length > 0));
    if (parent) out.rollup = out.rolldown = true;
    else if (ts.every((a, i) => ts.every((b, j) => i === j || !pairs(a, b)))) {
      const key = e => e.a.filter(a => a.pk).map(cn).sort().join('\u0001');
      if (ts.every(e => key(e) === key(ts[0]))) out.merge = true;
    }
    return out;
  }
  const parentOf = (M, tables) => { const ts = tables.map(id => MD.ent(M, id)).filter(Boolean); return ts.find(p => ts.every(c => c === p || relsBetween(M, p.id, c.id).length > 0)); };
  // The repeat count a Roll Up starts from: the cardinality of the relationship when it is exactly N, else 1.
  const defaultRep = (M, parentId, kidId) => { const r = relsBetween(M, parentId, kidId)[0]; return r && r.cd === 'n' && r.cn >= 1 ? Math.min(r.cn, MAX_REP) : 1; };
  // <Table>_<Kind>_Reshaping_<n>, n the first number not used by another mapping of the physical model.
  function defaultName(M, kind, base) {
    const used = new Set((M.dn || []).map(m => String(m.n).toLowerCase()));
    for (let i = 1; ; i++) { const n = `${base}_${WORD[kind]}_Reshaping_${i}`; if (!used.has(n.toLowerCase())) return n; }
  }
  // The names a split starts from: the pre-mapped table, then <name>_1 ... (Entity Name stays the table's own).
  const splitParts = (e, n) => Array.from({ length: n }, (_, i) => ({ tn: `${tn(e)}_${i + 1}`, en: e.n, own: e.sc || '', sub: false }));

  // ---- applying one mapping to the (cloned) model X. Each returns false when the mapping no longer fits the model (a table was deleted ...): it is then skipped.
  function rollup(X, rec) {
    const P = MD.ent(X, rec.parent), kids = (rec.kids || []).map(id => MD.ent(X, id));
    if (!P || !kids.length || new Set(kids).size !== kids.length || kids.some(k => !k || k === P || !relsBetween(X, P.id, k.id).length)) return false;
    const rep = Math.max(1, Math.min(MAX_REP, rec.rep | 0 || 1));
    { let grow = P.a.length; for (const C of kids) grow += C.a.length * rep; need(X, grow - P.a.length, 0, grow); } // (an upper bound: every column of every child repeated)
    const fresh = namer(P), used = idsOf(X); P.pkn = (P.pkn || 'PK' + P.no) + '_1'; // the parent's key constraint is renamed PK<n>_1
    for (const C of kids) {
      const rids = new Set(relsBetween(X, P.id, C.id).map(r => r.id));
      X.r.filter(r => r.p === C.id && r.c === C.id).forEach(r => MD.delRel(X, r.id)); // a recursive relationship of the child is not carried over
      const group = C.a.filter(a => !a.pk && !linked(a)), moved = C.a.filter(a => linked(a) && !MD.fkLinks(a).some(l => rids.has(l.rel)));
      for (const r of X.r) {
        if (r.card === 'N:M' || rids.has(r.id)) continue;
        if (r.c === C.id) { r.c = P.id; r.ident = false; } // the child's other foreign keys are absorbed (non-key: the parent's key stays the identifier)
        else if (r.p === C.id) r.p = P.id; // its own children now hang from the parent (their key columns are rebuilt from the parent's key)
      }
      const gone = new Set([...moved, ...group]); C.a = C.a.filter(a => !gone.has(a));
      for (const a of moved) { const free = fresh(cn(a)); if (free !== cn(a)) { a.fk = { ...a.fk, role: free }; a.n = free; delete a.pn; } P.a.push(a); }
      for (let i = 0; i < rep; i++) for (const a of group) { // the repeating group: c, c_1, c_2
        const c = copied(i ? { ...clone(a), id: freshId(used, gid(a.id, 'r' + i)), n: fresh(`${a.n}_${i}`) } : { ...a, n: fresh(a.n) }, a);
        if (i) delete c.pn; P.a.push(c);
      }
      MD.delEntity(X, C.id);
    }
    MD.syncFks(X); return true;
  }
  function rolldown(X, rec) {
    const P = MD.ent(X, rec.parent), kids = (rec.kids || []).map(id => MD.ent(X, id));
    if (!P || !kids.length || new Set(kids).size !== kids.length || kids.some(k => !k || k === P || !relsBetween(X, P.id, k.id).length)) return false;
    if (kids.length > 200) return false;
    need(X, kids.length * P.a.length, 0, ...kids.map(k => k.a.length + P.a.length));
    const ids = new Set(kids.map(k => k.id)), first = kids[0], res = {};
    X.r.filter(r => r.p === P.id && r.c === P.id).forEach(r => MD.delRel(X, r.id)); // a recursive relationship of the parent goes with it
    const up = X.r.filter(r => r.c === P.id && r.p !== P.id && nm(r)); // the parent's own foreign keys: each child gets the relationship too
    for (const r of X.r) if (r.p === P.id && !ids.has(r.c) && nm(r)) r.p = first.id; // the other children of the parent hang from the (first) child
    for (const C of kids) {
      const rids = new Set(relsBetween(X, P.id, C.id).map(r => r.id)), arrived = C.a.filter(a => MD.fkLinks(a).some(l => rids.has(l.rel))), arrivedSet = new Set(arrived), fresh = namer(C), used = idsOf(X);
      rids.forEach(id => MD.detachRel(X, id)); // the parent's key arrives as ordinary columns (still key columns when the relationship identified)
      const own = C.a.filter(a => !arrivedSet.has(a)), added = P.a.filter(a => !a.pk && !linked(a)).map(a => copied({ ...clone(a), id: freshId(used, gid(a.id, 'd' + C.id)), n: fresh(a.n) }, a));
      C.a = [...own.filter(a => a.pk), ...arrived.filter(a => a.pk), ...arrived.filter(a => !a.pk), ...added, ...own.filter(a => !a.pk)]; // order: C11 Id (PK), P11 Id, c11_val
      for (const q of up) {
        const rid = gid(q.id, 'd' + C.id), roles = P.a.flatMap(a => MD.fkLinks(a).filter(l => l.rel === q.id && l.role).map(l => [l.ref, l.role]));
        const c = { ...clone(q), id: rid, c: C.id, no: ++seq(X).r }; delete c.cname; delete c.cfz; X.r.push(c);
        for (const k of (MD.ent(X, q.p) || { a: [] }).a.filter(a => a.pk)) res[rid + ':' + k.id] = { action: 'unify' }; // a native column of the same name is the key column (the parent's key came as ordinary columns)
        for (const [ref, role] of roles) res[rid + ':' + ref] = { action: 'role', name: role };
      }
    }
    const was = new Map(P.a.flatMap(p => MD.fkLinks(p).map(l => [l.rel + ':' + l.ref, p]))); // the parent's foreign key column each link came from
    MD.delEntity(X, P.id); MD.syncFks(X, res);
    // the parent's own foreign key columns are re-created by syncFks under each child: they come from the parent too
    const made = new Map(kids.flatMap(C => up.map(q => [gid(q.id, 'd' + C.id), q.id])));
    for (const C of kids) for (const a of C.a) { const l = MD.fkLinks(a).find(l => made.has(l.rel)); if (l) copied(a, was.get(made.get(l.rel) + ':' + l.ref) || P.a[0]); }
    return true;
  }
  function merge(X, rec) {
    const tabs = (rec.tabs || []).map(id => MD.ent(X, id)), base = MD.ent(X, rec.base) || tabs[0];
    if (tabs.length < 2 || tabs.length > 200 || tabs.some(t => !t) || new Set(tabs).size !== tabs.length || !tabs.includes(base)) return false;
    need(X, 0, 0, tabs.reduce((n, t) => n + t.a.length, 0));
    for (const T of tabs) {
      if (T === base) continue;
      for (const r of X.r) { if (r.c === T.id) r.c = base.id; if (r.p === T.id) r.p = base.id; }
      X.r.filter(r => r.p === base.id && r.c === base.id && r.card !== 'N:M').forEach(r => MD.delRel(X, r.id)); // a relationship between merged tables would be recursive
      for (const a of T.a) if (!linked(a) && !base.a.some(b => cn(b).toLowerCase() === cn(a).toLowerCase())) base.a.push(a); // the same-named columns are one
      MD.delEntity(X, T.id);
    }
    if (typeof rec.en === 'string' && rec.en) base.n = rec.en;
    if (typeof rec.tn === 'string' && rec.tn) base.pn = rec.tn;
    if (typeof rec.own === 'string') { if (rec.own) base.sc = rec.own; else delete base.sc; }
    MD.syncFks(X); return true;
  }
  // Horizontal and vertical split share everything but the columns each part gets.
  function split(X, rec, vertical) {
    const T = MD.ent(X, rec.t), parts = rec.parts;
    if (!T || !Array.isArray(parts) || parts.length < 1 || parts.length > MAX_PARTS) return false;
    need(X, parts.length * T.a.length, parts.length - 1, T.a.length);
    const used = idsOf(X), rels = X.r.filter(r => (r.p === T.id || r.c === T.id) && r.card !== 'N:M'), dropped = new Set(rec.drop || []), made = [], objs = [];
    const keep = (r, k) => !dropped.has(r.id + ':' + k);
    parts.forEach((part, i) => {
      const k = i + 1, id = gid(T.id, 's' + k), amap = new Map(), cloneId = r => gid(r.id, 's' + k);
      const want = vertical ? new Set((rec.cols && rec.cols[i]) || []) : null;
      const cols = T.a.filter(a => !vertical || a.pk || linked(a) || want.has(a.id));
      cols.forEach(a => amap.set(a.id, freshId(used, gid(a.id, 's' + k))));
      const copy = { ...clone(T), id, n: part.en || T.n, pn: part.tn || tn(T) + '_' + k, no: ++seq(X).e, pkn: (T.pkn || 'PK' + T.no) + '_' + k, x: (T.x || 0) + 270 * i, y: T.y };
      if (part.own) copy.sc = part.own; else if (part.own === '') delete copy.sc;
      for (const key of ['ak', 'idx']) if (copy[key]) copy[key] = copy[key].filter(x => x.cols.every(c => amap.has(c))).map(x => ({ ...x, id: gid(x.id, 's' + k), cols: x.cols.map(c => amap.get(c)), n: `${x.n}_${k}`, ...(x.pn ? { pn: `${x.pn}_${k}` } : {}) }));
      if (copy.st) { for (const key of ['part', 'clu']) if (copy.st[key]) copy.st[key] = copy.st[key].filter(c => amap.has(c)).map(c => amap.get(c)); }
      copy.a = cols.map(a => {
        const c = copied({ ...clone(a), id: amap.get(a.id) }, a);
        if (!a.fk) return c;
        const L = MD.fkLinks(a).map(l => { const r = rels.find(x => x.id === l.rel); return r && keep(r, k) ? { ...l, rel: cloneId(r), ref: r.p === T.id ? amap.get(l.ref) || l.ref : l.ref } : null; }).filter(Boolean);
        if (L.length) MD.setLinks(c, L); else { const s = MD.typeSrc(X, a); c.t = s.t; if (s.pt) c.pt = clone(s.pt); c.nn = c.nn || !!a.pk || MD.fkLinks(a).some(l => { const r = rels.find(x => x.id === l.rel); return r && !r.opt; }); delete c.fk; }
        return c;
      });
      for (const r of rels) {
        if (!keep(r, k)) continue;
        const c = { ...clone(r), id: cloneId(r), p: r.p === T.id ? id : r.p, c: r.c === T.id ? id : r.c, no: ++seq(X).r };
        if (c.cname) c.cname = `${c.cname}_${k}`;
        if (r.p === T.id && r.pkey) { if ((copy.ak || []).some(x => x.id === gid(r.pkey, 's' + k))) c.pkey = gid(r.pkey, 's' + k); else delete c.pkey; }
        if (r.sk) c.sk = r.sk.map(x => amap.get(x) || x).filter((x, j, all) => all.indexOf(x) === j);
        made.push(c);
        if (r.p === T.id && r.c !== T.id) { // the child's key columns serve the new relationship too
          const H = MD.ent(X, r.c); for (const a of H.a) { const l = MD.fkLinks(a).find(x => x.rel === r.id); if (l) MD.setLinks(a, [...MD.fkLinks(a), { rel: c.id, ref: amap.get(l.ref) || l.ref, ...(l.role ? { role: l.role } : {}) }]); }
        }
      }
      objs.push({ copy, part });
    });
    for (const o of objs) from.set(o.copy, from.get(T) || T.id); // the table it was split from (a part of a part: the original)
    X.e.push(...objs.map(o => o.copy)); X.r.push(...made);
    for (const d of X.diagrams || []) { // Submodel check box of the naming page: the new tables join the submodels of the original
      const at = d.objs.find(o => o.id === T.id);
      if (at) for (const o of objs) if (o.part.sub) d.objs.push({ id: o.copy.id, x: o.copy.x, y: o.copy.y });
    }
    MD.delEntity(X, T.id); MD.syncFks(X); return true;
  }
  function colmap(X, rec) {
    const src = X.e.find(e => e.a.some(a => a.id === rec.col)), a = src && src.a.find(x => x.id === rec.col), to = MD.ent(X, rec.to);
    if (!a || !to || to === src || to.a.some(x => cn(x).toLowerCase() === cn(a).toLowerCase())) return false;
    need(X, 1, 0, to.a.length + 1);
    const s = MD.typeSrc(X, a), c = { id: freshId(idsOf(X), gid(a.id, 'c' + rec.id)), n: a.n, pk: false, t: s.t };
    if (a.pn) c.pn = a.pn; if (s.pt) c.pt = clone(s.pt); if (a.d) c.d = a.d;
    to.a.push(copied(c, a)); return true;
  }
  const DO = { rollup, rolldown, merge, hsplit: (X, r) => split(X, r, false), vsplit: (X, r) => split(X, r, true), colmap };

  // One mapping on X: null when it applied, else why it did not: 'size' (the result would pass the limits above) or 'fit' (a table it uses is gone, or a name is taken).
  function step(X, rec) { try { return DO[rec.kind] && DO[rec.kind](X, rec) ? null : 'fit'; } catch (e) { return e && e.size ? 'size' : 'fit'; } }
  // Applies every mapping, in order, to X (a COPY: it is changed). Returns [{id, reason}] for the mappings that were not applied.
  function applyReport(X) {
    const out = []; if (!Array.isArray(X.dn) || !X.dn.length) return out;
    if (totals(X).cols > MAX_COLS_MODEL || X.e.length > MAX_TABLES) return X.dn.map(m => ({ id: m.id, reason: 'size' })); // too big to map at all: refused before any work
    MD.numberObjects(X); start.set(X, totals(X));
    for (const rec of X.dn.slice(0, MAX_RECORDS)) { noteKeys(X); const why = step(X, rec); if (why) out.push({ id: rec.id, reason: why }); }
    for (const rec of X.dn.slice(MAX_RECORDS)) out.push({ id: rec.id, reason: 'size' });
    return out;
  }
  const applyTo = X => applyReport(X).map(x => x.id);
  // The physical model as the mappings leave it (M itself when there are none). refused: why each skipped mapping was.
  function apply(M) { if (!M || !Array.isArray(M.dn) || !M.dn.length) return { M, skipped: [], refused: [] }; const X = clone(M), refused = applyReport(X); return { M: X, skipped: refused.map(x => x.id), refused }; }
  // validate() refuses a model whose mappings would make something over the size limits (a roll up of a roll up repeats the repeated columns), by trying them on a copy.
  function limit(M, list) {
    try { const X = clone({ ...M, dn: list }); const bad = applyReport(X).find(x => x.reason === 'size'); return bad ? `table reshaping ${(list.find(m => m.id === bad.id) || {}).n || bad.id} makes tables too large (at most ${MAX_COLS_TABLE} columns in a table, ${MAX_COLS_MODEL} in a model, ${MAX_TABLES} tables)` : null; } catch { return null; }
  }

  // ---- the model's own check of the records (called by validate): ids and counts are bounded, every text is plain (names reach SQL as quoted identifiers).
  function problem(list, where) {
    const isObj = o => o && typeof o === 'object' && !Array.isArray(o), str = s => typeof s === 'string', idOk = s => str(s) && /^[\w-]{1,64}$/.test(s);
    const text = (s, max, name) => str(s) && s.length <= max && !MD.CONTROL.test(s) && (!name || (s.length > 0 && !s.includes('.')));
    if (!Array.isArray(list) || list.length > MAX_RECORDS) return `${where}: bad table reshaping`;
    const seen = new Set(), ids = a => Array.isArray(a) && a.length >= 1 && a.length <= 200 && a.every(idOk);
    for (const m of list) {
      if (!isObj(m) || !idOk(m.id) || seen.has(m.id) || !KINDS.includes(m.kind) || !text(m.n, 128) || !m.n.trim()) return `${where}: bad table reshaping`;
      seen.add(m.id);
      if (m.d !== undefined && !text(m.d, 5000)) return `${where}: bad table reshaping description`;
      const part = p => isObj(p) && text(p.tn, 128) && p.tn.trim() && text(p.en, 128) && p.en.trim() && (p.own === undefined || text(p.own, 128, true) || p.own === '') && (p.sub === undefined || typeof p.sub === 'boolean');
      const ok = m.kind === 'rollup' ? idOk(m.parent) && ids(m.kids) && Number.isInteger(m.rep) && m.rep >= 1 && m.rep <= MAX_REP
        : m.kind === 'rolldown' ? idOk(m.parent) && ids(m.kids)
        : m.kind === 'colmap' ? idOk(m.col) && idOk(m.to)
        : m.kind === 'merge' ? ids(m.tabs) && m.tabs.length >= 2 && idOk(m.base) && text(m.tn, 128) && text(m.en, 128) && (m.own === undefined || text(m.own, 128, true) || m.own === '')
        : idOk(m.t) && Array.isArray(m.parts) && m.parts.length >= 1 && m.parts.length <= MAX_PARTS && m.parts.every(part) && (m.drop === undefined || (Array.isArray(m.drop) && m.drop.length <= 10000 && m.drop.every(x => str(x) && x.length <= 140 && !MD.CONTROL.test(x))))
          && (m.kind !== 'vsplit' || (Array.isArray(m.cols) && m.cols.length === m.parts.length && m.cols.every(c => Array.isArray(c) && c.length <= 500 && c.every(idOk))));
      if (!ok) return `${where}: bad ${m.kind} reshaping`;
    }
    let rollups = 1, splits = 1; // the repeat counts and the part counts multiply along a chain of mappings
    for (const m of list) { if (m.kind === 'rollup') rollups *= m.rep; else if (m.kind === 'hsplit' || m.kind === 'vsplit') splits *= m.parts.length; if (rollups > MAX_FACTOR || splits > MAX_FACTOR) return `${where}: the table reshapings repeat columns or tables too many times together`; }
    return null;
  }
  // Where Used (Table Editor): the mapping with its Pre-map State and Post-map State: the tables it starts from and ends with, by physical table name.
  function describe(M) {
    const X = clone(M), list = X.dn || [], out = []; X.dn = []; MD.numberObjects(X); start.set(X, totals(X));
    const names = ids => ids.map(id => { const e = MD.ent(X, id); return e ? tn(e) : null; }).filter(Boolean);
    for (const m of list) {
      const pre = m.kind === 'rollup' || m.kind === 'rolldown' ? [m.parent, ...(m.kids || [])] : m.kind === 'merge' ? m.tabs : m.kind === 'colmap' ? [m.to] : [m.t], before = names(pre);
      const why = out.length >= MAX_RECORDS ? 'size' : step(X, m), ok = !why;
      const post = m.kind === 'rollup' ? [m.parent] : m.kind === 'rolldown' ? m.kids : m.kind === 'merge' ? [m.base] : m.kind === 'colmap' ? [m.to] : (m.parts || []).map((_, i) => gid(m.t, 's' + (i + 1)));
      out.push({ id: m.id, kind: m.kind, title: `${TITLE[m.kind]}: ${m.n}`, pre: before, post: ok ? names(post) : [], applies: ok, ...(why === 'size' ? { refused: 'too large' } : {}) });
    }
    return out;
  }
  return { KINDS, TITLE, WORD, MAX_PARTS, MAX_REP, MAX_ID, available, parentOf, defaultRep, defaultName, splitParts, applyTo, applyReport, apply, problem, limit, MAX_COLS_TABLE, MAX_COLS_MODEL, MAX_TABLES, MAX_FACTOR, describe, tn, sourceOf: e => from.get(e), originOf: a => orig.get(a), noteKeys, keysOf: a => keys.get(a) || [] };
})();
if (typeof module !== 'undefined') module.exports = DN;
