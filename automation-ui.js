// The macro parts of the page: the explorer's Macros tab (Macros > Sample Macros > folders > macros, and the right-click menu
// Add Macro..., Edit Macro..., Rename Macro, Delete Macro, Run Macro, Add/Remove to Shortcuts, Refresh), the Macro ribbon commands, and the questions a macro declares before it runs.
// A page script loaded after shell.js: it shares the macro dialog's state from app.js (macSaved, macRefresh, macPick, macRun, mac) and SH from shell.js.
// Also: folders of your own macros (Create/Rename/Delete Folder, Add Macro... into a folder), Manage Shortcuts (up to 10 macros, shown in the ribbon's Macro Shortcuts group = the "Main Menu" target).
// Folders, which macro sits in which folder and the shortcut list are per-profile page preferences (localStorage), like the macros themselves.
// Shortcut targets: Main Menu, Diagram Right Mouse and Entity Right Mouse work (the macro appears in the `Macros >` submenu of the canvas and entity right-click menus).
// Not built: the View / Relationship / Shape / SubjectArea Right Mouse targets (greyed with a tooltip), folders inside the built-in Sample Macros, event handlers.
function askInput(title, fields, o = {}) { // -> Promise of {key: value} (OK) or null (Cancel / Esc). A field is a text box, {type:'check'} or {type:'choice', choices}
  const d = $('ask'); $('ask-title').textContent = title;
  const one = (f, i) => (f.type === 'check' ? `<label class="chk"><input type="checkbox" data-ask="${esc(f.key)}" data-askt="check"${f.on ? ' checked' : ''}> ${esc(f.label)}</label>`
    : f.type === 'choice' ? `<fieldset><legend>${esc(f.label)}</legend>${f.choices.map((c, j) => `<label class="chk"><input type="radio" name="ask-${i}" data-ask="${esc(f.key)}" data-askt="choice" value="${esc(c)}" ${j === 0 ? 'checked' : ''}> ${esc(c)}</label>`).join('')}</fieldset>`
    : `<label>${esc(f.label)} <input data-ask="${esc(f.key)}" value="${esc(f.value || '')}" maxlength="200" autocomplete="off"></label>`);
  let open = false; const shut = () => { const c = open ? '</fieldset>' : ''; open = false; return c; };
  const body = fields.map((f, i) => (f.type === 'group' ? shut() + `<fieldset><legend>${esc(f.label)}</legend>` + ((open = true), '') : f.type === 'choice' ? shut() + one(f, i) : one(f, i))).join('') + shut();
  $('ask-fields').innerHTML = (o.text ? `<p>${esc(o.text)}</p>` : '') + body;
  $('ask-ok').textContent = o.ok || 'OK'; $('ask-cancel').textContent = o.cancel || 'Cancel';
  const read = () => { const out = {}; for (const i of d.querySelectorAll('[data-ask]')) { const t = i.dataset.askt; if (t === 'check') out[i.dataset.ask] = i.checked; else if (t === 'choice') { if (i.checked) out[i.dataset.ask] = i.value; } else out[i.dataset.ask] = i.value; } return out; };
  return new Promise(done => {
    const fin = ok => { d.onclose = null; done(ok ? read() : null); };
    d.returnValue = ''; d.onclose = () => fin(d.returnValue === 'ok'); $('ask-cancel').onclick = () => d.close('cancel'); d.showModal();
    const f = d.querySelector('[data-ask]'); if (f) f.focus();
  });
}
// The code to run: the questions in its `// @prompt` header lines are asked first (null = cancelled), and `inputs` and `context` are put in front of it.
async function macPrompted(code) {
  const ps = MACRO_PROMPTS(code), vals = {};
  if (ps.length) { const r = await askInput('Automation Script', ps); if (!r) return null; ps.filter(p => p.key).forEach(p => (vals[p.key] = r[p.key])); }
  const ids = [...new Set([...multi, ...(sel && ent(M, sel) ? [sel] : [])])].filter(id => ent(M, id));
  macAwaitView = true; // the run that follows may ask the page for something (macView below)
  return MACRO_HEADER(vals, { level: phys() ? 'physical' : 'logical', selection: { entities: ids }, submodel: curDg || '' }) + code;
}
// What a macro asked of the page with view({zoom, disp, select}): main.js cleaned it and keeps it until it is collected here, right after the run (macRun calls resetHistory once the model is in place).
// zoom: percent, about the middle of the diagram. disp: display options of the diagram on screen (a sub model keeps its own, the main diagram the viewer's). select: the entities to select, in that order.
let macAwaitView = false;
const macResetWas = resetHistory;
resetHistory = function () { macResetWas(); if (macAwaitView) { macAwaitView = false; api.macroView().then(macView, () => {}); } };
function macView(v) {
  v = v || {}; let ids = [...multi, ...(sel ? [sel] : [])];
  if (!Object.keys(v).length && ids.every(id => ent(M, id) || viewOf(id) || conOf(M, id))) return; // nothing asked, nothing stale: leave the page as it is
  if (Array.isArray(v.select)) ids = v.select;
  ids = [...new Set(ids)].filter(id => ent(M, id)); // an entity a macro deleted is not selected any more
  multi.clear(); if (ids.length > 1) ids.forEach(id => multi.add(id)); sel = ids[0] || null;
  if (v.disp && typeof v.disp === 'object') {
    const copy = { ...dispOf() }; let any = false;
    for (const [k, x] of Object.entries(v.disp)) if (Object.hasOwn(DISP, k) && typeof x === typeof DISP[k] && (typeof x !== 'number' || x > 0) && (!/^p?detail$/.test(k) || DISP_LEVELS.some(l => l[0] === x))) { copy[k] = x; any = true; }
    if (any) { const dg = dgObj(); if (dg) { dg.disp = copy; commit(); resetHistory(); } else dispRemember(copy); }
  }
  if (Number.isFinite(v.zoom) && v.zoom >= 10 && v.zoom <= 400) {
    const b = cv.getBoundingClientRect(), z = v.zoom / 100, wx = (b.width / 2 - V.tx) / V.s, wy = (b.height / 2 - V.ty) / V.s;
    V.s = z; V.tx = b.width / 2 - wx * z; V.ty = b.height / 2 - wy * z; applyView();
  }
  syncBar(); panel(); draw();
}
let macTreeLoaded = false;
const macOf = ref => (ref.startsWith('x:') ? MACRO_EXAMPLES[+ref.slice(2)] : macSaved.find(m => m.id === ref.slice(2)));
// ---- page preferences: {folders: ['A', 'A/B'], put: {macroId: 'A/B'}, sc: ['x:<sample name>' | 's:<id>']}. A folder name has no '/' (that is the path separator).
const MAC_LIVE = ['Diagram Right Mouse', 'Entity Right Mouse', 'Shape Right Mouse'], MAC_KIND = { 'Edit Entity…': 'Entity Right Mouse', 'Select': 'Diagram Right Mouse', 'Edit Shape…': 'Shape Right Mouse' }; // the context menu is recognised by its first item (shell.js)
const MACUI_MAX_SC = 10, MACUI_NAME = /^[^/\\\u0000-\u001f]{1,60}$/;
const macUiLoad = () => { let r = {}; try { r = JSON.parse(localStorage.getItem('er.macui') || '{}'); } catch { /* none saved */ }
  const ok = Array.isArray(r.folders) ? r.folders.filter(f => typeof f === 'string' && f.split('/').every(n => MACUI_NAME.test(n))) : [];
  return { folders: [...new Set(ok)].slice(0, 200), put: r.put && typeof r.put === 'object' ? Object.fromEntries(Object.entries(r.put).filter(([k, v]) => typeof v === 'string' && ok.includes(v))) : {}, sc: Array.isArray(r.sc) ? r.sc.filter(x => typeof x === 'string').slice(0, MACUI_MAX_SC) : [],
  tg: Object.fromEntries(MAC_LIVE.map(t => [t, r.tg && Array.isArray(r.tg[t]) ? r.tg[t].filter(x => typeof x === 'string').slice(0, MACUI_MAX_SC) : []])) }; };
let macUi = macUiLoad(), macPending = null; // macPending: the folder a new macro will be saved into (Add Macro... on a folder)
const macUiSave = () => { try { localStorage.setItem('er.macui', JSON.stringify(macUi)); } catch { /* not remembered */ } };
const macFolderOf = id => macUi.put[id] || '';
const macKids = path => macUi.folders.filter(f => (path ? f.startsWith(path + '/') && !f.slice(path.length + 1).includes('/') : !f.includes('/'))).sort((a, b) => a.localeCompare(b));
const macSampleIndex = ref => (ref.startsWith('n:') ? MACRO_EXAMPLES.findIndex(e => e.name === ref.slice(2)) : -1);
const macRefOfShortcut = sc => (sc.startsWith('n:') ? (macSampleIndex(sc) >= 0 ? 'x:' + macSampleIndex(sc) : '') : macSaved.some(m => m.id === sc.slice(2)) ? sc : '');
const macShortcutKey = ref => (ref.startsWith('x:') ? 'n:' + MACRO_EXAMPLES[+ref.slice(2)].name : ref);
// my macros hold on to their folder through macRefresh (the save handler sets macId first, then refreshes)
const macRefreshWas = macRefresh;
macRefresh = async function (select) { const r = await macRefreshWas(select); if (macPending !== null && macId && macSaved.some(m => m.id === macId)) { if (macPending) macUi.put[macId] = macPending; macPending = null; macUiSave(); SH.exRender(); } macShortcutBar(); return r; };
function macShortcutBar() { // the ribbon group "Macro Shortcuts"
  const g = document.querySelector('#bar [data-g="team.shortcuts"]'); if (!g) return;
  g.querySelector('.rgb').innerHTML = macUi.sc.map(macRefOfShortcut).filter(Boolean).map(ref => `<div class="rcol big"><button type="button" class="rb big" data-macsc="${esc(ref)}" title="Run ${esc(macOf(ref).name)}" aria-label="${esc(macOf(ref).name)}"><svg class="ic"><use href="#i-macro"/></svg><span class="lb">${esc(macOf(ref).name)}</span></button></div>`).join('');
}
$('bar').addEventListener('click', ev => { const b = ev.target.closest('[data-macsc]'); if (b) macEdit(b.dataset.macsc, true); });
function macroTreeHtml() {
  if (!macTreeLoaded) { macTreeLoaded = true; macRefresh().then(() => SH.exRender()); }
  const row = (ref, name, pad) => `<div class="ex-row" data-macrow="${esc(ref)}" role="treeitem" tabindex="0" style="padding-left:${pad}px" title="Double-click to edit; right-click for the menu"><span class="tw"></span>${esc(name)}</div>`;
  const fold = (path, name, pad) => `<div class="ex-h" data-macfold="${esc(path)}" style="padding-left:${pad}px">${esc(name)}</div>`;
  const mine = (path, pad) => macSaved.filter(m => macFolderOf(m.id) === path).map(m => row('s:' + m.id, m.name, pad)).join('');
  const user = (path, pad) => macKids(path).map(f => fold(f, f.split('/').pop(), pad) + user(f, pad + 10) + mine(f, pad + 14)).join('');
  return `<div class="ex-root" data-macfold="" ><b>Automation Scripts</b></div>` + user('', 8)
    + fold('@samples', 'Sample Automation Scripts', 8) + MACRO_FOLDERS.map(f => fold('@samples/' + f, f, 18) + MACRO_EXAMPLES.map((e, i) => (e.folder === f ? row('x:' + i, e.name, 32) : '')).join('')).join('')
    + (macSaved.some(m => !macFolderOf(m.id)) ? `<div class="ex-h" style="padding-left:8px">My automation scripts</div>${mine('', 22)}` : '');
}
async function macEdit(ref, run) { // the same dialog as Team > Automation Scripts, with this macro picked
  await macRefresh(); if (!mac.open) { $('mac-err').textContent = ''; $('mac-log').textContent = ''; mac.showModal(); }
  if (ref) { $('mac-list').value = ref; macPick(); }
  if (run) await macRun();
}
// ---- folder menus: ROOT: Create Folder, Add Macro..., | Refresh. FOLDER (also Sample Macros): Create Folder, Rename Folder, Delete Folder, Add Macro..., | Refresh.
const macAddMacro = path => { macPending = path && !path.startsWith('@') ? path : ''; macEdit(); $('mac-new').click(); };
async function macFolderMenuRun(kind, path) {
  const built = path.startsWith('@'), base = built ? '' : path;
  if (kind === 'create') { const r = await askInput('Create Folder', [{ key: 'n', label: 'Folder name' }]); if (!r) return; const n = r.n.trim(), full = base ? base + '/' + n : n;
    if (!MACUI_NAME.test(n)) return toast('A folder name is up to 60 characters and has no / or control characters.'); if (macUi.folders.includes(full)) return toast('That folder already exists.'); if (macUi.folders.length >= 200) return toast('At most 200 folders.');
    macUi.folders.push(full); }
  else if (kind === 'rename') { const old = path, cur = old.split('/').pop(), r = await askInput('Rename Folder', [{ key: 'n', label: 'Folder name', value: cur }]); if (!r) return; const n = r.n.trim(), full = old.includes('/') ? old.replace(/[^/]*$/, n) : n;
    if (!MACUI_NAME.test(n)) return toast('A folder name is up to 60 characters and has no / or control characters.'); if (full !== old && macUi.folders.includes(full)) return toast('That folder already exists.');
    const mv = f => (f === old ? full : f.startsWith(old + '/') ? full + f.slice(old.length) : f); macUi.folders = macUi.folders.map(mv); for (const k of Object.keys(macUi.put)) macUi.put[k] = mv(macUi.put[k]); }
  else if (kind === 'delete') {
    if (!(await askInput('Delete Folder', [], { text: 'Deleting a folder will cause the subfolders and automation scripts inside that folder to be deleted. Do you want to continue?', ok: 'Yes', cancel: 'No' }))) return;
    const inside = f => f === path || f.startsWith(path + '/');
    for (const [id, f] of Object.entries(macUi.put)) if (inside(f)) { await api.macroDelete({ id }); delete macUi.put[id]; }
    macUi.folders = macUi.folders.filter(f => !inside(f)); macUi.sc = macUi.sc.filter(x => macRefOfShortcut(x)); }
  macUiSave(); await macRefresh(); SH.exRender();
}
function macFolderMenu(path) {
  const root = path === '', built = path.startsWith('@');
  return [
    { label: 'Create Folder', run: () => macFolderMenuRun('create', path) },
    ...(root ? [] : [{ label: 'Rename Folder', disabled: () => built, title: built ? 'The sample folders are built in' : '', run: () => macFolderMenuRun('rename', path) }, { label: 'Delete Folder', disabled: () => built, title: built ? 'The sample folders are built in' : '', run: () => macFolderMenuRun('delete', path) }]),
    { label: 'Add Automation Script...', run: () => macAddMacro(path) },
    { sep: 1 },
    { label: 'Refresh', run: async () => { await macRefresh(); SH.exRender(); } },
  ];
}
// ---- Add/Remove to Shortcuts: the seven targets; only Main Menu (the ribbon group Macro Shortcuts) exists here
const MAC_TARGETS = ['Main Menu', 'Diagram Right Mouse', 'Entity Right Mouse', 'View Right Mouse', 'Relationship Right Mouse', 'Shape Right Mouse', 'SubjectArea Right Mouse'];
function macToggleShortcut(ref, target = 'Main Menu') {
  const k = macShortcutKey(ref), list = target === 'Main Menu' ? macUi.sc : macUi.tg[target], i = list.indexOf(k);
  if (i >= 0) list.splice(i, 1); else if (list.length >= MACUI_MAX_SC) return toast('You can only select up to 10 automation scripts.'); else list.push(k);
  macUiSave(); macShortcutBar();
}
// The `Macros >` item of the canvas and entity right-click menus (shell.js calls SH.menuHook on every context menu): the macros chosen for that target.
// The menu's own `Macros >` item (shell.js macrosSub) gets the chosen macros first, then a separator, then its own entries; nothing changes while no macro is chosen.
SH.menuHook = items => {
  const t = items[0] && MAC_KIND[items[0].label], refs = t ? macUi.tg[t].map(macRefOfShortcut).filter(Boolean) : []; if (!refs.length) return items;
  const chosen = refs.map(ref => ({ label: macOf(ref).name, run: () => macEdit(ref, true) }));
  return items.map(x => { if (x.label !== 'Automation Scripts' || !x.sub) return x; const rest = x.sub.filter(s => !s.ph && !chosen.some(c => c.label === s.label)); return { ...x, sub: rest.length ? [...chosen, { sep: 1 }, ...rest] : chosen }; }); // (a shape's menu holds only its chosen scripts, or a grey "(No shortcuts selected)")
};
function macroMenu(ref) {
  const m = ref && macOf(ref), mine = ref && ref.startsWith('s:'), on = m && macUi.sc.includes(macShortcutKey(ref));
  return [
    { label: 'Add Automation Script…', run: () => { macEdit(); $('mac-new').click(); } },
    { label: 'Edit Automation Script…', run: () => macEdit(ref), disabled: () => !m },
    { label: 'Rename Automation Script', disabled: () => !mine, run: async () => { const r = await askInput('Rename Automation Script', [{ key: 'n', label: 'Name', value: m.name }]); if (!r || !r.n.trim()) return; const x = await api.macroSave({ id: m.id, name: r.n, code: m.code }); if (x.error) toast(x.error); else { await macRefresh(); SH.exRender(); } } },
    { label: 'Delete Automation Script', disabled: () => !mine, run: async () => { if (!(await askInput('Delete Automation Script', [], { text: `Are you sure you want to delete the automation script ${m.name}?`, ok: 'Yes', cancel: 'No' }))) return; await api.macroDelete({ id: m.id }); await macRefresh(); SH.exRender(); } },
    { label: 'Run Automation Script', run: () => macEdit(ref, true), disabled: () => !m },
    { label: 'Add/Remove to Shortcuts', disabled: () => !m, sub: MAC_TARGETS.map((t, i) => (i === 0 ? { label: t, checked: () => !!on, run: () => macToggleShortcut(ref) } : MAC_LIVE.includes(t) ? { label: t, checked: () => macUi.tg[t].includes(macShortcutKey(ref)), run: () => macToggleShortcut(ref, t) } : { label: t, disabled: () => true, title: 'Not available: what this target does is not specified' })) },
    { sep: 1 },
    { label: 'Refresh', run: async () => { await macRefresh(); SH.exRender(); } },
  ];
}
// ---- Manage Shortcuts (Macro ribbon > Add > Manage Shortcuts): Available Macros tree | > < | Selected Macros, up to ten
let macSc = null; // the working list of shortcut keys while the dialog is open
document.body.insertAdjacentHTML('beforeend', `<dialog id="macsc" class="wide"><h3>Manage Shortcuts</h3><fieldset><legend>Select Automation Scripts</legend><p>NOTE: You can only select up to 10 automation scripts.</p>
  <div class="mac-cols"><div><b>Available Automation Scripts:</b><div id="macsc-avail" class="rw-tree" role="tree"></div></div><div class="macsc-mid"><button type="button" id="macsc-add" aria-label="Add the automation script to the selected automation scripts">&gt;</button><button type="button" id="macsc-del" aria-label="Remove the automation script from the selected automation scripts">&lt;</button></div>
  <div><b>Selected Automation Scripts:</b><select id="macsc-sel" size="10" aria-label="Selected Automation Scripts"></select></div></div></fieldset><p id="macsc-err" class="chk-error" role="alert"></p>
  <menu><button type="button" id="macsc-ok">OK</button><button type="button" id="macsc-cancel">Cancel</button><button type="button" id="macsc-help">Help</button></menu></dialog>`);
function macScRender(pick) {
  const leaf = (ref, name, pad) => `<div class="ex-row" data-macscav="${esc(ref)}" tabindex="0" style="padding-left:${pad}px;${pick === ref ? 'background:#cde;' : ''}">${esc(name)}</div>`;
  $('macsc-avail').innerHTML = `<div class="ex-h">Automation Scripts</div>` + MACRO_FOLDERS.map(f => `<div class="ex-h" style="padding-left:12px">Sample Automation Scripts &gt; ${esc(f)}</div>` + MACRO_EXAMPLES.map((e, i) => (e.folder === f ? leaf('x:' + i, e.name, 26) : '')).join('')).join('')
    + macKids('').map(f => `<div class="ex-h" style="padding-left:12px">${esc(f)}</div>${macSaved.filter(m => macFolderOf(m.id) === f).map(m => leaf('s:' + m.id, m.name, 26)).join('')}`).join('') + macSaved.filter(m => !macFolderOf(m.id)).map(m => leaf('s:' + m.id, m.name, 12)).join('');
  $('macsc-sel').innerHTML = macSc.map(macRefOfShortcut).filter(Boolean).map(ref => `<option value="${esc(macShortcutKey(ref))}">${esc(macOf(ref).name)}</option>`).join('');
}
let macScPick = '';
$('macsc-avail').addEventListener('click', ev => { const r = ev.target.closest('[data-macscav]'); if (r) { macScPick = r.dataset.macscav; macScRender(macScPick); } });
$('macsc-add').addEventListener('click', () => { const k = macScPick && macShortcutKey(macScPick); $('macsc-err').textContent = ''; if (!k || macSc.includes(k)) return; if (macSc.length >= MACUI_MAX_SC) { $('macsc-err').textContent = 'You can only select up to 10 automation scripts.'; return; } macSc.push(k); macScRender(macScPick); });
$('macsc-del').addEventListener('click', () => { const v = $('macsc-sel').value; $('macsc-err').textContent = ''; if (v) { macSc = macSc.filter(x => x !== v); macScRender(macScPick); } });
$('macsc-ok').addEventListener('click', () => { macUi.sc = macSc.filter(x => macRefOfShortcut(x)); macUiSave(); macShortcutBar(); $('macsc').close(); });
$('macsc-cancel').addEventListener('click', () => $('macsc').close());
$('macsc-help').addEventListener('click', () => openHelp('macros'));
$('mac-help').addEventListener('click', () => openHelp('macros')); // the macro editor has Close and Help; it is a JavaScript editor
async function macManageShortcuts() { await macRefresh(); macSc = macUi.sc.filter(x => macRefOfShortcut(x)); macScPick = ''; $('macsc-err').textContent = ''; macScRender(''); $('macsc').showModal(); }

$('explorer').addEventListener('dblclick', ev => { const r = ev.target.closest('[data-macrow]'); if (r) macEdit(r.dataset.macrow); });
$('explorer').addEventListener('contextmenu', ev => {
  if (SH.X.tab !== 'macros') return; const r = ev.target.closest('[data-macrow]'), f = ev.target.closest('[data-macfold]'); if (!r && !f && !ev.target.closest('.ex-body')) return;
  ev.preventDefault(); SH.contextMenu(r ? macroMenu(r.dataset.macrow) : f ? macFolderMenu(f.dataset.macfold) : macroMenu(null), ev.clientX, ev.clientY);
});
$('explorer').addEventListener('click', ev => { const r = ev.target.closest('[data-macrow]'); if (r) { $('explorer').querySelectorAll('[data-macrow].on').forEach(x => x.classList.remove('on')); r.classList.add('on'); } });
Object.assign(CMDS, { macroShortcuts: () => macManageShortcuts(), macroNew: () => { macEdit(); $('mac-new').click(); } });
macShortcutBar();
