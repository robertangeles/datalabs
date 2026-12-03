// Data Lineage (page script, loaded after entityeditor.js and dictionary-dialogs.js: it shares app.js's globals M, commit, snap, validate, esc, ask,
// toast, SH and the editors' helpers). The behaviour is in lineage.js and the drawing in data-flow.js; this file is only the dialogs: the Data Lineage explorer tab, the Data Flow
// window (tables are dragged onto it), the Transformation Editor, the Data Movement Rule editor, Data Source Properties, the source table editor, Data Movement Properties, the
// Data Lineage tabs of the entity/table and attribute editors, and the mapping editor.
// Every dialog edits a COPY; OK writes it as one undo step if the whole model still validates (lnApply), Cancel throws it away.
const LN = LIN; // the page's lineage module (lineage.js calls itself LIN here)
const LNS = { open: new Set(['flows', 'rules', 'src', 'local', 'local:L', 'other']), byType: false, flow: null, tool: null, sel: new Set(), pendA: null, drag: null, tab: {}, rs: {} };
// Every lineage dialog has OK, Cancel and Help; Help opens the Data lineage article.
document.addEventListener('click', ev => { if (ev.target.closest('[data-lnhelp]')) openHelp('lineage'); });
const lnC = o => JSON.parse(JSON.stringify(o)), lnLc = s => String(s).toLowerCase();
const lnDlg = (id, cls) => { let d = $(id); if (!d) { d = document.createElement('dialog'); d.id = id; if (cls) d.className = cls; d.addEventListener('submit', ev => ev.preventDefault()); document.body.appendChild(d); } return d; }; // Enter in a field must not close the dialog
// Change the model, check it as the file boundary would, and undo the change if it does not hold. -> an error sentence, or null
function lnApply(fn) {
  const before = snap();
  try { fn(); const bad = validate(M); if (bad) throw new Error(bad.replace(/^unsafe SQL: /, '')); } catch (e) { restoreM(before); return e.message; }
  commit(); SH.exRender(); return null;
}
const lnModelName = () => (phys() && (M.physical || []).find(p => p.id === M.pm) ? (M.physical.find(p => p.id === M.pm)).n : 'Logical');
const lnTabs = (names, cur, attr) => `<div class="ee-tabs" role="tablist">${names.map(([k, t, off]) => `<button type="button" role="tab" ${off ? 'disabled aria-disabled="true"' : `${attr}="${esc(k)}"`} class="${cur === k ? 'on' : ''}" aria-selected="${cur === k}">${esc(t)}</button>`).join('')}</div>`;
const lnTyped = (id, label, val, o = {}) => `<label>${label}<input data-lf="${id}" value="${esc(val ?? '')}" ${o.max ? `maxlength="${o.max}"` : ''} ${o.list ? `list="${o.list}"` : ''} ${o.off ? 'disabled' : ''}></label>`;

// A small dialog asking for one name (Create Data Flow, Edit Data Flow). -> the text, or null
function lnPrompt(title, label, value = '', ok = 'OK') {
  const d = lnDlg('lnname');
  d.innerHTML = `<form method="dialog"><h3>${esc(title)}</h3><label>${esc(label)}<input id="lnname-v" value="${esc(value)}" maxlength="200" autocomplete="off"></label><p class="chk-error" id="lnname-err" role="alert"></p><menu><button type="button" id="lnname-ok" disabled>${esc(ok)}</button><button type="button" id="lnname-cancel">Cancel</button></menu></form>`;
  const v = $('lnname-v'), okb = $('lnname-ok'); okb.disabled = !v.value.trim();
  return new Promise(res => {
    let out = null; const fin = () => { d.close(); };
    v.addEventListener('input', () => { okb.disabled = !v.value.trim(); }); v.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); if (!okb.disabled) okb.click(); } });
    okb.addEventListener('click', () => { out = v.value.trim(); fin(); }); $('lnname-cancel').addEventListener('click', fin);
    d.addEventListener('close', () => res(out), { once: true }); d.showModal(); v.focus(); v.select();
  });
}

// ---------------------------------------------------------------- the Data Lineage explorer tab
const lnRow = (attr, label, depth, o = {}) => `<div class="ex-row ln${o.on ? ' on' : ''}" ${attr} ${o.drag ? 'draggable="true"' : ''} role="treeitem" tabindex="0" style="padding-left:${6 + depth * 14}px;${o.bold ? 'font-weight:700' : ''}"><span class="tw">${o.tw || ''}</span>${esc(label)}${o.hint !== undefined && o.hint !== '' ? ` <span class="hint">${esc(o.hint)}</span>` : ''}</div>`;
function lnTreeHtml() {
  const open = k => LNS.open.has(k), node = (k, label, depth, hint) => lnRow(`data-ln="n:${esc(k)}"`, label, depth, { tw: open(k) ? '▾' : '▸', hint });
  const tableRows = (list, mk) => list.map(mk).join(''); // every table (no cap: a source system can have thousands)
  let h = `<div class="ex-root"><b>Data Lineage</b></div>` + node('flows', 'Data Flows', 0, '') + (open('flows') ? (M.dflows || []).map(df => lnRow(`data-ln="df:${esc(df.id)}"`, df.n, 1, { bold: LNS.flow === df.id, on: LNS.flow === df.id })).join('') : '');
  const rules = [...(M.dmrules || [])].sort((a, b) => (LNS.byType ? LN.ruleTypeLabel(a.type).localeCompare(LN.ruleTypeLabel(b.type)) : 0) || a.n.localeCompare(b.n));
  h += node('rules', 'Transfer Details Rule', 0, '') + (open('rules') ? rules.map(r => lnRow(`data-ln="rule:${esc(r.id)}"`, r.n, 1, { hint: LN.ruleTypeLabel(r.type) })).join('') : '');
  h += node('src', 'Data Sources', 0, '');
  if (open('src')) {
    h += node('local', 'Local Models', 1, '');
    if (open('local')) {
      const ents = [...M.e].sort((a, b) => a.n.localeCompare(b.n)), tabs = [...M.e].sort((a, b) => tname(a).localeCompare(tname(b)));
      h += node('local:L', 'Logical', 2, '') + (open('local:L') ? node('ents:L', `Entities (${M.e.length})`, 3, '') + (open('ents:L') ? tableRows(ents, e => lnRow(`data-ln="e:${esc(e.id)}"`, e.n, 4, { drag: 1 }), 4) : '') : '');
      for (const p of M.physical || []) h += node('local:' + p.id, p.n, 2, '') + (open('local:' + p.id) ? node('ents:' + p.id, `Tables (${M.e.length})`, 3, '') + (open('ents:' + p.id) ? tableRows(tabs, e => lnRow(`data-ln="e:${esc(e.id)}"`, tname(e), 4, { drag: 1 }), 4) : '') : '');
    }
    h += node('other', 'Other Sources', 1, '');
    if (open('other')) for (const s of M.systems || []) {
      h += node('s:' + s.id, s.n, 2, LN.typeOf(s) === 'physical' ? '' : (LN.SRC_TYPES.find(x => x[0] === LN.typeOf(s)) || [0, ''])[1]);
      if (open('s:' + s.id)) {
        const ts = [...(s.tables || [])].sort((a, b) => a.n.localeCompare(b.n));
        h += node('st:' + s.id, `Tables (${ts.length})`, 3, '') + (open('st:' + s.id) ? tableRows(ts, t => lnRow(`data-ln="t:${esc(s.id)}:${encodeURIComponent(t.n)}"`, t.n, 4, { drag: 1 }), 4) : '') + lnRow('', 'Views', 3, { hint: '0' });
      }
    }
  }
  return h;
}
// the model's explorer tab was chosen: with no data flow yet the person is asked whether to create one
async function lnTabOpened() {
  if ((M.dflows || []).length || LNS.asking) return;
  LNS.asking = true; const yes = await ask('There are no data flows to show yet. Create one now?', 'Yes', 'No'); LNS.asking = false;
  if (yes) lnCreateFlow();
}
async function lnCreateFlow() {
  if (!(await askUndoable('Creating a data flow cannot be undone, and it clears the undo history. Continue?', 'dflow'))) return;
  const n = await lnPrompt('Add Data Lineage Data Flow', 'Name:', '', 'OK'); if (!n) return;
  let df; const err = lnApply(() => { df = LN.addDataFlow(M, { n }); }); if (err) return toast(err); resetHistory();
  SH.X.tab = 'lineage'; lnOpenFlow(df.id);
}
async function lnRenameFlow(id) {
  const df = LN.dflow(M, id); if (!df) return; const n = await lnPrompt('Edit Data Flow', 'Data Flow Name:', df.n); if (!n) return;
  const err = lnApply(() => { LN.dflow(M, id).n = n; }); if (err) toast(err); lnwRender();
}
function lnDeleteFlow(id) { ask('Delete this data flow, with its transformations and streams?', 'Yes', 'No').then(y => { if (!y) return; if (LNS.flow === id) lnwClose(); lnApply(() => LN.delDataFlow(M, id)); }); }

function lnTreeMenu(kind, id) {
  const exp = k => ({ label: 'Expand\\Collapse', run: () => { LNS.open.has(k) ? LNS.open.delete(k) : LNS.open.add(k); SH.exRender(); } });
  if (kind === 'n') {
    if (id === 'flows') return [{ label: 'Create Data Flow', run: lnCreateFlow }, exp(id)];
    if (id === 'rules') return [{ label: 'New Transfer Details Rule...', run: () => lnRuleEdit() }, { label: 'Sort by Type', run: () => { LNS.byType = !LNS.byType; SH.exRender(); } }, exp(id)];
    if (id === 'other') return [{ label: 'Import New Source...', run: lnImportMenu }, { label: 'New Source...', run: () => lnSrcEdit() }, exp(id)];
    if (id.startsWith('s:')) return [...lnTreeMenu('s', id.slice(2)), { sep: 1 }, exp(id)];
    if (id.startsWith('st:')) return [{ label: 'New Table ...', run: () => lnTableEdit(id.slice(3)) }, exp(id)];
    if (id.startsWith('local:')) return [{ label: 'Transfer Details...', run: () => lnDmpEdit(id.slice(6)) }, exp(id)];
    return [exp(id)];
  }
  if (kind === 'df') return [{ label: 'Open Data Flow', run: () => lnOpenFlow(id) }, { label: 'Edit Data Flow', run: () => lnRenameFlow(id) }, { label: 'Delete Data Flow', run: () => lnDeleteFlow(id) }];
  if (kind === 'rule') return [{ label: 'Edit Transfer Details Rule...', run: () => lnRuleEdit(id) }, { label: 'Delete Transfer Details Rule', run: () => ask('Delete this transfer details rule? It is unbound from everything it is bound to.', 'Yes', 'No').then(y => y && lnApply(() => LN.delRule(M, id))) }];
  if (kind === 's') return [{ label: 'Edit Data Source...', run: () => lnSrcEdit(id) }, { label: 'Delete Data Source', run: () => ask('Delete this source and every mapping and data flow component that uses it?', 'Yes', 'No').then(y => y && lnApply(() => delSystem(M, id))) }];
  if (kind === 't') { const [s, t] = id.split(/:(.*)/s); return [{ label: 'Edit Table...', run: () => lnTableEdit(s, decodeURIComponent(t)) }, { label: 'Delete Table', run: () => ask('Delete this table from the source?', 'Yes', 'No').then(y => y && lnApply(() => { const sys = M.systems.find(x => x.id === s); sys.tables = sys.tables.filter(x => lnLc(x.n) !== lnLc(decodeURIComponent(t))); pruneFlows(M); })) }]; }
  return null;
}
const lnExEl = $('explorer');
lnExEl.addEventListener('click', ev => { // (a double click is read from the second click: the first one may redraw the tree)
  const r = ev.target.closest('[data-ln]'); if (!r) return; const [k, id] = r.dataset.ln.split(/:(.*)/s);
  if (ev.detail >= 2) {
    if (k === 'rule') lnRuleEdit(id); else if (k === 'n' && id.startsWith('s:')) lnSrcEdit(id.slice(2)); else if (k === 't') { const [s, t] = id.split(/:(.*)/s); lnTableEdit(s, decodeURIComponent(t)); } else if (k === 'df') lnOpenFlow(id);
    return;
  }
  if (k === 'n') { LNS.open.has(id) ? LNS.open.delete(id) : LNS.open.add(id); SH.exRender(); } else if (k === 'df') lnOpenFlow(id);
});
lnExEl.addEventListener('contextmenu', ev => {
  const r = ev.target.closest('[data-ln]');
  if (r) { const [k, id] = r.dataset.ln.split(/:(.*)/s), items = lnTreeMenu(k, id); if (items) { ev.preventDefault(); SH.contextMenu(items, ev.clientX, ev.clientY); } return; }
  // (the model row's menu is the shell's: Data Movement Properties is one of its items)
});
lnExEl.addEventListener('dragstart', ev => { const r = ev.target.closest('[draggable][data-ln]'); if (r) { LNS.drag = r.dataset.ln; ev.dataTransfer.setData('text/plain', 'ln:' + r.dataset.ln); ev.dataTransfer.effectAllowed = 'copy'; } });
lnExEl.addEventListener('keydown', ev => { const r = ev.target.closest('[data-ln]'); if (r && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); r.click(); } });
function lnImportMenu() {
  const load = async fn => {
    const r = await fn(); if (!r) return; if (r.error) return toast(r.error);
    const n = await lnPrompt('Import New Source', 'Name:', 'Imported source'); if (!n) return;
    const err = lnApply(() => { const s = LN.addSource(M, { n, type: 'physical' }); s.tables = LN.snapshot(r.model); migrateLineage(M); }); if (err) toast(err);
  };
  SH.contextMenu([{ label: 'From a model file…', run: () => load(() => api.pickModel()) }, { label: 'From a SQLite file…', run: () => load(() => api.reverseSqlite()) }, { label: 'From a SQL file…', run: () => load(() => api.importDdl({ dialect: tgt() })) }], 200, 200);
}

// ---------------------------------------------------------------- the Data Flow window
const lnw = document.createElement('div'); lnw.id = 'lnwin'; lnw.hidden = true; lnw.tabIndex = -1;
lnw.innerHTML = `<div class="lnw-bar"><b id="lnw-title"></b><span class="lnw-status">Data Flow</span><span class="lnw-tools"><button type="button" data-lnw="select" title="Select (Esc)">Select</button><button type="button" data-lnw="tr" title="Insert Transformation: click the window">Transformation</button><button type="button" data-lnw="st" title="Insert Data Stream: click a source, then its target">Data Stream</button><button type="button" data-lnw="close">Close</button></span></div><p class="lnw-hint" id="lnw-hint"></p><div class="lnw-cv" id="lnw-cv"></div>`;
$('stage').appendChild(lnw);
const lnwDf = () => LN.dflow(M, LNS.flow), lnwCv = $('lnw-cv');
function lnOpenFlow(id) { if (!LN.dflow(M, id)) return; LNS.flow = id; LNS.sel = new Set(); LNS.tool = null; LNS.pendA = null; SH.X.tab = 'lineage'; lnw.hidden = false; lnwRender(); SH.exRender(); }
function lnwClose() { LNS.flow = null; lnw.hidden = true; SH.exRender(); }
function lnwRender() {
  const df = lnwDf(); if (!df) { lnw.hidden = true; return; }
  $('lnw-title').textContent = `${M.name || (cur ? base(cur) : 'Untitled')} - Data Flow Model View: ${df.n}`;
  lnwCv.innerHTML = DFL.svg(M, df, { selected: LNS.sel, w: lnwCv.clientWidth - 4, h: lnwCv.clientHeight - 4 });
  lnw.querySelectorAll('[data-lnw]').forEach(b => b.classList.toggle('on', b.dataset.lnw === (LNS.tool || 'select')));
  $('lnw-hint').textContent = LNS.tool === 'tr' ? 'Click the window to place a transformation.' : LNS.tool === 'st' ? (LNS.pendA ? 'Click the object the data stream goes to.' : 'Click the object the data stream starts at.') : df.cm.length || df.tr.length ? '' : 'Drag tables from Data Sources onto this window, then insert transformations and data streams.';
}
function lnwUpdate() { if (!lnw.hidden) { if (!lnwDf()) { lnw.hidden = true; LNS.flow = null; } else lnwRender(); } } // called by app.js draw() after every change, undo and redo too
const lnwPt = ev => { const r = lnwCv.getBoundingClientRect(); return { x: ev.clientX - r.left + lnwCv.scrollLeft, y: ev.clientY - r.top + lnwCv.scrollTop }; };
const lnwBox = id => DFL.boxes(M, lnwDf()).find(b => b.id === id);
function lnwSetTool(t) { LNS.tool = t === 'select' ? null : t; LNS.pendA = null; lnwRender(); }
lnw.addEventListener('click', ev => {
  const b = ev.target.closest('[data-lnw]'); if (!b) return;
  if (b.dataset.lnw === 'close') lnwClose(); else lnwSetTool(b.dataset.lnw);
});
function lnwAddTransformation(pt) {
  const df = lnwDf(); let t; const err = lnApply(() => { t = LN.addTransformation(M, LN.dflow(M, df.id), { x: pt.x - 100, y: pt.y - 30 }); }); if (err) return toast(err);
  LNS.tool = null; LNS.sel = new Set([t.id]); lnwRender(); setTimeout(() => lnwRename(t.id), 0);
}
// the transformation's name is edited where it is, preselected: Enter keeps it
function lnwRename(id) {
  const b = lnwBox(id); if (!b) return; const df = lnwDf(), t = df.tr.find(x => x.id === id), inp = document.createElement('input');
  inp.value = t.n; inp.maxLength = 200; inp.className = 'lnw-rename'; inp.style.cssText = `left:${b.x + 4}px;top:${b.y + 2}px;width:${b.w - 8}px`; inp.setAttribute('aria-label', 'Transformation name');
  lnwCv.appendChild(inp); inp.focus(); inp.select(); let done = false;
  const fin = save => { if (done) return; done = true; const v = inp.value.trim(); inp.remove(); if (save && v && v !== t.n) lnApply(() => { LN.dflow(M, df.id).tr.find(x => x.id === id).n = v; }); lnwRender(); };
  inp.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); fin(true); } else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fin(false); } }); inp.addEventListener('blur', () => fin(true));
}
lnwCv.addEventListener('mousedown', ev => {
  if (ev.button !== 0 || ev.target.closest('.lnw-rename')) return;
  const df = lnwDf(), pt = lnwPt(ev), g = ev.target.closest('[data-id]'), st = ev.target.closest('[data-st]'); lnw.focus();
  if (LNS.tool === 'tr') { if (!g) { ev.preventDefault(); lnwAddTransformation(pt); } return; } // no default: it would move the focus off the name being edited
  if (LNS.tool === 'st') {
    if (!g) return;
    if (!LNS.pendA) { LNS.pendA = g.dataset.id; LNS.sel = new Set([g.dataset.id]); return lnwRender(); }
    const a = LNS.pendA, b = g.dataset.id; LNS.pendA = null; LNS.tool = null; // one stream per click of the button
    let s; const err = lnApply(() => { s = LN.connectStream(M, LN.dflow(M, df.id), a, b); }); if (err) toast(err); LNS.sel = new Set(s ? [s.id] : []); return lnwRender();
  }
  if (g && ev.detail >= 2 && df.tr.some(x => x.id === g.dataset.id)) { ev.preventDefault(); return lnTrEdit(LNS.flow, g.dataset.id); } // (a double click is read here: the first click redraws the window, so the browser sees two different elements)
  if (g) {
    const id = g.dataset.id, c = df.cm.find(x => x.id === id) || df.tr.find(x => x.id === id); LNS.sel = new Set([id]); LNS.move = { id, dx: pt.x - c.x, dy: pt.y - c.y, moved: false, before: snap() }; lnwRender();
  } else { LNS.sel = new Set(st ? [st.dataset.st] : []); lnwRender(); }
});
document.addEventListener('mousemove', ev => {
  const m = LNS.move; if (!m) return; const df = lnwDf(), c = df && (df.cm.find(x => x.id === m.id) || df.tr.find(x => x.id === m.id)); if (!c) return;
  const pt = lnwPt(ev), x = Math.round(pt.x - m.dx), y = Math.round(pt.y - m.dy); if (x === c.x && y === c.y) return; c.x = x; c.y = y; m.moved = true; lnwRender();
});
document.addEventListener('mouseup', () => { const m = LNS.move; LNS.move = null; if (m && m.moved) { const bad = validate(M); if (bad) { restoreM(m.before); toast(bad); } else commit(); lnwRender(); } });
lnwCv.addEventListener('dragover', ev => { if (LNS.drag) { ev.preventDefault(); ev.dataTransfer.dropEffect = 'copy'; } });
lnwCv.addEventListener('drop', ev => {
  const v = ev.dataTransfer.getData('text/plain'); LNS.drag = null; if (!v.startsWith('ln:')) return; ev.preventDefault();
  const [k, id] = v.slice(3).split(/:(.*)/s), pt = lnwPt(ev); let ep = null;
  if (k === 'e') ep = { e: id }; else if (k === 't') { const [s, t] = id.split(/:(.*)/s); ep = { s, t: decodeURIComponent(t) }; }
  if (!ep) return;
  const err = lnApply(() => { LN.addComponent(M, lnwDf(), ep, pt.x - DFL.W / 2, pt.y - 10); }); if (err) toast(err); lnwRender();
});
// The data flow window's menus list their items in order; the ones whose feature this tool lacks are greyed (no separators are drawn).
const lnNA = labels => labels.map(label => ({ label, disabled: () => true, title: 'Not available in Archos DataLabs' }));
lnwCv.addEventListener('contextmenu', ev => {
  ev.preventDefault(); const df = lnwDf(), pt = lnwPt(ev), g = ev.target.closest('[data-id]'), st = ev.target.closest('[data-st]'), id = g && g.dataset.id;
  let items;
  if (st) {
    const s = df.st.find(x => x.id === st.dataset.st); LNS.sel = new Set([s.id]); lnwRender();
    items = [...lnNA(['Layout Data Stream', 'Straighten Data Stream', 'Reset To Default Docking Position', 'Remove Bend', 'Remove All Bends', 'Comments...']), { label: 'Navigate to Parent', run: () => { LNS.sel = new Set([s.a]); lnwRender(); } }, { label: 'Navigate to Child', run: () => { LNS.sel = new Set([s.b]); lnwRender(); } }, { label: 'Delete Data Stream', run: () => lnApply(() => LN.delStream(LN.dflow(M, df.id), s.id)) }, ...lnNA(['Object Locking', 'Version History'])];
  } else if (id && df.tr.some(t => t.id === id)) { LNS.sel = new Set([id]); lnwRender(); items = [{ label: 'Edit Transformation...', run: () => lnTrEdit(df.id, id) }, { label: 'Delete Transformation', run: () => lnApply(() => LN.delTransformation(LN.dflow(M, df.id), id)) }, ...lnNA(['Align Objects', 'Resize', 'Comments', 'Cut', 'Copy'])]; }
  else if (id) { LNS.sel = new Set([id]); lnwRender(); items = [{ label: 'Delete Component', run: () => lnApply(() => LN.delComponent(M, LN.dflow(M, df.id), id)) }, ...lnNA(['Align Objects', 'Resize', 'Comments...', 'Object Locking'])]; }
  else items = [{ label: 'Select', run: () => lnwSetTool('select') }, { label: 'Insert Transformation', run: () => lnwAddTransformation(pt) }, { label: 'Insert Data Stream', run: () => lnwSetTool('st') }, { label: 'Edit Data Flow', run: () => lnRenameFlow(df.id) }, { sep: 1 }, { label: 'Generate Reports...', run: () => CMDS.doc && CMDS.doc() }, ...lnNA(['Diagram And Object Display Options...', 'Zoom Level', 'Zoom Window', 'Colors & Fonts...', 'Align Objects', 'Print Model...'])]; // the rest of the canvas menu; the features this window lacks are greyed
  SH.contextMenu(items, ev.clientX, ev.clientY);
});
lnw.addEventListener('keydown', ev => {
  if (ev.target.closest('input,textarea,select')) return;
  if (ev.key === 'Escape') { lnwSetTool('select'); } else if ((ev.key === 'Delete' || ev.key === 'Backspace') && LNS.sel.size) {
    const df = lnwDf(), id = [...LNS.sel][0]; ev.preventDefault();
    lnApply(() => { const d = LN.dflow(M, df.id); if (d.st.some(s => s.id === id)) LN.delStream(d, id); else if (d.tr.some(t => t.id === id)) LN.delTransformation(d, id); else LN.delComponent(M, d, id); }); LNS.sel = new Set();
  }
});

// ---------------------------------------------------------------- rules bound to an object (Available Rules | > < | Rule Name, Value, Type)
// host = {get(): the bindings [{r, v?}], set(list), st: {sel, row}}. The same pane serves tables, columns, transformations and source tables.
function lnRulesHtml(host) {
  const rules = [...(M.dmrules || [])].sort((a, b) => a.n.localeCompare(b.n)), st = host.st, bound = LN.boundRules(M, host.get());
  return `<div class="bp"><div><b>Available Rules</b><ul class="plist"><li class="hint">Data Lineage</li><li class="hint" style="padding-left:18px">Transfer Details Rules</li>${rules.map(r => `<li data-lnr="sel:${esc(r.id)}" class="${st.sel === r.id ? 'on' : ''}" style="padding-left:32px">${esc(r.n)}</li>`).join('')}</ul></div>
    <div class="bp-mid"><button type="button" data-lnr="add" title="Bind" aria-label="Bind">&#9658;</button><button type="button" data-lnr="del" title="Unbind" aria-label="Unbind">&#9668;</button></div>
    <div><table><tr><th>Rule Name</th><th>Value</th><th>Type</th></tr>${bound.map(b => `<tr data-lnr="row:${esc(b.rule.id)}" class="${st.row === b.rule.id ? 'on' : ''}" title="Double-click to override the value for this object"><td>${esc(b.rule.n)}</td><td>${esc(clipText(b.shown))}${b.v !== undefined ? ' <span class="hint">(override)</span>' : ''}</td><td>${esc(LN.ruleTypeLabel(b.rule.type))}</td></tr>`).join('') || '<tr><td colspan="3" class="hint">No rule is bound.</td></tr>'}</table></div></div>`;
}
const clipText = s => (String(s).length > 60 ? String(s).slice(0, 59) + '…' : String(s));
// -> true when the event was one of the pane's (the caller re-renders)
function lnRulesEvent(ev, host) {
  const b = ev.target.closest('[data-lnr]'); if (!b) return false; const [a, id] = b.dataset.lnr.split(/:(.*)/s), st = host.st;
  if (ev.type !== 'click') return false;
  if (ev.detail >= 2 && a === 'row') { lnOverride(host, id); return false; } // double-click: the Value Override Editor (the first click redrew the pane, so this is read from the click)
  if (a === 'sel') st.sel = id; else if (a === 'row') st.row = id;
  else if (a === 'add' && st.sel) host.set(LN.bindRule(host.get(), st.sel)); else if (a === 'del' && st.row) { host.set(LN.unbindRule(host.get(), st.row)); st.row = null; }
  return true;
}
// Value Override Editor: this object's own value for a bound rule
function lnOverride(host, ruleId) {
  const rule = (M.dmrules || []).find(r => r.id === ruleId), cur = (host.get() || []).find(b => b.r === ruleId); if (!rule) return;
  const D = lnValueDraft(rule, cur && cur.v), d = lnDlg('lnov');
  const draw = () => { d.innerHTML = `<form method="dialog"><h3>Value Override Editor</h3><p>${esc(rule.n)} <span class="hint">${esc(LN.ruleTypeLabel(rule.type))}</span></p>${lnValueHtml(D)}<p class="chk-error" id="lnov-err" role="alert"></p><menu><button type="button" id="lnov-clear">Use the rule's value</button><button type="button" id="lnov-ok">OK</button><button type="button" id="lnov-cancel">Cancel</button></menu></form>`; };
  const setv = v => { host.set(LN.overrideRule(host.get(), ruleId, v)); d.close(); if (host.redraw) host.redraw(); };
  draw();
  d.onclick = ev => {
    if (ev.target.id === 'lnov-ok') { const v = lnValueOf(D, rule.type === 'list'), bad = v === undefined ? null : ruleValueProblem(rule.type, v); if (bad) { $('lnov-err').textContent = 'The value ' + bad + '.'; return; } setv(v); }
    else if (ev.target.id === 'lnov-clear') setv(undefined); else if (ev.target.id === 'lnov-cancel') d.close(); else if (lnValueEvent(ev, D)) draw();
  };
  d.oninput = d.onchange = ev => { if (lnValueEvent(ev, D)) draw(); };
  d.onkeydown = ev => { if (lnValueEvent(ev, D)) draw(); };
  d.showModal();
}

// ---------------------------------------------------------------- a rule's value widget (Data Movement Rule editor, Value Override Editor)
// D = {type, x, v, on, items, di, entry}: the widgets per type
function lnValueDraft(rule, over) {
  const D = { type: rule.type, x: rule.x || '', v: rule.v || '', on: !!rule.v, items: [...(rule.items || [])], di: rule.di || 0, entry: '' };
  if (over !== undefined) { if (rule.type === 'list') D.di = Math.max(0, D.items.indexOf(over)); else if (LN.isTextRule(rule.type)) D.x = over; else { D.v = over; D.on = true; } }
  return D;
}
function lnValueHtml(D) {
  const t = D.type;
  if (LN.isTextRule(t)) return `<label>Rule Text:<textarea data-lv="x" rows="6" maxlength="5000">${esc(D.x)}</textarea></label>`;
  if (t === 'boolean') return `<label>Rule Value:<select data-lv="v" data-lvr="1">${[['', 'None'], ['true', 'True'], ['false', 'False']].map(([v, l]) => `<option value="${v}" ${D.v === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  if (t === 'date' || t === 'time') return `<label>Rule Value:</label><div class="row"><label class="chk"><input type="checkbox" data-lv="on" ${D.on ? 'checked' : ''}> ${t === 'date' ? 'Date' : 'Time'}</label><input type="${t}" ${t === 'time' ? 'step="1"' : ''} data-lv="v" value="${esc(D.v || (t === 'date' ? new Date().toISOString().slice(0, 10) : '12:00:00'))}" ${D.on ? '' : 'disabled'}></div>`;
  if (t === 'file') return `<label>Rule Value:<input data-lv="v" value="${esc(D.v)}" maxlength="1000"></label><div class="row"><button type="button" disabled title="Browsing for a file is not available here: type the path">...</button><button type="button" disabled title="Viewing a file is not available here">View File...</button></div>`; // the path, a browse button and View File...; the two buttons are greyed: neither is built
  if (t === 'numeric') return `<label>Rule Value:<input data-lv="v" value="${esc(D.v)}" maxlength="100"></label>`;
  return `<label>Rule Text:<input data-lv="entry" value="${esc(D.entry)}" maxlength="500" placeholder="type a value and press Enter"></label><ul class="plist">${D.items.map((it, i) => `<li data-lv="pick:${i}" class="${D.sel === i ? 'on' : ''}">${esc(it)}${i === D.di ? ' <span class="hint">(default)</span>' : ''}</li>`).join('') || '<li class="hint">No values.</li>'}</ul>
    <div class="row"><button type="button" data-lv="del">Delete</button><button type="button" data-lv="def">Set as Default</button><button type="button" data-lv="up">Up</button><button type="button" data-lv="down">Down</button></div>`;
}
// -> true when the widgets must be drawn again
function lnValueEvent(ev, D) {
  const t = ev.target, k = t.dataset.lv; if (!k) return false;
  if (ev.type === 'input' || ev.type === 'change') {
    if (k === 'x') D.x = t.value; else if (k === 'v') { D.v = t.value; if (ev.type === 'change' && D.type === 'boolean') return false; } else if (k === 'entry') D.entry = t.value; else if (k === 'on') { D.on = t.checked; return true; }
    return false;
  }
  if (ev.type === 'keydown' && k === 'entry' && ev.key === 'Enter') { ev.preventDefault(); const v = D.entry.trim(); if (v && D.items.length < 200) { D.items.push(v); D.entry = ''; } return true; }
  if (ev.type !== 'click') return false;
  if (k.startsWith('pick:')) { D.sel = +k.slice(5); return true; }
  const i = D.sel;
  if (k === 'del' && i !== undefined) { D.items.splice(i, 1); if (D.di >= D.items.length) D.di = 0; D.sel = undefined; return true; }
  if (k === 'def' && i !== undefined) { D.di = i; return true; }
  if (k === 'up' && i > 0) { [D.items[i - 1], D.items[i]] = [D.items[i], D.items[i - 1]]; if (D.di === i) D.di = i - 1; else if (D.di === i - 1) D.di = i; D.sel = i - 1; return true; }
  if (k === 'down' && i !== undefined && i < D.items.length - 1) { [D.items[i + 1], D.items[i]] = [D.items[i], D.items[i + 1]]; if (D.di === i) D.di = i + 1; else if (D.di === i + 1) D.di = i; D.sel = i + 1; return true; }
  return false;
}
// the value as the model keeps it (undefined = none); asItem: a list rule's override is one of its items
function lnValueOf(D, asItem) {
  const t = D.type;
  if (LN.isTextRule(t)) return D.x === '' ? undefined : D.x;
  if (t === 'boolean') return D.v === '' ? undefined : D.v;
  if (t === 'date' || t === 'time') return D.on ? D.v || (t === 'date' ? new Date().toISOString().slice(0, 10) : '12:00:00') : undefined;
  if (t === 'list') return asItem ? D.items[D.di] : undefined;
  return D.v === '' ? undefined : D.v;
}

// ---------------------------------------------------------------- Data Movement Rule editor
const lnBindOwners = () => ({ e: M.e, a: M.e.flatMap(e => e.a), t: (M.dflows || []).flatMap(df => df.tr) });
const lnRulesOf = (o, kind) => (kind === 't' ? o.rules : (o.lin || {}).rules) || [];
function lnSetRules(o, kind, list) {
  if (kind === 't') { if (list && list.length) o.rules = list; else delete o.rules; return; }
  if (list && list.length) (o.lin = o.lin || {}).rules = list; else if (o.lin) { delete o.lin.rules; if (!Object.keys(o.lin).length) delete o.lin; }
}
let lnR = null;
function lnRuleEdit(id) {
  const rule = id ? M.dmrules.find(r => r.id === id) : null, own = lnBindOwners(), bound = { e: new Set(), a: new Set(), t: new Set() };
  if (rule) for (const k of ['e', 'a', 't']) for (const o of own[k]) if (lnRulesOf(o, k).some(b => b.r === id)) bound[k].add(o.id);
  lnR = { id: rule ? rule.id : uid(), isNew: !rule, n: rule ? rule.n : '', type: rule ? rule.type : 'archive', D: lnValueDraft(rule || { type: 'archive' }), tab: 'info', cls: 'a', only: false, bound, open: new Set(), was: rule && lnC(rule) };
  lnRuleDraw(); $('lnrule').showModal(); const f = $('lnrule').querySelector('[data-lr=n]'); if (f) f.focus();
}
function lnRuleDraw() {
  const R = lnR, d = lnDlg('lnrule', 'wide'); let body;
  if (R.tab === 'info') body = `<label>Rule Name:<input data-lr="n" value="${esc(R.n)}" maxlength="200" autocomplete="off"></label><label>Rule Type:<select data-lr="type">${LN.RULE_TYPES.map(([k, l]) => `<option value="${k}" ${R.type === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>${lnValueHtml(R.D)}`;
  else {
    const q = R.only, mark = (k, id) => R.bound[k].has(id), cls = [['a', 'Attribute'], ['e', 'Entity'], ['t', 'Transformations']];
    let tree = '';
    if (R.cls === 'e') tree = `<div>Diagram</div><div style="margin-left:14px">Logical</div>` + M.e.filter(e => !q || mark('e', e.id)).map(e => `<label style="margin-left:28px"><input type="checkbox" data-lb="e:${esc(e.id)}" ${mark('e', e.id) ? 'checked' : ''}> ${esc(e.n)}</label>`).join(''); // the tree: Diagram > Logical > entities
    else if (R.cls === 'a') tree = M.e.filter(e => !q || e.a.some(a => mark('a', a.id))).map(e => `<div><span class="tw" data-lb="open:${esc(e.id)}" style="cursor:pointer">${R.open.has(e.id) ? '▾' : '▸'}</span> ${esc(e.n)}</div>${R.open.has(e.id) || q ? e.a.filter(a => !q || mark('a', a.id)).map(a => `<label style="margin-left:20px"><input type="checkbox" data-lb="a:${esc(a.id)}" ${mark('a', a.id) ? 'checked' : ''}> ${esc(a.n)}</label>`).join('') : ''}`).join('');
    else tree = (M.dflows || []).map(df => `<div>${esc(df.n)}</div>${df.tr.filter(t => !q || mark('t', t.id)).map(t => `<label style="margin-left:20px"><input type="checkbox" data-lb="t:${esc(t.id)}" ${mark('t', t.id) ? 'checked' : ''}> ${esc(t.n)}</label>`).join('')}`).join('');
    body = `<div class="two-pane"><div><b>Object Class List</b><ul class="plist">${cls.map(([k, l]) => `<li data-lb="cls:${k}" class="${R.cls === k ? 'on' : ''}">${l}</li>`).join('')}</ul></div><div><b>Object</b><label class="chk"><input type="checkbox" data-lb="only" ${q ? 'checked' : ''}> Show only currently bound objects</label> <button type="button" data-lb="all">Select All</button> <button type="button" data-lb="none">Unselect All</button><div class="flags bi" style="flex-direction:column;align-items:flex-start;max-height:40vh;overflow:auto">${tree || '<span class="hint">None.</span>'}</div></div></div>`;
  }
  d.innerHTML = `<form method="dialog"><h3>${R.isNew ? 'New Transfer Details Rule' : 'Transfer Details Rule'}</h3>${lnTabs([['info', 'Rule Information'], ['bind', 'Binding Information']], R.tab, 'data-lrt')}<div id="lnrule-body">${body}</div><p class="chk-error" id="lnrule-err" role="alert"></p><menu><button type="button" id="lnrule-ok" ${R.n.trim() ? '' : 'disabled'}>OK</button><button type="button" id="lnrule-cancel">Cancel</button><button type="button" data-lnhelp="1">Help</button></menu></form>`;
}
function lnRuleOk() {
  const R = lnR, name = R.n.trim(), id = R.id;
  const err = lnApply(() => {
    if ((M.dmrules || []).some(r => r.id !== id && lnLc(r.n) === lnLc(name))) throw new Error('There is already a transfer details rule called ' + name + '.');
    const o = { id, n: name, type: R.type }, v = R.type === 'list' ? null : lnValueOf(R.D);
    if (R.type === 'list') { if (R.D.items.length) { o.items = R.D.items; if (R.D.di) o.di = R.D.di; } } else if (v !== undefined) o[LN.isTextRule(R.type) ? 'x' : 'v'] = v;
    const bad = Object.entries({ x: o.x, v: o.v }).find(([, z]) => z !== undefined && ruleValueProblem(R.type, z)); if (bad) throw new Error('The rule value ' + ruleValueProblem(R.type, bad[1]) + '.');
    M.dmrules = (M.dmrules || []).filter(r => r.id !== id); M.dmrules.push(o);
    const own = lnBindOwners(), typeChanged = R.was && R.was.type !== R.type;
    for (const k of ['e', 'a', 't']) for (const x of own[k]) {
      let list = lnRulesOf(x, k); const has = list.some(b => b.r === id), want = R.bound[k].has(x.id);
      if (has && !want) list = LN.unbindRule(list, id) || []; else if (!has && want) list = LN.bindRule(list, id); else if (has && typeChanged) list = list.map(b => (b.r === id ? { r: id } : b)); else continue;
      lnSetRules(x, k, list);
    }
  });
  if (err) { $('lnrule-err').textContent = err; return; }
  $('lnrule').close();
}
{
  const d = lnDlg('lnrule', 'wide');
  d.addEventListener('click', ev => {
    const R = lnR, t = ev.target; if (!R) return;
    if (t.id === 'lnrule-ok') return lnRuleOk(); if (t.id === 'lnrule-cancel') return d.close();
    const tab = t.closest('[data-lrt]'); if (tab) { R.tab = tab.dataset.lrt; return lnRuleDraw(); }
    const b = t.closest('[data-lb]');
    if (b) {
      const [k, id] = b.dataset.lb.split(/:(.*)/s), own = lnBindOwners();
      if (k === 'cls') R.cls = id; else if (k === 'open') { R.open.has(id) ? R.open.delete(id) : R.open.add(id); }
      else if (k === 'all' || k === 'none') { for (const x of R.cls === 'e' ? own.e : R.cls === 'a' ? own.a : own.t) k === 'all' ? R.bound[R.cls].add(x.id) : R.bound[R.cls].delete(x.id); }
      else if (k === 'only') { R.only = t.checked; } else if (t.type === 'checkbox') { t.checked ? R.bound[k].add(id) : R.bound[k].delete(id); return; }
      return lnRuleDraw();
    }
    if (lnValueEvent(ev, R.D)) lnRuleDraw();
  });
  d.addEventListener('input', ev => {
    const R = lnR, t = ev.target; if (!R) return;
    if (t.dataset.lr === 'n') { R.n = t.value; $('lnrule-ok').disabled = !t.value.trim(); return; }
    if (lnValueEvent(ev, R.D)) lnRuleDraw();
  });
  d.addEventListener('change', ev => {
    const R = lnR, t = ev.target; if (!R) return;
    if (t.dataset.lr === 'type') { R.type = t.value; R.D = { ...lnValueDraft({ type: t.value }), type: t.value }; return lnRuleDraw(); }
    if (lnValueEvent(ev, R.D)) lnRuleDraw();
  });
  d.addEventListener('keydown', ev => { if (lnR && lnValueEvent(ev, lnR.D)) lnRuleDraw(); });
}

// ---------------------------------------------------------------- Transformation Editor
let lnT = null;
const lnColInfo = ep => {
  const d = LN.describe(M, ep), col = LN.tableColumns(M, ep.c !== undefined ? { s: ep.s, t: ep.t } : { e: ep.e }).find(c => LN.key(c.ep) === LN.key(ep));
  let def = ''; if (ep.e !== undefined) { const a = attr(M, ep.a); def = (a && a.d) || ''; } else { const s = (M.systems || []).find(x => x.id === ep.s), t = LN.tableOf(s, ep.t), c = t && t.cols.find(x => lnLc(LN.colName(x)) === lnLc(ep.c)); def = (c && c.d) || ''; }
  return { model: ep.e !== undefined ? lnModelName() : d.system, table: d.table, col: d.col, type: (col && col.t) || '', def };
};
function lnTrEdit(dfId, id) {
  const df = LN.dflow(M, dfId), t = df && df.tr.find(x => x.id === id); if (!t) return;
  lnT = { dfId, id, n: t.n, type: t.type || '', biz: t.biz || '', code: t.code || '', in: lnC(t.in), out: lnC(t.out), rules: lnC(t.rules || []), ab: lnC(t.ab || []), tab: 'cols', pick: null, ticks: new Set(), rs: {}, bp: {} };
  lnTrDraw(); $('lntr').showModal();
}
function lnTrDraw() {
  const T = lnT, d = lnDlg('lntr', 'wide'), df = LN.dflow(M, T.dfId);
  const grid = dir => `<div><b>${dir === 'in' ? 'Inputs:' : 'Outputs:'}</b> <button type="button" data-lt="pick:${dir}" title="Choose columns">...</button><table><tr><th>Parent Model</th><th>Parent Object</th><th>Attribute/Column</th><th>Data Type</th><th>Definition</th></tr>${T[dir].map(ep => { const i = lnColInfo(ep); return `<tr><td>${esc(i.model)}</td><td>${esc(i.table)}</td><td>${esc(i.col)}</td><td>${esc(i.type)}</td><td>${esc(clipText(i.def))}</td></tr>`; }).join('') || '<tr><td colspan="5" class="hint">None.</td></tr>'}</table></div>`;
  let pick = '';
  if (T.pick) {
    const tr = { id: T.id }, off = LN.ioOffered(M, df, tr, T.pick);
    pick = `<fieldset><legend>${T.pick === 'in' ? 'Inputs' : 'Outputs'}: tables with a data stream ${T.pick === 'in' ? 'into' : 'out of'} this transformation</legend>${off.map(o => `<div><b>${esc(o.table.table)}</b> <span class="hint">${esc(o.table.system)}</span></div>${o.cols.map(c => `<label style="margin-left:18px"><input type="checkbox" data-lt="tick" data-k="${esc(LN.key(c.ep))}" ${T.ticks.has(LN.key(c.ep)) ? 'checked' : ''}> ${esc(c.n)}</label>`).join('')}`).join('') || '<p class="hint">No table is connected with a data stream.</p>'}<div class="row"><button type="button" data-lt="pickok">OK</button><button type="button" data-lt="pickcancel">Cancel</button></div></fieldset>`;
  }
  const cols = `<div class="two">${grid('in')}${grid('out')}</div>${pick}`;
  const tabs = { cols, def: `<label>Business:<textarea data-lf="biz" rows="5" maxlength="5000">${esc(T.biz)}</textarea></label><label>Code:<textarea data-lf="code" rows="8" class="mono" maxlength="20000">${esc(T.code)}</textarea></label>`, dmr: lnRulesHtml({ get: () => T.rules, st: T.rs }), att: typeof bpHtml === 'function' ? bpHtml('att', T, T.bp, '') : '' };
  d.innerHTML = `<form method="dialog"><h3>Transformation Editor</h3><div class="two"><label>Name:<input data-lf="n" value="${esc(T.n)}" maxlength="200"></label><label>Type:<input data-lf="type" list="lntr-types" value="${esc(T.type || '<unspecified>')}" maxlength="200"><datalist id="lntr-types">${['<unspecified>', ...LN.TR_TYPES].map(x => `<option value="${esc(x)}">`).join('')}</datalist></label></div>
    ${lnTabs([['cols', 'Columns'], ['def', 'Definition'], ['dmr', 'Transfer Details Rules'], ['att', 'Custom Properties']], T.tab, 'data-ltt')}<div id="lntr-body">${tabs[T.tab]}</div><p class="chk-error" id="lntr-err" role="alert"></p><menu><button type="button" id="lntr-ok">OK</button><button type="button" id="lntr-cancel">Cancel</button><button type="button" data-lnhelp="1">Help</button></menu></form>`;
}
function lnTrOk() {
  const T = lnT, err = lnApply(() => {
    const t = LN.dflow(M, T.dfId).tr.find(x => x.id === T.id), n = T.n.trim(); if (!n) throw new Error('The transformation needs a name.');
    t.n = n; const ty = T.type.trim(); if (ty && ty !== '<unspecified>') t.type = ty; else delete t.type;
    for (const [k, v] of [['biz', T.biz], ['code', T.code]]) if (v.trim()) t[k] = v; else delete t[k];
    t.in = T.in; t.out = T.out; lnSetRules(t, 't', T.rules); if (T.ab.length) t.ab = T.ab; else delete t.ab;
  });
  if (err) { $('lntr-err').textContent = err; return; }
  $('lntr').close();
}
{
  const d = lnDlg('lntr', 'wide');
  const host = () => ({ get: () => lnT.rules, set: l => { lnT.rules = l || []; }, st: lnT.rs, redraw: lnTrDraw });
  d.addEventListener('click', ev => {
    const T = lnT, t = ev.target; if (!T) return;
    if (t.id === 'lntr-ok') return lnTrOk(); if (t.id === 'lntr-cancel') return d.close();
    const tab = t.closest('[data-ltt]'); if (tab) { T.tab = tab.dataset.ltt; T.pick = null; return lnTrDraw(); }
    const b = t.closest('[data-lt]');
    if (b) {
      const k = b.dataset.lt;
      if (k.startsWith('pick:')) { T.pick = k.slice(5); T.ticks = new Set(T[T.pick].map(ep => LN.key(ep))); return lnTrDraw(); }
      if (k === 'pickcancel') { T.pick = null; return lnTrDraw(); }
      if (k === 'pickok') {
        const df = LN.dflow(M, T.dfId), off = LN.ioOffered(M, df, { id: T.id }, T.pick), eps = off.flatMap(o => o.cols.filter(c => T.ticks.has(LN.key(c.ep))).map(c => c.ep));
        T[T.pick] = eps; T.pick = null; return lnTrDraw();
      }
      if (k === 'tick') { t.checked ? T.ticks.add(b.dataset.k) : T.ticks.delete(b.dataset.k); return; }
    }
    if (T.tab === 'dmr' && lnRulesEvent(ev, host())) lnTrDraw();
    else if (T.tab === 'att' && typeof bpEvent === 'function' && bpEvent(ev, 'att', T, T.bp, '') === true) lnTrDraw();
  });
  d.addEventListener('input', ev => {
    const T = lnT, f = ev.target.dataset.lf; if (!T) return;
    if (f) { T[f] = ev.target.value; return; }
    if (T.tab === 'att' && typeof bpEvent === 'function') bpEvent(ev, 'att', T, T.bp, '');
  });
}

// ---------------------------------------------------------------- Data Source Properties (Other Sources > New Source...)
let lnS = null;
async function lnSrcEdit(id) {
  if (!id && !(await askUndoable('Creating a source model cannot be undone, and it clears the undo history. Continue?', 'srcmodel'))) return;
  const s = id && (M.systems || []).find(x => x.id === id);
  lnS = { id: s ? s.id : null, n: s ? s.n : '', type: s ? LN.typeOf(s) : 'physical', d: s ? s.d || '' : '', conn: s ? { ...(s.conn || {}) } : {}, tab: 'gen' };
  lnSrcDraw(); $('lnsrc').showModal();
}
function lnSrcDraw() {
  const S = lnS, d = lnDlg('lnsrc', 'wide'), on = LN.CONN_ON[S.type];
  const gen = `<fieldset><legend>General Properties</legend><label>Name:<input data-ls="n" value="${esc(S.n)}" maxlength="200" autocomplete="off"></label><label>Type:<select data-ls="type">${LN.SRC_TYPES.map(([k, l]) => `<option value="${k}" ${S.type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>Description:<textarea data-ls="d" rows="3" maxlength="5000">${esc(S.d)}</textarea></label></fieldset>
    <fieldset><legend>Connectivity Properties</legend><div class="two">${LN.CONN_FIELDS.map(([k, l]) => `<label>${l}:${k === 'dbms' ? `<select data-lc="${k}" ${on.includes(k) ? '' : 'disabled'}><option value=""></option>${LN.DBMS.map(x => `<option ${S.conn[k] === x ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>` : `<input data-lc="${k}" value="${esc(S.conn[k] || '')}" maxlength="500" ${on.includes(k) ? '' : 'disabled'} ${k === 'ver' ? 'list="lnsrc-ver"' : ''}>`}</label>`).join('')}</div><datalist id="lnsrc-ver">${(LN.DBMS_VER[S.conn.dbms] || []).map(x => `<option value="${esc(x)}">`).join('')}</datalist></fieldset>`;
  const rows = S.id ? LN.localModels(M).flatMap(m => { const p = LN.regOf(M, m.m); if (!p) return []; return [['src', 'd', 'Direct Source'], ['src', 's', 'Secondary Source'], ['tgt', 'd', 'Direct Target'], ['tgt', 's', 'Secondary Target']].filter(([sd, lv]) => ((p[sd] || {})[lv] || []).some(r => r.s === S.id)).map(([, , w]) => { const ph = (M.physical || []).find(x => x.id === m.m); return `<tr><td>${esc(m.n)}</td><td>${esc(ph ? ph.target || '' : '')}</td><td></td><td>${w}</td></tr>`; }); }) : [];
  const usage = `<table><tr><th>Model Name</th><th>DBMS</th><th>DBMS Version</th><th>Registered As</th></tr>${rows.join('') || '<tr><td colspan="4" class="hint">No model is registered with this source.</td></tr>'}</table>`;
  d.innerHTML = `<form method="dialog"><h3>Data Source Properties</h3>${lnTabs([['gen', 'General'], ['use', 'Model Usage']], S.tab, 'data-lst')}${S.tab === 'gen' ? gen : usage}<p class="chk-error" id="lnsrc-err" role="alert"></p><menu><button type="button" id="lnsrc-ok" ${S.n.trim() ? '' : 'disabled'}>OK</button><button type="button" id="lnsrc-cancel">Cancel</button><button type="button" data-lnhelp="1">Help</button></menu></form>`;
}
{
  const d = lnDlg('lnsrc', 'wide');
  d.addEventListener('click', ev => {
    const S = lnS, t = ev.target; if (!S) return;
    if (t.id === 'lnsrc-cancel') return d.close();
    if (t.id === 'lnsrc-ok') {
      const err = lnApply(() => {
        const n = S.n.trim(); if ((M.systems || []).some(x => x.id !== S.id && lnLc(x.n) === lnLc(n))) throw new Error('There is already a source called ' + n + '.');
        const s = S.id ? M.systems.find(x => x.id === S.id) : LN.addSource(M, { n, type: S.type }); LN.setSystem(M, s, { n, type: S.type, d: S.d.trim(), conn: S.conn });
      });
      if (err) { $('lnsrc-err').textContent = err; return; } if (!S.id) resetHistory(); return d.close();
    }
    const tab = t.closest('[data-lst]'); if (tab) { S.tab = tab.dataset.lst; lnSrcDraw(); }
  });
  d.addEventListener('input', ev => { const S = lnS, t = ev.target; if (!S) return; if (t.dataset.ls === 'n') { S.n = t.value; $('lnsrc-ok').disabled = !t.value.trim(); } else if (t.dataset.ls === 'd') S.d = t.value; else if (t.dataset.lc) S.conn[t.dataset.lc] = t.value; });
  d.addEventListener('change', ev => { const S = lnS, t = ev.target; if (!S) return; if (t.dataset.ls === 'type') { S.type = t.value; lnSrcDraw(); } else if (t.dataset.lc === 'dbms') { S.conn.dbms = t.value; lnSrcDraw(); } });
}

// ---------------------------------------------------------------- source table editor (Other Sources > Tables > New Table ...)
let lnX = null;
function lnTableEdit(sysId, name) {
  const s = (M.systems || []).find(x => x.id === sysId), t = name && LN.tableOf(s, name); if (!s) return;
  const dflt = t ? '' : 'Entity' + newEntNo({ ...M, seq: { ...M.seq } }); // a new table starts with both names prefilled with the next default entity name; a copy of the model, so the real counter does not move
  lnX = { sys: sysId, id: t ? t.id : null, en: t ? t.en || t.n : dflt, n: t ? t.n : dflt, o: t ? t.o || '' : '', d: t ? t.d || '' : '', lin: t && t.lin ? lnC(t.lin) : {}, cols: t ? t.cols.map(c => (typeof c === 'string' ? { n: c } : { ...c })) : [], tab: 'cols', rs: {}, was: t && t.n, dirty: false };
  lnTableDraw(); $('lnst').showModal();
}
function lnTableDraw() {
  const X = lnX, d = lnDlg('lnst', 'wide'), top = `<div class="two"><label>Entity Name:<input data-lx="en" value="${esc(X.en)}" maxlength="200"></label><label>Table Name:<input data-lx="n" value="${esc(X.n)}" maxlength="200"></label></div><label>Owner:<input data-lx="o" value="${esc(X.o)}" maxlength="200"></label>`;
  const cols = `<table><tr><th>Column</th><th>Datatype</th><th>Nulls</th><th>PK</th><th>Definition</th><th></th></tr>${X.cols.map((c, i) => `<tr><td><input data-lcol="${i}:n" value="${esc(c.n)}" maxlength="200"></td><td><input data-lcol="${i}:t" value="${esc(c.t || '')}" maxlength="100"></td><td><select data-lcol="${i}:nn" aria-label="Nulls" ${c.pk ? 'disabled' : ''}>${[['NULL', !(c.pk || c.nn)], ['NOT NULL', c.pk || c.nn]].map(([v, on]) => `<option ${on ? 'selected' : ''}>${v}</option>`).join('')}</select></td><td><input type="checkbox" data-lcol="${i}:pk" aria-label="PK" ${c.pk ? 'checked' : ''}></td><td><input data-lcol="${i}:d" value="${esc(c.d || '')}" maxlength="5000"></td><td><button type="button" data-lxb="up:${i}" ${i ? '' : 'disabled'}>▲</button><button type="button" data-lxb="dn:${i}" ${i < X.cols.length - 1 ? '' : 'disabled'}>▼</button><button type="button" data-lxb="del:${i}">Delete</button></td></tr>`).join('') || '<tr><td colspan="6" class="hint">No columns.</td></tr>'}</table><p><button type="button" data-lxb="add">Add</button></p>`;
  const lin = `<fieldset><legend>Data Sourcing</legend><label>How often is the data sourced<input data-lxl="freq" value="${esc(X.lin.freq ?? 'Unknown')}" maxlength="200"></label><label>When was it last sourced<input data-lxl="last" value="${esc(X.lin.last ?? 'Unknown')}" maxlength="200"></label></fieldset><fieldset><legend>Transfer Details Rules</legend>${X.id ? lnRulesHtml({ get: () => X.lin.rules, st: X.rs }) : '<p class="hint">Save the table first, then bind rules to it.</p>'}</fieldset>`;
  const body = { cols, lin, def: `<label>Definition<textarea data-lx="d" rows="6" maxlength="5000">${esc(X.d)}</textarea></label>` }[X.tab];
  d.innerHTML = `<form method="dialog"><h3>Table Editor</h3>${top}${lnTabs([['cols', 'Columns'], ['lin', 'Data Lineage'], ['gl', 'Glossary', 1], ['def', 'Definition']], X.tab, 'data-lxt')}${body}<p class="chk-error" id="lnst-err" role="alert"></p><menu><button type="button" id="lnst-ok">OK</button><button type="button" id="lnst-cancel">Cancel</button><button type="button" data-lnhelp="1">Help</button></menu></form>`;
}
{
  const d = lnDlg('lnst', 'wide'), host = () => ({ get: () => lnX.lin.rules, set: l => { if (l && l.length) lnX.lin.rules = l; else delete lnX.lin.rules; }, st: lnX.rs, redraw: lnTableDraw });
  d.addEventListener('click', async ev => {
    const X = lnX, t = ev.target; if (!X) return;
    if (t.id === 'lnst-cancel') { if (!X.dirty || await ask('Ignore changes?', 'Yes', 'No', true)) d.close(); return; }
    if (t.id === 'lnst-ok') {
      const err = lnApply(() => {
        const s = M.systems.find(x => x.id === X.sys), n = X.n.trim(); if (!n) throw new Error('The table needs a name.');
        if (X.cols.some(c => !String(c.n || '').trim())) throw new Error('A column has no name.');
        const cols = X.cols.map(c => { const o = { n: c.n.trim() }; if (c.t && c.t.trim()) o.t = c.t.trim(); if (c.pk) o.pk = true; else if (c.nn) o.nn = true; if (c.d && c.d.trim()) o.d = c.d; return o; });
        const lin = { ...X.lin }; for (const k of ['freq', 'last']) if (!lin[k] || lin[k] === 'Unknown') delete lin[k];
        const o = { id: X.id || uid(), n, cols }; if (X.en.trim() && X.en.trim() !== n) o.en = X.en.trim(); if (X.o.trim()) o.o = X.o.trim(); if (X.d.trim()) o.d = X.d; if (Object.keys(lin).length) o.lin = lin;
        if (X.was) { const i = s.tables.findIndex(x => lnLc(x.n) === lnLc(X.was)); s.tables[i] = o; } else { if (LN.tableOf(s, n)) throw new Error('The source already has a table called ' + n + '.'); (s.tables = s.tables || []).push(o); }
        if (X.was && lnLc(X.was) !== lnLc(n)) throw new Error('A table cannot be renamed here: mappings and data flows refer to it by name. Create a new table instead.');
      });
      if (err) { $('lnst-err').textContent = err; return; } return d.close();
    }
    const tab = t.closest('[data-lxt]'); if (tab) { X.tab = tab.dataset.lxt; return lnTableDraw(); }
    const b = t.closest('[data-lxb]');
    if (b) {
      const [k, i] = b.dataset.lxb.split(':'), c = X.cols; X.dirty = true;
      if (k === 'add') c.push({ n: '', t: 'char(10)' }); else if (k === 'del') c.splice(+i, 1); else if (k === 'up' && +i > 0) [c[+i - 1], c[+i]] = [c[+i], c[+i - 1]]; else if (k === 'dn' && +i < c.length - 1) [c[+i + 1], c[+i]] = [c[+i], c[+i + 1]];
      return lnTableDraw();
    }
    if (X.tab === 'lin' && lnRulesEvent(ev, host())) { X.dirty = true; lnTableDraw(); }
  });
  d.addEventListener('input', ev => {
    const X = lnX, t = ev.target; if (!X) return; X.dirty = true;
    if (t.dataset.lx) X[t.dataset.lx] = t.value; else if (t.dataset.lxl) X.lin[t.dataset.lxl] = t.value;
    else if (t.dataset.lcol) { const [i, k] = t.dataset.lcol.split(':'), c = X.cols[+i]; if (k === 'nn') c.nn = t.value === 'NOT NULL'; else if (k === 'pk') { c.pk = t.checked; delete c.nn; lnTableDraw(); } else c[k] = t.value; }
  });
}

// ---------------------------------------------------------------- Data Movement Properties (model > Data Movement Properties...)
let lnD = null;
function lnDmpEdit(m) {
  m = m && LN.localModels(M).some(x => x.m === m) ? m : 'L';
  const p = LN.regOf(M, m);
  lnD = { m, sl: p && p.sl ? 'both' : 'direct', tl: p && p.tl ? 'both' : 'direct', sync: !!(p && p.sync), src: { d: lnC(((p || {}).src || {}).d || []), s: lnC(((p || {}).src || {}).s || []) }, tgt: { d: lnC(((p || {}).tgt || {}).d || []), s: lnC(((p || {}).tgt || {}).s || []) }, tab: 'src', sel: null, adding: null, tick: new Set() };
  lnDmpDraw(); $('lndmp').showModal();
}
const lnRefKey = r => (r.s !== undefined ? 's' + r.s : 'm' + r.m), lnRefDesc = r => (r.s !== undefined ? ((M.systems || []).find(x => x.id === r.s) || {}).d || '' : '');
function lnDmpDraw() {
  const D = lnD, d = lnDlg('lndmp', 'wide'), side = D.tab, lv = side === 'src' ? D.sl : D.tl, grid = k => `<div><b>${k === 'd' ? 'Direct' : 'Secondary'}</b><table><tr><th>Name</th><th>Description</th></tr>${D[side][k].map(r => `<tr data-ld="${k}:${esc(lnRefKey(r))}" class="${D.sel === k + ':' + lnRefKey(r) ? 'on' : ''}"><td>${esc(LN.refLabel(M, r))}</td><td>${esc(lnRefDesc(r))}</td></tr>`).join('') || '<tr><td colspan="2" class="hint">None.</td></tr>'}</table><div class="row"><button type="button" data-ld="add:${k}" ${k === 's' && lv !== 'both' ? 'disabled' : ''}>Add</button><button type="button" data-ld="rm:${k}" ${k === 's' && lv !== 'both' ? 'disabled' : ''}>Remove</button></div></div>`;
  let add = '';
  if (D.adding) {
    const used = new Set([...D[side].d, ...D[side].s].map(lnRefKey)), word = side === 'src' ? 'source' : 'target';
    add = `<fieldset><legend>Choose a physical model from this file, or a ${word} model from the Data Lineage tab:</legend>
      <label class="chk"><input type="checkbox" data-ldt="mL" ${D.tick.has('mL') ? 'checked' : ''}> Logical ()</label>${(M.physical || []).map(p => `<label class="chk"><input type="checkbox" data-ldt="m${esc(p.id)}" ${D.tick.has('m' + p.id) ? 'checked' : ''}> ${esc(p.n)}</label>`).join('')}<div><b>Source Models</b></div>${(M.systems || []).map(s => `<label class="chk" style="margin-left:18px"><input type="checkbox" data-ldt="s${esc(s.id)}" ${D.tick.has('s' + s.id) ? 'checked' : ''}> ${esc(s.n)} (${esc(s.conn && s.conn.dbms ? s.conn.dbms : (LN.SRC_TYPES.find(x => x[0] === LN.typeOf(s)) || [0, ''])[1])})</label>`).join('') || '<span class="hint" style="margin-left:18px">None.</span>'}<div class="row"><button type="button" data-ld="addok">OK</button><button type="button" data-ld="addcancel">Cancel</button></div></fieldset>`;
    D.used = used;
  }
  const mn = (LN.localModels(M).find(x => x.m === D.m) || {}).n;
  d.innerHTML = `<form method="dialog"><h3>Transfer Details: ${esc(mn)}</h3><fieldset><legend>Model</legend><div class="two"><div><b>Source levels of data</b><label class="chk"><input type="radio" name="lnsl" data-ld="sl:direct" ${D.sl === 'direct' ? 'checked' : ''}> Direct</label><label class="chk"><input type="radio" name="lnsl" data-ld="sl:both" ${D.sl === 'both' ? 'checked' : ''}> Direct and Secondary</label></div><div><b>Target levels of data</b><label class="chk"><input type="radio" name="lntl" data-ld="tl:direct" ${D.tl === 'direct' ? 'checked' : ''}> Direct</label><label class="chk"><input type="radio" name="lntl" data-ld="tl:both" ${D.tl === 'both' ? 'checked' : ''}> Direct and Secondary</label></div></div></fieldset>
    <fieldset><legend>Options</legend><label class="chk"><input type="checkbox" data-ld="sync" ${D.sync ? 'checked' : ''}> Synch registered data sources and column remaps with other physical models</label></fieldset>
    ${lnTabs([['src', 'Sources'], ['tgt', 'Targets']], D.tab, 'data-ldt2')}<div class="two">${grid('d')}${grid('s')}</div>${add}<p class="chk-error" id="lndmp-err" role="alert"></p><menu><button type="button" id="lndmp-ok">OK</button><button type="button" id="lndmp-cancel">Cancel</button><button type="button" data-lnhelp="1">Help</button></menu></form>`;
}
{
  const d = lnDlg('lndmp', 'wide');
  d.addEventListener('click', ev => {
    const D = lnD, t = ev.target; if (!D) return;
    if (t.id === 'lndmp-cancel') return d.close();
    if (t.id === 'lndmp-ok') {
      const err = lnApply(() => {
        const keep = D.src.d.length || D.src.s.length || D.tgt.d.length || D.tgt.s.length || D.sl === 'both' || D.tl === 'both' || D.sync;
        M.dmp = (M.dmp || []).filter(p => p.m !== D.m);
        if (keep) { const p = { id: uid(), m: D.m }; if (D.sl === 'both') p.sl = 'both'; if (D.tl === 'both') p.tl = 'both'; if (D.sync) p.sync = true; for (const [k, key] of [['src', 'src'], ['tgt', 'tgt']]) { const o = {}; if (D[key].d.length) o.d = D[key].d; if (D[key].s.length && (k === 'src' ? D.sl : D.tl) === 'both') o.s = D[key].s; if (Object.keys(o).length) p[k] = o; } M.dmp.push(p); }
        if (!M.dmp.length) delete M.dmp;
      });
      if (err) { $('lndmp-err').textContent = err; return; } return d.close();
    }
    const tab = t.closest('[data-ldt2]'); if (tab) { D.tab = tab.dataset.ldt2; D.sel = null; D.adding = null; return lnDmpDraw(); }
    const b = t.closest('[data-ld]'); if (!b) return; const [k, id] = b.dataset.ld.split(/:(.*)/s), side = D.tab;
    if (k === 'sl' || k === 'tl') { D[k] = id; return lnDmpDraw(); }
    if (k === 'sync') { D.sync = t.checked; return; }
    if (k === 'add') { D.adding = id; D.tick = new Set(); return lnDmpDraw(); }
    if (k === 'addcancel') { D.adding = null; return lnDmpDraw(); }
    if (k === 'addok') { const lv = D.adding; for (const x of D.tick) { const ref = x[0] === 's' ? { s: x.slice(1) } : { m: x.slice(1) }; if (![...D[side].d, ...D[side].s].some(r => lnRefKey(r) === lnRefKey(ref))) D[side][lv].push(ref); } D.adding = null; return lnDmpDraw(); }
    if (k === 'rm') { if (D.sel && D.sel.startsWith(id + ':')) { const key = D.sel.slice(2); D[side][id] = D[side][id].filter(r => lnRefKey(r) !== key); D.sel = null; } return lnDmpDraw(); }
    if (['d', 's'].includes(k)) { D.sel = b.dataset.ld; return lnDmpDraw(); }
  });
  d.addEventListener('change', ev => { const D = lnD, t = ev.target; if (D && t.dataset.ldt) { t.checked ? D.tick.add(t.dataset.ldt) : D.tick.delete(t.dataset.ldt); } });
}

// ---------------------------------------------------------------- the Data Lineage tab of the Entity / Table Editor, and the attribute editor's two tabs
const lnEeHost = () => ({ get: () => (eeD.lin || {}).rules, set: l => { if (l && l.length) (eeD.lin = eeD.lin || {}).rules = l; else if (eeD.lin) { delete eeD.lin.rules; if (!Object.keys(eeD.lin).length) delete eeD.lin; } }, st: LNS.rs, redraw: eeRender });
let lnFl = [];
function lnEeOpen() { lnFl = lnC(M.flows || []); LNS.rs = {}; LNS.aTab = 'Direct Sources'; LNS.aSel = null; }
function lnEeSave() { // the mappings edited in the attribute editors go in with the entity (one undo step)
  const e = ent(M, eeId); if (e && e.lin && !Object.keys(e.lin).length) delete e.lin; // an emptied Data Sourcing field leaves no trace
  if (JSON.stringify(lnFl) === JSON.stringify(M.flows || [])) return;
  if (lnFl.length) M.flows = lnFl; else delete M.flows; pruneFlows(M);
}
function lnEntityTab(D, e) {
  const used = USE.whereUsed(M, eeId).uses.filter(u => u.kind === 'flow');
  return `<fieldset><legend>Data Sourcing</legend><label>How often is the data sourced<input data-p="lin.freq" value="${esc(getP(D, 'lin.freq') ?? 'Unknown')}" maxlength="200"></label><label>When was it last sourced<input data-p="lin.last" value="${esc(getP(D, 'lin.last') ?? 'Unknown')}" maxlength="200"></label></fieldset>
    <fieldset><legend>Transfer Details Rules</legend>${lnRulesHtml(lnEeHost())}</fieldset>
    <h4>Mappings and data flows that touch this ${phys() ? 'table' : 'entity'} <span class="hint">(a read-only list; map columns in the attribute editor's Data Lineage tab)</span></h4>${used.length ? tableOf(['Kind', 'Where'], used.map(u => `<tr><td>${esc(u.kind)}</td><td>${esc(u.label)}</td></tr>`)) : '<p class="hint">Nothing maps this entity and no data flow uses it.</p>'}`;
}
$('ee-body').addEventListener('click', ev => { if (eeTab === 'lineage' && lnRulesEvent(ev, lnEeHost())) eeRender(); });

const lnAeHost = () => ({ get: () => (aeD.lin || {}).rules, set: l => { if (l && l.length) (aeD.lin = aeD.lin || {}).rules = l; else if (aeD.lin) { delete aeD.lin.rules; if (!Object.keys(aeD.lin).length) delete aeD.lin; } }, st: LNS.rs, redraw: aeRender });
const lnAeM = () => ({ ...M, flows: lnFl, e: M.e.map(e => (e.id === eeId ? { ...e, a: eeD.a.map(a => (a.id === aeD.id ? aeD : a)) } : e)) }); // the model as the open editors would leave it
const lnAeEp = () => ({ e: eeId, a: aeD.id });
const LN_SUB = [['Direct Sources', 'source', 'direct', 'src', 'd', 'Source'], ['Secondary Sources', 'source', 'secondary', 'src', 's', 'Source'], ['Direct Targets', 'target', 'direct', 'tgt', 'd', 'Target'], ['Secondary Targets', 'target', 'secondary', 'tgt', 's', 'Target']];
function lnAttrTab(T, a) {
  if (T === 'Transfer Details Rules') return lnRulesHtml(lnAeHost());
  const X = lnAeM(), m = phys() && M.pm ? M.pm : 'L', ep = lnAeEp(), cur = LN_SUB.find(s => s[0] === LNS.aTab) || LN_SUB[0];
  const subs = LN_SUB.map(s => { const f = (s[1] === 'source' ? LN.sourcesOf : LN.targetsOf)(X, ep, s[2]); return { s, f, on: LN.registered(M, m, s[3], s[4]).length > 0 }; }), at = subs.find(x => x.s === cur);
  const sel = at.f.find(f => f.id === LNS.aSel) || at.f[0];
  const name = f => LN.label(X, cur[1] === 'source' ? f.from : f.to);
  return `<div class="ae-lin"><div class="plist-wrap"><b>${cur[5]}</b><ul class="plist" ${at.on ? '' : 'aria-disabled="true" style="opacity:.55"'}>${at.f.map(f => `<li data-lal="${esc(f.id)}" class="${sel && sel.id === f.id ? 'on' : ''}">${esc(name(f))}</li>`).join('') || '<li class="hint">None.</li>'}</ul></div>
    <button type="button" data-lae="edit" ${at.on ? '' : 'disabled'} title="${at.on ? '' : 'Register a model first: Transfer Details on the model'}">Edit</button>
    <label>Transformation<textarea readonly rows="3">${esc(sel && sel.rule || '')}</textarea></label><label>Transformation<textarea readonly rows="2" aria-label="Transformation Description">${esc(sel && sel.d || '')}</textarea></label></div>
    <div class="ee-tabs lnsub" role="tablist">${subs.map(x => `<button type="button" role="tab" data-las="${esc(x.s[0])}" class="${x.s === cur ? 'on' : ''}">${x.s[0]}</button>`).join('')}</div>`;
}
$('ae-body').addEventListener('click', ev => {
  const t = ev.target;
  if (aeTab === 'Transfer Details Rules') { if (lnRulesEvent(ev, lnAeHost())) aeRender(); return; }
  if (aeTab !== 'Data Lineage') return;
  const s = t.closest('[data-las]'), li = t.closest('[data-lal]');
  if (s) { LNS.aTab = s.dataset.las; LNS.aSel = null; aeRender(); } else if (li) { LNS.aSel = li.dataset.lal; aeRender(); } else if (t.closest('[data-lae]')) lnMapEdit();
});

// ---------------------------------------------------------------- the mapping editor (attribute editor > Data Lineage > Edit)
let lnM = null;
function lnMapEdit() {
  const cur = LN_SUB.find(s => s[0] === LNS.aTab) || LN_SUB[0], X = lnAeM(), ep = lnAeEp(), m = phys() && M.pm ? M.pm : 'L';
  const have = (cur[1] === 'source' ? LN.sourcesOf : LN.targetsOf)(X, ep, cur[2]).filter(f => LN.key(cur[1] === 'source' ? f.to : f.from) === LN.key(ep)), other = f => (cur[1] === 'source' ? f.from : f.to);
  const first = have[0];
  lnM = { cur, ep, m, ticks: new Set(have.map(f => LN.key(other(f)))), rule: first ? first.rule || '' : '', d: first ? first.d || '' : '', open: new Set(), was: { rule: first ? first.rule || '' : '', d: first ? first.d || '' : '' } };
  lnMapDraw(); $('lnmap').showModal();
}
function lnMapDraw() {
  const Q = lnM, d = lnDlg('lnmap', 'wide'), X = lnAeM(), me = describe0(Q.ep);
  const refs = LN.registered(M, Q.m, Q.cur[3], Q.cur[4]);
  const trees = refs.map(r => {
    if (r.s !== undefined) { const s = (M.systems || []).find(x => x.id === r.s); if (!s) return ''; return `<div><b>${esc(s.n)}</b> <span class="hint">${esc((LN.SRC_TYPES.find(x => x[0] === LN.typeOf(s)) || [0, ''])[1])}</span></div>${(s.tables || []).map(t => { const k = 's:' + s.id + ':' + t.n; return `<div style="margin-left:14px"><span class="tw" data-lm="open:${esc(k)}" style="cursor:pointer">${Q.open.has(k) ? '▾' : '▸'}</span> ${esc(t.n)}</div>${Q.open.has(k) ? t.cols.map(c => { const ep = { s: s.id, t: t.n, c: LN.colName(c) }; return `<label style="margin-left:34px"><input type="checkbox" data-lm="tick:${esc(LN.key(ep))}" data-ep="${esc(JSON.stringify(ep))}" ${Q.ticks.has(LN.key(ep)) ? 'checked' : ''}> ${esc(LN.colName(c))}</label>`; }).join('') : ''}`; }).join('')}`; }
    const mod = LN.localModels(M).find(x => x.m === r.m); if (!mod) return '';
    return `<div><b>${esc(mod.n)}</b></div>${M.e.map(e => { const k = 'e:' + e.id; return `<div style="margin-left:14px"><span class="tw" data-lm="open:${esc(k)}" style="cursor:pointer">${Q.open.has(k) ? '▾' : '▸'}</span> ${esc(e.n)}</div>${Q.open.has(k) ? e.a.filter(a => !(e.id === Q.ep.e && a.id === Q.ep.a)).map(a => { const ep = { e: e.id, a: a.id }; return `<label style="margin-left:34px"><input type="checkbox" data-lm="tick:${esc(LN.key(ep))}" data-ep="${esc(JSON.stringify(ep))}" ${Q.ticks.has(LN.key(ep)) ? 'checked' : ''}> ${esc(a.n)}</label>`; }).join('') : ''}`; }).join('')}`;
  }).join('');
  d.innerHTML = `<form method="dialog"><h3>Edit Source/Target Mappings</h3><p>Select the columns to map to ${esc(me)}. You can also add logic and a description for the mapping.</p><div class="flags bi" style="flex-direction:column;align-items:flex-start;max-height:36vh;overflow:auto">${trees || '<span class="hint">No model is registered.</span>'}</div>
    <label>Transformation<textarea data-lmf="rule" rows="3" maxlength="5000">${esc(Q.rule)}</textarea></label><label>Transformation Description<textarea data-lmf="d" rows="3" maxlength="5000">${esc(Q.d)}</textarea></label><p class="chk-error" id="lnmap-err" role="alert"></p><menu><button type="button" id="lnmap-ok">OK</button><button type="button" id="lnmap-cancel">Cancel</button><button type="button" data-lnhelp="1">Help</button></menu></form>`;
}
const describe0 = ep => { const e = ent(M, ep.e), a = eeD.a.find(x => x.id === ep.a); return `${e ? e.n : '?'}.${a ? a.n : '?'}`; };
{
  const d = lnDlg('lnmap', 'wide');
  d.addEventListener('click', ev => {
    const Q = lnM, t = ev.target; if (!Q) return;
    if (t.id === 'lnmap-cancel') return d.close();
    if (t.id === 'lnmap-ok') {
      const X = lnAeM();
      try {
        const eps = new Map(); d.querySelectorAll('[data-ep]').forEach(i => eps.set(LN.key(JSON.parse(i.dataset.ep)), JSON.parse(i.dataset.ep)));
        // ticked boxes that are not drawn (a collapsed table) keep their mapping: only what is on the dialog's list can change
        const have = (Q.cur[1] === 'source' ? LN.sourcesOf : LN.targetsOf)(X, Q.ep, Q.cur[2]).filter(f => LN.key(Q.cur[1] === 'source' ? f.to : f.from) === LN.key(Q.ep)).map(f => (Q.cur[1] === 'source' ? f.from : f.to));
        for (const ep of have) eps.set(LN.key(ep), ep);
        const want = [...Q.ticks].map(k => eps.get(k)).filter(Boolean), text = {}; if (Q.rule !== Q.was.rule) text.rule = Q.rule.trim(); if (Q.d !== Q.was.d) text.d = Q.d.trim();
        LN.setMappings(X, Q.ep, Q.cur[1], Q.cur[2], want, text); lnFl = X.flows || [];
      } catch (e) { $('lnmap-err').textContent = e.message; return; }
      d.close(); aeRender(); return;
    }
    const b = t.closest('[data-lm]'); if (!b) return; const [k, id] = b.dataset.lm.split(/:(.*)/s);
    if (k === 'open') { Q.open.has(id) ? Q.open.delete(id) : Q.open.add(id); lnMapDraw(); } else if (k === 'tick') { t.checked ? Q.ticks.add(id) : Q.ticks.delete(id); }
  });
  d.addEventListener('input', ev => { const Q = lnM, f = ev.target.dataset.lmf; if (Q && f) Q[f] = ev.target.value; });
}

// ---------------------------------------------------------------- commands
CMDS.createDataFlow = () => lnCreateFlow();
CMDS.dataMovement = () => lnDmpEdit(phys() && M.pm ? M.pm : 'L');
