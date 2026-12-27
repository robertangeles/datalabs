'use strict';
// Renderer. Every model mutation ends in commit(key): history snapshot, dirty flag, recovery file, redraw.
const APP_VERSION = '1.3.5'; // the About box and the SQL banner; test/page.test.js fails when it differs from package.json
let VIEW = 'logical'; // UI state, not part of the model
let M = blank(), cur = null, sel = null, mode = null, pend = null, pendSc = null, drag = null, pan = null, recTimer = 0;
let repo = null; // {dir, branch, head, changes} while the model lives in a git repository
let repoOpens = 0; // repo.opened: which opening of a project this is (closing and reopening the same folder is a new one)
let dirty = false, hist = [], hi = 0, saved = '', lastKey = '', lastT = 0, notes = []; // notes: import warnings for the current model
const $ = id => document.getElementById(id);
const V = { s: 1, tx: 0, ty: 0 }; // view transform (not part of the model, so it never dirties it)
// Two diagram windows ("panes"). V, curDg and VIEW always describe the pane the user last used; the other pane's values wait in PANES[i].
// withPane(i, fn) runs fn as if pane i were the active one, so every drawing function works on either without knowing about panes.
const PANES = [{ el: $('cv'), box: $('pane1'), V: { s: 1, tx: 0, ty: 0 }, dg: null, level: 'logical' }, { el: $('cv2'), box: $('pane2'), V: { s: 1, tx: 0, ty: 0 }, dg: null, level: 'logical' }];
let active = 0, paneLayout = 'single';
let cv = $('cv'); const pn = $('pn'), bar = $('bar'); // cv is the diagram on screen that the user last used (see the panes below)
function blank() { return OPTS.blank(OPTS.cur); } // a new model starts from Help > Options (options-store.js): by default elbowed relationship lines (the default), PostgreSQL; a model saved without a style stays straight
const esc = DG.esc;
const base = p => p.split(/[\\/]/).pop();
const relOf = id => M.r.find(r => r.id === id);
const viewOf = id => viewById(M, id);
const tgt = () => M.target || 'postgres';
// The platform a model is written for, as the bars and messages name it: its version (and family when the version's name does not hold it); a model that names none uses its target's default version.
// The id of the platform version the Generate Database options and the script follow ('' = the default version of the dialect: nothing to add).
// The platform bar: family and version (once when they are the same words).
const platFull = (d = tgt(), X = M) => { const p = PLAT.resolve(d, X.platform, X.version); return p.version.name === p.family.name || p.version.name.includes(p.family.name) ? p.version.name : `${p.family.name} · ${p.version.name}`; };
const pfOf = (X = M, d = tgt()) => { const p = PLAT.resolve(d, X.platform, X.version, X.mapping); return p.id === PLAT.defaultProfile(d).id ? '' : p.id; };
const platText = (d = tgt(), X = M) => { const p = PLAT.resolve(d, X.platform, X.version); if (p.id === PLAT.defaultProfile(d).id) return PLATFORM[d]; return p.family.versions.length > 1 && !p.version.name.includes(p.family.name) ? `${p.family.name} · ${p.version.name}` : p.version.name; };
const phys = () => VIEW === 'physical';
// An INDEPENDENT physical model (model.js withOwned) on screen is EDITED like any model: M is then its WORKING model (model.js mountOwned): the lists of the independent model in place of the logical ones,
// so every editor, validate, syncFks and commit run on it exactly as on a logical model and cannot reach the logical model, its concepts or the other physical models. The file's own model (what is saved,
// snapshotted for undo, sent to the main process) is rootOf(M). syncMount() keeps M right for the window the user is in: the working model while a physical level shows an independent model, else the file's.
// What does not apply to it (the Denormalization Mappings are baked in, concepts and lineage are the logical model's, shared lists such as procedures and users name logical tables) is grey with OWNED_TIP.
const ownedPhys = () => phys() && isOwned(M);
const OWNED_TIP = 'This does not apply to an independent physical model: its tables are its own and are edited directly. Table Reshaping, concepts, data lineage, procedures, users, SQL import and Apply Naming Convention work on the logical model.';
const ownedNote = () => toast(OWNED_TIP);
const OWNED_LOCK = new Set(['lineage', 'createDataFlow', 'procs', 'newProc', 'newTrigger', 'users', 'nstUtility', 'importSql', 'genConcepts', 'realize']);
const viewNow = () => (phys() ? activeView(M) : M); // the model whose tables are on screen: the physical one when an independent one is
const ownedLocked = c => OWNED_LOCK.has(c) || /^dn[A-Z]/.test(c); // (the Denormalization Mapping wizards: dn + the kind)
const mountFor = m => (phys() ? mountOwned(m) : null) || m; // the model the window needs: m's working model when an independent physical model shows
function syncMount() { const root = rootOf(M), want = phys() && isOwned(root); if (want) { if (!isMounted(M) || mountedId(M) !== root.pm) M = mountOwned(root); } else if (isMounted(M)) M = root; }
function mountActive() { if (!isMounted(M)) M = mountOwned(M) || M; } // (a merge made from the logical level into the active independent model)
const restoreM = s => { const o = JSON.parse(s); keepCounters(rootOf(M), o); M = mountFor(o); return M; }; // numbers never go down: the snapshot keeps the counters it had when it is brought back // undo, and every edit that failed: the snapshot is the file's model
const cloneM = () => mountFor(JSON.parse(JSON.stringify(M))); // a copy to edit and assign back: working model in, working model out

let curDg = null; // the diagram on screen: the id of a subject area, or null for the main diagram (UI state, not part of the model)
const dgObj = () => (M.diagrams || []).find(d => d.id === curDg) || null;
const concept = () => VIEW === 'conceptual';
// what the relationship tool draws, by kind (the Relationships drop-down; the old 1:N / 1:1 / N:M / x / i values still work)
const relOpts = t => ({ ident: { card: '1:N', ident: true }, nonid: { card: '1:N' }, '1:N': { card: '1:N' }, nonido: { card: '1:N', opt: true }, one: { card: '1:N', opt: true, cd: 'zo' }, '1:1': { card: '1:N', opt: true, cd: 'zo' }, nm: { card: 'N:M' }, 'N:M': { card: 'N:M' },
  sx: { card: '1:1', ident: true, sub: 'x' }, x: { card: '1:1', ident: true, sub: 'x' }, si: { card: '1:1', ident: true, sub: 'i' }, i: { card: '1:1', ident: true, sub: 'i' } }[t] || { card: '1:N' }); // One-to-One = non-identifying, optional, cardinality Z (not a type of its own)
let multi = new Set(); // several selected objects (Shift+click, or a rectangle); `sel` is still the one the panel shows

function swapTo(i) {
  if (i === active) return;
  const o = PANES[active]; o.V = { ...V }; o.dg = curDg; o.level = VIEW;
  const n = PANES[i]; Object.assign(V, n.V); curDg = n.dg; VIEW = n.level; cv = n.el; active = i; syncMount();
}
function withPane(i, fn) { const was = active; swapTo(i); try { return fn(); } finally { swapTo(was); } }
function focusPane(i) { // the user clicked into a window: it becomes the one the ribbon, explorer and panels talk about
  if (i === active) return;
  swapTo(i); PANES.forEach((p, k) => p.box.classList.toggle('on', k === i)); syncBar(); renderTabs(); panel(); draw();
}
const onCanvas = (type, fn, opts) => PANES.forEach((p, i) => p.el.addEventListener(type, ev => { focusPane(i); fn(ev); }, opts));
function paneHeader() { // the second window's own diagram and level choosers
  const dg = active === 1 ? curDg : PANES[1].dg, lv = active === 1 ? VIEW : PANES[1].level;
  $('p2-dg').innerHTML = [['', 'Main diagram'], ...(M.diagrams || []).map(d => [d.id, d.n])].map(([id, n]) => `<option value="${esc(id)}" ${(dg || '') === id ? 'selected' : ''}>${esc(n)}</option>`).join(''); $('p2-lv').value = lv;
}
function setPaneLayout(mode) { // single | tileV (side by side) | tileH (one above the other) | cascade (the second floats over the first)
  paneLayout = mode; const two = mode !== 'single', box = $('panes');
  $('pane2').hidden = !two; box.className = two ? `two ${mode}` : '';
  if (!two && active === 1) focusPane(0);
  if (two && !PANES[1].seen) { PANES[1].seen = true; PANES[1].dg = active === 0 ? curDg : PANES[0].dg; PANES[1].level = active === 0 ? VIEW : PANES[0].level; }
  paneHeader(); draw(); requestAnimationFrame(() => { PANES.forEach((p, i) => { if (i === 0 || two) withPane(i, fit); }); });
}
$('p2-dg').addEventListener('change', ev => { withPane(1, () => { curDg = ev.target.value || null; fit(); }); focusPane(1); renderTabs(); });
$('p2-lv').addEventListener('change', ev => { withPane(1, () => { VIEW = ev.target.value; }); focusPane(1); syncBar(); panel(); fit(); draw(); });
$('p2-close').addEventListener('click', () => setPaneLayout('single'));

// the remembered detail lives under a new key: an earlier version saved 'keys' under the old one after importing a big model, and that should not stick
const DISP = { types: false, verbs: true, detail: 'all', pdetail: 'physical', dom: false, nul: false, akt: false, iet: false, idxc: false, ncomp: false, bmp: true, shadow: false, grid: false, gstep: 0.25, gper: 3, gunit: 'in', rcard: true, rbn: false, rcn: false, rtrg: false, rcont: true, rfull: false, dviews: true, dvrel: true, dshapes: true, dsrel: true, dnames: false, sverbs: true, slname: false, secall: false, secl: 'n', downer: false, tnames: false, cnames: false, hmark: false, cprop: false, cpval: false, dflt: false, wrap: false, secls: false, secv: false }; // detail: how much of an entity is drawn (all attributes, keys only, name only) // what the diagram shows (View menu); remembered, never part of the model
// Display Options > Entity tab: the Display Level (one of 7) and the Available Options (all off but Attribute Bitmaps; Datatype also stays on, as before)
const DISP_LEVELS = [['physical', 'Physical Attribute Ordering'], ['names', 'Entity'], ['definition', 'Definition'], ['note', 'Note'], ['all', 'Logical Attribute Order'], ['keys', 'Primary Key Only'], ['allkeys', 'All Keys']];
try { for (const k of Object.keys(DISP)) { const v = localStorage.getItem('er.disp.' + k), d = DISP[k]; if (v === null || k === 'detail' || k === 'pdetail') continue; if (typeof d === 'boolean') DISP[k] = v === '1'; else if (typeof d === 'number') { if (Number.isFinite(+v) && +v > 0) DISP[k] = +v; } else if (k === 'gunit' ? ['in', 'cm'].includes(v) : k === 'secl' && ['n', 'd'].includes(v)) DISP[k] = v; } const dv = localStorage.getItem('er.disp.detail2'), pv = localStorage.getItem('er.disp.pdetail'); if (DISP_LEVELS.some(l => l[0] === dv)) DISP.detail = dv; if (DISP_LEVELS.some(l => l[0] === pv)) DISP.pdetail = pv; } catch { /* no storage: defaults */ }
// The display options in force for the diagram on screen: a sub model that was given its own (Apply To) uses those, else the working ones.
const dispOf = () => { const d = dgObj(); return d && d.disp ? { ...DISP, ...d.disp } : DISP; };
const gridPx = D => D.gstep * { in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 96 / 72 }[D.gunit]; // the grid step in diagram pixels (96 to the inch)
const physModel = () => (phys() ? physicalModel(M).M : M); // the physical model as its Denormalization Mappings leave it (denormalize.js); everything else draws M itself
const ctx = (D = dispOf(), PM = physModel()) => ({ M: PM, dg: PM === M ? dgObj() : (PM.diagrams || []).find(d => d.id === curDg) || null, phys: phys(), noViews: !hasViews(PM.target || 'postgres', PM), level: concept() ? 'conceptual' : 'logical', types: D.types, verbs: D.verbs, detail: phys() ? D.pdetail : D.detail, dom: D.dom, nul: D.nul, akt: D.akt, iet: D.iet, idxc: D.idxc, ncomp: D.ncomp, tnames: D.tnames, cnames: D.cnames, bmp: D.bmp, shadow: D.shadow, grid: D.grid ? { px: gridPx(D), per: D.gper } : null, rcard: D.rcard, rbn: D.rbn, rcn: D.rcn, rtrg: D.rtrg, rcont: D.rcont, rfull: D.rfull, dviews: D.dviews, dshapes: D.dshapes, dsrel: D.dsrel, dnames: D.dnames, sverbs: D.sverbs, slname: D.slname, multi, lines: M.lines, notation: M.notation, target: tgt(), sel, pend, mv: mvView(), locks: repo && repo.locks, file: (cur ? base(cur) : repo ? base(repo.dir) : '').replace(/\.[^.]+$/, '') });
const P = o => DG.posRef(M, dgObj(), o); // the live {x,y} in the diagram on screen (concepts too: a sub model can hold them) // the live {x,y} of an object in the diagram on screen

// ---------- drawing (diagram.js renders; this file only places it) ----------
const viewT = () => `translate(${V.tx},${V.ty}) scale(${V.s})`;
const drawOne = () => { cv.style.backgroundColor = (M.colors && M.colors.mb) || ''; /* Colors & Fonts > Model Background */ cv.innerHTML = DG.DEFS + `<style>${DG.fontCss(M.fonts)}</style><g class="world" id="${active ? 'world2' : 'world'}" transform="${viewT()}">${DG.render(ctx())}</g>`; };
function draw() {
  drawOne(); if (!PANES[1].box.hidden) withPane(1 - active, () => { if (curDg && !dgObj()) curDg = null; drawOne(); });
  if (typeof renderTabs === 'function') renderTabs();
  if (typeof shellUpdate === 'function') shellUpdate();
  if (typeof lnwUpdate === 'function') lnwUpdate(); // an open Data Flow window follows every change, undo and redo
}
// Dragging touches only the moved object and its relationships, not the whole diagram.
function moveObj(o) {
  const p = P(o);
  if (concept()) { // a concept moved: its box and the relationships that end on it
    cv.querySelector(`[data-c="${o.id}"]`).setAttribute('transform', `translate(${p.x},${p.y})`);
    (M.crels || []).filter(r => r.a === o.id || r.b === o.id).forEach(r => { const g = cv.querySelector(`[data-cr="${r.id}"]`); if (g) g.outerHTML = DG.crelGroup(ctx(), r); });
    const vl = cv.querySelector('#verbs'); if (vl) vl.outerHTML = DG.verbLayer(ctx());
    return;
  }
  cv.querySelector(`[data-e="${o.id}"],[data-v="${o.id}"]`).setAttribute('transform', `translate(${p.x},${p.y})`);
  M.r.filter(r => r.p === o.id || r.c === o.id).forEach(r => { const g = cv.querySelector(`[data-r="${r.id}"]`); if (g) g.outerHTML = DG.relGroup(ctx(), r); });
  const vl = cv.querySelector('#verbs'); if (vl) vl.outerHTML = DG.verbLayer(ctx());
}
function applyView() { const w = cv.querySelector('.world'); if (w) w.setAttribute('transform', viewT()); $('zoom').textContent = Math.round(V.s * 100) + '%'; }
function fit() {
  const W = cv.clientWidth, Hh = cv.clientHeight, b = DG.bounds(ctx());
  if (!b || !W) { Object.assign(V, { s: 1, tx: 0, ty: 0 }); return applyView(); }
  V.s = Math.min((W - 80) / (b.x1 - b.x0), (Hh - 80) / (b.y1 - b.y0), 1.5);
  V.tx = (W - (b.x1 - b.x0) * V.s) / 2 - b.x0 * V.s; V.ty = (Hh - (b.y1 - b.y0) * V.s) / 2 - b.y0 * V.s;
  applyView();
}
// eslint-disable-next-line no-redeclare -- shadows window.screen on purpose; shell.js and diagram-objects-dialogs.js call this screen()
const screen = ev => { const b = cv.getBoundingClientRect(); return { x: ev.clientX - b.left, y: ev.clientY - b.top }; };
const world = ev => { const p = screen(ev); return { x: (p.x - V.tx) / V.s, y: (p.y - V.ty) / V.s }; };

// ---------- history / dirty / files ----------
const snap = () => JSON.stringify(rootOf(M)); // (the file's model: an independent physical model's lists are part of it)
let editorRevision = 0, contentRevision = 0; // Undo can restore the bytes, but not the revision.
const revise = (dragOnly = false) => {
  editorRevision++; if (!dragOnly) contentRevision = editorRevision;
  window.clearAiUndoHint?.();
};
const aiMovedSince = ([id, view, revision]) => curDoc.id === id && VIEW === view &&
  editorRevision > revision && contentRevision <= revision && snap() === hist[hi];
function resetHistory() { revise(); hist = [snap()]; hi = 0; lastKey = ''; }
// Consecutive commits with the same key (typing in one field) collapse into one undo step.
function commit(key = '', { reviewed = false } = {}) {
  if (!isMounted(M)) syncMount(); // (an edit that assigned a copy of the file's model leaves the working model of an independent physical model to be mounted again)
  // A reviewed assistant change was already normalised before its diff: install exactly what was shown.
  const need = reviewed ? [] : syncFks(M);
  // foreign keys follow their parent keys; a recursive relationship that gained a key column needs a role name for it (on an independent physical model: its own, M is its working model)
  if (!reviewed) syncConcepts(M); // linked concepts follow their entities
  if (!reviewed) syncPhysical(M); // the active physical model keeps its own copy of the database settings
  if (isMounted(M)) { // an independent physical model is checked on its own after every edit: a bad one is refused and the model stays as it was
    ownedSources(M); const bad = OWN_LOGICAL.some(k => M[k] !== undefined) ? 'Concepts, data lineage and data flows belong to the logical model: switch to it to change them.' : ownedProblem(rootOf(M), mountedId(M)); // (an editor that made one here would write names of logical tables: refused, never dropped silently)
    if (bad) { restoreM(hist[hi]); syncMount(); refresh(); draw(); panel(); return toast('Not applied: ' + bad.replace(/^unsafe SQL: /, '')); }
  }
  const s = snap();
  if (s !== hist[hi]) {
    revise(key === 'drag');
    if (key && key === lastKey && Date.now() - lastT < 1200 && hi === hist.length - 1 && hi > 0) hist[hi] = s;
    else { hist.splice(hi + 1); hist.push(s); hi++; if (hist.length > OPTS.cur['undo.max'] + 1) { hist.shift(); hi--; } }
  }
  lastKey = key; lastT = Date.now();
  syncMount(); refresh(); draw(); // (an edit made from another level, e.g. a merge, leaves the working model: M follows the window)
  if (need.length && !askingFk) askPendingFk(need);
}
function refresh() { // dirty = differs from what was last saved, so undoing back to the saved state is clean again
  dirty = hist[hi] !== saved;
  const sent = JSON.stringify([dirty, cur, repo && repo.dir]); // what the main process keeps per document: unsaved work (the window asks before closing), the file and the project folder (opening one that is open focuses it)
  if (sent !== curDoc.sent) { curDoc.sent = sent; api.setDirty({ id: curDoc.id, dirty, path: cur, dir: repo ? repo.dir : null }); }
  title();
  clearTimeout(recTimer);
  if (dirty) recTimer = setTimeout(() => api.recoverySave(recoveryData()), 1500); else { recTimer = 0; api.recoveryClear({ id: curDoc.id }); }
}
function title() { if (typeof shellUpdate === 'function') shellUpdate(); document.title = !docs.length ? 'Archos DataLabs' : `${repo ? `${M.name || base(repo.dir)} [${repo.branch || 'no branch'}]` : cur ? (OPTS.cur['app.fullPath'] ? cur : base(cur)) : 'Untitled'}${dirty ? ' *' : ''} – Archos DataLabs`; }
function go(i) {
  if (i < 0 || i >= hist.length) return;
  if (i !== hi) revise();
  hi = i; restoreM(hist[hi]); lastKey = ''; mode = pend = null;
  if (curDg && !dgObj()) curDg = null;
  if (!ent(M, sel) && !relOf(sel) && !viewOf(sel)) sel = null;
  refresh(); syncBar(); hint(); panel();
}
// The sentence that says boxes overlap (empty when none do), asked when it is shown: an import lays its boxes out first and keeps its own message.
const crowdNote = () => { const n = crowdedDiagrams(); return n ? `Boxes overlap in ${n} diagram${n === 1 ? '' : 's'} at this level of detail. Right-click the diagram and choose Auto-Arrange to lay the one you are viewing out for it.` : ''; };
// A model that an import has just made has no layout fit for the boxes as they are drawn (an estimate of their size is all the importer has): lay every diagram out with Auto-Arrange, as the boxes are drawn
// at the detail shown, and keep that as the first state (no undo step to the overlapping one). Returns the overlap note that is still needed, normally ''.
function layoutImported() {
  if (concept() || !M.e.length) return crowdNote();
  for (const dg of [null, ...(M.diagrams || [])]) arrangeDiagram(M, dg, DISP.detail, wideOf);
  const keep = saved === hist[0]; resetHistory(); if (keep) saved = hist[0]; refresh(); draw(); fit();
  return crowdNote();
}
// How many diagrams have boxes that overlap at the detail shown? (Opening a model never rearranges it: the user's layout is theirs. It only says so, and Auto-Arrange fixes it for the detail shown.)
const wideOf = e => Math.max(DG.wOf({ M, phys: false, target: tgt(), detail: DISP.detail }, e), DG.wOf({ M, phys: true, target: tgt(), detail: DISP.detail }, e)); // room for the wider of the logical and physical views
const crowdedDiagrams = () => (concept() ? 0 : [null, ...(M.diagrams || [])].filter(d => boxesOverlap(d, DISP.detail)).length);
function boxesOverlap(d, detail) { // do any two boxes of this diagram (null = the main one) overlap when drawn at this level of detail?
  const c = { ...ctx(), dg: d, detail }, b = DG.entities(c).map(e => DG.boxOf(c, e, DG.posRef(M, d, e)));
  return b.some((p, i) => b.slice(i + 1).some(q => Math.min(p.x + p.w, q.x + q.w) > Math.max(p.x, q.x) && Math.min(p.y + p.h, q.y + q.h) > Math.max(p.y, q.y)));
}
function load(model, path, restored, importNotes = [], repoInfo = null) {
  window.leaveAiChat?.(true);
  syncFks(model); // models from before role names keep their foreign key names as role names
  if (repo && !repoInfo) api.repoClose(); // leaving the repository: the main process forgets it too
  repo = repoInfo && { ...repoInfo, opened: repoInfo.opened || ++repoOpens }; M = mountFor(model); GLO.sync(M); syncConcepts(M); cur = path; notes = importNotes; sel = mode = pend = null; curDg = null; PANES[1].dg = null; multi.clear(); resetHistory();
  saved = restored ? null : hist[0]; dirty = !restored; refresh(); syncBar(); hint(); panel(); fit();
  setTimeout(() => { const note = crowdNote(); if (note) toast(note); }, 0); // after the caller's own "Opened ..." message, which would hide this one
}
// ---------- documents ----------
// One renderer holds several documents. The free globals (M, sel, hist, repo, dirty ...) belong to the ACTIVE document; every other document waits in docs[i].state until activate()
// swaps it in, the way swapTo() swaps the two diagram windows. docstate.js lists what is per document; shared: the options, recent files, the diagram clipboard, er.* localStorage keys.
const acc = (get, set, init) => ({ get, set, init });
const DOCS = DOCST.bind({
  M: acc(() => M, v => (M = v), () => blank()), cur: acc(() => cur, v => (cur = v), () => null), sel: acc(() => sel, v => (sel = v), () => null), mode: acc(() => mode, v => (mode = v), () => null),
  pend: acc(() => pend, v => (pend = v), () => null), pendSc: acc(() => pendSc, v => (pendSc = v), () => null), drag: acc(() => drag, v => (drag = v), () => null), pan: acc(() => pan, v => (pan = v), () => null),
  recTimer: acc(() => recTimer, v => (recTimer = v), () => 0), repo: acc(() => repo, v => (repo = v), () => null), dirty: acc(() => dirty, v => (dirty = v), () => false),
  hist: acc(() => hist, v => (hist = v), () => []), hi: acc(() => hi, v => (hi = v), () => 0), saved: acc(() => saved, v => (saved = v), () => ''), lastKey: acc(() => lastKey, v => (lastKey = v), () => ''),
  editorRevision: acc(() => editorRevision, v => (editorRevision = v), () => 0),
  contentRevision: acc(() => contentRevision, v => (contentRevision = v), () => 0),
  lastT: acc(() => lastT, v => (lastT = v), () => 0), notes: acc(() => notes, v => (notes = v), () => []), VIEW: acc(() => VIEW, v => (VIEW = v), () => 'logical'),
  V: acc(() => ({ ...V }), v => Object.assign(V, v), () => ({ s: 1, tx: 0, ty: 0 })), // (V is one object the drawing code holds: its values are copied, never replaced)
  active: acc(() => active, v => { active = v; cv = PANES[v].el; }, () => 0), paneLayout: acc(() => paneLayout, v => (paneLayout = v), () => 'single'),
  PANES: acc(() => PANES.map(p => ({ V: { ...p.V }, dg: p.dg, level: p.level, seen: p.seen })), v => v.forEach((p, i) => Object.assign(PANES[i], { ...p, V: { ...p.V } })), () => PANES.map(() => ({ V: { s: 1, tx: 0, ty: 0 }, dg: null, level: 'logical', seen: undefined }))),
  curDg: acc(() => curDg, v => (curDg = v), () => null), multi: acc(() => multi, v => (multi = v), () => new Set()),
  verTab: acc(() => verTab, v => (verTab = v), () => 'changes'), versions: acc(() => versions, v => (versions = v), () => []), picked2: acc(() => picked2, v => (picked2 = v), () => new Set()),
  verDiffScript: acc(() => verDiffScript, v => (verDiffScript = v), () => ''), conflictList: acc(() => conflictList, v => (conflictList = v), () => []), branchList: acc(() => branchList, v => (branchList = v), () => []),
  chosen: acc(() => chosen, v => (chosen = v), () => ({})), openSections: acc(() => openSections, v => (openSections = v), () => new Set()), warned: acc(() => warned, v => (warned = v), () => new Set()),
  marquee: acc(() => marquee, v => (marquee = v), () => null), amove: acc(() => amove, v => (amove = v), () => null), mvSel: acc(() => mvSel, v => (mvSel = v), () => null), bend: acc(() => bend, v => (bend = v), () => null), dock: acc(() => dock, v => (dock = v), () => null),
  vdrag: acc(() => vdrag, v => (vdrag = v), () => null), resz: acc(() => resz, v => (resz = v), () => null), izoom: acc(() => izoom, v => (izoom = v), () => null), lastDown: acc(() => lastDown, v => (lastDown = v), () => ({ id: null, t: 0 })),
});
const docState = () => DOCS.capture();
const applyDoc = s => { DOCS.apply(s); mdiRender(); }; // (mdiRender puts the second diagram window and the windows in order)
function paneDom() { const two = paneLayout !== 'single' && !mdi.on; $('pane2').hidden = !two; $('panes').className = (two ? `two ${paneLayout}` : '') + (mdi.on ? ' mdi' : ''); PANES.forEach((p, k) => p.box.classList.toggle('on', k === active)); paneHeader(); }
let docSeq = 0, modelSeq = 2; // modelSeq: the next number of an unnamed document (Model1, Model2 ...)
const mdi = { on: false }; // false: the active document fills the area (maximised); true: every document is a window with its own place and size (d.win, d.min), see "document windows" below
const newDocId = () => 'd' + (++docSeq).toString(36) + Math.random().toString(36).slice(2, 8); // letters, digits: main.js puts it in a file name
const docs = [{ id: newDocId(), state: null, no: 1 }]; let curDoc = docs[0]; const mru = [docs[0]]; // docs is the tab order (opening order); mru the same documents, the most recently used first // state: the globals of a document that is not the active one
let busy = 0; // async commands in flight (save, open, macro, every menu command that returns a promise): a switch in the middle of one would finish it on the wrong document
const track = r => { if (r && typeof r.then === 'function') { busy++; r.then(() => busy--, () => busy--); } return r; }; // r: whatever a command returned
const tracked = fn => async (...a) => { busy++; try { return await fn(...a); } finally { busy--; } };
// Why the active document cannot change right now ('' = it can). own: the caller IS the command in flight (it opens or focuses a document as its last step).
const switchBlock = own => (document.querySelector('dialog[open]:not(#ai-chat)') ? 'Close the open dialog first.' : busy && !own ? 'Wait for the running command to finish.' : '');
const recoveryData = () => ({ id: curDoc.id, path: cur, model: rootOf(M) });
function leave() { window.leaveAiChat?.(); clearTimeout(recTimer); recTimer = 0; if (dirty) api.recoverySave(recoveryData()); curDoc.state = docState(); } // (a pending recovery write would read the NEXT document's globals)
const syncRepo = () => api.repoActivate(repo ? repo.dir : null); // the main process keeps one repository folder: the active document's
const touch = d => { const i = mru.indexOf(d); if (i !== 0) { if (i > 0) mru.splice(i, 1); mru.unshift(d); } };
function enter(to) { // `to` becomes the active document (the one that was active has been put away or closed)
  curDoc = to; touch(to); applyDoc(to.state); to.state = null; syncRepo();
  syncBar(); hint(); refresh(); panel(); draw(); applyView();
}
function activate(to, own) {
  if (to === curDoc) return true; if (!docs.includes(to)) return false;
  const why = switchBlock(own); if (why) { toast(why); return false; }
  leave(); enter(to);
  return true;
}
// A new document, activated; same arguments as load(). id: a recovered document keeps its id (its recovery file is named by it).
function openDoc(model, path, restored, importNotes = [], repoInfo = null, id = null) {
  const why = switchBlock(true); if (why) { toast(why); return null; }
  leave(); const to = { id: id || newDocId(), state: null, no: path || repoInfo ? 0 : modelSeq++ }; docs.push(to); curDoc = to; touch(to); applyDoc(DOCS.fresh());
  load(model, path, restored, importNotes, repoInfo); syncRepo();
  return to;
}
// Reuse an untouched blank tab only when it has no Assistant session to carry into the incoming model.
const pristine = () => docs.includes(curDoc) && !dirty && !cur && !repo && !notes.length;
function intoDoc(model, path, restored, importNotes = [], repoInfo = null) { if (pristine() && !window.hasAiChat?.()) { load(model, path, restored, importNotes, repoInfo); return curDoc; } return openDoc(model, path, restored, importNotes, repoInfo); }
const markSaved = (snapshot = hist[hi]) => { saved = snapshot; refresh(); };
async function recents() {
  const list = await api.recents();
  $('recent').innerHTML = '<option value="">Recent…</option>' + list.map(p => `<option value="${esc(p)}">${esc(base(p))}</option>`).join('');
}
let toastTimer = 0;
function toast(msg, ok) { const t = $('toast'); t.textContent = msg; t.classList.toggle('ok', !!ok); t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 6000); }
const fail = r => r && r.error && (toast(r.error), true);
const ask = (message, yes, no, defaultNo) => track(api.confirm({ message, yes, no, ...(defaultNo ? { defaultNo: true } : {}) })); // defaultNo: Enter answers No ("Ignore changes?") // (a question being answered is a command in flight)
const doSave = tracked(async saveAs => {
  const snapshot = hist[hi], model = rootOf(M); // edits made while saving still need saving
  if (repo && !saveAs) { // in a repository, Save writes the working files; committing is a separate, deliberate step
    const at = repoNow(), s = await api.repoStatus({ model });
    if (gone(at)) return !s.error; // report success to the caller, but not errors to a different project
    if (fail(s)) return false;
    repo = { ...repo, ...s }; markSaved(snapshot); return true;
  }
  const r = await api.save({ path: cur, model, saveAs: !!saveAs });
  if (!r || fail(r)) return false;
  cur = r.path; markSaved(snapshot); recents();
  return true;
});
// A git reply that lands after Close Project, after another project opened, or after the same folder was closed and opened again belongs to a project
// that is gone: it must not bring it back or change the one open now. A handler notes repoNow() before it awaits and checks sameRepo() after.
const repoNow = () => (repo ? repo.opened : 0);
const sameRepo = at => !!repo && !!at && repo.opened === at;
const gone = (at, note) => { if (sameRepo(at)) return false; if (note) toast(note, true); return true; }; // note: what was done in the folder all the same
const okToDiscard = async () => !dirty || (await ask('Discard unsaved changes?', 'Discard', 'Cancel')); // (only where a document's own content is replaced in place: Close Project, restoring a version)
const doOpen = tracked(async p => {
  const r = p ? await api.openRecent(p) : await api.open();
  if (!r || fail(r)) return;
  if (r.already && r.already !== curDoc.id) { const d = docs.find(x => x.id === r.already); if (d && activate(d, true)) return toast(`${base(r.path)} is already open.`, true); } // the file is another document: show it (this one stays as it is)
  const same = r.already === curDoc.id; if (same && !(await okToDiscard())) return; // the file is this very document: it is read again, which replaces what is unsaved
  const moved = !!(r.notes && r.notes.length); (same ? load : intoDoc)(r.model, r.path, moved, r.notes || []); recents(); if (moved) toast(r.notes[0]); // moved: the model differs from its file, so it is unsaved (saving writes the new version and ends the notice)
});

// ---------- document windows: tab strip, close, tile / cascade / minimise ----------
// One tab per document above the diagram. The documents are either maximised (mdi.on false: the active one fills the area, as before) or windows with a title bar, a place and a size (d.win) that may be minimised
// (d.min, a title icon at the bottom left). Only the ACTIVE document is live (its canvas is #cv); every other window shows a drawing of its document made by peekDraw, which swaps that document in only for the draw
// and puts the active one back, so no state of one document reaches another. A click into such a window activates it first (the first click only activates).
const levelName = v => ({ conceptual: 'Conceptual', physical: 'Physical' }[v] || 'Logical');
const docSt = d => (d === curDoc ? { M, cur, repo, dirty, VIEW } : d.state); // what a tab shows of a document, live for the active one
const docName = d => { const s = docSt(d); if (s.cur) return base(s.cur); if (s.repo) return rootOf(s.M).name || base(s.repo.dir); if (d.title) return d.title; if (!d.no) d.no = modelSeq++; return 'Model' + d.no; };
const docLabel = d => `${docName(d)} - ${levelName(docSt(d).VIEW)} Model View${docSt(d).dirty ? ' *' : ''}`; // the same text on the tab, the title bar and the Switch Windows list
const isDirty = d => docSt(d).dirty;
let tabsHtml = '';
function docTabsRender() {
  const el = $('doctabs'); if (!el) return;
  const html = docs.map(d => `<div class="dtab${d === curDoc ? ' on' : ''}" role="tab" tabindex="0" aria-selected="${d === curDoc}" data-doc="${esc(d.id)}"><span class="dtl">${esc(docLabel(d))}</span><button type="button" class="dtx" data-dclose title="Close" aria-label="Close ${esc(docName(d))}">×</button></div>`).join('');
  if (html !== tabsHtml) { tabsHtml = html; el.innerHTML = html; }
  document.querySelectorAll('#mdi .mdiw').forEach(w => { const d = docs.find(x => x.id === w.dataset.doc); if (d) w.querySelector('.mdin').textContent = docLabel(d); });
}
const docById = id => docs.find(x => x.id === id);
$('doctabs').addEventListener('click', ev => {
  const t = ev.target.closest('[data-doc]'), d = t && docById(t.dataset.doc); if (!d) return;
  if (ev.target.closest('[data-dclose]')) closeDocs([d]); else activate(d);
});
$('doctabs').addEventListener('keydown', ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('.dtab')) { ev.preventDefault(); ev.target.click(); } });

// Closing. The questions come first, in tab order, one per document with unsaved work: Yes saves it, No drops it, Cancel at any of them closes nothing. quit: the application is closing.
function removeDoc(d) {
  const i = docs.indexOf(d); if (i < 0) return;
  docs.splice(i, 1); const j = mru.indexOf(d); if (j >= 0) mru.splice(j, 1);
  api.docClosed({ id: d.id }); api.recoveryClear({ id: d.id });
  if (d !== curDoc) { mdiRender(); return shellUpdate(); }
  window.leaveAiChat?.();
  clearTimeout(recTimer); recTimer = 0; // (this document's pending recovery write)
  if (mru[0]) return enter(mru[0]);
  mdi.on = false; curDoc = { id: newDocId(), state: null }; applyDoc(DOCS.fresh()); load(blank(), null); syncRepo(); // the last one: an empty frame; the globals hold an unused blank model nothing can reach (see EMPTY_OK)
}
const closeDocs = tracked(async (list, quit) => {
  let done = false;
  try {
    const todo = docs.filter(d => list.includes(d)), ans = [];
    for (const d of todo) { if (!isDirty(d)) continue; const r = await api.ask3({ message: `Save changes to ${docName(d)}?` }); if (r !== 0 && r !== 1) return false; ans.push([d, r]); }
    for (const [d, r] of ans) if (r === 0 && !(activate(d, true) && (await doSave(false)))) return false; // a save the user cancelled stops everything
    if (quit) { api.recoveryClear({ all: true }); api.closeNow(); } else { todo.filter(d => d !== curDoc).forEach(removeDoc); if (todo.includes(curDoc)) removeDoc(curDoc); } // (the active one last: closing them all does not show each in turn)
    return (done = true);
  } finally { if (quit && !done) api.closeAbort(); }
});

// ---------- Home > New Model: the Create a New Model dialog ----------
// Every label and every "not built" reason of the dialog lives here. Draw and Relational, Reverse-engineer, SQL File and JSON File are built; the rest is shown disabled with its reason (the way the Generate Physical Model wizard shows a family it cannot generate).
const NM_T = {
  title: 'Create a New Model', draw: 'Draw a new data model', re: 'Reverse-engineer an existing database', imp: 'Import Model From', ai: 'Generate Using AI', cancel: 'Cancel', help: 'Help',
  ok: { draw: 'OK', imp: 'Import ...', re: 'Login ...' }, // the button label follows the radio (OK, Import ..., Login ...); the wizard that asks for a login is the Reverse-engineer one
  combo: { relational: 'Relational', dimensional: 'Dimensional', erx: 'ERX File', ext: 'External Metadata', sql: 'SQL File', json: 'JSON File' },
  why: {
    dimensional: 'Not available: Dimensional models are not built in this version.',
    erx: 'Not available: Archos DataLabs does not read ERX files.',
    ext: 'Not available: Archos DataLabs has no external metadata source to import from. Use Reverse Engineer or a SQL file.',
    ai: 'Not available: Archos DataLabs does not generate models with AI.',
  },
};
const nmChoice = () => document.querySelector('#nm input[name=nm-k]:checked').value;
function nmSync() { const k = nmChoice(); $('nm-draw').disabled = k !== 'draw'; $('nm-imp').disabled = k !== 'imp'; $('nm-ok').textContent = NM_T.ok[k] || NM_T.ok.draw; }
function openNewModel() {
  const T = NM_T, opt = (v, t, why) => `<option value="${v}"${why ? ` disabled title="${esc(why)}"` : ''}>${esc(t)}</option>`;
  $('nm').innerHTML = `<form id="nm-form" autocomplete="off"><h3>${T.title}</h3><div class="nm-body"><div class="nm-choices">`
    + `<label class="inl"><input type="radio" name="nm-k" value="draw" checked> <span>${T.draw}</span> <select id="nm-draw" aria-label="${T.draw}">${opt('relational', T.combo.relational)}${opt('dimensional', T.combo.dimensional, T.why.dimensional)}</select></label>`
    + `<label class="inl"><input type="radio" name="nm-k" value="re"> <span>${T.re}</span></label>`
    + `<label class="inl"><input type="radio" name="nm-k" value="imp"> <span>${T.imp}</span> <select id="nm-imp" aria-label="${T.imp}">${opt('erx', T.combo.erx, T.why.erx)}${opt('ext', T.combo.ext, T.why.ext)}${opt('sql', T.combo.sql)}${opt('json', T.combo.json)}</select></label>`
    + `<label class="inl"><input type="radio" name="nm-k" value="ai" disabled title="${esc(T.why.ai)}"> <span>${T.ai}</span></label></div>`
    + `<menu class="nm-btns"><button type="submit" id="nm-ok"></button><button type="button" id="nm-cancel">${T.cancel}</button><button type="button" id="nm-help">${T.help}</button></menu></div>`
    + `<ul class="hint nm-why">${['erx', 'ext', 'ai'].map(k => `<li>${esc(T.combo[k] || T.ai)}: ${esc(T.why[k].replace(/^Not available: /, ''))}</li>`).join('')}</ul></form>`;
  $('nm-imp').value = 'sql'; nmSync();
  $('nm').addEventListener('change', nmSync); // (the dialog's content is made again on every open: its listeners go with it)
  $('nm-cancel').onclick = () => $('nm').close();
  $('nm-help').onclick = () => openHelp(nmChoice() === 'draw' ? 'first-model' : 'import');
  $('nm-form').onsubmit = ev => {
    ev.preventDefault(); const k = nmChoice(), v = $('nm-imp').value; $('nm').close(); // closed first: a document cannot be opened while a dialog is open
    if (k === 'draw') openDoc(blank(), null); // a second document, the first one stays
    else if (k === 're') CMDS.import(); // the result opens in a new document, as for Exchange > Reverse Engineer
    else if (k === 'imp') CMDS[v === 'json' ? 'importModelJson' : 'importSql'](); // the import opens a new document
  };
  $('nm').showModal();
}

// Windows
const areaSize = () => { const b = $('panes'); return { W: b.clientWidth, H: b.clientHeight }; };
const CASCADE_STEP = 29;
const cascadeSize = ({ W, H }) => ({ w: Math.round(W * 0.83), h: Math.round(H * 0.67) }); // about 1580 x 670 in a 1904 x 997 area
const cascadeAt = k => { const A = areaSize(), z = cascadeSize(A); return { x: Math.min(CASCADE_STEP * k, A.W - z.w), y: Math.min(CASCADE_STEP * k, A.H - z.h), ...z }; }; // shortcut: stops sliding when it reaches the edge, wrap round when more than a handful of windows matter
function peekDraw(d, svg, refit) { // draws a document that is not the active one into svg (refit: also fits it to the window, which it remembers)
  const mine = DOCS.capture(), was = cv;
  try { DOCS.apply(d.state); cv = svg; drawOne(); if (refit) { fit(); d.state.V = { ...V }; } } finally { DOCS.apply(mine); cv = was; applyView(); }
}
function mdiRender(o = {}) { // o.fit: every window shows its whole diagram (after Tile, Cascade, Restore)
  paneDom();
  const box = $('panes'), area = $('mdi'), p1 = $('pane1'), on = mdi.on && docs.length > 0;
  document.body.classList.toggle('nodoc', !docs.length); box.classList.toggle('mdi', on); area.hidden = !on;
  if (!on) { if (p1.parentNode !== box) box.insertBefore(p1, $('pane2')); area.textContent = ''; return; }
  docs.forEach((d, i) => { if (!d.win) d.win = cascadeAt(i); }); // a window nobody placed yet takes a cascade place
  const mins = docs.filter(d => d.min);
  area.innerHTML = docs.map(d => {
    const z = docs.length - mru.indexOf(d), r = d.win, k = mins.indexOf(d);
    const place = d.min ? `left:${k * 160}px;bottom:0;width:160px` : `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    return `<div class="mdiw${d === curDoc ? ' on' : ''}${d.min ? ' min' : ''}" data-doc="${esc(d.id)}" style="${place};z-index:${z}"><div class="mdit"><span class="mdin">${esc(docLabel(d))}</span><span class="mdic">${d.min ? '<button type="button" data-wrest title="Restore" aria-label="Restore">❐</button>' : '<button type="button" data-wmin title="Minimize" aria-label="Minimize">–</button><button type="button" data-wmax title="Maximize" aria-label="Maximize">□</button>'}<button type="button" data-wcls title="Close" aria-label="Close">×</button></span></div><div class="mdib"></div></div>`;
  }).join('');
  docs.forEach((d, i) => {
    const body = area.children[i].querySelector('.mdib');
    if (d === curDoc) body.appendChild(p1);
    else if (!d.min) { const sv = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); sv.setAttribute('class', 'mdv'); body.appendChild(sv); peekDraw(d, sv, o.fit); }
  });
  if (o.fit && !curDoc.min) fit();
}
function mdiOn() { // the documents become windows (the same from Restore, Minimize, Tile and Cascade)
  if (paneLayout !== 'single') setPaneLayout('single'); // the second diagram window of a document has no place among windows
  if (!mdi.on) { mdi.on = true; mdiRender({ fit: true }); }
}
function arrangeDocs(kind) { // Tile Horizontal / Tile Vertical / Cascade: every window that is not minimised (minimised ones stay icons)
  const list = mru.filter(d => !d.min), n = list.length; if (!n) return;
  mdiOn(); const A = areaSize();
  if (kind === 'cascade') { const z = cascadeSize(A); list.slice().reverse().forEach((d, k) => { d.win = { x: Math.min(CASCADE_STEP * k, A.W - z.w), y: Math.min(CASCADE_STEP * k, A.H - z.h), ...z }; }); } // the active one in front, each further back one 29 px up and left
  else { // 2 and 3 windows: equal rows (H) or columns (V); 4: 2 x 2; more: a grid as square as it gets, the last row shared out evenly
    const rows = n <= 3 ? (kind === 'tileH' ? n : 1) : Math.ceil(Math.sqrt(n)), cols = Math.ceil(n / rows);
    list.forEach((d, k) => { // the order is the most recently used first
      const r = Math.floor(k / cols), c = k % cols, inRow = r === rows - 1 ? n - r * cols : cols, x0 = Math.round(c * A.W / inRow), x1 = Math.round((c + 1) * A.W / inRow), y0 = Math.round(r * A.H / rows), y1 = Math.round((r + 1) * A.H / rows);
      d.win = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    });
  }
  mdiRender({ fit: true });
}
function winMinimize(d) { // the window shrinks to a title icon; the next window in use becomes the active one
  mdiOn(); d.min = true; const next = mru.find(x => !x.min);
  if (d === curDoc && next) activate(next, true);
  mdiRender(); shellUpdate();
}
function winRestore(d) { // a minimised window goes back to its place; on a window that is not minimised it brings the windows back from maximised
  if (d.min) { d.min = false; mdiRender(); } else if (!mdi.on) { if (paneLayout !== 'single') setPaneLayout('single'); mdi.on = true; mdiRender({ fit: true }); }
  shellUpdate();
}
function winMaximize() { mdi.on = false; docs.forEach(d => { d.min = false; }); mdiRender(); fit(); shellUpdate(); } // (a maximised window shows no icons)
function winMinAll() { mdiOn(); docs.forEach(d => { d.min = true; }); mdiRender(); shellUpdate(); }
function winRestoreAll() { docs.forEach(d => { d.min = false; }); mdiRender(); shellUpdate(); }
function cycleDoc(dir) { // Ctrl+F6 / Ctrl+Tab: the next window in use, the one in front goes to the back; Shift: the other way
  if (mru.length < 2) return;
  const to = dir > 0 ? mru[1] : mru[mru.length - 1], order = dir > 0 ? [...mru.slice(1), mru[0]] : [mru[mru.length - 1], ...mru.slice(0, -1)];
  if (activate(to)) { mru.splice(0, mru.length, ...order); mdiRender(); }
}
const tileCmd = kind => { if (!mdi.on && docs.length < 2) return setPaneLayout(paneLayout === kind ? 'single' : kind); arrangeDocs(kind); }; // (one document, never arranged: the two diagram windows of that model, as before)
$('mdi').addEventListener('pointerdown', ev => { // the first click into another window only activates it
  const w = ev.target.closest('.mdiw'), d = w && docById(w.dataset.doc);
  if (d && d !== curDoc && !ev.target.closest('.mdic')) activate(d);
}, true);
$('mdi').addEventListener('click', ev => {
  const b = ev.target.closest('[data-wmin],[data-wmax],[data-wrest],[data-wcls]'), d = b && docById(b.closest('.mdiw').dataset.doc); if (!d) return;
  if (b.dataset.wcls !== undefined) closeDocs([d]); else if (b.dataset.wmin !== undefined) winMinimize(d); else if (b.dataset.wrest !== undefined) winRestore(d); else if (activate(d)) winMaximize();
});
$('mdi').addEventListener('dblclick', ev => { // a title bar: a restored window fills the area, an icon goes back
  const t = ev.target.closest('.mdit'), d = t && !ev.target.closest('.mdic') && docById(t.closest('.mdiw').dataset.doc); if (!d) return;
  if (d.min) winRestore(d); else if (activate(d)) winMaximize();
});

// ---------- panel (event delegation; no inline handlers so the CSP can forbid them) ----------
const CTRL_G = new RegExp(CONTROL.source, 'g');
const nnOf = a => a.pk || a.nn || (domainOf(M, a) && domainOf(M, a).nn) || (a.fk && fkLinks(a).some(l => !relOf(l.rel).opt));
let openSections = new Set(); // which <details> of the model panel are open (survives re-rendering)
const flagBox = (f, id, on, label, off) => `<label><input type="checkbox" data-f="${f}" data-id="${id}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}>${label}</label>`;
function checksHtml() {
  const L = [...lint(M, tgt()), ...NAMING.lintNaming(M)];
  const imported = notes.length ? `<p><b>Import notes</b></p><ul>${notes.map(n => `<li class="chk-warn">${esc(n)}</li>`).join('')}</ul>` : '';
  return imported + `<p><b>Model checks</b> <span class="hint">(${tgt()})</span></p>` + (L.length
    ? `<ul>${L.map(x => `<li class="chk-${x.level}">${esc(x.msg)}</li>`).join('')}</ul>` : '<p class="chk-ok">No problems found.</p>');
}
let myEmail = '';
const me = () => myEmail || $('ver-email').value.trim(); // the saved identity, else what is typed in the dialog (identity is saved at the first commit)
let warned = new Set(); // advisory: warn once per object per session
const lockMap = o => Object.assign(Object.create(null), o); // locks are looked up by object id: no prototype, so an id like "constructor" finds nothing
function lockBar(e) {
  if (!repo) return '';
  const l = (repo.locks || lockMap())[e.id], when = l && new Date(l.since).toLocaleString();
  if (!l) return '<div class="lockbar"><button data-act="lock" title="Tell your team you are editing this entity">Lock for editing</button></div>';
  if (l.owner.email === me()) return `<div class="lockbar mine">🔒 Locked by you since ${esc(when)} <button data-act="unlock">Unlock</button></div>`;
  return `<div class="lockbar">🔒 Locked by <b>${esc(l.owner.name)}</b> since ${esc(when)}. You can edit, but you cannot commit changes to this entity until they unlock it. <button data-act="breaklock">Break the lock…</button></div>`;
}
function warnIfLocked() {
  const l = repo && repo.locks && repo.locks[sel];
  if (l && l.owner.email !== me() && !warned.has(sel)) { warned.add(sel); toast(`${(ent(M, sel) || { n: 'This object' }).n} is locked by ${l.owner.name}. You will not be able to commit changes to it until they unlock it.`); }
}
function entityPanel(e) { // a summary and the things only this panel does; the columns, names and keys are edited in the Entity Editor
  const P = phys(), keys = e.a.filter(a => a.pk).map(a => P ? cname(a) : a.n), rels = M.r.filter(r => r.p === e.id || r.c === e.id).length;
  const color = `<label class="colrow">Header color <input type="color" data-f="ecol" value="${/^#[0-9a-fA-F]{6}$/.test(e.col || '') ? e.col : '#ece6d6'}"> <button type="button" data-act="ecolclr">Default</button></label>`;
  return `<div class="ee-sum"><p><b>${P ? 'Table' : 'Entity'}</b> <span class="ee-name">${esc(P ? tname(e) : e.n)}</span>${e.lo ? ' <span class="hint">(logical only)</span>' : ''}</p>
    <p class="hint">${e.a.length} ${P ? 'column' : 'attribute'}${e.a.length === 1 ? '' : 's'} · key: ${keys.length ? esc(keys.join(', ')) : 'none'} · ${rels} relationship${rels === 1 ? '' : 's'}${e.d ? ` · ${esc(e.d.length > 140 ? e.d.slice(0, 139) + '…' : e.d)}` : ''}</p>
    <p><button type="button" id="ee-open" title="Names, columns, keys and every other fact about it (double-click the entity)">Edit Entity…</button> ${dgObj() ? '<button data-act="dgremove">Remove from this diagram</button> ' : ''}<button data-act="del">Delete entity</button></p></div>
    <div>${lockBar(e)}${color}</div>`;
}
function relPanel(r) { // a summary; the Relationship Editor (double-click the line) edits everything
  const self = r.p === r.c, P = ent(M, r.p).n, C = ent(M, r.c).n, type = r.sc ? 'Subtype' : { ident: 'Identifying', nonid: 'Non-Identifying', nm: 'Non-Specific' }[relType(r)];
  const fks = r.card === 'N:M' ? '' : fkCols(ent(M, r.c), r.id).map(a => a.n).join(', ');
  return `<b>Relationship</b><p>${esc(P)} → ${esc(C)}${self ? ' (recursive)' : ''}</p>
    <p class="hint">${type}${r.card === 'N:M' ? ' · no foreign keys; the physical model gets a junction table' : ` · ${r.opt ? 'Optional' : 'Mandatory'} · ${esc(relCardText(r))}${fks ? ` · FK: ${esc(fks)}` : ''}`}${r.bn ? ` · ${esc(r.bn)}` : ''}</p>
    <p>${r.sc ? '<button type="button" data-act="scedit" title="Type, membership and discriminator (double-click the group symbol)">Edit Subtype Group…</button> ' : '<button type="button" data-act="redit" title="Type, existence, cardinality, phrases, names, triggers, role names ... (double-click the line)">Edit Relationship…</button> '}<button data-act="del">Delete relationship</button></p>`;
}
function clusterPanel(sc) { // a subtype cluster: the symbol on the diagram (double-click edits it)
  const kids = clusterRels(M, sc.id).map(r => ent(M, r.c).n);
  const color = `<label class="colrow">Group color <input type="color" data-f="sccol" value="${/^#[0-9a-fA-F]{6}$/.test(sc.col || '') ? sc.col : '#333333'}"> <button type="button" data-act="scclr">Default</button></label>`;
  return `<b>Subtype Group</b><p>${esc(ent(M, sc.p).n)} → ${esc(kids.join(', '))}</p><p class="hint">${esc(clusterText(sc))}${sc.disc ? ` · discriminator ${esc((attr(M, sc.disc) || {}).n || '')}` : ''}</p>
    <p><button type="button" data-act="scedit">Edit Subtype Group…</button> <button data-act="del">Delete Subtype Group</button></p>${color}`;
}
function viewPanel(v) { // a view: the View Editor edits it (double-click the box)
  if (!isStructured(v)) return `<b>View</b><input data-f="vn" value="${esc(v.n)}"><p class="hint">SELECT statement (exported as CREATE VIEW)</p><textarea data-f="vs" spellcheck="false">${esc(v.sql || '')}</textarea>
    <textarea class="desc" data-f="vd" placeholder="Description">${esc(v.d || '')}</textarea><p><button type="button" data-act="vedit">Edit View…</button> ${dgObj() ? '<button data-act="dgremove">Remove from this diagram</button> ' : ''}<button data-act="del">Delete view</button></p>`;
  return `<b>View</b><input data-f="vn" value="${esc(v.n)}"><p class="hint">${v.tb.length} table${v.tb.length === 1 ? '' : 's'} · ${(v.vc || []).length} column${(v.vc || []).length === 1 ? '' : 's'}${v.lo ? ' · logical only' : ''}${v.po ? ' · physical only' : ''}</p>
    <textarea class="desc" data-f="vd" placeholder="Description">${esc(v.d || '')}</textarea><p><button type="button" data-act="vedit">Edit Database View…</button> ${dgObj() ? '<button data-act="dgremove">Remove from this diagram</button> ' : ''}<button data-act="del">Delete view</button></p>`;
}
function viewRelPanel(vr) {
  return `<b>View relationship</b><p>${esc(tableNameOf(vr.p))} → ${esc(tableNameOf(vr.c))}</p><p class="hint">The table is in the view. A view relationship cannot be edited, only deleted (the table and its columns leave the view).</p><p><button data-act="del">Delete relationship</button></p>`;
}
const tableNameOf = id => (ent(M, id) || viewById(M, id) || { n: '?' }).n;

// ---- conceptual level
function conceptChecks() {
  const cs = M.concepts || [], un = cs.filter(c => !c.e), miss = M.e.filter(e => !cs.some(c => c.e === e.id)), unr = (M.crels || []).filter(r => !r.r);
  const L = [...un.map(c => `Concept "${c.n}" has no logical entity yet.`), ...(cs.length ? miss.map(e => `Logical entity "${e.n}" has no concept.`) : []), ...unr.map(r => `"${conOf(M, r.a).n}" and "${conOf(M, r.b).n}" are related here but not in the logical model.`)];
  return `<p><b>Conceptual checks</b></p>` + (L.length ? `<ul>${L.map(x => `<li class="chk-warn">${esc(x)}</li>`).join('')}</ul>` : '<p class="chk-ok">The conceptual and logical models agree.</p>');
}
function conceptPanel() {
  const c = conOf(M, sel), r = crelOf(M, sel);
  if (c) {
    const e = c.e && ent(M, c.e), free = M.e.filter(x => !(M.concepts || []).some(k => k.e === x.id));
    return `<b>Concept</b><input data-f="cn" value="${esc(c.n)}"><textarea class="desc" data-f="cd" placeholder="What is this, in plain words? (shared with the logical entity)">${esc(c.d || '')}</textarea>
      ${e ? `<p class="linkline">Linked to the logical entity <b>${esc(e.n)}</b> (${e.a.length} column${e.a.length === 1 ? '' : 's'}). Its name and description are shared: change either and both change.</p><p><button data-act="cshow">Show it in the logical model</button> <button data-act="cunlink">Unlink</button></p>`
        : `<p class="linkline hint">Not linked to a logical entity yet.</p><p><button data-act="crealone">Create the logical entity</button></p>${free.length ? `<label>…or link it to an existing entity <select data-f="clink"><option value="">choose…</option>${free.map(x => `<option value="${esc(x.id)}">${esc(x.n)}</option>`).join('')}</select></label><p class="hint">The concept then takes that entity's name and description.</p>` : ''}`}
      <p><button data-act="del">Delete concept</button></p>`;
  }
  if (r) {
    const a = conOf(M, r.a), b = conOf(M, r.b);
    return `<b>Concept relationship</b> <span class="hint">${esc(a.n)} → ${esc(b.n)}</span>
      <label>Cardinality <select data-f="ccard" ${r.r || r.sub ? 'disabled' : ''}>${['1:N', '1:1', 'N:M'].map(v => `<option ${r.card === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      ${r.r ? '<p class="hint">Linked to a logical relationship, so the cardinality is that one (change it in the logical model).</p>' : ''}
      <label>${esc(a.n)} … ${esc(b.n)} <input data-f="cv1" value="${esc(r.v1 || '')}" placeholder="verb phrase, e.g. places"></label>
      <label>${esc(b.n)} … ${esc(a.n)} <input data-f="cv2" value="${esc(r.v2 || '')}" placeholder="reverse reading, e.g. is placed by"></label>
      ${r.r ? '<p class="linkline">Linked to a logical relationship.</p>' : `<p class="linkline hint">Not in the logical model yet.</p><p><button data-act="crelone">Create the logical relationship</button></p>`}
      <p><button data-act="del">Delete relationship</button></p>`;
  }
  const cs = M.concepts || [], miss = M.e.filter(e => !cs.some(c => c.e === e.id)).length, unlinked = cs.filter(c => !c.e).length;
  return `<p class="hint">The conceptual model describes the business in plain words: the things it cares about and how they relate. Concepts link to the logical entities that detail them.<br>Add concepts with the Concept button, draw relationships between them, and give each relationship a verb phrase.</p>
    <p><button data-act="cgen" ${miss ? '' : 'disabled'}>Generate concepts from the logical model${miss ? ` (${miss})` : ''}</button></p>
    <p><button data-act="creal" ${unlinked || (M.crels || []).some(r => !r.r) ? '' : 'disabled'}>Create logical entities and relationships from the concepts</button></p>
    <label>Model name <input data-f="mname" value="${esc(M.name || '')}" placeholder="shown in reports"></label>${conceptChecks()}`;
}
function panel() {
  if (multi.size && !multi.has(sel)) multi.clear();
  const needPanel = () => document.dispatchEvent(new Event('er-need-panel')); // only the panel edits a relationship, view or concept: shell.js brings it up
  if (concept()) { pn.className = 'cols'; pn.innerHTML = conceptPanel(); if (conOf(M, sel) || crelOf(M, sel)) needPanel(); return; }
  const e = ent(M, sel), r = relOf(sel), v = viewOf(sel);
  pn.className = 'cols';
  if (e) pn.innerHTML = entityPanel(e);
  else if (r) { needPanel(); pn.innerHTML = relPanel(r); }
  else if (v) { needPanel(); pn.innerHTML = viewPanel(v); }
  else if (clusterOf(M, sel)) { needPanel(); pn.innerHTML = clusterPanel(clusterOf(M, sel)); }
  else if ((M.vr || []).some(x => x.id === sel)) { needPanel(); pn.innerHTML = viewRelPanel(M.vr.find(x => x.id === sel)); }
  else pn.innerHTML = modelPanel();
}
const sec = (id, title, body) => `<details data-sec="${id}" ${openSections.has(id) ? 'open' : ''}><summary><b>${title}</b></summary>${body}</details>`;
function modelPanel() {
  const dms = M.domains || [], gl = M.glossary || [];
  const domains = dms.map(d => `<div class="attr"><div class="row"><input data-f="dmn" data-id="${d.id}" value="${esc(d.n)}" title="Domain name"><input list="ltypes" data-f="dmt" data-id="${d.id}" value="${esc(d.t)}" title="Logical type">
      <button data-act="deldomain" data-id="${d.id}" title="Delete domain (columns keep their type)">✕</button></div>
      <div class="flags">${flagBox('dmnn', d.id, d.nn, 'Not null')}</div><input data-f="dman" data-id="${d.id}" value="${esc(d.an || '')}" placeholder="attribute name" title="Attribute name"><input data-f="dmcn" data-id="${d.id}" value="${esc(d.cn || '')}" placeholder="column name" title="Column name">
      <input data-f="dmdef" data-id="${d.id}" value="${esc(d.def || '')}" placeholder="default (SQL expression)"><input data-f="dmd" data-id="${d.id}" value="${esc(d.d || '')}" placeholder="description"></div>`).join('');
  const gaps = GLO.undefinedTerms(M).length, terms = `<p class="hint">${gl.length} term${gl.length === 1 ? '' : 's'}${gaps ? `, ${gaps} used by columns but not defined` : ''}. A term's abbreviation can be copied into a Naming Convention.</p><button data-act="openglossary">Open the Business Glossary…</button> `;
  return `<p class="hint">Select an object. Drag to move, drag empty space to select several, right-drag to pan, wheel to zoom.<br>Delete removes the selection. Ctrl+Z / Ctrl+Y undo and redo.<br>New here? Press <b>F1</b> for the Help Centre.</p>
    <label>Model name <input data-f="mname" value="${esc(M.name || '')}" placeholder="shown in reports"></label>
    ${dgObj() ? dgAddHtml() : ''}
    ${sec('domains', `Domains (${dms.length})`, `<p class="hint">A domain is a reusable column definition. A column linked to one takes its type, NOT NULL and default from it.</p>${domains}<button data-act="adddomain">+ domain</button>`)}
    ${sec('mopts', 'Model options', `<label>Max Entity Name Length <input type="number" min="0" max="256" data-f="entlen" value="${entNameMax(M)}" title="Longest entity name allowed (0 to 256, default ${ENT_NAME_LEN})"></label>`)}
    ${sec('glossary', `Glossary (${gl.length} terms)`, `${terms}<p class="hint">Naming standards (case, prefix, abbreviations) are Naming Conventions in the Data Dictionary; Govern &gt; Apply Naming Convention applies one.</p>`)}
    ${checksHtml()}`;
}
const dgAddHtml = () => {
  const miss = [...M.e.map(e => [e.id, e.n]), ...(phys() ? (M.views || []).map(v => [v.id, '«view» ' + v.n]) : [])].filter(([id]) => !dgObj().objs.some(o => o.id === id));
  return miss.length ? `<label>Add to this diagram <select data-f="dgadd"><option value="">choose…</option>${miss.map(([id, n]) => `<option value="${esc(id)}">${esc(n)}</option>`).join('')}</select></label>` : '';
};
const idxOf = id => ent(M, sel).idx.find(i => i.id === id);
const setOrDrop = (o, k, v) => { if (v) o[k] = v; else delete o[k]; };
const NAME_FIELDS = new Set(['dman', 'dmcn', 'cn', 'cv1', 'cv2', 'rv1', 'rv2', 'en', 'an', 'epn', 'apn', 'in', 'vn', 'dmn', 'gt', 'ga', 'mname', 'dgname']);
pn.addEventListener('click', ev => { if (ev.target.id === 'ee-open') openEe(sel); });
pn.addEventListener('input', ev => {
  warnIfLocked();
  const t = ev.target, f = t.dataset.f, a = t.dataset.id && attr(M, t.dataset.id);
  if (NAME_FIELDS.has(f) && CTRL_G.test(t.value)) { CTRL_G.lastIndex = 0; t.value = t.value.replace(CTRL_G, ''); } CTRL_G.lastIndex = 0; // names cannot hold control characters
  if (f === 'en') ent(M, sel).n = t.value; else if (f === 'an') a.n = t.value; else if (f === 'at') a.t = t.value;
  else if (f === 'epn') setOrDrop(ent(M, sel), 'pn', t.value.trim());
  else if (f === 'apn') setOrDrop(a, 'pn', t.value.trim());
  else if (f === 'apt') { a.pt = a.pt || {}; setOrDrop(a.pt, tgt(), t.value.trim()); if (!Object.keys(a.pt).length) delete a.pt; }
  else if (f === 'in') idxOf(t.dataset.id).n = t.value;
  else if (f === 'vn') viewOf(sel).n = t.value; else if (f === 'vs') viewOf(sel).sql = t.value;
  else if (f === 'ed') { const e = ent(M, sel); setOrDrop(e, 'd', t.value); markTyped(e); } else if (f === 'ad') { setOrDrop(a, 'd', t.value); markTyped(a); }
  else if (f === 'vd') setOrDrop(viewOf(sel), 'd', t.value);
  else if (f === 'cn') { const c = conOf(M, sel); c.n = t.value; if (c.e) ent(M, c.e).n = t.value; }
  else if (f === 'cd') { const c = conOf(M, sel); setOrDrop(c, 'd', t.value); if (c.e) setOrDrop(ent(M, c.e), 'd', t.value); }
  else if (f === 'cv1' || f === 'cv2') { const cr = crelOf(M, sel); setOrDrop(cr, f.slice(1), t.value); if (cr.r) setOrDrop(M.r.find(x => x.id === cr.r), f === 'cv1' ? 'vp' : 'vc', t.value); }
  else if (f === 'ecol') ent(M, sel).col = t.value;
  else if (f === 'sccol') setCluster(M, sel, { col: t.value });
  else if (f === 'mname') setOrDrop(M, 'name', t.value);
  else if (['dmn', 'dmt', 'dmdef', 'dmd', 'dman', 'dmcn'].includes(f)) { const d = M.domains.find(x => x.id === t.dataset.id); if (f === 'dman') setOrDrop(d, 'an', t.value); else if (f === 'dmcn') setOrDrop(d, 'cn', t.value); else if (f === 'dmn') d.n = t.value; else if (f === 'dmt') d.t = t.value; else if (f === 'dmdef') setOrDrop(d, 'def', t.value); else setOrDrop(d, 'd', t.value); }
  else if (f === 'agt') GLO.setTerm(M, a, t.value);
  else return;
  commit(f + (t.dataset.id || sel));
});
pn.addEventListener('change', ev => {
  warnIfLocked();
  const t = ev.target, f = t.dataset.f;
  if (f === 'ccard') crelOf(M, sel).card = t.value;
  else if (f === 'clink') { if (!t.value) return; const c = conOf(M, sel); c.e = t.value; toast(`Linked: the concept now takes the name of "${ent(M, t.value).n}".`, true); }
  else if (f === 'apk') attr(M, t.dataset.id).pk = t.checked;
  else if (f === 'ann') attr(M, t.dataset.id).nn = t.checked;
  else if (f === 'auq') attr(M, t.dataset.id).uq = t.checked;
  else if (f === 'aai') setOrDrop(attr(M, t.dataset.id), 'ai', t.checked);
  else if (f === 'iuq') idxOf(t.dataset.id).uq = t.checked;
  else if (f === 'icol') { const i = idxOf(t.dataset.id), c = t.dataset.attr; i.cols = t.checked ? [...i.cols, c] : i.cols.filter(x => x !== c); }
  else if (f === 'adom') setOrDrop(attr(M, t.dataset.id), 'dom', t.value);
  else if (f === 'dmnn') { const d = M.domains.find(x => x.id === t.dataset.id); if (t.checked) d.nn = true; else delete d.nn; }
  else if (f === 'entlen') { const n = t.value === '' ? NaN : Math.min(256, Math.max(0, Math.round(+t.value))); if (!Number.isFinite(n) || n === ENT_NAME_LEN) { if (M.opt) { delete M.opt.entNameLen; if (!Object.keys(M.opt).length) delete M.opt; } } else (M.opt = M.opt || {}).entNameLen = n; }
  else if (f === 'dgadd') { if (!t.value) return; const k = DG.entities(ctx()).length + DG.views(ctx()).length; dgObj().objs.push({ id: t.value, x: 80 + 240 * (k % 4), y: 60 + 170 * Math.floor(k / 4) }); sel = t.value; }
  else return;
  commit(); panel();
});
pn.addEventListener('click', ev => {
  const b = ev.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act, e = ent(M, sel);
  if (act === 'cgen') { const n = genConcepts(M); toast(`Added ${n.concepts} concept(s) and ${n.rels} relationship(s).`, true); }
  else if (act === 'creal') { const n = realize(M); toast(`Created ${n.entities} logical entit${n.entities === 1 ? 'y' : 'ies'} and ${n.rels} relationship(s).${n.skipped.length ? ' Could not create: ' + n.skipped.join(', ') + ' (the parent needs a key; many-to-many cannot join a thing to itself).' : ''}`, !n.skipped.length); }
  else if (act === 'crealone') { realizeConcept(M, conOf(M, sel)); toast('Created the logical entity, with an id key. Add its columns in the logical model.', true); }
  else if (act === 'crelone') { const r = crelOf(M, sel); if (!realizeRel(M, r)) return toast(conOf(M, r.a).e && conOf(M, r.b).e ? 'The logical model cannot hold this relationship: the parent needs a key, and many-to-many cannot join a thing to itself.' : 'Create the logical entities for both concepts first.'); }
  else if (act === 'cunlink') delete conOf(M, sel).e;
  else if (act === 'ecolclr') delete e.col;
  else if (act === 'scclr') setCluster(M, sel, { col: '' });
  else if (act === 'cshow') { $('viewmode').value = 'logical'; $('viewmode').dispatchEvent(new Event('change')); return; }
  else if (act === 'delattr') delAttr(M, b.dataset.id);
  else if (act === 'addidx') (e.idx = e.idx || []).push({ id: uid(), n: `ix_${physName(e.n)}_${e.idx.length + 1}`, cols: [], uq: false });
  else if (act === 'delidx') e.idx = e.idx.filter(i => i.id !== b.dataset.id);
  else if (act === 'redit') return openRe(sel);
  else if (act === 'scedit') return openSc(clusterOf(M, sel) ? sel : (relOf(sel) || {}).sc);
  else if (act === 'vedit') return openVe(sel);
  else if (act === 'adddomain') { openSections.add('domains'); for (const i of ['dm-n', 'dm-an', 'dm-cn']) $(i).value = ''; $('dm-t').value = 'CHAR(10)'; $('dm-ok').disabled = true; $('dm').showModal(); $('dm-n').focus(); return; } // no default name: OK stays off until the three names are typed
  else if (act === 'deldomain') delDomain(M, b.dataset.id);
  else if (act === 'openglossary') { openGl(); return; }
  else if (act === 'lock' || act === 'unlock' || act === 'breaklock') return lockAction(act);
  else if (act === 'dgremove') { const g = dgObj(); g.objs = g.objs.filter(o => o.id !== sel); sel = null; }
  else if (act === 'del') return del();
  commit(); panel();
});
pn.addEventListener('toggle', ev => { const id = ev.target.dataset && ev.target.dataset.sec; if (id) ev.target.open ? openSections.add(id) : openSections.delete(id); }, true);

// ---------- commands ----------
function hint() {
  bar.classList.toggle('rel', mode === 'rel'); cv.style.cursor = mode === 'ent' || mode === 'view' ? 'crosshair' : mode === 'pan' || mode === 'move' ? 'grab' : mode === 'zoomi' ? 'zoom-in' : '';
  const what = concept() ? 'concept' : 'entity';
  const sub = mode === 'rel' && !concept() && /^(sx|si|x|i)$/.test($('reltype').value), vrt = mode === 'rel' && $('reltype').value === 'vr';
  $('hint').textContent = vrt ? (pend ? 'Click the view' : 'Click the table (or view) the view reads') : sub ? (pend ? 'Click a subtype with no key of its own (Ctrl+click adds more). Esc stops.' : 'Click the supertype') : mode === 'rel' && $('reltype').value === 'ident' && !concept() && !pend ? 'Click the parent entity (or a subtype group symbol to add a subtype)' : mode === 'rel' ? (pend ? `Click the child ${what} (the same one again makes it recursive)` : `Click the parent ${what}`)
    : mode === 'move' ? 'Drag an attribute onto the rows of an entity to move it; hold Ctrl to copy it. Ctrl+C on an attribute then Ctrl+V on an entity also copies. Esc or Select stops.' : mode === 'zoomi' ? 'Drag up on the diagram to zoom in, down to zoom out. Esc or Select stops.' : mode === 'pan' ? 'Drag the diagram to move around it. Esc or Select stops.' : mode === 'ent' ? `Click the diagram to place ${concept() ? 'a concept' : 'an entity'}. Esc or Select stops.` : mode === 'view' ? 'Click the diagram to place a view. Esc or Select stops.' : '';
  if (mode === 'draw') DOBUI.hint(); // the armed Design > Shapes / Objects tool says what to click (diagram-objects-dialogs.js)
  draw();
}
const freeSpot = () => { const k = DG.entities(ctx()).length + DG.views(ctx()).length; return { x: 80 + 240 * (k % 4), y: 60 + 170 * Math.floor(k / 4) }; };
// Placing objects: Design > Entity (or View) arms a tool that stays armed; each click on empty diagram drops one there and opens its name for editing
// in place (Enter keeps what you typed, Esc keeps the default name). Select, Esc, or choosing another tool stops it.
// ---- foreign keys: the questions asked when a parent key lands on a name already used (Duplicate Attribute), is reached by a second relationship (Duplicate Relationship),
// or comes back to the same entity (Recursive Relationship).
let askingFk = false;
const FK_TEXT = {
  native: (c) => `This relationship adds foreign key attributes to ${c}, which already has an attribute with the same name. Choose what to do with each clash:`,
  duplicate: () => 'These two entities are already linked by another relationship. Foreign keys that overlap are merged into one unless each gets its own rolename. To keep separate foreign keys, enter a rolename below.',
  recursive: () => 'This relationship links the entity to itself, so its keys come back into the same entity. To add them as new attributes, give each one a rolename.',
};
// items [{id, name, kind: 'native'|'duplicate'|'recursive', rel?, needOne?}] -> Promise of {id: {action, name}} (action: replace | role | rename | unify | self), or null when cancelled. info: {parent, child} entities.
async function askFk(items, info) {
  const out = {};
  for (const kind of ['native', 'duplicate', 'recursive']) {
    const its = items.filter(i => i.kind === kind); if (!its.length) continue;
    const r = await askFkKind(kind, its, info); if (!r) return null; Object.assign(out, r);
  }
  return out;
}
function askFkKind(kind, items, info) {
  const dlg = $('fkdlg'), child = info.child, taken = new Set(child.a.map(a => a.n.toLowerCase())), needOne = kind === 'recursive' && items.some(i => i.needOne !== false);
  $('fk-title').textContent = kind === 'native' ? 'Duplicate Attribute' : kind === 'duplicate' ? 'Duplicate Relationship' : items.length > 1 ? 'Recursive Relationship for Multiple Keys' : 'Recursive Relationship';
  $('fk-intro').textContent = FK_TEXT[kind](child.n); $('fk-err').textContent = ''; $('fk-cancel').hidden = kind === 'native'; // (the Duplicate Attribute dialog has no Cancel button; Esc still closes it)
  const nameBox = (n, v = '') => `<input data-n="${n}" maxlength="100" autocomplete="off" value="${esc(v)}" aria-label="${n === 'rename' ? 'New name of the existing attribute' : 'Logical Rolename'}">`;
  if (kind === 'native') {
    $('fk-rows').innerHTML = `<div class="fk-two"><div><label>Propagating Attributes to Resolve</label><select id="fk-list" size="6" data-parent="${esc(info.parent.n)}">${items.map((it, i) => `<option value="${i}" ${i === 0 ? 'selected' : ''}>${esc(it.name)}</option>`).join('')}</select></div>
      <div id="fk-acts">${[['replace', 'Replace Existing Attribute with propagating Attribute'], ['role', 'Rolename propagating Attribute', 1], ['rename', 'Change Existing Attribute Name to allow propagating Attribute Name', 1], ['unify', 'Unify Existing Attribute with propagating Attribute']]
        .map(([v, l, box]) => `<label class="inl"><input type="radio" name="fkact" value="${v}"> ${l}</label>${box ? nameBox(v === 'role' ? 'role' : 'rename') : ''}`).join('')}</div></div>`;
  } else if (kind === 'duplicate') { // one key at a time: the entities and the key read-only, the Logical Rolename and the Default Column Rolename as boxes with lists, Synchronize ticked (and enabled)
    const roles = [...new Set(M.e.flatMap(e => e.a.map(x => x.fk && x.fk.role).filter(Boolean)))], dl = `<datalist id="fk-roles">${roles.map(v => `<option value="${esc(v)}">`).join('')}</datalist>`;
    $('fk-rows').innerHTML = `${items.length > 1 ? `<label>Propagating Attributes to Resolve</label><select id="fk-list" size="4">${items.map((it, i) => `<option value="${i}" ${i === 0 ? 'selected' : ''}>${esc(it.name)}</option>`).join('')}</select>` : ''}
      <label>Parent Entity:</label><input value="${esc(info.parent.n)}" readonly aria-label="Parent Entity"><label>Child Entity:</label><input value="${esc(child.n)}" readonly aria-label="Child Entity">
      <label>Attribute Name (Read-Only):</label><input id="fk-an" readonly aria-label="Attribute Name"><label>Logical Rolename:</label>${nameBox('role')}<label>Default Column Name:</label><input id="fk-dcn" readonly aria-label="Default Column Name">
      <label>Default Column Rolename:</label><input data-n="crole" maxlength="100" autocomplete="off" list="fk-roles" aria-label="Default Column Rolename"><label class="chk"><input type="checkbox" data-n="sync" checked> Synchronize Column Rolename with Logical Rolename</label>${dl}`;
    $('fk-rows').querySelector('[data-n=role]').setAttribute('list', 'fk-roles');
  } else {
    $('fk-rows').innerHTML = `<p class="hint">Parent Entity: <b>${esc(info.parent.n)}</b> · Child Entity: <b>${esc(child.n)}</b></p><table class="atbl"><tr><th>Key Name</th><th>Logical Rolename</th><th>Default Column Name</th><th>Default Column Rolename</th></tr>${items.map((it, i) =>
      `<tr data-i="${i}" data-key="${esc(it.col || it.name)}"><td>${esc(it.name)}</td><td>${nameBox('role')}</td><td class="dcn">${esc(it.col || it.name)}</td><td class="dcr"></td></tr>`).join('')}</table>
      <label class="chk"><input type="checkbox" checked disabled> Synchronize Column Rolename with Logical Rolename</label>`;
  }
  const st = items.map(() => ({ v: '', role: '', rename: '', crole: '', sync: true })); let cur = 0;
  const box = n => $('fk-rows').querySelector(`[data-n=${n}]`);
  const complete = () => (kind === 'native' ? st.every(x => x.v) : !needOne || st.some(x => x.role.trim()));
  const sync = () => {
    if (kind === 'native') { const x = st[cur]; for (const r of $('fk-rows').querySelectorAll('input[type=radio]')) r.checked = r.value === x.v; for (const n of ['role', 'rename']) { box(n).value = x[n]; box(n).disabled = x.v !== n; } }
    else if (kind === 'duplicate') { const x = st[cur], it = items[cur], v = x.role.trim(); $('fk-an').value = it.name; $('fk-dcn').value = (x.sync ? v : x.crole.trim()) || it.col || it.name; box('crole').disabled = x.sync; box('crole').value = x.sync ? v : x.crole; box('role').value = x.role; box('sync').checked = x.sync; }
    else for (const tr of $('fk-rows').querySelectorAll('tr[data-i]')) { const v = st[+tr.dataset.i].role.trim(); tr.querySelector('.dcn').textContent = v || tr.dataset.key; tr.querySelector('.dcr').textContent = v; }
    $('fk-ok').disabled = !complete();
  };
  return new Promise(done => {
    const fin = new AbortController(), finish = v => { fin.abort(); dlg.close(); done(v); }, o = { signal: fin.signal };
    $('fk-rows').addEventListener('input', ev => {
      const t = ev.target; if (kind === 'native') { if (t.type === 'radio') st[cur].v = t.value; else st[cur][t.dataset.n] = t.value; } else if (kind === 'duplicate') { if (t.dataset.n === 'sync') st[cur].sync = t.checked; else st[cur][t.dataset.n] = t.value; } else st[+t.closest('tr').dataset.i].role = t.value; sync();
    }, o);
    $('fk-rows').addEventListener('change', ev => { if (ev.target.id === 'fk-list') { cur = +ev.target.value; sync(); } else if (kind === 'duplicate' && ev.target.dataset.n === 'sync') sync(); }, o);
    $('fk-cancel').addEventListener('click', () => finish(null), o);
    dlg.addEventListener('cancel', ev => { ev.preventDefault(); finish(null); }, o);
    $('fk-help').addEventListener('click', () => openHelp('keys-rel'), o);
    $('fk-ok').addEventListener('click', () => {
      const res = {}, used = new Set(taken);
      for (const [i, it] of items.entries()) {
        const x = st[i], v = kind === 'native' ? x.v : x.role.trim() ? 'role' : kind === 'recursive' ? 'self' : 'unify', name = v === 'role' ? x.role.trim() : v === 'rename' ? x.rename.trim() : '';
        if ((v === 'role' || v === 'rename') && (!name || used.has(name.toLowerCase()) || /[\u0000-\u001f]/.test(name))) return ($('fk-err').textContent = !name ? `Key ${it.name}: type a name.` : `Key ${it.name}: "${name}" is already used in ${child.n}.`);
        if (name) used.add(name.toLowerCase()); res[it.id] = { action: v, name, ...(kind === 'duplicate' && v === 'role' && !x.sync && x.crole.trim() && x.crole.trim() !== name ? { crole: x.crole.trim() } : {}) };
      }
      finish(res);
    }, o);
    sync(); dlg.showModal(); const f0 = $('fk-rows').querySelector('input[data-n=role]:not(:disabled), #fk-list'); if (f0) f0.focus();
  });
}
// The plan for relationship p -> c as the questions to ask: one item per parent key whose landing needs a decision.
const fkItems = (p, c, rel) => fkPlan(M, p, c).filter(x => x.kind).map(x => ({ id: rel ? rel + ':' + x.key : x.key, name: x.name, kind: x.kind, needOne: true }));
async function createRel(p, c, o) { // Insert > relationship: both ends chosen
  const ring = o.card !== 'N:M' && p !== c && (o.ident || o.sub) ? identRing(M, p, c) : null; if (ring) { toast(ring); hint(); return; }
  const items = o.card === 'N:M' ? [] : fkItems(p, c);
  let resolve; if (items.length) { resolve = await askFk(items, { parent: ent(M, p), child: ent(M, c) }); if (!resolve) { if (items[0].kind !== 'native') burnRelNo(M); hint(); return; } } // (the relationship tool stays armed: the next two clicks draw the next one)
  const own = ent(M, c).a.filter(a => a.pk && !a.fk).length, r = addRel(M, p, c, { ...o, resolve });
  if (!r) toast(o.card === 'N:M' ? 'The parent needs a primary key attribute to resolve a non-specific relationship.' : 'A recursive relationship needs a role name for at least one key.');
  else {
    for (const it of items) { const got = resolve && resolve[it.id]; if (got && got.crole && !setRole(M, r.id, it.id, got.name, got.crole)) toast(`The Default Column Rolename "${got.crole}" cannot be used: a column of ${ent(M, c).n} already has that name.`); } // Synchronize unticked: the physical column name differs from the logical rolename
    const dt = OPTS.relTrg(OPTS.cur); if (dt && !r.sc && r.card !== 'N:M') r.trg = JSON.parse(JSON.stringify(dt)); // Options > Schema Objects: the Trigger actions a new relationship starts with
    const demoted = own - ent(M, c).a.filter(a => a.pk && !a.fk).length;
    if (demoted > 0) toast(`The subtype inherits its key; ${demoted} own key column(s) became ordinary columns.`);
    commit();
  }
  sel = r && r.id; panel(); hint();
}
// ---- subtype clusters and view relationships (Design > Relationships)
const scMessage = res => info('Subtype Group', `<p>${esc(res.error)}</p>`); // an error box with OK
function subtypeClick(id, ev) { // Complete / Incomplete Subtype Cluster: the supertype, then a subtype (Ctrl+click adds more subtypes to the same cluster); the tool is disarmed after the gesture
  if (!pend) { pend = id; pendSc = null; return; }
  const more = ev.ctrlKey || ev.metaKey, res = pendSc && clusterOf(M, pendSc) ? addToCluster(M, pendSc, id) : addSubtypes(M, pend, [id], { type: /^(si|i)$/.test($('reltype').value) ? 'i' : 'c' });
  if (res.error) { mode = pend = pendSc = null; scMessage(res); return; }
  if (res.silent) return; // a cycle: refused without a message (the cursor shows it), the tool stays armed
  pendSc = res.sc.id; sel = res.sc.id; commit(); panel();
  if (!more) mode = pend = pendSc = null;
}
function relClick(g, id, ev) { // the relationship tools that are not a plain parent-child pair; true when the click was handled
  const rt = $('reltype').value;
  if (rt === 'vr') { // View Relationship: the table (or a view) first, then the view; it adds the table to the view
    if (!g.dataset.e && !g.dataset.v) return true;
    if (!pend) { pend = id; return true; }
    if (!g.dataset.v) return true;
    const r = addViewRel(M, pend, id); mode = pend = null;
    if (r) { sel = r.id; commit(); panel(); } else toast('A view relationship runs from a table (or another view) to a view, and a view cannot read itself.');
    return true;
  }
  if (/^(sx|si|x|i)$/.test(rt)) { if (g.dataset.e) subtypeClick(id, ev); return true; }
  if (g.dataset.v) return true;
  if (g.dataset.sc) { if (rt === 'ident' && !pend) pend = pendSc = id; return true; } // Identifying: the cluster symbol, then the entity to add
  if (pendSc && pend === pendSc) { const res = addToCluster(M, pendSc, id); mode = pend = pendSc = null; if (res.error) scMessage(res); else if (!res.silent) { sel = res.sc.id; commit(); panel(); } return true; }
  return false;
}
async function delClusterFlow(id) { // right-click the symbol > Delete Subtype Cluster: the children lose the supertype's key
  if (!(await ask('Are you sure you want to delete the selected subtype groups?', 'Yes', 'No'))) return;
  delCluster(M, id); sel = null; commit(); panel(); draw();
}
async function delViewRelFlow(id) {
  const r = (M.vr || []).find(x => x.id === id); if (!r) return;
  if (!(await ask(`Are you sure you want to delete the relationship , parent: ${tableNameOf(r.p)} -> child: ${tableNameOf(r.c)}?`, 'Yes', 'No'))) return;
  delViewRel(M, id); sel = null; commit(); panel(); draw();
}
async function askPendingFk(need) { // a key column was added to an entity that has a recursive relationship: it asks for a role name per key (Recursive Relationship for Multiple Keys)
  askingFk = true;
  try {
    const res = {};
    for (const rel of [...new Set(need.map(n => n.rel))]) {
      const r = M.r.find(x => x.id === rel), child = r && ent(M, r.c); if (!child) continue;
      const needOne = !child.a.some(a => linkOf(a, rel)), items = need.filter(n => n.rel === rel).map(n => ({ id: n.rel + ':' + n.key, name: (attr(M, n.key) || {}).n || '', kind: n.kind, needOne }));
      const got = await askFk(items, { parent: child, child }); if (got) Object.assign(res, got);
    }
    syncFks(M, res); commit(); panel();
  } finally { askingFk = false; }
}
// Snap to Grid (Display Options > Diagram): a position is rounded to the grid step while the grid is on
const snapv = v => { const D = dispOf(); return D.grid ? Math.round(Math.round(v / gridPx(D)) * gridPx(D)) : Math.round(v); };
function placeAt(cx, cy, kind = 'ent') {
  const p = world({ clientX: cx, clientY: cy }), x = snapv(p.x), y = snapv(p.y), dg = dgObj();
  if (concept()) { const c = addConcept(M, 'Concept' + ((M.concepts || []).length + 1), { x, y }); if (dg) dg.objs.push({ id: c.id, x, y }); sel = c.id; }
  else if (kind === 'view') {
    const tables = [...new Set([...multi, ...(sel ? [sel] : [])])].filter(id => ent(M, id) && (!dg || DG.posRef(M, dg, ent(M, id)))); // tables selected: the view reads them (a relationship from each); none: an empty view
    const v = addView(M, { x, y, tables }); if (dg) dg.objs.push({ id: v.id, x, y }); multi.clear(); sel = v.id;
  } else {
    const no = newEntNo(M); // a file-wide counter that never goes back: deleting Entity3 does not make the next one Entity3 again
    const e = { id: uid(), n: 'Entity' + no, no, x, y, a: [] }; // empty: you add the key and the other attributes yourself
    M.e.push(e); if (dg) dg.objs.push({ id: e.id, x, y }); sel = e.id;
  }
  commit(); panel(); const id = sel; setTimeout(() => inlineName(id), 0); // after the mouse-down's own focus change, or the browser would close the box at once
}
// Case Shift (Model Options > General Options > Naming Rules) is applied while a name is typed: the text is converted in place and the cursor stays where it was.
// Names that already exist are not converted, and Paste, Move / copy and imports never come through here.
function shiftLive(inp) {
  const v = inp.value, s = NSTD.caseShift(M, v); if (s === v) return;
  const a = inp.selectionStart, b = inp.selectionEnd; inp.value = s;
  if (a !== null) inp.setSelectionRange(NSTD.caseShift(M, v.slice(0, a)).length, NSTD.caseShift(M, v.slice(0, b)).length);
}
function inlineName(id) { // an input over the new box's title; Enter or a click elsewhere keeps the name, Esc keeps the default
  const o = ent(M, id) || viewOf(id) || conOf(M, id), at = o && P(o); if (!o || !at) return;
  const st = $('stage'), sr = st.getBoundingClientRect(), cr = cv.getBoundingClientRect(), w = Math.max(110, (concept() ? DG.cW(o) : ent(M, id) ? DG.wOf(ctx(), o) : DG.W) * V.s);
  const inp = document.createElement('input'); inp.id = 'inl'; inp.value = o.n; inp.setAttribute('aria-label', 'Name');
  inp.style.cssText = `position:absolute;left:${cr.left - sr.left + V.tx + at.x * V.s}px;top:${cr.top - sr.top + V.ty + at.y * V.s}px;width:${w}px;height:${Math.max(22, 28 * V.s)}px`;
  st.appendChild(inp); inp.focus(); inp.select(); inp.addEventListener('input', () => shiftLive(inp));
  let over = false;
  const done = (keep, enter) => { if (over || !inp.isConnected) return; const v = inp.value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0;
    const np = keep && v && v !== o.n && ent(M, id) ? entNameProblem(M, v, id) : null; // the same name rules as the Entity Editor
    if (np) { toast(np.replace(/\n/g, ' ')); if (enter) { inp.focus(); return; } over = true; inp.remove(); return; } // Enter: the box stays for another name; clicking away keeps the old one
    over = true; inp.remove();
    if (keep && v && v !== o.n) { o.n = v; if (conOf(M, id) && conOf(M, id).e) ent(M, conOf(M, id).e).n = v; commit('inl' + id); panel(); }
    if (enter && ent(M, id)) setTimeout(() => inlineAttr(id), 0); }; // Enter on a new entity's name goes on to its first key attribute
  inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true, true); else if (e.key === 'Escape') done(false); });
  inp.addEventListener('blur', () => done(true));
}
const dmFilled = () => ['dm-n', 'dm-an', 'dm-cn'].every(i => $(i).value.replace(CTRL_G, '').trim());
for (const i of ['dm-n', 'dm-an', 'dm-cn']) $(i).addEventListener('input', () => { CTRL_G.lastIndex = 0; $('dm-ok').disabled = !dmFilled(); CTRL_G.lastIndex = 0; });
$('dm-cancel').addEventListener('click', () => $('dm').close());
$('dm-ok').addEventListener('click', () => {
  if (!dmFilled()) return; const v = i => { const r = $(i).value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; return r; };
  (M.domains = M.domains || []).push({ id: uid(), n: v('dm-n'), an: v('dm-an'), cn: v('dm-cn'), t: v('dm-t') || 'CHAR(10)' }); $('dm').close(); commit(); panel();
});
const opts = l => l.map(t => `<option value="${esc(t)}">`).join('');
function syncBar() {
  $('target').value = tgt(); $('viewmode').value = VIEW;
  pmBar(); glTerms();
  $('ltypes').innerHTML = opts([...LOGICAL_TYPES].sort()); $('ptypes').innerHTML = opts(PHYSICAL_TYPES(tgt(), M));
  $('platbar').hidden = !M.platform; $('platbar').textContent = M.platform ? platFull() : ''; $('platbar').title = M.platform ? 'The database platform and version of this physical model (Database > Target Database)' : '';
  if (typeof shellUpdate === 'function') shellUpdate();
}
function del() {
  if (DOBUI.owns(sel)) return DOBUI.del(sel); // a shape, line, title or text block, a user or role symbol, a Business Data Object (diagram-objects-dialogs.js)
  if (multi.size > 1 && [...multi].every(id => relOf(id))) return delRelsFlow([...multi]); // several relationship lines: one question for all
  if (multi.size > 1) { // entities are asked about one by one (Delete Entity); the rest go at once
    const ids = [...multi], es = ids.filter(id => ent(M, id)); for (const id of ids) { if (conOf(M, id)) delConcept(M, id); else if (!ent(M, id) && !relOf(id)) delView(M, id); } // (a relationship line picked with Ctrl+Shift+A is left alone)
    multi.clear(); sel = null; if (ids.length > es.length) { commit(); panel(); draw(); } if (es.length) return delEntityFlow(es); return;
  }
  if (!concept() && clusterOf(M, sel)) return delClusterFlow(sel);
  if (!concept() && (M.vr || []).some(x => x.id === sel)) return delViewRelFlow(sel);
  if (concept()) { if (conOf(M, sel)) delConcept(M, sel); else delCrel(M, sel); sel = null; commit(); panel(); return; }
  if (relOf(sel)) return delRelFlow(sel); // asks first (Make Foreign Keys Native)
  if (ent(M, sel)) return delEntityFlow([sel]); // asks first (Make All Child FK's Native)
  delView(M, sel); sel = null; commit(); panel();
}
function zoomTo(s) { zoomAt({ x: cv.clientWidth / 2, y: cv.clientHeight / 2 }, s / V.s); }
function zoomAt(p, k) {
  const s = Math.min(4, Math.max(0.1, V.s * k)); // 400% is the largest preset of the Zoom menu
  V.tx = p.x - (p.x - V.tx) * s / V.s; V.ty = p.y - (p.y - V.ty) * s / V.s; V.s = s; applyView();
}
// Align or space out the selected objects; one undo step.
function alignSel(kind) {
  const objs = [...multi].map(id => ent(M, id) || viewOf(id) || conOf(M, id)).filter(Boolean).map(o => ({ o, p: P(o), z: sizeOf(o) })).filter(x => x.p);
  if (objs.length < 2) return toast('Select two or more objects first: Shift+click them, or drag a rectangle around them.');
  const min = f => Math.min(...objs.map(f)), max = f => Math.max(...objs.map(f));
  if (kind === 'left') objs.forEach(x => { x.p.x = min(a => a.p.x); }); else if (kind === 'right') { const r = max(a => a.p.x + a.z.w); objs.forEach(x => { x.p.x = r - x.z.w; }); }
  else if (kind === 'center') { const c = (min(a => a.p.x) + max(a => a.p.x + a.z.w)) / 2; objs.forEach(x => { x.p.x = Math.round(c - x.z.w / 2); }); }
  else if (kind === 'top') objs.forEach(x => { x.p.y = min(a => a.p.y); }); else if (kind === 'bottom') { const b = max(a => a.p.y + a.z.h); objs.forEach(x => { x.p.y = b - x.z.h; }); }
  else if (kind === 'middle') { const c = (min(a => a.p.y) + max(a => a.p.y + a.z.h)) / 2; objs.forEach(x => { x.p.y = Math.round(c - x.z.h / 2); }); }
  else { // distribute: equal gaps between the outermost two, in order along the axis
    const h = kind === 'distH', key = x => (h ? x.p.x : x.p.y), len = x => (h ? x.z.w : x.z.h), o = objs.slice().sort((a, b) => key(a) - key(b));
    const span = key(o[o.length - 1]) + len(o[o.length - 1]) - key(o[0]), gap = (span - o.reduce((n, x) => n + len(x), 0)) / (o.length - 1); let at = key(o[0]);
    for (const x of o) { if (h) x.p.x = Math.round(at); else x.p.y = Math.round(at); at += len(x) + gap; }
  }
  commit('align'); draw();
}
function setDetail(v) { DISP.detail = DISP.pdetail = v; try { localStorage.setItem('er.disp.detail2', v); localStorage.setItem('er.disp.pdetail', v); } catch { /* not remembered */ } draw(); fit(); }
const EMPTY_OK = new Set(['new', 'open', 'projectNew', 'projectOpen', 'projectOpenRecent', 'openExample', 'importSql', 'import', 'importModelJson', 'exit', 'options', 'help', 'helpFirst', 'keys', 'about', 'nextDoc', 'prevDoc']);
const CMDS = new Proxy({
  import: () => openImport(),
  compare: () => openCompare(),
  importSql: () => openImportSql(), // the SQL file import wizard (import-wizard.js)
  new: () => openNewModel(), // Home > New Model: the Create a New Model dialog first; its choices open a new document
  open: () => doOpen(),
  save: () => doSave(false),
  saveAs: () => doSave(true),
  undo: () => go(hi - 1),
  redo: () => go(hi + 1),
  addE: () => { mode = mode === 'ent' ? null : 'ent'; pend = null; hint(); },
  addV: () => { if (phys() && !hasViews(tgt(), M)) return toast(`${platText()} has no views.`); mode = mode === 'view' ? null : 'view'; pend = null; hint(); },
  arrange: () => arrange(),
  doc: () => openDocDialog(),
  macros: () => openMac(),
  lineage: () => openLineage(),
  versions: () => openVersions(),
  rel: () => { mode = mode ? null : 'rel'; pend = null; hint(); },
  smCreate: () => openSmCreate(),
  smEdit: () => (dgObj() ? openSm('edit') : toast('Open a sub model first (its tab above the diagram).')),
  smDelete: async () => { const d = dgObj(); if (!d) return toast('Open a sub model first (its tab above the diagram).'); if (!(await ask(`Delete the sub model "${d.n}"? The entities stay in the main model.`, 'Delete', 'Cancel'))) return; if (submodelKids(M, d.id).length && !(await ask(`Deleting the sub model "${d.n}" also deletes the sub models nested in it. Continue?`, 'Delete', 'Cancel'))) return; delSubmodel(M, d.id); curDg = null; sel = null; commit('dgdel'); panel(); fit(); },
  smAddRelated: () => { const d = dgObj(); if (!d) return toast('Open a sub model first (its tab above the diagram).'); const before = d.objs.length; setSubmodelMembers(M, d.id, [...d.objs.map(o => o.id), ...relatedOf(M, d.objs.map(o => o.id))]); commit('sm'); panel(); draw(); toast(`Added ${d.objs.length - before} related object(s).`, true); },
  smExport: async whole => { const d = whole === true ? null : dgObj(), r = await api.exportText({ name: `${(d ? d.n : 'model').replace(/[^\w.-]+/g, '_')}-metadata.csv`, text: USE.submodelCsv(M, d) }); if (r && r.error) toast(r.error); else if (r) toast(`Saved ${base(r.path)}.`, true); },
  typeMap: () => openTm(), physicalModels: () => openPm(), addNewPhysical: () => openPm(), glossary: () => openGl(),
  importModelJson: async () => {
    const f = await api.openText({ title: 'Import a model (JSON)', kind: 'json', maxMB: 64 }); if (!f) return; if (f.error) return toast(f.error);
    importModelJsonText(f.text);
  },
  projectNew: () => openProjectWizard(),
  projectOpen: () => projectOpenFlow(() => api.projectOpen()),
  projectClose: async () => { if (!repo) return toast('No project is open.'); if (!(await okToDiscard())) return; load(blank(), null); toast('Project closed.', true); },
  projectProps: () => openProjectProps(),
  projectOpenRecent: dir => projectOpenFlow(() => api.projectOpenRecent({ dir })),
  openExample: async name => { if (name === '@retail') return openProjectWizard({ source: 'retail', name: 'Retail example' }); return openProjectWizard({ source: 'example', example: name, name: String(name).replace(/\.(erm|json)$/i, '').split('/').pop() }); },
  openExampleOld: async name => {
    if (name === '@retail') return importModelJsonText(JSON.stringify(EXAMPLES.retailModel()));
    const r = await api.examplesOpen({ name }); if (r.error) return toast(r.error);
    if (r.kind === 'model') { intoDoc(r.model, null, false, r.notes || []); toast(`Opened ${r.name} as a new, unsaved model.${r.notes && r.notes.length ? ' ' + r.notes[0] : ''}`, true); } else importModelJsonText(r.text);
  },
  tileV: () => tileCmd('tileV'), tileH: () => tileCmd('tileH'), cascade: () => tileCmd('cascade'),
  switchPane: () => { if (paneLayout === 'single') return toast('Only one diagram window is open. Use Tile or Cascade first.'); focusPane(1 - active); },
  winMin: () => winMinimize(curDoc), winRestore: () => winRestore(curDoc), winClose: () => closeDocs([curDoc]), winMinAll: () => winMinAll(), winRestoreAll: () => winRestoreAll(), winCloseAll: () => closeDocs(docs.slice()),
  nextDoc: () => cycleDoc(1), prevDoc: () => cycleDoc(-1),
  exportXsd: () => xwOpen(), // the XML Schema Generation wizard (xsd-wizard.js)
  exportDtd: async () => { const r = await api.exportText({ name: `${(M.name || 'Logical').replace(/[^\w.-]+/g, '_')}.dtd`, text: XSD.dtd(M) }); if (r && r.error) toast(r.error); }, // Export File > XML File > DTD: <Model>.dtd, no message after a save
  exportRdf: () => rdfOpen(), // Export RDF (Turtle) (rdf-ui.js)
  importDict: async () => {
    const f = await api.openText({ title: 'Import a data dictionary (CSV)' }); if (!f) return; if (f.error) return toast(f.error);
    let p; try { p = DICT.plan(M, f.text); } catch (e) { return toast(e.message); }
    if (!p.updates.length) return toast(`Nothing to change: ${p.same} description(s) already match${p.unmatched.length ? `, ${p.unmatched.length} row(s) did not match anything (${p.unmatched[0]})` : ''}.`);
    const msg = `Update ${p.updates.length} description(s) from ${f.name}?${p.unmatched.length ? `\n${p.unmatched.length} row(s) did not match and are skipped (first: ${p.unmatched[0]}).` : ''}`;
    if (!(await ask(msg, 'Update', 'Cancel'))) return;
    DICT.apply(M, p.updates); commit('dict'); panel(); toast(`Updated ${p.updates.length} description(s).`, true);
  },
  detailAll: () => { setDetail('all'); if (!concept() && boxesOverlap(dgObj(), 'all')) { arrange(); toast('Boxes overlapped with every attribute shown, so the diagram was arranged to make room (Ctrl+Z undoes it).', true); } }, detailKeys: () => setDetail('keys'), detailNames: () => setDetail('names'), displayOpts: () => openDisp(),
  panTool: () => { mode = mode === 'pan' ? null : 'pan'; pend = null; hint(); },
  moveTool: () => { if (concept()) return toast('The Move tool moves attributes of entities: switch to the logical or physical level.'); mode = mode === 'move' ? null : 'move'; pend = mvSel = null; hint(); }, // the button stays pressed after a drop
  selectAll: () => { const ids = concept() ? DG.concepts(ctx()).map(c => c.id) : [...DG.entities(ctx()), ...DG.views(ctx())].map(o => o.id); multi.clear(); if (ids.length > 1) ids.forEach(i => multi.add(i)); sel = ids[0] || null; if (ids.length < 2) multi.clear(); panel(); draw(); },
  alignLeft: () => alignSel('left'), alignCenter: () => alignSel('center'), alignRight: () => alignSel('right'), alignTop: () => alignSel('top'), alignMiddle: () => alignSel('middle'), alignBottom: () => alignSel('bottom'),
  distributeH: () => alignSel('distH'), distributeV: () => alignSel('distV'),
  notationIe: () => { delete M.notation; commit(); }, notationIdef: () => { M.notation = 'idef1x'; commit(); }, notationMartin: () => { M.notation = 'martin'; commit(); }, notationFiltered: () => { M.notation = 'filtered'; commit(); },
  lineStraight: () => { M.lines = 'straight'; commit(); }, lineOrtho: () => { M.lines = 'orthogonal'; commit(); },
  fit,
  fitWorkspace: () => { fit(); if (V.s > 1) zoomTo(1); }, // the whole diagram in the window, never magnified
  zoomInteractive: () => { mode = mode === 'zoomi' ? null : 'zoomi'; pend = null; hint(); }, // drag up to zoom in and down to zoom out around the point pressed
  zoom100: () => { Object.assign(V, { s: 1, tx: 0, ty: 0 }); applyView(); },
  genDb: () => openGenDb(), // the Generate Database wizard (generate-db.js)
  sql: async () => { // the SQL Script button: the model's saved Generate Database options, no questions
    let text;
    try { text = gdQuickScript(); } catch (e) { return toast(e.message); }
    const L = lint(M, tgt()), r = await api.exportText({ name: 'model.sql', text: scriptFile(text, M) });
    if (fail(r) || !r) return;
    const errs = L.filter(x => x.level === 'error').length;
    toast(L.length ? `Exported for ${tgt()} with ${lintCounts(L)}. First: ${L[0].msg}` : `Exported for ${tgt()}.`, !errs);
  },
  // Make Independent (opt-in, see docs in help.js). The physical model keeps its own copy of its tables (the model's active one, or the one the Physical Models dialog has selected). One undo step; asks first.
  makeIndependent: async id => {
    const e = id ? pmList().find(x => x.id === id) : pmList().find(x => x.id === M.pm), name = e ? e.n : 'Physical model';
    if (id && !e) return; if (e && e.owned) return toast(`${name} is already independent.`);
    if (!M.e.length) return toast('There are no tables to make independent: add entities first.');
    if (!(await ask(`Make the physical model "${name}" independent?\n\nIt keeps its own copy of the tables it has now: the table reshapings are applied once, a non-specific relationship becomes its junction table, and constraint names and numbers are fixed as they are. From then on changes to the logical model do not reach it, and it does not follow them.\n\nIt cannot be turned back, except by Undo (Ctrl+Z). You edit its tables in its own editors, and nothing you change there reaches the logical model.`, 'Make Independent', 'Cancel'))) return;
    const before = snap(); try { materialize(M, id || null); } catch (err) { M = restoreM(before); return toast(err.message); }
    commit('independent'); syncBar(); panel(); draw(); if ($('pm').open) pmRender(); toast(`${name} is now independent of the logical model.`, true);
  },
  generatePhysical: () => openPw(), // the Generate Physical Model wizard (physical-wizard.js)
  changePlatform: id => openChangePlatform(id || null),
  // Delete Model (the physical model tree's menu): the model on screen goes after a question; the last physical model stays. Undo brings it back.
  deletePhysical: async () => {
    const e = pmList().find(x => x.id === M.pm); if (!e) return toast('This model has no physical models listed: add one under Database > Physical Models.');
    if (pmList().length < 2) return toast('A model keeps at least one physical model.');
    if (!(await ask(`Delete the physical model "${e.n}"?${e.owned ? ' It has its own tables: they go with it.' : ''} Edit > Undo brings it back.`, 'Delete model', 'Cancel'))) return;
    M = rootOf(M); delPhysical(M, e.id); syncMount(); commit('physical'); syncBar(); panel(); draw(); toast(`Deleted the physical model ${e.n}.`, true);
  },
  renamePhysical: () => { if (!pmList().length) return toast('Add a physical model first: Database > Physical Models.'); openPm(); $('pm-n').focus(); $('pm-n').select(); },
}, { get: (t, k) => (typeof t[k] !== 'function' || typeof k !== 'string' ? t[k] : (...a) => { // (the guard sits here, so no menu, key or macro reaches an editor of an independent physical model)
  if (!docs.length && !EMPTY_OK.has(k)) return; // the empty frame (no document open): only what makes or finds one
  if (ownedLocked(k) && ownedPhys()) return ownedNote();
  return track(t[k](...a)); // a command still running: the document stays put
}) });
bar.addEventListener('click', ev => { const b = ev.target.closest('[data-cmd]'); if (b) CMDS[b.dataset.cmd](); });
$('viewmode').addEventListener('change', ev => {
  const was = VIEW; VIEW = ev.target.value; syncMount();
  // the selection follows the link between the levels: a concept <-> its entity, a concept relationship <-> its relationship
  if (VIEW === 'conceptual' && was !== 'conceptual') { const c = (M.concepts || []).find(x => x.e === sel), r = (M.crels || []).find(x => x.r === sel); sel = c ? c.id : r ? r.id : null; }
  else if (was === 'conceptual' && VIEW !== 'conceptual') { const c = conOf(M, sel), r = crelOf(M, sel); sel = c ? c.e || null : r ? r.r || null : null; }
  else if (viewOf(sel) && !phys()) sel = null;
  mode = pend = null; syncBar(); hint(); panel(); fit();
});
// MySQL 8.x has no views: a model's views are deleted when its target becomes MySQL. We ask first; Cancel keeps the target and the views.
async function confirmNoViews(target, X = {}) { // X: the platform and version the target becomes (a platform version can lack views while its dialect has them)
  const n = (M.views || []).length; if (!n || hasViews(target, X) || !hasViews(tgt(), M)) return true;
  if (!(await ask(`${platText(target, X)} has no views, so its Design > View tool is off and existing views are deleted when the target database becomes ${platText(target, X)}. Delete the ${n} view${n === 1 ? '' : 's'} of this model?${pmList().length > 1 ? ' The views are shared by every physical model of the file. Edit > Undo brings them back.' : ' Edit > Undo brings them back.'}`, 'Delete views', 'Cancel'))) return false;
  for (const v of [...M.views]) delView(M, v.id); sel = viewOf(sel) ? null : sel; return true;
}
$('target').addEventListener('change', async ev => { const v = ev.target.value; if (!(await confirmNoViews(v))) { ev.target.value = tgt(); return; } setPlatform(M, v); commit(); syncBar(); draw(); panel(); });
$('recent').addEventListener('change', ev => { const p = ev.target.value; ev.target.value = ''; if (p) doOpen(p); });
addEventListener('keydown', ev => {
  // A field or button of a dialog that has closed can keep the focus (Chromium moves it away only later, if at all, on Electron 45): it is not where the person is typing.
  const ae = (a => (a.closest && a.closest('dialog:not([open])') ? document.body : a))(document.activeElement), typing = /INPUT|TEXTAREA|SELECT/.test(ae.tagName); // let fields use their own undo
  if (ev.ctrlKey && !ev.altKey) {
    const k = ev.key.toLowerCase();
    if (mode === 'move' && !typing && !ev.shiftKey && (k === 'c' || k === 'v')) { if (k === 'c' && mvSel) { ev.preventDefault(); mvClip = mvSel; toast('Attribute copied. Select an entity and press Ctrl+V.', true); return; } if (k === 'v' && mvClip && ent(M, sel)) { ev.preventDefault(); mvDrop({ src: mvClip }, { e: ent(M, sel), area: 'nonkey', after: null }, true); return; } } // the keyboard route of the Move tool: the copy goes to the end of the non-key attributes
    const c = { s: ev.shiftKey ? 'saveAs' : 'save', o: ev.shiftKey ? 'open' : 'projectOpen', n: ev.shiftKey ? 'new' : 'projectNew' }[k] || (!typing && !ev.shiftKey && !String(getSelection()) && ((k === 'c' || k === 'x') && clipIds().length ? { c: 'copy', x: 'cut' }[k] : k === 'v' && CLIP ? 'paste' : null)) || (!typing && !ev.shiftKey && k === 'r' ? 'resize' : null) || (!typing && (k === 'z' ? (ev.shiftKey ? 'redo' : 'undo') : k === 'y' ? 'redo' : null));
    if (c) { ev.preventDefault(); CMDS[c](); }
  } else if (ev.key === 'Escape' && mode && !typing) { mode = pend = null; hint(); } else if (ev.key === 'Delete' && ev.shiftKey) { if (!typing && clipIds().length) { ev.preventDefault(); CMDS.cut(); } } // Shift+Delete is Cut, as the menus say
  else if (ev.key === 'Delete' && sel && !typing && !(ae.tagName === 'BUTTON' && ae.closest('#pn, dialog'))) del();
});

// ---------- data lineage ----------
const lin = $('lin'), linLc = s => String(s).toLowerCase();
let linSvg = '';
const linErr = m => { $('lin-err').textContent = m || ''; };
const linSystem = id => (M.systems || []).find(s => s.id === id);
const linTables = sys => (sys ? ((linSystem(sys) || {}).tables || []).map(t => t.n) : M.e.map(e => e.n));
const linCols = (sys, tab) => {
  if (!sys) { const e = M.e.find(e => linLc(e.n) === linLc(tab)); return e ? e.a.map(a => a.n) : []; }
  const t = ((linSystem(sys) || {}).tables || []).find(t => linLc(t.n) === linLc(tab)); return t ? t.cols : [];
};
// Three controls choose one end of a mapping: the system (or this model), a table, and optionally a column. p = 'lin-f' | 'lin-t' | 'lin-r'.
function linPickerHtml(p, label) {
  return `<div class="lin-pick"><select id="${p}-sys" aria-label="${label} system"></select><input id="${p}-tab" list="${p}-tabs" placeholder="${label} table" maxlength="200" aria-label="${label} table"><input id="${p}-col" list="${p}-cols" placeholder="column (blank = whole table)" maxlength="200" aria-label="${label} column"></div><datalist id="${p}-tabs"></datalist><datalist id="${p}-cols"></datalist>`;
}
function linFillPicker(p) {
  const sel = $(p + '-sys'), keep = sel.value;
  sel.innerHTML = `<option value="">This model</option>` + (M.systems || []).map(s => `<option value="${esc(s.id)}">${esc(s.n)}</option>`).join('');
  sel.value = (M.systems || []).some(s => s.id === keep) ? keep : '';
  $(p + '-tabs').innerHTML = opts(linTables(sel.value));
  $(p + '-cols').innerHTML = opts(linCols(sel.value, $(p + '-tab').value));
}
function linEnd(p) { // -> an endpoint, or throws a sentence for the user
  const sys = $(p + '-sys').value, t = $(p + '-tab').value.trim(), c = $(p + '-col').value.trim();
  if (!t) throw new Error('Choose a table.');
  if (sys) return c ? { s: sys, t, c } : { s: sys, t };
  const e = M.e.find(e => linLc(e.n) === linLc(t));
  if (!e) throw new Error(`This model has no entity called "${t}".`);
  if (!c) return { e: e.id };
  const a = e.a.find(a => linLc(a.n) === linLc(c));
  if (!a) throw new Error(`${e.n} has no column called "${c}".`);
  return { e: e.id, a: a.id };
}
// Change the model, check it as the file boundary would, and undo the change if it does not hold.
function linChange(fn) {
  const before = snap();
  try { fn(); const bad = validate(M); if (bad) throw new Error(bad); } catch (e) { M = restoreM(before); linErr(e.message); linRender(); return false; }
  linErr(''); commit(); linRender(); return true;
}
function linRender() {
  const S = M.systems || [], F = M.flows || [], keep = $('lin-sys').value;
  $('lin-sys').innerHTML = S.map(s => `<option value="${esc(s.id)}">${esc(s.n)} (${esc(s.kind)}${s.tables ? ', ' + s.tables.length + ' tables' : ''})</option>`).join('');
  if (S.some(s => s.id === keep)) $('lin-sys').value = keep;
  for (const p of ['lin-f', 'lin-t', 'lin-r']) linFillPicker(p);
  $('lin-count').textContent = `(${F.length})`;
  $('lin-flows').innerHTML = F.length ? `<table>${F.map(f => `<tr><td>${esc(LIN.label(M, f.from))}</td><td>→</td><td>${esc(LIN.label(M, f.to))}</td><td><input data-lrule="${esc(f.id)}" value="${esc(f.rule || '')}" placeholder="transformation" maxlength="5000" aria-label="Transformation"></td><td><button type="button" data-ldel="${esc(f.id)}">Delete</button></td></tr>`).join('')}</table>` : '<p class="hint" style="margin:6px">No mappings yet.</p>';
}
function openLineage() { linErr(''); $('lin-text').textContent = ''; $('lin-svg').innerHTML = ''; linSvg = ''; $('lin-svgsave').disabled = true; linRender(); lin.showModal(); }
$('lin-pick-f').innerHTML = linPickerHtml('lin-f', 'From'); $('lin-pick-t').innerHTML = linPickerHtml('lin-t', 'To'); $('lin-pick-r').innerHTML = linPickerHtml('lin-r', 'Trace');
for (const p of ['lin-f', 'lin-t', 'lin-r']) { $(p + '-sys').addEventListener('change', () => { $(p + '-tab').value = ''; $(p + '-col').value = ''; linFillPicker(p); }); $(p + '-tab').addEventListener('input', () => linFillPicker(p)); }
$('lin-sadd').addEventListener('click', () => {
  const n = $('lin-sname').value.trim(); if (!n) return linErr('Give the system a name.');
  if (linChange(() => { LIN.addSystem(M, { n, kind: $('lin-skind').value }); })) $('lin-sname').value = '';
});
$('lin-sdel').addEventListener('click', () => { const id = $('lin-sys').value; if (id) linChange(() => delSystem(M, id)); });
$('lin-sys').addEventListener('change', () => { const s = linSystem($('lin-sys').value); $('lin-sinfo').textContent = s ? `${s.tables ? s.tables.length + ' tables known.' : 'No table list: type table and column names when mapping.'}` : ''; });
for (const [id, load] of [['lin-sload-model', async () => { const r = await api.pickModel(); return r && (r.error ? r : { tables: LIN.snapshot(r.model) }); }],
  ['lin-sload-sqlite', async () => { const r = await api.reverseSqlite(); return r && (r.error ? r : { tables: LIN.snapshot(r.model) }); }],
  ['lin-sload-ddl', async () => { const r = await api.importDdl({ dialect: tgt() }); return r && (r.error ? r : { tables: LIN.snapshot(r.model) }); }]]) {
  $(id).addEventListener('click', async () => {
    const sys = $('lin-sys').value; if (!sys) return linErr('Select a system first.');
    const r = await load(); if (!r) return;
    if (r.error) return linErr(r.error);
    linChange(() => { linSystem(sys).tables = r.tables.slice(0, 5000).map(t => ({ n: t.n, cols: t.cols.slice(0, 2000) })); });
  });
}
$('lin-fadd').addEventListener('click', () => {
  let a, b; try { a = linEnd('lin-f'); b = linEnd('lin-t'); } catch (e) { return linErr(e.message); }
  if (linChange(() => { LIN.addFlow(M, a, b, { rule: $('lin-rule').value.trim() }); })) { $('lin-rule').value = ''; for (const p of ['lin-f', 'lin-t']) { $(p + '-tab').value = ''; $(p + '-col').value = ''; linFillPicker(p); } }
});
$('lin-flows').addEventListener('click', ev => { const id = ev.target.dataset.ldel; if (id) linChange(() => { M.flows = M.flows.filter(f => f.id !== id); }); });
$('lin-flows').addEventListener('change', ev => { const id = ev.target.dataset.lrule; if (id) linChange(() => { const f = M.flows.find(f => f.id === id); if (ev.target.value.trim()) f.rule = ev.target.value.trim(); else delete f.rule; }); });
$('lin-trace').addEventListener('click', () => {
  let ep; try { ep = linEnd('lin-r'); } catch (e) { return linErr(e.message); }
  linErr(''); const tr = LIN.trace(M, ep, $('lin-dir').value);
  linSvg = LIN.svg(M, tr); $('lin-svg').innerHTML = linSvg; $('lin-svgsave').disabled = false;
  const lines = tr.edges.map(f => `${LIN.label(M, f.from)}  →  ${LIN.label(M, f.to)}${f.rule ? '   [' + f.rule + ']' : ''}`);
  const u = ep.e !== undefined && !ep.a ? LIN.unmapped(M, ep.e) : { target: false };
  $('lin-text').textContent = [lines.length ? lines.join('\n') : 'No mappings touch this object.', tr.truncated ? '(The trace was cut off at its size limit.)' : '', u.target && u.cols.length ? `Columns of this table that nothing feeds: ${u.cols.join(', ')}` : ''].filter(Boolean).join('\n');
});
$('lin-csv').addEventListener('click', async () => { const r = await api.exportText({ name: 'lineage.csv', text: LIN.csv(M) }); if (r && r.error) linErr(r.error); });
$('lin-svgsave').addEventListener('click', async () => { if (!linSvg) return; const r = await api.exportText({ name: 'lineage.svg', text: linSvg }); if (r && r.error) linErr(r.error); });
$('lin-close').addEventListener('click', () => lin.close());
$('linform').addEventListener('submit', ev => ev.preventDefault());

// ---------- macros (the code runs in an isolated window in the main process; see main.js) ----------
const mac = $('mac');
let macSaved = [], macId = null, macOut = '', macBusy = false;
async function macRefresh(select) {
  const r = await api.macroList(); macSaved = r.macros || [];
  $('mac-list').innerHTML = MACRO_FOLDERS.map(f => `<optgroup label="Sample Automation Scripts > ${esc(f)}">${MACRO_EXAMPLES.map((e, i) => (e.folder === f ? `<option value="x:${i}">${esc(e.name)}</option>` : '')).join('')}</optgroup>`).join('') +
    `<optgroup label="My automation scripts">${macSaved.map(m => `<option value="s:${esc(m.id)}">${esc(m.name)}</option>`).join('')}</optgroup>`;
  if (select) $('mac-list').value = select;
  $('mac-del').disabled = !macId;
}
function macPick() {
  const v = $('mac-list').value, [k, id] = [v.slice(0, 1), v.slice(2)];
  const m = k === 'x' ? MACRO_EXAMPLES[+id] : macSaved.find(x => x.id === id);
  if (!m) return;
  macId = k === 's' ? id : null; // an example is copied, never overwritten
  $('mac-name').value = m.name; $('mac-code').value = m.code; $('mac-del').disabled = !macId;
}
const macClear = () => { $('mac-err').textContent = ''; $('mac-log').textContent = ''; };
async function openMac() { macClear(); await macRefresh(); mac.showModal(); }
// Reviewed additions have placeholder coordinates. Find a nearby free lane in the main
// diagram using the renderer's bounds; never rearrange the tables already on the canvas.
function placeReviewedTables(existing) {
  const added = M.e.filter(e => !existing.has(e.id));
  if (!added.length) return;
  const c = { ...ctx(DISP), dg: null }, gap = 32;
  const occupied = DG.entities(c).filter(e => existing.has(e.id)).map(e => DG.boxOf(c, e, e));
  occupied.push(...DG.views(c).map(v => DG.vBox(c, v)));
  const lane = (box, axis, cross, size, depth) => {
    const obstacles = occupied.filter(b => b[cross] < box[cross] + box[depth] + gap && box[cross] < b[cross] + b[depth] + gap)
      .sort((a, b) => a[axis] - b[axis]);
    let offset = box[axis];
    for (const b of obstacles) {
      if (offset + box[size] + gap <= b[axis]) break;
      offset = Math.max(offset, b[axis] + b[size] + gap);
    }
    return offset;
  };
  for (const e of added) {
    const box = DG.boxOf(c, e, e), x = lane(box, 'x', 'y', 'w', 'h'), y = lane(box, 'y', 'x', 'h', 'w');
    if (x - box.x <= y - box.y) box.x = e.x = x;
    else box.y = e.y = y;
    occupied.push(box);
  }
}
// A macro's result replaces the model; a macro run cannot be undone, so macRun clears the undo history.
function applyModel(next, options) {
  const existing = options?.reviewed && new Set(M.e.map(e => e.id));
  M = next; mode = pend = null;
  if (existing) placeReviewedTables(existing); // only new diagram coordinates, before the existing history commit
  if (curDg && !dgObj()) curDg = null;
  if (!ent(M, sel) && !relOf(sel) && !viewOf(sel)) sel = null;
  commit('', options); syncBar(); hint(); panel();
  if (existing && !curDg && $('ai-chat')?.open) {
    const first = M.e.find(e => !existing.has(e.id));
    if (!first) return;
    // Pan only the clipped axes; keep the user's zoom and the reviewed layout.
    const box = DG.boxOf(ctx(), first, first);
    const reveal = (start, size, limit) => {
      if (start >= 0 && start + size <= limit) return 0;
      if (size > limit) return 24 - start;
      const margin = Math.min(24, (limit - size) / 2);
      return (start < 0 ? margin : limit - margin - size) - start;
    };
    V.tx += reveal(V.tx + box.x * V.s, box.w * V.s, cv.clientWidth);
    V.ty += reveal(V.ty + box.y * V.s, box.h * V.s, cv.clientHeight);
    applyView();
  }
}
const macRun = tracked(async () => {
  if (macBusy) return;
  if (!(await askUndoable('Running an automation script cannot be undone, and it clears the undo history. Continue?', 'macro'))) return; // the history is cleared below
  const code = await macPrompted($('mac-code').value); if (code === null) return; // the questions the macro declares (automation-ui.js); Cancel stops it
  macBusy = true; macClear(); macOut = ''; $('mac-outsave').disabled = true; $('mac-run').disabled = true; $('mac-run').textContent = 'Running…';
  let r;
  try { r = await api.macroRun({ code, model: rootOf(M) }); } catch (e) { r = { error: String(e.message || e) }; }
  macBusy = false; $('mac-run').disabled = false; $('mac-run').textContent = 'Run';
  if (r.error) { $('mac-err').textContent = r.error; return; }
  GLO.adoptEdits(r.model, JSON.parse(snap())); // a macro that rewrote a column's business term meant the new word
  const changed = JSON.stringify(r.model) !== snap();
  if (changed) applyModel(r.model);
  resetHistory();
  macOut = r.out; $('mac-outsave').disabled = !macOut;
  $('mac-log').textContent = [...r.log, changed ? '— The model was changed (an automation script cannot be undone, so the undo history was cleared).' : '— The model was not changed.'].join('\n');
});
$('mac-list').addEventListener('change', macPick);
$('mac-run').addEventListener('click', macRun);
$('mac-new').addEventListener('click', () => { macId = null; $('mac-list').selectedIndex = -1; $('mac-name').value = ''; $('mac-code').value = '// model, tools, print(), output()\n'; macClear(); $('mac-del').disabled = true; });
$('mac-close').addEventListener('click', () => mac.close());
$('mac-open').addEventListener('click', async () => {
  const r = await api.macroOpen(); if (!r) return;
  if (r.error) { $('mac-err').textContent = r.error; return; }
  macId = null; $('mac-list').selectedIndex = -1; $('mac-name').value = r.name; $('mac-code').value = r.code; macClear(); $('mac-del').disabled = true;
});
$('mac-save').addEventListener('click', async () => {
  const r = await api.macroSave({ id: macId || undefined, name: $('mac-name').value, code: $('mac-code').value });
  if (r.error) { $('mac-err').textContent = r.error; return; }
  macId = r.id; await macRefresh('s:' + r.id); $('mac-err').textContent = ''; $('mac-log').textContent = 'Saved.';
});
$('mac-del').addEventListener('click', async () => {
  if (!macId) return;
  const r = await api.macroDelete({ id: macId }); macId = null; $('mac-name').value = ''; $('mac-code').value = ''; await macRefresh(); macClear(); $('mac-log').textContent = r.macros ? 'Deleted.' : '';
});
$('mac-file').addEventListener('click', async () => { const r = await api.exportText({ name: (($('mac-name').value || 'automation-script').replace(/[^\w .-]/g, '_').slice(0, 60) || 'automation-script') + '.js', text: $('mac-code').value }); if (r && r.error) $('mac-err').textContent = r.error; });
$('mac-outsave').addEventListener('click', async () => { if (!macOut) return; const r = await api.exportText({ name: 'automation-script-output.txt', text: macOut }); if (r && r.error) $('mac-err').textContent = r.error; });
$('macform').addEventListener('submit', ev => ev.preventDefault());

// ---------- Reverse Engineer: the database-connection wizard (the SQL file import is import-wizard.js, Import File > From a SQL File) ----------
// The connection fields of a live database, shared by this dialog (prefix imp) and the Compare wizard's live target (prefix cw): what each kind of server needs. Oracle connects by service name and always verifies the certificate;
// SQL Server logs in with a SQL login or NTLM (the only two kinds db.js accepts); PostgreSQL, SQL Server, Oracle and Db2 can read several schemas in one run. Db2 (LUW) also always verifies the certificate; it connects by pure JavaScript (no IBM client).
const DBK = { postgres: { port: 5432, schema: 'public', multi: true }, mysql: { port: 3306 }, sqlserver: { port: 1433, schema: 'dbo', multi: true }, oracle: { port: 1521, multi: true }, db2: { port: 50000, multi: true } }; // (schema: the default one; Oracle's is the login's own)
function dbSync(p, k) {
  const d = DBK[k] || {}, f = id => $(`${p}-${id}`), ssl = f('ssl').checked, ora = k === 'oracle', fixed = ora || k === 'db2', ms = k === 'sqlserver';
  f('port').placeholder = String(d.port || ''); f('schema').placeholder = d.schema || (d.multi ? "the login's own schema" : ''); f('schema-row').hidden = f('schemas-row').hidden = !d.multi;
  f('dblabel').textContent = ora ? 'Service name' : 'Database'; f('database').placeholder = ora ? 'e.g. FREEPDB1' : k === 'db2' ? 'e.g. TESTDB' : '';
  f('auth-row').hidden = !ms; f('domain-row').hidden = !ms || f('auth').value !== 'ntlm';
  f('insecure-row').hidden = fixed; f('insecure-note').hidden = !fixed; f('insecure').disabled = !ssl; f('plain').disabled = ssl;
}
function dbConn(p, k) {
  const f = id => $(`${p}-${id}`), v = id => f(id).value.trim(), ssl = f('ssl').checked;
  return { kind: k, host: v('host'), port: v('port'), database: v('database'), user: v('user'), password: f('password').value, schema: v('schema'), schemas: [...f('schemas').selectedOptions].map(o => o.value),
    ssl, sslInsecure: ssl && f('insecure').checked && k !== 'oracle' && k !== 'db2', plain: !ssl && f('plain').checked, ...(f('remember') ? { remember: f('remember').checked } : {}), ...(k === 'sqlserver' ? { authentication: f('auth').value, domain: v('domain') } : {}) };
}
// "Several schemas…": pick several schemas for ONE run (the tables keep their schema as owner and the keys between schemas are kept); with none picked, the Schema field is the one schema (the default)
async function dbSchemas(p, k, fail) {
  fail(''); const note = $(`${p}-schemas-note`); note.textContent = ''; const r = await api.listSchemas(dbConn(p, k)); $(`${p}-password`).value = '';
  if (r.error) return fail(r.error);
  const s = $(`${p}-schemas`); s.innerHTML = r.schemas.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join(''); s.hidden = false; s.focus();
  note.textContent = (r.warnings || []).join('\n'); // the plain-connection notice: the list was read over an unencrypted connection (it stays beside the list; a click elsewhere does not clear it)
}
const imp = $('imp'), kindOf = () => $('imp-kind').value;
function impSync() {
  const k = kindOf();
  $('imp-db').hidden = !DBK[k]; dbSync('imp', k);
  $('imp-go').textContent = k === 'sqlite' ? 'Choose file…' : 'Import';
}
function openImport() {
  $('imp-title').textContent = 'Reverse Engineer';
  $('imp-err').textContent = ''; $('imp-password').value = ''; $('imp-schemas').innerHTML = ''; $('imp-schemas').hidden = true; $('imp-schemas-note').textContent = ''; impSync();
  imp.showModal();
}
const impConn = () => dbConn('imp', kindOf());
$('imp-schemas-load').addEventListener('click', () => dbSchemas('imp', kindOf(), m => { $('imp-err').textContent = m; }));
async function runImport(next) { // next: the Next button, pages 2-5 of the wizard (reverse-wizard.js), which asks about unsaved work at Finish
  const k = kindOf();
  $('imp-err').textContent = ''; $('imp-go').disabled = $('imp-next').disabled = true; const label = $('imp-go').textContent; $('imp-go').textContent = 'Reading…';
  let r;
  try {
    if (k === 'sqlite') r = await api.reverseSqlite();
    else r = await api.reverseDb(impConn());
  } catch (e) { r = { error: String(e.message || e) }; }
  $('imp-password').value = ''; $('imp-go').disabled = $('imp-next').disabled = false; $('imp-go').textContent = label;
  if (!r) return; // file dialog cancelled
  if (r.error) { $('imp-err').textContent = r.error + (r.warnings && r.warnings.length ? '\n' + r.warnings.join('\n') : ''); return; }
  imp.close();
  if (next === true) return rvStart(r, k);
  intoDoc(r.model, null, true, r.warnings); // a reverse engineering result opens in a new document
  const crowd = layoutImported();
  toast(`Imported ${r.model.e.length} table(s), ${r.model.r.length} relationship(s), ${r.model.views.length} view(s).${r.warnings.length ? ` ${r.warnings.length} note(s) in the side panel.` : ''}${crowd ? ' ' + crowd : ''}`, true);
}
$('imp-kind').addEventListener('change', () => { $('imp-schemas').innerHTML = ''; $('imp-schemas').hidden = true; $('imp-schemas-note').textContent = ''; impSync(); }); // (the schemas listed belong to the server of the kind that was chosen)
$('imp-ssl').addEventListener('change', impSync);
$('imp-auth').addEventListener('change', impSync);
$('imp-next').addEventListener('click', () => runImport(true));
$('imp-cancel').addEventListener('click', () => imp.close());
$('impform').addEventListener('submit', ev => { ev.preventDefault(); runImport(); });

// ---------- diagrams (subject areas) ----------
function renderTabs() {
  const dgs = M.diagrams || [], on = curDg || '';
  $('tabs').innerHTML = [['', 'Main'], ...dgs.map(d => [d.id, d.n])].map(([id, n]) =>
    `<div class="tab ${on === id ? 'on' : ''}" role="tab" tabindex="0" data-dg="${esc(id)}" aria-selected="${on === id}" title="${id ? 'Double-click the selected tab to rename' : 'Every object'}">${esc(n)}${id && on === id ? ' <span class="x" data-dgx="1" title="Delete this diagram (the objects stay in the model)">✕</span>' : ''}</div>`).join('')
    + '<div class="tab" role="button" tabindex="0" data-dgnew="1" title="New subject-area diagram">+</div>'; // divs, not buttons: an input inside a button cannot take focus (in-place rename)
}
function showDiagram(id) {
  if ((id || null) === curDg) return; // re-selecting the active tab must not rebuild the tab strip (it would swallow a double-click)
  curDg = id || null; if (sel && !DG.posRef(M, dgObj(), ent(M, sel) || viewOf(sel) || conOf(M, sel) || { id: '' }) && !relOf(sel) && !crelOf(M, sel)) sel = null;
  mode = pend = null; hint(); panel(); fit();
}
$('tabs').addEventListener('click', ev => {
  if (ev.target.closest('[data-dgx]')) { delSubmodel(M, curDg); curDg = null; sel = null; commit('dgdel'); panel(); fit(); return; }
  if (ev.target.closest('[data-dgnew]')) { const d = { id: uid(), n: `Diagram ${(M.diagrams || []).length + 1}`, objs: [] }; (M.diagrams = M.diagrams || []).push(d); curDg = d.id; sel = null; commit('dgnew'); panel(); fit(); return; }
  const t = ev.target.closest('[data-dg]'); if (t && !t.querySelector('input')) showDiagram(t.dataset.dg);
});
$('tabs').addEventListener('keydown', ev => { if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('.tab')) { ev.preventDefault(); ev.target.click(); } });
$('tabs').addEventListener('dblclick', ev => { // rename in place
  const t = ev.target.closest('[data-dg]'), id = t && t.dataset.dg, d = id && M.diagrams.find(x => x.id === id);
  if (!d) return;
  t.innerHTML = `<input value="${esc(d.n)}" maxlength="80">`; const inp = t.querySelector('input'); inp.focus(); inp.select();
  const done = ok => { if (!inp.isConnected) return; const v = inp.value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; if (ok && v) { d.n = v; commit('dgname' + id); } renderTabs(); };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') done(true); else if (e.key === 'Escape') done(false); e.stopPropagation(); });
  inp.addEventListener('blur', () => done(true));
});
// Arrange: layers by foreign-key depth. A subject area is arranged on its own coordinates.
function arrange() {
  if (concept()) { // concepts are laid out like entities: related ones near each other
    const shown = DG.concepts(ctx()), ids = new Set(shown.map(c => c.id));
    const shim = { e: shown.map(c => ({ id: c.id, n: c.n, a: [], x: 0, y: 0 })), r: (M.crels || []).filter(r => ids.has(r.a) && ids.has(r.b)).map(r => ({ id: r.id, p: r.a, c: r.b })), views: [] };
    autoLayout(shim, e => DG.cW(conOf(M, e.id))); shim.e.forEach(o => Object.assign(P(conOf(M, o.id)), { x: Math.round(o.x * 1.35), y: Math.round(o.y * 1.6) })); // spread out: the verb phrases need room
    commit('arrange'); fit(); return;
  }
  const dg = dgObj();
  arrangeDiagram(M, dg, DISP.detail, wideOf); // laid out as the boxes are drawn: with only keys (or names) shown they are much smaller
  if (!dg && DISP.verbs && M.r.some(r => r.vp || r.vc)) for (const o of [...M.e, ...(M.views || [])]) { o.x = Math.round(o.x * 1.25); o.y = Math.round(o.y * 1.1); } // verb phrases need room between the boxes
  commit('arrange'); fit();
}

let lastDown = { id: null, t: 0 }; // a second press on the same entity within 400 ms opens the Entity Editor (the browser's own dblclick never arrives: selecting redraws the box between the clicks)

// ---------- data dictionary + reports ----------
const doc = $('doc');
function openDocDialog() { $('doc-err').textContent = ''; $('doc-filter').value = ''; docRender(); doc.showModal(); }
function docRender() {
  const q = $('doc-filter').value.trim().toLowerCase(), rows = [];
  for (const e of M.e) {
    const hit = a => !q || e.n.toLowerCase().includes(q) || tname(e).includes(q) || a.n.toLowerCase().includes(q) || cname(a).includes(q);
    const as = e.a.filter(hit); if (!as.length && q) continue;
    rows.push(`<tr class="ent"><td colspan="2">${esc(e.n)}${tname(e) !== e.n ? ` <span class="hint">(${esc(tname(e))})</span>` : ''}</td><td colspan="5"><input data-did="e:${e.id}" value="${esc(e.d || '')}" placeholder="table description"></td></tr>`);
    for (const a of as) {
      const dm = domainOf(M, a);
      rows.push(`<tr><td>${esc(a.n)}</td><td class="hint">${esc(cname(a))}</td><td>${esc(type(M, a))}</td><td>${[a.pk && 'PK', a.fk && 'FK', a.uq && 'UQ'].filter(Boolean).join(' ')}</td><td>${nnOf(a) ? 'NOT NULL' : 'NULL'}</td><td>${dm ? esc(dm.n) : ''}</td><td><input data-did="a:${a.id}" value="${esc(a.d || '')}" placeholder="description"></td></tr>`);
    }
  }
  $('doc-table').innerHTML = '<tr><th>Column</th><th>Physical</th><th>Type</th><th>Key</th><th>Null</th><th>Domain</th><th>Description</th></tr>' + rows.join('')
    + (rows.length ? '' : '<tr><td colspan="7" class="hint">Nothing to show.</td></tr>');
}
$('doc-filter').addEventListener('input', docRender);
$('doc-table').addEventListener('input', ev => {
  const id = ev.target.dataset.did; if (!id) return;
  const [k, oid] = [id.slice(0, 1), id.slice(2)], o = k === 'e' ? ent(M, oid) : attr(M, oid);
  setOrDrop(o, 'd', ev.target.value); markTyped(o); commit('doc' + oid); // no re-render: the field being typed in keeps focus
});
async function saveReport(kind) {
  $('doc-err').textContent = '';
  let html;
  try { html = RP.buildReport(M, { phys: phys(), date: new Date().toISOString().slice(0, 10) }); } catch (e) { $('doc-err').textContent = e.message; return; }
  const r = await api.saveReport({ html, kind });
  if (r && r.error) $('doc-err').textContent = r.error; else if (r) toast(`Report saved: ${base(r.path)}`, true);
}
$('doc-html').addEventListener('click', () => saveReport('html'));
$('doc-pdf').addEventListener('click', () => saveReport('pdf'));
$('doc-close').addEventListener('click', () => doc.close());

// ---------- version control (git) ----------
const ver = $('ver');
const verErr = m => { $('ver-err').textContent = m || ''; };
function pathLabel(p, models = [M]) { // name a changed file by the object it holds, not by its path; models: newest first, so a removed object is named from an older one
  const d = REPO.describe(p), find = (list, id) => { for (const X of models) { const o = (X[list] || []).find(z => z.id === id); if (o) return o; } return null; };
  const nameOf = (list, key, id) => { const o = find(list, id); return o ? o[key] : id; }; // the row's own verb says "removed"; an unknown object is shown by id
  if (d.kind === 'entity') return `Entity ${nameOf('e', 'n', d.id)}`;
  if (d.kind === 'relationship') { const r = find('r', d.id); return r ? `Relationship ${nameOf('e', 'n', r.p)} → ${nameOf('e', 'n', r.c)}` : `Relationship ${d.id}`; }
  if (d.kind === 'view') return `View ${nameOf('views', 'n', d.id)}`;
  if (d.kind === 'domain') return `Domain ${nameOf('domains', 'n', d.id)}`;
  if (d.kind === 'glossary term') return `Glossary term ${nameOf('glossary', 'term', d.id)}`;
  if (d.kind === 'diagram') return `Diagram ${nameOf('diagrams', 'n', d.id)}`;
  return d.kind === 'layout' ? 'Diagram layout (positions)' : d.kind === 'model settings' ? 'Model settings' : p;
}
const changeWord = c => (c.x === '?' || c.x === 'A' ? 'new' : c.x === 'D' || c.y === 'D' ? 'removed' : 'changed');
function verRender() {
  $('ver-start').hidden = !!repo; $('ver-main').hidden = !repo;
  $('ver-where').textContent = repo ? `Folder ${repo.dir} · branch ${repo.branch || '(none yet)'}${repo.head ? ' · latest ' + repo.head.slice(0, 7) : ' · no versions yet'}` : 'This model is not under version control.';
  if (!repo) return;
  const ch = repo.changes || [];
  $('ver-files').innerHTML = ch.length ? ch.map(c => `<li><span class="st ${changeWord(c)}">${changeWord(c)}</span>${esc(pathLabel(c.path))} <span class="hint">${esc(c.path)}</span></li>`).join('') : '<li class="hint">No changes since the last version.</li>';
  $('ver-commit').disabled = !ch.length || !!repo.merging; // never commit in the middle of a merge
  if (repo.merging) $('ver-files').insertAdjacentHTML('afterbegin', '<li class="chk-warn">A merge is in progress. Resolve it on the Sync tab first.</li>');
}
async function verRefresh() {
  const at = repoNow(), r = await track(api.repoStatus({ model: rootOf(M) }));
  if (gone(at)) return;
  if (r.error) return verErr(r.error);
  repo = { ...repo, ...r }; verErr(''); title(); verRender();
  if (repo.merging) verShow('sync');
}
async function openVersions() {
  verErr('');
  const info = await api.repoInfo();
  if (info.identity) { $('ver-name').value = info.identity.name; $('ver-email').value = info.identity.email; }
  if (repo) await verRefresh(); // refresh BEFORE showing: never flash a stale list of changes
  if (repo) { const at = repoNow(), lk = await api.repoLocks(); if (!gone(at) && !lk.error) repo.locks = lockMap(lk.locks); if (info.identity) myEmail = info.identity.email; }
  verRender(); verShow(repo && repo.merging ? 'sync' : 'changes', false); $('ver-diff').hidden = true; ver.showModal(); // already refreshed above
}
$('ver-init').addEventListener('click', async () => {
  verErr('');
  const r = await api.repoChooseInit({ model: rootOf(M) });
  if (!r) return; if (r.error) return verErr(r.error);
  repo = { dir: r.dir, branch: r.branch, head: r.head, changes: r.changes, merging: false, opened: ++repoOpens }; cur = null; markSaved(); title(); verRender(); loadMeta();
});
$('ver-open').addEventListener('click', async () => {
  verErr('');
  if (!(await okToDiscard())) return;
  const r = await api.repoChooseOpen();
  if (!r) return; if (r.error) return verErr(r.error);
  if (r.already && r.already !== curDoc.id) return verErr('That repository is already open in another document.'); // (this dialog is open, so the other document cannot be shown from here)
  load(r.model, null, false, r.warnings, { dir: r.dir, branch: r.branch, head: r.head, changes: r.changes, merging: !!r.merging });
  verRender(); recents(); loadMeta();
  if (repo.merging) verShow('sync');
  if (r.warnings.length) toast(r.warnings[0]);
});
$('ver-refresh').addEventListener('click', verRefresh);
$('ver-commit').addEventListener('click', async () => {
  verErr('');
  const message = $('ver-msg').value.trim();
  if (!message) return verErr('Describe the change in a few words first.');
  const at = repoNow(), snapshot = hist[hi], author = typedAuthor();
  const r = await track(api.repoCommit({ model: rootOf(M), message, author }));
  const note = r.error ? '' : r.committed ? `Saved as version ${r.head.slice(0, 7)}.` : 'Nothing to commit.';
  if (gone(at, note)) return; // a commit to a closed project still happened on disk
  if (r.error) return verErr(r.error);
  repo = { ...repo, dir: r.dir, branch: r.branch, head: r.head, changes: r.changes };
  $('ver-msg').value = ''; markSaved(snapshot); title(); verRender(); myEmail = author.email;
  toast(note, true);
});
// ---- history (6b) ----
let verTab = 'changes', versions = [], picked2 = new Set();
function verShow(tab, refresh = true) {
  verTab = tab;
  document.querySelectorAll('#ver .vtab').forEach(b => b.classList.toggle('on', b.dataset.vtab === tab));
  $('ver-changes').hidden = tab !== 'changes'; $('ver-history').hidden = tab !== 'history'; $('ver-sync').hidden = tab !== 'sync'; $('ver-branches').hidden = tab !== 'branches';
  if (tab === 'history') verLoadHistory(); else if (tab === 'sync') verSyncLoad(); else if (tab === 'branches') verBranchesLoad(); else if (refresh && repo) verRefresh(); // the Changes tab always shows what is true now
}
document.querySelector('#ver .ver-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-vtab]'); if (b) verShow(b.dataset.vtab); });
async function verLoadHistory() {
  verErr('');
  const at = repoNow(), r = await api.repoLog(); if (gone(at)) return;
  if (r.error) return verErr(r.error);
  versions = r.versions; picked2 = new Set([...picked2].filter(h => versions.some(v => v.hash === h))); verListRender();
}
function verListRender() {
  $('ver-list').innerHTML = versions.length ? versions.map(v => `<li class="${v.current ? 'cur' : ''}"><label class="inl"><input type="checkbox" data-pick="${v.hash}" ${picked2.has(v.hash) ? 'checked' : ''}><b>${esc(v.subject)}</b></label>
      ${v.tags.map(t => `<span class="tagchip">${esc(t)}<span class="x" data-untag="${esc(t)}" title="Remove this label">✕</span></span>`).join('')}
      <span class="hint">${esc(v.author)} · ${esc(new Date(v.date).toLocaleString())} · ${v.hash.slice(0, 7)}${v.current ? ' · latest' : ''}</span></li>`).join('') : '<li class="hint">No versions yet. Commit first.</li>';
  const n = picked2.size;
  $('ver-cmp-cur').disabled = n !== 1; $('ver-cmp-two').disabled = n !== 2; $('ver-restore').disabled = n !== 1; $('ver-tag').disabled = n !== 1;
}
$('ver-list').addEventListener('change', ev => {
  const h = ev.target.dataset.pick; if (!h) return;
  if (ev.target.checked) { picked2.add(h); if (picked2.size > 2) picked2.delete([...picked2][0]); } else picked2.delete(h);
  verListRender();
});
$('ver-list').addEventListener('click', async ev => {
  const t = ev.target.closest('[data-untag]'); if (!t) return;
  const at = repoNow(), r = await api.repoUntag({ name: t.dataset.untag }); if (gone(at)) return; if (r.error) return verErr(r.error);
  versions = r.versions; verListRender();
});
const verModel = async hash => { const at = repoNow(), r = await api.repoReadAt({ hash }); if (gone(at)) return null; if (r.error) { verErr(r.error); return null; } return r.model; };
const verByHash = h => versions.find(v => v.hash === h);
const vdesc = v => `“${v.subject}” (${v.hash.slice(0, 7)})`;
// Show what changed from `older` to `newer` (models + titles). Two layers: which objects changed, and what that means for the database.
function verShowDiff(olderM, newerM, title) {
  const d = tgt(), objs = [];
  const fa = REPO.toFiles(olderM), fb = REPO.toFiles(newerM), paths = new Set([...fa.keys(), ...fb.keys()]);
  for (const p of [...paths].sort()) if (fa.get(p) !== fb.get(p)) objs.push(`<li><b>${!fa.has(p) ? 'added' : !fb.has(p) ? 'removed' : 'changed'}</b> ${esc(pathLabel(p, [newerM, olderM]))}</li>`);
  let res;
  try { res = CMP.diffSchemas(physicalSchema(olderM, null, d), physicalSchema(newerM, null, d), d, { compareViewSql: true }); } catch (e) { return verErr('Cannot compare these versions as SQL: ' + e.message); }
  $('ver-diff-title').textContent = title; $('ver-diff-dialect').textContent = d;
  $('ver-diff-objs').innerHTML = objs.join('') || '<li class="hint">Nothing changed.</li>';
  $('ver-diff-items').innerHTML = res.items.length ? res.items.map(i => `<li>${esc(i.label)}${i.destructive ? ' <span class="tag bad">⚠ destructive</span>' : ''}</li>`).join('') : '<li class="hint">No difference for the database.</li>';
  verDiffScript = res.items.length ? CMP.scriptFor(res.items, d).sql : ''; $('ver-diff-script').hidden = true; $('ver-diff-sql').hidden = !verDiffScript; $('ver-diff').hidden = false;
}
let verDiffScript = '';
$('ver-diff-sql').addEventListener('click', () => { $('ver-diff-script').value = verDiffScript; $('ver-diff-script').hidden = false; });
$('ver-cmp-cur').addEventListener('click', async () => {
  verErr(''); const v = verByHash([...picked2][0]), old = await verModel(v.hash); if (!old) return;
  verShowDiff(old, M, `From version ${vdesc(v)} to the model now`);
});
$('ver-cmp-two').addEventListener('click', async () => {
  verErr(''); const [a, b] = [...picked2].map(verByHash).sort((x, y) => versions.indexOf(y) - versions.indexOf(x)); // a = older
  const [ma, mb] = [await verModel(a.hash), await verModel(b.hash)]; if (!ma || !mb) return;
  verShowDiff(ma, mb, `From ${vdesc(a)} to ${vdesc(b)}`);
});
$('ver-restore').addEventListener('click', async () => {
  verErr(''); const v = verByHash([...picked2][0]);
  if (!(await okToDiscard())) return;
  const at = repoNow(), r = await track(api.repoReadAt({ hash: v.hash })); if (gone(at)) return; if (r.error) return verErr(r.error);
  load(r.model, null, true, r.warnings, { ...repo }); // unsaved: committing it records the restore as a new version, history is never rewritten
  $('ver-msg').value = `Restore version ${v.hash.slice(0, 7)}: ${v.subject}`; verShow('changes'); await verRefresh();
  toast(`Version ${v.hash.slice(0, 7)} is loaded in the editor. Commit to keep it as the newest version.`, true);
});
$('ver-tag').addEventListener('click', async () => {
  verErr(''); const v = verByHash([...picked2][0]);
  const at = repoNow(), r = await api.repoTag({ name: $('ver-label').value.trim(), hash: v.hash, message: $('ver-label-note').value.trim() });
  if (gone(at)) return; if (r.error) return verErr(r.error);
  versions = r.versions; $('ver-label').value = ''; $('ver-label-note').value = ''; verListRender();
});
// ---- teamwork (6c) ----
let conflictList = [];
const typedAuthor = () => ({ name: $('ver-name').value.trim(), email: $('ver-email').value.trim() }); // sent with pulls, resolutions and locks: they make commits too
const remoteName = () => $('ver-rname').value.trim() || (repo.remotes && repo.remotes[0] ? repo.remotes[0].name : 'origin');
const useRemote = () => (repo.remotes && repo.remotes.length ? ($('ver-remotes').dataset.sel || repo.remotes[0].name) : remoteName());
async function loadMeta() { // who am I, and who has locked what
  const at = repoNow(), [info, lk] = await Promise.all([api.repoInfo(), api.repoLocks()]);
  if (info.identity) myEmail = info.identity.email;
  if (sameRepo(at) && !lk.error) repo.locks = lockMap(lk.locks);
  draw(); panel();
}
function verSyncRender() {
  const rs = repo.remotes || [], s = repo.sync;
  $('ver-remotes').innerHTML = rs.length ? rs.map(r => `<li><b>${esc(r.name)}</b> <span class="hint">${esc(r.url)}</span> <span class="x" data-rm="${esc(r.name)}" title="Remove this remote">✕</span></li>`).join('') : '<li class="hint">No remote yet. Add the address of the shared repository below.</li>';
  $('ver-sync-state').textContent = repo.merging ? 'A merge is in progress: resolve the conflicts below, or abort the merge.'
    : !rs.length ? 'This repository is only on this computer.'
    : !s ? 'Not checked yet. Use "Check for changes".'
    : !s.hasRemoteBranch ? `Branch ${s.branch}: the remote does not have it yet. Push to publish it.`
    : `Branch ${s.branch}: ${s.ahead} version(s) to push, ${s.behind} to pull.`;
  const busy = !!repo.merging;
  $('ver-fetch').disabled = $('ver-pull').disabled = $('ver-push').disabled = !rs.length || busy;
}
async function verSyncLoad() {
  verErr('');
  const at = repoNow(), r = await api.repoRemotes(); if (gone(at)) return; if (r.error) return verErr(r.error);
  repo.remotes = r.remotes; verSyncRender();
  if (repo.merging) await verConflictsLoad(); else { conflictList = []; verConflictsRender(); }
}
$('ver-radd').addEventListener('click', async () => {
  verErr(''); const at = repoNow(), r = await api.repoAddRemote({ name: $('ver-rname').value.trim(), url: $('ver-rurl').value.trim() });
  if (gone(at)) return; if (r.error) return verErr(r.error);
  repo.remotes = r.remotes; $('ver-rurl').value = ''; verSyncRender();
});
$('ver-remotes').addEventListener('click', async ev => {
  const x = ev.target.closest('[data-rm]'); if (!x) return;
  const at = repoNow(), r = await api.repoRemoveRemote({ name: x.dataset.rm }); if (gone(at)) return; if (r.error) return verErr(r.error);
  repo.remotes = r.remotes; repo.sync = null; verSyncRender();
});
$('ver-fetch').addEventListener('click', async () => {
  verErr(''); $('ver-fetch').disabled = true;
  const at = repoNow(), r = await api.repoSync({ remote: useRemote() });
  if (gone(at)) return; if (r.error) { verSyncRender(); return verErr(r.error); }
  repo.sync = r.sync; repo.remotes = r.remotes; verSyncRender();
});
$('ver-push').addEventListener('click', async () => {
  verErr(''); const at = repoNow(), r = await api.repoPush({ remote: useRemote() });
  if (gone(at, r.error ? '' : 'Pushed.')) return; if (r.error) return verErr(r.error);
  repo.sync = r.sync; verSyncRender(); toast('Pushed.', true);
});
async function reloadFrom(r, note) { // the editor takes exactly what is on disk now
  load(r.model, null, false, r.warnings || [], { ...repo, merging: false, head: r.head || repo.head, sync: 'sync' in r ? r.sync : repo.sync });
  const at = repoNow(); conflictList = []; verConflictsRender(); await verRefresh(); await loadMeta(); if (gone(at)) return; verSyncRender();
  if (note) toast(note, true);
}
$('ver-pull').addEventListener('click', async () => {
  verErr(''); $('ver-pull').disabled = true;
  const at = repoNow(), r = await track(api.repoPull({ remote: useRemote(), model: rootOf(M), author: typedAuthor() }));
  if (gone(at, r.error || r.status === 'up-to-date' ? '' : r.status === 'conflicts' ? 'The pull stopped on conflicts in the project that was closed. Open it again to resolve them.' : 'The team\'s changes are in the project that was closed.')) return;
  if (r.error) { verSyncRender(); return verErr(r.error); }
  if (r.status === 'up-to-date') { verSyncRender(); return toast(r.note || 'Already up to date.', true); }
  if (r.sync) repo.sync = r.sync;
  if (r.status === 'conflicts') { repo.merging = true; conflictList = r.conflicts; verSyncRender(); verConflictsRender(); return toast('Some changes conflict. Choose how to resolve them.'); }
  await reloadFrom(r, r.status === 'merged' ? 'Merged the team\'s changes into your model.' : 'Brought in the team\'s changes.');
});
async function verConflictsLoad() { const at = repoNow(), r = await api.repoConflicts(); if (gone(at)) return; if (r.error) return verErr(r.error); conflictList = r.conflicts; verConflictsRender(); }
let chosen = {};
function verConflictsRender() {
  const box = $('ver-conflicts'); box.hidden = !conflictList.length;
  if (!conflictList.length) { box.innerHTML = ''; return; }
  const kindWord = k => ({ entity: 'Entity', relationship: 'Relationship', view: 'View', domain: 'Domain', 'glossary term': 'Glossary term', diagram: 'Diagram', layout: 'Diagram layout', 'model settings': 'Model settings' }[k] || 'File');
  box.innerHTML = `<h4>Merge conflicts</h4><p class="hint">You and a teammate changed the same thing. Pick whose version to keep for each. The result is checked as a whole model before anything is saved.</p>`
    + conflictList.map((c, i) => `<div class="conf"><b>${esc(kindWord(c.kind))} ${esc(c.ours.deleted ? c.theirs.summary : c.ours.summary)}</b> <span class="hint">${esc(c.path)}</span>
      ${c.diff.length ? `<ul>${c.diff.map(d => `<li>${esc(d)}</li>`).join('')}</ul>` : ''}
      <label><input type="radio" name="cf${i}" value="ours" data-path="${esc(c.path)}" ${chosen[c.path] === 'ours' ? 'checked' : ''}> Keep mine: ${esc(c.ours.summary)}</label>
      <label><input type="radio" name="cf${i}" value="theirs" data-path="${esc(c.path)}" ${chosen[c.path] === 'theirs' ? 'checked' : ''}> Take theirs: ${esc(c.theirs.summary)}</label></div>`).join('')
    + '<p class="ver-actions"><button type="button" id="ver-finish" disabled>Finish the merge</button> <button type="button" id="ver-abort">Abort the merge</button></p>';
  verConflictsReady();
}
const verConflictsReady = () => { const b = $('ver-finish'); if (b) b.disabled = !conflictList.every(c => chosen[c.path]); };
$('ver-conflicts').addEventListener('change', ev => { const p = ev.target.dataset.path; if (p) { chosen[p] = ev.target.value; verConflictsReady(); } });
$('ver-conflicts').addEventListener('click', async ev => {
  const id = ev.target.id;
  if (id === 'ver-finish') {
    verErr(''); const at = repoNow(), r = await track(api.repoResolve({ choices: { ...chosen }, author: typedAuthor() }));
    if (gone(at, r.error ? '' : 'Merge finished in the project that was closed.')) return; if (r.error) return verErr(r.error);
    for (const k of Object.keys(chosen)) delete chosen[k];
    await reloadFrom(r, 'Merge finished.');
  } else if (id === 'ver-abort') {
    verErr(''); const at = repoNow(), r = await track(api.repoAbortMerge());
    if (gone(at, r.error ? '' : 'Merge aborted in the project that was closed.')) return; if (r.error) return verErr(r.error);
    for (const k of Object.keys(chosen)) delete chosen[k];
    await reloadFrom(r, 'Merge aborted. Your model is as it was.');
  }
});
// ---- branches ----
let branchList = [];
async function verBranchesLoad() { verErr(''); const at = repoNow(), r = await api.repoBranches(); if (gone(at)) return; if (r.error) return verErr(r.error); branchList = r.branches; verBranchesRender(); }
function verBranchesRender() {
  $('ver-branch-list').innerHTML = branchList.map(b => `<li class="${b.current ? 'cur' : ''}"><b>${esc(b.name)}</b> ${b.current ? '<span class="tagchip">current</span>' : b.remote ? `<span class="hint">only on ${esc(b.remote)}</span>` : ''} <span class="hint">${esc(b.hash.slice(0, 7))}</span>
    ${b.current ? '' : `<button type="button" data-bact="switch" data-b="${esc(b.name)}">Switch to it</button>${b.remote ? '' : ` <button type="button" data-bact="merge" data-b="${esc(b.name)}">Merge into the current branch</button> <button type="button" data-bact="delete" data-b="${esc(b.name)}">Delete</button>`}`}</li>`).join('')
    || '<li class="hint">No branches yet: save a first version on the Changes tab.</li>';
}
$('ver-branch-new').addEventListener('click', async () => {
  verErr(''); const at = repoNow(), r = await track(api.repoNewBranch({ name: $('ver-branch-name').value.trim(), model: rootOf(M) }));
  if (gone(at)) return;
  if (r.error) return verErr(r.error);
  $('ver-branch-name').value = ''; repo = { ...repo, ...r, sync: null }; branchList = r.branches; title(); verRender(); verBranchesRender(); toast(`Now on branch ${r.branch}. Changes you had not committed are still pending.`, true);
});
// A switch writes the working tree and then reloads it. Keep a second switch out until both finish,
// even if the same folder was reopened; a different folder can still switch independently.
const switchingRepos = new Set();
const switchRepoBranch = tracked(async (name, at) => {
  if (!sameRepo(at)) return;
  const dir = repo.dir;
  if (switchingRepos.has(dir)) return verErr('Wait for the branch switch in progress to finish.');
  switchingRepos.add(dir);
  try {
    const r = await api.repoSwitchBranch({ name, model: rootOf(M) });
    if (gone(at, r.error ? '' : `The project that was closed is now on branch ${r.branch}.`)) return; if (r.error) return verErr(r.error);
    repo.branch = r.branch; repo.sync = null; branchList = r.branches;
    await reloadFrom({ ...r, sync: null }, `Switched to branch ${r.branch}.`); if (!gone(at)) verBranchesRender();
  } finally { switchingRepos.delete(dir); }
});
$('ver-branch-list').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-bact]'); if (!b) return;
  const name = b.dataset.b, act = b.dataset.bact, at = repoNow(); verErr('');
  if (act === 'delete') {
    if (!(await ask(`Delete the branch "${name}"? Only possible when its versions are merged somewhere else.`, 'Delete', 'Cancel')) || gone(at)) return;
    const r = await track(api.repoDeleteBranch({ name })); if (gone(at)) return; if (r.error) return verErr(r.error);
    branchList = r.branches; return verBranchesRender();
  }
  if (act === 'merge') {
    if (!(await ask(`Merge "${name}" into the current branch (${repo.branch})?`, 'Merge', 'Cancel')) || gone(at)) return;
    const into = repo.branch, r = await track(api.repoMergeBranch({ name, model: rootOf(M), author: typedAuthor() }));
    if (gone(at, r.error || r.status === 'up-to-date' ? '' : r.status === 'conflicts' ? `Merging "${name}" stopped on conflicts in the project that was closed. Open it again to resolve them.` : `Merged "${name}" into ${into} in the project that was closed.`)) return; if (r.error) return verErr(r.error);
    if (r.branches) branchList = r.branches;
    if (r.status === 'up-to-date') { verBranchesRender(); return toast('Nothing to merge: everything is already in this branch.', true); }
    if (r.status === 'conflicts') { repo.merging = true; conflictList = r.conflicts; verShow('sync'); return toast('Some changes conflict. Choose how to resolve them.'); }
    await reloadFrom({ ...r, sync: null }, `Merged "${name}" into ${into}.`); return gone(at) ? undefined : verBranchesLoad();
  }
  await switchRepoBranch(name, at);
});
async function lockAction(act) {
  const id = sel; if (!ent(M, id)) return;
  if (act === 'breaklock' && !(await ask('Break the lock? The other person may still be editing this entity.', 'Break lock', 'Cancel'))) return;
  const at = repoNow(), r = await api.repoLock({ id, release: act !== 'lock', force: act === 'breaklock', author: typedAuthor() });
  if (gone(at)) return; if (r.error) return toast(r.error);
  repo.locks = lockMap(r.locks); if (typedAuthor().email) myEmail = typedAuthor().email; draw(); panel();
  toast(act === 'lock' ? (r.shared === true ? 'Locked, and shared with your team.' : `Locked on this computer${r.shared ? ' (could not share it yet: ' + r.shared + ')' : ''}.`) : 'Unlocked.', true);
}
$('ver-clone').addEventListener('click', async () => {
  verErr(''); if (!(await okToDiscard())) return;
  const r = await api.repoChooseClone({ url: $('ver-clone-url').value.trim() });
  if (!r) return; if (r.error) return verErr(r.error);
  load(r.model, null, false, r.warnings, { dir: r.dir, branch: r.branch, head: r.head, changes: r.changes, merging: false });
  await loadMeta(); verRender();
});
$('ver-close').addEventListener('click', () => ver.close());



// A model.json (text) becomes a new, unsaved model with all three levels; a report says what was built.
function importModelJsonText(text) {
  let r; try { r = MJ.fromJson(JSON.parse(text)); } catch (e) { return toast('Import failed: ' + e.message); }
  const R = r.report, W = R.warnings; intoDoc(r.model, null, false, W); layoutImported();
  info(`Imported ${r.model.name}`, `<table><tr><td>Domains (schemas)</td><td><b>${R.domains}</b></td></tr><tr><td>Data products (tables)</td><td><b>${R.products}</b></td></tr><tr><td>Attributes (columns)</td><td><b>${R.attributes}</b></td></tr><tr><td>Relationships</td><td><b>${r.model.r.length}</b> (${R.foreignKeys} foreign keys${R.unresolvedForeignKeys.length ? `, ${R.unresolvedForeignKeys.length} unresolved` : ''})</td></tr>
    <tr><td>Conceptual / logical / physical objects</td><td><b>${(r.model.concepts || []).length}</b> concepts / <b>${r.model.e.length}</b> entities / <b>${r.model.e.length}</b> Databricks tables</td></tr><tr><td>Sub models</td><td><b>${(r.model.diagrams || []).length}</b></td></tr><tr><td>Glossary terms</td><td><b>${R.glossary}</b></td></tr><tr><td>Metric views</td><td><b>${R.metricViews}</b></td></tr></table>
    <p class="hint">All three levels are linked. Use Model &gt; Golden Thread to trace a concept down to its columns and check the metadata.</p>${W.length ? `<p><b>${W.length} note(s)</b></p><ul>${W.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`);
}

// ---- projects: a project is a folder holding the whole model (see main.js). New / Open / Recent / Properties / Close.
let pnFile = null, pnExample = null; // the chosen model.json (text, name), or a model from the examples folder
const projectLoad = (r, notes, inPlace) => { // a project the main process created or opened is shown in a new document (inPlace: in the one that already holds it)
  (inPlace ? load : intoDoc)(r.model || M, null, false, notes || r.warnings || [], { dir: r.dir, branch: r.branch, head: r.head, changes: r.changes, merging: !!r.merging }); loadMeta(); recents(); verRender();
};
async function projectOpenFlow(fn) {
  const r = await fn(); if (!r) return; if (r.error) return toast(r.error);
  if (r.already && r.already !== curDoc.id) { const d = docs.find(x => x.id === r.already); if (d && activate(d, true)) return toast(`The project ${base(r.dir)} is already open.`, true); } // another document holds it: show that one
  if (r.already === curDoc.id && !(await okToDiscard())) return; // the project is this very document: it is read again, which replaces what is unsaved
  projectLoad(r, undefined, r.already === curDoc.id); toast(`Opened the project ${M.name || base(r.dir)}.`, true);
}
function openProjectWizard(pre = {}) {
  $('pn-err').textContent = ''; pnFile = null; pnExample = pre.example || null; $('pn-fname').textContent = '';
  $('pn-name').value = pre.name || (repo ? '' : '');
  $('pn-exrow').hidden = !pnExample; if (pnExample) $('pn-exname').textContent = `The example “${pnExample.replace(/\.(erm|json)$/i, '')}” from your examples folder`;
  document.querySelector(`input[name=pn-src][value=${pre.source || 'empty'}]`).checked = true; $('pnew').showModal(); $('pn-name').focus();
}
$('pn-file').addEventListener('click', async () => {
  const f = await api.openText({ title: 'Choose a model file (JSON)', kind: 'json', maxMB: 64 }); if (!f) return; if (f.error) return ($('pn-err').textContent = f.error);
  pnFile = f; $('pn-fname').textContent = f.name; document.querySelector('input[name=pn-src][value=modeljson]').checked = true;
  if (!$('pn-name').value.trim()) { try { const j = JSON.parse(f.text); $('pn-name').value = MJ.title((j.model && j.model.name) || f.name.replace(/\.json$/i, '')); } catch { /* the user types a name */ } }
});
$('pn-cancel').addEventListener('click', () => $('pnew').close());
$('pn-ok').addEventListener('click', async () => {
  const name = $('pn-name').value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; $('pn-err').textContent = '';
  if (!name) return ($('pn-err').textContent = 'Give the project a name.');
  const src = document.querySelector('input[name=pn-src]:checked').value; let model, report = null;
  try {
    if (src === 'empty') { model = blank(); }
    else if (src === 'retail') { const r = MJ.fromJson(EXAMPLES.retailModel()); model = r.model; report = r; }
    else if (src === 'modeljson') { if (!pnFile) return ($('pn-err').textContent = 'Choose the model.json file first.'); const r = MJ.fromJson(JSON.parse(pnFile.text)); model = r.model; report = r; }
    else { const x = await api.examplesOpen({ name: pnExample }); if (x.error) return ($('pn-err').textContent = x.error); if (x.kind === 'model') model = x.model; else { const r = MJ.fromJson(JSON.parse(x.text)); model = r.model; report = r; } }
  } catch (e) { return ($('pn-err').textContent = e.message); }
  model.name = name; if (!model.target) model.target = 'postgres';
  const bad = validate(model); if (bad) return ($('pn-err').textContent = bad);
  const r = await api.projectNew({ model }); if (!r) return; if (r.error) return ($('pn-err').textContent = r.error);
  $('pnew').close(); r.model = model; projectLoad(r, report ? report.report.warnings : []);
  if (report) info(`Created the project ${name}`, `<p>Folder: <code>${esc(r.dir)}</code></p><p>${report.report.domains} domains · ${model.e.length} entities (${model.e.reduce((n, e) => n + e.a.length, 0)} attributes) · ${model.r.length} relationships · ${(model.concepts || []).length} concepts · ${(model.diagrams || []).length} sub models · ${report.report.glossary} glossary terms · ${report.report.metricViews} metric views.</p><p class="hint">The conceptual, logical and physical levels are linked and saved in the project folder with a first version. Model &gt; Golden Thread traces a concept down to its columns.${DISP.detail === 'keys' ? ' The diagram shows key columns only, because entities have many columns (Diagram &gt; Options &gt; Attributes).' : ''}</p>`);
  else toast(`Created the project ${name}.`, true);
});
$('pprop-close').addEventListener('click', () => $('pprop').close());
$('pprop-show').addEventListener('click', () => api.projectReveal());
async function openProjectProps() {
  if (!repo) return toast('No project is open. Use New Project or Open Project first.');
  const at = repoNow(), sm = await api.projectSummary(); if (gone(at)) return; if (sm.error) return toast(sm.error);
  const chk = USE.threadCheck(M), n = (a, b) => `${a} ${a === 1 ? b[0] : b[1]}`, atts = M.e.reduce((c, e) => c + e.a.length, 0), cons = M.concepts || [], sch = new Set(M.e.map(e => e.sc).filter(Boolean));
  const row = (k, v) => `<tr><td>${esc(k)}</td><td>${v}</td></tr>`;
  $('pprop-title').textContent = `Project: ${M.name || base(repo.dir)}`;
  $('pprop-body').innerHTML = `<table><tr><th colspan="2">File, folder and history</th></tr>${row('Project file', `<code>${esc(sm.file || '—')}</code>`)}${row('Folder', `<code>${esc(repo.dir)}</code>`)}${row('Branch', esc(repo.branch || '—'))}${row('Latest version', sm.last ? `${esc(sm.last.subject)} · ${esc(new Date(sm.last.date).toLocaleString())} · ${esc(sm.last.author)}` : 'none yet')}${row('Uncommitted changes', n((repo.changes || []).length, ['file', 'files']))}${row('Generated files (exports folder)', String(sm.exports))}
    <tr><th colspan="2">Conceptual model</th></tr>${row('Concepts', `${cons.length} (${cons.filter(c => c.e).length} linked to a logical entity)`)}${row('Concept relationships', String((M.crels || []).length))}
    <tr><th colspan="2">Logical model</th></tr>${row('Entities', `${M.e.length} with ${atts} attributes`)}${row('Relationships', String(M.r.length))}${row('Sub models', String((M.diagrams || []).length))}
    <tr><th colspan="2">Physical model</th></tr>${row('Physical models', esc(pmList().length ? pmList().map(p => p.n + (p.id === M.pm ? ' (active)' : '')).join(', ') : 'one'))}${row('Target database', esc(([...$('target').options].find(o => o.value === tgt()) || { textContent: tgt() }).textContent))}${row('Catalog / schemas', `${esc(M.catalog || '—')} / ${sch.size}`)}${row('Tables', String(M.e.length))}${row('Metric views', String((M.metrics || []).length))}
    <tr><th colspan="2">Data dictionary and glossary</th></tr>${row('Domains (reusable column definitions)', String((M.domains || []).length))}${row('Datatype mappings', String(Object.values(M.typemap || {}).reduce((c, m) => c + Object.keys(m).length, 0)))}${row('Business glossary terms', `${(M.glossary || []).length} (${GLO.undefinedTerms(M).length} more used by columns but not defined)`)}${row('Attributes linked to a glossary term', String(M.e.reduce((c, e) => c + e.a.filter(a => a.gt).length, 0)))}
    <tr><th colspan="2">Data lineage</th></tr>${row('Systems / mappings', `${(M.systems || []).length} / ${(M.flows || []).length}`)}
    <tr><th colspan="2">Golden thread</th></tr>${row('Completeness checks', `${chk.passed} of ${chk.total} pass`)}</table>`;
  $('pprop').showModal();
}

// ---- information dialog (a title and some lines), used for import reports
function info(title, html) { $('info-title').textContent = title; $('info-body').innerHTML = html; $('info').showModal(); }
$('info-ok').addEventListener('click', () => $('info').close());

// ---- datatype mapping: per database, how each logical type is written (M.typemap)
const tm = $('tm'); let tmWork = {}, tmDb = 'postgres';
function tmRender() {
  tmDb = $('tm-db').value; const cur = tmWork[tmDb] || {};
  const tmProf = tmDb === tgt() ? PLAT.resolve(tmDb, M.platform, M.version, M.mapping) : undefined; // the grid of this model's platform version
  $('tm-t').innerHTML = '<tr><th>Logical type</th><th>Built-in</th><th>Your mapping</th></tr>' + [...LOGICAL_TYPES].sort().map(t => `<tr><td>${esc(t)}</td><td class="def">${esc(mapType(t, tmDb, tmProf))}</td><td><input data-tm="${esc(t)}" value="${esc(cur[t] || '')}" placeholder="${esc(mapType(t, tmDb, tmProf))}" maxlength="60" aria-label="${esc(t)} for ${esc(tmDb)}"></td></tr>`).join('');
}
function openTm() {
  tmWork = JSON.parse(JSON.stringify(M.typemap || {})); $('tm-err').textContent = '';
  $('tm-db').innerHTML = TARGETS.map(d => `<option value="${d}">${esc(([...$('target').options].find(o => o.value === d) || { textContent: d }).textContent)}</option>`).join(''); $('tm-db').value = tgt(); tmRender(); tm.showModal();
}
function tmKeep() { const m = {}; $('tm-t').querySelectorAll('[data-tm]').forEach(i => { const v = i.value.trim(); if (v) m[i.dataset.tm] = v; }); if (Object.keys(m).length) tmWork[tmDb] = m; else delete tmWork[tmDb]; }
$('tm-db').addEventListener('change', () => { tmKeep(); tmRender(); });
$('tm-reset').addEventListener('click', () => { delete tmWork[tmDb]; tmRender(); });
$('tm-cancel').addEventListener('click', () => tm.close());
$('tm-ok').addEventListener('click', () => {
  tmKeep(); const next = cloneM(); if (Object.keys(tmWork).length) next.typemap = tmWork; else delete next.typemap;
  const bad = validate(next); if (bad) return ($('tm-err').textContent = bad.replace(/^unsafe SQL: /, ''));
  if (Object.keys(tmWork).length) M.typemap = tmWork; else delete M.typemap; tm.close(); commit('tm'); panel(); draw(); toast('Datatype mapping saved.', true);
});

// ---- the Business Glossary: the project's terms, and the columns that use them
const gl = $('gl'); let glSel = null;
function glTerms() { $('gterms').innerHTML = opts((M.glossary || []).slice(0, 3000).map(g => g.term)); } // what the Business term field suggests
const glEntry = () => (M.glossary || []).find(g => g.id === glSel) || null;
function glRender() {
  const q = $('gl-q').value.trim().toLowerCase(), st = $('gl-st').value, use = GLO.usage(M), all = M.glossary || [];
  const hit = all.filter(g => (!q || [g.term, g.abbr, g.cat, g.def, ...(g.syn || [])].some(x => x && String(x).toLowerCase().includes(q))) && (!st || (st === '-' ? !g.status : g.status === st))).sort((a, b) => a.term.localeCompare(b.term));
  const gaps = GLO.undefinedTerms(M).length;
  $('gl-gap').textContent = `${all.length} term${all.length === 1 ? '' : 's'}${hit.length !== all.length ? `, ${hit.length} shown` : ''}${gaps ? `. ${gaps} term${gaps === 1 ? ' is' : 's are'} used by columns but not defined (use "Define terms used by columns").` : '.'}`;
  $('gl-list').innerHTML = hit.length ? `<table><tr><th>Term</th><th>Abbr.</th><th>Category</th><th>Status</th><th>Columns</th></tr>${hit.map(g => `<tr data-gl="${esc(g.id)}" class="${g.id === glSel ? 'sel' : ''}"><td>${esc(g.term)}</td><td>${esc(g.abbr || '')}</td><td>${esc(g.cat || '')}</td><td>${esc(g.status || '')}</td><td>${(use.get(GLO.key(g.term)) || []).length}</td></tr>`).join('')}</table>` : '<p class="hint">No terms. Add one, import a CSV, or define the terms your columns already use.</p>';
  const g = glEntry(); $('gl-ed').hidden = !g;
  if (g) { const u = use.get(GLO.key(g.term)) || [];
    $('gl-ed').innerHTML = `<label>Term <input data-gf="term" value="${esc(g.term)}" maxlength="200"></label><label>Abbreviation <input data-gf="abbr" value="${esc(g.abbr || '')}" maxlength="60"></label><label>Category <input data-gf="cat" value="${esc(g.cat || '')}" maxlength="100"></label>
      <label>Status <select data-gf="status"><option value="">none</option>${GLO.STATUS.map(s => `<option value="${s}" ${g.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label><label>Steward <input data-gf="steward" value="${esc(g.steward || '')}" maxlength="100"></label>
      <label>Synonyms (separate with ;) <input data-gf="syn" value="${esc((g.syn || []).join('; '))}"></label><label>Definition <textarea data-gf="def" maxlength="5000">${esc(g.def || '')}</textarea></label>
      <p><b>Used by ${u.length} column${u.length === 1 ? '' : 's'}</b></p>${u.map(x => `<div><a href="#" data-glgo="${esc(x.e.id)}">${esc(x.e.n)}.${esc(x.a.n)}</a></div>`).join('')}`; }
  $('gl-del').disabled = !g;
}
let glSg = null; // the proposals on show (Suggest terms for columns), or null
function glSgRender() {
  const box = $('gl-sg'); box.hidden = !glSg; if (!glSg) return;
  const shown = glSg, none = !(M.glossary || []).length;
  box.innerHTML = glSg.length ? `<p><b>${glSg.length} proposal${glSg.length === 1 ? '' : 's'}</b> <span class="hint">Nothing changes until you accept. A column whose name two terms claim equally is not guessed.</span> <button type="button" data-sgall>Accept the ${shown.length} shown</button> <button type="button" data-sgx>Hide</button></p>
    <div class="sg-list"><table><tr><th>Column</th><th>Proposed term</th><th>Why</th><th></th></tr>${shown.map((p, i) => `<tr><td>${esc(p.entity)}.${esc(p.column)}</td><td>${esc(p.term)}</td><td>${esc(p.why)}</td><td><button type="button" data-sg="${i}">Accept</button></td></tr>`).join('')}</table></div>`
    : `<p class="hint">${none ? 'The glossary has no terms yet: add some (or import a CSV), and the proposals come from their names, synonyms and abbreviations.' : 'No proposals: every column that names no term has a name no term (or synonym or abbreviation) matches, or two terms claim it equally.'} <button type="button" data-sgx>Hide</button></p>`;
}
function openGl() { glSel = null; glSg = null; $('gl-err').textContent = ''; glRender(); glSgRender(); gl.showModal(); }
function glTry(change) { // keep the change only if the whole model still validates
  const before = snap(); try { change(); } catch (e) { M = restoreM(before); $('gl-err').textContent = e.message; glRender(); return false; }
  GLO.sync(M); const bad = validate(M); if (bad) { M = restoreM(before); $('gl-err').textContent = bad.replace(/^unsafe SQL: /, ''); glRender(); return false; }
  $('gl-err').textContent = ''; commit(); glTerms(); panel(); glRender(); return true;
}
$('gl-q').addEventListener('input', glRender); $('gl-st').addEventListener('change', glRender);
$('gl-list').addEventListener('click', ev => { const r = ev.target.closest('[data-gl]'); if (r) { glSel = r.dataset.gl; glRender(); } });
$('gl-ed').addEventListener('change', ev => {
  const f = ev.target.dataset.gf, g = glEntry(); if (!f || !g) return; const v = ev.target.value.trim();
  glTry(() => {
    if (f === 'term') GLO.rename(M, g.id, v); else if (f === 'syn') { const s = v.split(/\s*;\s*/).filter(Boolean); if (s.length) g.syn = s; else delete g.syn; }
    else { const bad = GLO.problem(f, ev.target.value); if (bad) throw new Error(bad); if (f === 'def' ? ev.target.value.trim() : v) g[f] = f === 'def' ? ev.target.value.trim() : v; else delete g[f]; }
  });
});
$('gl-ed').addEventListener('click', ev => { const a = ev.target.closest('[data-glgo]'); if (!a) return; ev.preventDefault(); gl.close(); VIEW = 'logical'; sel = a.dataset.glgo; syncBar(); panel(); draw(); });
$('gl-add').addEventListener('click', () => { let n = (M.glossary || []).length + 1, name = `New term ${n}`; while (GLO.find(M, name)) name = `New term ${++n}`; glTry(() => { glSel = GLO.add(M, name).id; }); $('gl-ed').querySelector('[data-gf=term]') && $('gl-ed').querySelector('[data-gf=term]').select(); });
$('gl-gen').addEventListener('click', () => { let n = 0; if (glTry(() => { n = GLO.fromAttributes(M).length; })) toast(n ? `Defined ${n} term${n === 1 ? '' : 's'} as drafts: no definition is invented, add them here.` : 'Every term a column uses is already defined.', true); });
$('gl-sug').addEventListener('click', () => { glSg = GLO.suggest(M); glSgRender(); });
$('gl-sg').addEventListener('click', ev => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.sgx !== undefined) glSg = null;
  else { const take = b.dataset.sgall !== undefined ? glSg : [glSg[+b.dataset.sg]]; let n = 0; if (glTry(() => { n = GLO.accept(M, take); })) { toast(`Linked ${n} column${n === 1 ? '' : 's'} to a term.`, true); glSg = GLO.suggest(M); } }
  glSgRender();
});
$('gl-close').addEventListener('click', () => gl.close());
$('gl-exp').addEventListener('click', async () => { const r = await api.exportText({ name: 'glossary.csv', text: GLO.csv(M) }); if (fail(r) || !r) return; toast(`Exported ${(M.glossary || []).length} terms.`, true); });
$('gl-imp').addEventListener('click', async () => {
  const f = await api.openText({ title: 'Import glossary terms (CSV)' }); if (!f) return; if (f.error) return ($('gl-err').textContent = f.error);
  let p; try { p = GLO.plan(M, f.text); } catch (e) { return ($('gl-err').textContent = e.message); }
  if (!p.create.length && !p.update.length) return ($('gl-err').textContent = `Nothing to change: ${p.same} term(s) already match.${p.errors.length ? ` ${p.errors.length} row(s) were skipped (${p.errors[0]}).` : ''}`);
  const msg = `Add ${p.create.length} term(s) and update ${p.update.length} from ${f.name}?${p.errors.length ? `\n${p.errors.length} row(s) are skipped (first: ${p.errors[0]}).` : ''}`;
  if (!(await ask(msg, 'Import', 'Cancel'))) return;
  if (glTry(() => GLO.apply(M, p))) toast(`Added ${p.create.length} and updated ${p.update.length} term(s).`, true);
});
$('gl-del').addEventListener('click', async () => { const g = glEntry(); if (!g) return; const n = (GLO.usage(M).get(GLO.key(g.term)) || []).length;
  if (n && !(await ask(`${n} column${n === 1 ? '' : 's'} still name "${g.term}". They keep the name, and it will show as a term that is not defined.`, 'Delete term', 'Cancel'))) return;
  glTry(() => { M.glossary = M.glossary.filter(x => x.id !== g.id); if (!M.glossary.length) delete M.glossary; glSel = null; }); });

// Generate Physical Model (physical-wizard.js): the new independent physical model joins the file and becomes the active one in ONE undo step. A refused choice changes nothing.
async function generatePhysicalModel(opts) {
  const root = rootOf(M); // (while an independent physical model is on screen M is its working model: the file's model is what the new entry joins)
  try { PGEN.generate(root, opts); } catch (e) { return { error: String(e.message || e) }; }
  M = root; sel = null; syncMount(); if (VIEW !== 'physical') CMDS.levelPhysical(); commit('physical'); syncBar(); panel(); draw(); fit(); if ($('pm').open) pmRender();
  return {};
}
// ---- physical models: several named database settings over one logical model
const pm = $('pm'); let pmSel = null;
const pmList = () => M.physical || [];
const pmRoot = () => rootOf(M); // (the logical lists: M is an independent model's working model while it is on screen)
function pmBar() { // the docbar chooser exists only for a project that has physical models
  const l = pmList(); $('pmodel-l').hidden = !l.length;
  $('pmodel').innerHTML = l.map(p => `<option value="${esc(p.id)}">${esc(p.n)}</option>`).join(''); if (l.length) $('pmodel').value = M.pm;
}
$('pmodel').addEventListener('change', ev => { activatePhysical(M, ev.target.value); commit(); syncBar(); panel(); draw(); });
const pmEntry = () => pmList().find(p => p.id === pmSel) || null;
function pmRender() {
  const l = pmList(), e = pmEntry(), cur = e && e.id === M.pm ? M : e; // the active model's live settings are on M
  $('pm-list').innerHTML = l.length ? `<table><tr><th>Model</th><th>Database</th><th>Catalog</th><th>Schema suffix</th></tr>${l.map(p => { const x = p.id === M.pm ? M : p; return `<tr data-pm="${esc(p.id)}" class="${p.id === pmSel ? 'sel' : ''}"><td>${esc(p.n)}${p.id === M.pm ? ' <b>(active)</b>' : ''}${p.owned ? ' <span class="hint">independent</span>' : ''}</td><td>${esc(x.target || 'postgres')}</td><td>${esc(x.catalog || '')}</td><td>${esc(x.sfx || '')}</td></tr>`; }).join('')}</table>` : '<p class="hint">This model has one set of database settings. Add a model to keep several side by side.</p>';
  $('pm-t').innerHTML = TARGETS.map(d => `<option value="${d}">${esc(([...$('target').options].find(o => o.value === d) || { textContent: d }).textContent)}</option>`).join('');
  $('pm-f').hidden = !e; if (e) { $('pm-n').value = e.n; $('pm-t').value = cur.target || 'postgres'; $('pm-c').value = cur.catalog || ''; $('pm-s').value = cur.sfx || ''; $('pm-si').value = cur.subinh ? 'inh' : ''; $('pm-si').disabled = (cur.target || 'postgres') !== 'postgres'; }
  $('pm-own').disabled = !e || !!e.owned || !M.e.length; $('pm-own').title = e && e.owned ? `${e.n} is already independent of the logical model.` : 'Give the selected physical model its own copy of its tables, no longer following the logical model. Undo reverses it.';
  $('pm-gen').disabled = !pmRoot().e.length; $('pm-plat').disabled = !e; $('pm-val').disabled = !e || e.id !== M.pm; $('pm-act').disabled = !e || e.id === M.pm; $('pm-del').disabled = !e || l.length < 2; $('pm-cmp').disabled = !e || e.id === M.pm; $('pm-sql').disabled = !M.e.length;
}
function openPm() { pmSel = M.pm || null; $('pm-err').textContent = ''; pmRender(); pm.showModal(); }
// Apply a change to the model, keep it only if the whole model still validates.
function pmTry(change) {
  const before = snap(); change(); const bad = validate(M);
  if (bad) { M = restoreM(before); $('pm-err').textContent = bad.replace(/^unsafe SQL: /, ''); pmRender(); return false; }
  $('pm-err').textContent = ''; commit(); syncBar(); panel(); pmRender(); return true;
}
$('pm-list').addEventListener('click', ev => { const r = ev.target.closest('[data-pm]'); if (r) { pmSel = r.dataset.pm; pmRender(); } });
$('pm-add').addEventListener('click', () => pmTry(() => { const n = pmList().length + 1; let name = `Physical model ${n}`; while (pmList().some(p => p.n === name)) name += '+'; pmSel = addPhysical(M, name).id; }));
$('pm-own').addEventListener('click', () => { const e = pmEntry(); if (e) CMDS.makeIndependent(e.id); });
$('pm-act').addEventListener('click', () => { const e = pmEntry(); if (e) pmTry(() => activatePhysical(M, e.id)); });
$('pm-del').addEventListener('click', () => { const e = pmEntry(); if (e && pmTry(() => delPhysical(M, e.id))) pmSel = M.pm; pmRender(); });
const pmField = (el, key) => $(el).addEventListener('change', async () => {
  const e = pmEntry(); if (!e) return; const v = $(el).value.trim();
  if (key === 'target' && e.id === M.pm && !(await confirmNoViews(v))) { $(el).value = tgt(); return; } // (a new target names no platform: the default version of the dialect)
  pmTry(() => { const t = e.id === M.pm ? M : e; if (key === 'n') e.n = v; else if (key === 'target') setPlatform(t, v); else { if (v) t[key] = v; else delete t[key]; } syncPhysical(M); });
});
$('pm-si').addEventListener('change', () => { const e = pmEntry(); if (!e) return; pmTry(() => { const t = e.id === M.pm ? M : e; if ($('pm-si').value === 'inh') t.subinh = true; else delete t.subinh; syncPhysical(M); }); });
pmField('pm-n', 'n'); pmField('pm-t', 'target'); pmField('pm-c', 'catalog'); pmField('pm-s', 'sfx');
$('pm-cmp').addEventListener('click', () => {
  const e = pmEntry(); if (!e || e.id === M.pm) return;
  const o = physicalView(M, e.id); if (tgt() !== (o.target || 'postgres')) return ($('pm-err').textContent = `${e.n} is for another database (${o.target}); only models for the same database can be compared.`);
  pm.close(); openCompare({ pm: e.n }); // the wizard opens on the model's page
});
$('pm-sql').addEventListener('click', async () => {
  const l = pmList().length ? pmList() : [{ id: M.pm, n: tgt() }], slug = s => String(s).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'model';
  let files; try { files = l.map(p => { const X = p.id === M.pm || !pmList().length ? M : physicalView(M, p.id); return { name: `${slug(M.name || 'model')}-${slug(p.n)}.sql`, text: scriptFile(sql(X, X.target || 'postgres'), X) }; }); } catch (e) { return ($('pm-err').textContent = e.message); }
  const r = await api.exportMany({ files }); if (!r) return; if (fail(r)) return;
  toast(`Wrote ${r.count} SQL script${r.count === 1 ? '' : 's'} to ${r.dir}.`, true);
});
$('pm-gen').addEventListener('click', () => { pm.close(); CMDS.generatePhysical(); });
$('pm-plat').addEventListener('click', () => { const e = pmEntry(); if (e) { pm.close(); CMDS.changePlatform(e.id); } });
$('pm-val').addEventListener('click', () => { const e = pmEntry(); if (!e) return; if (e.id !== M.pm) return ($('pm-err').textContent = 'Make the model active to validate it.'); pm.close(); CMDS.checks(); });
$('pm-close').addEventListener('click', () => pm.close());

// ---------- the properties panel sits under the canvas; its top edge resizes it (the height is remembered)
try { const h = parseInt(localStorage.getItem('er.pnh'), 10); if (h >= 80 && h <= 2000) pn.style.setProperty('--pnh', h + 'px'); } catch { /* default height */ }
$('pn-split').addEventListener('pointerdown', ev => {
  ev.preventDefault(); const y0 = ev.clientY, h0 = pn.getBoundingClientRect().height;
  const move = e => { pn.style.setProperty('--pnh', Math.max(80, Math.min(innerHeight * 0.8, h0 + y0 - e.clientY)) + 'px'); };
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); try { localStorage.setItem('er.pnh', String(Math.round(pn.getBoundingClientRect().height))); } catch { /* not remembered */ } };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
});

try { const w = parseInt(localStorage.getItem('er.exw'), 10); if (w >= 160 && w <= 2000) $('explorer').style.setProperty('--exw', w + 'px'); } catch { /* default width */ }
$('ex-split').addEventListener('pointerdown', ev => { // the explorer's right edge resizes it (the width is remembered)
  ev.preventDefault(); const x0 = ev.clientX, w0 = $('explorer').getBoundingClientRect().width;
  const move = e => $('explorer').style.setProperty('--exw', Math.max(160, Math.min(innerWidth * 0.6, w0 + e.clientX - x0)) + 'px');
  const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); try { localStorage.setItem('er.exw', String(Math.round($('explorer').getBoundingClientRect().width))); } catch { /* not remembered */ } };
  addEventListener('pointermove', move); addEventListener('pointerup', up);
});

// ---------- Move tool (attrmove.js) ----------
let amove = null, mvSel = null; // amove: an attribute row being dragged ({src, e, drop, moved}); mvSel: the attribute row last clicked with the tool (Ctrl+C copies it)
let mvClip = null; // the attribute Ctrl+C took while the Move tool was armed
const mvView = () => (mode !== 'move' ? null : amove ? { src: amove.src, drop: amove.moved ? amove.drop : null } : mvSel ? { src: mvSel } : null);
function mvAt(ev) { // the entity (and the row of it) under the pointer
  const g = ev.target.closest && ev.target.closest('[data-e]'), e = g && ent(M, g.dataset.e), q = e && P(e); if (!q) return null;
  return { e, ...DG.rowAt(ctx(), e, world(ev).y - q.y) };
}
async function mvDrop(a, h, copy) { // a drop on empty canvas (h is null) does nothing
  if (!h) return;
  const no = AMV.refusal(M, ctx().detail, phys()); if (no) { draw(); return api.info({ message: no, warning: true }); } // a warning box with OK; nothing changes
  const r = AMV.drop(M, a.src, h.e.id, { copy, area: h.area, after: h.after }); if (r.error) return toast(r.error);
  mvSel = r.id; commit(); panel(); // (no commit key: two quick drops are two undo steps)
}
// ---------- canvas interaction ----------
onCanvas('pointerdown', ev => {
  const now = performance.now(), prev = lastDown; lastDown = { id: null, t: now };
  if (ev.button === 2) { ev.preventDefault(); const p = screen(ev); pan = { x: p.x, y: p.y, tx: V.tx, ty: V.ty, right: true, moved: false }; return; } // right-drag pans; a right-click that does not move opens the menu on release
  const vg = !mode && ev.button === 0 && ev.target.closest('[data-vr]'); // a verb phrase: drag it (Set Verb Position To Default puts it back)
  if (vg && relOf(vg.dataset.vr)) { const r = relOf(vg.dataset.vr), o = (r.vpos || {})[vg.dataset.vk] || { dx: 0, dy: 0 }; multi.clear(); sel = r.id; panel(); vdrag = { id: r.id, k: vg.dataset.vk, p0: world(ev), o0: o, moved: false }; return; }
  const rh = !mode && ev.button === 0 && ev.target.dataset && ev.target.dataset.rh && ent(M, sel); // a Resize handle of the selected entity
  if (rh) { const q = P(rh), z = sizeOf(rh); resz = { e: rh, k: ev.target.dataset.rh, p0: world(ev), b0: { x: q.x, y: q.y, w: z.w, h: z.h }, moved: false }; return; }
  const g = ev.target.closest('[data-e],[data-r],[data-v],[data-c],[data-cr],[data-sc],[data-vw]'), id = g && (g.dataset.e || g.dataset.r || g.dataset.v || g.dataset.c || g.dataset.cr || g.dataset.sc || g.dataset.vw);
  if (g && (g.dataset.e || g.dataset.v || g.dataset.sc || (g.dataset.r && !concept()))) lastDown = { id, t: now, x: ev.clientX, y: ev.clientY };
  if ((mode === 'ent' || mode === 'view') && !g) { ev.preventDefault(); placeAt(ev.clientX, ev.clientY, mode); return; }
  if (mode === 'rel' && g && g.dataset.c) { // a relationship between two concepts
    if (!pend) pend = id;
    else { const o = relOpts($('reltype').value), r = addCrel(M, pend, id, o.sub ? { card: '1:1', sub: o.sub } : { card: o.cd === 'zo' ? '1:1' : o.card }); pend = null; sel = r && r.id; commit(); panel(); } // the tool stays armed (right-click on the diagram or Select ends it)
    hint(); return;
  }
  if (mode === 'rel' && g && !concept() && (g.dataset.sc || g.dataset.v || g.dataset.e) && relClick(g, id, ev)) { hint(); return; }
  if (mode === 'rel' && g && g.dataset.e) {
    if (!pend) pend = id;
    else if (id === pend && relOpts($('reltype').value).ident) { /* an identifying recursive relationship is refused: nothing happens, no message */ }
    else { const p = pend; pend = null; createRel(p, id, relOpts($('reltype').value)); }
    hint(); return;
  }
  if (mode === 'move' && ev.button === 0 && g && g.dataset.e && !concept()) { const h = mvAt(ev); if (h && h.on) { ev.preventDefault(); mvSel = h.after; amove = { src: h.after, e: h.e.id, drop: null, moved: false }; panel(); draw(); return; } }
  const boxy = id => !!(ent(M, id) || viewOf(id) || conOf(M, id)), more = ev.shiftKey || ev.ctrlKey || ev.metaKey;
  if (mode === 'zoomi' && ev.button === 0) { ev.preventDefault(); izoom = { ...screen(ev), s: V.s, tx: V.tx, ty: V.ty }; return; }
  if (mode === 'pan' || ev.button === 1) { ev.preventDefault(); const p = screen(ev); pan = { x: p.x, y: p.y, tx: V.tx, ty: V.ty }; return; }
  if (g && more && boxy(id)) { // Shift or Ctrl + click adds an object to the selection, or takes it out
    if (!multi.size && sel && boxy(sel)) multi.add(sel);
    if (multi.has(id)) { multi.delete(id); if (sel === id) sel = [...multi][0] || null; } else { multi.add(id); sel = id; }
    if (multi.size < 2) multi.clear(); panel(); draw(); return;
  }
  if (g && multi.size > 1 && multi.has(id)) { /* a selected object of several: drag them all, keep the selection */ }
  else { multi.clear(); sel = id || null; panel(); draw(); }
  if (g && (g.dataset.e || g.dataset.r || g.dataset.v || g.dataset.sc) && ev.button === 0 && !more && prev.id === id && now - prev.t < 400 && Math.hypot(ev.clientX - prev.x, ev.clientY - prev.y) < 6) { lastDown = { id: null, t: 0 }; ev.preventDefault(); if (g.dataset.r) openRe(id); else if (g.dataset.sc) openSc(id); else if (g.dataset.v) openVe(id); else openEe(id); return; }
  if (g && g.dataset.r && ev.button === 0 && !more && !concept()) { const r = relOf(id), bi = ev.target.dataset && ev.target.dataset.bi; if (r && r.p !== r.c && DG.lineStyle(ctx(), r) === 'straight') bend = { id, bi: bi === undefined ? -1 : +bi, sx: ev.clientX, sy: ev.clientY, moved: false }; else if (r && r.p !== r.c && !r.sc) dock = { id, sx: ev.clientX, sy: ev.clientY, moved: false }; } // a drag on a straight line makes a bend (or moves one); on an elbowed line it re-docks it // a drag on a straight line makes a bend (or moves one)
  if (g && (g.dataset.e || g.dataset.v || g.dataset.c)) {
    const p = world(ev), list = (multi.size > 1 ? [...multi] : [id]).map(i => ent(M, i) || viewOf(i) || conOf(M, i)).filter(Boolean).map(e => { const q = P(e); return { e, dx: p.x - q.x, dy: p.y - q.y }; });
    drag = { list, moved: false };
  } else if (!g) { const p = world(ev); marquee = { x: p.x, y: p.y, sx: ev.clientX, sy: ev.clientY, add: more }; }
});
let izoom = null, marquee = null, bend = null, dock = null, vdrag = null, resz = null; // resz: an entity being resized by a handle ({e, k: which handle, p0, b0: its box when the drag began}); // dock: an elbowed line being dragged to another side; vdrag: a verb phrase being moved // bend: a relationship line being dragged ({id, bi: the bend moved (-1: not yet made), sx, sy})
const sizeOf = o => (conOf(M, o.id) ? { w: DG.cW(o), h: DG.cH(o) } : viewOf(o.id) ? { w: DG.vW(ctx(), o), h: DG.vH(ctx(), o) } : { w: DG.wOf(ctx(), o), h: DG.H(o, ctx()) });
function marqueeRect(show, ev) {
  let r = cv.querySelector('#mq'); if (!show) { if (r) r.remove(); return; }
  if (!r) { r = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); r.id = 'mq'; r.setAttribute('class', 'mq'); cv.appendChild(r); }
  const a = screen({ clientX: marquee.sx, clientY: marquee.sy }), b = screen(ev);
  r.setAttribute('x', Math.min(a.x, b.x)); r.setAttribute('y', Math.min(a.y, b.y)); r.setAttribute('width', Math.abs(a.x - b.x)); r.setAttribute('height', Math.abs(a.y - b.y));
}
function marqueeEnd(ev) { // everything the rectangle touches becomes the selection (Shift keeps what was selected)
  const p = world(ev), x0 = Math.min(marquee.x, p.x), x1 = Math.max(marquee.x, p.x), y0 = Math.min(marquee.y, p.y), y1 = Math.max(marquee.y, p.y), keep = marquee.add ? [...multi] : [];
  const objs = concept() ? DG.concepts(ctx()) : [...DG.entities(ctx()), ...DG.views(ctx())];
  const hit = objs.filter(o => { const q = P(o), z = sizeOf(o); return q && q.x < x1 && q.x + z.w > x0 && q.y < y1 && q.y + z.h > y0; }).map(o => o.id);
  const all = [...new Set([...keep, ...hit])]; multi.clear();
  if (all.length > 1) { all.forEach(i => multi.add(i)); sel = all[all.length - 1]; } else sel = all[0] || null;
  panel(); draw();
}
addEventListener('pointermove', ev => {
  if (mode === 'rel' && pend) { const g = ev.target.closest && ev.target.closest('[data-e]'); cv.style.cursor = g && g.dataset.e === pend && relOpts($('reltype').value).ident ? 'not-allowed' : ''; } // the forbidden cursor over the parent while the tool is Identifying
  if (resz) { // dragging a handle moves that edge (or corner); the box keeps a minimum size
    const p = world(ev), { b0, k } = resz, dx = p.x - resz.p0.x, dy = p.y - resz.p0.y, q = P(resz.e); if (!resz.moved && Math.hypot(dx, dy) < 3) return;
    let { x, y, w, h } = b0; if (k.includes('e')) w = b0.w + dx; if (k.includes('s')) h = b0.h + dy; if (k.includes('w')) { w = b0.w - dx; x = b0.x + dx; } if (k.includes('n')) { h = b0.h - dy; y = b0.y + dy; }
    w = Math.round(Math.min(4000, Math.max(40, w))); h = Math.round(Math.min(8000, Math.max(30, h))); if (k.includes('w')) x = b0.x + b0.w - w; if (k.includes('n')) y = b0.y + b0.h - h;
    resz.e.sz = { w, h }; q.x = Math.round(x); q.y = Math.round(y); resz.moved = true; draw(); return;
  }
  if (vdrag) { const p = world(ev), r = relOf(vdrag.id); if (!vdrag.moved && Math.hypot(p.x - vdrag.p0.x, p.y - vdrag.p0.y) < 3) return; r.vpos = { ...(r.vpos || {}), [vdrag.k]: { dx: Math.round(vdrag.o0.dx + p.x - vdrag.p0.x), dy: Math.round(vdrag.o0.dy + p.y - vdrag.p0.y) } }; vdrag.moved = true; draw(); return; }
  if (dock) {
    if (!dock.moved && Math.hypot(ev.clientX - dock.sx, ev.clientY - dock.sy) < 5) return;
    const r = relOf(dock.id), s = DG.dockSide(ctx(), r, world(ev)); if (s) r.dk = { s }; else delete r.dk; dock.moved = true; draw(); return;
  }
  if (bend) {
    if (!bend.moved && Math.hypot(ev.clientX - bend.sx, ev.clientY - bend.sy) < 5) return;
    const r = relOf(bend.id), p = world(ev), q = { x: Math.round(p.x), y: Math.round(p.y) };
    if (bend.bi < 0) { const at = DG.nearestSegment(ctx(), r, world({ clientX: bend.sx, clientY: bend.sy })); r.bd = [...(r.bd || [])]; r.bd.splice(at, 0, q); bend.bi = at; } else r.bd[bend.bi] = q;
    bend.moved = true; draw(); return;
  }
  if (amove) { const h = mvAt(ev), at = h ? { e: h.e.id, area: h.area, after: h.after, y: h.y } : null; amove.moved = true; amove.drop = at; cv.style.cursor = 'grabbing'; draw(); return; } // the line under the row it would land after
  if (drag) { const p = world(ev); for (const d of drag.list) { const q = P(d.e); q.x = snapv(p.x - d.dx); q.y = snapv(p.y - d.dy); moveObj(d.e); } drag.moved = true; }
  else if (izoom) { const s = Math.min(4, Math.max(0.1, izoom.s * Math.exp((izoom.y - screen(ev).y) / 150))); V.tx = izoom.x - (izoom.x - izoom.tx) * s / izoom.s; V.ty = izoom.y - (izoom.y - izoom.ty) * s / izoom.s; V.s = s; applyView(); }
  else if (pan) { const p = screen(ev); if (pan.right && !pan.moved && Math.hypot(p.x - pan.x, p.y - pan.y) < 4) return; pan.moved = true; V.tx = pan.tx + p.x - pan.x; V.ty = pan.ty + p.y - pan.y; applyView(); }
  else if (marquee && (Math.abs(ev.clientX - marquee.sx) > 3 || Math.abs(ev.clientY - marquee.sy) > 3)) marqueeRect(true, ev);
});
addEventListener('pointerup', ev => {
  if (amove) { const a = amove; amove = null; if (a.moved) mvDrop(a, mvAt(ev), ev.ctrlKey); hint(); }
  if (resz) { if (resz.moved) { commit('resize'); lastDown = { id: null, t: 0 }; } resz = null; }
  if (bend) { if (bend.moved) { commit('bend'); lastDown = { id: null, t: 0 }; } bend = null; }
  if (dock) { if (dock.moved) { commit('dock'); lastDown = { id: null, t: 0 }; } dock = null; }
  if (vdrag) { if (vdrag.moved) commit('verb'); vdrag = null; }
  if (drag && drag.moved) { commit('drag'); lastDown = { id: null, t: 0 }; } // a drag is not the first half of a double-click
  if (marquee) { const moved = !!cv.querySelector('#mq'); marqueeRect(false); if (moved) marqueeEnd(ev); marquee = null; }
  const menu = pan && pan.right && !pan.moved && ev.button === 2;
  drag = pan = izoom = null;
  if (menu) { if (mode && mode !== 'pan' && !ev.target.closest('[data-e],[data-r],[data-v],[data-c],[data-cr]')) { mode = pend = null; hint(); } else SH.canvasMenu(ev); } // a right-click on the empty diagram ends the armed tool instead of opening the menu
});
onCanvas('wheel', ev => { ev.preventDefault(); zoomAt(screen(ev), Math.exp(-ev.deltaY * 0.0015)); }, { passive: false });

// ---------- startup ----------
api.onCloseRequest(() => closeDocs(docs.slice(), true)); // the window is closing (Home > Exit, the close button) while a document has unsaved work
(async () => {
  if (document.readyState !== 'complete') await new Promise(r => addEventListener('load', r, { once: true })); // every script is loaded: the user's options (options-dialog.js) come before the first model is made
  const sp = await api.projectStartup(); await optsLoad();
  const recs = sp ? [] : await api.recoveryLoad(); // one per document that had unsaved work
  if (sp && !sp.error) { projectLoad(sp); toast(`Opened the project ${M.name || base(sp.dir)}.`, true); }
  else if (sp) { load(blank(), null); toast(sp.error); }
  else if (recs.length && (await ask('Restore unsaved work from your last session?', 'Restore', 'Discard'))) {
    curDoc.id = recs[0].id; load(recs[0].model, recs[0].path || null, true, recs[0].notes || []); // (each keeps its id: its recovery file is named by it)
    for (const r of recs.slice(1)) openDoc(r.model, r.path || null, true, r.notes || [], null, r.id);
    activate(docs[0], true);
  } else { api.recoveryClear({ all: true }); load(blank(), null); }
  recents(); applyView();
})();
