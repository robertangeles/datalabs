// Shared pieces of the fuzz tests (plain Node, no dependency): a seeded PRNG, invented-name pools, a stable stringify,
// the random model builder that mirrors the page's edits (app.js commit()), and the invariant checks.
// Everything is reproducible by seed: Math.random is replaced by the seeded stream while a sequence runs (model.js uid() uses it).
const MD = require('../../model.js'), DDL = require('../../ddl.js'), TM = require('../../typemap.js'), PL = require('../../platforms.js'), AMV = require('../../attrmove.js'), P = require('../../ddlparse.js');

// ---- seeded PRNG (mulberry32) ----
function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const r = {
    next, int: n => Math.floor(next() * n), bool: (p = 0.5) => next() < p, pick: l => l[Math.floor(next() * l.length)],
    chance: p => next() < p, range: (a, b) => a + Math.floor(next() * (b - a + 1)),
    shuffle: l => { const o = [...l]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; },
  };
  return r;
}
// Run fn with Math.random replaced by the stream of `r`.
function seeded(r, fn) { const was = Math.random; Math.random = r.next; try { return fn(); } finally { Math.random = was; } }

// ---- invented names: plain, spaced, reserved words, quotes, mixed case, non-ASCII ----
const WORDS = ['Customer', 'Order', 'Order Line', 'product', 'Invoice', 'select', 'Table', 'user', 'group', 'Ship To', 'Region', 'Account', 'Ledger', 'Item', 'Supplier', 'Warehouse', 'Café', 'Größe', "O'Brien", 'a"b', 'x y z', 'ID', 'Name', 'Date', 'Index', 'order', 'CUSTOMER', 'Line-Item', 'a.b', '2nd', 'my_table', 'Employee', 'Dept', 'Project', 'Task'];
const ATTRS = ['id', 'Id', 'Code', 'Name', 'Created At', 'amount', 'Amount', 'select', 'order', 'Total', 'Status', 'note', 'col"q', "it's", 'Größe', 'x y', 'Key', 'Seq No', 'unit_price', 'Qty', 'desc', 'from', 'Email Address', 'zip'];
const LTYPES = ['CHAR(10)', 'VARCHAR(40)', 'INTEGER', 'BIGINT', 'SMALLINT', 'DECIMAL(10,2)', 'NUMERIC(12,4)', 'DATE', 'TIMESTAMP', 'TEXT', 'BIT', 'FLOAT', 'DOUBLE PRECISION', 'NCHAR(8)', 'NVARCHAR(30)', 'UUID', 'XML', 'JSON', 'VARBINARY', 'TIME', 'SERIAL', 'MONEY'];
const DEFAULTS = [undefined, undefined, undefined, '0', "'x'", 'CURRENT_TIMESTAMP', "'it''s'"];

// ---- canonical text of a model: keys sorted, so "byte-identical" does not depend on property order ----
function stable(v) {
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
// the first place two models differ, as a path
function diffPath(a, b, path = '') {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
  if (a && typeof a === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (a[k] === undefined && b[k] === undefined) continue; const d = diffPath(a[k], b[k], path + '/' + k); if (d) return d; } return null; }
  return a === b ? null : `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}
// a model with its lists of identified objects in id order (the repository format writes them that way: the order of M.e is not kept, and is not meaningful)
const canon = M => { const c = JSON.parse(stable(M)); for (const k of Object.keys(c)) if (Array.isArray(c[k]) && !c[k].length) delete c[k]; else if (Array.isArray(c[k]) && c[k].every(o => o && typeof o === 'object' && typeof o.id === 'string')) c[k].sort((x, y) => (x.id < y.id ? -1 : 1)); for (const d of c.diagrams || []) d.objs.sort((x, y) => (x.id < y.id ? -1 : 1)); return c; }; // (empty lists are absent lists; the diagram's objects are kept as a map by id)
const clone = M => JSON.parse(JSON.stringify(M));
const lc = s => String(s).toLowerCase();
const ent = (M, id) => M.e.find(e => e.id === id);

// ---- the page's commit(): foreign keys follow, concepts follow, physical settings are written back ----
function commit(M) { MD.syncFks(M); MD.syncConcepts(M); MD.syncPhysical(M); }

// A session mirrors the page: history of snapshots (app.js snap / commit / go / restoreM), the counters' ledger, and the model.
function session(r, o = {}) {
  const S = { r, M: { v: 2, e: [], r: [], views: [], target: o.target || 'postgres' }, hist: [], hi: 0, ledger: { e: new Map(), r: new Map() }, seq: { e: 0, r: 0 }, log: [] };
  S.snap = () => JSON.stringify(MD.rootOf(S.M));
  S.hist = [S.snap()];
  S.record = () => { const s = S.snap(); if (s !== S.hist[S.hi]) { S.hist.splice(S.hi + 1); S.hist.push(s); S.hi++; } };
  S.restore = i => { const o2 = JSON.parse(S.hist[i]); MD.keepCounters(MD.rootOf(S.M), o2); S.M = o2; S.hi = i; };
  return S;
}

// ---- the operations (each returns false when it declines, as the page's own checks would) ----
function entName(S) { const r = S.r; for (let i = 0; i < 8; i++) { const n = r.pick(WORDS) + (r.chance(0.3) ? ' ' + r.int(99) : ''); if (!MD.entNameProblem(S.M, n)) return n; } return null; }
const pickE = S => (S.M.e.length ? S.r.pick(S.M.e) : null);
const pickA = (S, f = () => true) => { const l = S.M.e.flatMap(e => e.a.filter(f).map(a => [e, a])); return l.length ? S.r.pick(l) : null; };
const attrNameFree = (e, n, self) => !e.a.some(a => a !== self && lc(MD.colNameFor(a)) === lc(n)) && !e.a.some(a => a !== self && lc(a.n) === lc(n));

const OPS = {
  createEntity(S) { const M = S.M, no = MD.newEntNo(M), n = S.r.chance(0.5) ? 'Entity' + no : entName(S); if (!n || MD.entNameProblem(M, n)) return false; const e = { id: MD.uid(), n, no, x: S.r.int(900), y: S.r.int(600), a: [] }; M.e.push(e); if (S.r.chance(0.8)) OPS._key(S, e); return true; },
  _key(S, e) { const n = S.r.pick(['id', 'Id', 'Code', 'Key', 'Seq No']); if (!attrNameFree(e, n)) return false; e.a.push({ id: MD.uid(), n, t: S.r.pick(['INTEGER', 'CHAR(10)', 'BIGINT', 'VARCHAR(20)']), pk: true }); return true; },
  renameEntity(S) { const e = pickE(S); if (!e) return false; const n = entName(S); if (!n || MD.entNameProblem(S.M, n, e.id)) return false; e.n = n; return true; },
  deleteEntity(S) { const e = pickE(S); if (!e) return false; MD.delEntity(S.M, e.id, { native: S.r.chance(0.3) }); return true; },
  addAttr(S) {
    const e = pickE(S); if (!e) return false; const n = S.r.pick(ATTRS) + (S.r.chance(0.2) ? '_' + S.r.int(9) : ''); if (!attrNameFree(e, n)) return false;
    const a = { id: MD.uid(), n, t: S.r.pick(LTYPES), pk: false }; if (S.r.chance(0.3)) a.nn = true; if (S.r.chance(0.15)) a.uq = true; const d = S.r.pick(DEFAULTS); if (d !== undefined) a.def = d; if (S.r.chance(0.2)) a.d = 'A note about ' + n;
    if (S.r.chance(0.2)) a.pk = true; e.a.splice(S.r.int(e.a.length + 1), 0, a); return true;
  },
  renameAttr(S) { const x = pickA(S); if (!x) return false; const n = S.r.pick(ATTRS) + (S.r.chance(0.3) ? '_' + S.r.int(9) : ''); if (!attrNameFree(x[0], n, x[1])) return false; x[1].n = n; return true; },
  deleteAttr(S) { const x = pickA(S); if (!x) return false; MD.delAttr(S.M, x[1].id); return true; },
  changeType(S) { const x = pickA(S, a => !a.fk); if (!x) return false; x[1].t = S.r.pick(LTYPES); delete x[1].pt; return true; },
  toggleNull(S) { const x = pickA(S, a => !a.pk); if (!x) return false; if (x[1].nn) delete x[1].nn; else x[1].nn = true; return true; },
  togglePk(S) { const x = pickA(S, a => !a.fk); if (!x) return false; x[1].pk = !x[1].pk; if (!x[1].pk) delete x[1].ai; return true; },
  moveAttr(S) { const x = pickA(S), te = pickE(S); if (!x || !te) return false; const r = AMV.drop(S.M, x[1].id, te.id, { copy: S.r.chance(0.3), area: S.r.pick(['name', 'key', 'nonkey']), after: te.a.length && S.r.chance(0.6) ? S.r.pick(te.a).id : null }); return !r.error; },
  addRel(S, kind) {
    const M = S.M; if (M.e.length < 1) return false; const p = S.r.pick(M.e), c = kind === 'recursive' ? p : S.r.pick(M.e);
    const o = { ident: { ident: true }, nonid: {}, nonido: { opt: true }, one: { opt: true, cd: 'zo' }, nm: { card: 'N:M' }, recursive: {}, dup: {}, om: { cd: 'om' }, n: { cd: 'n', cn: 1 + S.r.int(5) } }[kind || S.r.pick(['ident', 'nonid', 'nonido', 'one', 'nm', 'om', 'n'])];
    const resolve = {}; if (p === c || kind === 'dup') for (const k of p.a.filter(a => a.pk)) resolve[k.id] = { action: 'role', name: lc(p.n).replace(/\W+/g, '_') + '_' + S.r.int(999) + lc(k.n).replace(/\W+/g, '_') };
    return !!MD.addRel(M, p.id, c.id, { ...o, resolve });
  },
  addDupRel(S) { const r = S.M.r.filter(x => x.card !== 'N:M' && x.p !== x.c); if (!r.length) return false; const x = S.r.pick(r), role = {}; for (const k of MD.parentKey(S.M, x)) role[k.id] = { action: 'role', name: 'dup_' + S.r.int(9999) + '_' + k.n }; return !!MD.addRel(S.M, x.p, x.c, { resolve: S.r.chance(0.5) ? role : undefined }); },
  deleteRel(S) { if (!S.M.r.length) return false; MD.deleteRel(S.M, S.r.pick(S.M.r).id, { native: S.r.chance(0.3) }); return true; },
  setRelType(S) { const r = S.M.r.filter(x => !x.sc); if (!r.length) return false; const x = S.r.pick(r); MD.setRelType(S.M, x.id, S.r.pick(['ident', 'nonid', 'nm']), {}); return true; },
  setRole(S) { const x = S.M.r.filter(r => r.card !== 'N:M'); if (!x.length) return false; const r = S.r.pick(x), ks = MD.parentKey(S.M, r); if (!ks.length) return false; return MD.setRole(S.M, r.id, S.r.pick(ks).id, S.r.chance(0.2) ? '' : 'role' + S.r.int(99)); },
  subtype(S) { const M = S.M; if (!M.e.length) return false; const p = S.r.pick(M.e); if (!p.a.some(a => a.pk)) OPS._key(S, p); let cs = S.r.shuffle(M.e.filter(e => e !== p && !e.a.some(a => a.pk))).slice(0, 1 + S.r.int(2)); if (!cs.length || S.r.chance(0.3)) { const no = MD.newEntNo(M), n = 'Sub' + no, e = { id: MD.uid(), n, no, x: S.r.int(900), y: S.r.int(600), a: [] }; if (MD.entNameProblem(M, n)) return false; M.e.push(e); cs = [e]; } if (M.sc && M.sc.length && S.r.chance(0.4)) { const sc = S.r.pick(M.sc); return !MD.addToCluster(M, sc.id, cs[0].id).error; } const r = MD.addSubtypes(M, p.id, cs.map(e => e.id), { type: S.r.pick(['c', 'i']), mem: S.r.pick(['x', 'i']) }); return !!r.sc; },
  clusterOp(S) { const M = S.M; if (!M.sc || !M.sc.length) return false; const sc = S.r.pick(M.sc), k = S.r.int(4); if (k === 0) MD.delCluster(M, sc.id); else if (k === 1) MD.setCluster(M, sc.id, { type: S.r.pick(['c', 'i']), mem: S.r.pick(['x', 'i']) }); else if (k === 2) { const l = MD.clusterRels(M, sc.id); MD.removeFromCluster(M, S.r.pick(l).id, { native: S.r.chance(0.5) }); } else { const l = MD.clusterRels(M, sc.id); MD.dissolveSubtype(M, S.r.pick(l).c); } return true; },
  addDomain(S) { const M = S.M, d = { id: MD.uid(), n: 'Dom ' + S.r.int(99), t: S.r.pick(LTYPES) }; (M.domains = M.domains || []).push(d); const x = pickA(S, a => !a.fk && !a.dom); if (x && S.r.chance(0.7)) x[1].dom = d.id; return true; },
  delDomain(S) { const l = S.M.domains || []; if (!l.length) return false; MD.delDomain(S.M, S.r.pick(l).id); return true; },
  addIndex(S) { const e = pickE(S); if (!e || !e.a.length) return false; const cols = S.r.shuffle(e.a).slice(0, 1 + S.r.int(2)).map(a => a.id); (e.idx = e.idx || []).push({ id: MD.uid(), n: 'IX ' + S.r.int(9999), cols, uq: S.r.chance(0.3) }); return true; },
  addAk(S) { const e = pickE(S); if (!e || !e.a.length) return false; const cols = S.r.shuffle(e.a.filter(a => !a.pk)).slice(0, 1 + S.r.int(2)).map(a => a.id); if (!cols.length) return false; (e.ak = e.ak || []).push({ id: MD.uid(), n: 'AK' + S.r.int(9999), cols }); return true; },
  setTableName(S) { const e = pickE(S); if (!e) return false; const n = S.r.pick(WORDS) + '_t' + S.r.int(99); if (MD.tableNameProblem(S.M, n, e.id)) return false; e.pn = n; return true; },
  addView(S) { const M = S.M; if (!M.e.length) return false; MD.addView(M, { tables: S.r.shuffle(M.e).slice(0, 1 + S.r.int(2)).map(e => e.id) }); return true; },
  delView(S) { const l = S.M.views || []; if (!l.length) return false; MD.delView(S.M, S.r.pick(l).id); return true; },
  submodel(S) {
    const M = S.M, k = S.r.int(4), ds = M.diagrams || [];
    if (k === 0 && M.e.length) { const par = ds.length && S.r.chance(0.4) ? S.r.pick(ds).id : undefined; MD.createSubmodel(M, 'Area ' + S.r.int(99), S.r.shuffle(M.e).slice(0, 1 + S.r.int(3)).map(e => e.id), par); return true; }
    if (k === 1 && ds.length) { MD.setSubmodelMembers(M, S.r.pick(ds).id, S.r.shuffle(M.e).slice(0, S.r.int(4)).map(e => e.id)); return true; }
    if (k === 2 && ds.length) { MD.delSubmodel(M, S.r.pick(ds).id); if (!M.diagrams.length) delete M.diagrams; return true; }
    if (k === 3 && ds.length && M.e.length) { const d = S.r.pick(ds), r2 = S.r.pick(M.e); if (!d.objs.some(o => o.id === r2.id)) d.objs.push({ id: r2.id, x: r2.x, y: r2.y }); return true; }
    return false;
  },
  copyPaste(S) { const M = S.M; if (!M.e.length) return false; const ids = S.r.shuffle(M.e).slice(0, 1 + S.r.int(3)).map(e => e.id), clip = MD.copyEntities(M, ids); return MD.pasteEntities(M, JSON.parse(JSON.stringify(clip))).length > 0; },
  concepts(S) { if (!S.M.e.length) return false; MD.genConcepts(S.M); return true; },
  inherit(S) { const ds = S.M.diagrams || []; if (!ds.length) return false; const d = S.r.pick(ds); if (d.inh) delete d.inh; else d.inh = true; return true; },
  nestedSubmodel(S) { const M = S.M, ds = M.diagrams || []; if (!ds.length || !M.e.length) return false; const par = S.r.pick(ds).id; const d = MD.createSubmodel(M, 'Nested ' + S.r.int(99), S.r.shuffle(M.e).slice(0, 1 + S.r.int(3)).map(e => e.id), par); MD.setSubmodelMembers(M, d.id, S.r.shuffle(M.e).slice(0, S.r.int(4)).map(e => e.id), { near: S.r.bool(), h: () => 60 + S.r.int(100) }); return true; },
  entityStyle(S) { const e = pickE(S); if (!e) return false; const hex = () => '#' + S.r.int(0xffffff).toString(16).padStart(6, '0'); const k = S.r.int(5); if (k === 0) e.bg = hex(); else if (k === 1) e.cmt = [{ t: 'Note ' + S.r.int(99), u: 'me', d: '2024-05-0' + (1 + S.r.int(8)) }]; else if (k === 2) e.sz = { w: 100 + S.r.int(300), h: 60 + S.r.int(200) }; else if (k === 3 && e.a.length) { e.rs = e.rs || {}; e.rs[S.r.pick(e.a).id] = { c: hex() }; } else e.fc = { en: hex() }; return true; },
  clusterComment(S) { const l = S.M.sc || []; if (!l.length) return false; S.r.pick(l).cmt = [{ t: 'Why ' + S.r.int(99) }]; return true; },
  usersRoles(S) { const M = S.M, n = 'User_' + S.r.int(9999), k = S.r.int(3); if (k === 0) (M.dbusers = M.dbusers || []).push({ id: MD.uid(), n, login: n.toLowerCase(), pw: 'pw' + S.r.int(99), rl: M.dbroles && M.dbroles.length ? [S.r.pick(M.dbroles).n] : undefined, def: S.r.chance(0.3) ? 'CREATE USER ' + n : undefined, ...(S.r.chance(0.3) ? { lock: true } : {}) }); else if (k === 1) (M.dbroles = M.dbroles || []).push({ id: MD.uid(), n: 'Role_' + S.r.int(9999), ni: S.r.chance(0.3) }); else { const l = S.r.chance(0.5) ? M.dbusers : M.dbroles; if (!l || !l.length) return false; l.splice(S.r.int(l.length), 1); } for (const k2 of ['dbusers', 'dbroles']) { if (M[k2]) { M[k2].forEach(u => { if (u.rl === undefined) delete u.rl; if (u.def === undefined) delete u.def; }); if (!M[k2].length) delete M[k2]; } } return true; },
  grant(S) { const e = pickE(S), u = S.M.dbusers; if (!e || !u || !u.length) return false; (e.gr = e.gr || []).push({ id: MD.uid(), to: S.r.pick(u).n, priv: S.r.shuffle(MD.PRIVS).slice(0, 1 + S.r.int(3)) }); return true; },
  storage(S) { const e = pickE(S); if (!e) return false; e.st = { ...(S.r.chance(0.5) ? { ts: 'ts_' + S.r.int(99) } : {}), ora: { pctFree: S.r.int(50), ...(S.r.chance(0.4) ? { cache: true } : {}), ...(S.r.chance(0.3) ? { buf: S.r.pick(['KEEP', 'RECYCLE', 'DEFAULT']) } : {}) }, ...(e.a.length && S.r.chance(0.4) ? { part: [S.r.pick(e.a).id] } : {}) }; return true; },
  armDup(S) { const ids = new Set(S.M.e.flatMap(e => e.a.map(a => a.id))); MD.armDup(S.M, ids); return true; },
  nameFlag(S) { const r = S.M.r; if (!r.length) return false; const x = S.r.pick(r); if (x.cfz) delete x.cfz; else x.cfz = true; return true; },
  setTarget(S) { S.M.target = S.r.pick(['postgres', 'mysql', 'sqlite', 'oracle', 'sqlserver']); delete S.M.platform; delete S.M.version; delete S.M.mapping; return true; },
};
const OP_NAMES = Object.keys(OPS).filter(k => k[0] !== '_');
const WEIGHT = { createEntity: 5, addAttr: 6, addRel: 13, renameAttr: 3, changeType: 2, togglePk: 2, subtype: 3, clusterOp: 2, deleteEntity: 1, deleteAttr: 1, deleteRel: 1, delDomain: 0.5, delView: 0.5, addDupRel: 2, setRole: 2, setRelType: 1.5, setTarget: 0.4, concepts: 0.4, submodel: 3, nestedSubmodel: 2, inherit: 2, usersRoles: 1.5, grant: 1, storage: 1 };
const BAG = OP_NAMES.flatMap(n => Array(Math.round((WEIGHT[n] || 1) * 2)).fill(n));
const REL_KINDS = ['ident', 'nonid', 'nonido', 'one', 'nm', 'recursive', 'om', 'n'];

// ---- invariants ----
function refIds(M) { // every id an object may name
  const s = new Set([...M.e.map(e => e.id), ...M.e.flatMap(e => e.a.map(a => a.id)), ...M.r.map(r => r.id)]); return s;
}
function wrap(msg, S, step, extra) { const e = new Error(`${msg}\n  seed=${S.seed} step=${step} ops=${S.log.slice(-6).join(' > ')}${extra ? '\n' + extra : ''}${process.env.ER_FUZZ_DUMP ? '\n  before the step: ' + S.before + '\n  after: ' + JSON.stringify(S.M) : ''}`); e.fuzz = true; return e; }
function invariants(S, step) {
  const M = S.M, fail = (m, x) => { throw wrap(m, S, step, x); };
  const bad = MD.validate(M); if (bad) fail('validator refused the model: ' + bad);
  const aids = new Set(M.e.flatMap(e => e.a.map(a => a.id))), eids = new Set(M.e.map(e => e.id)), rids = new Set(M.r.map(r => r.id)), rel = new Map(M.r.map(r => [r.id, r]));
  // no dangling references
  for (const e of M.e) for (const a of e.a) for (const l of MD.fkLinks(a)) { if (!aids.has(l.ref) || !rids.has(l.rel)) fail('dangling foreign key ' + e.n + '.' + a.n); const r = rel.get(l.rel); if (r.c !== e.id) fail('foreign key in the wrong table ' + e.n + '.' + a.n); }
  for (const e of M.e) { for (const i of e.idx || []) for (const c of i.cols) if (!e.a.some(a => a.id === c)) fail('index column gone in ' + e.n); for (const k of e.ak || []) for (const c of k.cols) if (!e.a.some(a => a.id === c)) fail('alternate key column gone in ' + e.n); }
  for (const c of M.sc || []) { if (!eids.has(c.p) || !M.r.some(r => r.sc === c.id)) fail('cluster without supertype or member'); if (c.disc && !ent(M, c.p).a.some(a => a.id === c.disc)) fail('cluster discriminator gone'); }
  for (const r of M.r) if (r.sc && !(M.sc || []).some(c => c.id === r.sc)) fail('relationship in a missing cluster');
  const objs = new Set([...eids, ...(M.views || []).map(v => v.id), ...(M.concepts || []).map(c => c.id)]);
  for (const d of M.diagrams || []) { for (const o of d.objs) if (!objs.has(o.id)) fail('submodel holds a missing object'); if (d.par && !M.diagrams.some(x => x.id === d.par)) fail('submodel parent gone'); }
  for (const v of M.views || []) for (const t of v.tb || []) if (!eids.has(t.e) && !(M.views || []).some(w => w.id === t.e)) fail('view reads a missing table');
  for (const c of M.concepts || []) if (c.e && !eids.has(c.e)) fail('concept linked to a missing entity');
  for (const e of M.e) for (const a of e.a) if (a.dom && !(M.domains || []).some(d => d.id === a.dom)) fail('column bound to a missing domain');
  for (const r of M.r) if (r.ident && r.card !== 'N:M' && r.p !== r.c && MD.identRing(M, r.p, r.c, r.id)) fail('identifying relationships form a ring through ' + r.id);
  // names
  const seen = new Set(); for (const e of M.e) { const k = lc(e.n); if (seen.has(k)) fail('entity name used twice: ' + e.n); seen.add(k); }
  const tn = new Set(); for (const e of M.e) if (!e.lo) { const k = lc(MD.tableNameFor(e)); if (tn.has(k)) fail('table name used twice: ' + k); tn.add(k); }
  for (const e of M.e) { const cn = new Set(); for (const a of e.a) { const k = lc(MD.colNameFor(a)); if (cn.has(k)) fail('column name used twice in ' + e.n + ': ' + k); cn.add(k); } const an = new Set(); for (const a of e.a) { const k = lc(a.n); if (an.has(k)) fail('attribute name used twice in ' + e.n + ': ' + k); an.add(k); } }
  // counters: never decrease, numbers never reused by a different object
  const sq = M.seq || {}; for (const k of ['e', 'r']) { if ((sq[k] || 0) < S.seq[k]) fail('counter ' + k + ' went down: ' + sq[k] + ' < ' + S.seq[k]); S.seq[k] = Math.max(S.seq[k], sq[k] || 0); }
  for (const [list, led, k] of [[M.e, S.ledger.e, 'e'], [M.r, S.ledger.r, 'r']]) for (const o of list) { if (o.no === undefined) continue; if (o.no > (sq[k] || 0)) fail('number above the counter: ' + o.no); const w = led.get(o.no); if (w !== undefined && w !== o.id) fail('constraint number ' + k + o.no + ' reused by another object'); led.set(o.no, o.id); }
  // foreign key columns follow their parent keys
  for (const e of M.e) for (const a of e.a) if (a.fk && !a.fk.role && !a.fk.nat && !a.pn) { const k = MD.attr(M, a.fk.ref); if (k && a.n !== k.n && !e.a.some(x => x !== a && lc(x.n) === lc(k.n))) fail(`foreign key column ${e.n}.${a.n} did not follow its parent key ${k.n}`); }
}

// ---- generated DDL must look like SQL ----
const PROFILES = []; for (const f of PL.families({ gen: true })) for (const v of f.versions) PROFILES.push({ d: f.dialect, pf: PL.idOf(f, v), name: v.name });
function sqlProblem(text, d) {
  if (typeof text !== 'string') return 'not a string';
  for (const bad of ['undefined', '[object Object]', 'NaN', 'null,']) { const i = text.indexOf(bad); if (i >= 0 && !/^\s*(--|\/\*)/.test(text.slice(text.lastIndexOf('\n', i) + 1))) { const line = text.slice(text.lastIndexOf('\n', i) + 1, text.indexOf('\n', i)); if (!/^\s*--/.test(line) && !/'[^']*$/.test(line.slice(0, line.indexOf(bad)))) return 'contains ' + bad + ' in: ' + line.trim().slice(0, 120); } }
  const T = P.tokenize(/friendly_name = "/.test(text) ? text.replace(/\\./g, 'x') : text, d), // (BigQuery writes \" inside a double-quoted option string: the postgres tokenizer reads a backslash literally)
    at = i => T[i] || { k: '', v: '' }; let depth = 0;
  for (let i = 0; i < T.length; i++) {
    const t = T[i]; if (t.k === 'p' && t.v === '(') depth++; else if (t.k === 'p' && t.v === ')') { depth--; if (depth < 0) return 'unbalanced ) near ' + text.slice(Math.max(0, t.s - 40), t.s + 10); }
    // a table name is one quoted token, or a plain word with no spaces: whatever follows must be what the statement expects
    const w = x => x.k === 'w' ? x.v.toUpperCase() : '';
    if (w(t) === 'CREATE' && w(at(i + 1)) === 'TABLE') { let j = i + 2; if (w(at(j)) === 'IF') j += 3; j++; while (at(j).v === '.' && at(j).k === 'p') j += 2; if (!(at(j).k === 'p' && (at(j).v === '(' || at(j).v === ',')) && !['AS', 'LIKE', 'WITH', 'ENGINE', 'COMMENT', 'NO'].includes(w(at(j)))) return 'CREATE TABLE name not followed by ( near ' + text.slice(t.s, t.s + 80).replace(/\n/g, ' '); }
    if (w(t) === 'ALTER' && w(at(i + 1)) === 'TABLE') { let j = i + 2; j++; while (at(j).v === '.' && at(j).k === 'p') j += 2; if (!['ADD', 'DROP', 'ALTER', 'WITH', 'CHECK', 'NOCHECK', 'MODIFY', 'ENABLE', 'DISABLE'].includes(w(at(j)))) return 'ALTER TABLE name not followed by a clause near ' + text.slice(t.s, t.s + 80).replace(/\n/g, ' '); }
    if (w(t) === 'REFERENCES' && w(at(i + 1)) !== 'ON' && at(i + 1).v !== ',') { let j = i + 1; j++; while (at(j).v === '.' && at(j).k === 'p') j += 2; if (!(at(j).k === 'p' && at(j).v === '(') && d !== 'databricks') return 'REFERENCES name not followed by ( near ' + text.slice(t.s, t.s + 80).replace(/\n/g, ' '); }
  }
  if (depth !== 0) return 'unbalanced parentheses (' + depth + ')';
  return null;
}
// every platform we offer, default and with the owner: never throws, always SQL-looking
// a random set of the Generate Database options: every on/off option flipped at random, every list option set to a random value, users/roles/skip drawn from the model
function genOpts(r, M) {
  const g = {}; for (const [k, v] of Object.entries(DDL.GEN)) { if (DDL.GEN_ENUM[k]) { if (r.chance(0.5)) g[k] = r.pick(DDL.GEN_ENUM[k]); } else if (typeof v === 'boolean' && r.chance(0.5)) g[k] = !v; }
  if (r.chance(0.3)) g.users = (M.dbusers || []).map(u => u.id); if (r.chance(0.3)) g.roles = (M.dbroles || []).map(u => u.id); if (r.chance(0.2)) g.skip = M.e.slice(0, 1).map(e => e.id);
  delete g.pf; delete g.owner; return g;
}
function checkDdl(S, step, profiles = PROFILES, owners = [false, true]) {
  const M = S.M, extra = () => (S.r ? genOpts(S.r, M) : {});
  for (const p of profiles) for (const owner of owners) {
    let text; try { text = DDL.sql(clone(M), p.d, { ...extra(), pf: p.pf, owner }); } catch (e) { throw wrap(`DDL threw for ${p.name} (owner ${owner}): ${e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e}`, S, step); }
    const bad = sqlProblem(text, p.d); if (bad) throw wrap(`DDL for ${p.name} (owner ${owner}): ${bad}`, S, step);
  }
}

const STATS = { steps: 0, applied: 0, ops: {}, undo: 0, ddl: 0, last: { e: 0, r: 0, sc: 0, dom: 0, sub: 0, idx: 0 } };
function runSequence(seed, opts = {}) {
  const r = rng(seed), n = r.range(5, 40);
  return seeded(r, () => {
    const S = session(r, opts); S.seed = seed;
    for (let step = 0; step < n; step++) {
      const name = S.M.e.length < 3 && r.chance(0.6) ? 'createEntity' : r.pick(BAG);
      // undo / redo through the same snapshot mechanism as the page; the undone-then-redone model is byte-identical
      const before = S.snap(); S.before = before;
      let did;
      try {
        if (name === 'addRel') { const kind = r.pick(REL_KINDS); S.log.push('addRel:' + kind); did = OPS.addRel(S, kind); }
        else { S.log.push(name); did = OPS[name](S); }
        if (did) commit(S.M); else { const dirty = S.M; S.M = JSON.parse(before); MD.keepCounters(dirty, S.M); } // a refused edit leaves the model as it was (the page restores the snapshot: restoreM)
      } catch (e) { if (e.fuzz) throw e; throw wrap(`${name} threw: ${e && e.stack ? e.stack.split('\n').slice(0, 4).join(' | ') : e}`, S, step, 'model before:\n' + before.slice(0, 3000)); }
      const st = STATS.ops[name === 'addRel' ? S.log[S.log.length - 1] : name] || (STATS.ops[name === 'addRel' ? S.log[S.log.length - 1] : name] = [0, 0]); st[0]++; STATS.steps++; if (did) { st[1]++; STATS.applied++; }
      if (did) S.record();
      invariants(S, step);
      if (r.chance(0.18) && S.hi > 0) { // undo, check, redo, compare: the same restore as the page's Undo / Redo (keepCounters), the result must be the model that was undone
        STATS.undo++; const from = stable(JSON.parse(S.snap()));
        S.restore(S.hi - 1); S.log.push('undo'); invariants(S, step);
        S.restore(S.hi + 1); S.log.push('redo'); invariants(S, step);
        const after = stable(JSON.parse(S.snap())); if (after !== from) throw wrap('undo then redo did not restore the same model', S, step, 'before: ' + from.slice(0, 1500) + '\nafter:  ' + after.slice(0, 1500));
        if (r.chance(0.5)) { S.restore(S.hi - 1); S.log.push('undo (stay)'); invariants(S, step); } // the next edit branches the history, as the page does
      }
      if (step % 7 === 6) checkDdl(S, step, [r.pick(PROFILES)], [r.bool()]);
    }
    checkDdl(S, n, PROFILES.filter(p => PROFILES.findIndex(q => q.d === p.d) === PROFILES.indexOf(p)), [false, true]); // one profile per dialect, owner on and off
    if (seed % 9 === 0) checkDdl(S, n); // every platform version
    STATS.last.e += S.M.e.length; STATS.last.r += S.M.r.length; STATS.last.sc += (S.M.sc || []).length; STATS.last.dom += (S.M.domains || []).length; STATS.last.sub += (S.M.diagrams || []).length; STATS.last.idx += S.M.e.reduce((n, e) => n + (e.idx || []).length + (e.ak || []).length, 0);
    return S;
  });
}

module.exports = { canon, diffPath, STATS, rng, seeded, stable, clone, lc, ent, commit, session, OPS, OP_NAMES, BAG, REL_KINDS, invariants, checkDdl, sqlProblem, PROFILES, runSequence, WORDS, ATTRS, LTYPES, wrap, MD, DDL, PL, P };
