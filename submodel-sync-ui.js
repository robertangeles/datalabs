// Sync Submodels wizard and Apply To Submodel(s) (the engine is submodel-sync.js). A page script loaded after submodel-editor.js (it shares M, cur, sel, multi,
// commit, snap, restoreM, validate, resetHistory, askUndoable ...).
// Wizard: an undo-clearing question first, then 1 target, 2 target main model, 3 Update Options (remembered between runs), 4 Creates / Updates / Deletions with Select All / Unselect All; Finish is on page 4 and applies at once.
// The target kinds are "another model of this file" (the logical model and the independent physical models: a derived physical model has no submodels of its own) and "a model file" (picked like Compare
// and Merge does, written back with a backup after a question); the version-control target and Quick Launch are listed greyed; Finish stays grey until something is ticked.
// Apply To Submodel(s): a dialog with Place New Objects Near Existing Objects and a tick list of the Main Model and every submodel; OK adds the selected objects to the ticked submodels. The Main Model row does nothing
// (it holds everything), "near" puts a new member beside the rightmost existing one, and a relationship adds its two ends.
const SST = { // every label of this feature, in one place
  undo: 'Syncing submodels cannot be undone, and it clears the undo history. Continue?', title: 'Sync Submodels',
  p1: 'Choose the model whose submodels you want to add, update or delete.', local: 'Local Model', file: 'Model in another model file', repo: 'Model in a file under version control',
  quick: 'Quick Launch', quickUse: 'Use saved Quick Launch settings.', settingsOnly: 'Settings Only', settingsObjects: 'Settings and Objects', unavailable: '(not available yet)',
  none: 'This file has no other model that holds its own submodels: make a physical model independent first (Database > Make Independent).',
  p2: 'Choose the main model that receives the submodels.', p3: 'New submodels bring all of their settings. These options apply to submodels that already exist on the target and need updating.', upd: 'Update Options',
  memNote: '(Objects that are not in the target main model are left out.)',
  p4: 'Choose the submodels of this model to add to or update in the target. They are grouped by what happens to them on the target main model.', creates: 'Creates', updates: 'Updates', deletions: 'Deletions', main: 'Main Model',
  all: 'Select All', unall: 'Unselect All', back: 'Back', next: 'Next', finish: 'Finish', cancel: 'Cancel', help: 'Help', saveQ: f => `Do you want to save the changes to ${f}?`,
  as: 'Apply To Submodel(s)', asText: 'The selected object(s) will be added to the submodels ticked below.', near: 'Place New Objects Near Existing Objects', ok: 'OK',
};
let ssOpts = new Set(SUBSYNC.OPTIONS.map(o => o[0])); // the Update Options, remembered between runs (all ticked at first use)
let ss = null; // {page, kind, file, models, pick, plan, sel: {creates, updates, deletions}}
document.body.insertAdjacentHTML('beforeend', `<dialog id="ss" class="wide"><h3>${SST.title}</h3><div id="ss-body"></div><p id="ss-err" class="err" role="alert"></p>
  <menu><button type="button" id="ss-cancel">${SST.cancel}</button><button type="button" id="ss-help">${SST.help}</button><button type="button" id="ss-back">${SST.back}</button><button type="button" id="ss-next">${SST.next}</button><button type="button" id="ss-finish">${SST.finish}</button></menu></dialog>
  <dialog id="as" class="wide"><h3>${SST.as}</h3><p>${SST.asText}</p><label class="chk"><input type="checkbox" id="as-near"> ${SST.near}</label><div id="as-list" class="as-list"></div>
  <p id="as-err" class="err" role="alert"></p><menu><button type="button" id="as-all">${SST.all}</button><button type="button" id="as-none">${SST.unall}</button><button type="button" id="as-ok">${SST.ok}</button><button type="button" id="as-cancel">${SST.cancel}</button><button type="button" id="as-help">${SST.help}</button></menu></dialog>`);
const ssFrom = () => ({ e: M.e, views: M.views || [], diagrams: M.diagrams || [] }); // the submodels on screen are the source
const ssRoot = () => rootOf(M);
const ssSkip = () => (isMounted(M) ? mountedId(M) : null); // the independent physical model on screen (the logical model is not offered while it is the one on screen)
const ssSide = () => { const m = ss.models[ss.pick]; return SUBSYNC.sideOf(ss.kind === 'file' ? ss.file.model : ssRoot(), m.entry); };
function ssNewPlan() {
  ss.plan = SUBSYNC.plan(ssFrom(), ssSide()); ss.sel = { creates: new Set(), updates: new Set(), deletions: new Set() };
}
async function ssOpen() {
  if (concept()) return toast('Submodels of the conceptual level are not synchronized.');
  if (!(await askUndoable(SST.undo, 'subsync'))) return;
  ss = { page: 1, kind: 'local', file: null, models: [], pick: 0, plan: null, sel: null }; $('ss-err').textContent = ''; ssRender(); $('ss').showModal();
}
function ssRender() {
  const pg = ss.page, radio = (v, label, dis) => `<label class="chk"><input type="radio" name="ss-kind" value="${v}" ${ss.kind === v ? 'checked' : ''} ${dis ? 'disabled' : ''}> ${label}${dis ? ` <span class="hint">${SST.unavailable}</span>` : ''}</label>`;
  $('ss-body').innerHTML = pg === 1 ? `<p>${SST.p1}</p>${radio('local', SST.local)}${radio('file', SST.file)}${radio('repo', SST.repo, true)}
      <fieldset disabled><legend>${SST.quick}</legend><label class="chk"><input type="checkbox"> ${SST.quickUse}</label><label class="chk"><input type="radio" name="ss-ql"> ${SST.settingsOnly}</label><label class="chk"><input type="radio" name="ss-ql" checked> ${SST.settingsObjects}</label></fieldset>`
    : pg === 2 ? `<p>${SST.p2}</p><ul class="cw-models">${ss.models.map((m, i) => `<li><label class="chk"><input type="radio" name="ss-model" value="${i}" ${ss.pick === i ? 'checked' : ''}> ${esc(m.n)}</label></li>`).join('')}</ul>`
    : pg === 3 ? `<p>${SST.p3}</p><fieldset><legend>${SST.upd}</legend>${SUBSYNC.OPTIONS.map(([k, l]) => `<label class="chk"><input type="checkbox" data-so="${k}" ${ssOpts.has(k) ? 'checked' : ''}> ${l}${k === 'mem' ? ` <span class="hint">${SST.memNote}</span>` : ''}</label>`).join('')}</fieldset>`
    : ssTree();
  $('ss-back').disabled = pg === 1; $('ss-next').disabled = pg === 4; $('ss-finish').disabled = pg !== 4 || !ssTicked();
}
const ssTicked = () => !!(ss.sel && (ss.sel.creates.size || ss.sel.updates.size || ss.sel.deletions.size));
function ssTree() {
  const P = ss.plan, box = (set, id, label) => `<li><label class="chk"><input type="checkbox" data-ss="${set}:${esc(id)}" ${ss.sel[set].has(id) ? 'checked' : ''}> ${esc(label)}</label></li>`;
  return `<p>${SST.p4}</p><ul class="ss-tree"><li><b>${SST.creates}</b><ul>${P.creates.map(d => box('creates', d.id, d.n)).join('')}</ul></li>
    <li><b>${SST.updates}</b><ul>${box('updates', 'main', SST.main)}${P.updates.map(u => box('updates', u.from.id, u.from.n)).join('')}</ul></li>
    <li><b>${SST.deletions}</b><ul>${P.deletions.map(d => box('deletions', d.id, d.n)).join('')}</ul></li></ul><button type="button" id="ss-all">${SST.all}</button> <button type="button" id="ss-none">${SST.unall}</button>`;
}
$('ss-body').addEventListener('change', ev => {
  const t = ev.target;
  if (t.name === 'ss-kind') ss.kind = t.value; else if (t.name === 'ss-model') ss.pick = +t.value;
  else if (t.dataset.so) { if (t.checked) ssOpts.add(t.dataset.so); else ssOpts.delete(t.dataset.so); }
  else if (t.dataset.ss) { const [set, id] = t.dataset.ss.split(':'); if (t.checked) ss.sel[set].add(id); else ss.sel[set].delete(id); $('ss-finish').disabled = !ssTicked(); }
});
$('ss-body').addEventListener('click', ev => {
  const all = ev.target.id === 'ss-all', none = ev.target.id === 'ss-none'; if (!all && !none) return;
  const P = ss.plan, ids = { creates: P.creates.map(d => d.id), updates: ['main', ...P.updates.map(u => u.from.id)], deletions: P.deletions.map(d => d.id) };
  for (const k of Object.keys(ids)) ss.sel[k] = new Set(all ? ids[k] : []);
  ssRender();
});
$('ss-cancel').addEventListener('click', () => $('ss').close());
$('ss').addEventListener('cancel', () => { ss = null; });
$('ss-help').addEventListener('click', () => openHelp('subjects'));
$('ss-back').addEventListener('click', () => { if (ss.page > 1) { ss.page--; $('ss-err').textContent = ''; ssRender(); } });
$('ss-next').addEventListener('click', async () => {
  $('ss-err').textContent = '';
  if (ss.page === 1) {
    if (ss.kind === 'file') {
      const r = await api.pickModel(); if (!r) return; if (r.error) return ($('ss-err').textContent = r.error);
      const bad = validate(r.model); if (bad) return ($('ss-err').textContent = `That model file is not valid: ${bad}`); // a file from outside: nothing of it is used before it passes the model's own checks
      ss.file = r; ss.models = SUBSYNC.candidates(r.model, '-');
    } else ss.models = SUBSYNC.candidates(ssRoot(), ssSkip());
    ss.pick = 0; if (!ss.models.length) return ($('ss-err').textContent = SST.none);
  } else if (ss.page === 3) ssNewPlan();
  ss.page++; ssRender();
});
$('ss-finish').addEventListener('click', async () => {
  const o = Object.fromEntries(SUBSYNC.OPTIONS.map(([k]) => [k, ssOpts.has(k)])), side = ssSide(), file = ss.kind === 'file', before = snap();
  if (file && !(await ask(SST.saveQ(ss.file.path), 'Yes', 'No'))) return;
  const r = SUBSYNC.apply(ssFrom(), side, ss.sel, o);
  side.put(); const bad = validate(file ? ss.file.model : ssRoot());
  if (bad) { restoreM(before); return ($('ss-err').textContent = 'The result would not be a valid model (' + bad + '); nothing was changed.'); }
  if (file) { const w = await api.mergeWrite({ path: ss.file.path, model: ss.file.model, backup: true, open: cur || '' }); if (w.error) return ($('ss-err').textContent = w.error); }
  $('ss').close(); ss = null;
  if (!file) { commit('subsync'); resetHistory(); refresh(); panel(); draw(); } // not undoable: the history starts again here
  toast(`Submodels created: ${r.created}, updated: ${r.updated}, deleted: ${r.deleted}.${r.skipped ? ` ${r.skipped} member(s) are not in the target and were left out.` : ''}`, true);
});

// ---- Apply To Submodel(s)
const asObjects = () => { const out = new Set(); for (const id of [...multi, ...(sel ? [sel] : [])]) { const r = relOf(id); if (r) { out.add(r.p); out.add(r.c); } else if (ent(M, id) || (M.views || []).some(v => v.id === id)) out.add(id); } return [...out]; };
// A drawing object (shape, text or title block; a line brings its two ends) belongs to one diagram here: Apply To Submodel(s) puts a copy in each ticked submodel, unless one that looks the same is already there.
const asDraw = () => { const all = M.draw || [], out = new Set(); for (const id of [...multi, ...(sel ? [sel] : [])]) { const o = all.find(x => x.id === id); if (!o) continue; out.add(o.id); if (o.k === 'line') { out.add(o.a); out.add(o.b); } } return all.filter(o => out.has(o.id) && ['shape', 'text', 'title', 'line'].includes(o.k)); };
const asSame = (a, b) => a.k === b.k && a.x === b.x && a.y === b.y && (a.t || a.n || '') === (b.t || b.n || '') && (a.lv || '') === (b.lv || '');
function asCopyDraw(dgId) { // -> how many copies were made in submodel dgId
  const src = asDraw(), map = new Map(), made = []; let n = 0;
  for (const o of src.filter(x => x.k !== 'line')) {
    const have = (M.draw || []).find(x => x.dg === dgId && asSame(x, o)); if (have) { map.set(o.id, have.id); continue; }
    const c = JSON.parse(JSON.stringify(o)); c.id = uid(); c.dg = dgId; M.draw.push(c); map.set(o.id, c.id); n++;
  }
  for (const o of src.filter(x => x.k === 'line')) if (map.has(o.a) && map.has(o.b) && !(M.draw || []).some(x => x.dg === dgId && x.k === 'line' && x.a === map.get(o.a) && x.b === map.get(o.b))) { const c = JSON.parse(JSON.stringify(o)); c.id = uid(); c.dg = dgId; c.a = map.get(o.a); c.b = map.get(o.b); M.draw.push(c); n++; }
  return n;
}
function asOpen() {
  if (concept() || !(asObjects().length || asDraw().length)) return toast('Select entities, views, relationships or drawing objects first.');
  $('as-err').textContent = ''; $('as-near').checked = false;
  $('as-list').innerHTML = `<label class="chk"><input type="checkbox" data-as="" disabled> ${SST.main}</label>` + submodelTree(M, undefined).map(({ d, depth }) => `<label class="chk" style="margin-left:${depth * 16}px"><input type="checkbox" data-as="${esc(d.id)}"> ${esc(d.n)}</label>`).join('');
  $('as').showModal();
}
const asSet = on => $('as-list').querySelectorAll('[data-as]:not(:disabled)').forEach(c => { c.checked = on; });
$('as-all').addEventListener('click', () => asSet(true)); $('as-none').addEventListener('click', () => asSet(false));
$('as-cancel').addEventListener('click', () => $('as').close()); $('as-help').addEventListener('click', () => openHelp('subjects'));
$('as-ok').addEventListener('click', () => {
  const ids = asObjects(), picked = [...$('as-list').querySelectorAll('[data-as]:checked')].map(c => c.dataset.as);
  if (!picked.length) return ($('as-err').textContent = 'Tick at least one submodel.');
  const near = $('as-near').checked; let added = 0;
  for (const dg of submodelTree(M, undefined).map(x => x.d).filter(d => picked.includes(d.id))) { // parents first
    const par = dg.par && M.diagrams.find(x => x.id === dg.par), scope = par ? new Set(par.objs.map(o => o.id)) : null, have = new Set(dg.objs.map(o => o.id));
    const add = ids.filter(i => !have.has(i) && (!scope || scope.has(i)));
    if (!add.length) continue;
    const right = near && dg.objs.length ? dg.objs.reduce((a, o) => (o.x > a.x ? o : a)) : null;
    setSubmodelMembers(M, dg.id, [...dg.objs.map(o => o.id), ...add]);
    if (right) add.forEach((i, k) => { const o = dg.objs.find(x => x.id === i); o.x = right.x + 280; o.y = right.y + 160 * k; }); // beside the rightmost member
    added += add.length;
  }
  for (const id of picked.filter(Boolean)) if (M.diagrams.some(d => d.id === id)) added += asCopyDraw(id);
  $('as').close(); commit('apply'); panel(); draw(); toast(added ? `Added ${added} object(s) to the submodels.` : 'Everything was already in the ticked submodels.', true);
});
Object.assign(CMDS, { subSync: ssOpen, applyToSubmodels: asOpen });
