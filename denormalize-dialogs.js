// Denormalization Mapping wizards (page only), six of them: Cancel / Help / Back / Next / Finish; the last page names the mapping and
// describes it. Roll Up and Roll Down start from two related tables, Horizontal and Vertical Splits from one, Table Merges from unrelated tables with the same key, Column Mappings from a
// column picked in the explorer. The logic lives in denormalize.js (a mapping is a record on the physical model, applied when the physical model is derived).
// The Split by Columns page drags columns from Available Columns onto a target table; a pick-then-Enter keyboard path also places one and an x removes a placed column; the rich-text description is plain text; a mapping is deleted from its editor.
// A page script loaded after app.js and before shell.js: it shares M, sel, multi, commit, snap, validate, toast ...
let dnCol = null; // the column picked in the explorer (Column Mappings starts from it)
const dnSetCol = id => { dnCol = id || null; };
const dnCmd = k => 'dn' + k[0].toUpperCase() + k.slice(1);
const dnModel = () => physicalModel(M).M; // the physical model as the mappings leave it
const dnTables = D => [...new Set(multi.size ? [...multi] : sel ? [sel] : [])].filter(id => ent(D, id));
function dnCan(kind) { if (!phys() || ownedPhys()) return false; const D = dnModel(); return DN.available(D, dnTables(D), dnCol)[kind]; }
const dnOff = () => Object.fromEntries(DN.KINDS.map(k => [dnCmd(k), () => !dnCan(k)]));
let dnW = null;
const dnPages = k => ({ rollup: ['intro', 'rep', 'name'], rolldown: ['intro', 'name'], hsplit: ['count', 'names', 'keep', 'name'], vsplit: ['count', 'names', 'cols', 'keep', 'name'], merge: ['intro', 'merge', 'name'], colmap: ['intro', 'table', 'name'] }[k]);
const dnTitle = k => ({ rollup: 'Roll Up Denormalization Wizard', rolldown: 'Roll Down Denormalization Wizard', hsplit: 'Split by Rows Wizard', vsplit: 'Split by Columns Wizard', merge: 'Combine Tables Wizard', colmap: 'Column Remap Wizard' }[k]);
const dnErr = m => { $('dnw-err').textContent = m || ''; };
document.body.insertAdjacentHTML('beforeend', `<dialog id="dnw" class="wide"><h3 id="dnw-title"></h3><div id="dnw-body"></div><p id="dnw-err" class="err" role="alert"></p>
  <menu><button type="button" id="dnw-cancel">Cancel</button><button type="button" id="dnw-help">Help</button><button type="button" id="dnw-back">Back</button><button type="button" id="dnw-next">Next</button><button type="button" id="dnw-fin">Finish</button></menu></dialog>
  <dialog id="dne"><h3 id="dne-title">Table Reshaping</h3><div id="dne-body"></div><p id="dne-err" class="err" role="alert"></p>
  <menu><button type="button" id="dne-ok">OK</button><button type="button" id="dne-cancel">Cancel</button><button type="button" id="dne-del">Delete Reshaping</button><button type="button" id="dne-help">Help</button></menu></dialog>`);

async function dnStart(kind) {
  if (!dnCan(kind)) return toast('Table Reshaping needs the physical model and a suitable selection (see Help).');
  const D = dnModel(), ids = dnTables(D), tn = DN.tn;
  if (kind === 'colmap' && !(await askUndoable('A column remap cannot be undone, and it clears the undo history. Continue?', 'dnmap'))) return;
  const W = dnW = { kind, page: 0, pages: dnPages(kind), name: '', desc: '' };
  if (kind === 'rollup' || kind === 'rolldown') { const P = DN.parentOf(D, ids); W.parent = P.id; W.kids = ids.filter(i => i !== P.id); W.rep = DN.defaultRep(D, P.id, W.kids[0]); W.base = tn(P); }
  else if (kind === 'hsplit' || kind === 'vsplit') {
    const T = ent(D, ids[0]); if (T.id.length > 56) return toast('This table already comes from too many reshapings to be reshaped again.');
    Object.assign(W, { t: T.id, n: 2, parts: DN.splitParts(T, 2), drop: new Set(), cols: [new Set(), new Set()], base: tn(T) });
  } else if (kind === 'merge') { const B = ent(D, ids[0]); Object.assign(W, { tabs: ids, base: B.id, tn: tn(B), en: B.n, own: B.sc || '' }); W.nameBase = tn(B); }
  else { const e = D.e.find(x => x.a.some(a => a.id === dnCol)), a = e.a.find(x => x.id === dnCol); Object.assign(W, { col: a.id, colName: a.pn || a.n, from: e.id, to: '', base: a.pn || a.n }); }
  W.name = DN.defaultName(D, kind, W.nameBase || W.base); dnErr(); dnRender(); $('dnw').showModal();
}
const dnCols = (D, W) => { const T = ent(D, W.t); return T ? T.a.filter(a => !a.pk && !(a.fk)) : []; };
function dnKeepRows(D, W) { // Parent Table | Child Table | Foreign Keys | Keep? : one row per relationship and replicated table
  const T = ent(D, W.t), rows = [];
  W.parts.forEach((p, i) => { for (const r of D.r.filter(r => (r.p === T.id || r.c === T.id) && r.card !== 'N:M')) {
    const par = r.p === T.id ? p.tn : DN.tn(ent(D, r.p)), chi = r.c === T.id ? p.tn : DN.tn(ent(D, r.c)), ce = ent(D, r.c);
    rows.push({ key: r.id + ':' + (i + 1), par, chi, fks: ce.a.filter(a => fkLinks(a).some(l => l.rel === r.id)).map(a => a.pn || a.n).join(', ') });
  } });
  return rows;
}
function dnRender() {
  const W = dnW, D = dnModel(), page = W.pages[W.page], tn = DN.tn, ent1 = id => ent(D, id), list = ids => `<ul class="dn-list">${ids.map(i => `<li>${esc(tn(ent1(i)))}</li>`).join('')}</ul>`;
  $('dnw-title').textContent = `${dnTitle(W.kind)} - Page ${W.page + 1} of ${W.pages.length}`; // the caption counts the pages
  let h = '';
  if (page === 'intro') {
    if (W.kind === 'rollup') h = `<p>Roll up denormalization lets a parent table absorb its child tables' columns and foreign keys into one table; the parent's key stays the identifier. It works for related parent and child tables.</p><p>The selected parent table:</p>${list([W.parent])}<p>Will absorb the complete set of columns and foreign key relations from the following children:</p>${list(W.kids)}`;
    else if (W.kind === 'rolldown') h = `<p>Roll down denormalization merges a parent table's key, columns and foreign keys into its child tables; the key of the resulting table combines the parent's and the child's.</p><p>The selected parent table:</p>${list([W.parent])}<p>Its key, all its columns and its foreign keys go into these child tables:</p>${list(W.kids)}`;
    else if (W.kind === 'merge') h = `<p>Combine Tables joins two or more unrelated tables with identical keys into one table.</p><p>These tables will be merged into one:</p>${list(W.tabs)}`;
    else h = `<p>Column Remap copies a column to another table, so a query no longer needs a join.</p><p>The selected column will be remapped to another table:</p><ul class="dn-list"><li>${esc(W.colName)}</li></ul>`;
  } else if (page === 'rep') h = `<p>Set how many repeating groups of columns the new table gets. It starts at the cardinality of the relationship between parent and child.</p><label>Repeating groups: <input id="dn-rep" type="number" min="1" max="${DN.MAX_REP}" step="1" value="${W.rep}" data-w="rep"></label>`;
  else if (page === 'count') h = `<p><b>${W.kind === 'hsplit' ? 'Split by Rows' : 'Split by Columns'}</b></p><p>${W.kind === 'hsplit' ? 'Split by Rows spreads the rows of a large table over several tables that share its columns and keys, so each query reads less data.' : 'Split by Columns spreads the columns of a large table over several smaller tables, so each query reads less data. Each new table keeps the primary key of the original.'}</p><p>The selected table will be split ${W.kind === 'hsplit' ? 'by rows' : 'by columns'}: <b>${esc(W.base)}</b></p><label>Number of new tables: <input id="dn-n" type="number" min="2" max="${DN.MAX_PARTS}" step="1" value="${W.n}" data-w="n"></label>`;
  else if (page === 'names') h = `<p>Check the name of each new table. Two tables can have the same name only if their owners differ.</p><p>Tick Submodel to add a new table to the submodels that show the original.</p><table class="dn-grid"><thead><tr><th>Replicated Tables</th><th>Submodel</th><th>Table Name</th><th>Entity Name</th><th>Owner</th></tr></thead><tbody>`
    + `<tr><td>Original table</td><td></td><td>${esc(W.base)}</td><td>${esc(ent1(W.t).n)}</td><td>${esc(ent1(W.t).sc || '')}</td></tr>`
    + W.parts.map((p, i) => `<tr><td>${i + 1}</td><td><input type="checkbox" data-pt="${i}.sub" ${p.sub ? 'checked' : ''} aria-label="Submodel ${i + 1}"></td><td><input data-pt="${i}.tn" value="${esc(p.tn)}" maxlength="128" aria-label="Table name ${i + 1}"></td><td><input data-pt="${i}.en" value="${esc(p.en)}" maxlength="128" aria-label="Entity name ${i + 1}"></td><td><input data-pt="${i}.own" value="${esc(p.own || '')}" maxlength="128" aria-label="Owner ${i + 1}"></td></tr>`).join('') + '</tbody></table>';
  else if (page === 'cols') { const avail = dnCols(D, W), byId = Object.fromEntries(avail.map(a => [a.id, a])); // drag a column from Available Columns onto a target table; it is ADDED under that table and stays available
    h = `<p>Each new table gets the primary key and foreign key columns. Drag a column from the left list onto a table in the right list. A column can go to one table, several, all or none.</p>`
    + (avail.length ? `<div class="dn-panes"><div><b>Available Columns</b><ul class="dn-pane" id="dn-avail">${avail.map(a => `<li draggable="true" tabindex="0" data-av="${esc(a.id)}" class="${W.pick === a.id ? 'sel' : ''}">${esc(a.pn || a.n)}</li>`).join('')}</ul></div>`
      + `<div><b>Target Tables</b><ul class="dn-pane" id="dn-targets">${W.parts.map((p, i) => `<li data-tt="${i}" tabindex="0" title="Drop a column here">${esc(p.tn)}<ul>${[...W.cols[i]].filter(id => byId[id]).map(id => `<li data-tc="${i}|${esc(id)}">${esc(byId[id].pn || byId[id].n)} <button type="button" class="dn-rm" aria-label="Remove ${esc(byId[id].pn || byId[id].n)} from ${esc(p.tn)}">\u00d7</button></li>`).join('')}</ul></li>`).join('')}</ul></div></div>` : '<p class="hint">This table has no columns besides its keys.</p>'); }
  else if (page === 'keep') { const rows = dnKeepRows(D, W); h = `<p>Decide which relationships to keep after the denormalization.</p>` + (rows.length ? `<table class="dn-grid"><thead><tr><th>Parent Table</th><th>Child Table</th><th>Foreign Keys</th><th>Keep?</th></tr></thead><tbody>${rows.map(r => `<tr><td>${esc(r.par)}</td><td>${esc(r.chi)}</td><td>${esc(r.fks)}</td><td><input type="checkbox" data-keep="${esc(r.key)}" ${W.drop.has(r.key) ? '' : 'checked'} aria-label="Keep ${esc(r.par)} to ${esc(r.chi)}"></td></tr>`).join('')}</tbody></table>` : '<p class="hint">This table has no relationships.</p>'); }
  else if (page === 'merge') h = `<p>Set the name and owner of the merged table. Pick the table to take the starting values from.</p><label>Base table <select data-w="base">${W.tabs.map(i => `<option value="${esc(i)}" ${i === W.base ? 'selected' : ''}>${esc(tn(ent1(i)))}</option>`).join('')}</select></label>
    <label>New Table Name: <input data-w="tn" value="${esc(W.tn)}" maxlength="128"></label><label>New Entity Name: <input data-w="en" value="${esc(W.en)}" maxlength="128"></label><label>New Table Owner: <input data-w="own" value="${esc(W.own)}" maxlength="128"></label>`;
  else if (page === 'table') h = `<p>Choose the table to copy this column to. A table that already has a column with this name cannot be chosen.</p><div role="radiogroup" aria-label="Tables">${D.e.filter(e => e.id !== W.from).map(e => { const clash = e.a.some(a => (a.pn || a.n).toLowerCase() === W.colName.toLowerCase()); return `<label class="chk"><input type="radio" name="dn-to" value="${esc(e.id)}" data-w="to" ${W.to === e.id ? 'checked' : ''} ${clash ? 'disabled' : ''}> ${esc(tn(e))}${clash ? ' <span class="hint">(has this column)</span>' : ''}</label>`; }).join('')}</div>`;
  else h = `<label>Provide a name for this ${esc(DN.TITLE[W.kind].replace(/ Denormalization$/, ''))} Reshaping:<input id="dn-name" data-w="name" value="${esc(W.name)}" maxlength="128" list="dn-names"></label><datalist id="dn-names">${(M.dn || []).map(m => `<option value="${esc(m.n)}">`).join('')}</datalist>
    <label>Provide a description of this reshaping:<textarea id="dn-desc" data-w="desc" rows="6" maxlength="5000">${esc(W.desc)}</textarea></label>`;
  $('dnw-body').innerHTML = h;
  $('dnw-back').disabled = W.page === 0; const last = W.page === W.pages.length - 1; $('dnw-next').disabled = last; $('dnw-fin').disabled = !last;
}
function dnSet(path, v) { // one control of the wizard changed
  const W = dnW;
  if (path === 'n') { const n = Math.max(2, Math.min(DN.MAX_PARTS, parseInt(v, 10) || 2)); W.n = n; const T = ent(dnModel(), W.t), keep = W.parts.slice(0, n); W.parts = [...keep, ...DN.splitParts(T, n).slice(keep.length)]; W.cols = Array.from({ length: n }, (_, i) => W.cols[i] || new Set()); W.drop = new Set(); }
  else if (path === 'rep') W.rep = parseInt(v, 10) || 0;
  else if (path === 'base') { const B = ent(dnModel(), v); Object.assign(W, { base: v, tn: DN.tn(B), en: B.n, own: B.sc || '' }); dnRender(); }
  else if (path === 'to') W.to = v; else W[path] = v;
}
function dnNext() {
  const W = dnW, D = dnModel(), page = W.pages[W.page]; dnErr();
  if (page === 'rep' && !(Number.isInteger(W.rep) && W.rep >= 1 && W.rep <= DN.MAX_REP)) return dnErr(`The number of repeating groups is a whole number from 1 to ${DN.MAX_REP}.`);
  if (page === 'names') {
    const taken = new Set(D.e.filter(e => e.id !== W.t).map(e => (DN.tn(e) + '|' + (e.sc || '')).toLowerCase())), seen = new Set();
    for (const p of W.parts) {
      if (!p.tn.trim() || !p.en.trim()) return dnErr('Every replicated table needs a table name and an entity name.');
      if (CONTROL.test(p.tn + p.en + (p.own || '')) || (p.own || '').includes('.')) return dnErr('A name may not contain control characters, and an owner may not contain a dot.');
      const k = (p.tn.trim() + '|' + (p.own || '')).toLowerCase(); if (seen.has(k) || taken.has(k)) return dnErr(`The table name ${p.tn} is used twice: give one of them another owner.`); seen.add(k);
    }
  }
  if (page === 'merge') { if (!W.tn.trim() || !W.en.trim()) return dnErr('The merged table needs a table name and an entity name.'); if (CONTROL.test(W.tn + W.en + W.own) || W.own.includes('.')) return dnErr('A name may not contain control characters, and an owner may not contain a dot.'); }
  if (page === 'table' && !W.to) return dnErr('Select the table to map the column to.');
  W.page++; dnRender();
}
function dnRecord(W) {
  const part = p => ({ tn: p.tn.trim(), en: p.en.trim(), ...(p.own ? { own: p.own } : {}), ...(p.sub ? { sub: true } : {}) });
  const base = { id: uid(), kind: W.kind, n: W.name.trim(), ...(W.desc.trim() ? { d: W.desc } : {}) };
  if (W.kind === 'rollup') return { ...base, parent: W.parent, kids: W.kids, rep: W.rep };
  if (W.kind === 'rolldown') return { ...base, parent: W.parent, kids: W.kids };
  if (W.kind === 'merge') return { ...base, tabs: W.tabs, base: W.base, tn: W.tn.trim(), en: W.en.trim(), ...(W.own ? { own: W.own } : {}) };
  if (W.kind === 'colmap') return { ...base, col: W.col, to: W.to };
  return { ...base, t: W.t, parts: W.parts.map(part), ...(W.drop.size ? { drop: [...W.drop] } : {}), ...(W.kind === 'vsplit' ? { cols: W.cols.map(s => [...s]) } : {}) };
}
function dnFinish() {
  const W = dnW; dnErr(); if (!W.name.trim()) return dnErr('Give the reshaping a name.');
  const before = snap(), rec = dnRecord(W);
  M.dn = [...(M.dn || []), rec];
  const bad = validate(M) || (physicalModel(M).skipped.includes(rec.id) ? 'This reshaping does not fit the model.' : null);
  if (bad) { restoreM(before); return dnErr(bad.replace(/^unsafe SQL: /, '')); }
  warnIfLocked(); $('dnw').close(); sel = null; multi.clear(); dnCol = null;
  commit(); if (W.kind === 'colmap') resetHistory(); // a column mapping clears the undo history; the other five undo in one step
  panel(); draw(); toast(`${DN.TITLE[W.kind]}: ${rec.n}`, true); dnW = null;
}
$('dnw-cancel').addEventListener('click', () => { $('dnw').close(); dnW = null; });
$('dnw-help').addEventListener('click', () => openHelp('denormalization'));
$('dnw-back').addEventListener('click', () => { if (dnW.page > 0) { dnW.page--; dnErr(); dnRender(); } });
$('dnw-next').addEventListener('click', dnNext); $('dnw-fin').addEventListener('click', dnFinish);
$('dnw-body').addEventListener('input', ev => { const t = ev.target, w = t.dataset.w, pt = t.dataset.pt; if (w && t.type !== 'radio' && t.tagName !== 'SELECT') dnSet(w, t.value); if (pt) { const [i, k] = pt.split('.'); dnW.parts[+i][k] = t.type === 'checkbox' ? t.checked : t.value; } });
$('dnw-body').addEventListener('change', ev => {
  const t = ev.target, w = t.dataset.w; if (w && (t.type === 'radio' || t.tagName === 'SELECT')) dnSet(w, t.value);
  if (t.dataset.pt && t.type === 'checkbox') { const [i, k] = t.dataset.pt.split('.'); dnW.parts[+i][k] = t.checked; }
  if (t.dataset.keep) (t.checked ? dnW.drop.delete(t.dataset.keep) : dnW.drop.add(t.dataset.keep));
});
const dnPlace = (i, id) => { if (!id || !dnW.cols[i]) return; dnW.cols[i].add(id); dnRender(); }; // Enter on a target table drops the picked column (keyboard); the x removes one
$('dnw-body').addEventListener('click', ev => {
  const rm = ev.target.closest('.dn-rm'), av = ev.target.closest('[data-av]');
  if (rm) { const [i, id] = rm.parentNode.dataset.tc.split('|'); dnW.cols[+i].delete(id); dnRender(); } else if (av) { dnW.pick = av.dataset.av; dnRender(); $('dnw-body').querySelector(`[data-av="${CSS.escape(av.dataset.av)}"]`).focus(); }
});
$('dnw-body').addEventListener('dragstart', ev => { const av = ev.target.closest('[data-av]'); if (av) { ev.dataTransfer.setData('text/plain', av.dataset.av); ev.dataTransfer.effectAllowed = 'copy'; } });
$('dnw-body').addEventListener('dragover', ev => { if (ev.target.closest('[data-tt]')) ev.preventDefault(); });
$('dnw-body').addEventListener('drop', ev => { const tt = ev.target.closest('[data-tt]'); if (tt) { ev.preventDefault(); dnPlace(+tt.dataset.tt, ev.dataTransfer.getData('text/plain')); } });
$('dnw-body').addEventListener('keydown', ev => { const tt = ev.target.closest('[data-tt]'); if (tt && ev.target === tt && ev.key === 'Enter') { ev.preventDefault(); dnPlace(+tt.dataset.tt, dnW.pick); } });
$('dnw').addEventListener('cancel', () => { dnW = null; });

// ---- the mapping's own editor: Selected Table, Table Information, Name and Definition
let dnEd = null;
function dnEdit(id) {
  const rec = (M.dn || []).find(m => m.id === id); if (!rec) return;
  const d = DN.describe(M).find(x => x.id === id);
  dnEd = { id, n: rec.n, d: rec.d || '', parts: (rec.parts || []).map(p => ({ ...p })), tn: rec.tn || '', en: rec.en || '', own: rec.own || '' }; dnErr(); $('dne-err').textContent = '';
  const list = a => a.length ? `<ul class="dn-list">${a.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="hint">(none)</p>';
  $('dne-title').textContent = DN.TITLE[rec.kind];
  $('dne-body').innerHTML = `<fieldset><legend>Selected Table</legend><p>Pre-map State</p>${list(d.pre)}<p>Post-map State</p>${list(d.post)}${d.applies ? '' : '<p class="chk-error">This reshaping no longer fits the model (a table it uses is gone) and is not applied.</p>'}</fieldset>`
    + (rec.kind === 'merge' ? `<fieldset><legend>Table Information</legend><label>Table Name <input data-e="tn" value="${esc(dnEd.tn)}" maxlength="128"></label><label>Entity Name <input data-e="en" value="${esc(dnEd.en)}" maxlength="128"></label><label>Owner <input data-e="own" value="${esc(dnEd.own)}" maxlength="128"></label></fieldset>` : '')
    + (rec.parts ? `<fieldset><legend>Table Information</legend><table class="dn-grid"><thead><tr><th>Affected Tables</th><th>Table Name</th><th>Entity Name</th><th>Owner</th></tr></thead><tbody>${dnEd.parts.map((p, i) => `<tr><td>${i + 1}</td><td><input data-ep="${i}.tn" value="${esc(p.tn)}" maxlength="128" aria-label="Table name ${i + 1}"></td><td><input data-ep="${i}.en" value="${esc(p.en)}" maxlength="128" aria-label="Entity name ${i + 1}"></td><td><input data-ep="${i}.own" value="${esc(p.own || '')}" maxlength="128" aria-label="Owner ${i + 1}"></td></tr>`).join('')}</tbody></table></fieldset>` : '')
    + `<fieldset><legend>Name and Definition</legend><label>Name <input data-e="n" value="${esc(dnEd.n)}" maxlength="128"></label><label>Description <textarea data-e="d" rows="5" maxlength="5000">${esc(dnEd.d)}</textarea></label></fieldset>`;
  $('dne').showModal();
}
$('dne-body').addEventListener('input', ev => { const t = ev.target; if (t.dataset.e) dnEd[t.dataset.e] = t.value; if (t.dataset.ep) { const [i, k] = t.dataset.ep.split('.'); dnEd.parts[+i][k] = t.value; } });
$('dne-cancel').addEventListener('click', () => $('dne').close());
$('dne-help').addEventListener('click', () => openHelp('denormalization'));
$('dne-del').addEventListener('click', () => { // the original tables are back (the physical model is derived): one undo step
  const before = snap(); M.dn = (M.dn || []).filter(m => m.id !== dnEd.id); if (!M.dn.length) delete M.dn;
  const bad = validate(M); if (bad) { restoreM(before); return ($('dne-err').textContent = bad); }
  $('dne').close(); sel = null; multi.clear(); commit(); panel(); draw();
});
$('dne-ok').addEventListener('click', () => {
  const before = snap(), rec = (M.dn || []).find(m => m.id === dnEd.id); if (!rec) return $('dne').close();
  if (!dnEd.n.trim()) return ($('dne-err').textContent = 'Give the reshaping a name.');
  rec.n = dnEd.n.trim(); if (dnEd.d.trim()) rec.d = dnEd.d; else delete rec.d;
  if (rec.parts) rec.parts = dnEd.parts.map(p => ({ tn: p.tn.trim(), en: p.en.trim(), ...(p.own ? { own: p.own } : {}), ...(p.sub ? { sub: true } : {}) }));
  if (rec.kind === 'merge') { rec.tn = dnEd.tn.trim(); rec.en = dnEd.en.trim(); if (dnEd.own) rec.own = dnEd.own; else delete rec.own; }
  const bad = validate(M); if (bad) { restoreM(before); return ($('dne-err').textContent = bad.replace(/^unsafe SQL: /, '')); }
  $('dne').close(); commit(); panel(); draw();
});
// ---- commands, the submenu of a table's context menu, the explorer's section
Object.assign(CMDS, Object.fromEntries(DN.KINDS.map(k => [dnCmd(k), () => dnStart(k)])));
const dnMenu = () => DN.KINDS.filter(k => k !== 'colmap').map(k => ({ label: { rollup: 'Roll Up…', rolldown: 'Roll Down…', hsplit: 'Split by Rows…', vsplit: 'Split by Columns…', merge: 'Combine Tables…' }[k], run: () => dnStart(k), disabled: () => !dnCan(k) }));
const dnSectionRows = () => (M.dn || []).map(m => `<div class="ex-row" data-dn="${esc(m.id)}" role="treeitem" tabindex="0" title="Edit this reshaping"><span class="tw"></span>${esc(m.n)} <span class="hint">${esc(DN.TITLE[m.kind])}</span></div>`);
