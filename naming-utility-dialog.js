// Find and Replace Names dialog (Govern > Find and Replace Names), laid out as: String Specification
// (Search, Replacement), Options (Ignore Case, Whole Word), Range (Prompted | Global (Replace All)), the buttons Search, Replace, Apply, Close, Help, and the tabs Search Results (Create Submodel,
// Report), Object Scope (Object Selection, Intra-Object String Usage) and Model Scope. The searching is naming-utility.js (pure). Changes are made only by Apply, on a copy that must still be a valid model.
// Not built: opening an object's editor from a result (double-click), Where Used under a result, the RTF form of Report (HTML only), Quick Launch. See naming-utility.js (kinds, Model Scope, Prompted).
let un = null; // {tab, find, rep, ic, ww, range, rows, more, planned, ticked: Set, kinds: Set (of UNU.OBJECTS ids), usages: Set, off: Set (Model Scope entries unticked), hist: {find, rep}, msg}
const UN_HIST = 10;
function unOpen() {
  unEnsure();
  if (!un) un = { tab: 'results', find: '', rep: '', ic: true, ww: true, range: 'prompted', rows: [], more: 0, planned: false, ticked: new Set(), kinds: new Set(UNU.ALL.objects), usages: new Set(UNU.ALL.usages), off: new Set(), hist: { find: [], rep: [] }, msg: '' };
  un.rows = []; un.planned = false; un.msg = ''; unRender(); $('unu').showModal();
}
const unRoot = () => rootOf(M); // the file's model: an independent physical model on screen is searched with the logical one and the others
const unSpec = (withRep) => ({ find: un.find, ...(withRep ? { replace: un.rep } : {}), ignoreCase: un.ic, wholeWord: un.ww, kinds: UNU.OBJECTS.filter(o => un.kinds.has(o.id)).flatMap(o => o.kinds), usages: [...un.usages], scopes: UNU.scopeList(unRoot()).map(([v]) => v).filter(v => !un.off.has(v)) });
const unList = (id, items, chosen, side) => `<select multiple size="10" data-un-list="${id}${side}" aria-label="${side === 'a' ? 'Available' : 'Selected'} ${id === 'k' ? 'objects' : 'strings'}">${items.filter(([v]) => chosen.has(v) === (side === 's')).map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>`;
function unPicker(id, title, items, chosen) {
  return `<fieldset><legend>${title}</legend><div class="g4-two"><div>Available${unList(id, items, chosen, 'a')}</div><div class="g4-mid"><button type="button" data-un-mv="${id}:all">Select All --&gt;</button><button type="button" data-un-mv="${id}:add">Select --&gt;</button><button type="button" data-un-mv="${id}:rm">&lt;-- Remove</button><button type="button" data-un-mv="${id}:none">&lt;-- Remove All</button></div><div>Selected${unList(id, items, chosen, 's')}</div></div></fieldset>`;
}
function unRender() {
  const d = $('unu'), b = d.querySelector('.g4-body'), q = un;
  const tabs = [['results', 'Search Results'], ['object', 'Object Scope'], ['model', 'Model Scope']];
  const head = `<div class="g4-two" style="grid-template-columns:1fr auto"><div>
    <fieldset><legend>String Specification</legend><label>Search <input data-un="find" list="un-hf" value="${esc(q.find)}" maxlength="200"><datalist id="un-hf">${q.hist.find.map(h => `<option value="${esc(h)}">`).join('')}</datalist></label>
    <label>Replacement <input data-un="rep" list="un-hr" value="${esc(q.rep)}" maxlength="200"><datalist id="un-hr">${q.hist.rep.map(h => `<option value="${esc(h)}">`).join('')}</datalist></label></fieldset>
    <div class="g4-row"><fieldset><legend>Options</legend><label class="chk"><input type="checkbox" data-un="ic" ${q.ic ? 'checked' : ''}> Ignore Case</label><label class="chk"><input type="checkbox" data-un="ww" ${q.ww ? 'checked' : ''}> Whole Word</label></fieldset>
    <fieldset><legend>Range</legend><label class="chk"><input type="radio" name="un-range" value="prompted" ${q.range === 'prompted' ? 'checked' : ''}> Prompted</label><label class="chk"><input type="radio" name="un-range" value="global" ${q.range === 'global' ? 'checked' : ''}> Global (Replace All)</label></fieldset></div></div>
    <div class="g4-mid"><button type="button" id="un-search" ${q.find ? '' : 'disabled'}>Search</button><button type="button" id="un-replace" ${q.find ? '' : 'disabled'}>Replace</button><button type="button" id="un-apply" ${q.planned && q.ticked.size ? '' : 'disabled'}>Apply</button><button type="button" id="un-close">Close</button><button type="button" id="un-help">Help</button></div></div>
    <div class="g4-row" role="tablist">${tabs.map(([v, l]) => `<button type="button" role="tab" aria-selected="${q.tab === v}" data-un-tab="${v}" ${q.tab === v ? 'style="font-weight:600"' : ''}>${l}</button>`).join('')}</div>`;
  let body;
  if (q.tab === 'object') body = unPicker('k', 'Object Selection', UNU.OBJECTS.map(k => [k.id, k.label]), q.kinds) + unPicker('u', 'Intra-Object String Usage', UNU.USAGES, q.usages);
  else if (q.tab === 'model') body = `<fieldset><legend>Models to search</legend>${UNU.scopeList(unRoot()).map(([v, l]) => `<label class="chk"><input type="checkbox" data-un-scope="${esc(v)}" ${q.off.has(v) ? '' : 'checked'}> ${esc(l)}</label>`).join('')}</fieldset>`;
  else body = `<div class="g4-row"><button type="button" id="un-sub" ${q.ticked.size ? '' : 'disabled'}>Create Submodel</button><button type="button" id="un-report" ${q.rows.length ? '' : 'disabled'}>Report</button><span class="hint" id="un-msg">${esc(q.msg)}</span></div>
    <div class="g4-res">${unTree(q)}</div>`;
  b.innerHTML = head + body;
}
// The results: a tree  Logical > Entity : Alpha > Attribute : a_new > "Attribute Name : a_new" / "Column Name : a_new"; each found string is a leaf (with a tick box, and the replacement after an arrow).
// A physical name sits under Physical, a string of another kind under its own node (Domain : name); a "Where Used" child of an attribute is not built.
function unTree(q) {
  if (!q.rows.length) return '<p class="hint">No results.</p>';
  const scopeOf = k => (UNU.KINDS.find(x => x.id === k) || {}).scope, root = new Map(), node = (m, k) => { if (!m.has(k)) m.set(k, { kids: new Map(), leaves: [] }); return m.get(k); };
  for (const r of q.rows) {
    let n = node(root, scopeOf(r.kind) === 'physical' ? 'Physical' : 'Logical');
    if (r.kind === 'entity' || r.kind === 'table') n = node(n.kids, `${r.kindLabel} : ${r.name}`);
    else if (r.where) { n = node(n.kids, `${scopeOf(r.kind) === 'physical' ? 'Table' : 'Entity'} : ${r.where}`); n = node(n.kids, `${r.kindLabel} : ${r.name}`); }
    else n = node(n.kids, `${r.kindLabel} : ${r.name}`);
    n.leaves.push(r);
  }
  const leaf = r => `<li class="leaf"><label><input type="checkbox" data-un-row="${esc(r.id)}" aria-label="Include this result" ${q.ticked.has(r.id) ? 'checked' : ''} ${q.range === 'global' && q.planned ? 'disabled' : ''}> ${esc(r.kindLabel + ' ' + r.usageLabel)} : ${esc(r.before)}${q.planned ? ` \u2192 ${esc(r.after)}` : ''}</label></li>`;
  const walk = m => `<ul>${[...m].map(([k, n]) => `<li>${esc(k)}${n.leaves.length || n.kids.size ? `<ul>${n.leaves.map(leaf).join('')}${n.kids.size ? walk(n.kids).replace(/^<ul>|<\/ul>$/g, '') : ''}</ul>` : ''}</li>`).join('')}</ul>`;
  return `<div class="un-tree">${walk(root)}</div>`;
}
function unRemember(k, v) { const h = un.hist[k]; if (v && !h.includes(v)) { h.unshift(v); h.length = Math.min(h.length, UN_HIST); } }
function unRun(withRep) {
  const d = $('unu'), err = d.querySelector('p.chk-error'); err.textContent = '';
  try { const r = UNU.search(unRoot(), unSpec(withRep)); un.rows = r.rows; un.more = r.more; } catch (e) { err.textContent = e.message; return; }
  un.planned = withRep; un.ticked = new Set(un.rows.map(r => r.id)); un.tab = 'results'; unRemember('find', un.find); if (withRep) unRemember('rep', un.rep);
  un.msg = `${un.rows.length} result(s)${un.more ? `; ${un.more} more were not listed: narrow the search` : ''}.`; unRender();
}
function unCommit(make, done) { // run `make` on a copy; it must still be a valid model and keep the naming rules of the editors
  const R = unRoot(), next = JSON.parse(JSON.stringify(R)), err = $('unu').querySelector('p.chk-error'); let r;
  try { r = make(next); } catch (e) { err.textContent = e.message; return; }
  const bad = UNU.check(R, next) || validate(next); if (bad) { err.textContent = `Nothing was changed: ${bad}`; return; }
  applyModel(next); done(r);
}
function unReport() {
  const q = un, cell = v => `<td>${esc(v === undefined ? '' : v)}</td>`;
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Find and Replace Names results</title><style>body{font:14px sans-serif}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:2px 6px;text-align:left}</style></head><body><h1>Find and Replace Names results</h1><p>Search: ${esc(q.find)}${q.planned ? ` &middot; Replacement: ${esc(q.rep)}` : ''} &middot; ${q.ic ? 'ignore case' : 'match case'}${q.ww ? ', whole word' : ''}</p>`
    + `<table><tr><th>Object</th><th>In</th><th>Name</th><th>String</th><th>Found</th>${q.planned ? '<th>Replacement</th>' : ''}</tr>${q.rows.map(r => `<tr>${cell(r.kindLabel)}${cell(r.where)}${cell(r.name)}${cell(r.usageLabel)}${cell(r.before)}${q.planned ? cell(r.after) : ''}</tr>`).join('')}</table></body></html>`;
  api.exportText({ name: 'naming-utility-report.html', text: html }).then(r => { if (r && r.error) $('unu').querySelector('p.chk-error').textContent = r.error; else if (r) toast(`Saved ${base(r.path)}.`, true); });
}
function unEnsure() {
  if ($('unu')) return;
  const d = g4Dialog('unu', 'Find and Replace Names'); d.querySelector('menu').remove(); // the buttons are in the dialog body
  d.addEventListener('input', ev => { const k = ev.target.dataset.un; if (!un || !k) return; if (k === 'find' || k === 'rep') { un[k] = ev.target.value; const dis = !un.find; $('un-search').disabled = $('un-replace').disabled = dis; } });
  d.addEventListener('change', ev => {
    const t = ev.target; if (!un) return;
    if (t.dataset.un === 'ic' || t.dataset.un === 'ww') { un[t.dataset.un] = t.checked; un.rows = []; un.planned = false; unRender(); }
    else if (t.name === 'un-range') { un.range = t.value; unRender(); }
    else if (t.dataset.unRow) { t.checked ? un.ticked.add(t.dataset.unRow) : un.ticked.delete(t.dataset.unRow); $('un-apply').disabled = !(un.planned && un.ticked.size); $('un-sub').disabled = !un.ticked.size; }
    else if (t.dataset.unScope) { t.checked ? un.off.delete(t.dataset.unScope) : un.off.add(t.dataset.unScope); }
  });
  d.addEventListener('click', ev => {
    const t = ev.target.closest('button'); if (!t || !un) return; const tab = t.dataset.unTab, mv = t.dataset.unMv;
    if (tab) { un.tab = tab; unRender(); }
    else if (mv) {
      const [id, op] = mv.split(':'), set = id === 'k' ? un.kinds : un.usages, all = id === 'k' ? UNU.ALL.objects : UNU.ALL.usages, pick = side => [...d.querySelectorAll(`[data-un-list="${id}${side}"] option:checked`)].map(o => o.value);
      if (op === 'all') all.forEach(v => set.add(v)); else if (op === 'none') set.clear(); else if (op === 'add') pick('a').forEach(v => set.add(v)); else pick('s').forEach(v => set.delete(v));
      un.rows = []; un.planned = false; unRender();
    } else if (t.id === 'un-search') unRun(false);
    else if (t.id === 'un-replace') unRun(true);
    else if (t.id === 'un-apply') {
      const ids = [...un.ticked], spec = unSpec(true);
      unCommit(X => UNU.apply(X, spec, ids), n => { un.rows = []; un.planned = false; un.ticked = new Set(); un.msg = `${n} string(s) changed.`; unRender(); toast(`Find and Replace Names: ${n} string(s) changed.`, true); });
    } else if (t.id === 'un-sub') {
      askInput('Create Submodel', [{ key: 'n', label: 'Submodel name', value: `Search: ${un.find}`.slice(0, 60) }]).then(r => {
        if (!r) return; const name = (r.n || '').trim(), rows = un.rows.filter(x => un.ticked.has(x.id)), ids = UNU.memberIds(unRoot(), rows);
        if (!name) return void ($('unu').querySelector('p.chk-error').textContent = 'Give the submodel a name.'); if (!ids.length) return void ($('unu').querySelector('p.chk-error').textContent = 'None of the ticked results belongs to an entity or a view.');
        unCommit(X => createSubmodel(X, name, ids), () => { un.msg = `Submodel "${name}" created with ${ids.length} object(s).`; unRender(); renderTabs(); });
      });
    } else if (t.id === 'un-report') unReport();
    else if (t.id === 'un-close') d.close();
    else if (t.id === 'un-help') openHelp('naming');
  });
}
CMDS.universalNaming = () => unOpen();
