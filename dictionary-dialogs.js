// Data Dictionary panel and its editors, Naming Standards Template editor, Apply Naming Convention and Model Options (page script, loaded after entityeditor.js: it shares app.js's globals
// and entityeditor.js's getP/setP/clone1). The behaviour is in dictionary.js and namingstd.js; this file is only the dialogs. Every editor edits a COPY of the model (ddS.M); OK validates the copy
// and replaces the model with it as one undo step, Cancel throws it away.
const dd = $('dd');
let ddS = null, ddSel = '', ddSelSel = null; // ddSelSel: the diagram selection when the dictionary row was picked (a different one means the row is no longer what the person last picked)
const ddPick = v => { ddSel = v; ddSelSel = typeof sel === 'undefined' ? null : sel; };
const ddK = DDO.KIND, ddDict = () => ddS.M, ddO = () => ddS.o;
const ddOpenKeys = new Set(), ddHit = (q, s) => !q || String(s).toLowerCase().includes(q);

// ---- the tree (explorer > Data Dictionary)
function ddTree(q) {
  const row = (k, id, label, hint, depth, o = {}) => `<div class="ex-row dd${ddSel === k + ':' + id ? ' on' : ''}" data-dd="${k}:${esc(id)}" ${o.drag ? 'draggable="true"' : ''} role="treeitem" tabindex="0" style="padding-left:${6 + depth * 14}px"><span class="tw"></span>${esc(label)}${hint ? ` <span class="hint">${esc(hint)}</span>` : ''}</div>`;
  const node = (key, label, depth, n) => `<div class="ex-row dd node${ddSel === 'node:' + key ? ' on' : ''}" data-ddn="${key}" role="treeitem" tabindex="0" style="padding-left:${6 + depth * 14}px"><span class="tw">${ddOpenKeys.has(key) ? '▸' : '▾'}</span><b>${esc(label)}</b>${n !== undefined ? ` <span class="hint">${n}</span>` : ''}</div>`;
  const L = k => DDO.list(M, k), open = key => !ddOpenKeys.has(key);
  const flat = (key, label, kind, hint) => node(key, label, 1, L(kind).length) + (open(key) ? L(kind).filter(o => ddHit(q, o.n)).map(o => row(kind, o.id, o.n, hint ? hint(o) : '', 2)).join('') : '');
  const walk = (d, dep) => [row('domain', d.id, d.n, d.t, dep, { drag: 1 }), ...L('domain').filter(c => c.par === d.id).flatMap(c => walk(c, dep + 1))]; // (flatMap passes an index as its 2nd argument: the depth is given explicitly)
  const domRows = (fo, depth) => L('domain').filter(d => (d.fo || '') === (fo || '') && !d.par).flatMap(d => walk(d, depth));
  const folders = (par, depth) => L('folder').filter(f => (f.par || '') === (par || '')).map(f => row('folder', f.id, f.n, '', depth) + folders(f.id, depth + 1) + domRows(f.id, depth + 1).join('')).join('');
  const byN = (a, b) => (a.n.toLowerCase() < b.n.toLowerCase() ? -1 : a.n.toLowerCase() > b.n.toLowerCase() ? 1 : 0), ord = (tk, l) => (tk === 'sectype' ? [...l].sort(byN) : l); // the security types and their properties are listed alphabetically
  const typed = (key, label, tk, ik, hint) => node(key, label, 1, L(ik).length) + (open(key) ? ord(tk, L(tk)).map(t => row(tk, t.id, t.n, '', 2) + ord(tk, L(ik)).filter(a => a.ty === t.id && ddHit(q, a.n)).map(a => row(ik, a.id, a.n, hint(a), 3)).join('')).join('') : '');
  const logic = ['Reusable Triggers', 'Reusable Procedures'].map(n => row('logic', n, n, '', 2) + (open(n) ? ['Oracle', 'SQL Server', 'Sybase', 'IBM DB2'].map(p => row('logic', n + p, p, '', 3)).join('') : '')).join('') + row('logic', 'Libraries', 'Libraries', '', 2);
  if (!open('main')) return `<div class="ex-root"><b>Data Dictionary</b> <span class="hint">defined once, used everywhere</span></div>${node('main', 'Main', 0)}`; // Main collapsed: its nine folders are hidden
  return `<div class="ex-root"><b>Data Dictionary</b> <span class="hint">defined once, used everywhere</span></div>${node('main', 'Main', 0)}`
    + typed('attachments', 'Custom Properties', 'atype', 'att', a => DDO.ATT_KINDS.find(x => x[0] === a.vt)[1])
    + typed('security', 'Security Classification Information', 'sectype', 'secprop', () => '')
    + flat('defaults', 'Default Values', 'default', o => o.x) + flat('rules', 'Validation Rules', 'rule', o => o.x) + flat('refvals', 'Allowed Values', 'refval') + flat('nsts', 'Naming Conventions', 'nst') + flat('udts', 'User Datatypes', 'udt', o => o.t)
    + node('domains', 'Domains', 1, L('domain').length) + (open('domains') ? folders('', 2) + domRows('', 2).join('') : '')
    + node('logic', 'Reusable Procedural Logic', 1) + (open('logic') ? logic : '');
}
const ddNodeCount = key => (key === 'attachments' ? DDO.list(M, 'atype').length : key === 'security' ? DDO.list(M, 'sectype').length : key === 'domains' ? DDO.list(M, 'domain').length + DDO.list(M, 'folder').length : DDO.list(M, ddNew[key]).length);
const ddNew = { defaults: 'default', rules: 'rule', refvals: 'refval', nsts: 'nst', udts: 'udt', domains: 'domain', attachments: 'atype', security: 'sectype' };
const ddNewLabel = { default: 'New Default Value ...', rule: 'New Validation Rule ...', refval: 'New Allowed Value ...', nst: 'New Naming Convention ...', udt: 'New UserDatatype ...', domain: 'New Domain ...', atype: 'New Custom Property Type ...', sectype: 'New Security Type...', folder: 'New Domain Folder ...' };
function ddMenu(k, id) { // the context menus
  const word = { default: 'Default Value', rule: 'Validation Rule', refval: 'Allowed Value', udt: 'User Datatype', nst: 'Naming Convention', domain: 'Domain', folder: 'Domain Folder', atype: 'Custom Property Type', att: 'Custom Property', sectype: 'Security Type', secprop: 'Security Property' }[k];
  if (k === 'node') {
    // The Expand / Collapse Folder item follows the open state: Main collapses itself and then offers Expand Folder; a folder with nothing in it is greyed.
    const toggle = (key, count) => ({ label: !ddOpenKeys.has(key) && count ? 'Collapse Folder' : 'Expand Folder', disabled: () => !count, run: () => { if (ddOpenKeys.has(key)) ddOpenKeys.delete(key); else ddOpenKeys.add(key); SH.exRender(); } });
    if (id === 'main') return [ddPasteItem('node', id), toggle('main', 1)];
    const kind = ddNew[id], expand = toggle(id, id === 'logic' ? 1 : ddNodeCount(id)); // greyed when the node is empty
    if (id === 'logic') return [ddNoNew('New Dictionary Object ...'), ddPasteItem('node', id), expand];
    if (!kind) return [expand];
    return [{ label: ddNewLabel[kind], run: () => ddEdit(kind) }, ...(kind === 'domain' ? [{ label: ddNewLabel.folder, run: () => ddEdit('folder') }] : []), ...(kind === 'sectype' ? [{ label: 'Generate Default Security Information', run: ddGenSecurity }] : []), ddPasteItem('node', id), expand]; // the Reference Values item reads `New ...`
  }
  if (k === 'logic') { // the Reusable Procedural Logic folders: their templates are BASIC macros, which this application does not have, so the New items are greyed
    const grp = id === 'Reusable Triggers' || id === 'Reusable Procedures', open = !ddOpenKeys.has(id), t = id.startsWith('Reusable Triggers') ? 'New Trigger ...' : id.startsWith('Reusable Procedures') ? 'New Procedure ...' : 'New Library ...'; // (New Procedure ...: not seen, by analogy)
    return [ddNoNew(grp ? 'New Dictionary Object ...' : t), ddPasteItem('logic', id), { label: grp && open ? 'Collapse Folder' : 'Expand Folder', disabled: () => !grp, run: () => { if (open) ddOpenKeys.add(id); else ddOpenKeys.delete(id); SH.exRender(); } }];
  }
  const o = DDO.find(M, k, id), mk = { att: () => ddEdit('att', null, { ty: o.ty }), secprop: () => ddEdit('secprop', null, { ty: o.ty }) };
  const items = [];
  if (k === 'atype') items.push({ label: 'New Custom Property ...', run: () => ddEdit('att', null, { ty: id }) }); else if (k === 'sectype') items.push({ label: 'New Security Property...', run: () => ddEdit('secprop', null, { ty: id }) });
  else items.push({ label: ddNewLabel[k] || `New ${word} ...`, run: mk[k] || (() => ddEdit(k, null, k === 'att' || k === 'secprop' ? { ty: o.ty } : {})) });
  if (k === 'folder') items.unshift({ label: ddNewLabel.domain, run: () => ddEdit('domain', null, { fo: id }) }); // a folder's menu starts with New Domain ...
  items.push({ label: k === 'sectype' ? `Edit ${word}...` : `Edit ${word} ...`, run: () => ddEdit(k, id) }, { label: k === 'folder' ? 'Delete Domain Folder ...' : `Delete ${word}(s)`, run: () => ddDelete(k, id) }); // (the wording of those two menus)
  items.push({ sep: 1 }, { label: 'Copy Dictionary Object(s)', run: () => { ddClip = { kind: k, id }; } }, ddPasteItem(k, id), { sep: 1 }); // every object and folder; what a kind can be pasted on is in DDO.pasteTarget
  items.push({ label: `View ${word} Bindings`, ...(k === 'folder' || k === 'sectype' ? { disabled: () => true } : { run: () => ddViewBindings(k, id) }) }); // greyed on a folder and a security type
  if (ddCommentKinds.includes(k)) items.push({ label: 'Comments...', key: 'Alt+C', run: () => ddComments(k, id) });
  return items;
}
// ---- Comments... (Alt+C) on a dictionary object: the entity's Comments dialog (#cm, entityeditor.js) with the list kept in the object's `cmt` (an array of text, like e.cmt). On Default, Domain and,
// in the menus, on Domain Folder and Security Type; the other kinds do not have it. The dialog's list shows text only (author and time per comment, as the entity's), and its OK reaches here through
// a second listener because entityeditor.js's own OK saves only an entity (cmId must be null so that it saves nothing).
const ddCommentKinds = ['default', 'domain', 'folder', 'sectype'];
let ddCm = null;
function ddComments(k, id) {
  const o = DDO.find(M, k, id); if (!o) return;
  cmId = null; cmL = [...(o.cmt || [])]; cmBase = JSON.stringify(cmL.map(cmObj)); cmSel = -1; ddCm = { k, id }; $('cm-t').textContent = `Comments - ${o.n}`; $('cm-text').value = ''; cmRender(); cmDlg.showModal(); $('cm-text').focus();
}
$('cm-ok').addEventListener('click', () => {
  const t = ddCm; ddCm = null; if (!t) return; const o = DDO.find(M, t.k, t.id); if (!o || JSON.stringify((o.cmt || []).map(cmObj)) === JSON.stringify(cmL)) return;
  const M2 = cloneM(), x = DDO.find(M2, t.k, t.id); if (cmL.length) x.cmt = [...cmL]; else delete x.cmt;
  const bad = validate(M2); if (bad) return toast(bad); M = M2; commit(); SH.exRender();
});
cmDlg.addEventListener('close', () => { if (!cmDlg.open) ddCm = null; }); // (Cancel, and Esc: the close event can arrive after the dialog was opened again)
// Picking something else clears the dictionary row: a click on the diagram or on a model row of the explorer (the keyboard way is the ddSelSel check below)
document.addEventListener('pointerdown', ev => { if (!ddSel || !ev.target.closest) return; if (ev.target.closest('#cv')) { ddPick(''); SH.exRender(); } else if (ev.target.closest('#explorer [data-sel]')) ddPick(''); }, true);
document.addEventListener('keydown', ev => { // Alt+C with a dictionary object selected in the explorer (shell.js handles it for a diagram selection)
  if (!ev.altKey || ev.ctrlKey || ev.shiftKey || ev.key.toLowerCase() !== 'c' || document.querySelector('dialog[open]')) return;
  const r = $('explorer').querySelector('.ex-row.dd.on[data-dd]'); if (!r || ddSelSel !== sel) return; /* a dictionary row picked before the diagram selection changed is stale: Alt+C then belongs to the diagram object (shell.js) */ const [k, id] = r.dataset.dd.split(/:(.*)/s);
  if (ddCommentKinds.includes(k)) { ev.preventDefault(); ev.stopPropagation(); ddComments(k, id); }
}, true);

// ---- View ... Bindings: nothing bound = a message; otherwise a read-only tree ("These objects are bound to X1. Change a binding on the Binding Information tab of the object's editor.",
// Logical > Customer > Customer Id). // Attributes are listed under their entity, in "Logical"; the other classes are listed under their class name, and the Terms Override line of a domain is not built.
function ddViewBindings(k, id) {
  const o = DDO.find(M, k, id); if (!o) return; const bound = DDO.bindingsOf(M, k, id);
  if (!bound.length) { api.info({ message: `${o.n} is not bound to any objects in this diagram.` }); return; } // nothing bound is an information box with OK, not a dialog
  const d = g4Dialog('ddvb', 'View Bindings'), b = d.querySelector('.g4-body');
  const li = (t, kids = '') => `<li>${esc(t)}${kids ? `<ul>${kids}</ul>` : ''}</li>`, owner = new Map(M.e.flatMap(e => e.a.map(a => [a.id, [e, a]])));
  const ents = M.e.filter(e => bound.some(x => (x.cls === 'entity' && x.id === e.id) || (x.cls === 'attr' && (owner.get(x.id) || [])[0] === e))), others = [...new Set(bound.filter(x => !['attr', 'entity'].includes(x.cls)).map(x => x.cls))];
  b.innerHTML = `<p>These objects are bound to ${esc(o.n)}. Change a binding on the Binding Information tab of the object's editor.</p><div class="ddvb"><ul>${[
    ents.length ? li('Logical', ents.map(e => li(e.n, bound.filter(x => x.cls === 'attr' && (owner.get(x.id) || [])[0] === e).map(x => li(owner.get(x.id)[1].n)).join(''))).join('')) : '',
    ...others.map(c => li(DDO.CLASS_LABEL[c] || c, bound.filter(x => x.cls === c).map(x => li(x.label)).join('')))].join('')}</ul></div>`;
  const m = d.querySelector('menu'); m.innerHTML = '<button type="button" id="ddvb-close">Close</button><button type="button" id="ddvb-help">Help</button>';
  $('ddvb-close').onclick = () => d.close(); $('ddvb-help').onclick = () => { if (typeof openHelp === 'function') openHelp('domains'); }; d.querySelector('p.chk-error').textContent = ''; d.showModal();
}
// Copy / Paste Dictionary Object(s): the rules are in DDO.paste. The clipboard holds the copied object's kind and id.
let ddClip = null;
const ddNoNew = label => ({ label, disabled: () => true, title: 'Not built: reusable procedural logic is written as BASIC templates, which this application does not have.' });
const ddPasteItem = (tk, tid) => ({ label: 'Paste Dictionary Object(s)', disabled: () => !DDO.pasteTarget(M, ddClip, tk, tid), run: () => ddPaste(tk, tid) });
function ddPaste(tk, tid) {
  const M2 = cloneM(); let c; try { c = DDO.paste(M2, ddClip, tk, tid); } catch (e) { return toast(e.message); }
  const bad = validate(M2); if (bad) return toast(bad);
  M = M2; commit(); SH.exRender(); toast(`Pasted ${c.n}.`, true);
}
async function ddDelete(k, id) {
  const o = DDO.find(M, k, id); if (!o) return;
  const q = k === 'folder' ? 'Delete the selected domain folders? The domains and folders inside them are deleted too, and their bindings to columns are removed.' : 'Delete the selected objects? Their bindings to columns are removed.';
  if (!(await ask(q, 'Yes', 'No'))) return;
  DDO.del(M, k, id); ddPick(''); commit(); panel(); draw(); SH.exRender();
}
function ddGenSecurity() { const M2 = cloneM(), n = DDO.genSecurity(M2); const bad = validate(M2); if (bad) return toast(bad); M = M2; commit(); SH.exRender(); toast(n ? `Generated ${n} security object(s).` : 'The default security information is already there.', true); }
const exEl = $('explorer');
exEl.addEventListener('click', ev => {
  const n = ev.target.closest('[data-ddn]'), r = ev.target.closest('[data-dd]');
  if (n) { const k = n.dataset.ddn; if (ev.target.closest('.tw')) { ddOpenKeys.has(k) ? ddOpenKeys.delete(k) : ddOpenKeys.add(k); } ddPick('node:' + k); SH.exRender(); } else if (r && ddSel !== r.dataset.dd) { ddPick(r.dataset.dd); SH.exRender(); } // (no redraw for the row that is already selected: replacing it under the 2nd click of a double-click loses the dblclick event)
});
exEl.addEventListener('dblclick', ev => { const r = ev.target.closest('[data-dd]'); if (!r) return; const [k, id] = r.dataset.dd.split(/:(.*)/s); if (ddK[k]) ddEdit(k, id); });
exEl.addEventListener('contextmenu', ev => {
  const n = ev.target.closest('[data-ddn]'), r = ev.target.closest('[data-dd]'); if (!n && !r) return;
  const [k, id] = n ? ['node', n.dataset.ddn] : r.dataset.dd.split(/:(.*)/s), items = ddMenu(k, id); ev.preventDefault(); if (!items) return;
  ddPick(n ? 'node:' + id : r.dataset.dd); SH.contextMenu(items, ev.clientX, ev.clientY);
});
// Drag a domain onto a folder (moves it there) or onto another domain (it becomes its subdomain); dropping on "Domains" takes it out again. (help [DOM])
// Domain Drag and Drop (Options > Data Dictionary): 'warn' asks first, 'quiet' does not, 'disallow' ignores the drop. The Options dialog is not part of this file: the choice is the page
// option `dd.drag` (options-store.js; the "Do not display this dialog again." box sets it to "Don't display").
const ddDragMode = () => ({ w: 'warn', n: 'quiet', d: 'disallow' })[OPTS.cur['dd.drag']];
let ddDrag = null;
exEl.addEventListener('dragstart', ev => { const r = ev.target.closest('[data-dd^="domain:"]'); if (r) { ddDrag = r.dataset.dd.slice(7); ev.dataTransfer.setData('text/plain', ddDrag); } });
exEl.addEventListener('dragend', () => { ddDrag = null; }); // (the drop handlers run first)
exEl.addEventListener('dragover', ev => { if (ddDrag && ev.target.closest('[data-dd^="domain:"],[data-dd^="folder:"],[data-ddn=domains]')) ev.preventDefault(); });
exEl.addEventListener('drop', async ev => {
  const t = ev.target.closest('[data-dd^="domain:"],[data-dd^="folder:"],[data-ddn=domains]'); if (!ddDrag || !t) return; ev.preventDefault();
  const [k, id] = t.dataset.dd ? t.dataset.dd.split(/:(.*)/s) : ['domains', ''], M2 = cloneM(), src = ddDrag, mode = ddDragMode(); if (mode === 'disallow') return;
  try { DDO.moveDomain(M2, src, k === 'domain' ? { par: id, fo: (DDO.find(M2, 'domain', id) || {}).fo || '' } : { par: '', fo: k === 'folder' ? id : '' }); } catch (e) { return toast(e.message); }
  if (mode === 'warn' && k !== 'domains') { // the question and its "do not display again" box
    const r = await askInput('Move Domains', [{ key: 'again', type: 'check', label: 'Do not display this dialog again.' }], { text: `Move the selected domains under domain '${(DDO.find(M, k, id) || {}).n || ''}'?`, ok: 'Yes', cancel: 'No' });
    if (!r) return; if (r.again) await optsSet({ 'dd.drag': 'n' });
  }
  const bad = validate(M2); if (bad) return toast(bad); M = M2; ddDrag = null; commit(); SH.exRender();
});
// Drag a domain onto an entity in the diagram: a new attribute bound to the domain (DDO.attrFromDomain).
{ const stage = $('stage');
  stage.addEventListener('dragover', ev => { if (ddDrag && ev.target.closest && ev.target.closest('[data-e]')) ev.preventDefault(); });
  stage.addEventListener('drop', ev => {
    const g = ddDrag && ev.target.closest && ev.target.closest('[data-e]'); if (!g) return; ev.preventDefault();
    const M2 = cloneM(); try { DDO.attrFromDomain(M2, g.dataset.e, ddDrag, OPTS.cur['dd.migrate']); } catch (e) { return toast(e.message); }
    const bad = validate(M2); if (bad) return toast(bad.replace(/^unsafe SQL: /, '')); M = M2; ddDrag = null; commit(); panel(); draw();
  });
}

// ---- the editor host
const TABS = {
  domain: ['Datatype', 'Default Value', 'Validation Rule/Constraint', 'Allowed Values', 'Naming Standards', 'Definition', 'Note', 'Override Controls', 'Custom Property Bindings', 'Binding Information'],
  default: ['Default Value', 'Custom Property Bindings', 'Binding Information'], rule: ['Validation Rule Value', 'Custom Property Bindings', 'Binding Information'],
  refval: ['Allowed Value', 'Definition', 'Custom Property Bindings', 'Binding Information'], udt: ['UDT', 'Custom Property Bindings', 'Binding Information'],
  atype: ['Name', 'Custom Property Type Usage'], att: ['Name', 'Value', 'Binding Information'], sectype: ['Name'], secprop: ['Name', 'Value', 'Binding Information'], folder: ['Name'],
  nst: ['Name', 'Logical', 'Physical', 'Mapping', 'Custom Property Bindings', 'Binding Information'], nsu: ['Options', 'Output'], mo: ['General Options', 'Name Handling'],
};
const TITLE = { domain: 'Domain Editor', default: 'Default Value Editor', rule: 'Validation Rule Editor', refval: 'Allowed Value Editor', udt: 'User Datatype Editor', atype: 'Custom Property Type Editor', att: 'Custom Property Editor', sectype: 'Security Type Editor', secprop: 'Security Property Editor', folder: 'New Domain Folder', nst: 'Naming Convention Editor', nsu: 'Apply Naming Convention', mo: 'Model Options' }; // the logical model's dialog is titled `Logical Model Options`
function ddEdit(kind, id, pre = {}, tab) {
  const M2 = cloneM(); let o;
  if (kind === 'nsu' || kind === 'mo') o = {};
  else if (id) o = DDO.find(M2, kind, id);
  else { // a new object: NO default name: the editor opens empty and OK waits for the names
    o = { id: uid(), n: '', ...({ domain: { an: '', cn: '', t: 'CHAR(10)' }, rule: { x: '@var ' }, refval: { k: 'range' }, udt: { t: '', nn: true }, atype: { use: [...DDO.USAGE] }, att: { vt: 'text' }, secprop: { vt: 'text' }, nst: NSTD.newTemplate() }[kind] || {}), ...pre };
    if (kind === 'default') o.x = ''; (M2[ddK[kind].list] = M2[ddK[kind].list] || []).push(o);
  }
  if (!o) return;
  if (kind === 'nsu') { nsuQM = 'load'; nsq.reset(); }
  ddS = { kind, id: o.id, M: M2, o, isNew: !id, tab: tab === 'bind' ? 'Binding Information' : TABS[kind][0], bp: {}, cls: null, only: false, pre: kind === 'nsu' ? { tpl: '', src: 'physical', dst: 'logical', ticked: new Set(), ran: false, rows: [] } : null, sub: 'abbr' };
  if (kind === 'mo') ddS.o = { nh: { ...NSTD.handling(M2) }, nst: (M2.nameHandling || {}).nst || '', len: (M2.opt || {}).entNameLen, notation: M2.notation || 'ie', prefix: (M2.opt || {}).rolePrefix || '', fkSync: (M2.opt || {}).fkSync || 'partial', cs: (M2.opt || {}).caseShift || '', ...moDefaults(M2), ...(phys() ? {} : { ao: attrOrder(M2), pk: (M2.opt || {}).pkSeq || 'auto', contain: !(M2.opt || {}).noContain }) }; // ao: the Attribute Order, a setting of the logical model only
  ddS.base = JSON.stringify(ddS.M); $('dd-err').textContent = ''; ddRender(); dd.showModal();
}
const dfv = p => getP(ddO(), p);
const dIn = (p, label, o = {}) => `<label>${label}</label><input data-d="${p}" value="${esc(dfv(p) ?? '')}" ${o.ph ? `placeholder="${esc(o.ph)}"` : ''} ${o.list ? `list="${o.list}"` : ''} ${o.off ? 'disabled' : ''} ${o.ty ? `data-ty="${o.ty}"` : ''}>`;
const dTa = (p, label, o = {}) => `<label>${label}</label><textarea data-d="${p}" ${o.off ? 'disabled' : ''} ${o.cls ? `class="${o.cls}"` : ''}>${esc(dfv(p) ?? '')}</textarea>`;
const dChk = (p, label, o = {}) => `<label class="chk"><input type="checkbox" data-d="${p}" ${o.inv ? 'data-inv="1"' : ''} ${(o.inv ? dfv(p) !== false : dfv(p)) ? 'checked' : ''} ${o.off ? 'disabled' : ''}> ${label}</label>`;
const dSel = (p, label, opts, o = {}) => `<label>${label}</label><select data-d="${p}" ${o.off ? 'disabled' : ''} ${o.rr ? 'data-rr="1"' : ''}>${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(dfv(p) ?? '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const dRadio = (p, opts, o = {}) => opts.map(([v, t]) => `<label class="chk"><input type="radio" name="r-${p}" data-d="${p}" data-rv="${esc(v)}" ${(dfv(p) ?? o.def) === v ? 'checked' : ''} ${o.rr ? 'data-rr="1"' : ''}> ${esc(t)}</label>`).join(' ');
const NONE = '[NONE]', dictOpts = (kind, M0 = M) => [['', NONE], ...DDO.list(M0, kind).map(x => [x.id, x.n])];
// split / join a datatype around its width and scale (format-aware, no new representation: the model keeps the text)
const typeSplit = t => { const m = /^\s*([^(]*?)\s*(?:\(\s*(\d+)\s*(?:,\s*(\d+)\s*)?\))?\s*$/.exec(t || ''); return m ? { base: m[1], w: m[2] || '', s: m[3] || '' } : { base: t || '', w: '', s: '' }; };
const typeJoin = (b, w, s) => b + (w !== '' ? `(${w}${s !== '' ? ',' + s : ''})` : '');

function ddHead() {
  const k = ddS.kind, o = ddO();
  if (k === 'domain') return `<div class="two">${dIn('n', 'Domain Name')}${dIn('an', 'Attribute Name', { off: o._sync })}${dIn('cn', 'Column Name', { off: o._sync })}</div><div class="flags">${dChk('rp', 'Receive Parent Modifications', { inv: 1 })}${dChk('_sync', 'Synchronize Domain and Attribute/Column')}${dChk('_nul', 'Apply nullability to all bound columns')}</div><p class="hint">Properties you have not changed follow changes made to the parent domain.</p>`;
  if (['default', 'rule', 'refval', 'udt'].includes(k)) return dIn('n', { default: 'Default Value', rule: 'Validation Rule Name:', refval: 'Allowed Value Name', udt: 'Datatype Name' }[k]);
  return '';
}
function ddRender() {
  const k = ddS.kind, T = ddS.tab, tabs = TABS[k];
  $('dd-title').textContent = k === 'domain' && !ddS.isNew ? 'Edit Domain' : (k === 'mo' && !phys() ? 'Logical Model Options' : TITLE[k]) + (k === 'nsu' || k === 'mo' ? '' : ddS.isNew ? '' : ': ' + (ddO().n || '')); // an existing domain's caption is 'Edit Domain'
  $('dd-head').innerHTML = ddHead();
  $('dd-tabs').innerHTML = tabs.length > 1 ? tabs.map(t => `<button type="button" role="tab" data-dt="${esc(t)}" class="${T === t ? 'on' : ''}" aria-selected="${T === t}">${esc(t)}</button>`).join('') : '';
  $('dd-body').innerHTML = (REND[k] || (() => ''))(T);
  ddOkState();
}
function ddOkState() { // OK stays off until the names are typed
  const k = ddS.kind, o = ddO(); let ok = true;
  if (k !== 'nsu' && k !== 'mo') ok = ['n', ...(k === 'domain' ? ['an', 'cn'] : [])].every(f => String(o[f] || '').trim());
  $('dd-ok').disabled = !ok;
}
$('dd-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-dt]'); if (b) { ddS.tab = b.dataset.dt; ddRender(); } });
// Cancel: the Domain Editor asks "Ignore changes?" once something was changed, Apply Naming Convention "Are you sure you want to cancel?". The other editors close without asking.
async function ddCancel() {
  const k = ddS.kind, ask1 = k === 'nsu' ? 'Are you sure you want to cancel?' : k === 'domain' && JSON.stringify(ddS.M) !== ddS.base ? 'Ignore changes?' : '';
  if (ask1 && !(await ask(ask1, 'Yes', 'No', ask1 === 'Ignore changes?'))) return; dd.close(); // (Ignore changes? has No as its default button)
}
$('dd-cancel').addEventListener('click', ddCancel);
dd.addEventListener('cancel', ev => { if (ddS && (ddS.kind === 'nsu' || ddS.kind === 'domain')) { ev.preventDefault(); ddCancel(); } }); // Esc

// ---- Attachment Bindings / Security Information: the two-pane bind control (Available | ▸ ◂ | bound grid) over x.ab (attachments) or x.sv (security values)
const bpField = kind => (kind === 'att' ? 'ab' : 'sv');
function bpHtml(kind, x, st, cls, M0 = M) {
  const sec = kind === 'secprop', tk = sec ? 'sectype' : 'atype', f = bpField(kind), mine = x[f] || [];
  const avail = DDO.list(M0, tk).map(t => ({ t, items: DDO.list(M0, kind).filter(a => a.ty === t.id && !mine.some(i => i.id === a.id) && (sec || !cls || DDO.classesOf(M0, 'att', a.id).includes(cls))) })).filter(g => g.items.length); // a bound property leaves the Available tree
  const tree = (avail.length ? '<li class="hint">Main</li>' : '') + avail.map(g => `<li class="hint" style="padding-left:9px">${esc(g.t.n)}</li>${g.items.map(a => `<li data-bp="sel:${esc(a.id)}" class="${st.sel === a.id ? 'on' : ''}" style="padding-left:27px">${esc(a.n)}</li>`).join('')}`).join('') || `<li class="hint">${sec ? 'No security properties: right-click Security Classification Information > Generate Default Security Information.' : 'No custom properties defined in the Data Dictionary.'}</li>`;
  const rows = mine.map(i => { const a = DDO.find(M0, kind, i.id); if (!a) return ''; const ty = DDO.find(M0, tk, a.ty), v = DDO.valueOf(M0, kind, i);
    return `<tr data-bp="row:${esc(i.id)}" class="${st.row === i.id ? 'on' : ''}"><td>${esc(a.n)}</td><td>${bpValue(a, i, v)}</td>${sec ? '' : `<td>${esc(DDO.ATT_KINDS.find(z => z[0] === a.vt)[1])}</td>`}<td>Main</td><td>${esc(ty ? ty.n : '')}</td></tr>`; }).join('');
  return `<div class="bp"><div><b>${sec ? 'Available Security Properties' : 'Available Custom Properties'}</b><ul class="plist">${tree}</ul></div><div class="bp-mid"><button type="button" data-bp="add" title="Bind" aria-label="Bind">&#9658;</button><button type="button" data-bp="del" title="Unbind" aria-label="Unbind">&#9668;</button></div>
    <div><table><tr><th>${sec ? 'Property' : 'Custom Property'}</th><th>Value</th>${sec ? '' : '<th>Data Type</th>'}<th>Dictionary</th><th>Type</th></tr>${rows || `<tr><td colspan="${sec ? 4 : 5}" class="hint">Nothing is bound.</td></tr>`}</table></div></div>`;
}
const bpValue = (a, i, v) => (a.vt === 'bool' ? `<select data-bpv="${esc(i.id)}">${['', 'true', 'false'].map(o => `<option value="${o}" ${v === o ? 'selected' : ''}>${o ? o[0].toUpperCase() + o.slice(1) : 'None'}</option>`).join('')}</select>`
  : a.vt === 'list' ? `<select data-bpv="${esc(i.id)}">${(a.opts || []).map(o => `<option ${v === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
  : `<input data-bpv="${esc(i.id)}" type="${{ date: 'date', num: 'number', time: 'time' }[a.vt] || 'text'}" ${a.vt === 'time' ? 'step="1"' : ''} value="${esc(v)}">`);
// returns true when the event was a bind-control event (the caller re-renders)
function bpEvent(ev, kind, x, st, cls, M0 = M) {
  const f = bpField(kind), t = ev.target;
  if (ev.type === 'click') {
    const b = t.closest('[data-bp]'); if (!b) return false; const [a, id] = b.dataset.bp.split(':');
    if (a === 'sel') st.sel = id; else if (a === 'row') st.row = id;
    else if (a === 'add' && st.sel && !(x[f] || []).some(i => i.id === st.sel)) x[f] = [...(x[f] || []), { id: st.sel }]; // the value starts as the attachment's own
    else if (a === 'del' && st.row) { x[f] = (x[f] || []).filter(i => i.id !== st.row); if (!x[f].length) delete x[f]; st.row = null; }
    return true;
  }
  if (t.dataset.bpv !== undefined) { const i = (x[f] || []).find(z => z.id === t.dataset.bpv); if (i) i.v = t.value; return 'quiet'; }
  return false;
}
function bpWire(bodyId, getTarget, rerender) { // one pair of listeners per host dialog body
  const body = $(bodyId), h = ev => { const tg = getTarget(); if (!tg) return; const r = bpEvent(ev, tg.kind, tg.x, tg.st, tg.cls); if (r === true) rerender(); };
  body.addEventListener('click', h); body.addEventListener('input', h);
}

// ---- Binding Information: Object Class List, objects with tick boxes, Show only currently bound objects, Select All / Unselect All
function bindInfo(kind) {
  const M0 = ddS.M, classes = DDO.classesOf(M0, kind, ddS.id);
  if (!classes.length) return '<p class="hint">Nothing can be bound to this.</p>';
  const cls = ddS.cls && classes.includes(ddS.cls) ? ddS.cls : classes[0], hs = DDO.holdersOf(M0, kind, ddS.id, cls).filter(h => !ddS.only || h.bound);
  return `<div class="two-pane"><div><b>Object Class List</b><ul class="plist">${classes.map(c => `<li data-bi="cls:${c}" class="${c === cls ? 'on' : ''}">${esc(DDO.CLASS_LABEL[c] || c)}</li>`).join('')}</ul></div>
    <div><b>Object</b><label class="chk"><input type="checkbox" data-bi="only" ${ddS.only ? 'checked' : ''}> Show only currently bound objects</label> <button type="button" data-bi="all">Select All</button> <button type="button" data-bi="none">Unselect All</button>
    <div class="flags bi">${hs.map(h => `<label><input type="checkbox" data-bio="${esc(h.id)}" ${h.bound ? 'checked' : ''}> ${esc(h.label)}</label>`).join('') || '<span class="hint">None.</span>'}</div></div></div>`;
}
function bindEvent(ev, kind) {
  const t = ev.target, M0 = ddS.M, classes = DDO.classesOf(M0, kind, ddS.id), cls = ddS.cls && classes.includes(ddS.cls) ? ddS.cls : classes[0];
  if (ev.type === 'click') {
    const b = t.closest('[data-bi]'); if (!b) return false; const a = b.dataset.bi;
    if (a.startsWith('cls:')) ddS.cls = a.slice(4); else if (a === 'all' || a === 'none') for (const h of DDO.holdersOf(M0, kind, ddS.id, cls)) DDO.setBound(M0, kind, ddS.id, cls, h.id, a === 'all'); else return false;
    return true;
  }
  if (t.dataset.bio !== undefined) { DDO.setBound(M0, kind, ddS.id, cls, t.dataset.bio, t.checked); return 'quiet'; }
  if (t.dataset.bi === 'only') { ddS.only = t.checked; return true; }
  return false;
}
const objName = (id, kind) => (DDO.find(M, kind, id) || {}).n || '';

// ---- one renderer per kind (T = the open tab)
const typeBox = (pfx, t, off, label = 'Datatype') => { const s = typeSplit(t); return `<div class="two"><div><label>${label}</label><input data-dt-b="${pfx}" list="ltypes" value="${esc(s.base)}" ${off ? 'disabled' : ''}></div><div><label>Width</label><input data-dt-w="${pfx}" value="${esc(s.w)}" ${off ? 'disabled' : ''}></div><div><label>Scale</label><input data-dt-s="${pfx}" value="${esc(s.s)}" ${off ? 'disabled' : ''}></div></div>`; };
const nullsRadio = p => `<label>Allow Nulls?</label>${dRadio(p, [['no', 'Yes'], ['yes', 'No']])}`; // the model keeps nn (NOT NULL); the radios read: Yes = allows nulls
const REND = {
  domain(T) {
    const o = ddO(), M0 = ddS.M, bd = id => (DDO.find(M0, 'default', id) || {}).x, br = id => (DDO.find(M0, 'rule', id) || {}).x, s = typeSplit(o.t);
    if (T === 'Datatype') return `${typeBox('o', o.t)}<label>Allow Nulls?</label><label class="chk"><input type="radio" name="dn" data-nn="0" ${!o.nn ? 'checked' : ''}> Yes</label> <label class="chk"><input type="radio" name="dn" data-nn="1" ${o.nn ? 'checked' : ''}> No</label>
      <fieldset><legend>Identity Property</legend><label class="chk"><input type="checkbox" data-idn="on" ${o.idn ? 'checked' : ''} ${typeof identityType === 'function' && identityType(o.t) ? '' : 'disabled'}> Identity Column</label><div class="two"><div><label>Seed</label><input data-idn="seed" value="${esc((o.idn || {}).seed ?? 1)}" ${o.idn ? '' : 'disabled'}></div><div><label>Increment</label><input data-idn="inc" value="${esc((o.idn || {}).inc ?? 1)}" ${o.idn ? '' : 'disabled'}></div></div></fieldset>`;
    if (T === 'Default Value') return `<label>Default Value Binding</label><select data-d="df">${dictOpts('default', M0).map(([v, t]) => `<option value="${esc(v)}" ${(o.df || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${o.df ? `<label>Bound Default Value Definition:</label><input value="${esc(bd(o.df) || '')}" disabled>` : ''}${dIn('def', 'Declarative Default:', { off: !!o.df })}`;
    if (T === 'Validation Rule/Constraint') return `<label>Validation Rule Binding</label><select data-d="ru">${dictOpts('rule', M0).map(([v, t]) => `<option value="${esc(v)}" ${(o.ru || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${o.ru ? `<label>Bound Validation Rule Definition:</label><input value="${esc(br(o.ru) || '')}" disabled>` : ''}${dIn('rt', 'Check Constraint:', { off: !!o.ru, ph: '@var > 0' })}`;
    if (T === 'Allowed Values') return refBind(o, M0);
    if (T === 'Naming Standards') return nstTab(o, M0);
    if (T === 'Definition') return dTa('d', 'Definition');
    if (T === 'Note') return dTa('note', 'Note');
    if (T === 'Override Controls') {
      const oc = o.oc || {}, allow = (k, l) => `<tr><td>${l}</td><td>${dRadio('oc.' + k, [['', 'Allow'], ['disallow', 'Disallow']], { def: '' })}</td></tr>`;
      return `<fieldset><legend>General Overrides</legend><table>${[['dt', 'Datatype'], ['def', 'Default Value'], ['rule', 'Validation Rule'], ['d', 'Definition'], ['note', 'Note'], ['terms', 'Terms']].map(([k, l]) => allow(k, l)).join('')}</table></fieldset>
        <fieldset><legend>Name Synchronization</legend><label>Attribute: </label>${dRadio('oc.an', [['', 'Partial Sync'], ['never', 'Never Sync']], { def: '' })} <label>Column: </label>${dRadio('oc.cn', [['', 'Partial Sync'], ['never', 'Never Sync']], { def: '' })}</fieldset>
        <fieldset><legend>Custom Property Synchronization</legend><label>Custom Property Migration to bound</label>${dRadio('oc.att', [['', 'Initially Migrate'], ['always', 'Always Migrate'], ['never', 'Never Migrate']], { def: '' })}</fieldset>`;
    }
    if (T === 'Custom Property Bindings') return bpHtml('att', o, ddS.bp, 'domain', M0);
    return bindInfo('domain');
  },
  default(T) { return T === 'Default Value' ? dTa('x', 'Default Value (SQL, in the target database\'s syntax)', { cls: 'mono' }) : T === 'Custom Property Bindings' ? bpHtml('att', ddO(), ddS.bp, 'default', ddS.M) : bindInfo('default'); },
  rule(T) { return T === 'Validation Rule Value' ? dTa('x', 'Validation Rule Value (@var stands for the column)', { cls: 'mono' }) : T === 'Custom Property Bindings' ? bpHtml('att', ddO(), ddS.bp, 'rule', ddS.M) : bindInfo('rule'); },
  refval(T) {
    const o = ddO(); if (T === 'Definition') return dTa('d', 'Definition'); if (T === 'Custom Property Bindings') return bpHtml('att', o, ddS.bp, 'refval', ddS.M); if (T === 'Binding Information') return bindInfo('refval');
    const items = [...(o.items || []), { v: '', d: '' }];
    return `<fieldset><legend>Options</legend>${dChk('not', "Values 'NOT' Between")}</fieldset><fieldset><legend>Allowed Value Type</legend>${dRadio('k', [['range', 'By Range'], ['list', 'By List']], { def: 'range', rr: 1 })}</fieldset>`
      + (o.k === 'list' ? `<table><tr><th>Value</th><th>Value Description</th></tr>${items.map((i, n) => `<tr><td><input data-ri="${n}" data-f="v" value="${esc(i.v)}"></td><td><input data-ri="${n}" data-f="d" value="${esc(i.d || '')}"></td><td>${n < items.length - 1 ? `<button type="button" data-rdel="${n}">Delete</button>` : ''}</td></tr>`).join('')}</table>` : `<div class="two">${dIn('min', 'Minimum')}${dIn('max', 'Maximum')}</div>`);
  },
  udt(T) {
    const o = ddO(), M0 = ddS.M; if (T === 'Custom Property Bindings') return bpHtml('att', o, ddS.bp, 'udt', M0); if (T === 'Binding Information') return bindInfo('udt');
 // (the label is Base Type and the two binding lists start blank)
    const opts = kind => [['', ''], ...DDO.list(M0, kind).map(x => [x.id, x.n])];
    return `${typeBox('o', o.t, false, 'Base Type')}<label>Allow Nulls?</label><label class="chk"><input type="radio" name="un" data-nn="0" ${!o.nn ? 'checked' : ''}> Yes</label> <label class="chk"><input type="radio" name="un" data-nn="1" ${o.nn ? 'checked' : ''}> No</label>${dChk('_nul', 'Apply nullability to all bound columns')}
      <label>Default Value Binding:</label><select data-d="df">${opts('default').map(([v, t]) => `<option value="${esc(v)}" ${(o.df || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select><label>Validation Rule Binding:</label><select data-d="ru">${opts('rule').map(([v, t]) => `<option value="${esc(v)}" ${(o.ru || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${dTa('d', 'Definition')}`;
  },
  folder: () => dIn('n', 'Name:'),
  atype(T) { const o = ddO(); return T === 'Name' ? `${dIn('n', 'Name')}${dTa('d', 'Description')}` : `<p><button type="button" data-use="all">Select All</button> <button type="button" data-use="none">Deselect All</button></p><div class="flags">${DDO.USAGE.map(u => `<label><input type="checkbox" data-use="${esc(u)}" ${(o.use || []).includes(u) ? 'checked' : ''}> ${esc(u)}</label>`).join('')}</div>`; },
  sectype: () => `${dIn('n', 'Name')}${dTa('d', 'Description')}`,
  att(T) { return T === 'Name' ? `${dIn('n', 'Name')}${dTa('d', 'Description')}` : T === 'Value' ? valueTab('att') : bindInfo('att'); },
  secprop(T) { return T === 'Name' ? `${dIn('n', 'Name')}${dTa('d', 'Description')}` : T === 'Value' ? valueTab('secprop') : bindInfo('secprop'); },
  nst(T) {
    const o = ddO(), M0 = ddS.M;
    if (T === 'Name') return `${dIn('n', 'Name')}${dTa('d', 'Description')}<p><button type="button" data-nst="import">Import from External Naming Standards</button> <button type="button" data-nst="export">Export to External Naming Convention</button> <button type="button" data-nst="glossary" title="Copies the abbreviations of the business glossary into this template, once">Import abbreviations from the glossary</button></p>`;
    if (T === 'Logical' || T === 'Physical') { const side = T.toLowerCase(), rows = side === 'logical' ? NSTD.LOGICAL : NSTD.PHYSICAL; return `<p class="hint">Naming rules for each object type:</p><table><tr><th>Object Type</th><th>Max Length</th><th>Case</th><th>Prefix</th><th>Suffix</th></tr>${rows.map(([t]) => { const r = (o[side] || {})[t] || {}; return `<tr><td>${t}</td><td><input data-nr="${side}.${t}.max" value="${esc(r.max ?? '')}" size="4"></td><td><select data-nr="${side}.${t}.case">${NSTD.CASES.map(c => `<option value="${c}" ${(r.case || 'none') === c ? 'selected' : ''}>${NSTD.CASE_LABEL[c]}</option>`).join('')}</select></td><td><input data-nr="${side}.${t}.pre" value="${esc(r.pre || '')}"></td><td><input data-nr="${side}.${t}.suf" value="${esc(r.suf || '')}"></td></tr>`; }).join('')}</table>`; }
    if (T === 'Mapping') return `<p><button type="button" data-ms="abbr" class="${ddS.sub === 'abbr' ? 'on' : ''}">Abbreviations</button> <button type="button" data-ms="general" class="${ddS.sub === 'general' ? 'on' : ''}">General</button></p>` + (ddS.sub === 'abbr'
      ? `<table><tr><th>Logical</th><th>Physical</th><th>Prime</th><th>Qualifier</th><th>Class</th><th>Illegal</th><th>Priority</th><th></th></tr>${(o.abbr || []).map((a, i) => `<tr>${['l', 'p'].map(f => `<td><input data-ab="${i}.${f}" value="${esc(a[f])}"></td>`).join('')}${['prime', 'qual', 'cls', 'illegal'].map(f => `<td><input type="checkbox" data-ab="${i}.${f}" ${a[f] ? 'checked' : ''}></td>`).join('')}<td><select data-ab="${i}.pri"><option value="primary" ${a.pri === 'primary' ? 'selected' : ''}>Primary</option><option value="secondary" ${a.pri === 'secondary' ? 'selected' : ''}>Secondary</option></select></td><td><button type="button" data-abdel="${i}">Delete</button></td></tr>`).join('')}</table><p><button type="button" data-abadd="1">Add</button></p>`
      : `<fieldset><legend>Delimiter Options</legend>${['logical', 'physical'].map(s => { const sp = o[s === 'logical' ? 'lsep' : 'psep'] || { mode: 'char', ch: ' ' }, k = s === 'logical' ? 'lsep' : 'psep'; return `<p>${s === 'logical' ? 'Logical' : 'Physical'} Word Separation: <label class="chk"><input type="radio" name="sep-${s}" data-sep="${k}:char" ${sp.mode !== 'case' ? 'checked' : ''}> By Character</label> <input data-sepch="${k}" value="${esc(sp.ch ?? ' ')}" size="3"> <label class="chk"><input type="radio" name="sep-${s}" data-sep="${k}:case" ${sp.mode === 'case' ? 'checked' : ''}> By Case</label></p>`; }).join('')}</fieldset>
      <fieldset><legend>Special Characters</legend><label>Invalid Character list</label><input data-sp="chars" value="${esc((o.special || {}).chars ?? NSTD.SPECIAL)}"><p>${['ignore', 'remove', 'replace'].map(m => `<label class="chk"><input type="radio" name="spm" data-sp="mode:${m}" ${((o.special || {}).mode || 'ignore') === m ? 'checked' : ''}> ${{ ignore: 'Ignore', remove: 'Remove', replace: 'Replace with' }[m]}</label>`).join(' ')} <input data-sp="repl" value="${esc((o.special || {}).repl || '')}" size="4"></p></fieldset>`);
    return T === 'Custom Property Bindings' ? bpHtml('att', o, ddS.bp, 'nst', M0) : bindInfo('nst');
  },
  nsu: nsuRender, mo: moRender,
};
function refBind(o, M0, who = 'Domain') {
  const rv = DDO.find(M0, 'refval', o.rv);
  return `<label>Bind Allowed Value</label><select data-d="rv">${[['', '<None>'], ...DDO.list(M0, 'refval').map(r => [r.id, r.n])].map(([v, t]) => `<option value="${esc(v)}" ${(o.rv || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${rv ? `<p class="hint">Displayed Allowed Value is bound directly to the ${who}.</p>` + (rv.k === 'list' ? `<table><tr><th>Value</th><th>Value Description</th></tr>${(rv.items || []).map(i => `<tr><td>${esc(i.v)}</td><td>${esc(i.d || '')}</td></tr>`).join('')}</table>` : `<div class="two"><div><label>Minimum Value</label><input value="${esc(rv.min || '')}" disabled></div><div><label>Maximum Value</label><input value="${esc(rv.max || '')}" disabled></div></div>`) : ''}`;
}
const nstTab = (o, M0) => `<label>Naming Convention</label><select data-d="nt">${dictOpts('nst', M0).map(([v, t]) => `<option value="${esc(v)}" ${(o.nt || '') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>${dChk('frz', 'Freeze Names')}<p class="hint">A template bound here overrides the one picked in Apply Naming Convention or Generate Physical Model. Freeze Names keeps any naming standard from changing the name.</p>`;
function valueTab(kind) {
  const o = ddO(), vt = o.vt || 'text';
  const val = vt === 'bool' ? dSel('v', 'Value:', [['', 'None'], ['true', 'True'], ['false', 'False']]) : vt === 'date' ? dIn('v', 'Value:', { ty: 's' }).replace('<input', '<input type="date"') : vt === 'time' ? dIn('v', 'Value:').replace('<input', '<input type="time" step="1"') : vt === 'num' ? dIn('v', 'Value:').replace('<input', '<input type="number"') : vt === 'file' ? dIn('v', 'Value:', { ph: 'path of the file' }) : vt === 'text' ? dTa('v', 'Value:')
    : `<label>Value:</label><ul class="plist">${(o.opts || []).map((x, i) => `<li data-lv="${i}" class="${ddS.lsel === i ? 'on' : ''}">${o.def === x ? '&#10003; ' : ''}${esc(x)}</li>`).join('')}</ul><p><input data-newopt="1" placeholder="new value"> <button type="button" data-lo="add">Add</button> <button type="button" data-lo="del">Delete</button> <button type="button" data-lo="def">Set as Default</button> <button type="button" data-lo="up">Up</button> <button type="button" data-lo="down">Down</button></p>`;
  return `<label>Data type:</label><select data-d="vt" data-rr="1">${DDO.ATT_KINDS.map(([v, t]) => `<option value="${v}" ${vt === v ? 'selected' : ''}>${t}</option>`).join('')}</select>${val}`;
}

// ---- events of the editor body
function ddInput(ev) {
  const t = ev.target, o = ddO(), ds = t.dataset, k = ddS.kind, M0 = ddS.M;
  if (ds.d !== undefined) {
    let v = t.type === 'checkbox' ? (ds.inv ? !t.checked ? false : '' : t.checked) : t.type === 'radio' ? ds.rv : t.value;
    if (ds.inv) { if (t.checked) delete o[ds.d]; else o[ds.d] = false; } else if (ds.d.startsWith('_')) o[ds.d] = v; // _sync / _nul: actions for OK, not stored
    else if (ds.d.startsWith('oc.')) { const [, f] = ds.d.split('.'); o.oc = o.oc || {}; if (v) o.oc[f] = v; else delete o.oc[f]; if (!Object.keys(o.oc).length) delete o.oc; }
    else if (ds.d === 'df' || ds.d === 'ru' || ds.d === 'rv') { if (v) o[ds.d] = v; else delete o[ds.d]; if (ds.d === 'df' && v) delete o.def; if (ds.d === 'ru' && v) delete o.rt; }
    else if (ds.d === 'vt') { o.vt = v; delete o.v; delete o.opts; delete o.def; } else if (ds.d === 'k') o.k = v; else setP(o, ds.d, v);
    // Synchronize Domain and Attribute/Column: ticked, the Attribute Name and Column Name copy the Domain Name as it is typed and are greyed; unticking keeps what they hold. Not stored. It
    // does nothing at OK (the bound attributes follow through Name Synchronization instead).
    if (k === 'domain' && o._sync && (ds.d === 'n' || ds.d === '_sync')) { o.an = o.cn = o.n || ''; if (ds.d === 'n') for (const f of ['an', 'cn']) { const i = $('dd-head').querySelector(`[data-d="${f}"]`); if (i) i.value = o.n || ''; } }
    if (ds.d === 'vt' || ds.d === 'k' || ds.d === 'df' || ds.d === 'ru' || ds.d === 'rv' || ds.d === '_sync' || ds.rr) return ddRender();
    if (ds.d === 'n' || ds.d === 'an' || ds.d === 'cn') ddOkState();
  } else if (ds.nn !== undefined) { if (ds.nn === '1') o.nn = true; else delete o.nn; }
  else if (ds.dtB !== undefined || ds.dtW !== undefined || ds.dtS !== undefined) { const p = ds.dtB ?? ds.dtW ?? ds.dtS, root = $('dd-body'), g = a => root.querySelector(`[data-dt-${a}="${p}"]`).value; let b = g('b'), w = g('w'), s = g('s'); if (ds.dtB !== undefined && /\(/.test(b)) { const z = typeSplit(b); b = z.base; w = z.w; s = z.s; } o.t = typeJoin(b, w, s); if (ev.type === 'change' && ds.dtB !== undefined && /\(/.test(t.value)) ddRender(); } // re-draw only when a full type (with its width) was picked from the list
  else if (ds.idn !== undefined) { if (ds.idn === 'on') { if (t.checked) o.idn = { seed: 1, inc: 1 }; else delete o.idn; ddRender(); } else if (o.idn && Number.isSafeInteger(+t.value)) o.idn[ds.idn] = +t.value; }
  else if (ds.ri !== undefined) { o.items = o.items || []; while (o.items.length <= +ds.ri) o.items.push({ v: '', d: '' }); o.items[+ds.ri][ds.f] = t.value; if (ev.type === 'change') ddRender(); }
  else if (ds.use !== undefined && t.type === 'checkbox') o.use = t.checked ? [...(o.use || []), ds.use] : (o.use || []).filter(u => u !== ds.use);
  else if (ds.nr) { const [side, type, f] = ds.nr.split('.'); const r = (o[side][type] = o[side][type] || {}); if (f === 'max') r.max = t.value === '' ? undefined : Math.max(0, parseInt(t.value, 10) || 0); else r[f] = t.value; if (r.max === undefined) delete r.max; }
  else if (ds.ab) { const [i, f] = ds.ab.split('.'), a = o.abbr[+i]; if (['prime', 'qual', 'cls', 'illegal'].includes(f)) a[f] = t.checked; else if (f === 'pri') NSTD.setPriority(o.abbr, a, t.value); else a[f] = t.value; if (f === 'pri') ddRender(); }
  else if (ds.sep) { const [k2, m] = ds.sep.split(':'); o[k2] = { ...(o[k2] || { ch: ' ' }), mode: m }; } else if (ds.sepch) o[ds.sepch] = { ...(o[ds.sepch] || { mode: 'char' }), ch: t.value };
  else if (ds.sp) { o.special = { chars: NSTD.SPECIAL, mode: 'ignore', repl: '', ...(o.special || {}) }; if (ds.sp.startsWith('mode:')) o.special.mode = ds.sp.slice(5); else o.special[ds.sp] = t.value; }
  else if (k === 'nsu' || k === 'mo') (k === 'nsu' ? nsuInput : moInput)(ev);
}
function ddClick(ev) {
  const t = ev.target, ds = t.dataset, o = ddO(), k = ddS.kind;
  if (ds.rdel !== undefined) { o.items.splice(+ds.rdel, 1); return ddRender(); }
  if (ds.use === 'all' || ds.use === 'none') { o.use = ds.use === 'all' ? [...DDO.USAGE] : []; return ddRender(); }
  if (ds.abadd) { (o.abbr = o.abbr || []).push(NSTD.newAbbr()); return ddRender(); } if (ds.abdel !== undefined) { o.abbr.splice(+ds.abdel, 1); return ddRender(); }
  if (ds.ms) { ddS.sub = ds.ms; return ddRender(); }
  if (ds.lv !== undefined || t.closest('[data-lv]')) { ddS.lsel = +t.closest('[data-lv]').dataset.lv; return ddRender(); }
  if (ds.lo) {
    const L = (o.opts = o.opts || []), i = ddS.lsel, inp = $('dd-body').querySelector('[data-newopt]');
    if (ds.lo === 'add' && inp && inp.value.trim()) { L.push(inp.value.trim()); if (o.def === undefined && L.length === 1) o.def = L[0]; } else if (ds.lo === 'del' && i !== undefined) { const [x] = L.splice(i, 1); if (o.def === x) delete o.def; ddS.lsel = undefined; }
    else if (ds.lo === 'def' && i !== undefined) o.def = L[i]; else if ((ds.lo === 'up' && i > 0) || (ds.lo === 'down' && i < L.length - 1)) { const j = ds.lo === 'up' ? i - 1 : i + 1; [L[i], L[j]] = [L[j], L[i]]; ddS.lsel = j; }
    return ddRender();
  }
  if (ds.nst) return nstFile(ds.nst);
  if (k === 'nsu' || k === 'mo') return (k === 'nsu' ? nsuClick : moClick)(ev);
}
async function nstFile(a) {
  const o = ddO();
  if (a === 'glossary') { const have = new Set((o.abbr || []).map(x => x.l.toLowerCase())); for (const g of ddS.M.glossary || []) if (g.abbr && !have.has(g.term.toLowerCase())) (o.abbr = o.abbr || []).push({ ...NSTD.newAbbr(), l: g.term, p: g.abbr }); return ddRender(); }
  if (a === 'export') { const r = await api.exportText({ name: `${(o.n || 'template').replace(/[^\w.-]+/g, '_')}.nst.json`, text: JSON.stringify({ ...o, id: undefined }, null, 2) }); if (r && r.error) toast(r.error); else if (r) toast('Saved the template.', true); return; }
  const f = await api.openText({ title: 'Import a Naming Convention', kind: 'json', maxMB: 4 }); if (!f) return; if (f.error) return toast(f.error);
  try { const x = JSON.parse(f.text); if (!x || typeof x !== 'object') throw new Error('not a template'); Object.assign(o, NSTD.newTemplate({ ...x, id: o.id, n: String(x.n || o.n || '') })); ddRender(); } catch (e) { toast('That file is not a Naming Convention.'); }
}
$('dd-body').addEventListener('input', ddInput); $('dd-head').addEventListener('input', ddInput); $('dd-head').addEventListener('change', ddInput);
$('dd-body').addEventListener('click', ev => {
  const k = ddS.kind; if (['domain', 'default', 'rule', 'refval', 'udt', 'nst', 'att', 'secprop'].includes(k) && ddS.tab === 'Binding Information') { const r = bindEvent(ev, k); if (r === true) return ddRender(); if (r) return; }
  ddClick(ev);
});
$('dd-body').addEventListener('change', ev => { const ds = ev.target.dataset; if (ddS.tab === 'Binding Information' && (ds.bio !== undefined || ds.bi === 'only')) { if (bindEvent(ev, ddS.kind) === true) ddRender(); } else ddInput(ev); });
bpWire('dd-body', () => (ddS && ddS.tab === 'Custom Property Bindings' ? { kind: 'att', x: ddO(), st: ddS.bp, cls: ({ domain: 'domain', default: 'default', rule: 'rule', refval: 'refval', udt: 'udt', nst: 'nst' })[ddS.kind] } : null), () => ddRender());

// ---- OK: validate the copy, then it becomes the model in one undo step
$('dd-ok').addEventListener('click', () => {
  const k = ddS.kind, M2 = ddS.M, o = ddO(), err = $('dd-err'); err.textContent = '';
  try {
    if (k === 'nsu') { const n = NSTD.run(M2, ddS.pre.rows.filter(r => ddS.pre.ticked.has(r.kind + ':' + r.id)), { source: ddS.pre.src }); for (const r of ddS.pre.rows) { if (!ddS.pre.frz) break; const x = r.kind === 'Entity' ? M2.e.find(e => e.id === r.id) : M2.e.flatMap(e => e.a).find(a => a.id === r.id); if (x) { if (ddS.pre.frz.has(r.id)) x.frz = true; else delete x.frz; } } ddS.note = `Translated ${n} name(s).`; }
    else if (k === 'mo') { const nh = { ...o.nh }; for (const f of Object.keys(NSTD.NH_DEFAULT)) if (nh[f] === NSTD.NH_DEFAULT[f]) delete nh[f]; if (o.nst) nh.nst = o.nst; if (Object.keys(nh).length) M2.nameHandling = nh; else delete M2.nameHandling; const n = parseInt(o.len, 10), opt = { ...(M2.opt || {}) }; delete opt.entNameLen; delete opt.rolePrefix; delete opt.fkSync; delete opt.caseShift; if (Number.isInteger(n) && o.len !== '' && n !== ENT_NAME_LEN) opt.entNameLen = n; if (o.prefix.trim()) opt.rolePrefix = o.prefix.trim(); if (o.fkSync === 'none') opt.fkSync = 'none'; if (o.cs) opt.caseShift = o.cs; if (Object.keys(opt).length) M2.opt = opt; else delete M2.opt; const od = moDefaults({}), dw = parseInt(o.dw, 10), ds = parseInt(o.ds, 10); delete opt.dtype; delete opt.dwidth; delete opt.dscale; delete opt.dnull; delete opt.pkSeq; delete opt.noContain;
      if (o.dt !== od.dt) opt.dtype = o.dt; if (OPTS.SIZED.includes(o.dt) && Number.isInteger(dw) && dw >= 1 && dw <= 4000 && dw !== +od.dw) opt.dwidth = dw; if (OPTS.SCALED.includes(o.dt) && Number.isInteger(ds) && ds >= 0 && ds <= 100 && ds !== +od.ds) opt.dscale = ds; /* a box greyed for the type stores nothing */ if (o.dn !== od.dn) opt.dnull = o.dn;
      if (o.pk === 'man') opt.pkSeq = 'man'; if (o.contain === false) opt.noContain = true; if (Object.keys(opt).length) M2.opt = opt; else delete M2.opt; if (o.notation === 'ie') delete M2.notation; else M2.notation = o.notation; if (o.ao !== undefined && o.ao !== attrOrder(M2)) setAttrOrder(M2, o.ao); } // no question either way; Physical to Logical regroups the keys first, Logical to Physical changes nothing
    else {
      for (const f of ['n', 'an', 'cn']) if (typeof o[f] === 'string') o[f] = o[f].trim();
      if (!o.n) throw new Error('The name is required.'); if ((ddS.isNew || (DDO.find(M, k, o.id) || {}).n !== o.n) && DDO.duplicate(M2, k, o)) throw new Error('Duplicate Name'); // "Error: Duplicate Name", the editor stays open
      if (k === 'domain' && (!o.an || !o.cn)) throw new Error('The Attribute Name and Column Name are required.');
      if (k === 'udt' && !String(o.t || '').trim()) throw new Error('Choose a base type.');
      if (k === 'refval') { o.items = (o.items || []).filter(i => i.v !== ''); if (o.k === 'list') { delete o.min; delete o.max; } else delete o.items; if (!o.items || !o.items.length) delete o.items; }
      if (k === 'att' || k === 'secprop') { const vt = o.vt, v = o.v; if (vt === 'num' && v !== undefined && v !== '' && !Number.isFinite(+v)) throw new Error('The value must be a number.'); }
      for (const f of ['d', 'note', 'x', 'v', 'def', 'rt']) if (o[f] === '' || o[f] === undefined) delete o[f]; // (a Default Value's empty text is refused below)
      if ((k === 'default' || k === 'rule') && !String(o.x || '').trim()) throw new Error(k === 'default' ? 'The Default Value needs a value.' : 'The Validation Rule needs a value.');
      if (k === 'rule') o.x = o.x.replace(/^\s+/, '');
      if (k === 'domain') { const was = DDO.find(M, 'domain', o.id); delete o._sync; if (was) DDO.followNames(M2, o.id, { an: was.an, cn: was.cn }); const nul = o._nul; delete o._nul; DDO.syncSubdomains(M2, o.id, DDO.find(M, 'domain', o.id)); DDO.applyOverrideControls(M2, o.id); if (nul) DDO.applyNullability(M2, 'domain', o.id); }
      if (k === 'udt') { const nul = o._nul; delete o._nul; if (nul) DDO.applyNullability(M2, 'udt', o.id); DDO.edit(M2, 'udt', o.id, {}); }
    }
    const bad = validate(M2); if (bad) throw new Error(bad.replace(/^unsafe SQL: /, ''));
  } catch (e) { err.textContent = e.message; return; }
  M = M2; commit(); panel(); draw(); SH.exRender(); dd.close(); if (ddS.note) toast(ddS.note, true);
});
$('dd-help').addEventListener('click', () => { if (typeof openHelp === 'function') openHelp(ddS.kind === 'nst' || ddS.kind === 'nsu' || ddS.kind === 'mo' ? 'naming' : 'domains'); });

// ---- Apply Naming Convention (Govern > Apply Naming Convention; also an entity's context menu): Options and Output tabs
// ---- Quick Launch (quicklaunch-ui.js): Load or Save. The settings are the template (by name) and the translation direction; the objects the ticked entities and attributes (by name; a name this model lacks is dropped silently).
// The settings are kept in the dialog's copy of the model: OK makes it the model, Cancel drops it.
let nsuQM = 'load';
const nsuTickKey = (r, M0) => (r.kind === 'Entity' ? (M0.e.find(e => e.id === r.id) || {}).n : `${(M0.e.find(e => e.id === r.entity) || {}).n}\u0000${((M0.e.find(e => e.id === r.entity) || { a: [] }).a.find(a => a.id === r.id) || {}).n}`);
function nsuCollect() {
  const p = ddS.pre, M0 = ddS.M, rows = NSTD.plan(M0, { tpl: p.tpl, source: p.src, frz: p.frz || new Set() }), t = ((M0.nsts || []).find(x => x.id === p.tpl) || {}).n;
  return { settings: { ...(t ? { template: t } : {}), source: p.src, target: p.dst }, objects: { e: rows.filter(r => r.kind === 'Entity' && p.ticked.has('Entity:' + r.id)).map(r => nsuTickKey(r, M0)), a: rows.filter(r => r.kind === 'Attribute' && p.ticked.has(r.kind + ':' + r.id)).map(r => nsuTickKey(r, M0).split('\u0000')) } };
}
function nsuApply({ settings: s, objects: o }, withObjects) {
  const p = ddS.pre, M0 = ddS.M, t = (M0.nsts || []).find(x => x.n === s.template); p.tpl = t ? t.id : ''; if (['physical', 'logical'].includes(s.source)) p.src = s.source; if (['physical', 'logical'].includes(s.target)) p.dst = s.target; p.ran = false;
  if (!withObjects) return; p.frz = p.frz || new Set(M0.e.flatMap(e => [e, ...e.a]).filter(x => x.frz).map(x => x.id));
  const es = new Set((Array.isArray(o.e) ? o.e : []).filter(x => typeof x === 'string')), as = new Set((Array.isArray(o.a) ? o.a : []).filter(x => Array.isArray(x) && x.length === 2 && x.every(y => typeof y === 'string')).map(x => x.join('\u0000')));
  p.ticked = new Set(NSTD.plan(M0, { tpl: p.tpl, source: p.src, frz: p.frz }).filter(r => !p.frz.has(r.id) && (r.kind === 'Entity' ? es.has(nsuTickKey(r, M0)) : r.kind === 'Key' ? es.has((M0.e.find(e => e.id === r.entity) || {}).n) : as.has(nsuTickKey(r, M0)))).map(r => r.kind + ':' + r.id));
}
const nsq = QLUI.make('naming', { objects: true, model: () => ddS.M, commit: () => {}, err: m => { $('dd-err').textContent = m; }, rerender: () => { const e = $('dd-err').textContent; ddRender(); $('dd-err').textContent = e; }, collect: nsuCollect, apply: nsuApply, go: () => { ddS.tab = 'Output'; } });
const nsuQuick = () => `<fieldset><legend>Quick Launch</legend><label class="chk"><input type="radio" name="nsq" data-nsq="load" ${nsuQM === 'load' ? 'checked' : ''}> Load</label><label class="chk"><input type="radio" name="nsq" data-nsq="save" ${nsuQM === 'save' ? 'checked' : ''}> Save</label>${nsuQM === 'load' ? nsq.page1() : nsq.last()}</fieldset>`;
function nsuRender(T) {
  const p = ddS.pre, M0 = ddS.M;
  if (T === 'Options') return `<label>Select Naming Convention</label><select data-nsu="tpl"><option value=""></option>${(M0.nsts || []).map(t => `<option value="${esc(t.id)}" ${p.tpl === t.id ? 'selected' : ''}>${esc(t.n)}</option>`).join('')}</select><p class="hint">The Naming Convention used by default. An object bound to a template uses that template instead.</p>
    <fieldset><legend>Translation Source/Target Options</legend><p>Source: <label class="chk"><input type="radio" name="nsrc" data-nsu="src:physical" ${p.src === 'physical' ? 'checked' : ''}> Physical <span class="hint">e.g. Table Name, Column</span></label> <label class="chk"><input type="radio" name="nsrc" data-nsu="src:logical" ${p.src === 'logical' ? 'checked' : ''}> Logical <span class="hint">e.g. Entity Name, Attribute</span></label></p>
    <p>Target: <label class="chk"><input type="radio" name="ndst" data-nsu="dst:logical" ${p.dst === 'logical' ? 'checked' : ''}> Logical</label> <label class="chk"><input type="radio" name="ndst" data-nsu="dst:physical" ${p.dst === 'physical' ? 'checked' : ''}> Physical</label></p></fieldset><p class="hint">Idle.</p>${nsuQuick()}`;
  p.frz = p.frz || new Set(M0.e.flatMap(e => [e, ...e.a]).filter(x => x.frz).map(x => x.id)); p.rows = NSTD.plan(M0, { tpl: p.tpl, source: p.src, frz: p.frz }); // (the Freeze column as it stands: a frozen row is not translated in this run)
  const key = r => r.kind + ':' + r.id, nm = id => ((M0.nsts || []).find(t => t.id === id) || {}).n || '';
  // the tail of the tree: a Views folder (empty) and a Relationships folder with one row per relationship, named Parent-Child; each has an Objects and a Freeze box and no Source / Translated text
  const box = (k, id, label, pad) => `<tr><td style="padding-left:${pad}px"><label><input type="checkbox" data-nsu="tick:${esc(k + ':' + id)}" ${p.ticked.has(k + ':' + id) ? 'checked' : ''} ${p.frz.has(id) ? 'disabled' : ''}> ${esc(label)}</label></td><td><input type="checkbox" data-nsu="frz:${esc(id)}" ${p.frz.has(id) ? 'checked' : ''} title="Freeze Names"></td><td></td><td></td><td></td></tr>`;
  const en = id => (M0.e.find(e => e.id === id) || {}).n || '', tail = () => box('Folder', 'Views', 'Views', 8) + box('Folder', 'Relationships', 'Relationships', 8) + M0.r.filter(r => !r.sc).map(r => box('Relationship', r.id, `${en(r.p)}-${en(r.c)}`, 36)).join('');
  return `<p><button type="button" data-nsu="run" ${p.ticked.size ? '' : 'disabled'}>Run Translation</button> <button type="button" data-nsu="all">Select All</button> <button type="button" data-nsu="none">Unselect All</button></p>
    <table class="nsu-tree"><tr><th>Objects</th><th>Freeze</th><th>Source Name</th><th>Translated Name</th><th>Bound Naming Convention</th></tr><tr class="nsu-fold"><td colspan="5">${p.src === 'physical' ? 'Physical &gt; Tables' : 'Logical &gt; Entities'}</td></tr>${p.rows.filter(r => r.kind === 'Entity').map(en => { // the tree: entity > Attributes / Keys (the folders show even when empty)
      const row = r => `<tr><td style="padding-left:${r.kind === 'Entity' ? 8 : 36}px"><label><input type="checkbox" data-nsu="tick:${esc(key(r))}" ${p.ticked.has(key(r)) ? 'checked' : ''} ${p.frz.has(r.id) ? 'disabled' : ''}> ${esc(r.src)}</label></td><td><input type="checkbox" data-nsu="frz:${esc(r.id)}" ${p.frz.has(r.id) ? 'checked' : ''} title="Freeze Names"></td><td>${esc(r.src)}</td><td data-tr="${esc(key(r))}">${p.ran && p.ticked.has(key(r)) && !r.skipped ? esc(r.out) : ''}</td><td>${esc(nm(r.tpl))}</td></tr>`, fold = n => `<tr class="nsu-fold"><td style="padding-left:22px" colspan="5">${n}</td></tr>`, kids = k => p.rows.filter(r => r.entity === en.id && r.kind === k).map(row).join('');
      return row(en) + fold('Attributes') + kids('Attribute') + fold('Keys') + kids('Key');
    }).join('')}${tail()}</table>`;
}
// Ticking an entity ticks only that entity: its attributes and keys stay as they are; ticking Freeze on a row clears its own box and greys it, its children are still translated.
function nsuInput(ev) {
  if (ev.target.closest('[data-ql]')) { nsq.handle(ev); return; } if (ev.target.dataset.nsq) { nsuQM = ev.target.dataset.nsq; ddRender(); return; }
  const t = ev.target, a = t.dataset.nsu; if (!a) return; const p = ddS.pre;
  if (a === 'tpl') { p.tpl = t.value; p.ran = false; } else if (a.startsWith('src:')) p.src = a.slice(4); else if (a.startsWith('dst:')) p.dst = a.slice(4);
  else if (a.startsWith('tick:')) { const k = a.slice(5); if (t.checked && !p.frz.has(k.slice(k.indexOf(':') + 1))) p.ticked.add(k); else p.ticked.delete(k); p.ran = false; ddRender(); }
  else if (a.startsWith('frz:')) { const id = a.slice(4); if (t.checked) { p.frz.add(id); for (const k of [...p.ticked]) if (k.slice(k.indexOf(':') + 1) === id) p.ticked.delete(k); } else p.frz.delete(id); p.ran = false; ddRender(); }
}
function nsuClick(ev) { if (ev.target.closest('[data-ql]')) { nsq.handle(ev); return; } const a = ev.target.dataset.nsu, p = ddS.pre; if (a === 'run') { p.ran = true; ddRender(); } else if (a === 'all' || a === 'none') { p.ticked = new Set(a === 'all' ? p.rows.filter(r => !p.frz.has(r.id)).map(r => r.kind + ':' + r.id) : []); p.ran = false; ddRender(); } }
// ---- Model Options > General Options / Name Handling
const MO_ORDER = { legend: 'Attribute Order', opts: [['l', 'Logical Order'], ['p', 'Physical Order']] }; // Model Options > General Options, Logical Order by default
const MO_NOTATION = [['idef1x', 'IDEF1X'], ['martin', 'IE (James Martin)'], ['filtered', 'Filtered IE (No FKs)'], ['ie', "IE (Crow's Feet)"]], MO_SYNC = [['none', 'None'], ['partial', 'Partial']]; // the labels of the general options added for relationships
// Default Datatype as the dialog edits it: the model's own, else the Help > Options default (a type text like VARCHAR(20) split into the box values).
const moDefaults = M2 => { const o = M2.opt || {}; return { dt: o.dtype ?? OPTS.cur['lg.dtype'], dw: String(o.dwidth ?? OPTS.cur['lg.width']), ds: String(o.dscale ?? OPTS.cur['lg.scale']), dn: (o.dnull ?? OPTS.cur['lg.null']) === 'no' ? 'no' : 'yes' }; };
function moRender(T) {
  const o = ddO(), nh = o.nh, rd = (k, v, t) => `<label class="chk"><input type="radio" name="mo-${k}" data-mo="${k}:${v}" ${nh[k] === v ? 'checked' : ''}> ${t}</label>`, tri = k => `${rd(k, 'complete', 'Complete Synchronization')} ${rd(k, 'partial', 'Partial Synchronization')} ${rd(k, 'none', 'No Synchronization')}`;
  if (T === 'General Options') {
    const rad = (k, opts) => opts.map(([v, t, off]) => `<label class="chk"><input type="radio" name="mo-${k}" data-mo="${k}:${v}" ${o[k] === v ? 'checked' : ''} ${off ? 'disabled' : ''}> ${t}</label>`).join(' '), log = o.ao !== undefined;
    const sized = OPTS.SIZED.includes(o.dt), scaled = OPTS.SCALED.includes(o.dt);
    return `<fieldset><legend>Naming Rules</legend><label>Max Entity Name Length</label><input data-mo="len" type="number" min="0" max="256" value="${esc(o.len ?? ENT_NAME_LEN)}"> <span class="chk">Case Shift: ${[['', 'Preserve Case'], ['lower', 'Lower Case'], ['upper', 'Upper Case']].map(([v, t]) => `<label class="chk"><input type="radio" name="mo-cs" data-mo="cs:${v}" ${(o.cs || '') === v ? 'checked' : ''}> ${t}</label>`).join(' ')}</span></fieldset>
    <fieldset><legend>Default Datatype</legend><button type="button" disabled title="Does not apply: Datatype Mapping always follows the current mapping (Govern > Datatype Mapping Editor); there is nothing to update.">Update Datatype Mapping</button>
      <label>Datatype</label><select data-mo="dt">${[...LOGICAL_LIST].sort().map(x => `<option ${x === o.dt ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select> <label>Width</label><input data-mo="dw" type="number" min="1" max="4000" value="${esc(o.dw)}" ${sized ? '' : 'disabled'}> <label>Scale</label><input data-mo="ds" type="number" min="0" max="100" value="${esc(o.ds)}" ${scaled ? '' : 'disabled'}> <span class="chk">Null: ${rad('dn', [['yes', 'Yes'], ['no', 'No']])}</span></fieldset>
    ${log ? `<fieldset><legend>PK Indexes</legend>${rad('pk', [['auto', 'Automatic Sequence'], ['man', 'Manual Sequence']])}</fieldset>` : ''}
    ${log ? `<fieldset><legend>${MO_ORDER.legend}</legend>${MO_ORDER.opts.map(([v, t]) => `<label class="chk"><input type="radio" name="mo-ao" data-mo="ao:${v}" ${o.ao === v ? 'checked' : ''}> ${t}</label>`).join(' ')}</fieldset>` : ''}
    <fieldset><legend>Miscellaneous</legend><label>Auto Rolename Prefix:</label><input data-mo="prefix" maxlength="128" value="${esc(o.prefix)}"><p>FK Column Definition/Note Synchronization: ${MO_SYNC.map(([v, t]) => `<label class="chk"><input type="radio" name="mo-fksync" data-mo="fkSync:${v}" ${o.fkSync === v ? 'checked' : ''}> ${t}</label>`).join(' ')}</p></fieldset>
    <fieldset><legend>Notation</legend>${MO_NOTATION.map(([v, t]) => `<label class="chk"><input type="radio" name="mo-notation" data-mo="notation:${v}" ${o.notation === v ? 'checked' : ''}> ${t}</label>`).join(' ')}</fieldset>
    ${log ? `<fieldset><legend>View Parser</legend><select data-mo="vp" aria-label="View Parser"><option>ANSI SQL</option></select></fieldset>` : ''}
    <fieldset><legend>Model Notation</legend><label class="chk"><input type="radio" name="mo-mn" checked> Relational</label> <label class="chk"><input type="radio" name="mo-mn" disabled title="Not built: this application has no Dimensional models."> Dimensional</label></fieldset>
    ${log ? `<fieldset><legend>Containment</legend><label class="chk"><input type="checkbox" data-mo="contain" ${o.contain ? 'checked' : ''}> Show Containment Properties</label></fieldset>` : ''}`;
  }
  return `<fieldset><legend>Logical Name Handling Options</legend><p>Entity and Table: ${tri('ent')}</p><p>Attribute and Column: ${tri('attr')}</p></fieldset>
    <fieldset><legend>Physical Name Handling Options</legend><p>Table and Entity: ${tri('pent')}</p><p>Column and Attribute: ${tri('pattr')}</p><label class="chk"><input type="checkbox" data-mo="logicalEdit" ${nh.logicalEdit ? 'checked' : ''}> Enable Logical Name Editing</label></fieldset>
    <fieldset><legend>Attribute Name Editing Options</legend><label class="chk"><input type="checkbox" data-mo="unify" ${nh.unify ? 'checked' : ''}> Allow unification when editing names</label></fieldset>
    <fieldset><legend>In-Editor Naming Standards</legend><label class="chk"><input type="checkbox" data-mo="autoTranslate" ${nh.autoTranslate ? 'checked' : ''}> Enable automatic name translation</label> <label class="chk"><input type="checkbox" data-mo="childNst" ${nh.childNst ? 'checked' : ''} ${nh.autoTranslate ? '' : 'disabled'}> Use entity/table naming convention for children</label></fieldset>
    <fieldset><legend>Naming Standards</legend><label>Naming Convention Binding:</label><select data-mo="nst"><option value="">&lt;None&gt;</option>${(ddS.M.nsts || []).map(t => `<option value="${esc(t.id)}" ${o.nst === t.id ? 'selected' : ''}>${esc(t.n)}</option>`).join('')}</select></fieldset>`;
}
function moInput(ev) { const t = ev.target, a = t.dataset.mo, o = ddO(); if (!a) return; if (a === 'len' || a === 'prefix') o[a] = t.value; else if (a === 'nst') o.nst = t.value; else if (a.startsWith('cs:')) o.cs = a.slice(3); else if (a === 'dw' || a === 'ds') o[a] = t.value; else if (a === 'dt') { o.dt = t.value; ddRender(); } else if (a === 'contain') o.contain = t.checked; else if (a === 'vp') { /* ANSI SQL is the only parser */ } else if (a.startsWith('notation:') || a.startsWith('fkSync:') || a.startsWith('ao:') || a.startsWith('pk:') || a.startsWith('dn:')) { const [k, v] = a.split(':'); o[k] = v; } else if (a.includes(':')) { const [k, v] = a.split(':'); o.nh[k] = v; } else { o.nh[a] = t.checked; if (a === 'autoTranslate') ddRender(); } }
const moClick = () => {};

// ---- commands
Object.assign(CMDS, {
  nstEditor: () => ddEdit('nst'), nstUtility: () => ddEdit('nsu'), modelOptions: () => ddEdit('mo'),
  dictNew: () => ddEdit('domain'),
});

// The bind controls inside the Entity Editor (Attachment Bindings, Security Information) and the Attribute Editor
bpWire('ee-body', () => (eeTab === 'attach' || eeTab === 'sec' ? { kind: eeTab === 'attach' ? 'att' : 'secprop', x: eeD, st: eeBp, cls: 'entity' } : null), () => eeRender());
bpWire('ae-body', () => (aeTab === 'Custom Property Bindings' || aeTab === 'Security Information' ? { kind: aeTab === 'Custom Property Bindings' ? 'att' : 'secprop', x: aeD, st: aeBp, cls: 'attr' } : null), () => aeRender());
$('ae-body').addEventListener('change', ev => { if (ev.target.dataset.ap === 't') aeRender(); });

// ---- Import Data Dictionary (Exchange > Import/Export): the file, the source and target dictionaries, and how duplicate names are resolved.
// The source is a model file picked with the file dialog; a model has one dictionary, so the source list holds one entry, <file name>_DD, and the target is Main.
let iddState = null;
document.body.insertAdjacentHTML('beforeend', `<dialog id="idd" class="wide"><h3>Import Data Dictionary</h3><div id="idd-body"></div><p id="idd-err" class="err" role="alert"></p>
  <menu><button type="button" id="idd-ok">OK</button><button type="button" id="idd-cancel">Cancel</button><button type="button" id="idd-help">Help</button></menu></dialog>`);
function iddRender() {
  const S = iddState, counts = S.model ? DDO.importCounts(S.model) : null, label = { folder: 'domain folders', domain: 'domains', default: 'default values', rule: 'validation rules', refval: 'allowed values', udt: 'user datatypes', atype: 'custom property types', att: 'custom properties', sectype: 'security types', secprop: 'security properties' };
  const radio = (v, t) => `<label class="chk"><input type="radio" name="idd-mode" value="${v}" ${S.mode === v ? 'checked' : ''}> ${t}</label>`;
  $('idd-body').innerHTML = `<label>File <input id="idd-file" readonly value="${esc(S.path || '')}" aria-label="File"> <button type="button" id="idd-browse" aria-label="Browse for the model file">...</button></label>
    <label>Data <select id="idd-src" aria-label="Source dictionary" ${S.model ? '' : 'disabled'}>${S.model ? `<option>${esc(base(S.path).replace(/\.[^.]*$/, ''))}_DD</option>` : ''}</select></label><label>Data <select disabled aria-label="Target dictionary"><option>Main</option></select></label>
    ${counts ? `<p class="hint">${Object.keys(counts).length ? Object.entries(counts).map(([k, n]) => `${n} ${label[k]}`).join(', ') : 'This dictionary is empty.'}</p>` : ''}
    <fieldset><legend>Resolve Imported Objects with Duplicate Names</legend>${radio('rename', "Rename imported objects with '_1'")}${radio('update', 'Update existing objects with imported data')}${radio('skip', 'Skip import of duplicate object')}</fieldset>`;
  $('idd-ok').disabled = !S.model;
}
Object.assign(CMDS, { importDataDict: () => { iddState = { mode: 'rename', path: '', model: null }; $('idd-err').textContent = ''; iddRender(); $('idd').showModal(); } });
$('idd-body').addEventListener('click', async ev => {
  if (!ev.target.closest('#idd-browse')) return;
  const r = await api.pickModel(); if (!r) return; if (r.error) return ($('idd-err').textContent = r.error);
  const bad = validate(r.model); if (bad) return ($('idd-err').textContent = `That model file is not valid: ${bad}`); // a file from outside: nothing of it is used before it passes the model's own checks
  iddState.model = r.model; iddState.path = r.path; $('idd-err').textContent = ''; iddRender();
});
$('idd-body').addEventListener('change', ev => { if (ev.target.name === 'idd-mode') iddState.mode = ev.target.value; });
$('idd-cancel').addEventListener('click', () => $('idd').close());
$('idd-help').addEventListener('click', () => openHelp('domains'));
$('idd-ok').addEventListener('click', () => {
  const S = iddState; if (!S.model) return;
  const before = snap(); let out; try { out = DDO.importFrom(M, S.model, S.mode); } catch (e) { restoreM(before); return ($('idd-err').textContent = e.message); }
  const bad = validate(M); if (bad) { restoreM(before); return ($('idd-err').textContent = `Nothing was imported: ${bad.replace(/^unsafe SQL: /, '')}`); }
  warnIfLocked(); $('idd').close(); commit(); panel(); draw();
  toast(`Imported ${out.added} added, ${out.updated} updated, ${out.skipped} skipped${out.renamed.length ? `; renamed: ${out.renamed.slice(0, 3).join(', ')}${out.renamed.length > 3 ? ' ...' : ''}` : ''}.`, true);
});
