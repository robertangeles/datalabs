// Pure model (no DOM, no Electron): shared by the page and the main process.
// M = {e:[entity], r:[rel]}
//  entity {id,n,x,y,a:[attr],idx?:[{id,n,cols:[attrId],uq}]}
//  attr   {id,n,t,pk,nn?,uq?,fk?:{rel,ref}}        fk columns take their type from the referenced attr
//  rel    {id,p(parent),c(child),ident,card:'1:N'|'N:M'(non-specific; '1:1' only on subtype relationships),opt(existence: parent optional),sub?:'x'|'i'}
//  Relationship facts: TYPE = ident (identifying) | !ident (non-identifying) | card 'N:M' (non-specific); EXISTENCE = opt (a non-specific one has two: opt for the parent end, copt for the child end);
//  CARDINALITY = cd 'om' (one or more, P) | 'zo' (zero or one, Z) | 'n' (exactly cn) | absent (zero or more, the default). Read them with relType/relOpt/relCard (below), not by hand.
//  M.opt {entNameLen?, rolePrefix? (Auto Rolename Prefix: stored; not applied in the recursive or the duplicate-attribute dialog, and no path applies it), fkSync? ('none'; absent = Partial), attrOrder? ('p' = Physical Order; absent = Logical Order: Model Options > General Options > Attribute Order), dtype?/dwidth?/dscale?/dnull? (Default Datatype), pkSeq? ('man'), noContain? (true)}.
//  Also bn business name, cname constraint name, vp/vc verb phrases, d definition, note, lo logical only, po physical only, nck NOCHECK, nfr not for replication (SQL Server DDL), dis Disable / dfr Deferrable / idf Initially Deferred / nvl NoValidate (Oracle DDL), dng Do Not Generate, cx compare ignores {all,name,bn,card,phr,def,note,att}, att attachment values, trg RI actions {p:{u,d},c:{i,u}},
//  sk keys of a recursive relationship that are their own foreign key (no role name), bd/ls/col line bends, layout and colour.
//  Subtype clusters: M.sc [{id,p(supertype),type:'c'|'i' (Complete|Incomplete),mem:'x'|'i' (Exclusive|Inclusive),disc?(attribute of p),col?,d?,note?,att?,cmt? (Comments, as on an entity)}];
//  each member is an identifying 1:1 relationship flagged r.sc = the cluster id. (Before clusters a relationship carried sub 'x'|'i': migrateSubtypes turns it into a one-member cluster.)
//  Views: v {id,n,x,y,sc?,pn?,d?,note?,lo?,po?, and EITHER sql (a raw SELECT, as imported) OR tb [{id,e(table or view id),al}] + vc [{id,t(tb row),a(attribute)|c(source view column),x?(expression),al?}] + w/g/h text, dist, cl (column list in DDL), chk (WITH CHECK OPTION), alpha};
//  M.vr [{id,p(table or view),c(view)}] view relationships (the table is in the view's tb).
//  Documentation layer: M.name, e.d / a.d / r.d / v.d descriptions, M.domains [{id,n,t,pt?,nn?,def?,d?}] (a.dom links a column to one),
//  M.glossary [{id,term,abbr?,def?,cat?,status?,steward?,syn?}] (glossary.js), M.naming {style,requireTerms}, M.diagrams [{id,n,objs:[{id,x,y}],par? (the sub model it is nested in),inh? (true: Inherit Objects Added to Nested Submodels),ha? ({entityId:[attribute ids]} the Attributes tab leaves out),disp?}] (subject areas, disp = their own display options; the main diagram uses e.x/e.y).
//  Physical layer (ddl.js): M.target, e.pn / a.pn / idx.pn names, a.pt {dialect:type} overrides, a.ai auto-increment, a.def raw SQL default expression, M.views [{id,n,sql,x,y}].
// 6 random characters plus a counter: unique within a session (random alone collided in big imports: 6 base-36 characters give only ~2 billion ids, and one model can hold 50,000 attributes)
let uidSeq = 0;
const uid = () => Math.random().toString(36).slice(2, 8).padEnd(6, '0') + (++uidSeq).toString(36);
const ent = (M, id) => M.e.find(e => e.id === id);
const attr = (M, id) => M.e.flatMap(e => e.a).find(a => a.id === id);
const root = (M, a) => (a.fk && !a.fk.ov ? root(M, attr(M, a.fk.ref)) : a); // the column an FK chain ultimately copies (a column whose foreign key datatype was edited, fk.ov, is its own source)
const domainOf = (M, a) => (a.dom ? (M.domains || []).find(d => d.id === a.dom) : undefined);
// A column linked to a domain takes its type (logical and per-dialect) from it; nullability/default come from the domain unless the column sets its own.
// A user datatype (M.udts, a.udt) is a type source too; "Override Bound Data" on the Datatype tab (a.ov.dt) makes the column's own type win over its domain/UDT.
const udtOf = (M, a) => (a.udt ? (M.udts || []).find(u => u.id === a.udt) : undefined);
const typeSrc = (M, a) => { const r = root(M, a); return r.ov && r.ov.dt ? r : domainOf(M, r) || udtOf(M, r) || r; }; // where a column's type facts (t, pt) live
const type = (M, a) => typeSrc(M, a).t;
const sameName = (x, y) => String(x).toLowerCase() === String(y).toLowerCase(); // column names of one table are unique ignoring case (the Entity Editor refuses 'Duplicate Non-Key Attribute'), so the names a foreign key may take are compared the same way
const freeName = (e, base) => { const taken = new Set(e.a.map(a => String(a.n).toLowerCase())); let n = base, i = 2; while (taken.has(n.toLowerCase())) n = base + '_' + i++; return n; }; // (one pass over the names: a table with thousands of relationships to one parent asks for the next free name thousands of times)

// ---- foreign key columns: the column carries the parent key's OWN name unless a role name says otherwise; a second relationship over
// the same key reuses (unifies) the column; keys added to or removed from a parent follow to its children (syncFks). a.fk = {rel, ref, role?, also?:[{rel,ref}], nat?}:
// rel/ref the primary link, role the role name (the column's name), also the other relationships the same column serves, nat a native column that was unified (it stays when the links go).
// Edit Foreign Key: crole = the Default Column Rolename when 'Synchronize Column Rolename with Logical Rolename' is unticked (the physical model's column name; the logical name stays the role),
// ov = 'Edit Foreign Key Datatype' ticked (the column's own t / pt win over the parent's), nul = Allow Nulls overridden (true: NULL allowed, false: NOT NULL; the relationship's existence is not recomputed).
const FK_FLAGS = ['nat', 'ov', 'crole', 'nul', 'ns', 'col', 'rauto']; // what setLinks keeps when it rebuilds a column's foreign key
// The physical column name of an attribute: its own name (pn), else for a foreign key the Default Column Rolename (crole) or the parent key's column name (col, kept by syncFks while the relationship has no rolename:
// the `Default Column Name` is the parent's column), else the logical name. ONE rule; ddl.js cname, the editors and the reports read it.
const colNameFor = a => a.pn || (a.fk && (a.fk.crole || a.fk.col)) || String(a.n).trim() || 'unnamed';
// The parent-column default of one foreign key column (undefined: none, the column keeps the name the logical model gives it): not with a rolename (the role names the column), not a native column unified with the key.
const fkColDefault = (a, k) => { const L = fkLinks(a); if (!a.fk || a.fk.nat || L[0].role || a.pn) return undefined; const c = colNameFor(k); return c !== (String(a.n).trim() || 'unnamed') ? c : undefined; };
function setFkCol(a, k, e) { // e: the table: the parent's column name is not taken when another column of the table already has that physical name (two columns cannot share one)
  let c = fkColDefault(a, k); if (c !== undefined && e && e.a.some(x => x !== a && colNameFor(x).toLowerCase() === c.toLowerCase())) c = undefined;
  if (c === a.fk.col) return false; if (c === undefined) delete a.fk.col; else a.fk.col = c; return true; }
const fkNul = a => (a.fk && !a.pk && typeof a.fk.nul === 'boolean' ? a.fk.nul : undefined); // the Allow Nulls override of a foreign key column (undefined: the relationship's existence decides)
const fkLinks = a => (a.fk ? [{ rel: a.fk.rel, ref: a.fk.ref, ...(a.fk.role ? { role: a.fk.role } : {}) }, ...(a.fk.also || [])] : []);
const linkOf = (a, rel) => fkLinks(a).find(l => l.rel === rel);
const fkCols = (e, rel) => e.a.filter(a => linkOf(a, rel));
// The ids of the key columns a foreign key column copies (fk.ref and also, to the root), added to `out`. cols: id -> column; ids: what identifies a key column.
function fkKeys(cols, a, ids, out = new Set()) {
  for (const l of fkLinks(a)) {
    const k = cols.get(l.ref), more = k ? ids(k).filter(x => x && !out.has(x)) : [];
    if (more.length) { more.forEach(x => out.add(x)); fkKeys(cols, k, ids, out); }
  }
  return out;
}
function setLinks(a, L) { // L[0] becomes the primary link; the rest go to a.fk.also
  const old = a.fk || {}; if (!L.length) { delete a.fk; return; }
  const [h, ...rest] = L; a.fk = { rel: h.rel, ref: h.ref }; if (h.role) a.fk.role = h.role; if (rest.length) a.fk.also = rest;
  for (const k of FK_FLAGS) if (old[k] !== undefined) a.fk[k] = old[k];
}
// The column keeps its type when its links go: a foreign key column's type is the parent's.
function freezeType(M, a) { const src = typeSrc(M, a); a.t = src.t; if (src.pt) a.pt = { ...src.pt }; }
// Drop the links that match; true when the column has none left and must be deleted (a unified native column stays, as an ordinary one).
function unlink(M, a, pred) {
  const keep = fkLinks(a).filter(l => !pred(l)); if (keep.length === fkLinks(a).length) return false;
  if (keep.length) { setLinks(a, keep); return false; }
  if (a.fk.nat) { freezeType(M, a); delete a.fk; return false; }
  return true;
}
// What creating relationship p -> c needs decided, per parent key: 'recursive' (a role name is required), 'duplicate' (the child already has a column for that key: unified unless a role name is
// given) or 'native' (a child attribute already has that name: replace it, role-name the key, rename the native one, or unify them). null = nothing to decide.
// The parent columns relationship r propagates: its alternate key (r.pkey, the Parent Key combo of the Relationship Editor) while that key still exists, else the primary key.
const parentKey = (M, r) => { const pe = ent(M, r.p); if (!pe) return []; const k = r.pkey && (pe.ak || []).find(x => x.id === r.pkey); return k && k.cols.length ? k.cols.map(id => pe.a.find(a => a.id === id)).filter(Boolean) : pe.a.filter(a => a.pk); };
// When a second relationship between a pair asks 'Duplicate Relationship': when the parent key's logical name is its column name exactly, or when the key was SAVED (typed into, even with the same text) while a
// duplicate pair on it already existed, or a Constraint Name was typed on one of the pair after it existed (a.dsave, persisted). Edits made before a duplicate pair exists never arm it. Otherwise the pair is unified silently.
// The state is kept per key (not per attribute).
const dupColumn = (a, k) => !!a.fk && a.n === k.n && fkLinks(a).some(l => l.ref === k.id);
const dupAsks = k => k.n === colNameFor(k) || !!k.dsave;
// A duplicate pair on key k: a column of a child that serves two or more relationships over k.
const hasDupPair = (M, k) => M.e.some(e => e.a.some(a => a.fk && fkLinks(a).length > 1 && fkLinks(a).some(l => l.ref === k.id)));
// The keys of entity `e` among attrIds were saved: those with a duplicate pair are armed.
function armDup(M, attrIds) { for (const e of M.e) for (const a of e.a) if (a.pk && !a.fk && attrIds.has(a.id) && hasDupPair(M, a)) a.dsave = true; }
// A Constraint Name was typed on relationship rel after it existed as one of a pair: the keys it shares are armed.
function armRel(M, rel) {
  const r = M.r.find(x => x.id === rel), ce = r && ent(M, r.c); if (!ce) return;
  for (const a of ce.a) if (a.fk && fkLinks(a).length > 1) { const l = linkOf(a, rel), k = l && attr(M, l.ref); if (k) k.dsave = true; }
}
function fkPlan(M, p, c) {
  const pe = ent(M, p), ce = ent(M, c); if (!pe || !ce) return [];
  return pe.a.filter(a => a.pk).map(k => {
    const shared = ce.a.some(a => dupColumn(a, k)); // (the propagated name clashes with a foreign key of the child from this key: unified, silently unless dupAsks)
    const kind = p === c ? 'recursive' : shared ? (dupAsks(k) ? 'duplicate' : null) : ce.a.some(a => sameName(a.n, k.n)) ? 'native' : null;
    return { key: k.id, name: k.n, col: colNameFor(k), kind };
  });
}
// FK Column Definition/Note Synchronization (Model Options): the parent key's Definition (d) and Note (note) are copied into a new foreign key column; with Partial (the default)
// they then follow the parent for as long as the child's text still equals what was last copied (a.fk.ns = that text); None copies once. A column made before this (no ns) is never touched.
const fkSyncNone = M => !!(M.opt && M.opt.fkSync === 'none');
// Attribute Order (Model Options > General Options, the LOGICAL model only): 'l' Logical Order keeps the key attributes first, 'p' Physical Order is one free sequence. Absent = 'l'.
// The setting belongs to the file's logical model (M.opt), never to a physical model entry: an independent physical model keeps its own free sequence whatever it is.
// Model Options > General Options > Default Datatype: the type a new attribute starts with. M.opt.dtype (a logical type), dwidth, dscale, dnull ('yes' | 'no'); absent = the Help > Options default. pkSeq 'man' (PK Indexes: Manual Sequence)
// and noContain (Show Containment Properties unticked: the Relationship Editor then has no Containment group) take effect in the editors only; the diagram and the script do not read them.
const modelDefaultOk = o => (o.dtype === undefined || (typeof o.dtype === 'string' && (typeof require === 'function' ? require('./typemap.js') : { LOGICAL_LIST }).LOGICAL_LIST.includes(o.dtype))) && (o.dwidth === undefined || (Number.isInteger(o.dwidth) && o.dwidth >= 1 && o.dwidth <= 4000)) && (o.dscale === undefined || (Number.isInteger(o.dscale) && o.dscale >= 0 && o.dscale <= 100)) && (o.dnull === undefined || o.dnull === 'no' || o.dnull === 'yes');
const attrOrder = M => (M.opt && M.opt.attrOrder === 'p' ? 'p' : 'l');
const keysFirst = list => [...list.filter(a => a.pk), ...list.filter(a => !a.pk)]; // Logical Order's grouping: the others keep their relative order
function setAttrOrder(M, o) { // Physical -> Logical regroups at once (the earlier interleaving is lost); Logical -> Physical changes no sequence
  const opt = { ...(M.opt || {}) }; if (o === 'p') opt.attrOrder = 'p'; else delete opt.attrOrder;
  if (Object.keys(opt).length) M.opt = opt; else delete M.opt;
  if (o !== 'p') for (const e of M.e) e.a = keysFirst(e.a);
}
function copyFkText(a, k) { for (const f of ['d', 'note']) if (k[f]) a[f] = k[f]; const ns = {}; for (const f of ['d', 'note']) if (k[f]) ns[f] = k[f]; if (Object.keys(ns).length) a.fk.ns = ns; }
function followParentText(M, a, k) {
  const ns = a.fk.ns; if (!ns) return;
  for (const f of ['d', 'note']) {
    if (!(f in ns)) continue;
    if ((a[f] || '') !== ns[f]) { delete ns[f]; continue; } // the child text was changed: the tie is broken
    if (fkSyncNone(M)) continue;
    const pv = k[f] || ''; if (pv === ns[f]) continue;
    if (pv) { a[f] = pv; ns[f] = pv; } else { delete a[f]; delete ns[f]; }
  }
  if (!Object.keys(ns).length) delete a.fk.ns;
}
// Where a new foreign key column lands (Logical Order): an ordinary non-identifying one stays where it was appended (after every column); a recursive one goes right after the whole key block (own key columns,
// identifying foreign keys, and this relationship's earlier columns), ahead of every non-key; an identifying one goes right after the child's own key columns and joins the key. Physical Order: appended.
// A relationship made identifying afterwards (setIdent) moves its columns the same way.
function placeFk(M, ce, r, cols, toEnd, after) {
  if (attrOrder(M) !== 'l') return;
  const rest = ce.a.filter(a => !cols.includes(a));
  if (after && rest.includes(after)) { const i = rest.indexOf(after) + 1; ce.a = [...rest.slice(0, i), ...cols, ...rest.slice(i)]; return; } // a rolenamed duplicate relationship: directly after the column its sibling relationship shares
  if (toEnd) { ce.a = [...rest, ...cols]; return; }
  if (!r.ident && r.p !== r.c) return;
  const last = rest.reduce((m, a, i) => (a.pk || (a.fk && linkOf(a, r.id)) ? i : m), -1);
  ce.a = [...rest.slice(0, last + 1), ...cols, ...rest.slice(last + 1)];
}
// One parent key of relationship r into the child: o = {action:'unify'|'role'|'replace'|'rename', name}. false when a role name is required and missing (recursive).
function attachFk(M, r, pe, ce, k, o) {
  const link = { rel: r.id, ref: k.id }, act = o && o.action, nm = o && String(o.name || '').trim();
  const dup = ce.a.find(a => dupColumn(a, k) && !linkOf(a, r.id)), same = ce.a.find(a => sameName(a.n, k.n)); // (a column of this very relationship that has the name counts too: another key of the parent may be called like the role name of this one)
  if (r.p === r.c) { // a recursive relationship needs a role name for at least one key; the others are their own foreign key (the FK column list names the native key column)
    if (act === 'self') { r.sk = [...new Set([...(r.sk || []), k.id])]; return true; }
    if (act !== 'role' || !nm) return false;
    if (r.sk) { r.sk = r.sk.filter(x => x !== k.id); if (!r.sk.length) delete r.sk; }
  }
  const mk = (n, role) => { const c = { id: uid(), n, pk: false, fk: { ...link, ...(role ? { role } : {}) } }; copyFkText(c, k); ce.a.push(c); placeFk(M, ce, r, [c], false, dup); };
  if (act === 'role') { const role = nm && !ce.a.some(a => sameName(a.n, nm)) ? nm : freeName(ce, nm || pe.n + '_' + k.n); mk(role, role); return true; } // (a name the table already has, whatever its case, gets the next free one)
  if (dup) { setLinks(dup, [...fkLinks(dup), link]); return true; } // a second relationship over the same key: one column serves both
  if (same && !same.fk) {
    if (act === 'unify') { same.fk = { ...link, nat: true }; return true; }
    if (act === 'replace') { same.fk = { ...link }; return true; }
    if (act === 'rename' && nm) { same.n = nm; mk(k.n); return true; }
    const role = freeName(ce, pe.n + '_' + k.n); mk(role, role); return true; // no decision given (macros, imports, pasted models): a role name from the parent's name, never a silent merge
  }
  if (same) { const role = freeName(ce, pe.n + '_' + k.n); mk(role, role); return true; } // a foreign key of another relationship with the same name
  mk(k.n); return true;
}
// Every entity and relationship carries a stable number (e.no, r.no) that names its generated constraints (PK<n>, Ref<Parent><n>) and a new entity's default name (Entity<n>).
// They are drawn from FILE-WIDE counters that only go up: deleting an object, even the newest, never frees its number. The counters live in M.seq {e, r};
// a model saved before them starts above the highest number or EntityN name in use.
const topNo = l => l.reduce((m, o) => Math.max(m, o.no || 0), 0);
// Counters only go up: a snapshot that Undo or Redo brings back never lowers them. from: the model as it is now, to: the restored snapshot (the file's model, before it is mounted).
function keepCounters(from, to) {
  const merge = (a, b) => { for (const [k, v] of Object.entries(a || {})) if (Number.isInteger(v) && v >= 0) b[k] = Math.max(b[k] || 0, v); };
  if (from.seq) merge(from.seq, to.seq || (to.seq = {}));
  for (const p of from.physical || []) { const q = (to.physical || []).find(x => x.id === p.id); if (p.owned && p.owned.counters && q && q.owned) merge(p.owned.counters, q.owned.counters || (q.owned.counters = {})); }
}
// A relationship dialog (Duplicate Relationship, Recursive Relationship) that is cancelled still uses up a number (the next foreign key comes out RefEntity33 where the plain count gives 32).
function burnRelNo(M) { const s = M.seq || (M.seq = {}); s.r = Math.max(s.r || 0, topNo(M.r)) + 1; return s.r; }
function newEntNo(M) { // the number (and so the default name Entity<n>) of an entity about to be created
  const s = M.seq || (M.seq = {}), named = M.e.reduce((m, e) => Math.max(m, +(/^Entity(\d+)$/i.exec(e.n) || [])[1] || 0), 0);
  s.e = Math.max(s.e || 0, named, topNo(M.e));
  return ++s.e;
}
function numberObjects(M) {
  const s = M.seq || (M.seq = {}), seenE = new Set(), seenR = new Set(); s.e = Math.max(s.e || 0, topNo(M.e)); s.r = Math.max(s.r || 0, topNo(M.r));
  for (const e of M.e) { if (!e.no || seenE.has(e.no)) e.no = ++s.e; seenE.add(e.no); }
  for (const r of M.r) { if (!r.no || seenR.has(r.no)) r.no = ++s.r; seenR.add(r.no); }
}
// The rules on an entity name: unique ignoring case, and at most M.opt.entNameLen characters (Model Options > Max Entity Name Length, default 65, 0 to 256).
// Returns the message to show, or null. selfId: the entity being renamed.
const ENT_NAME_LEN = 65;
const entNameMax = M => (M.opt && Number.isInteger(M.opt.entNameLen) ? M.opt.entNameLen : ENT_NAME_LEN);
function entNameProblem(M, name, selfId) {
  if (name.length > entNameMax(M)) return `ERROR: The entity name is too long.\nAn entity name can have at most ${entNameMax(M)} characters.\nTo change the limit (0 to 256), use the Logical tab of the General Options dialog.`;
  if (M.e.some(e => e.id !== selfId && e.n.toLowerCase() === name.toLowerCase())) return 'Another entity already has this name.\nEnter a different name.';
  const me = selfId && ent(M, selfId); // the entity's table is named after it unless it has a table name of its own
  return me && (me.pn || me.lo) ? null : tableNameProblem(M, name, selfId);
}
// The table a script creates is named e.pn, else the entity's name; table names are unique ignoring case ("Another table already has this name."). A Logical Only entity has no table.
const tableNameFor = e => e.pn || String(e.n).trim() || 'unnamed';
function tableNameProblem(M, name, selfId) {
  const n = String(name).trim().toLowerCase();
  return M.e.some(e => e.id !== selfId && !e.lo && tableNameFor(e).toLowerCase() === n) ? 'Another table already has this name.\nEnter a different name.' : null;
}
// Keep every foreign key in step with its parents (idempotent; commit() runs it): drop links whose relationship or key is gone, add the columns a new key needs, follow renames.
// res = {'<relId>:<keyId>': {action, name}} answers earlier questions. Returns [{rel, key, kind}] still needing a role name (recursive relationships).
// ---- relationship facts (type, existence, cardinality). Accessors first: every consumer reads these instead of card/opt/cd directly.
const relType = r => (r.card === 'N:M' ? 'nm' : r.ident ? 'ident' : 'nonid'); // Identifying / Non-Identifying / Non-Specific
const relOpt = r => !!r.opt; // existence at the parent end: Optional (the FK may be null) or Mandatory
const relChildOpt = r => r.copt !== false; // non-specific only: existence at the child end (default Optional)
const relCard = r => (r.card === 'N:M' ? 'zm' : r.card === '1:1' && !r.cd ? 'zo' : ['om', 'zo', 'n'].includes(r.cd) ? r.cd : 'zm'); // 'zm' zero or more | 'om' one or more (P) | 'zo' zero or one (Z) | 'n' exactly cn
const relCardN = r => (r.cd === 'n' ? r.cn || 0 : undefined);
const relIsOneToOne = r => relCard(r) === 'zo' || (r.card === '1:1' && !r.sc); // cardinality Z: no UNIQUE is implied in DDL (databases cannot enforce cardinality)
// The wording: "One to Zero or More", "Zero or One to One or More (P)" ... (the parent half follows the existence)
const relCardText = r => (r.card === 'N:M' ? 'One to Zero or More' : `${r.opt ? 'Zero or One' : 'One'} to ${{ zm: 'Zero or More', om: 'One or More (P)', zo: 'Zero or One (Z)', n: 'Exactly: ' + (r.cn || 0) }[relCard(r)]}`);
const REL_NAME = (M, r) => `${(ent(M, r.p) || {}).n}-${(ent(M, r.c) || {}).n}`; // the default relationship name in the explorer
function setRelCard(r, cd, n) { if (cd === 'zm' || !cd) { delete r.cd; delete r.cn; } else { r.cd = cd; if (cd === 'n') r.cn = Math.max(0, Math.floor(+n) || 0); else delete r.cn; } }
// The (parent key, child column) pairs of a relationship, in parent key order; a recursive relationship's self keys pair the key with its own column.
function relFkPairs(M, r) {
  const pe = ent(M, r.p), ce = ent(M, r.c); if (!pe || !ce || r.card === 'N:M') return [];
  return parentKey(M, r).map(k => (r.sk && r.sk.includes(k.id) ? { key: k.id, col: k.id } : { key: k.id, col: (ce.a.find(a => { const l = linkOf(a, r.id); return l && l.ref === k.id; }) || {}).id })).filter(x => x.col);
}
// Models from before these relationship facts (idempotent, runs at every sync, so a 1:1 made by an importer is converted too): 1:1 (not a subtype cluster member) = cardinality Z;
// a non-specific relationship gets the default existence (Optional at both ends); identifying is always mandatory.
function migrateRels(M) {
  for (const r of M.r) {
    if (r.card === '1:1' && !r.sc) { r.card = '1:N'; if (r.cd === undefined) r.cd = 'zo'; }
    if (r.card === 'N:M' && r.copt === undefined) { r.ident = false; r.opt = true; r.copt = true; }
    if (r.ident && r.opt) r.opt = false;
    if (r.pkey && (r.card === 'N:M' || !(((ent(M, r.p) || {}).ak || []).some(k => k.id === r.pkey && k.cols.length)))) delete r.pkey; // the alternate key is gone (or the relationship is non-specific): back to the primary key, silently
  }
}
function syncFks(M, res = {}) {
  for (const e of M.e) for (const a of e.a) if ('rnm' in a) delete a.rnm; // (round 5's edited-name flag: replaced by dsave)
  migrateLineage(M); pruneLineage(M); numberObjects(M); migrateSubtypes(M); pruneClusters(M); migrateRels(M); pruneUdm(M);
  const pending = [];
  if (!M.fkv) { // before role names a foreign key column could have any name: a name that differs from the parent key's is kept as its role
    const byId = new Map(M.e.flatMap(e => e.a).map(a => [a.id, a]));
    for (const e of M.e) for (const a of e.a) if (a.fk && !a.fk.role) { const k = byId.get(a.fk.ref); if (k && a.n !== k.n) { if (a.n.length <= 128) a.fk.role = a.n; else if (a.pn === undefined) a.pn = a.n; } } // (a role name is at most 128 characters: a longer name stays as the column's own physical name)
    M.fkv = 2;
  }
  for (let pass = 0, again = true; again && pass <= M.e.length + 1; pass++) {
    again = false; pending.length = 0;
    const own = new Map(), rels = new Map(M.r.map(r => [r.id, r])); for (const e of M.e) for (const a of e.a) own.set(a.id, { a, e });
    for (const e of M.e) for (const a of [...e.a]) { // 1. links whose relationship or parent key no longer exists
      if (!a.fk) continue; const all = fkLinks(a);
      const keep = all.filter(l => { const r = rels.get(l.rel), k = own.get(l.ref); return r && r.card !== 'N:M' && r.c === e.id && k && k.e.id === r.p && parentKey(M, r).includes(k.a); });
      if (keep.length === all.length) continue; again = true;
      if (keep.length) setLinks(a, keep); else if (a.fk.nat) { freezeType(M, a); delete a.fk; } else delAttr(M, a.id);
    }
    for (const r of M.r) { // 2. the columns a key needs
      if (r.card === 'N:M') continue; const pe = ent(M, r.p), ce = ent(M, r.c); if (!pe || !ce) continue;
      const pk = parentKey(M, r);
      if (r.sk) { r.sk = r.sk.filter(id => pk.some(a => a.id === id)); if (!r.sk.length) delete r.sk; }
      for (const k of pk) {
        if (r.sk && r.sk.includes(k.id)) continue;
        if (ce.a.some(a => { const l = linkOf(a, r.id); return l && l.ref === k.id; })) continue;
        if (attachFk(M, r, pe, ce, k, res[r.id + ':' + k.id])) again = true; else pending.push({ rel: r.id, key: k.id, kind: 'recursive' });
      }
    }
    for (const e of M.e) for (const a of e.a) { // 3. names follow the parent key (unless a role name), and the key membership follows identifying
      if (!a.fk) continue; const k = own.get(a.fk.ref); if (!k) continue;
      if (a.fk.rauto && !e.a.some(x => x !== a && sameName(x.n, k.a.n))) { delete a.fk.role; delete a.fk.rauto; again = true; } // the automatic rolename (`Key_1`) goes when the key's own name is free again
      const L = fkLinks(a);
      followParentText(M, a, k.a);
      if (setFkCol(a, k.a, e)) again = true; // the column takes the parent's column name until a rolename is set (follows it when renamed)
      const want = L[0].role || k.a.n; if (a.n !== want && !e.a.some(x => x !== a && sameName(x.n, want))) { a.n = want; again = true; }
      const pk = L.some(l => rels.get(l.rel) && rels.get(l.rel).ident); if (!!a.pk !== pk) { a.pk = pk; again = true; if (!a.fk.nat && L.length === 1) placeFk(M, e, rels.get(L[0].rel), [a], !pk); } // into the key block, or (not identifying any more) to the end
    }
  }
  return pending;
}

// An identifying relationship puts the parent's key into the child's key, so a ring of them (A identifies B, B identifies A, or a longer loop) has no end: every key would grow with the next one's, round and round.
// The ring is refused the way a recursive identifying relationship is. Returns the message, or null. self: the relationship being changed (its own edge does not count).
const IDENT_RING = 'These entities would identify one another in a circle: each primary key would include the next one\'s, without end. Make one of the relationships non-identifying.';
function identRing(M, p, c, self) {
  const seen = new Set(), todo = [c];
  while (todo.length) { const x = todo.pop(); if (x === p) return IDENT_RING; if (seen.has(x)) continue; seen.add(x); for (const r of M.r) if (r.p === x && r.id !== self && r.ident && r.card !== 'N:M') todo.push(r.c); }
  return null;
}
// shortcut: a child is created with its columns by syncFks too, so addRel only decides how each parent key lands (see fkPlan).
// o: {card:'1:N'|'1:1'|'N:M', ident, opt, cd:'zm'|'om'|'zo'|'n', cn, sc (cluster id), sub ('x'|'i': a one-member cluster, the old way), resolve}. A parent without a key is allowed: the child gets its columns when the parent gains a key.
function addRel(M, p, c, o = {}) {
  const pe = ent(M, p), ce = ent(M, c);
  if (!pe || !ce) return null;
  const pks = pe.a.filter(a => a.pk), nm = o.card === 'N:M', self = p === c;
  if (self && o.ident && !nm && !o.sc && !o.sub) return null; // a recursive relationship cannot be identifying (refused)
  if (!self && !nm && (o.ident || o.sc || o.sub) && identRing(M, p, c)) return null; // nor a ring of identifying ones
  const roleOf = k => { const x = o.resolve && o.resolve[k.id]; return x && x.action === 'role' && String(x.name || '').trim(); };
  if (self && !nm && pks.length && !pks.some(roleOf)) return null; // a recursive relationship needs a role name for at least one key
  if (o.sub && !o.sc && !nm && !self) o = { ...o, sc: newCluster(M, p, o.sub === 'i' ? 'i' : 'c', o.sub).id }; // (before clusters: a subtype was sub 'x' | 'i'; a macro may still say so)
  const one = o.card === '1:1' && !o.sc, cd = o.cd || (one ? 'zo' : undefined);
  const r = { id: uid(), p, c, ident: false, card: nm ? 'N:M' : o.sc ? '1:1' : '1:N', opt: nm ? true : !!o.opt };
  if (nm) r.copt = true; else setRelCard(r, cd, o.cn);
  if (o.sc) r.sc = o.sc;
  M.r.push(r);
  if (!nm) pks.forEach(k => attachFk(M, r, pe, ce, k, (o.resolve && o.resolve[k.id]) || (self ? { action: 'self' } : undefined)));
  if (o.sc) { r.opt = false; setIdent(M, r.id, true); demoteOwnKeys(M, c); }
  else if (o.ident && !self && !nm) setIdent(M, r.id, true);
  return r;
}

// Change a relationship's type: identifying <-> non-identifying moves the FK between the key and the non-key attributes;
// non-specific drops the FKs (the child keeps nothing); back from non-specific the parent's key is propagated again. Returns what syncFks still needs answered (recursive keys).
function setRelType(M, id, type, res) {
  const r = M.r.find(x => x.id === id); if (!r) return [];
  if (type === 'ident' && r.p === r.c) return []; // a recursive relationship cannot be identifying
  if (type === 'ident' && identRing(M, r.p, r.c, r.id)) return []; // nor can one that closes a ring of identifying ones
  if (type === 'nm') { if (r.sc) return []; r.card = 'N:M'; r.ident = false; r.opt = true; r.copt = true; delete r.cd; delete r.cn; delete r.trg; }
  else {
    if (r.card === 'N:M') { r.card = '1:N'; delete r.copt; r.opt = false; }
    r.ident = type === 'ident'; if (r.ident) r.opt = false;
  }
  return syncFks(M, res);
}
// The role name of one parent key's foreign key column in relationship `rel` ('' removes it: the column takes the key's own name again). false when it cannot be set: the column also serves
// another relationship (a unified column has one name), or the name is already taken in the child.
function setRole(M, rel, keyId, role, crole) {
  const r = M.r.find(x => x.id === rel), ce = r && ent(M, r.c), a = ce && ce.a.find(x => { const l = linkOf(x, rel); return l && l.ref === keyId; });
  role = String(role || '').trim(); if (!a) return false;
  const key = attr(M, keyId) || {}, clash = (n, self) => ce.a.some(x => x !== self && sameName(x.n, n));
  if (fkLinks(a).length > 1) { // the column is shared with a sibling relationship over the same key (a duplicate relationship)
    const typed = crole !== undefined && String(crole).trim(); if (!role && !typed) return true; // it keeps sharing
    let auto = false; if (!role) { let i = 1; while (clash(key.n + '_' + i)) i++; role = key.n + '_' + i; auto = true; } // only a column rolename was typed: the logical rolename is filled as `<key>_1`
    if (role === key.n || clash(role, a)) return false;
    return splitFk(M, ce, a, rel, key, role, crole, auto);
  }
  if (!role && a.fk.role) { // clearing a rolename: a sibling column with the default name takes the relationship back; a renamed sibling does not (the column keeps its place and the key's name back)
    const sib = ce.a.find(x => x !== a && x.fk && !x.fk.role && !x.fk.nat && fkLinks(x).some(l => l.ref === keyId) && x.n === key.n);
    if (sib) { setLinks(sib, [...fkLinks(sib), { rel, ref: keyId }]); for (const k of [...(ce.idx || []), ...(ce.ak || [])]) k.cols = [...new Set(k.cols.map(c => (c === a.id ? sib.id : c)))]; delAttr(M, a.id); syncFks(M); return true; } // (the merged column's keys and indexes move to the one that stays; delAttr clears every other reference)
  }
  const want = role || key.n; if (clash(want, a)) return false; // (without a role the column takes the key's own name back)
  if (crole !== undefined && String(crole).trim() && String(crole).trim() !== want && ce.a.some(x => x !== a && colNameFor(x).toLowerCase() === String(crole).trim().toLowerCase())) return false; // two columns of one table cannot share a physical name
  if (role) a.fk.role = role; else delete a.fk.role;
  if (crole !== undefined) { crole = String(crole || '').trim(); if (crole && crole !== want) a.fk.crole = crole; else delete a.fk.crole; } // Default Column Rolename: kept only while it differs from the logical name (Synchronize unticked)
  syncFks(M); return true;
}
// A rolename (or a column rolename) on one of the relationships that share a column splits it: the relationship named gets its own column. When it is the column's second relationship the new column goes directly after the
// shared one; when it is the first the shared column is renamed in place and the others get a new column named like the key right after it. auto: the logical rolename was filled in by us (`<key>_1`).
function splitFk(M, ce, a, rel, key, role, crole, auto) {
  crole = String(crole === undefined ? '' : crole).trim(); if (crole === role) crole = '';
  if (crole && ce.a.some(x => colNameFor(x).toLowerCase() === crole.toLowerCase())) return false;
  const mine = { rel, ref: key.id, role }, others = fkLinks(a).filter(l => l.rel !== rel), flags = { ...(crole ? { crole } : {}), ...(auto ? { rauto: true } : {}) };
  if (a.fk.rel !== rel) { // the new column is this relationship's
    setLinks(a, others); const c = { id: uid(), n: role, pk: false, fk: { ...mine, ...flags } }; copyFkText(c, key); ce.a.splice(ce.a.indexOf(a) + 1, 0, c);
  } else { // the shared column stays this relationship's; the others move to a new column
    const c = { id: uid(), n: freeName({ a: ce.a.filter(x => x !== a) }, key.n), pk: false, fk: { rel: others[0].rel, ref: key.id, ...(others.length > 1 ? { also: others.slice(1) } : {}) } }; copyFkText(c, key);
    setLinks(a, [mine]); delete a.fk.crole; delete a.fk.rauto; Object.assign(a.fk, flags); ce.a.splice(ce.a.indexOf(a) + 1, 0, c);
  }
  syncFks(M); return true;
}
// Delete a relationship; native keeps its foreign key columns as ordinary columns of the child (primary key columns of an identifying relationship stay primary key columns).
const deleteRel = (M, id, o = {}) => (o.native ? detachRel(M, id) : delRel(M, id));

// Replace an N:M relationship by a junction entity with two identifying relationships (what Generate Physical Model does): the table is named "<Parent> <Child>" (one space) and its
// columns carry the parents' key names; only when the two parents' keys share a name (or the relationship is recursive) is the column named "<Parent> <key>" so both can exist.
function resolveNM(M, rid) {
  const r = M.r.find(x => x.id === rid);
  if (!r || r.card !== 'N:M') return null;
  const a = ent(M, r.p), b = ent(M, r.c), base = a.n + ' ' + b.n; let n = base, i = 2;
  while (M.e.some(e => e.n === n)) n = base + ' ' + i++;
  const j = { id: uid(), n, x: Math.round((a.x + b.x) / 2), y: Math.round((a.y + b.y) / 2) + 140, a: [] };
  if (a.sc && a.sc === b.sc) j.sc = a.sc; // the junction table lives where its parents do
  M.e.push(j);
  for (const dg of M.diagrams || []) { // the junction appears wherever both of its parents are shown
    const pa = dg.objs.find(o => o.id === a.id), pb = dg.objs.find(o => o.id === b.id);
    if (pa && pb) dg.objs.push({ id: j.id, x: Math.round((pa.x + pb.x) / 2), y: Math.round((pa.y + pb.y) / 2) + 140 });
  }
  // Both ends keep their own key names; when the two parents' keys share a name (not the same entity: a recursive junction has ONE column for both) each column is named "<Parent> <key>".
  // The existence rows P: / C: set the generated relationships' cardinality: Mandatory = one or more (for C: and P:).
  const names = new Set(a.a.filter(k => k.pk).map(k => k.n)), clash = a !== b && b.a.some(k => k.pk && names.has(k.n));
  const roles = pe => ({ resolve: clash ? Object.fromEntries(pe.a.filter(k => k.pk).map(k => [k.id, { action: 'role', name: pe.n + ' ' + k.n }])) : undefined });
  const ra = addRel(M, a.id, j.id, { ident: true, ...roles(a) }), rb = ra && addRel(M, b.id, j.id, { ident: true, ...roles(b) });
  if (!ra || !rb) { delEntity(M, j.id); return null; }
  if (!relOpt(r)) setRelCard(ra, 'om'); if (!relChildOpt(r)) setRelCard(rb, 'om');
  delRel(M, rid);
  return j;
}

function delAttr(M, id) {
  M.e.forEach(e => e.a.filter(x => fkLinks(x).some(l => l.ref === id)).forEach(x => { if (unlink(M, x, l => l.ref === id)) delAttr(M, x.id); }));
  M.e.forEach(e => {
    e.a = e.a.filter(a => a.id !== id);
    if (e.idx) e.idx = e.idx.map(i => ({ ...i, cols: i.cols.filter(c => c !== id) })).filter(i => i.cols.length);
    if (e.ak) e.ak = e.ak.filter(k => !k.cols.includes(id)); // a key of fewer columns is a different, stricter constraint: drop it
    if (e.st) for (const k of ['part', 'clu']) if (e.st[k]) { e.st[k] = e.st[k].filter(c => c !== id); if (!e.st[k].length) delete e.st[k]; }
    if (e.st && e.st.pt && e.st.pt.cols) { e.st.pt.cols = e.st.pt.cols.filter(c => c !== id); if (!e.st.pt.cols.length) delete e.st.pt.cols; }
  });
  pruneFlows(M); pruneClusters(M); // (a discriminator that was this column goes)
  for (const v of M.views || []) if (v.vc) v.vc = v.vc.filter(c => c.a !== id);
}
// Lineage mappings (M.flows) point at entities/columns by id and at systems (M.systems) by id: drop the ones that point at something gone.
// Returns how many were dropped.
function pruneFlows(M) {
  pruneLineage(M); // data flows, registrations and rule bindings that pointed at the same things
  if (!Array.isArray(M.flows)) return 0;
  const live = ep => {
    if (ep.e === undefined) return (M.systems || []).some(s => s.id === ep.s);
    const e = M.e.find(x => x.id === ep.e);
    return !!e && (ep.a === undefined || e.a.some(a => a.id === ep.a));
  };
  const n = M.flows.length;
  M.flows = M.flows.filter(f => f && f.from && f.to && live(f.from) && live(f.to));
  return n - M.flows.length;
}
function delSystem(M, id) { M.systems = (M.systems || []).filter(s => s.id !== id); pruneFlows(M); }

function delRel(M, id) {
  M.r = M.r.filter(r => r.id !== id);
  M.e.forEach(e => e.a.filter(a => linkOf(a, id)).forEach(a => { if (unlink(M, a, l => l.rel === id)) delAttr(M, a.id); }));
  pruneClusters(M); syncConcepts(M);
}

// Source keys for a foreign key about to become a plain column (aiKey).
const aiKeysOf = (cols, a) => [...fkKeys(cols, a, x => [x.id, x.sourceId, x.aiFrom, ...(x.aiKey || [])], new Set(a.aiKey))];
// Columns held back for unknown origin: a table of unknown origin, or hidden by itself. A key copied from one stays held, however long the chain.
const aiHeldCols = es => new Set(es.flatMap(e => e.a.filter(a => e.aiUnknown || a.aiHide).map(a => a.id)));
// An independent physical model just received tables or columns that may name no source (a Compare merge, a paste from an untraced model): AI Assistant stops trusting that (see aiView).
function aiUntrace(M) { if (MOUNTS.has(M)) delete (M.physical.find(p => p.id === mountedId(M)) || {}).aiOrigins; }

// Remove a relationship but keep its columns as ordinary columns (what dropping a foreign key constraint does).
function detachRel(M, id, { preserveAiKeys = true } = {}) {
  const r = M.r.find(x => x.id === id), cols = new Map(M.e.flatMap(e => e.a.map(a => [a.id, a])));
  const held = aiHeldCols(M.e); // the table of unknown origin may be deleted next: the column stays hidden by itself
  M.e.forEach(e => e.a.filter(a => linkOf(a, id)).forEach(a => {
    const k = aiKeysOf(cols, a);
    if (k.some(x => held.has(x))) a.aiHide = true;
    if (preserveAiKeys && k.length) a.aiKey = k;
    const keep = fkLinks(a).filter(l => l.rel !== id); if (keep.length) return setLinks(a, keep); // still serves another relationship
    const notNull = a.pk || a.nn || !r.opt, src = typeSrc(M, a);
    a.t = src.t; if (src.pt) a.pt = { ...src.pt };
    if (notNull && !a.pk) a.nn = true;
    delete a.fk;
  }));
  M.r = M.r.filter(x => x.id !== id);
  pruneClusters(M); syncConcepts(M);
}

const leaveDiagrams = (M, id) => (M.diagrams || []).forEach(d => { d.objs = d.objs.filter(o => o.id !== id); });
// o.native = "Make All Child FK's Native": the entity's children keep the foreign key columns they got from it as ordinary columns.
function delEntity(M, id, o = {}) {
  M.r.filter(r => r.p === id || r.c === id).forEach(r => (o.native && r.p === id && r.c !== id && r.card !== 'N:M' ? detachRel : delRel)(M, r.id));
  M.e = M.e.filter(e => e.id !== id);
  pruneClusters(M); dropViewSource(M, id);
  for (const b of M.bdo || []) { b.ents = b.ents.filter(x => x !== id); if (b.root === id) delete b.root; }
  dropDraw(M, id);
  if (M.procs) M.procs = M.procs.filter(p => !(p.kind === 'trigger' && p.e === id)).map(p => { if (p.e === id) { const { e, ...r } = p; return r; } return p; }); // a trigger on a deleted table goes with it
  leaveDiagrams(M, id);
  if (M.udm) { M.udm = M.udm.filter(x => x.a !== id && x.b !== id); if (!M.udm.length) delete M.udm; }
  pruneFlows(M);
  syncConcepts(M);
}
function delView(M, id) { M.views = (M.views || []).filter(v => v.id !== id); dropViewSource(M, id); leaveDiagrams(M, id); dropDraw(M, id); }
// Deleting a domain keeps every linked column as it was: the domain's facts are copied into the columns first.
function delDomain(M, id) {
  const dm = (M.domains || []).find(d => d.id === id);
  if (!dm) return;
  M.e.forEach(e => e.a.filter(a => a.dom === id).forEach(a => {
    a.t = dm.t; if (dm.pt) a.pt = { ...dm.pt };
    if (dm.nn && !a.pk) a.nn = true;
    if (dm.def && !a.def) a.def = dm.def;
    if (dm.d && !a.d) a.d = dm.d; // the column keeps what the domain supplied (type, nulls, default, definition) as its own; only the link goes
    for (const k of ['df', 'ru', 'rt', 'rv']) if (dm[k] && a[k] === undefined) a[k] = dm[k];
    delete a.dom; if (a.ov) { delete a.ov.dt; if (!Object.keys(a.ov).length) delete a.ov; }
  }));
  M.domains = M.domains.filter(d => d.id !== id);
  for (const d of M.domains) { if (d.par === id) delete d.par; } // a subdomain of a deleted domain stays, without a parent
}
// Deleting a domain folder deletes its domains and subfolders; the columns keep their values.
function delDomainFolder(M, id) {
  const sub = new Set([id]); for (let again = true; again;) { again = false; for (const f of M.dfolders || []) if (f.par && sub.has(f.par) && !sub.has(f.id)) { sub.add(f.id); again = true; } }
  for (const d of [...(M.domains || [])]) if (sub.has(d.fo)) delDomain(M, d.id);
  M.dfolders = (M.dfolders || []).filter(f => !sub.has(f.id)); if (!M.dfolders.length) delete M.dfolders;
}

function setIdent(M, id, v) { // identifying relationships are always mandatory (the parent key is part of the child's key)
  const r = M.r.find(r => r.id === id); r.ident = v; if (v) r.opt = false;
  M.e.forEach(e => e.a.forEach(a => { if (linkOf(a, id)) a.pk = fkLinks(a).some(l => (M.r.find(r => r.id === l.rel) || {}).ident); }));
  const ce = ent(M, r.c), cols = ce ? ce.a.filter(a => a.fk && !a.fk.nat && linkOf(a, id) && fkLinks(a).length === 1) : []; if (cols.length) placeFk(M, ce, r, cols, !v); // identifying: into the key block; back to non-identifying: after every column
}

// ---- subtype clusters. A cluster hangs on a supertype; its members are identifying 1:1 relationships (r.sc = the cluster id) whose key is the
// supertype's key, so a subtype has no key of its own. Several clusters may share a supertype, a subtype may be the supertype of another cluster (a chain), an entity is a member of ONE.
const SUB_DEFAULT_MEM = 'i'; // Inclusive: the default for both menu items (Complete and Incomplete)
const SUB_TYPE_TEXT = { c: 'Complete', i: 'Incomplete' }, SUB_MEM_TEXT = { x: 'Exclusive', i: 'Inclusive' };
const clusterOf = (M, id) => (M.sc || []).find(c => c.id === id);
const clusterRels = (M, id) => M.r.filter(r => r.sc === id);
const subtypeLink = (M, entityId) => M.r.find(r => r.sc && r.c === entityId); // the relationship that makes the entity a subtype (null: it is not one)
const clusterText = sc => `${SUB_TYPE_TEXT[sc.type]}, ${SUB_MEM_TEXT[sc.mem]}`; // the TYPE field of the diagram and reports: "Complete, Inclusive"
function newCluster(M, p, type, mem) { const sc = { id: uid(), p, type: type === 'i' ? 'i' : 'c', mem: mem === 'x' ? 'x' : SUB_DEFAULT_MEM }; (M.sc = M.sc || []).push(sc); return sc; }
// A subtype may not have a key of its own (it must be one-to-one with the supertype). null when `c` may join a cluster of `p`; else {error: text} for a message box, or {silent: true}
// for a refusal made without a message (a cycle). The order: member of another cluster, cycle, own key.
function subtypeProblem(M, p, c) {
  const ce = ent(M, c); if (!ent(M, p) || !ce) return { silent: true };
  if (subtypeLink(M, c)) return { error: 'This entity is already a member of another subtype group.' };
  for (let x = p, n = 0; x && n <= M.e.length; n++) { if (x === c) return { silent: true }; const l = subtypeLink(M, x); x = l && l.p; } // p is c itself or one of its descendants
  { const ring = identRing(M, p, c); if (ring) return { error: ring }; } // (a subtype link identifies like any identifying relationship)
  if (ce.a.some(a => a.pk)) return { error: 'Only an entity without primary keys can be a subtype. A subtype must be one-to-one with its supertype, which holds only when all of its primary keys come from the supertype.' };
  return null;
}
const SUB_OWN_KEY_WARNING = 'This entity is a subtype. A subtype must be one-to-one with its supertype, which holds only when all of its primary keys come from the supertype. Going ahead breaks that rule and turns the subtype relationship into an identifying relationship. Click OK to continue.';
// One gesture of Design > Relationships > Complete / Incomplete Subtype Cluster (the first subtype; Ctrl+click adds more with addToCluster). {sc, rels} or {error} / {silent}.
function addSubtypes(M, p, childIds, o = {}) {
  const ids = [...new Set(childIds)]; if (!ids.length) return { silent: true };
  for (const c of ids) { const bad = subtypeProblem(M, p, c); if (bad) return bad; }
  const sc = newCluster(M, p, o.type, o.mem);
  return { sc, rels: ids.map(c => addRel(M, p, c, { sc: sc.id })) };
}
function addToCluster(M, scId, childId) { // Identifying relationship tool: the cluster symbol, then the entity
  const sc = clusterOf(M, scId); if (!sc) return { silent: true };
  const bad = subtypeProblem(M, sc.p, childId); if (bad) return bad;
  return { sc, rels: [addRel(M, sc.p, childId, { sc: sc.id })] };
}
// Delete one subtype link (the cluster goes with its last one). native: the child keeps the parent's key as its own primary key (Make Foreign Keys Native).
const removeFromCluster = (M, relId, o = {}) => deleteRel(M, relId, o);
// Delete Subtype Cluster: every child loses the supertype's key (and what was propagated through it).
function delCluster(M, scId) { clusterRels(M, scId).forEach(r => delRel(M, r.id)); M.sc = (M.sc || []).filter(c => c.id !== scId); pruneClusters(M); syncFks(M); }
function setCluster(M, scId, o) {
  const sc = clusterOf(M, scId); if (!sc) return null;
  if (o.type !== undefined) sc.type = o.type === 'i' ? 'i' : 'c';
  if (o.mem !== undefined) sc.mem = o.mem === 'x' ? 'x' : 'i';
  if ('disc' in o) { if (o.disc && ent(M, sc.p).a.some(a => a.id === o.disc)) sc.disc = o.disc; else delete sc.disc; }
  for (const k of ['col', 'd', 'note']) if (k in o) { if (o[k]) sc[k] = o[k]; else delete sc[k]; }
  return sc;
}
// A subtype that gets a key of its own is no longer one-to-one with the supertype: its link becomes a plain identifying relationship, one to zero or more.
function dissolveSubtype(M, entityId) { const r = subtypeLink(M, entityId); if (!r) return false; delete r.sc; r.card = '1:N'; delete r.cd; delete r.cn; pruneClusters(M); return true; }
// Idempotent upkeep (syncFks runs it): links to a cluster that is gone are plain identifying relationships; a cluster with no member, or whose supertype or discriminator is gone, goes;
// a member that has acquired a key of its own leaves.
function pruneClusters(M) {
  if (!M.sc) { for (const r of M.r) delete r.sc; return; }
  for (const r of M.r) if (r.sc) { const sc = clusterOf(M, r.sc); if (!sc || sc.p !== r.p) delete r.sc; else if (ent(M, r.c) && ent(M, r.c).a.some(a => a.pk && !a.fk)) dissolveSubtype(M, r.c); }
  if (!M.sc) return;
  M.sc = M.sc.filter(c => ent(M, c.p) && M.r.some(r => r.sc === c.id));
  for (const c of M.sc) if (c.disc && !ent(M, c.p).a.some(a => a.id === c.disc)) delete c.disc;
  if (!M.sc.length) delete M.sc;
}
// Models from before clusters: each relationship flagged sub 'x' | 'i' becomes a one-member cluster (the same exported SQL: the relationship is unchanged).
// 'x' read as Complete+Exclusive and 'i' as Incomplete+Inclusive: the two readings the old menu and panel gave them.
function migrateSubtypes(M) {
  for (const r of M.r) if (r.sub !== undefined) {
    if (!r.sc && (r.sub === 'x' || r.sub === 'i') && ent(M, r.p)) r.sc = newCluster(M, r.p, r.sub === 'x' ? 'c' : 'i', r.sub).id;
    delete r.sub;
  }
}
// A new subtype's own primary key columns become ordinary columns (unless another table references them); returns how many.
function demoteOwnKeys(M, entityId) {
  let n = 0;
  ent(M, entityId).a.forEach(a => { if (a.pk && !a.fk && !M.e.some(e => e.a.some(x => x.fk && x.fk.ref === a.id))) { a.pk = false; delete a.ai; n++; } });
  return n;
}
// For macros and old callers: make relationship `id` a one-member cluster ('x' or 'i', as before clusters) or take it out of its cluster (v falsy; a plain identifying 1:1 stays).
function setSub(M, id, v) {
  const r = M.r.find(x => x.id === id); if (!r) return 0;
  if (r.sc) { delete r.sc; pruneClusters(M); }
  if (!v) return 0;
  if (r.p !== r.c && identRing(M, r.p, r.c, id)) return 0; // (a ring of identifying relationships is refused)
  r.sc = newCluster(M, r.p, v === 'i' ? 'i' : 'c', v).id; r.card = '1:1'; r.opt = false;
  setIdent(M, id, true);
  return demoteOwnKeys(M, r.c);
}

// ---- views (the View Editor). A structured view lists its tables (tb: id, e = table or view id, al = alias), its columns (vc) and its clauses; a view
// from before (imported, or typed SQL) has just sql and stays a raw SELECT. A view relationship (M.vr) is the line from a table to the view that reads it: it is made when the table
// joins the view, it cannot be edited, and deleting it takes the table (and its columns) out of the view.
const viewById = (M, id) => (M.views || []).find(v => v.id === id);
const isStructured = v => Array.isArray(v.tb);
// The alias a table gets in a view (Cust -> Cu, Ord1 -> Ord, Animal -> An, Ani, Anim, Anima; P3 -> P3, P31, P312, P3123, P31234): a name without digits starts with its first two letters and a name
// already used takes one more letter at a time; a name with trailing digits starts with the name without them; a very short one (P3) keeps its whole name and then takes the digits 1 2 3 ... one more at a time (name + 123456789, first n letters);
// when those run out, the name followed by 1, 2, ...
function viewAlias(name, taken) {
  const s = String(name).replace(/\s+/g, ''), base = s.replace(/\d+$/, ''), tryList = base.length === s.length ? Array.from({ length: Math.max(0, s.length - 1) }, (_, k) => s.slice(0, k + 2))
    : base.length >= 2 ? [base] : Array.from({ length: 10 }, (_, k) => (s + '123456789').slice(0, s.length + k));
  for (const al of tryList) if (!taken.has(al.toLowerCase())) return al;
  let n = 1; while (taken.has((s + n).toLowerCase())) n++;
  return s + n;
}
function newViewName(M) { const s = M.seq || (M.seq = {}); s.v = Math.max(s.v || 0, (M.views || []).reduce((m, v) => Math.max(m, +(/^View(\d+)$/i.exec(v.n) || [])[1] || 0), 0)); return 'View' + ++s.v; } // a counter that never goes back
const tableName = (M, id) => (ent(M, id) || viewById(M, id) || {}).n;
function addViewTable(M, v, srcId) { // the table (or view) joins the view with an alias and no selected columns; its view relationship is made
  const taken = new Set(v.tb.map(t => String(t.al).toLowerCase())), row = { id: uid(), e: srcId, al: viewAlias(tableName(M, srcId) || '', taken) };
  v.tb.push(row);
  if (!(M.vr || []).some(r => r.p === srcId && r.c === v.id)) (M.vr = M.vr || []).push({ id: uid(), p: srcId, c: v.id });
  return row;
}
// Design > View. o: {x, y, tables: [entity ids]}: with tables the view reads them all (a relationship from each), without it is empty.
function addView(M, o = {}) {
  const v = { id: uid(), n: newViewName(M), x: o.x || 0, y: o.y || 0, tb: [], vc: [] }; (M.views = M.views || []).push(v);
  for (const t of o.tables || []) if (ent(M, t)) addViewTable(M, v, t);
  return v;
}
// View relationship tool: the table (or view) first, then the view. null when it cannot be made (the end that must be a view is not one, a view reading itself, or a cycle).
// Would view `viewId` reading `srcId` make a view read itself (directly or through other views)? Iterative, so a hostile model cannot make it loop.
function viewCycle(M, viewId, srcId) {
  const seen = new Set(), todo = [srcId];
  while (todo.length) { const id = todo.pop(); if (id === viewId) return true; if (seen.has(id)) continue; seen.add(id); const w = viewById(M, id); if (w) for (const t of w.tb || []) todo.push(t.e); }
  return false;
}
function addViewRel(M, p, c) {
  const v = viewById(M, c); if (!v || !isStructured(v) || !(ent(M, p) || viewById(M, p)) || p === c) return null;
  if (viewCycle(M, c, p)) return null;
  addViewTable(M, v, p);
  return (M.vr || []).find(r => r.p === p && r.c === c);
}
const dropRows = (v, pred) => { const gone = new Set(v.tb.filter(pred).map(t => t.id)); v.tb = v.tb.filter(t => !gone.has(t.id)); v.vc = (v.vc || []).filter(c => !gone.has(c.t)); };
function delViewRel(M, id) { // the table leaves the view, and its columns
  const r = (M.vr || []).find(x => x.id === id); if (!r) return;
  M.vr = M.vr.filter(x => x.id !== id); if (!M.vr.length) delete M.vr;
  const v = viewById(M, r.c); if (v && isStructured(v)) dropRows(v, t => t.e === r.p);
}
function dropViewSource(M, id) { // a table or view was deleted: its relationships go, and it leaves every view that read it
  if (M.vr) { M.vr = M.vr.filter(r => r.p !== id && r.c !== id); if (!M.vr.length) delete M.vr; }
  for (const v of M.views || []) if (isStructured(v)) dropRows(v, t => t.e === id);
}
// The view's tables were edited (View Editor, Table tab): the relationships follow.
function syncViewRels(M, v) {
  const want = new Set(v.tb.map(t => t.e)), have = (M.vr || []).filter(r => r.c === v.id);
  for (const r of have) if (!want.has(r.p)) M.vr = M.vr.filter(x => x.id !== r.id);
  for (const e of want) if (!have.some(r => r.p === e)) (M.vr = M.vr || []).push({ id: uid(), p: e, c: v.id });
  if (M.vr && !M.vr.length) delete M.vr;
}
// Does view `v` read table/view `id`? (Where Used, Dependencies.) A raw view is searched for the name.
function viewReads(M, v, id) {
  if (isStructured(v)) return v.tb.some(t => t.e === id);
  const o = ent(M, id) || viewById(M, id); return !!o && new RegExp('\\b' + String(o.n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i').test(v.sql || '');
}

// Raw SQL we splice into exported DDL (types, defaults, view bodies) must not smuggle a second statement.
// The dangerous part is that engines READ THE SAME TEXT DIFFERENTLY: MySQL treats \' as an escaped quote, PostgreSQL does not;
// PostgreSQL has $$ quoting, MySQL has # comments and executable /*! */ comments, and `--` only starts a MySQL comment before a space.
// So we fail closed: scan under BOTH backslash readings (either one finding a problem rejects the fragment) and refuse the
// constructs the engines disagree on. opts.view: ordinary comments and a trailing ';' are allowed. Returns a problem string or null.
// Oracle and SQL Server add two more readings of the same text: SQL Server reads [ ... ] as a quoted NAME (a ' inside it is not a string),
// Oracle reads q'#...#' as a string that ends at #' (not at the next '). r says which reading this scan takes:
//   r.bs: backslash escapes inside quotes (MySQL)   r.br: [bracket] identifiers (SQL Server)   r.q: q'x...x' strings (Oracle)
// A line that is only GO (SQL Server clients) or / (Oracle clients), optionally followed by a comment, ends the statement for the CLIENT
// before the database sees it, whatever quoting surrounds it. Raw SQL and descriptions that end up inside string literals must not contain one.
const SEPLINE = /(^|[\r\n])[ \t]*(go[ \t]*\d*|\/)[ \t]*(--[^\r\n]*|\/\*[^\r\n]*)?($|[\r\n])/i;
// sqlcmd / SSMS SQLCMD mode run a line starting with :word (:r, :setvar, :connect ...) or !! (an OS command); psql substitutes :name.
const CLIENTLINE = /(^|[\r\n])[ \t]*(:[A-Za-z!]|!!|\.[ \t]*($|[\r\n]))/; // (a line with only a dot ends statement entry in SQL*Plus)
const separatorLine = s => SEPLINE.test(s) || CLIENTLINE.test(s);
// Client commands that run programs, read or write files, switch user or change the terminator: SQL*Plus HOST, SPOOL, START, EDIT, CONNECT, @file and
// ! (shell), mysql system, source, tee, pager, delimiter, use. A line STARTING with one is read by the client, not the database. Raw SQL may not have one
// (the cost: a line that begins with a column called "source" or "start" followed by a space is refused; put it after the previous token instead).
// Descriptions are free text, so ddl.js strLit joins such a line to the one before it instead of refusing.
const CW = '(?:host|system|spool|pager|tee|source|start|edit|ed|connect|conn|use|delimiter|exit|quit)(?=[ \\t\\r\\n]|$)|@|!';
const CLIENTWORD = new RegExp(`(^|[\\r\\n])[ \\t]*(?:${CW})`, 'i');
const AFTER_NL = new RegExp(`[\\r\\n][ \\t]*(?:${CW})`, 'i'), JOIN_NL = new RegExp(`(\\r\\n|\\r|\\n)(?=[ \\t]*(?:${CW}))`, 'gi');
// Text that sits inside a string literal (so something always precedes its first line): lines starting with a client command word are joined to the one before.
const joinClientLines = t => { while (AFTER_NL.test(t)) t = t.replace(JOIN_NL, ' '); return t; };
const QCLOSE = { '[': ']', '{': '}', '(': ')', '<': '>' };
function scanFragment(s, opts, r) {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i], n = s[i + 1];
    if (r.br && c === '[') {
      let j = i + 1;
      for (; j < s.length; j++) { if (s[j] === ']') { if (s[j + 1] === ']') { j++; continue; } break; } }
      if (j >= s.length) return 'has an unterminated [ name';
      i = j; continue;
    }
    if (r.q && c === "'" && /[qQ]/.test(s[i - 1] || '') && n !== undefined) { // q'x ... x'  /  nq'x ... x'  (the delimiter x is one CODE POINT, any character that is not white space)
      const dl = String.fromCodePoint(s.codePointAt(i + 1)), w = /[A-Za-z0-9_$#]*$/.exec(s.slice(0, i - 1))[0];
      if (!/\s/.test(dl) && (w === '' || /^\d*[nN]?$/.test(w))) { // a digit before it still lets Oracle read q'..' as a string (1q'!x!' is 1 followed by a string)
        const end = s.indexOf((QCLOSE[dl] || dl) + "'", i + 1 + dl.length);
        if (end < 0) return "has an unterminated q'...' string";
        i = end + (QCLOSE[dl] || dl).length; continue;
      }
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      for (; j < s.length; j++) {
        if (r.bs && s[j] === '\\') { j++; continue; }
        if (s[j] === c) { if (s[j + 1] === c) { j++; continue; } break; }
      }
      if (j >= s.length) return 'has an unterminated quote';
      i = j;
    } else if (c === '#') return 'contains a # (a comment in MySQL)';
    else if (c === '\\') return 'contains a backslash outside a quoted string (psql and mysql treat it as a client command)';
    else if ((c === '-' && n === '-') || (c === '/' && n === '*')) {
      if (!opts.view && !opts.script) return 'contains a comment';
      if (c === '-') {
        if (n === '-' && s[i + 2] !== undefined && !/\s/.test(s[i + 2])) return 'contains -- not followed by a space (MySQL does not treat it as a comment)';
        while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; // PostgreSQL ends a -- comment at \r as well as \n
      } else {
        if (/^\/\*(!|M!|\+)/.test(s.slice(i, i + 4))) return 'contains an executable or hint comment (/*! ... */)';
        const j = s.indexOf('*/', i + 2); if (j < 0) return 'has an unterminated comment';
        if (s.slice(i + 2, j + 1).includes('/*')) return 'contains a nested comment (PostgreSQL nests block comments, other engines do not)'; // j+1: an inner opener may share its '*' with the first closer
        i = j + 1;
      }
    } else if (c === ';') {
      if (opts.script) continue; // hand-written PreSQL / PostSQL: several statements are the point (everything else here still applies)
      if (!(opts.view && !s.slice(i).replace(/[;\s]/g, ''))) return 'contains a second statement (;)';
      break;
    } else if (c === '(') depth++;
    else if (c === ')' && --depth < 0) return 'has unbalanced parentheses';
  }
  return depth ? 'has unbalanced parentheses' : null;
}
// Are the parentheses of a SQL expression balanced outside single-quoted text? (`(a)+(b)` minus its outer pair is not: the pair did not wrap the whole expression.) Shared by Compare and the live importer.
function balanced(s) { let d = 0, q = false; for (const c of s) { if (c === "'") q = !q; else if (!q) { if (c === '(') d++; else if (c === ')' && --d < 0) return false; } } return d === 0; }
function fragmentProblem(s, opts = {}) {
  if (typeof s !== 'string') return 'is not text';
  if (s.length > 20000) return 'is too long';
  if (/\$([A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/.test(s)) return 'contains $...$ quoting (PostgreSQL-only; other engines read it differently)';
  // a line that is only GO (SQL Server clients) or / (Oracle clients) ends the statement for the client, whatever the quoting around it
  if (separatorLine(s)) return 'contains a line with only GO or /, or starting with : or !!, or a line with only a dot (SQL clients run these as commands)';
  if (CLIENTWORD.test(s)) return 'has a line starting with a SQL client command (HOST, SPOOL, START, @file, !, system, source, use, connect ...): join it to the previous line';
  // SQL*Plus ends statement entry at a blank line (a view body is written without them for Oracle; anything else may not have one)
  if (!opts.view && /\n[ \t]*\n/.test(s.replace(/\r\n?/g, '\n'))) return 'contains a blank line (SQL*Plus ends a statement at one)';
  const lit = scanFragment(s, opts, {}), esc = scanFragment(s, opts, { bs: true });
  if (lit || esc) return lit && esc ? lit : 'contains a backslash next to a quote, which PostgreSQL and MySQL read differently (write a quote as \'\' and avoid backslashes)';
  const brk = scanFragment(s, opts, { br: true }), qq = scanFragment(s, opts, { q: true });
  if (brk) return 'contains a [ that SQL Server reads as a quoted name but other engines do not (' + brk + ')';
  if (qq) return "contains q'...' quoting (Oracle), which other engines read differently (" + qq + ')';
  return null;
}
const TARGETS = ['postgres', 'mysql', 'sqlite', 'oracle', 'sqlserver', 'db2', 'databricks', 'snowflake']; // database dialects a model can target (ddl.js keeps the matching DIALECTS list; a test keeps them equal)
const NOTE_BAD = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/; // free text (notes, descriptions) may have line breaks and tabs
// Comments... (Alt+C) on an entity or a dictionary object: a list of {t: text, u: who wrote it, d: ISO time}; every comment shows its author and time. A bare string is a comment saved before the stamp existed.
const cmtOk = c => c === undefined || (Array.isArray(c) && c.length <= 500 && c.every(x => {
  const o = x && typeof x === 'object' && !Array.isArray(x), t = o ? x.t : x;
  return typeof t === 'string' && t.length > 0 && t.length <= 5000 && !NOTE_BAD.test(t) && (!o || (Object.keys(x).every(k => 't u d'.includes(k)) && (x.u === undefined || (typeof x.u === 'string' && x.u.length <= 128 && !NOTE_BAD.test(x.u))) && (x.d === undefined || (typeof x.d === 'string' && x.d.length <= 40 && !isNaN(Date.parse(x.d))))));
}));
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/; // control characters, incl. every kind of line break
// An expression a dictionary object writes inside a column line (DEFAULT ..., CHECK (...)): no comment marker outside a string, which would swallow the rest of the line or open/close a comment around it.
const exprProblem = x => fragmentProblem(String(x).replace(/@var/g, 'col')) || (/--|\/\*|\*\//.test(String(x).replace(/'(?:[^']|'')*'/g, "''")) ? 'contains a comment marker (--, /* or */)' : null);
const VIEW_START = /^(\s|--[^\n]*\n|\/\*[\s\S]*?\*\/)*\(*\s*(select|with|values|table)\b/i;
const viewProblem = sql => fragmentProblem(sql, { view: true }) || (sql.trim() && !VIEW_START.test(sql) ? 'must start with SELECT, WITH, VALUES or TABLE' : null);
// Every raw-SQL field in the model: [{where, msg}]
const isPlain = o => o && typeof o === 'object' && !Array.isArray(o);
function rawProblems(M) {
  const out = [], chk = (where, p, id) => p && out.push({ where, msg: `${where} ${p}`, ...(id && { id }) }); // id: the entity, when there is one
  for (const e of M.e) for (const a of e.a) {
    const w = `${e.n}.${a.n}`;
    if (a.t !== undefined) chk(w + ': data type', fragmentProblem(a.t), e.id);
    for (const [d, t] of Object.entries(a.pt || {})) chk(`${w}: ${d} type`, fragmentProblem(t), e.id);
    if (a.def !== undefined) chk(w + ': default', fragmentProblem(a.def), e.id);
  }
  for (const dm of M.domains || []) {
    chk(`Domain ${dm.n}: data type`, fragmentProblem(dm.t));
    for (const [d, t] of Object.entries(dm.pt || {})) chk(`Domain ${dm.n}: ${d} type`, fragmentProblem(t));
    if (dm.def !== undefined) chk(`Domain ${dm.n}: default`, exprProblem(dm.def));
    if (dm.rt !== undefined) chk(`Domain ${dm.n}: rule`, exprProblem(dm.rt));
  }
  for (const e of M.e) for (const a of e.a) if (a.rt !== undefined) chk(`${a.n}: check constraint`, exprProblem(a.rt), e.id);
  for (const [k, w] of [['defaults', 'Default Value'], ['rules', 'Validation Rule']]) for (const o of M[k] || []) chk(`${w} ${o.n}`, exprProblem(o.x)); // @var is the column placeholder, not an @file command
  for (const u of M.udts || []) { // every text a user datatype can carry is checked, whether or not the editor writes it
    chk(`User datatype ${u.n}: base type`, fragmentProblem(u.t)); chk(`User datatype ${u.n}: name`, typeof u.n === 'string' && /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(u.n) ? 'has a control character' : null);
    if (u.def !== undefined) chk(`User datatype ${u.n}: default`, exprProblem(u.def)); if (u.rt !== undefined) chk(`User datatype ${u.n}: rule`, exprProblem(u.rt));
  }
  for (const e of M.e) for (const a of e.a) if (a.rt !== undefined) chk(`${a.n}: check constraint`, fragmentProblem(a.rt.replace(/@var/g, 'col')), e.id);
  for (const [k, w] of [['defaults', 'Default Value'], ['rules', 'Validation Rule']]) for (const o of M[k] || []) chk(`${w} ${o.n}`, fragmentProblem(String(o.x).replace(/@var/g, 'col'))); // @var is the column placeholder, not an @file command
  for (const u of M.udts || []) chk(`User datatype ${u.n}: base type`, fragmentProblem(u.t));
  for (const v of M.views || []) {
    if (v.sql !== undefined || v.tb === undefined) chk(`View ${v.n}: SQL`, viewProblem(v.sql));
    // a clause or expression is one piece of the SELECT, not a statement: the strict checker (no ';', no comment that could swallow what follows, no client-command line)
    for (const c of v.vc || []) if (c.x !== undefined) chk(`View ${v.n}: column expression`, fragmentProblem(c.x));
    for (const [k, t] of [['w', 'WHERE'], ['g', 'GROUP BY'], ['h', 'HAVING']]) if (v[k] !== undefined) chk(`View ${v.n}: ${t}`, fragmentProblem(v[k]));
  }
  for (const p of M.procs || []) chk(`${p.kind} ${p.n}: SQL`, fragmentProblem(p.sql, { script: true }));
  for (const df of Array.isArray(M.dflows) ? M.dflows : []) for (const t of Array.isArray(df && df.tr) ? df.tr : []) if (t && t.code !== undefined) chk(`Transformation ${t.n}: code`, fragmentProblem(t.code, { script: true })); // may be SQL: the strict checker, whatever language the person meant
  for (const e of M.e) {
    for (const c of e.ck || []) chk(`${e.n}: check constraint ${c.n}`, fragmentProblem(c.x));
    for (const k of ['pre', 'post']) if (e[k] !== undefined) chk(`${e.n}: ${k === 'pre' ? 'PreSQL' : 'PostSQL'}`, fragmentProblem(e[k], { script: true }));
  }
  for (const holder of [M, ...(M.physical || [])]) {
    if (isPlain(holder.pp)) for (const k of ['pre', 'post']) if (typeof holder.pp[k] === 'string') chk(`model ${k === 'pre' ? 'PreSQL' : 'PostSQL'}`, fragmentProblem(holder.pp[k], { script: true }));
    if (holder.typemap === undefined) continue;
    if (!isPlain(holder.typemap)) return [{ where: 'datatype mapping', msg: 'datatype mapping is not an object' }];
    for (const [d, m] of Object.entries(holder.typemap)) {
      if (!TARGETS.includes(d) || !isPlain(m)) { out.push({ where: 'datatype mapping', msg: `datatype mapping for "${d}" is not a database mapping` }); continue; }
      for (const [k, v] of Object.entries(m)) { if (!/^[A-Z][A-Z0-9 /]{0,30}$/.test(k)) out.push({ where: 'datatype mapping', msg: `datatype mapping: "${k}" is not a type name` }); else if (typeof v !== 'string' || v.length > 60) out.push({ where: 'datatype mapping', msg: `datatype mapping for ${d} ${k} is not a type` }); else chk(`datatype mapping ${d} ${k}`, fragmentProblem(v)); }
    }
  }
  return out;
}

// Lineage (systems outside this model, mappings between columns, data movement rules and registration, visual data flows). Names are plain text; free text
// (descriptions, rule text, a transformation's business definition) is never SQL: it is escaped wherever it is shown. A transformation's CODE may be SQL, so it is
// checked like every other raw-SQL field (rawProblems).
const SYSTEM_KINDS = ['database', 'file', 'api', 'report', 'other'];
const SRC_TYPES = ['flat', 'logical', 'other', 'physical']; // The Data Source Type list; 'kind' above is our older, coarser field
const RULE_TYPES = ['archive', 'backup', 'create', 'deletion', 'recovery', 'update', 'boolean', 'date', 'file', 'numeric', 'text', 'list', 'time']; // Data Movement Rule types, in order
const RULE_TEXT_TYPES = ['archive', 'backup', 'create', 'deletion', 'recovery', 'update', 'text'], CONN_KEYS = ['host', 'svc', 'port', 'dbms', 'ver', 'path', 'ftype', 'enc'];
const LINEAGE_LIMITS = { systems: 200, tables: 5000, cols: 2000, flows: 20000, rules: 2000, dflows: 500, tr: 2000, cm: 2000, st: 10000, io: 5000, binds: 200, items: 200, dmp: 100, refs: 200 };
// the value of a Data Movement Rule (or an override of it on one table): text for the text types, a fixed shape for the others
function ruleValueProblem(type, v) {
  if (typeof v !== 'string' || (RULE_TEXT_TYPES.includes(type) ? NOTE_BAD : CONTROL).test(v)) return 'is not valid text';
  if (v.length > (RULE_TEXT_TYPES.includes(type) ? 5000 : type === 'file' ? 1000 : 100)) return 'is too long';
  if (type === 'boolean') return v === 'true' || v === 'false' ? null : 'is not True or False';
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(v) ? null : 'is not a date';
  if (type === 'time') return /^\d{2}:\d{2}:\d{2}$/.test(v) ? null : 'is not a time';
  return null;
}
function lineageProblem(M) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), str = s => typeof s === 'string', L = LINEAGE_LIMITS;
  const idOk = s => str(s) && /^[\w-]{1,64}$/.test(s), name = s => str(s) && s.length > 0 && s.length <= 200 && !CONTROL.test(s), txt = o => o === undefined || (str(o) && o.length <= 5000);
  const note = o => o === undefined || (str(o) && o.length <= 5000 && !NOTE_BAD.test(o)), oneLine = o => o === undefined || name(o), only = (o, keys) => Object.keys(o).every(k => keys.includes(k));
  const arr = (a, max) => Array.isArray(a) && a.length <= max;
  const models = new Set(['L', ...(Array.isArray(M.physical) ? M.physical.filter(isObj).map(p => p.id) : [])]);
  const ruleIds = new Set();
  if (M.dmrules !== undefined) {
    if (!arr(M.dmrules, L.rules)) return 'bad transfer details rules';
    for (const r of M.dmrules) {
      if (!isObj(r) || !idOk(r.id) || ruleIds.has(r.id) || !name(r.n) || !RULE_TYPES.includes(r.type)) return 'bad transfer details rule';
      const allowed = r.type === 'list' ? ['id', 'n', 'type', 'items', 'di'] : RULE_TEXT_TYPES.includes(r.type) ? ['id', 'n', 'type', 'x'] : ['id', 'n', 'type', 'v'];
      if (!only(r, allowed)) return 'bad transfer details rule ' + r.n;
      for (const k of ['x', 'v']) if (r[k] !== undefined && ruleValueProblem(r.type, r[k])) return `bad transfer details rule ${r.n}: its value ${ruleValueProblem(r.type, r[k])}`;
      if (r.type === 'list' && r.items !== undefined && (!arr(r.items, L.items) || !r.items.every(i => str(i) && i.length <= 500 && !CONTROL.test(i)) || (r.di !== undefined && !(Number.isInteger(r.di) && r.di >= 0 && r.di < r.items.length)))) return 'bad transfer details rule list ' + r.n;
      if (r.type === 'list' && r.di !== undefined && r.items === undefined) return 'bad transfer details rule list ' + r.n;
      ruleIds.add(r.id);
    }
  }
  // the rules bound to one object (a table, a column, a transformation): [{r: rule id, v?: this object's own value}]
  const binds = list => list === undefined || (arr(list, L.binds) && new Set(list.map(b => b && b.r)).size === list.length && list.every(b => isObj(b) && only(b, ['r', 'v']) && ruleIds.has(b.r) && (b.v === undefined || !ruleValueProblem(M.dmrules.find(r => r.id === b.r).type, b.v))));
  const linOk = (lin, keys) => lin === undefined || (isObj(lin) && only(lin, keys) && oneLine(lin.freq) && oneLine(lin.last) && binds(lin.rules));
  for (const e of M.e) {
    if (!linOk(e.lin, ['freq', 'last', 'rules'])) return `bad data lineage in ${e.n}`;
    for (const a of e.a) if (!linOk(a.lin, ['rules'])) return `bad data lineage in ${e.n}.${a.n}`;
  }
  const sys = new Set();
  if (M.systems !== undefined) {
    if (!arr(M.systems, L.systems)) return 'bad systems';
    for (const s of M.systems) {
      if (!isObj(s) || !idOk(s.id) || sys.has(s.id) || !name(s.n) || !SYSTEM_KINDS.includes(s.kind) || !txt(s.d) || (s.type !== undefined && !SRC_TYPES.includes(s.type))) return 'bad system';
      if (s.conn !== undefined && !(isObj(s.conn) && only(s.conn, CONN_KEYS) && Object.values(s.conn).every(v => str(v) && v.length <= 500 && !CONTROL.test(v)))) return 'bad connection properties in system ' + s.n;
      if (s.tables !== undefined) {
        const col = c => (str(c) ? name(c) : isObj(c) && only(c, ['n', 'd', 'nn', 'pk', 't']) && name(c.n) && note(c.d) && (c.t === undefined || (str(c.t) && c.t.length <= 100 && !CONTROL.test(c.t))) && (c.nn === undefined || c.nn === true) && (c.pk === undefined || c.pk === true));
        const tids = new Set();
        if (!arr(s.tables, L.tables) || !s.tables.every(t => isObj(t) && only(t, ['id', 'n', 'en', 'o', 'd', 'cols', 'lin']) && name(t.n) && (t.id === undefined || (idOk(t.id) && !tids.has(t.id) && tids.add(t.id))) && oneLine(t.en) && oneLine(t.o) && note(t.d) && arr(t.cols, L.cols) && t.cols.every(col) && linOk(t.lin, ['freq', 'last', 'rules']))) return 'bad tables in system ' + s.n;
      }
      sys.add(s.id);
    }
  }
  const eend = (ep, mode) => { // an end of a mapping: mode 'any' (table or column), 'table', 'col'
    if (!isObj(ep)) return false;
    if (ep.e !== undefined) { const e = M.e.find(x => x.id === ep.e); return only(ep, ['e', 'a']) && !!e && (ep.a === undefined ? mode !== 'col' : mode !== 'table' && str(ep.a) && e.a.some(a => a.id === ep.a)); }
    return only(ep, ['s', 't', 'c']) && sys.has(ep.s) && name(ep.t) && (ep.c === undefined ? mode !== 'col' : mode !== 'table' && name(ep.c));
  };
  if (M.flows !== undefined) {
    if (!arr(M.flows, L.flows)) return 'bad mappings';
    const fids = new Set();
    for (const f of M.flows) {
      if (!isObj(f) || !idOk(f.id) || fids.has(f.id) || !eend(f.from, 'any') || !eend(f.to, 'any') || !txt(f.rule) || !txt(f.d) || (f.lv !== undefined && f.lv !== 'secondary')) return 'bad mapping';
      fids.add(f.id);
    }
  }
  if (M.dmp !== undefined) { // which models feed this one and which it feeds (Data Movement Properties, per model)
    if (!arr(M.dmp, L.dmp)) return 'bad transfer details properties';
    const mids = new Set(), dids = new Set();
    const refs = l => arr(l, L.refs) && l.every(r => isObj(r) && ((r.s !== undefined && only(r, ['s']) && sys.has(r.s)) || (r.m !== undefined && only(r, ['m']) && models.has(r.m)))) && new Set(l.map(r => r.s !== undefined ? 's' + r.s : 'm' + r.m)).size === l.length;
    const side = o => o === undefined || (isObj(o) && only(o, ['d', 's']) && (o.d === undefined || refs(o.d)) && (o.s === undefined || refs(o.s)));
    for (const p of M.dmp) {
      if (!isObj(p) || !only(p, ['id', 'm', 'sl', 'tl', 'sync', 'src', 'tgt']) || !idOk(p.id) || dids.has(p.id) || !models.has(p.m) || mids.has(p.m) || (p.sl !== undefined && p.sl !== 'both') || (p.tl !== undefined && p.tl !== 'both') || (p.sync !== undefined && p.sync !== true) || !side(p.src) || !side(p.tgt)) return 'bad transfer details properties';
      mids.add(p.m); dids.add(p.id);
    }
  }
  if (M.dflows !== undefined) {
    if (!arr(M.dflows, L.dflows)) return 'bad data flows';
    const fids = new Set(), pos = o => Number.isFinite(o.x) && Number.isFinite(o.y) && Math.abs(o.x) <= 1e6 && Math.abs(o.y) <= 1e6;
    for (const df of M.dflows) {
      if (!isObj(df) || !only(df, ['id', 'n', 'd', 'tr', 'cm', 'st']) || !idOk(df.id) || fids.has(df.id) || !name(df.n) || !note(df.d) || !arr(df.tr, L.tr) || !arr(df.cm, L.cm) || !arr(df.st, L.st)) return 'bad data flow';
      fids.add(df.id);
      const own = new Set(), fresh = id => idOk(id) && !own.has(id) && own.add(id);
      for (const c of df.cm) if (!isObj(c) || !only(c, ['id', 'ep', 'x', 'y']) || !fresh(c.id) || !eend(c.ep, 'table') || !pos(c)) return `bad component in data flow ${df.n}`;
      for (const t of df.tr) {
        if (!isObj(t) || !only(t, ['id', 'n', 'type', 'biz', 'code', 'in', 'out', 'rules', 'ab', 'x', 'y']) || !fresh(t.id) || !name(t.n) || !oneLine(t.type) || !note(t.biz) || !pos(t)) return `bad transformation in data flow ${df.n}`;
        if (t.code !== undefined && (!str(t.code) || t.code.length > 20000)) return `bad transformation code in data flow ${df.n}`;
        for (const k of ['in', 'out']) if (!arr(t[k], L.io) || !t[k].every(ep => eend(ep, 'col'))) return `bad transformation columns in data flow ${df.n}`;
        if (!binds(t.rules)) return `bad transfer details rules on transformation ${t.n}`;
        if (t.ab !== undefined && !(arr(t.ab, L.binds) && t.ab.every(b => isObj(b) && only(b, ['id', 'v']) && idOk(b.id) && (M.atts || []).some(a => a.id === b.id) && (b.v === undefined || (str(b.v) && b.v.length <= 5000 && !NOTE_BAD.test(b.v)))))) return `bad custom property bindings on transformation ${t.n}`;
      }
      const ends = new Set([...df.cm.map(c => c.id), ...df.tr.map(t => t.id)]), pairs = new Set();
      for (const s of df.st) {
        if (!isObj(s) || !only(s, ['id', 'a', 'b']) || !fresh(s.id) || !ends.has(s.a) || !ends.has(s.b) || s.a === s.b || pairs.has(s.a + '>' + s.b)) return `bad data stream in data flow ${df.n}`;
        pairs.add(s.a + '>' + s.b);
      }
    }
  }
  return null;
}
// Drop what points at something gone (a deleted entity, column, system, physical model, rule or attachment): data flow components, streams and columns, registrations, rule bindings.
function pruneLineage(M) {
  if (!Array.isArray(M.e)) return;
  const arr = Array.isArray, rules = new Set((M.dmrules || []).map(r => r && r.id)), models = new Set(['L', ...(M.physical || []).map(p => p && p.id)]), sys = new Set((M.systems || []).map(s => s && s.id)), atts = new Set((M.atts || []).map(a => a && a.id));
  const colOk = ep => { const e = M.e.find(x => x.id === ep.e); return !!e && arr(e.a) && e.a.some(a => a.id === ep.a); };
  const clean = o => { if (o && o.lin && arr(o.lin.rules)) { o.lin.rules = o.lin.rules.filter(b => b && rules.has(b.r)); if (!o.lin.rules.length) delete o.lin.rules; if (!Object.keys(o.lin).length) delete o.lin; } };
  for (const e of M.e) { clean(e); if (arr(e.a)) e.a.forEach(clean); }
  for (const s of M.systems || []) if (s && arr(s.tables)) s.tables.forEach(clean);
  if (arr(M.dmp)) {
    const ref = r => r && (r.s !== undefined ? sys.has(r.s) : models.has(r.m));
    M.dmp = M.dmp.filter(p => p && models.has(p.m));
    for (const p of M.dmp) for (const side of [p.src, p.tgt]) if (side) for (const k of ['d', 's']) if (arr(side[k])) { side[k] = side[k].filter(ref); if (!side[k].length) delete side[k]; }
    if (!M.dmp.length) delete M.dmp;
  }
  for (const df of M.dflows || []) {
    if (!df || ![df.cm, df.tr, df.st].every(arr)) continue;
    df.cm = df.cm.filter(c => c && c.ep && (c.ep.e !== undefined ? M.e.some(e => e.id === c.ep.e) : sys.has(c.ep.s)));
    const ends = new Set([...df.cm.map(c => c.id), ...df.tr.filter(Boolean).map(t => t.id)]);
    df.st = df.st.filter(s => s && ends.has(s.a) && ends.has(s.b));
    for (const t of df.tr) {
      if (!t) continue;
      for (const k of ['in', 'out']) if (arr(t[k])) t[k] = t[k].filter(ep => ep && (ep.e !== undefined ? colOk(ep) : sys.has(ep.s)));
      if (arr(t.rules)) { t.rules = t.rules.filter(b => b && rules.has(b.r)); if (!t.rules.length) delete t.rules; }
      if (arr(t.ab)) { t.ab = t.ab.filter(b => b && atts.has(b.id)); if (!t.ab.length) delete t.ab; }
    }
  }
}
// Models from before data lineage (idempotent): a source system that feeds or is fed by this model through an old mapping is registered as a direct
// source or target of the logical model (otherwise the column editors, which only offer registered models, would not show the mappings that are there), and a
// source table with no id gets one (rule bindings need it).
function migrateLineage(M) {
  for (const s of M.systems || []) if (s && Array.isArray(s.tables)) for (const t of s.tables) if (t && typeof t === 'object' && !t.id) t.id = uid();
  if (M.dmp !== undefined || !Array.isArray(M.flows) || !M.flows.length) return;
  const src = new Set(), tgt = new Set();
  for (const f of M.flows) {
    if (!f || !f.from || !f.to) continue;
    if (f.from.s !== undefined && f.to.e !== undefined) src.add(f.from.s); else if (f.to.s !== undefined && f.from.e !== undefined) tgt.add(f.to.s);
  }
  if (!src.size && !tgt.size) return;
  const side = set => (set.size ? { d: [...set].map(s => ({ s })) } : undefined);
  M.dmp = [{ id: uid(), m: 'L', ...(src.size ? { src: side(src) } : {}), ...(tgt.size ? { tgt: side(tgt) } : {}) }];
}

// Boundary check for models read from disk/IPC. Returns an error string or null.



// ---- physical models. A model has ONE logical model and any number of named physical models (Databricks and Snowflake side by side, or dev / test / prod).
// M.target (+ M.platform, M.version, M.mapping: platforms.js), M.catalog, M.typemap and M.sfx (a suffix added to every schema name) are always the ACTIVE physical model's settings, so everything that reads them
// (DDL, comparison, import, the diagram) keeps working; M.physical = [{id, n, target, catalog?, typemap?, sfx?, d?}] keeps every model's own copy, M.pm is the active one.
const PHYS_KEYS = ['target', 'platform', 'version', 'mapping', 'catalog', 'typemap', 'sfx', 'gen', 'subinh', 'dn', 'pp']; // gen: the Generate Database options (ddl.js GEN); subinh: subtype links become PostgreSQL inheritance (Generate Physical Model: Inheritance Relationship); dn: the Denormalization Mappings of this physical model (denormalize.js); pp: its Model Properties (propsProblem)
// The database of a physical model: target (the SQL dialect) with, once the user picked one, the platform family, its version and a mapping (a version of the same family whose system datatype mapping applies): platforms.js.
// X is M or a physical model entry. A model that names no platform uses the default version of its target, so an old file's script does not change. ONE writer: the three belong together.
const platProblem = (target, platform, version, mapping) => (typeof require === 'function' ? require('./platforms.js') : PLAT).problem(target || 'postgres', platform, version, mapping);
function setPlatform(X, target, platform, version, mapping) {
  X.target = target;
  for (const [k, v] of [['platform', platform], ['version', version], ['mapping', mapping]]) { if (v !== undefined && v !== '') X[k] = v; else delete X[k]; }
}
// A logical type renamed since the model was saved (typemap.js RENAMED) takes its new name wherever a logical type is stored: attributes (independent physical models' too), domains, user datatypes,
// the Datatype Mapping keys and the Default Datatype. Runs before validate(), so it reads the file defensively. Idempotent; part of migratePlatforms, the one load step.
function migrateTypeNames(M) {
  const rn = (typeof require === 'function' ? require('./typemap.js') : { renamedType }).renamedType, list = x => (Array.isArray(x) ? x : []), obj = x => !!x && typeof x === 'object';
  const fix = o => { if (obj(o) && typeof o.t === 'string') o.t = rn(o.t); };
  for (const e of [...list(M.e), ...list(M.physical).flatMap(p => (obj(p) && obj(p.owned) ? list(p.owned.entities) : []))]) if (obj(e)) list(e.a).forEach(fix);
  list(M.domains).forEach(fix); list(M.udts).forEach(fix);
  for (const X of [M, ...list(M.physical)]) if (obj(X) && obj(X.typemap)) for (const m of Object.values(X.typemap)) if (obj(m)) for (const k of Object.keys(m)) { const n = rn(k); if (n !== k) { m[n] = m[k]; delete m[k]; } } // (the old key wins over a new one already there: the editor wrote it)
  if (obj(M.opt) && typeof M.opt.dtype === 'string') M.opt.dtype = rn(M.opt.dtype);
}
// A model saved with a version its family no longer has (past its vendor's end of life, or any other: platforms.js `migrated`) moves to the family's oldest remaining version; the rest of the model is untouched.
// Idempotent. Returns one notice per distinct change, for the caller to show (a load boundary: main.js, repo.js). A removed family is not touched: validate() refuses it.
function migratePlatforms(M) {
  const PL = typeof require === 'function' ? require('./platforms.js') : PLAT, notes = new Set();
  migrateTypeNames(M);
  for (const X of [M, ...(Array.isArray(M.physical) ? M.physical : [])]) {
    if (!X || typeof X !== 'object') continue;
    const m = PL.migrated(X.target, X.platform, X.version, X.mapping); if (!m) continue;
    if (m.version !== X.version) notes.add(`The database version "${X.version}" is no longer offered: the model now uses "${m.version}". Change it under Database > Target Database.`);
    if (m.mapping !== X.mapping && X.mapping !== undefined) notes.add(`The datatype mapping "${X.mapping}" is no longer offered: the model uses the mapping of its own version.`);
    setPlatform(X, X.target, X.platform, m.version, m.mapping);
  }
  return [...notes];
}
function syncPhysical(M) { // the working settings are written back into the active entry (commit does this)
  const e = (M.physical || []).find(x => x.id === M.pm); if (!e) return;
  for (const k of PHYS_KEYS) { if (M[k] !== undefined) e[k] = JSON.parse(JSON.stringify(M[k])); else delete e[k]; }
}
function activatePhysical(M, id) {
  const e = (M.physical || []).find(x => x.id === id); if (!e) return null;
  syncPhysical(M);
  for (const k of PHYS_KEYS) { if (e[k] !== undefined) M[k] = JSON.parse(JSON.stringify(e[k])); else delete M[k]; }
  M.pm = id; return e;
}
// A new physical model (the first call also records the current settings as the first one). opts: {target, catalog, sfx}; unset ones copy the active model.
function ensurePhysical(M) { // a model that lists none has one implicit physical model: record the current settings as the first entry. Returns the active entry.
  if (!M.physical || !M.physical.length) { if (!M.target) M.target = 'postgres'; /* an entry always names its database */ M.physical = [{ id: uid(), n: M.target === 'databricks' ? 'Databricks' : M.target === 'snowflake' ? 'Snowflake' : 'Physical model' }]; M.pm = M.physical[0].id; syncPhysical(M); }
  return M.physical.find(x => x.id === M.pm);
}
function addPhysical(M, name, opts = {}) {
  ensurePhysical(M); syncPhysical(M);
  const from = M.physical.find(x => x.id === M.pm), e = { id: uid(), n: String(name) };
  for (const k of PHYS_KEYS) if (from[k] !== undefined && k !== 'dn' && k !== 'pp') e[k] = JSON.parse(JSON.stringify(from[k])); // a new physical model starts from the logical model: it does not inherit the denormalization or the model properties
  if (opts.target && opts.target !== e.target) { setPlatform(e, opts.target); delete e.typemap; } // a datatype map belongs to one platform
  if (opts.platform) setPlatform(e, e.target, opts.platform, opts.version, opts.mapping);
  if (opts.catalog !== undefined) { if (opts.catalog) e.catalog = String(opts.catalog); else delete e.catalog; }
  if (opts.sfx !== undefined) { if (opts.sfx) e.sfx = String(opts.sfx); else delete e.sfx; }
  M.physical.push(e); return e;
}
function delPhysical(M, id) { // never the last one
  if (!M.physical || M.physical.length < 2) return false;
  const was = M.pm === id; M.physical = M.physical.filter(x => x.id !== id);
  if (was) activatePhysical(M, M.physical[0].id);
  return true;
}
// A copy of the model with physical model `id` active (to write its DDL without touching the original).
// ---- independent ("owned") physical models. A physical model p normally DERIVES its tables from the logical model (settings + Denormalization Mappings, ddl.js physicalSchema).
// Make Independent freezes what it derives into p.owned = {v, entities, rels, counters:{e,r}, sc?, views?, vr?, diagrams?, draw?, bdo?}: model-shaped lists with their OWN ids (each object also has
// sourceId: the logical id it came from, or null), literal numbers (no, r.no) and constraint names (pkn, cname), and their own counters. From then on the logical model's edits do not reach it and
// M.dn is not applied to it. The accessor (ddl.js physicalSchema / physicalModel, physicalView, activeView) hands readers the owned lists in place of the derived ones, so no reader branches.
// What is not in p.owned stays shared with the logical model, as it is for a derived physical model (domains, glossary, dictionary, schemas, users, procedures ...). Concepts, lineage and data flows name
// logical entities by id and are the logical model's: an owned model leaves them out. owned is NOT in PHYS_KEYS: it belongs to the entry, never to M.
// POLICY (stage 3), what an independent model holds and who edits it: OWN_PARTS (subtype clusters, views, view relationships, sub models, drawing objects, business data objects) are COPIED when it is made independent, get their own
// ids where they name tables, and are edited IN the independent model (a sub model made on its diagram belongs to it); the logical model's own are never touched. OWN_LOGICAL (concepts, concept relationships, data flows
// and data movements) name logical entities and stay the logical model's: an independent model leaves them out, and nothing in it can create one. Domains, glossary, dictionary, schemas and every other shared list stay
// shared by reference, as for a derived model; procedures, triggers, users and roles name tables by id, so they are not offered while an independent model is on screen. Compare and Merge is the only bridge.
const OWN_PARTS = ['sc', 'views', 'vr', 'diagrams', 'draw', 'bdo'], OWN_LOGICAL = ['concepts', 'crels', 'flows', 'dflows'], OWN_MAX = { entities: 20000, rels: 50000, columns: 200000, parts: 50000 };
function withOwned(X, entry) { // X: a model whose active physical model is `entry`; X itself when that is not independent. The result shares the owned lists: readers must not change it.
  if (MOUNTS.has(X)) return { ...X }; // (a working model already holds the owned lists: readers get a plain copy of it, so no clone of it is mistaken for the file's model)
  const o = entry && entry.owned; if (!o) return X;
  const Y = { ...X, e: o.entities, r: o.rels, seq: { ...o.counters }, physical: (X.physical || []).map(({ owned, ...q }) => q) };
  for (const k of OWN_PARTS) if (o[k]) Y[k] = o[k]; else delete Y[k];
  for (const k of OWN_LOGICAL) delete Y[k];
  delete Y.dn; // applied once, when it was made independent
  delete Y.udm; // the mappings join objects of the file, not of one physical model
  return Y;
}
const activeView = M => withOwned(M, (M.physical || []).find(x => x.id === M.pm)); // the physical model the settings on M describe, as its readers see it
// ---- EDITING an independent physical model (stage 3). THE write side: ONE place turns "the model the user edits" into the owned lists and back, so no editor branches on derived vs owned.
// mountOwned(root) returns a WORKING model Y: the file's model with the active independent physical model's lists in place of the logical ones (Y.e, Y.r, Y.seq, its sub models, views, shapes ...),
// everything else shared with the root (settings, domains, glossary ... and Y.physical itself). Every editor, validate, syncFks, numberObjects, commit run on Y exactly as on a logical model, so they
// are scoped to the owned model by construction: the logical lists, the concepts and the other physical models are not in Y. rootOf(Y) writes Y's replaced parts back (the lists themselves are
// shared, so edits in place are already there) and returns the file's model: that is what is saved, snapshotted for undo, and sent to the main process. JSON.stringify(Y) is the root as well, so
// a clone of the working model that is assigned back is the file's model again (the app mounts it again on its next commit). The counters (owned.counters) are Y.seq: new numbers come from them.
const MOUNTS = new WeakMap(), FOLD_SKIP = new Set(['e', 'r', 'seq', 'dn', ...OWN_PARTS, ...OWN_LOGICAL]); // (the keys a working model holds in its own way; the rest are plain keys of the file's model)
function mountOwned(root) { // null when the active physical model is not independent
  const entry = (root.physical || []).find(x => x.id === root.pm), o = entry && entry.owned; if (!o) return null;
  const Y = { ...root, e: o.entities, r: o.rels, seq: { ...o.counters } };
  for (const k of OWN_PARTS) if (o[k]) Y[k] = o[k]; else delete Y[k];
  for (const k of OWN_LOGICAL) delete Y[k];
  delete Y.dn; MOUNTS.set(Y, { root, id: entry.id });
  Object.defineProperty(Y, 'toJSON', { value: () => rootOf(Y), enumerable: false });
  return Y;
}
// What AI Assistant reads. An independent table has no marking of its own to edit: it takes the marking of the logical table it, or one of its columns, was made from.
const aiMarked = s => !!s && (['confidential', 'restricted'].includes(s.cls) || s.pii === true || (s.law || []).length > 0);
function aiView(M, holdLegacy = false) {
  const m = MOUNTS.get(M); if (!m) return M;
  const sec = new Map(m.root.e.filter(e => aiMarked(e.sec)).flatMap(e => [e, ...e.a].map(o => [o.id, e.sec])));
  const cols = new Map(m.root.e.flatMap(e => e.a.map(a => [a.id, a])));
  const origins = o => [o.sourceId, o.aiFrom].filter(Boolean);
  // A plain column that was a foreign key to a marked key is held back by itself, as the foreign key was: recorded (aiKey), or still a foreign key in the logical model.
  const keys = a => [].concat(a.aiKey || [], ...origins(a).map(x => (cols.has(x) ? [...fkKeys(cols, cols.get(x), k => [k.id])] : [])));
  // Old independent tables without proven origins stay in when the file has marks, or when Compare will copy them beyond this lineage.
  const old = (holdLegacy || sec.size) && !(m.root.physical.find(p => p.id === m.id) || {}).aiOrigins;
  const unknown = e => old && (e.a.length ? !e.a.every(a => origins(a).some(x => cols.has(x))) : !origins(e).some(x => m.root.e.some(l => l.id === x)));
  // The key of a table held back as unknown stays in with it: a plain copy of that key is hidden as a marked one is.
  const held = aiHeldCols(M.e.map(e => (unknown(e) ? { ...e, aiUnknown: true } : e)));
  const hide = a => {
    const { aiKey, ...c } = a; // independent origins are resolved here, not against the projected physical tables
    return !a.fk && keys(a).some(x => sec.has(x) || held.has(x)) ? { ...c, aiHide: true } : aiKey ? c : a;
  };
  const Y = { ...M, e: M.e.map(e => { const id = [e, ...e.a].flatMap(origins).find(x => sec.has(x)); return { ...e, a: e.a.map(hide), ...(id ? { sec: sec.get(id) } : unknown(e) ? { aiUnknown: true } : {}) }; }),
    physical: M.physical.map(({ owned, ...q }) => q) }; // a plain copy that still holds the owned lists does not validate, so MCP would refuse it
  delete Y.udm;
  return Y;
}
// Compare copies across lineages. Resolve holdback before source IDs and FK links are lost.
function aiCopyHoldback(M) {
  const V = aiView(M, true), tables = new Set(), columns = new Set(), dependents = new Map();
  for (const e of V.e) {
    if (e.aiUnknown || aiMarked(e.sec)) tables.add(e.id);
    for (const a of e.a) {
      if (tables.has(e.id) || a.aiHide) columns.add(a.id);
      for (const id of [...(a.aiKey || []), ...fkLinks(a).map(l => l.ref)]) {
        if (!dependents.has(id)) dependents.set(id, []);
        dependents.get(id).push(a.id);
      }
    }
  }
  for (const id of columns) for (const child of dependents.get(id) || []) columns.add(child);
  return { tables, columns };
}
const isMounted = M => MOUNTS.has(M);
const mountedId = M => (MOUNTS.get(M) || {}).id; // the physical model a working model holds
function rootOf(M) { // the file's model: M itself unless it is a working model, whose replaced parts are written back first (idempotent)
  const m = MOUNTS.get(M); if (!m) return M;
  const root = m.root;
  for (const k of Object.keys(M)) if (!FOLD_SKIP.has(k) && root[k] !== M[k]) root[k] = M[k]; // (scalars the editors replaced, e.g. M.name, M.target, M.physical)
  for (const k of Object.keys(root)) if (!FOLD_SKIP.has(k) && !(k in M)) delete root[k]; // (and keys they removed)
  const entry = (root.physical || []).find(x => x.id === m.id), o = entry && entry.owned; if (!o) return root; // (the Physical Models dialog may have deleted it)
  o.entities = M.e; o.rels = M.r;
  o.counters = { e: 0, r: 0, ...Object.fromEntries(Object.entries(M.seq || {}).filter(([, v]) => Number.isInteger(v) && v >= 0 && v < 1e9)) };
  for (const k of OWN_PARTS) if (Array.isArray(M[k]) && M[k].length) o[k] = M[k]; else delete o[k];
  return root;
}
// What a newly made object lacks: it exists only in this physical model, so its source is null (an unset one would read as unknown). Run before a snapshot (commit) and after an edit (ownedEdit).
function ownedSources(Y) {
  const nul = o => { if (o.sourceId === undefined) o.sourceId = null; };
  for (const e of Y.e) { nul(e); e.a.forEach(nul); }
  Y.r.forEach(nul); (Y.views || []).forEach(nul);
}
const isOwned = M => MOUNTS.has(M) || !!((M.physical || []).find(x => x.id === M.pm) || {}).owned;
// A copy of the model with physical model `id` active (to write its DDL without touching the original).
function physicalView(M, id) {
  const list = M.physical || [], X = JSON.parse(JSON.stringify(M, function (k, v) { return k === 'owned' && list.includes(this) ? undefined : v; })); // (the other models' frozen lists are not copied)
  activatePhysical(X, id); return withOwned(X, list.find(p => p.id === id));
}
// Check an entry's owned lists with the checks a logical model gets (validate), plus what only an independent model has: its own ids (never the logical model's), a source for each object, counters.
function ownedProblem(M, only) { // only: the id of the one physical model to check (commit checks the one being edited), else every independent one
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), idOk = s => typeof s === 'string' && /^[\w-]{1,64}$/.test(s);
  const logical = new Set([...M.e.flatMap(e => [e.id, ...e.a.map(a => a.id), ...(e.idx || []).map(i => i.id), ...(e.ak || []).map(k => k.id)]), ...M.r.map(r => r.id), ...(M.views || []).map(v => v.id), ...(M.sc || []).map(c => c.id), ...(M.vr || []).map(v => v.id)]);
  for (const p of M.physical || []) {
    const o = p.owned; if (o === undefined || (only !== undefined && p.id !== only)) continue;
    const w = `physical model ${p.n}: `;
    if (!isObj(o) || o.v !== 1 || !Array.isArray(o.entities) || !Array.isArray(o.rels) || !isObj(o.counters) || !['e', 'r'].every(k => Number.isInteger(o.counters[k]) && o.counters[k] >= 0 && o.counters[k] < 1e9)) return w + 'bad independent model';
    if (Object.keys(o).some(k => !['v', 'entities', 'rels', 'counters', ...OWN_PARTS].includes(k)) || OWN_PARTS.some(k => o[k] !== undefined && (!Array.isArray(o[k]) || o[k].length > OWN_MAX.parts))) return w + 'unknown part of an independent model';
    if (o.entities.length > OWN_MAX.entities || o.rels.length > OWN_MAX.rels || o.entities.reduce((n, e) => n + (isObj(e) && Array.isArray(e.a) ? e.a.length : 0), 0) > OWN_MAX.columns) return w + 'independent model is too large';
    const seen = new Set(), twice = id => { if (seen.has(id)) return true; seen.add(id); return false; };
    for (const e of o.entities) { if (!isObj(e) || !Array.isArray(e.a) || (e.idx !== undefined && !Array.isArray(e.idx)) || (e.ak !== undefined && !Array.isArray(e.ak))) return w + 'bad table'; if (twice(e.id)) return w + 'duplicate id ' + e.id; for (const a of e.a) if (!isObj(a) || twice(a.id)) return w + 'duplicate id'; for (const i of [...(e.idx || []), ...(e.ak || [])]) if (!isObj(i) || twice(i.id)) return w + 'duplicate id'; }
    for (const x of [...o.rels, ...(o.sc || []), ...(o.views || []), ...(o.vr || [])]) if (!isObj(x) || twice(x.id)) return w + 'duplicate id'; // (subject areas and drawing objects keep their ids: they are not tables)
    for (const id of seen) if (logical.has(id)) return w + 'an object reuses the logical model\'s id ' + id; // independent means its own identity
    if (!o.entities.every(e => e.pkn === undefined || (typeof e.pkn === 'string' && e.pkn.length <= 200 && !CONTROL.test(e.pkn)))) return w + 'bad constraint name'; // (a primary key name is written into scripts: no editor sets it, a file can)
    const src = x => x.sourceId === undefined || x.sourceId === null || idOk(x.sourceId);
    if (![...o.entities, ...o.entities.flatMap(e => e.a), ...o.rels, ...(o.views || [])].every(src)) return w + 'bad source id';
    const Y = withOwned({ ...M, pm: p.id }, p); delete Y.pm; delete Y.physical;
    const err = validate(Y); if (err) return w + err;
  }
  return null;
}


// ---- sub models (subject areas): a named subset of the model with its own layout. Every member keeps its definition in the main model.
// The ids of everything directly related (by a relationship) to `ids`.
function relatedOf(M, ids) {
  const set = new Set(ids), out = new Set();
  for (const r of M.r) { if (set.has(r.p) && !set.has(r.c)) out.add(r.c); if (set.has(r.c) && !set.has(r.p)) out.add(r.p); }
  for (const r of M.crels || []) { if (set.has(r.a) && !set.has(r.b)) out.add(r.b); if (set.has(r.b) && !set.has(r.a)) out.add(r.a); } // (concept ids)
  return [...out];
}
// What a sub model nested in `id` may hold: null = anything in the model, else a Set of ids. The parent's own objects, or, when the parent ticks Inherit Objects Added to Nested Submodels (d.inh),
// whatever the parent itself may hold (a nested sub model made under it can then hold objects the parent lacks, and the parent gains them).
function submodelScope(M, id) {
  const d = (M.diagrams || []).find(x => x.id === id); if (!d) return null;
  return d.inh ? (d.par ? submodelScope(M, d.par) : null) : new Set(d.objs.map(o => o.id));
}
// A sub model holding `ids` (entities and views), placed where they are in the main diagram. Returns it. par: the sub model it is nested in (nested ones hold only what their parent holds, unless the parent inherits); absent = at the root.
function createSubmodel(M, name, ids, par) {
  const d = { id: uid(), n: String(name), objs: [] };
  if (par && (M.diagrams || []).some(x => x.id === par)) d.par = par;
  (M.diagrams = M.diagrams || []).push(d);
  setSubmodelMembers(M, d.id, ids);
  return d;
}
// The ids of the sub models nested (at any depth) in `id`, and the whole list parents-first with each one's depth (the Explorer draws it indented).
const submodelKids = (M, id) => { const out = []; for (const d of M.diagrams || []) if (d.par === id) out.push(d.id, ...submodelKids(M, d.id)); return out; };
const submodelTree = (M, par, depth = 0) => (M.diagrams || []).filter(d => (d.par || undefined) === par).flatMap(d => [{ d, depth }, ...submodelTree(M, d.id, depth + 1)]);
// Delete a sub model with the ones nested in it (the objects stay in the model); returns how many sub models went.
function delSubmodel(M, id) { const gone = new Set([id, ...submodelKids(M, id)]); M.diagrams = (M.diagrams || []).filter(d => !gone.has(d.id)); return gone.size; }
// Make the sub model hold exactly `ids` (members already there keep their positions; new ones take their place in the main diagram). A nested one holds only what its parent may (submodelScope).
// opts.near (Place New Objects Near Existing Objects): the new members of a sub model that already has members stack in a column under them, at the x of the lowest one, instead of keeping their main-diagram
// offsets; opts.h(id) is a member's drawn height. The gap is 24 px.
// A parent that ticks Inherit Objects Added to Nested Submodels gains the members it lacks (and so up the chain while each ancestor inherits).
function setSubmodelMembers(M, id, ids, opts = {}) {
  const d = (M.diagrams || []).find(x => x.id === id); if (!d) return null;
  const scope = d.par ? submodelScope(M, d.par) : null, mainPos = i => { const src = ent(M, i) || (M.views || []).find(v => v.id === i) || conOf(M, i); return src ? { id: i, x: src.x, y: src.y } : null; };
  const have = new Map(d.objs.map(o => [o.id, o])), next = [], fresh = [];
  for (const i of ids) { if (scope && !scope.has(i)) continue; const o = have.get(i) || mainPos(i); if (o && !next.some(n => n.id === i)) { next.push(o); if (!have.has(i)) fresh.push(o); } }
  const kept = next.filter(o => have.has(o.id)), h = opts.h || (() => 100);
  if (opts.near && kept.length && fresh.length) {
    const low = kept.reduce((a, o) => (o.y > a.y ? o : a)); let y = Math.max(...kept.map(o => o.y + h(o.id))) + 24;
    for (const o of fresh) { o.x = low.x; o.y = y; y += h(o.id) + 24; }
  }
  d.objs = next; const keep = new Set(next.map(o => o.id));
  for (const k of submodelKids(M, id)) { const x = M.diagrams.find(y => y.id === k); x.objs = x.objs.filter(o => keep.has(o.id)); } // a nested sub model cannot hold what its parent no longer does
  for (let p = d.par && M.diagrams.find(x => x.id === d.par); p && p.inh; p = p.par && M.diagrams.find(x => x.id === p.par)) for (const o of next) if (!p.objs.some(q => q.id === o.id)) { const m = mainPos(o.id); if (m) p.objs.push(m); }
  return d;
}


// ---- copy / cut / paste of entities (clean copies with new ids; relationships between the copied entities come along) ----
// A foreign key to an entity that is NOT copied becomes an ordinary column of the same type. Domains travel with the copy (matched by name when the target has one).
// The business term a column names. A column linked by id (a.gi) follows its term when the term is renamed; otherwise the text a.gt stands. The column's own
// spelling is kept while it still names its term (source metadata may spell a term "Party Id" where the glossary has "Party ID"). -> a => text ('' for none)
function termText(M) {
  const byId = new Map((M.glossary || []).map(t => [t.id, t.term]));
  return a => { const g = a.gi && byId.get(a.gi); return g ? (a.gt && String(a.gt).trim().toLowerCase() === String(g).trim().toLowerCase() ? a.gt : g) : a.gt || ''; };
}
function copyEntities(M, ids) {
  const set = new Set(ids), es = M.e.filter(e => set.has(e.id)), rs = M.r.filter(r => set.has(r.p) && set.has(r.c)), keepRel = new Set(rs.map(r => r.id));
  const out = { app: 'archos-datalabs', ents: [], rels: JSON.parse(JSON.stringify(rs)), domains: [] }, doms = new Set();
  const scs = (M.sc || []).filter(c => rs.some(r => r.sc === c.id)); if (scs.length) out.sc = JSON.parse(JSON.stringify(scs)); // the clusters of the copied subtype links
  if (!MOUNTS.has(M) || !(M.physical.find(p => p.id === mountedId(M)) || {}).aiOrigins) out.untraced = true;
  // What AI Assistant holds back here travels with the copy: another project cannot look it up by id.
  const V = aiView(M), seen = new Map(V.e.map(e => [e.id, e])), secret = new Set([...(MOUNTS.get(M)?.root || M).e.filter(e => aiMarked(e.sec)), ...V.e.filter(e => e.aiUnknown)].flatMap(e => e.a.map(a => a.id)));
  const cols = new Map(M.e.flatMap(x => x.a.map(a => [a.id, a]))), held = aiHeldCols(V.e);
  for (const e of es) {
    const c = JSON.parse(JSON.stringify(e)), v = seen.get(e.id), hidden = new Set(v.a.filter(a => a.aiHide).map(a => a.id)); delete c.lock;
    if (aiMarked(v.sec)) c.sec = JSON.parse(JSON.stringify(v.sec));
    if (v.aiUnknown) c.aiUnknown = true;
    for (const a of c.a) {
      if (a.fk && !fkLinks(a).every(l => keepRel.has(l.rel))) { const src = cols.get(a.id), k = aiKeysOf(cols, a); if (k.length) a.aiKey = k; a.t = type(M, src); const pt = typeSrc(M, src).pt; if (pt) a.pt = { ...pt }; delete a.fk; }
      if (!a.fk && (a.aiKey || []).some(x => held.has(x))) a.aiHide = true; // (the paste target may know the columns between: they do not make it traced)
      if (hidden.has(a.id) || (!a.fk && (a.aiKey || []).some(x => secret.has(x)))) a.aiHeld = true;
      if (a.dom) doms.add(a.dom);
    }
    out.ents.push(c);
  }
  out.domains = (M.domains || []).filter(d => doms.has(d.id)).map(d => JSON.parse(JSON.stringify(d)));
  return out;
}
// Adds the copy to M. dx/dy move it. Returns the new entity ids. Names that exist get _1, _2 ... (the next free) so nothing collides.
function pasteEntities(M, clip, dx = 40, dy = 40) {
  if (!clip || !Array.isArray(clip.ents)) return [];
  const emap = new Map(), amap = new Map(), rmap = new Map(), dmap = new Map(), have = new Set(M.e.map(e => e.n.toLowerCase())), copy = JSON.parse(JSON.stringify(clip));
  for (const d of copy.domains || []) { const same = (M.domains || []).find(x => x.n === d.n); if (same) dmap.set(d.id, same.id); else { const id = uid(); dmap.set(d.id, id); (M.domains = M.domains || []).push({ ...d, id }); } }
  for (const e of copy.ents) { emap.set(e.id, uid()); for (const a of e.a) amap.set(a.id, uid()); }
  for (const r of copy.rels || []) rmap.set(r.id, uid());
  const made = [];
  if (copy.untraced && copy.ents.length) aiUntrace(M);
  const known = new Set((MOUNTS.get(M)?.root || M).e.filter(e => !e.aiUnknown).flatMap(e => e.a.map(a => a.id)));
  for (const e of copy.ents) {
    const was = e.n; let n = was, k = 1; while (have.has(n.toLowerCase())) n = `${was}_${k++}`; // A pasted copy is named <Name>_<n>, the next free n (a name that is free, e.g. after Cut, is kept)
    have.add(n.toLowerCase()); if (n !== was) delete e.pn;
    // A renamed copy's key names take the copy's suffix (PK1 -> PK1_1, AK_pa -> AK_pa_1); a key name must be unique in the model. The copy keeps a stable PK name instead of a new PK<n>.
    const sfx = n !== was ? n.slice(was.length) : '';
    if (sfx && e.a.some(a => a.pk)) e.pkn = (e.pkn || 'PK' + e.no) + sfx;
    if (sfx) for (const k2 of ['idx', 'ak']) for (const x of e[k2] || []) { x.n += sfx; delete x.pn; }
    delete e.no; // a pasted entity gets its own constraint number
    delete e.sourceId; for (const a of e.a) { if (a.sourceId) a.aiFrom = a.aiFrom || a.sourceId; delete a.sourceId; delete a.dsave; delete a.rnm; if (a.aiHeld && ![a.aiFrom, ...(a.aiKey || [])].some(x => known.has(x))) a.aiHide = true; delete a.aiHeld; } for (const k2 of ['idx', 'ak']) for (const x of e[k2] || []) delete x.sourceId; // (a copy made in an independent physical model exists only there: it is not made from the logical table its original was)
    e.n = n; e.id = emap.get(e.id); e.x = Math.round(e.x + dx); e.y = Math.round(e.y + dy);
    for (const a of e.a) {
      a.id = amap.get(a.id); if (a.fk) { const mp = l => ({ ...l, rel: rmap.get(l.rel), ref: amap.get(l.ref) }); setLinks(a, fkLinks(a).map(mp)); } if (a.dom) { if (dmap.has(a.dom)) a.dom = dmap.get(a.dom); else delete a.dom; }
    }
    for (const k2 of ['idx', 'ak', 'ck', 'gr']) if (e[k2]) e[k2] = e[k2].map(x => ({ ...x, id: uid(), ...(x.cols ? { cols: x.cols.map(c => amap.get(c)).filter(Boolean) } : {}) })).filter(x => !x.cols || x.cols.length || k2 === 'idx');
    if (e.st) for (const k2 of ['part', 'clu']) if (e.st[k2]) { e.st[k2] = e.st[k2].map(c => amap.get(c)).filter(Boolean); if (!e.st[k2].length) delete e.st[k2]; }
    if (e.st && e.st.pt && e.st.pt.cols) { e.st.pt.cols = e.st.pt.cols.map(c => amap.get(c)).filter(Boolean); if (!e.st.pt.cols.length) delete e.st.pt.cols; }
    if (e.att) e.att = Object.fromEntries(Object.entries(e.att).filter(([k2]) => (M.attach || []).some(d => d.id === k2)));
    M.e.push(e); made.push(e.id);
  }
  const smap = new Map(); for (const c of copy.sc || []) { const id = uid(); smap.set(c.id, id); const nc = { ...c, id, p: emap.get(c.p) }; if (c.disc) { if (amap.get(c.disc)) nc.disc = amap.get(c.disc); else delete nc.disc; } (M.sc = M.sc || []).push(nc); }
  for (const r of copy.rels || []) { const nr = { ...r, id: rmap.get(r.id), p: emap.get(r.p), c: emap.get(r.c) }; delete nr.no; delete nr.sourceId; if (r.sc) nr.sc = smap.get(r.sc); M.r.push(nr); }
  return made;
}

// ---- conceptual level -------------------------------------------------------------------------------------------------------------------
// M.concepts = [{id, n, d?, x, y, e?}]   a concept: a subject of the business. e = the logical entity it is linked to (a concept without one is
//                                        a placeholder that "Create logical entities" turns into an entity).
// M.crels    = [{id, a, b, card, v1?, v2?, sub?, r?}]   a relationship between two concepts; a is the "one" side, v1 reads a -> b and v2 b -> a;
//                                        r = the logical relationship it is linked to.
// A LINKED concept has no facts of its own: its name and description are the entity's (syncConcepts copies them over), so one edit changes both.
const conOf = (M, id) => (M.concepts || []).find(c => c.id === id);
const crelOf = (M, id) => (M.crels || []).find(c => c.id === id);
// Make the conceptual level agree with the logical one: linked names and descriptions follow the entity, a link to something deleted is dropped,
// and a relationship between concepts that no longer exist goes. Returns how many things changed. Call after every edit (commit does).
function syncConcepts(M) {
  if (!M.concepts && !M.crels) return 0;
  let n = 0;
  for (const c of M.concepts || []) if (c.e !== undefined) {
    const e = ent(M, c.e);
    if (!e) { delete c.e; n++; continue; }
    if (c.n !== e.n) { c.n = e.n; n++; }
    if ((c.d || '') !== (e.d || '')) { if (e.d) c.d = e.d; else delete c.d; n++; }
  }
  const have = new Set((M.concepts || []).map(c => c.id));
  const kept = (M.crels || []).filter(r => have.has(r.a) && have.has(r.b)); n += (M.crels || []).length - kept.length; M.crels = kept;
  for (const r of M.crels) if (r.r !== undefined) { // a linked relationship shares its verb phrases with the logical one
    const rr = M.r.find(x => x.id === r.r);
    if (!rr) { delete r.r; n++; continue; }
    for (const [k, lk] of [['v1', 'vp'], ['v2', 'vc']]) if ((r[k] || '') !== (rr[lk] || '')) { if (rr[lk]) r[k] = rr[lk]; else delete r[k]; n++; }
  }
  if (M.concepts && !M.concepts.length) delete M.concepts;
  if (M.crels && !M.crels.length) delete M.crels;
  return n;
}
const conSpot = M => { const k = (M.concepts || []).length; return { x: 80 + 240 * (k % 4), y: 60 + 150 * Math.floor(k / 4) }; };
function addConcept(M, name, o = {}) {
  const c = { id: uid(), n: String(name), ...conSpot(M) };
  if (Number.isFinite(o.x)) c.x = o.x; if (Number.isFinite(o.y)) c.y = o.y; if (o.d) c.d = String(o.d);
  (M.concepts = M.concepts || []).push(c);
  return c;
}
// null when an end does not exist (both ends may be the same concept: a recursive relationship)
function addCrel(M, a, b, o = {}) {
  if (!conOf(M, a) || !conOf(M, b)) return null;
  const r = { id: uid(), a, b, card: ['1:N', '1:1', 'N:M'].includes(o.card) ? o.card : '1:N' };
  if (o.v1) r.v1 = String(o.v1); if (o.v2) r.v2 = String(o.v2); if (o.sub) r.sub = o.sub;
  (M.crels = M.crels || []).push(r);
  return r;
}
function delCrel(M, id) { M.crels = (M.crels || []).filter(r => r.id !== id); if (!M.crels.length) delete M.crels; }
function delConcept(M, id) { M.concepts = (M.concepts || []).filter(c => c.id !== id); leaveDiagrams(M, id); syncConcepts(M); }
// A concept for every logical entity that has none, and a concept relationship for every logical relationship between linked concepts that has none.
function genConcepts(M) {
  M.concepts = M.concepts || []; M.crels = M.crels || [];
  const byE = new Map(M.concepts.filter(c => c.e).map(c => [c.e, c]));
  let nc = 0, nr = 0;
  for (const e of M.e) if (!byE.has(e.id)) {
    const c = { id: uid(), n: e.n, x: e.x, y: e.y, e: e.id }; if (e.d) c.d = e.d; M.concepts.push(c); byE.set(e.id, c); nc++;
    for (const dg of M.diagrams || []) { const o = dg.objs.find(x => x.id === e.id); if (o) dg.objs.push({ id: c.id, x: o.x, y: o.y }); } // the concept appears wherever its entity does
  }
  const linked = new Set(M.crels.map(r => r.r).filter(Boolean));
  for (const r of M.r) if (!linked.has(r.id) && byE.has(r.p) && byE.has(r.c)) {
    const cr = { id: uid(), a: byE.get(r.p).id, b: byE.get(r.c).id, card: r.card || '1:N', r: r.id }; if (r.sc) cr.sub = clusterOf(M, r.sc).mem; if (r.vp) cr.v1 = r.vp; if (r.vc) cr.v2 = r.vc; M.crels.push(cr); nr++;
  }
  if (!M.concepts.length) delete M.concepts; if (!M.crels.length) delete M.crels;
  return { concepts: nc, rels: nr };
}
// The other direction: a logical entity (with an "id" key) for every concept that has none, then a logical relationship for every concept
// relationship that has none. skipped = relationships the logical level cannot hold (the parent needs a key; many-to-many cannot join a thing to itself).
function realizeConcept(M, c) { // the logical entity for one concept (null if it already has one)
  if (c.e !== undefined) return null;
  const e = { id: uid(), n: c.n, x: c.x, y: c.y, a: [{ id: uid(), n: 'id', t: 'INTEGER', pk: true, ai: true }] }; if (c.d) e.d = c.d;
  M.e.push(e); c.e = e.id;
  return e;
}
function realizeRel(M, r) { // the logical relationship for one concept relationship whose ends are both linked (null if it cannot be made)
  const a = conOf(M, r.a), b = conOf(M, r.b);
  if (r.r !== undefined || a.e === undefined || b.e === undefined) return null;
  const rel = addRel(M, a.e, b.e, r.sub ? { card: '1:1', ident: true, sub: r.sub } : { card: r.card });
  if (rel) { r.r = rel.id; if (r.v1) rel.vp = r.v1; if (r.v2) rel.vc = r.v2; }
  return rel;
}
function realize(M) {
  let ne = 0, nr = 0; const skipped = [];
  for (const c of M.concepts || []) if (realizeConcept(M, c)) ne++;
  for (const r of M.crels || []) if (r.r === undefined) { if (realizeRel(M, r)) nr++; else skipped.push(`${conOf(M, r.a).n} → ${conOf(M, r.b).n}`); }
  return { entities: ne, rels: nr, skipped };
}


// ---- namespaces and metadata. M.catalog (a Databricks catalog / Snowflake database), M.schemas [{n, d?, tags?}], and on entities: sc (schema), sub (subdomain),
// cls (master / transactional / reference ...), steward, tags {key: value}; on columns: gt (business glossary term), rx (value pattern), ref (standards it
// follows), steward, tags. Text only ever reaches SQL as an escaped literal or a quoted name; nothing here is raw SQL.
function tagProblem(t, what) {
  if (t === undefined) return null;
  if (!t || typeof t !== 'object' || Array.isArray(t) || Object.keys(t).length > 200) return `${what}: tags are not a key/value list`;
  for (const [k, v] of Object.entries(t)) if (!k || k.length > 100 || CONTROL.test(k) || typeof v !== 'string' || v.length > 500 || CONTROL.test(v)) return `${what}: a tag is not valid (keys up to 100 characters, values up to 500, no control characters)`;
  return null;
}

// Entity extras (the Entity Editor's tabs): e.ak alternate keys [{id,n,cols:[attrId]}], e.ck check constraints [{id,n,x}] (n may be empty: an unnamed CHECK; x: a raw SQL condition, scanned by rawProblems),
// e.lo logical only (not in the DDL), e.po Physical Only (a physical table with no logical entity; the DDL still writes it), e.dng Do Not Generate (physical: no CREATE TABLE, and no foreign key pointing at it), e.gr grants [{id,to,priv:[...]}], e.sec {cls,pii,law}, e.att {attachmentId: value} with M.attach [{id,n,t,opts?,d?}],
// e.ns naming style, e.cx {all,idx,fk} left out of Compare and Merge, e.st storage {ts,part:[attrId],clu:[attrId]}, e.cap {rows,grow,per}, e.pre / e.post hand-written SQL.
// PRIVS: ALTER and INDEX are Oracle's. PRINCIPAL: a database user, role or login name: letters, digits and _ $ # @ . - (a space only inside).
const PRIVS = ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'REFERENCES', 'ALTER', 'INDEX'], PRINCIPAL = /^[\p{L}\p{N}_$#@.-](?:[\p{L}\p{N}_$#@. -]{0,126}[\p{L}\p{N}_$#@.-])?$/u, SEC_CLASSES = ['public', 'internal', 'confidential', 'restricted'], ATT_TYPES = ['text', 'number', 'date', 'list', 'url'];
const CAP_PER = ['day', 'week', 'month', 'quarter', 'year']; // Data Growth: per Day | Week | Month | Quarter (year kept: older models)
// One Permissions row {id, to, k?, priv, rv?} of an entity or a view: a user / role name and the privileges it is granted or revoked.
const grantOk = g => { const isObj = o => o && typeof o === 'object' && !Array.isArray(o); return isObj(g) && typeof g.to === 'string' && g.to.length > 0 && g.to.length <= 128 && !CONTROL.test(g.to) && PRINCIPAL.test(g.to) && Array.isArray(g.priv) && g.priv.every(x => PRIVS.includes(x)) && new Set(g.priv).size === g.priv.length && (g.rv === undefined || (Array.isArray(g.rv) && g.rv.every(x => PRIVS.includes(x) && !g.priv.includes(x)) && new Set(g.rv).size === g.rv.length)) && g.priv.length + (g.rv || []).length > 0; };
// Oracle Table Editor > Storage and Partitions tabs. e.st.ora: org 'iot' (Index Organized; absent = Heap), cache, temp + onCommit 'preserve', compress, rowMove, nolog, the whole numbers pctFree ... freeGroups, par + parDeg/parInst, buf, ext.
// e.st.pt: ty (RANGE | HASH | LIST | COMPOSITE), cols (the partition keys), rows [{n, v, ts, nl}]. Stored, no effect on the script (only the tablespace is written, as before).
const ORA_STORE_NUMS = ['pctFree', 'pctUsed', 'iniTrans', 'maxTrans', 'parDeg', 'parInst', 'initExt', 'nextExt', 'pctInc', 'minExt', 'maxExt', 'freeLists', 'freeGroups'], ORA_STORE_FLAGS = ['cache', 'temp', 'compress', 'rowMove', 'nolog', 'par', 'ext'], ORA_PART_TYPES = ['RANGE', 'HASH', 'LIST', 'COMPOSITE'];
const oraStorageOk = o => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every(k => ORA_STORE_NUMS.includes(k) || ORA_STORE_FLAGS.includes(k) || ['org', 'onCommit', 'buf'].includes(k)) && ORA_STORE_NUMS.every(k => o[k] === undefined || (Number.isInteger(o[k]) && o[k] >= 0 && o[k] <= 1e9)) && ORA_STORE_FLAGS.every(k => o[k] === undefined || o[k] === true) && (o.org === undefined || o.org === 'iot') && (o.onCommit === undefined || o.onCommit === 'preserve') && (o.buf === undefined || ['KEEP', 'RECYCLE', 'DEFAULT'].includes(o.buf));
const PART_NUMS = ['pctFree', 'pctUsed', 'iniTrans', 'maxTrans', 'initExt', 'nextExt', 'pctInc', 'minExt', 'maxExt', 'freeLists', 'freeGroups']; // (a partition's own Physical and Storage fields)
function entityExtraProblem(M, e) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), str = s => typeof s === 'string', idOk = s => str(s) && /^[\w-]{1,64}$/.test(s);
  const nm = (s, max = 128) => str(s) && s.length > 0 && s.length <= max && !CONTROL.test(s), w = `entity ${e.n}`, mine = new Set(e.a.map(a => a.id)), seen = new Set();
  const list = (k, ok) => { if (e[k] === undefined) return null; if (!Array.isArray(e[k]) || e[k].length > 500) return `${w}: bad ${k}`; for (const x of e[k]) { if (!isObj(x) || !idOk(x.id) || seen.has(x.id) || !ok(x)) return `${w}: bad ${k}`; seen.add(x.id); } return null; };
  const cols = c => Array.isArray(c) && c.length > 0 && c.length <= 64 && c.every(x => mine.has(x));
  const p = list('ak', k => nm(k.n, 128) && cols(k.cols)) || list('ck', k => str(k.n) && k.n.length <= 128 && !CONTROL.test(k.n) && str(k.x) && k.x.trim().length > 0)
    || list('gr', grantOk);
  if (p) return p;
  for (const k of ['lo', 'po', 'dng']) if (e[k] !== undefined && typeof e[k] !== 'boolean') return `${w}: ${k} is not true/false`;
  { // per-entity colours and fonts (Entity/Attributes Colors and Fonts), a Comments list and a manual size (Resize handles)
    const cat = k => ENT_CATS.some(c => c[0] === k);
    for (const k of ['bg', 'ol']) if (e[k] !== undefined && !HEX6.test(e[k])) return `${w}: bad ${k === 'bg' ? 'background' : 'outline'} colour`;
    if (e.fc !== undefined && !(isObj(e.fc) && Object.entries(e.fc).every(([k, v]) => cat(k) && HEX6.test(v)))) return `${w}: bad text colours`;
    if (e.ff !== undefined && !(isObj(e.ff) && Object.entries(e.ff).every(([k, v]) => cat(k) && !fontsProblem({ en: v })))) return `${w}: bad fonts`;
    if (e.rs !== undefined && !(isObj(e.rs) && Object.entries(e.rs).every(([k, v]) => k.length <= 128 && isObj(v) && Object.keys(v).every(x => x === 'c' || x === 'f') && (v.c === undefined || HEX6.test(v.c)) && (v.f === undefined || (isObj(v.f) && !fontsProblem({ en: v.f })))))) return `${w}: bad row text settings`; // one row's own colour and font (Current Text Selection)
    if (!cmtOk(e.cmt)) return `${w}: bad comments`;
    if (e.sz !== undefined && !(isObj(e.sz) && Number.isInteger(e.sz.w) && e.sz.w >= 40 && e.sz.w <= 4000 && Number.isInteger(e.sz.h) && e.sz.h >= 30 && e.sz.h <= 8000 && Object.keys(e.sz).length === 2)) return `${w}: bad size`;
  }
  if (e.ns !== undefined && !['any', 'snake', 'camel', 'pascal'].includes(e.ns)) return `${w}: bad naming style`;
  if (e.sec !== undefined && !(isObj(e.sec) && (e.sec.cls === undefined || SEC_CLASSES.includes(e.sec.cls)) && (e.sec.pii === undefined || typeof e.sec.pii === 'boolean') && (e.sec.law === undefined || (Array.isArray(e.sec.law) && e.sec.law.length <= 20 && e.sec.law.every(x => nm(x, 100)))))) return `${w}: bad security information`;
  if (e.cx !== undefined && !(isObj(e.cx) && Object.entries(e.cx).every(([k, v]) => CX_ENT.includes(k) && typeof v === 'boolean'))) return `${w}: bad compare options`;
  if (e.st !== undefined) {
    const s = e.st; if (!isObj(s) || !Object.keys(s).every(k => ['ts', 'part', 'clu', 'ora', 'pt'].includes(k)) || (s.ts !== undefined && !(nm(s.ts) && /^[\w$.-]+$/.test(s.ts))) || ['part', 'clu'].some(k => s[k] !== undefined && !cols(s[k])) || (s.ora !== undefined && !oraStorageOk(s.ora)) || (s.pt !== undefined && !(isObj(s.pt) && Object.keys(s.pt).every(k => ['ty', 'cols', 'rows'].includes(k)) && ORA_PART_TYPES.includes(s.pt.ty) && (s.pt.cols === undefined || cols(s.pt.cols)) && (s.pt.rows === undefined || (Array.isArray(s.pt.rows) && s.pt.rows.length <= 500 && s.pt.rows.every(r => isObj(r) && Object.keys(r).every(k => ['n', 'v', 'ts', 'nl', 'buf', ...PART_NUMS].includes(k)) && ['n', 'v', 'ts'].every(k => r[k] === undefined || (str(r[k]) && r[k].length <= 200 && !CONTROL.test(r[k]))) && (r.nl === undefined || r.nl === true) && (r.buf === undefined || ['KEEP', 'RECYCLE', 'DEFAULT'].includes(r.buf)) && PART_NUMS.every(k => r[k] === undefined || (Number.isInteger(r[k]) && r[k] >= 0 && r[k] <= 1e9) || (k === 'maxExt' && r[k] === 'UNLIMITED')))))))) return `${w}: bad storage`;
  }
  if (e.cap !== undefined && !(isObj(e.cap) && ['rows', 'grow', 'max'].every(k => e.cap[k] === undefined || (Number.isFinite(e.cap[k]) && e.cap[k] >= 0 && e.cap[k] <= 1e15)) && (e.cap.per === undefined || CAP_PER.includes(e.cap.per)) && (e.cap.unit === undefined || ['percent', 'rows'].includes(e.cap.unit)) && (e.cap.dyn === undefined || typeof e.cap.dyn === 'boolean'))) return `${w}: bad capacity`;
  for (const k of ['pre', 'post']) if (e[k] !== undefined && (!str(e[k]) || e[k].length > 20000 || /\u0000/.test(e[k]))) return `${w}: bad ${k === 'pre' ? 'PreSQL' : 'PostSQL'}`;
  if (e.att !== undefined) {
    if (!isObj(e.att) || Object.keys(e.att).length > 200) return `${w}: bad custom properties`;
    const defs = new Map((M.attach || []).map(a => [a.id, a]));
    for (const [k, v] of Object.entries(e.att)) if (!defs.has(k) || !str(v) || v.length > 2000 || CONTROL.test(v)) return `${w}: bad custom property value`;
  }
  return null;
}
function attachProblem(M) {
  if (M.attach === undefined) return null;
  const seen = new Set();
  if (!Array.isArray(M.attach) || M.attach.length > 200) return 'bad custom properties';
  for (const a of M.attach) { if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !/^[\w-]{1,64}$/.test(a.id) || seen.has(a.id) || typeof a.n !== 'string' || !a.n || a.n.length > 100 || CONTROL.test(a.n) || !ATT_TYPES.includes(a.t) || (a.opts !== undefined && !(Array.isArray(a.opts) && a.opts.length <= 100 && a.opts.every(o => typeof o === 'string' && o.length <= 200 && !CONTROL.test(o)))) || (a.d !== undefined && (typeof a.d !== 'string' || a.d.length > 2000 || CONTROL.test(a.d)))) return 'bad custom property type'; seen.add(a.id); }
  return null;
}

// Business Data Objects (M.bdo [{id,n,d?,root?,ents:[entityId]}]: a named business object made of several entities, one of them the root) and
// procedures / triggers / functions (M.procs [{id,n,kind,e?,sc?,sql,d?}]: hand-written SQL, scanned like PreSQL).
const PROC_KINDS = ['procedure', 'function', 'trigger'];
function objectsProblem(M) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), str = s => typeof s === 'string', idOk = s => str(s) && /^[\w-]{1,64}$/.test(s), nm = (s, max) => str(s) && s.length > 0 && s.length <= max && !CONTROL.test(s);
  const text = s => s === undefined || (str(s) && s.length <= 5000 && !NOTE_BAD.test(s)), ids = new Set(M.e.map(e => e.id)), seen = new Set();
  if (M.bdo !== undefined) {
    if (!Array.isArray(M.bdo) || M.bdo.length > 2000) return 'bad entity groups';
    for (const b of M.bdo) {
      if (!isObj(b) || !idOk(b.id) || seen.has(b.id) || !nm(b.n, 200) || !text(b.d) || !Array.isArray(b.ents) || b.ents.length > 5000 || new Set(b.ents).size !== b.ents.length || !b.ents.every(x => ids.has(x)) || (b.root !== undefined && !b.ents.includes(b.root)) || (b.pn !== undefined && !nm(b.pn, 200)) || !text(b.note) || (b.x !== undefined && !(Number.isFinite(b.x) && Math.abs(b.x) <= 1e6)) || (b.y !== undefined && !(Number.isFinite(b.y) && Math.abs(b.y) <= 1e6))) return 'bad entity group';
      seen.add(b.id);
    }
  }
  if (M.procs !== undefined) {
    if (!Array.isArray(M.procs) || M.procs.length > 5000) return 'bad procedures and triggers';
    for (const p of M.procs) {
      if (!isObj(p) || !idOk(p.id) || seen.has(p.id) || !nm(p.n, 128) || !PROC_KINDS.includes(p.kind) || !text(p.d) || !str(p.sql) || p.sql.length > 20000 || /\u0000/.test(p.sql) || (p.e !== undefined && !ids.has(p.e)) || (p.sc !== undefined && !(nm(p.sc, 128) && !p.sc.includes('.')))) return `bad ${PROC_KINDS.includes(p && p.kind) ? p.kind : 'procedure'}`;
      seen.add(p.id);
    }
  }
  for (const [k, what, extra] of [['dbusers', 'user', ['login', 'pw', 'pwk', 'lock', 'expire', 'penc', 'dts', 'tts', 'prof', 'rl', 'def']], ['dbroles', 'role', ['pw', 'def']]]) {
    if (M[k] === undefined) continue;
    if (!Array.isArray(M[k]) || M[k].length > 2000) return `bad database ${what}s`;
    for (const u of M[k]) {
      if (!isObj(u) || !idOk(u.id) || seen.has(u.id) || !nm(u.n, 128) || !PRINCIPAL.test(u.n) || Object.keys(u).some(x => !['id', 'n', 'ni', ...extra].includes(x)) || (u.ni !== undefined && typeof u.ni !== 'boolean') || (u.login !== undefined && !(nm(u.login, 128) && PRINCIPAL.test(u.login))) || (u.pw !== undefined && !nm(u.pw, 128)) || (u.pwk !== undefined && !['external', 'global'].includes(u.pwk)) || ['lock', 'expire', 'penc'].some(f => u[f] !== undefined && u[f] !== true) || ['dts', 'tts', 'prof'].some(f => u[f] !== undefined && !(nm(u[f], 128) && PRINCIPAL.test(u[f]))) || (u.rl !== undefined && !(Array.isArray(u.rl) && u.rl.length <= 500 && u.rl.every(r => nm(r, 128) && PRINCIPAL.test(r)))) || (u.def !== undefined && !(typeof u.def === 'string' && u.def.length <= 10000))) return `bad database ${what}`; // rl: the roles given to the user, def: its definition text (User Wizard pages 1 and 4; neither is written to the script) // Oracle user options (on the User Wizard: Password / Externally / Globally, Account Locked, Password Encrypted, Password Expired, Default and Temporary Tablespace, Profile)
      seen.add(u.id);
    }
  }
  const pn = [...(M.dbusers || []), ...(M.dbroles || [])].map(u => u.n.toLowerCase()); if (new Set(pn).size !== pn.length) return 'two database users or roles have the same name';
  return null;
}
// Diagram objects (diagram-objects.js): M.draw [{id, k, lv?, dg?, ...}] drawn on a diagram: shapes (rectangle .. octagon and the note), lines between two boxes, title blocks, text blocks,
// and the symbols of database users and roles. lv 'p' = drawn in the physical model (absent: logical), dg = the sub model it is drawn in (absent: the main diagram).
const DRAW_SHAPES = ['rect', 'round', 'circle', 'pent', 'hex', 'oct', 'note'], DRAW_ARROWS = ['none', 'triangle', 'ancient', 'basic', 'diamond'], DRAW_LINES = ['solid', 'dash', 'dot', 'dashdot', 'dashdotdot']; // the Line Editor's Style list: Solid, Dash, Dot, Dash Dot, Dash Dot Dot
const DRAW_KEYS = {
  shape: 'id k lv dg x y w h st n t ha va wr fit bg ol nc tc nf tf cont ab', line: 'id k lv dg a b n vp ivp col cv ty lt w sa ta ab', title: 'id k lv dg x y pj au co ver cy ct cr md',
  text: 'id k lv dg x y w h t fo', user: 'id k lv dg x y ref', role: 'id k lv dg x y ref',
};
function drawProblem(M) {
  if (M.draw === undefined) return null;
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), str = s => typeof s === 'string', idOk = s => str(s) && /^[\w-]{1,64}$/.test(s);
  const num = (v, lo, hi) => Number.isFinite(v) && v >= lo && v <= hi, name = (s, max) => str(s) && s.length <= max && !CONTROL.test(s), text = (s, max = 5000) => str(s) && s.length <= max && !NOTE_BAD.test(s);
  const color = c => str(c) && /^#[0-9a-fA-F]{6}$/.test(c), font = f => isObj(f) && !fontsProblem({ tb: f });
  if (!Array.isArray(M.draw) || M.draw.length > 20000) return 'bad diagram objects';
  const ids = new Set(), boxes = new Set([...M.e.map(e => e.id), ...(M.views || []).map(v => v.id)]);
  for (const o of M.draw) { if (isObj(o) && idOk(o.id) && o.k !== 'line') boxes.add(o.id); }
  const textKeys = { shape: ['n', 't'], title: ['pj', 'au', 'co', 'ver', 'ct', 'cr', 'md'], text: ['t'] };
  for (const o of M.draw) {
    if (!isObj(o) || !idOk(o.id) || ids.has(o.id) || !Object.prototype.hasOwnProperty.call(DRAW_KEYS, o.k)) return 'bad diagram object';
    ids.add(o.id); const w = `diagram object ${o.k}`, keys = DRAW_KEYS[o.k].split(' ');
    if (Object.keys(o).some(k => !keys.includes(k))) return `${w}: unknown field`;
    if ((o.lv !== undefined && o.lv !== 'p') || (o.dg !== undefined && !idOk(o.dg))) return `${w}: bad level or sub model`;
    if (o.k !== 'line' && !(num(o.x, -1e6, 1e6) && num(o.y, -1e6, 1e6))) return `${w}: bad position`;
    for (const k of ['w', 'h']) if (o.k !== 'line' && o[k] !== undefined && !num(o[k], 10, 5000)) return `${w}: bad size`;
    for (const k of textKeys[o.k] || []) if (o[k] !== undefined && !(k === 't' ? text(o[k]) : name(o[k], 200))) return `${w}: bad text`;
    for (const k of ['bg', 'ol', 'nc', 'tc', 'col']) if (o[k] !== undefined && !color(o[k])) return `${w}: bad colour`;
    for (const k of ['nf', 'tf', 'fo']) if (o[k] !== undefined && !font(o[k])) return `${w}: bad font`;
    for (const k of ['wr', 'fit', 'cont', 'cv']) if (o[k] !== undefined && typeof o[k] !== 'boolean') return `${w}: bad flag`;
    if (o.k === 'shape' && ((o.st !== undefined && !DRAW_SHAPES.includes(o.st)) || (o.ha !== undefined && !['l', 'c', 'r'].includes(o.ha)) || (o.va !== undefined && !['t', 'm', 'b'].includes(o.va)))) return `${w}: bad type or placement`;
    if (o.k === 'title' && ((o.cy !== undefined && !num(o.cy, 1000, 9999)) || (o.cr !== undefined && !/^\d{4}-\d\d-\d\d$/.test(o.cr)) || (o.md !== undefined && !/^\d{4}-\d\d-\d\d$/.test(o.md)))) return `${w}: bad date`;
    if (o.k === 'line') {
      if (!boxes.has(o.a) || !boxes.has(o.b) || o.a === o.b) return `${w}: an end is not an object of the diagram`;
      if ((o.n !== undefined && !name(o.n, 200)) || (o.vp !== undefined && !name(o.vp, 200)) || (o.ivp !== undefined && !name(o.ivp, 200))) return `${w}: bad text`;
      if ((o.ty !== undefined && !['elbow', 'straight'].includes(o.ty)) || (o.lt !== undefined && !DRAW_LINES.includes(o.lt)) || (o.w !== undefined && !(Number.isInteger(o.w) && o.w >= 1 && o.w <= 5)) || [o.sa, o.ta].some(a => a !== undefined && !DRAW_ARROWS.includes(a))) return `${w}: bad line style`;
    }
    if (o.k === 'user' && !(M.dbusers || []).some(u => u.id === o.ref)) return `${w}: no such database user`;
    if (o.k === 'role' && !(M.dbroles || []).some(u => u.id === o.ref)) return `${w}: no such database role`;
  }
  return null;
}
// What a deleted object leaves behind: lines that ended on it, the symbol of a deleted user or role.
function dropDraw(M, id) { if (M.draw) { M.draw = M.draw.filter(o => o.id !== id && o.a !== id && o.b !== id && o.ref !== id); if (!M.draw.length) delete M.draw; } }
function pruneDraw(M) { // after users or roles were replaced wholesale
  if (!M.draw) return; const live = new Set([...(M.dbusers || []), ...(M.dbroles || [])].map(u => u.id));
  M.draw = M.draw.filter(o => !o.ref || live.has(o.ref)); if (!M.draw.length) delete M.draw;
}
// User-Defined Mappings (mappings.js): M.udm = [{a, b, d?, nt?}], informational pairs of entities/tables of this file (a logical entity and a table, or two tables), a definition (d) and a note (nt) each.
const UDM_MAX = 5000, UDM_KEYS = ['a', 'b', 'd', 'nt'];
const udmIds = M => { const R = rootOf(M), ids = new Set(R.e.map(e => e.id)); for (const p of R.physical || []) if (p.owned) for (const e of p.owned.entities || []) ids.add(e.id); return ids; };
function udmProblem(M) {
  const l = M.udm; if (l === undefined) return null;
  if (!Array.isArray(l) || l.length > UDM_MAX) return 'bad user-defined mappings';
  const ids = udmIds(M), seen = new Set();
  for (const x of l) {
    if (!isPlain(x) || Object.keys(x).some(k => !UDM_KEYS.includes(k)) || ![x.a, x.b].every(i => typeof i === 'string' && /^[\w-]{1,64}$/.test(i) && ids.has(i)) || x.a === x.b) return 'bad user-defined mapping (two different objects of this model)';
    const k = [x.a, x.b].sort().join('|'); if (seen.has(k)) return 'two user-defined mappings join the same objects'; seen.add(k);
    for (const f of ['d', 'nt']) if (x[f] !== undefined && (typeof x[f] !== 'string' || x[f].length > 5000 || NOTE_BAD.test(x[f]))) return `bad user-defined mapping: ${f} is not valid text (up to 5000 characters)`;
  }
  return null;
}
function pruneUdm(M) { // a mapping whose object is gone goes; a working model of an independent physical model cannot see the logical entities, so it leaves them to the file's model
  if (!M.udm || isMounted(M)) return; const ids = udmIds(M), keep = M.udm.filter(x => ids.has(x.a) && ids.has(x.b)); if (keep.length !== M.udm.length) { if (keep.length) M.udm = keep; else delete M.udm; }
}
const denormProblem = (list, where, M) => { const D = typeof require === 'function' ? require('./denormalize.js') : DN; return D.problem(list, where) || (M && list.length ? D.limit(M, list) : null); }; // (loaded on demand: denormalize.js needs this file)
// Diagram Properties and Model Properties. Diagram: M.name (Name; absent = the file name), M.desc, M.au Author, M.co Company, M.ve Version, M.cy Copyright year (absent = the current year),
// M.cr Copyright owner, M.ab attachment bindings. Model Properties: M.lp (the logical model) and pp (each physical model, an entry of M.physical and the working copy M.pp) = {ab?, sv?: bindings (they reuse
// the dictionary's x.ab / x.sv), and for a physical model pre?, post? (PreSQL / PostSQL, written first / last by Generate Database), off? (true: the Generate box is unticked),
// nh? {sp,cs,iv}: the Name Handling the Generate Physical Model wizard applied, shown read-only; absent = preserve)}.
const PP_NH = { sp: ['remove', 'underscore'], cs: ['lower', 'upper'], iv: ['underscore'] };
const propSets = M => [M.lp, M.pp, ...(M.physical || []).map(p => p.pp)].filter(Boolean); // every Model Properties object (for what binds to them)
function propsProblem(x, w, phys) {
  if (x === undefined) return null;
  if (!isPlain(x) || Object.keys(x).some(k => !(phys ? ['ab', 'sv', 'pre', 'post', 'off', 'nh'] : ['ab', 'sv']).includes(k))) return `${w}: bad model properties`;
  for (const k of ['pre', 'post']) if (x[k] !== undefined && (typeof x[k] !== 'string' || x[k].length > 20000 || /\u0000/.test(x[k]))) return `${w}: bad ${k === 'pre' ? 'PreSQL' : 'PostSQL'}`;
  if (x.off !== undefined && x.off !== true) return `${w}: bad Generate flag`;
  if (x.nh !== undefined && !(isPlain(x.nh) && Object.entries(x.nh).every(([k, v]) => PP_NH[k] && PP_NH[k].includes(v)))) return `${w}: bad name handling`;
  return null;
}
function diagramProblem(M) {
  const t = (k, max) => (M[k] !== undefined && (typeof M[k] !== 'string' || M[k].length > max || CONTROL.test(M[k])) ? `diagram: ${k === 'au' ? 'author' : k === 'co' ? 'company' : k === 've' ? 'version' : 'copyright owner'} is not valid text (up to ${max} characters)` : null);
  if (M.cy !== undefined && !(Number.isInteger(M.cy) && M.cy >= 1000 && M.cy <= 9999)) return 'diagram: bad copyright year';
  return t('au', 200) || t('co', 200) || t('ve', 200) || t('cr', 200) || propsProblem(M.lp, 'logical model') || propsProblem(M.pp, 'model', true);
}
const copyYear = M => (M.cy !== undefined ? M.cy : new Date().getFullYear());
function metaProblem(M) {
  { const ap = attachProblem(M) || objectsProblem(M) || drawProblem(M); if (ap) return ap; }
  const txt = (o, k, max, what) => (o[k] !== undefined && (typeof o[k] !== 'string' || o[k].length > max || CONTROL.test(o[k])) ? `${what}: ${k} is not valid text (up to ${max} characters)` : null);
  const name = (o, k, what) => txt(o, k, 128, what) || (typeof o[k] === 'string' && o[k].includes('.') ? `${what}: ${k} may not contain a dot` : null);
  const top = name(M, 'catalog', 'model'); if (top) return top;
  if (M.desc !== undefined && (typeof M.desc !== 'string' || M.desc.length > 20000 || /\u0000/.test(M.desc))) return 'model: bad description';
  { const dp = diagramProblem(M); if (dp) return dp; }
  if (M.props !== undefined) {
    if (!M.props || typeof M.props !== 'object' || Array.isArray(M.props) || Object.keys(M.props).length > 100) return 'model: bad properties';
    for (const [k, v] of Object.entries(M.props)) if (!k || k.length > 100 || CONTROL.test(k) || typeof v !== 'string' || v.length > 20000 || /\u0000/.test(v)) return 'model: a property is not valid';
  }
  if (M.schemas !== undefined) {
    if (!Array.isArray(M.schemas) || M.schemas.length > 1000) return 'bad schemas';
    const seen = new Set();
    for (const x of M.schemas) {
      if (!x || typeof x !== 'object' || typeof x.n !== 'string' || !x.n || CONTROL.test(x.n) || x.n.length > 128 || x.n.includes('.') || seen.has(x.n.toLowerCase())) return 'bad schema (a name, no dot, used once)';
      seen.add(x.n.toLowerCase());
      if (x.d !== undefined && (typeof x.d !== 'string' || x.d.length > 20000 || separatorLine(x.d))) return `schema ${x.n}: bad description`;
      const t = tagProblem(x.tags, `schema ${x.n}`); if (t) return t;
    }
  }
  for (const e of M.e) {
    const w = `entity ${e.n}`;
    const p = name(e, 'sc', w) || txt(e, 'sub', 100, w) || txt(e, 'cls', 100, w) || txt(e, 'kind', 100, w) || txt(e, 'ref', 500, w) || txt(e, 'steward', 200, w) || (typeof e.note === 'string' && e.note.length <= 5000 && !NOTE_BAD.test(e.note) ? null : e.note === undefined ? null : `${w}: note is not valid text (up to 5000 characters)`) || tagProblem(e.tags, w) || entityExtraProblem(M, e); if (p) return p;
    for (const a of e.a) { const w2 = `${e.n}.${a.n}`; const q = txt(a, 'gt', 300, w2) || (a.gi !== undefined && !(typeof a.gi === 'string' && /^[\w-]{1,64}$/.test(a.gi)) ? `${w2}: gi is not a valid glossary term id` : null) || txt(a, 'rx', 1000, w2) || txt(a, 'ref', 500, w2) || txt(a, 'steward', 200, w2) || tagProblem(a.tags, w2) || (a.cx !== undefined && !(a.cx && typeof a.cx === 'object' && !Array.isArray(a.cx) && Object.entries(a.cx).every(([k, v]) => CX_ATTR.includes(k) && v === true)) ? `${w2}: bad compare options` : null); if (q) return q; }
  }
  const sfxp = name(M, 'sfx', 'model'); if (sfxp) return sfxp;
  if (M.dn !== undefined) { const dp = denormProblem(M.dn, 'model', M); if (dp) return dp; }
  { const up = udmProblem(M); if (up) return up; }
  // eslint-disable-next-line no-undef -- QL is index.html's (quicklaunch.js); the automation host never validates, so it never gets here
  if (M.ql !== undefined) { const qp = (typeof require === 'function' ? require('./quicklaunch.js') : QL).problem(M.ql); if (qp) return qp; } // Quick Launch settings kept in the diagram (quicklaunch.js; loaded on demand: it needs nothing of this file)
  const genOk = g => g === undefined || (isPlain(g) && Object.values(g).every(v => typeof v === 'boolean' || (typeof v === 'string' && v.length <= 12))); // the Generate Database options (ddl.js cleanGen keeps only the ones it knows)
  if (!genOk(M.gen)) return 'bad generation options';
  if (M.physical !== undefined) {
    if (!Array.isArray(M.physical) || !M.physical.length || M.physical.length > 50) return 'bad physical models';
    const seen = new Set();
    for (const x of M.physical) {
      if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !/^[\w-]{1,64}$/.test(x.id) || seen.has(x.id) || typeof x.n !== 'string' || !x.n.trim() || x.n.length > 100 || CONTROL.test(x.n) || !TARGETS.includes(x.target)) return 'bad physical model (a name and a known database)';
      seen.add(x.id); const w = `physical model ${x.n}`; const p = name(x, 'catalog', w) || name(x, 'sfx', w) || (x.d !== undefined && (typeof x.d !== 'string' || x.d.length > 5000 || CONTROL.test(x.d)) ? `${w}: bad description` : null); if (p) return p;
      { const pp = platProblem(x.target, x.platform, x.version, x.mapping); if (pp) return `${w}: ${pp}`; }
      if (x.typemap !== undefined && !isPlain(x.typemap)) return `${w}: datatype mapping is not an object`;
      if (!cmtOk(x.cmt)) return `${w}: bad comments`;
      if (!genOk(x.gen)) return `${w}: bad generation options`;
      if (x.subinh !== undefined && typeof x.subinh !== 'boolean') return `${w}: bad subtype generation option`;
      { const pp = propsProblem(x.pp, w, true); if (pp) return pp; }
      if (x.dn !== undefined) { const dp = denormProblem(x.dn, w, M); if (dp) return dp; }
    }
    if (new Set(M.physical.map(x => x.n.trim().toLowerCase())).size !== M.physical.length) return 'two physical models have the same name';
    if (typeof M.pm !== 'string' || !seen.has(M.pm)) return 'no active physical model';
  }
  for (const v of M.views || []) { const p = name(v, 'sc', `view ${v.n}`); if (p) return p; }
  // Databricks metric views: {id, n, sc?, yaml, d?}. The YAML sits between $$ markers in the script, so it may not contain $$, and no line may be a SQL client command.
  if (M.metrics !== undefined) {
    if (!Array.isArray(M.metrics) || M.metrics.length > 5000) return 'bad metric views';
    const seen = new Set();
    for (const v of M.metrics) {
      if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^[\w-]{1,64}$/.test(v.id) || seen.has(v.id) || typeof v.n !== 'string' || !v.n || CONTROL.test(v.n) || v.n.length > 128) return 'bad metric view';
      seen.add(v.id); const w = `metric view ${v.n}`;
      const p = name(v, 'sc', w) || (v.d !== undefined && (typeof v.d !== 'string' || v.d.length > 20000 || separatorLine(v.d)) ? `${w}: bad description` : null); if (p) return p;
      if (typeof v.yaml !== 'string' || v.yaml.length > 200000 || v.yaml.includes('$$') || /[\u0000]/.test(v.yaml) || separatorLine(v.yaml) || CLIENTWORD.test(v.yaml)) return `${w}: the definition is not valid (no $$, no SQL client command lines, up to 200000 characters)`;
    }
  }
  return null;
}

// Colors & Fonts > Fonts: the list of things that have a font, and M.fonts {key: {f family, s size, b bold, i italic, u underline, x strikeout}}. The third value is the CSS selector the
// diagram draws it with (null: the object is not drawn here). The standard font dialog has no colour.
const FONT_ROLES = [['en', 'Entity Name', 'text.f-en'], ['pk', 'Non-Inherited Primary Keys', 'text.f-pk'], ['fpk', 'Inherited Primary Keys', 'text.f-fpk'], ['nk', 'Non-Inherited Non-Keys', 'text.f-nk'], ['fnk', 'Inherited Non-Keys', 'text.f-fnk'],
  ['vb', 'Verbs', 'text.f-vb'], ['tb', 'Text Blocks', 'text.f-tb'], ['vn', 'View Name', 'text.f-vn'], ['vc', 'View Column', 'text.f-vc'], ['so', 'Schema Object Name', 'text.f-so'], ['ipk', 'Primary Key Index', 'text.f-ipk'], ['iuq', 'Unique Indexes', 'text.f-iuq'], ['inu', 'Non-Unique Indexes', 'text.f-inu'],
  ['tr', 'Triggers', 'text.f-tr'], ['at', 'Custom Properties', 'text.f-at'], ['dt', 'Dimensional Type Label', null], ['rn', 'Relationship Name', 'text.f-rn'], ['rb', 'Relationship Business Name', 'text.f-rb'], ['sn', 'Shape Name', 'text.f-sn'], ['st', 'Shape Text', 'text.f-st'], ['ds', 'Security Classification', 'text.f-ds'], ['bo', 'Entity Group', 'text.f-bo']];
// Colors & Fonts > Colors: the roles listed, in order, as [key, label, drawn here]. M.colors {key: '#rrggbb'} holds the model's colour per role; M.cinh {key: true} is the
// 'Inherit from parent entity foreground' tick (offered for Relationships and the inherited key roles). A role this diagram does not draw is still listed and kept (marked "not drawn here"). Shapes, text blocks, lines and Entity Groups read their roles here when they have no colour of their own.
// What each role colours is read from its name and the preview; Entity Foreground is taken to be the box outline.
const COLOR_ROLES = [['mb', 'Model Background', 1], ['ef', 'Entity Foreground', 1], ['eb', 'Entity Background', 1], ['et', 'Entity Title', 1], ['pk', 'Non-Inherited Primary Keys', 1], ['fpk', 'Inherited Primary Keys', 1], ['nk', 'Non-Inherited Non-Keys', 1], ['fnk', 'Inherited Non-Keys', 1],
  ['rl', 'Relationships', 1], ['vf', 'View Foreground', 1], ['vb', 'View Background', 1], ['vt', 'View Title', 1], ['vc', 'View Columns', 1], ['vr', 'View Relationships', 1], ['tf', 'Text Block Foreground', 1], ['sot', 'Schema Object Title', 1], ['sof', 'Schema Object Foreground', 1],
  ['sob', 'Schema Object Background', 1], ['sor', 'Schema Object Relationship', 1], ['ipk', 'Primary Key Index', 1], ['iuq', 'Unique Indexes', 1], ['inu', 'Non-Unique Indexes', 1], ['tr', 'Triggers', 1], ['at', 'Custom Properties', 1], ['dt', 'Dimensional Type Label', 0],
  ['sht', 'Shape Title', 1], ['shf', 'Shape Foreground', 1], ['shb', 'Shape Background', 1], ['shx', 'Shape Text', 1], ['ln', 'Line', 1], ['sp', 'Security Properties', 1], ['bot', 'Entity Group Title', 1], ['bof', 'Entity Group Foreground', 1], ['bob', 'Entity Group Background', 1]];
const COLOR_INHERIT = ['rl', 'fpk', 'fnk'];
// What the entity's own Colors and Fonts dialog lists (its Category combo): [key, label]. The key is also the FONT_ROLES key where there is one.
const ENT_CATS = [['pk', 'Non-Inherited Primary Keys'], ['fpk', 'Inherited Primary Keys'], ['nk', 'Non-Inherited Non-Keys'], ['fnk', 'Inherited Non-Keys'], ['ipk', 'Primary Key Index'], ['iuq', 'Unique Indexes'], ['inu', 'Non-Unique Indexes'], ['at', 'Custom Properties'], ['tr', 'Triggers'], ['ds', 'Security Classification'], ['en', 'Entity Name']];
// Compare Options trees: what Compare and Merge ignores for an entity (the 13 properties listed, then idx, fk) and for an attribute (Datatype, Domain, Nullability, Identity > Identity Properties). cx.all is "Do not compare object".
const CX_ENT_LIST = [['nt', 'Notes'], ['df', 'Definition'], ['ck', 'Constraints'], ['tn', 'Table Name'], ['en', 'Entity Name'], ['on', 'Owner Name'], ['op', 'Object Permission'], ['nst', 'Naming Conventions'], ['fz', 'Freeze Names'], ['sp', 'Security Properties'], ['at', 'Custom Properties'], ['ln', 'Lines'], ['lo', 'Logical Only'], ['idx', 'Indexes'], ['fk', 'Foreign Keys']];
const CX_ENT = ['all', ...CX_ENT_LIST.map(x => x[0])], CX_ATTR_LIST = [['dt', 'Datatype', 0], ['dom', 'Domain', 0], ['nul', 'Nullability', 0], ['idn', 'Identity', 0], ['idp', 'Identity Properties', 1]], CX_ATTR = ['all', ...CX_ATTR_LIST.map(x => x[0])];
const HEX6 = /^#[0-9a-fA-F]{6}$/;
function colorsProblem(c, inh) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
  if (c !== undefined && !(isObj(c) && Object.entries(c).every(([k, v]) => COLOR_ROLES.some(r => r[0] === k) && HEX6.test(v)))) return 'bad colours';
  if (inh !== undefined && !(isObj(inh) && Object.entries(inh).every(([k, v]) => COLOR_INHERIT.includes(k) && v === true))) return 'bad colour inheritance';
  return null;
}
const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 ,._-]{0,63}$/; // a family name goes into CSS: letters, digits, space, comma, dot, underscore, hyphen only
function fontsProblem(f) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
  if (!isObj(f)) return 'bad fonts';
  for (const [k, v] of Object.entries(f)) if (!FONT_ROLES.some(x => x[0] === k) || !isObj(v) || Object.keys(v).some(x => !['f', 's', 'b', 'i', 'u', 'x'].includes(x)) || (v.f !== undefined && !(typeof v.f === 'string' && FONT_FAMILY.test(v.f))) || (v.s !== undefined && !(Number.isInteger(v.s) && v.s >= 6 && v.s <= 72)) || ['b', 'i', 'u', 'x'].some(x => v[x] !== undefined && typeof v[x] !== 'boolean')) return 'bad font setting';
  return null;
}
// The relationship facts the editor stores (types only: the dialogs enforce the ranges they list).
const TRG_P = ['R', 'C', 'SN', 'SD'];
function relProblem(r) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), text = (v, max, re = CONTROL) => v === undefined || (typeof v === 'string' && v.length <= max && !re.test(v));
  if (r.cd !== undefined && !['om', 'zo', 'n'].includes(r.cd)) return 'bad relationship cardinality';
  if (r.cn !== undefined && !(Number.isInteger(r.cn) && r.cn >= 0 && r.cn <= 99999 && r.cd === 'n')) return 'bad relationship exactly-N count';
  for (const k of ['opt', 'copt', 'lo', 'po', 'dng', 'nck', 'nfr', 'dis', 'dfr', 'idf', 'nvl', 'inh', 'cinh']) if (r[k] !== undefined && typeof r[k] !== 'boolean') return `bad relationship ${k}`;
  if (r.cfz !== undefined && r.cfz !== true) return 'bad relationship name flag';
  if (!text(r.bn, 200) || !text(r.cname, 200) || !text(r.note, 5000, NOTE_BAD) || [r.dh, r.noteh].some(h => h !== undefined && (typeof h !== 'string' || h.length > 20000))) return 'bad relationship name or note';
  if (r.cx !== undefined && !(isObj(r.cx) && Object.values(r.cx).every(v => typeof v === 'boolean'))) return 'bad relationship compare options';
  if (r.att !== undefined && !(isObj(r.att) && Object.values(r.att).every(v => typeof v === 'string'))) return 'bad relationship custom property values';
  if (r.sk !== undefined && !(Array.isArray(r.sk) && r.sk.every(x => typeof x === 'string') && r.p === r.c)) return 'bad recursive key list';
  if (r.trg !== undefined) {
    const t = r.trg, ok = (o, ks) => o === undefined || (isObj(o) && Object.keys(o).every(k => ks.includes(k)) && Object.values(o).every(v => TRG_P.includes(v)));
    if (!isObj(t) || !ok(t.p, ['u', 'd']) || !ok(t.c, ['i', 'u'])) return 'bad relationship trigger actions';
  }
  if (r.pkey !== undefined && (typeof r.pkey !== 'string' || r.pkey.length > 64)) return 'bad relationship parent key';
  if (r.cnt !== undefined && !(isObj(r.cnt) && Object.keys(r.cnt).every(k => k === 'c' || k === 'pc') && Object.values(r.cnt).every(v => v === true) && (!r.cnt.pc || r.cnt.c))) return 'bad relationship containment';
  if (r.hid !== undefined && !(Array.isArray(r.hid) && r.hid.length <= 1000 && r.hid.every(x => typeof x === 'string' && x.length <= 64))) return 'bad hidden relationship list';
  if (r.vpos !== undefined && !(isObj(r.vpos) && Object.keys(r.vpos).every(k => k === 'vp' || k === 'vc') && Object.values(r.vpos).every(o => isObj(o) && Number.isFinite(o.dx) && Number.isFinite(o.dy)))) return 'bad verb phrase position';
  if (r.dk !== undefined && !(isObj(r.dk) && ((['t', 'r', 'b', 'l'].includes(r.dk.s) && Object.keys(r.dk).length === 1) || (['v', 'h'].includes(r.dk.o) && Object.keys(r.dk).length === 3 && [r.dk.po, r.dk.co].every(f => Number.isFinite(f) && f >= -0.5 && f <= 0.5))))) return 'bad relationship docking';
  if (r.ls !== undefined && !['elbow', 'straight'].includes(r.ls)) return 'bad relationship line layout';
  if (r.col !== undefined && !/^#[0-9a-fA-F]{6}$/.test(r.col)) return 'bad relationship colour';
  if (r.cinh !== undefined && r.col !== undefined) return 'bad relationship colour (inherited and set)';
  if (r.bd !== undefined && !(Array.isArray(r.bd) && r.bd.length <= 50 && r.bd.every(b => isObj(b) && Number.isFinite(b.x) && Number.isFinite(b.y)))) return 'bad relationship bends';
  return null;
}

// ---- Data Dictionary objects (dictionary.js owns the behaviour; this is the part of validate() for what they store).
// M.dfolders [{id,n,par?}]; domains also fo (folder), par (parent domain), rp, df/ru/rv/udt bindings, rt, nt, oc, ab, sv; M.defaults/M.rules [{id,n,x,d?}], M.refvals [{id,n,k,not?,min?,max?,items?}],
// M.udts [{id,n,t,nn?,df?,ru?,d?}], M.atypes [{id,n,d?,use}], M.atts [{id,ty,n,d?,vt,v?,opts?}], M.sectypes [{id,n,d?}], M.secprops [{id,ty,n,d?,vt,opts?,def?}], M.nsts (namingstd.js), M.nameHandling.
// Bindings live on the bound object: a.df a.ru a.rv a.udt a.dom, x.ab [{id,v?}] attachments, x.sv [{id,v?}] security values, x.nt (naming standards template), x.frz (Freeze Names).
const NST_CASES = ['none', 'UPPER', 'lower', 'UpperCamel', 'lowerCamel'], ATT_VT = ['bool', 'date', 'file', 'num', 'text', 'list', 'time'], OC_ALLOW = ['dt', 'def', 'rule', 'd', 'note', 'terms'];
function dictProblem(M) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), str = s => typeof s === 'string', plain = s => str(s) && !CONTROL.test(s), idOk = s => str(s) && /^[\w-]{1,64}$/.test(s);
  const txt = (o, k, max = 20000) => o[k] === undefined || (str(o[k]) && o[k].length <= max && !/\u0000/.test(o[k]));
  const list = (k, check) => { // each kind: an array of objects with a unique id; returns the id set
    const ids = new Set(); if (M[k] === undefined) return ids;
    if (!Array.isArray(M[k]) || M[k].length > 20000) return `bad ${k}`;
    for (const o of M[k]) { if (!isObj(o) || !idOk(o.id) || ids.has(o.id) || !plain(o.n) || !o.n.trim() || o.n.length > 128 || !txt(o, 'd') || !cmtOk(o.cmt)) return `bad ${k} entry`; ids.add(o.id); const p = check && check(o); if (p) return `${k} ${o.n}: ${p}`; }
    return ids;
  };
  const KEYS = { defaults: 'id n x d ab cmt', rules: 'id n x d ab cmt', refvals: 'id n k not min max items d ab cmt', udts: 'id n t nn df ru d ab cmt', dfolders: 'id n par cmt' }; // nothing else is stored on these (an inline def/rt on a user datatype would reach the DDL)
  for (const [k, ks] of Object.entries(KEYS)) for (const o of Array.isArray(M[k]) ? M[k] : []) if (isObj(o) && Object.keys(o).some(f => !ks.split(' ').includes(f))) return `${k} ${o.n}: unknown field`;
  const sets = {}, order = [['dfolders'], ['defaults', o => (str(o.x) ? null : 'bad value')], ['rules', o => (str(o.x) ? null : 'bad value')],
    ['refvals', o => (['range', 'list'].includes(o.k) && (o.not === undefined || typeof o.not === 'boolean') && txt(o, 'min', 100) && txt(o, 'max', 100) && (o.items === undefined || (Array.isArray(o.items) && o.items.length <= 5000 && o.items.every(i => isObj(i) && str(i.v) && txt(i, 'd', 2000)))) ? null : 'bad allowed value')],
    ['udts', o => (str(o.t) && (o.nn === undefined || typeof o.nn === 'boolean') ? null : 'bad base type')], ['atypes', o => (Array.isArray(o.use) && o.use.length <= 60 && o.use.every(str) ? null : 'bad usage')], ['sectypes']];
  for (const [k, c] of order) { const r = list(k, c); if (str(r)) return r; sets[k] = r; }
  const vtOk = o => ATT_VT.includes(o.vt) && txt(o, 'v', 5000) && (o.opts === undefined || (Array.isArray(o.opts) && o.opts.length <= 500 && o.opts.every(plain))) && (o.def === undefined || str(o.def));
  for (const [k, par] of [['atts', 'atypes'], ['secprops', 'sectypes']]) { const r = list(k, o => (sets[par].has(o.ty) && vtOk(o) ? null : 'bad type or value')); if (str(r)) return r; sets[k] = r; }
  const rowsOk = o => isObj(o) && Object.values(o).every(r => isObj(r) && (r.case === undefined || NST_CASES.includes(r.case)) && txt(r, 'pre', 128) && txt(r, 'suf', 128) && (r.max === undefined || (Number.isInteger(r.max) && r.max >= 0 && r.max <= 1024)));
  const nst = list('nsts', o => (['logical', 'physical'].every(k => o[k] === undefined || rowsOk(o[k])) && (o.abbr === undefined || (Array.isArray(o.abbr) && o.abbr.length <= 20000 && o.abbr.every(x => isObj(x) && str(x.l) && str(x.p) && x.l.length <= 200 && x.p.length <= 200 && !CONTROL.test(x.l + x.p)))) && txt(o, 'sep', 20) && (o.gen === undefined || isObj(o.gen)) ? null : 'bad template'));
  if (str(nst)) return nst; sets.nsts = nst;
  for (const f of M.dfolders || []) if (f.par !== undefined && !sets.dfolders.has(f.par)) return `folder ${f.n}: bad parent`;
  const cyc = (arr, key) => arr.some(o => { const seen = new Set([o.id]); for (let p = o[key]; p; ) { if (seen.has(p)) return true; seen.add(p); p = (arr.find(x => x.id === p) || {})[key]; } return false; });
  if (cyc(M.dfolders || [], 'par')) return 'domain folders contain themselves';
  const doms = new Set((M.domains || []).map(d => d.id)); if (cyc(M.domains || [], 'par')) return 'domains contain themselves';
  const has = (k, id) => (id === undefined ? true : sets[k].has(id)), ab = (x, w) => (x.ab !== undefined && !(Array.isArray(x.ab) && x.ab.length <= 500 && x.ab.every(i => isObj(i) && sets.atts.has(i.id) && txt(i, 'v', 5000))) ? `${w}: bad custom property bindings` : x.sv !== undefined && !(Array.isArray(x.sv) && x.sv.length <= 500 && x.sv.every(i => isObj(i) && sets.secprops.has(i.id) && txt(i, 'v', 5000))) ? `${w}: bad security values` : null);
  const bindOk = (x, w) => (!has('defaults', x.df) || !has('rules', x.ru) || !has('refvals', x.rv) || !has('udts', x.udt) || !has('nsts', x.nt) ? `${w}: a binding points at something that is not in the data dictionary` : (x.frz !== undefined && typeof x.frz !== 'boolean') || (x.rt !== undefined && !str(x.rt)) ? `${w}: bad value` : ab(x, w));
  for (const d of M.domains || []) {
    const w = `Domain ${d.n}`; if (!d.n.trim()) return `${w}: no name`; if (!cmtOk(d.cmt)) return `${w}: bad comments`;
    if ((d.fo !== undefined && !sets.dfolders.has(d.fo)) || (d.par !== undefined && !doms.has(d.par))) return `${w}: bad folder or parent`;
    if ((d.rp !== undefined && typeof d.rp !== 'boolean') || !txt(d, 'note') || (d.idn !== undefined && !(isObj(d.idn) && Number.isSafeInteger(d.idn.seed) && Number.isSafeInteger(d.idn.inc)))) return `${w}: bad value`;
    if (d.oc !== undefined && !(isObj(d.oc) && Object.entries(d.oc).every(([k, v]) => (OC_ALLOW.includes(k) ? v === 'disallow' : k === 'an' || k === 'cn' ? v === 'never' : k === 'att' ? ['always', 'never'].includes(v) : false)))) return `${w}: bad override controls`;
    const p = bindOk(d, w); if (p) return p;
  }
  for (const u of M.udts || []) { const p = bindOk({ df: u.df, ru: u.ru }, `User datatype ${u.n}`); if (p) return p; }
  for (const b of [M, ...propSets(M), ...(M.diagrams || []), ...(M.views || []), ...(M.bdo || []), ...(M.draw || []), ...(M.r || [])]) { const p = ab(b, 'an object'); if (p) return p; }
  for (const d of M.diagrams || []) if (!has('nsts', d.nt)) return `Submodel ${d.n}: its naming convention binding points at something that is not in the data dictionary`;
  for (const e of M.e) {
    let p = bindOk(e, `Entity ${e.n}`); if (p) return p;
    for (const a of e.a) { p = bindOk(a, `${e.n}.${a.n}`); if (p) return p; if (!txt(a, 'note', 5000)) return `${e.n}.${a.n}: bad note`; if (a.ov !== undefined && !(isObj(a.ov) && Object.entries(a.ov).every(([k, v]) => k === 'dt' && v === true))) return `${e.n}.${a.n}: bad override flags`; }
  }
  const nh = M.nameHandling; if (nh !== undefined && !(isObj(nh) && ['ent', 'attr'].every(k => nh[k] === undefined || ['complete', 'partial', 'none'].includes(nh[k])) && ['logicalEdit', 'unify', 'autoTranslate', 'childNst'].every(k => nh[k] === undefined || typeof nh[k] === 'boolean') && has('nsts', nh.nst))) return 'bad name handling';
  return null;
}

// Subtype clusters and view structure (validate calls these once entities, attributes and relationships are known).
function subtypeClusterProblem(M, ids, rids, aids) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), text = (v, max) => v === undefined || (typeof v === 'string' && v.length <= max && !CONTROL.test(v));
  if (M.sc !== undefined && !Array.isArray(M.sc)) return 'bad subtype groups';
  const seen = new Set();
  for (const c of M.sc || []) {
    if (!isObj(c) || typeof c.id !== 'string' || !/^[\w-]{1,64}$/.test(c.id) || seen.has(c.id) || rids.has(c.id) || ids.has(c.id) || !ids.has(c.p) || !['c', 'i'].includes(c.type) || !['x', 'i'].includes(c.mem)) return 'bad subtype group';
    if (c.disc !== undefined && !(aids.has(c.disc) && M.e.find(e => e.id === c.p).a.some(a => a.id === c.disc))) return 'a subtype group discriminator is not an attribute of its supertype';
    if (c.col !== undefined && !/^#[0-9a-fA-F]{6}$/.test(c.col)) return 'bad subtype group colour';
    if (!text(c.d, 5000) || !text(c.note, 5000) || !cmtOk(c.cmt) || (c.att !== undefined && !(isObj(c.att) && Object.values(c.att).every(v => typeof v === 'string')))) return 'bad subtype group text';
    seen.add(c.id);
  }
  const members = new Set();
  for (const r of M.r) if (r.sc !== undefined) {
    const c = (M.sc || []).find(x => x.id === r.sc);
    if (!c || c.p !== r.p || r.p === r.c || members.has(r.c)) return 'bad subtype link (an entity is a member of one group only)';
    members.add(r.c);
  }
  for (const c of M.sc || []) { // no cluster cycle
    let x = c.p; for (let n = 0; x && n <= M.e.length + 1; n++) { const l = M.r.find(r => r.sc && r.c === x); x = l && l.p; if (n > M.e.length) return 'a subtype group cycle'; }
  }
  return null;
}
const viewCycleFrom = (M, v) => v.tb.some(t => viewCycle(M, v.id, t.e)); // (every source of v, followed through views, reaches v again)
function viewStructureProblem(M, ids, aids) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o), id = s => typeof s === 'string' && /^[\w-]{1,64}$/.test(s), plain = s => typeof s === 'string' && !CONTROL.test(s), vids = new Set((M.views || []).map(v => v.id));
  for (const v of M.views || []) {
    if (v.gr !== undefined && (!Array.isArray(v.gr) || v.gr.length > 500 || !v.gr.every(g => id(g && g.id) && grantOk(g)) || new Set(v.gr.map(g => g.id)).size !== v.gr.length)) return `bad permissions in view ${v.n}`;
    if (v.tb === undefined) { if (v.vc !== undefined) return 'bad view'; continue; }
    if (!Array.isArray(v.tb) || v.tb.length > 500 || !v.tb.every(t => isObj(t) && id(t.id) && (ids.has(t.e) || vids.has(t.e)) && t.e !== v.id && plain(t.al) && t.al.length <= 128)) return `bad tables in view ${v.n}`;
    const rows = new Set(v.tb.map(t => t.id)); if (rows.size !== v.tb.length) return `bad tables in view ${v.n}`;
    if (!Array.isArray(v.vc || []) || (v.vc || []).length > 5000 || !(v.vc || []).every(c => isObj(c) && id(c.id) && rows.has(c.t) && (c.a === undefined || aids.has(c.a)) && (c.x === undefined || typeof c.x === 'string') && (c.d === undefined || typeof c.d === 'string') && (c.al === undefined || (plain(c.al) && c.al.length <= 128)) && (c.a !== undefined || c.c !== undefined || c.x !== undefined))) return `bad columns in view ${v.n}`;
    for (const k of ['w', 'g', 'h']) if (v[k] !== undefined && typeof v[k] !== 'string') return `bad ${k} clause in view ${v.n}`;
    for (const c of v.vc || []) { // a column taken from another view must be one that view has; a column of a table must be one of that table
      const src = v.tb.find(t => t.id === c.t).e, sv = (M.views || []).find(x => x.id === src), se = M.e.find(e => e.id === src);
      if (c.c !== undefined && !(sv && Array.isArray(sv.vc) && sv.vc.some(k => k && k.id === c.c))) return `bad column reference in view ${v.n}`;
      if (c.a !== undefined && !(se && se.a.some(a => a.id === c.a))) return `bad column reference in view ${v.n}`;
    }
    for (const k of ['dist', 'cl', 'alpha', 'chk', 'lo', 'po']) if (v[k] !== undefined && typeof v[k] !== 'boolean') return `bad flag in view ${v.n}`;
  }
  for (const v of M.views || []) if (Array.isArray(v.tb) && viewCycleFrom(M, v)) return `view ${v.n} reads itself`;
  if (M.vr !== undefined) {
    if (!Array.isArray(M.vr)) return 'bad view relationships';
    const seen = new Set();
    for (const r of M.vr) if (!isObj(r) || !id(r.id) || seen.has(r.id) || !(ids.has(r.p) || vids.has(r.p)) || !vids.has(r.c) || r.p === r.c) return 'bad view relationship'; else seen.add(r.id);
  }
  return null;
}

// The entity of a foreign key column that, following the columns it copies (a.fk.ref and the also links), comes back to itself; null when there is no such circle. A column's type and name come from the parent key it copies
// (root, typeSrc), so a circle has no source and would never end. Iterative: a hostile file cannot make it recurse.
function fkCircle(M) {
  const at = new Map(M.e.flatMap(e => e.a.map(a => [a.id, a]))), state = new Map();
  for (const e of M.e) for (const a0 of e.a) {
    if (!a0.fk || state.has(a0.id)) continue;
    const stack = [[a0, 0]]; state.set(a0.id, 1);
    while (stack.length) {
      const top = stack[stack.length - 1], L = fkLinks(top[0]);
      if (top[1] >= L.length) { state.set(top[0].id, 2); stack.pop(); continue; }
      const nx = at.get(L[top[1]++].ref); if (!nx || !nx.fk) continue;
      const st = state.get(nx.id); if (st === 1) return e.n;
      if (!st) { state.set(nx.id, 1); stack.push([nx, 0]); }
    }
  }
  return null;
}
// validate reads text from anywhere (a file, a macro, a repository, a pasted model): whatever shape it has, the answer is a message or null, never an exception. The checks below look at one part
// at a time; a part whose shape an earlier check has not yet vouched for (a null entity under the dictionary's checks, a list that is not a list) ends here as a refusal, not as a TypeError at the caller.
function validate(M) {
  try { return validateModel(M); } catch (e) { return 'not an ER model file (damaged content: ' + String((e && e.message) || e).slice(0, 100) + ')'; }
}
// DataGov: only a description typed in DataLabs may go to the AI Assistant. The mark is a hash of the exact
// text, so any other write (import, reverse, merge, AI) stops matching. Set it from editor input only.
function descMark(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}
const markTyped = o => { if (o.d) o.dtyp = descMark(o.d); else delete o.dtyp; };
function validateModel(M) {
  const isObj = o => o && typeof o === 'object' && !Array.isArray(o);
  const str = s => typeof s === 'string';
  const plain = s => str(s) && !CONTROL.test(s); // names end up in SQL comments, labels and file names: no control characters
  const idOk = s => str(s) && /^[\w-]{1,64}$/.test(s); // ids end up in DOM attributes/selectors
  if (!isObj(M) || !Array.isArray(M.e) || !Array.isArray(M.r)) return 'not an ER model file';
  if (M.target !== undefined && !TARGETS.includes(M.target)) return 'unknown target database';
  { const pp = platProblem(M.target, M.platform, M.version, M.mapping); if (pp) return pp; }
  if (M.notation !== undefined && !['ie', 'idef1x', 'martin', 'filtered'].includes(M.notation)) return 'unknown notation';
  if (M.lines !== undefined && !['straight', 'orthogonal'].includes(M.lines)) return 'unknown line style';
  if (M.views !== undefined && (!Array.isArray(M.views) || !M.views.every(v => isObj(v) && idOk(v.id) && plain(v.n) && (str(v.sql) || (v.sql === undefined && Array.isArray(v.tb))) && (v.pn === undefined || plain(v.pn)) && Number.isFinite(v.x) && Number.isFinite(v.y)))) return 'bad views';
  const opt = (o, k) => o[k] === undefined || str(o[k]);
  if (!opt(M, 'name') || (M.name !== undefined && !plain(M.name))) return 'bad model name';
  if (M.fonts !== undefined) { const fp = fontsProblem(M.fonts); if (fp) return fp; }
  { const cp = colorsProblem(M.colors, M.cinh); if (cp) return cp; }
  const doms = new Set();
  if (M.domains !== undefined) {
    if (!Array.isArray(M.domains)) return 'bad domains';
    for (const d of M.domains) {
      if (!isObj(d) || !idOk(d.id) || doms.has(d.id) || !plain(d.n) || !str(d.t) || !opt(d, 'def') || !opt(d, 'd') || (d.an !== undefined && !(str(d.an) && plain(d.an))) || (d.cn !== undefined && !(str(d.cn) && plain(d.cn))) || (d.pt !== undefined && !(isObj(d.pt) && Object.values(d.pt).every(str)))) return 'bad domain';
      doms.add(d.id);
    }
  }
  { const dp = dictProblem(M); if (dp) return dp; }
  if (M.subinh !== undefined && typeof M.subinh !== 'boolean') return 'bad subtype generation option';
  if (M.opt !== undefined && !(isObj(M.opt) && (M.opt.entNameLen === undefined || (Number.isInteger(M.opt.entNameLen) && M.opt.entNameLen >= 0 && M.opt.entNameLen <= 256)) && (M.opt.rolePrefix === undefined || (plain(M.opt.rolePrefix) && M.opt.rolePrefix.length <= 128)) && (M.opt.fkSync === undefined || M.opt.fkSync === 'none') && (M.opt.attrOrder === undefined || M.opt.attrOrder === 'p') && (M.opt.caseShift === undefined || M.opt.caseShift === 'lower' || M.opt.caseShift === 'upper') && modelDefaultOk(M.opt) && (M.opt.pkSeq === undefined || M.opt.pkSeq === 'man') && (M.opt.noContain === undefined || M.opt.noContain === true))) return 'bad model options';
  const noOk = n => n === undefined || (Number.isInteger(n) && n > 0 && n < 1e9); // the numbers that name PK<n> / Ref<..><n> go into SQL and markup: plain positive integers only
  if (!M.e.every(e => noOk(e.no)) || !M.r.every(r => noOk(r.no))) return 'bad constraint number';
  if (M.seq !== undefined && !(isObj(M.seq) && Object.values(M.seq).every(n => Number.isInteger(n) && n >= 0))) return 'bad counters';
  if (M.glossary !== undefined && (!Array.isArray(M.glossary) || !M.glossary.every(g => isObj(g) && idOk(g.id) && str(g.term) && g.term.length > 0 && g.term.length <= 300 && !CONTROL.test(g.term) && (g.abbr === undefined || plain(g.abbr)) && opt(g, 'def') && (g.cat === undefined || plain(g.cat)) && (g.steward === undefined || plain(g.steward)) && (g.status === undefined || ['draft', 'approved', 'deprecated'].includes(g.status)) && (g.syn === undefined || (Array.isArray(g.syn) && g.syn.length <= 50 && g.syn.every(plain)))))) return 'bad glossary';
  if (M.naming !== undefined && !(isObj(M.naming) && ['any', 'snake', 'camel', 'pascal'].includes(M.naming.style || 'any') && (M.naming.requireTerms === undefined || typeof M.naming.requireTerms === 'boolean'))) return 'bad naming standard';
  const ids = new Set(), aids = new Set(), iids = new Set();
  for (const e of M.e) {
    if (!isObj(e) || !idOk(e.id) || !plain(e.n) || !Number.isFinite(e.x) || !Number.isFinite(e.y) || !Array.isArray(e.a) || (e.pn !== undefined && !plain(e.pn)) || (e.pkn !== undefined && !(plain(e.pkn) && e.pkn.length <= 200)) || !opt(e, 'd') || (e.col !== undefined && !(str(e.col) && /^#[0-9a-fA-F]{6}$/.test(e.col))) || (str(e.d) && separatorLine(e.d))) return 'bad entity (a description may not contain a line with only GO or /, or starting with : or !!, or a line with only a dot)';
    if (ids.has(e.id)) return 'duplicate id ' + e.id;
    ids.add(e.id);
    for (const a of e.a) {
      if (!isObj(a) || !idOk(a.id) || !plain(a.n) || aids.has(a.id) || (a.pn !== undefined && !plain(a.pn)) || (a.pt !== undefined && !(isObj(a.pt) && Object.values(a.pt).every(str))) || (a.def !== undefined && !str(a.def)) || (a.gbd !== undefined && typeof a.gbd !== 'boolean') || (a.dsave !== undefined && a.dsave !== true) || (a.rn !== undefined && !(str(a.rn) && a.rn.length <= 128 && !CONTROL.test(a.rn))) || (a.cap !== undefined && !(isObj(a.cap) && Object.entries(a.cap).every(([k, v]) => ['aw', 'pn'].includes(k) && Number.isFinite(v) && v >= 0 && v <= (k === 'pn' ? 100 : 1e9)))) || (a.seed !== undefined && !Number.isSafeInteger(a.seed)) || (a.inc !== undefined && !Number.isSafeInteger(a.inc)) || !opt(a, 'd') || (str(a.d) && separatorLine(a.d)) || (a.dom !== undefined && !doms.has(a.dom))) return (str(a.d) && separatorLine(a.d) ? 'a description may not contain a line with only GO or /, or starting with : or !!, or a line with only a dot (' : 'bad attribute (') + e.n + ')';
      if (a.fk !== undefined && !(isObj(a.fk) && str(a.fk.rel) && str(a.fk.ref) && [a.fk.role, a.fk.crole, a.fk.col].every(v => v === undefined || (plain(v) && v.length <= 128)) && ['nat', 'ov', 'nul'].every(k => a.fk[k] === undefined || typeof a.fk[k] === 'boolean') && (a.fk.ns === undefined || (isObj(a.fk.ns) && Object.keys(a.fk.ns).every(k => (k === 'd' || k === 'note') && str(a.fk.ns[k])))) && (a.fk.also === undefined || Array.isArray(a.fk.also)))) return 'bad foreign key column (' + e.n + ')';
      aids.add(a.id);
    }
  }
  for (const e of M.e) {
    if (e.idx === undefined) continue;
    if (!Array.isArray(e.idx)) return 'bad indexes in ' + e.n;
    for (const i of e.idx) {
      if (!isObj(i) || !idOk(i.id) || !plain(i.n) || (i.pn !== undefined && !plain(i.pn)) || iids.has(i.id) || !Array.isArray(i.cols) || !i.cols.every(c => e.a.some(a => a.id === c))) return 'bad index in ' + e.n;
      iids.add(i.id);
    }
  }
  const rids = new Set();
  for (const r of M.r) {
    if (!isObj(r) || !idOk(r.id) || !ids.has(r.p) || !ids.has(r.c) || rids.has(r.id)) return 'bad relationship';
    if (r.card !== undefined && !['1:N', '1:1', 'N:M'].includes(r.card)) return 'bad cardinality';
    const rp = relProblem(r); if (rp) return rp;
    if (r.sub !== undefined && !['x', 'i'].includes(r.sub)) return 'bad subtype kind';
    if (!opt(r, 'd')) return 'bad relationship description';
    for (const k of ['vp', 'vc']) if (r[k] !== undefined && !(plain(r[k]) && r[k].length <= 200)) return 'bad verb phrase';
    rids.add(r.id);
  }
  const sp = subtypeClusterProblem(M, ids, rids, aids); if (sp) return sp;
  const vp = viewStructureProblem(M, ids, aids); if (vp) return vp;
  const cids = new Set(), linkedE = new Set(), linkedR = new Set(), taken = new Set([...ids, ...rids, ...(M.views || []).map(v => v.id), ...(M.sc || []).map(c => c.id), ...(M.vr || []).map(v => v.id)]);
  if (M.concepts !== undefined) {
    if (!Array.isArray(M.concepts)) return 'bad concepts';
    for (const c of M.concepts) {
      if (!isObj(c) || !idOk(c.id) || taken.has(c.id) || cids.has(c.id) || !plain(c.n) || !opt(c, 'd') || (str(c.d) && separatorLine(c.d)) || !Number.isFinite(c.x) || !Number.isFinite(c.y)) return 'bad concept';
      if (c.e !== undefined && (!ids.has(c.e) || linkedE.has(c.e))) return 'a concept is linked to an entity that does not exist (or to one another concept already uses)';
      if (c.e !== undefined) linkedE.add(c.e);
      cids.add(c.id);
    }
  }
  if (M.crels !== undefined) {
    if (!Array.isArray(M.crels) || (M.crels.length && !M.concepts)) return 'bad concept relationships';
    const crids = new Set();
    for (const r of M.crels) {
      if (!isObj(r) || !idOk(r.id) || taken.has(r.id) || cids.has(r.id) || crids.has(r.id) || !cids.has(r.a) || !cids.has(r.b)) return 'bad concept relationship';
      if (!['1:N', '1:1', 'N:M'].includes(r.card) || (r.sub !== undefined && !['x', 'i'].includes(r.sub))) return 'bad concept relationship cardinality';
      for (const k of ['v1', 'v2']) if (r[k] !== undefined && (!plain(r[k]) || r[k].length > 200)) return 'bad verb phrase';
      if (r.r !== undefined && (!rids.has(r.r) || linkedR.has(r.r))) return 'a concept relationship is linked to a relationship that does not exist (or to one already used)';
      if (r.r !== undefined) linkedR.add(r.r);
      crids.add(r.id);
    }
  }
  const objIds = new Set([...ids, ...(M.views || []).map(v => v.id), ...cids]);
  if (M.diagrams !== undefined) {
    if (!Array.isArray(M.diagrams)) return 'bad diagrams';
    const dids = new Set();
    for (const d of M.diagrams) {
      if (!isObj(d) || !idOk(d.id) || dids.has(d.id) || !plain(d.n) || (d.d !== undefined && (!str(d.d) || d.d.length > 5000 || NOTE_BAD.test(d.d))) || !Array.isArray(d.objs) || !d.objs.every(o => isObj(o) && objIds.has(o.id) && Number.isFinite(o.x) && Number.isFinite(o.y))) return 'bad diagram';
      if (d.inh !== undefined && d.inh !== true) return 'bad diagram inherit flag';
      if (d.par !== undefined && !(idOk(d.par) && d.par !== d.id && M.diagrams.some(x => x.id === d.par))) return 'bad diagram parent';
      if (d.ha !== undefined && !(isObj(d.ha) && Object.entries(d.ha).every(([k, v]) => idOk(k) && Array.isArray(v) && v.length <= 5000 && v.every(i => idOk(i) && aids.has(i))))) return 'bad hidden attributes';
      if (d.disp !== undefined && !(isObj(d.disp) && Object.keys(d.disp).length <= 60 && Object.entries(d.disp).every(([k, v]) => /^[a-z]{1,10}$/.test(k) && (typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' && /^[\w ]{1,30}$/.test(v)))))) return 'bad diagram display options'; // Apply To: the display options this sub model uses
      dids.add(d.id);
    }
    for (const d of M.diagrams) for (let x = d, n = 0; x.par; x = M.diagrams.find(y => y.id === x.par)) if (++n > M.diagrams.length) return 'bad diagram parent'; // a parent chain that loops
  }
  for (const e of M.e) for (const a of e.a) if (a.fk && fkLinks(a).some(l => !aids.has(l.ref) || !rids.has(l.rel))) return 'dangling foreign key in ' + e.n;
  { const cyc = fkCircle(M); if (cyc) return 'foreign key columns in ' + cyc + ' copy one another in a circle'; }
  const lin = lineageProblem(M);
  if (lin) return lin;
  const meta = metaProblem(M); if (meta) return meta;
  const raw = rawProblems(M);
  if (raw.length) return 'unsafe SQL: ' + raw[0].msg;
  return MOUNTS.has(M) ? null : ownedProblem(M); // (a working model is the independent model's own lists: its extra checks, ids and sources, are made on the file's model: ownedProblem(rootOf(M), id))
}

// What a macro may ask the page to do besides changing the model (automation.js view()): zoom in percent, display options of the diagram on screen, the selected ids. The sandbox's answer is untrusted: this keeps the safe part.
function cleanMacroView(v) {
  const o = {}; if (!v || typeof v !== 'object' || Array.isArray(v)) return o;
  if (Number.isFinite(v.zoom) && v.zoom >= 10 && v.zoom <= 400) o.zoom = v.zoom;
  if (v.disp && typeof v.disp === 'object' && !Array.isArray(v.disp)) { o.disp = {}; for (const [k, x] of Object.entries(v.disp).slice(0, 60)) if (/^[a-z]{1,10}$/.test(k) && (typeof x === 'boolean' || Number.isFinite(x) || (typeof x === 'string' && /^[\w ]{1,30}$/.test(x)))) o.disp[k] = x; }
  if (Array.isArray(v.select)) o.select = v.select.filter(i => typeof i === 'string' && /^[\w-]{1,64}$/.test(i)).slice(0, 5000);
  return o;
}

if (typeof module !== 'undefined') module.exports = { aiCopyHoldback, aiUntrace, aiHeldCols, descMark, markTyped, submodelScope, identRing, ORA_STORE_NUMS, ORA_STORE_FLAGS, ORA_PART_TYPES, armDup, armRel, dupAsks, keepCounters, burnRelNo, colNameFor, setFkCol, tableNameFor, tableNameProblem, placeFk, attrOrder, keysFirst, setAttrOrder, cleanMacroView, propSets, propsProblem, copyYear, PP_NH, setPlatform, platProblem, migratePlatforms, DRAW_ARROWS, DRAW_LINES, DRAW_SHAPES, drawProblem, dropDraw, pruneDraw, CX_ENT_LIST, CX_ATTR_LIST, COLOR_ROLES, COLOR_INHERIT, ENT_CATS, colorsProblem, FONT_ROLES, fontsProblem, fkNul, parentKey, newEntNo, entNameProblem, entNameMax, ENT_NAME_LEN, fkLinks, fkKeys, linkOf, fkCols, setLinks, syncFks, numberObjects, fkPlan, termText, copyEntities, pasteEntities, PROC_KINDS, PRIVS, SEC_CLASSES, ATT_TYPES, entityExtraProblem, syncPhysical, activatePhysical, ensurePhysical, addPhysical, delPhysical, physicalView, withOwned, activeView, isOwned, ownedProblem, mountOwned, aiView, rootOf, isMounted, mountedId, ownedSources, OWN_PARTS, OWN_LOGICAL, relatedOf, createSubmodel, setSubmodelMembers, submodelKids, submodelTree, delSubmodel, conOf, crelOf, syncConcepts, addConcept, addCrel, delCrel, delConcept, genConcepts, realize, realizeConcept, realizeRel, pruneFlows, pruneLineage, migrateLineage, ruleValueProblem, SRC_TYPES, RULE_TYPES, RULE_TEXT_TYPES, CONN_KEYS, LINEAGE_LIMITS, delSystem, separatorLine, CLIENTWORD, joinClientLines, TARGETS, CONTROL, fragmentProblem, viewProblem, balanced, rawProblems, uid, ent, attr, root, domainOf, udtOf, typeSrc, type, ATT_VT, addRel, setRelType, setRole, deleteRel, relType, relOpt, relChildOpt, relCard, relCardN, relIsOneToOne, relCardText, relFkPairs, setRelCard, migrateRels, REL_NAME, resolveNM, delAttr, delRel, detachRel, delEntity, delView, delDomain, delDomainFolder, setIdent, setSub, CAP_PER, PRINCIPAL, validate, SUB_DEFAULT_MEM, SUB_TYPE_TEXT, SUB_MEM_TEXT, SUB_OWN_KEY_WARNING, clusterOf, clusterRels, subtypeLink, clusterText, subtypeProblem, addSubtypes, addToCluster, removeFromCluster, delCluster, setCluster, dissolveSubtype, pruneClusters, migrateSubtypes, demoteOwnKeys, viewById, viewCycle, isStructured, viewAlias, newViewName, addViewTable, addView, addViewRel, delViewRel, dropViewSource, syncViewRels, viewReads, udmProblem, pruneUdm, udmIds, UDM_MAX };