// Entity Editor and Attribute Editor (modal windows): one tab per kind of fact about an entity.
// A page script loaded after app.js: it shares app.js's globals (M, commit, snap, validate, panel, draw, sel ...). Every edit goes into a DRAFT copy of the
// entity; OK writes it back as ONE undo step if the whole model still validates, Cancel throws it away.
const ee = $('ee'), ae = $('ae');
const EE_LOGICAL = [['general', 'General'], ['attrs', 'Attributes'], ['keys', 'Keys'], ['rels', 'Relationships'], ['gloss', 'Glossary'], ['def', 'Definition'], ['note', 'Note'], ['cons', 'Constraints'], ['meta', 'Metadata'], ['naming', 'Naming Standards'], ['sec', 'Security Information'],
  ['perm', 'Permissions'], ['attach', 'Custom Property Bindings'], ['cmp', 'Compare Options'], ['deps', 'Dependencies'], ['used', 'Find Usages'], ['lineage', 'Data Lineage']];
const PRIV_COLS = ['INSERT', 'SELECT', 'UPDATE', 'DELETE', 'REFERENCES', 'ALTER', 'INDEX']; // the Permissions grid's columns (SQL Server, then Oracle's two more)
let eeCapIdx = { pk: true }; // Capacity Planning > Index Options: which indexes the estimate counts
const EE_PHYSICAL = [['ddl', 'DDL'], ['idx', 'Indexes'], ['fks', 'Foreign Keys'], ['store', 'Storage'], ['part', 'Partitions'], ['cap', 'Size Estimate'], ['sql', 'PreSQL & PostSQL']]; // the Table Editor's extra tabs (physical view); Partitions is Oracle's
let eeTouched = new Set(), eeSel = -1; // the Attributes grid's selected row (Add inserts after it in a free order)
let eeDoms = [], eeBp = {}, eeKeyOk = false, eeId = null, eeTab = 'general', eeD = null, eeAtt = [], eeDel = [], aeI = -1, aeD = null; // eeDel: attributes taken out in the draft (the real delete, with its cascade, happens on OK)
const clone1 = o => JSON.parse(JSON.stringify(o));
const getP = (o, p) => p.split('.').reduce((x, k) => (x == null ? x : x[k]), o);
function setP(o, p, v) { // '' / false / [] remove the key, so an emptied field leaves no trace in the file
  const ks = p.split('.'), last = ks.pop(); let x = o;
  for (const k of ks) { if (!x[k] || typeof x[k] !== 'object') x[k] = {}; x = x[k]; }
  if (v === '' || v === false || v == null || (Array.isArray(v) && !v.length)) delete x[last]; else x[last] = v;
}
const eeTabs = () => EE_LOGICAL.concat(phys() || EE_PHYSICAL.some(t => t[0] === eeTab) ? EE_PHYSICAL.filter(t => t[0] !== 'part' || tgt() === 'oracle') : []);

function openEe(id, tab, focus) {
  const e = ent(M, id); if (!e) return;
  eeId = id; eeTab = tab || 'general'; $('ee-err').textContent = '';
  eeD = clone1(e); eeD.tagsL = Object.entries(e.tags || {}); delete eeD.tags; delete eeD.x; delete eeD.y;
  eeAtt = clone1(M.attach || []); eePerm = new Set(); eeDel = []; eeDoms = []; eeBp = {}; eeKeyOk = false; eeTouched = new Set(); eeSel = eeD.a.length ? 0 : -1; lnEeOpen(); // opening the editor selects row 1
  eeRender(); ee.showModal(); if (focus) { const f = ee.querySelector(`[data-p=${focus}]`); if (f) f.focus(); }
  eeSnap = eeState();
}
const eeState = () => JSON.stringify([eeD, eeAtt, eeDel]);
let eeSnap = '';
// Design > Attribute and the context menu's Add Attribute: the Entity Editor opens on the Attributes tab with a new row ready to name (the panel's Add button no longer exists).
function eeAddAttr(id) {
  openEe(id, 'attrs'); eeD.a.push({ id: uid(), n: '', ...OPTS.modelAttr(M, OPTS.cur), pk: false }); eeRender();
  const f = ee.querySelector('tr.attr:last-of-type input:not([type=checkbox])'); if (f) f.focus(); // not counted as an edit (Cancel still asks "Discard all the changes?", as it always does)
  eeSnap = eeState();
}
// ---- small builders: every input carries the path of the draft field it edits
const inp = (p, label, ph, o = {}) => `<label>${label}</label><input data-p="${p}" value="${esc(getP(eeD, p) ?? o.val ?? '')}" ${ph ? `placeholder="${esc(ph)}"` : ''} ${o.mono ? 'class="mono"' : ''} ${o.max ? `maxlength="${o.max}"` : ''} ${o.list ? `list="${o.list}"` : ''}>`;
const area = (p, label, ph) => `<label>${label}</label><textarea data-p="${p}" ${ph ? `placeholder="${esc(ph)}"` : ''}>${esc(getP(eeD, p) ?? '')}</textarea>`;
const chk = (p, label, rr) => `<label class="chk"><input type="checkbox" data-p="${p}" ${rr ? 'data-rr="1"' : ''} ${getP(eeD, p) ? 'checked' : ''}> ${label}</label>`;
const colName = a => (phys() ? cname(a) : a.n);
// The Attributes grid's order rules (Model Options > General Options > Attribute Order): Physical Order is one free sequence; Logical Order keeps the keys above the others, so Up and Down stay inside a group.
// A physical model of its own (independent) has its own free sequence; one that follows the logical model shares the logical sequence, so it follows the logical model's rule.
const eeFree = () => attrOrder(M) === 'p' || (phys() && isOwned(M));
const eeCanMove = (D, i, d) => { const a = D.a[i], b = D.a[i + d]; return !!b && !a.fk && (eeFree() || !!a.pk === !!b.pk); };
const colChecks = (attrs, on, data) => `<div class="flags">${attrs.map(a => `<label><input type="checkbox" ${data} data-c="${esc(a.id)}" ${on.includes(a.id) ? 'checked' : ''}>${esc(colName(a))}</label>`).join('') || '<span class="hint">No columns.</span>'}</div>`;
// A list of named things that each own columns (alternate keys, inversion entries, indexes). pick: which rows of eeD[list] to show.
// The primary key's index, listed first in the Indexes grid (PK1 | Primary Key | columns); read-only here, it is edited with the Primary Key attribute ticks.
const pkRow = D => { const cols = D.a.filter(a => a.pk).map(a => colName(a)); return cols.length ? tableOf(['Index Name', 'Unique', 'Index Columns'], [`<tr class="pkidx"><td>${esc(ent(M, eeId).pkn || 'PK' + String(ent(M, eeId).no || ''))}</td><td>Primary Key</td><td>${esc(cols.join(', '))}</td></tr>`], '') : ''; };
function colList(list, pick, add, what, flags) {
  const rows = (eeD[list] || []).map((x, i) => [x, i]).filter(([x]) => pick(x));
  return `${rows.map(([x, i]) => `<div class="attr"><div class="row"><input data-l="${list}" data-i="${i}" data-k="n" value="${esc(x.n)}" placeholder="Key name" aria-label="${what} name">${flags ? flags(x, i) : ''}<button type="button" data-ldel="${list}:${i}" title="Remove">✕</button></div>${colChecks(eeD.a, x.cols || [], `data-l="${list}" data-i="${i}"`)}${colOrder(list, i, x)}</div>`).join('') || `<p class="hint">No ${what.toLowerCase().replace(/y$/, 'ie').replace(/x$/, 'xe')}s.</p>`}<p><button type="button" data-ladd="${add}">+ ${what.toLowerCase()}</button></p>`;
}
// The columns of a key in their order (a key's column order matters), each movable up and down: the Selected Keys list.
const colOrder = (list, i, x) => (x.cols || []).length < 2 ? '' : `<div class="flags"><span class="hint">Order:</span>${x.cols.map((c, j) => { const a = eeD.a.find(y => y.id === c); return `<span>${esc(a ? colName(a) : '?')} <button type="button" data-cmv="${list}:${i}:${j}:-1" title="Move up" aria-label="Move up" ${j ? '' : 'disabled'}>↑</button><button type="button" data-cmv="${list}:${i}:${j}:1" title="Move down" aria-label="Move down" ${j < x.cols.length - 1 ? '' : 'disabled'}>↓</button></span>`; }).join('')}</div>`;
const tableOf = (heads, rows, empty) => `<table><tr>${heads.map(h => `<th>${h}</th>`).join('')}</tr>${rows.join('') || `<tr><td colspan="${heads.length}" class="hint">${empty}</td></tr>`}</table>`;


// The entity as the draft would make it (also what the DDL tab shows).
function eeBuild() {
  const e = ent(M, eeId), o = clone1(eeD), tags = {};
  for (const [k, v] of o.tagsL) if (k.trim()) tags[k.trim()] = v;
  delete o.tagsL; if (Object.keys(tags).length) o.tags = tags;
  o.n = String(o.n || '').trim();
  for (const k of ['pn', 'sc', 'sub', 'cls', 'kind', 'steward', 'ref']) if (typeof o[k] === 'string') { o[k] = o[k].trim(); if (!o[k]) delete o[k]; }
  if (o.pn === physName(o.n) && !e.pn) delete o.pn; // the mirrored default is not an explicit table name: it keeps following the entity name
  for (const k of ['d', 'note', 'pre', 'post']) if (!o[k] || !String(o[k]).trim()) delete o[k];
  for (const k of ['ak', 'ck', 'gr', 'idx']) if (!o[k] || !o[k].length) delete o[k];
  if (o.st && o.st.ora && !Object.keys(o.st.ora).length) delete o.st.ora; // the Oracle Storage tab left empty
  for (const k of ['sec', 'cx', 'st', 'cap', 'att']) if (o[k] && !Object.keys(o[k]).length) delete o[k];
  for (const k of ['lo', 'po', 'dng']) if (!o[k]) delete o[k]; // an unticked flag is not stored
  if (o.ns === 'inherit') delete o.ns;
  for (const a of o.a) if (a.cap && !Object.keys(a.cap).length) delete a.cap; // Capacity Planning widths left blank
  return { ...o, id: e.id, x: e.x, y: e.y };
}
function eeDdl() {
  try {
    const T = { ...M, e: M.e.map(x => (x.id === eeId ? eeBuild() : x)) };
    if (isOwned(M)) T.physical = (M.physical || []).map(({ owned, ...q }) => q); // an independent physical model: without this the script reads the saved lists, not the draft (the DDL tab follows the grid before OK)
    return tableDdl(T, eeId, tgt(), M.gen) || '(This entity is logical only: it is not created in the database.)'; // the Table Editor form: foreign keys inside CREATE TABLE
  } catch (er) { return String(er.message || er); }
}

// The Attributes tab: the columns as a grid (what the strip under the diagram used to be), plus add, delete and move. Edits the draft.
function attrsTab(D) {
  const P = phys(), legacyUq = D.a.some(a => a.uq), doms = (M.domains || []).concat(eeDoms), // There is no Unique box (a unique column is an alternate key); the box only appears for a model that still has the flag
     showDom = !P && doms.length, cb = (i, k, on, off, title) => `<input type="checkbox" data-ar="${i}" data-k="${k}" ${k === 'pk' ? 'data-rr="1"' : ''} ${on ? 'checked' : ''} ${off ? 'disabled' : ''} title="${title}" aria-label="${title}">`;
  const rows = D.a.map((a, i) => `<tr class="attr${i === eeSel ? ' sel' : ''}">${P
    ? `<td><input data-ar="${i}" data-k="pn" value="${esc(a.pn || '')}" placeholder="${esc(physName(a.n))}" aria-label="Physical column name"></td><td><input list="ptypes" data-ar="${i}" data-k="pt" value="${esc((a.pt && a.pt[tgt()]) || '')}" placeholder="${esc(ptype(M, a, tgt()))}" ${a.fk ? 'disabled' : ''} aria-label="Physical type for ${tgt()}"></td>`
    : `<td><input data-ar="${i}" data-k="n" value="${esc(a.n)}" aria-label="Attribute name"></td><td><input list="ltypes" data-ar="${i}" data-k="t" value="${esc(a.udt && udtOf(M, a) ? udtOf(M, a).n : type(M, a))}" ${a.fk || a.dom || a.udt ? 'disabled' : ''} title="${a.dom ? 'Set by the domain' : a.udt ? 'Set by the user datatype' : ''}" aria-label="Data type"></td>`}
    ${showDom ? `<td>${a.fk ? '' : `<select data-ar="${i}" data-k="dom" data-rr="1" aria-label="Domain"><option value="">none</option>${doms.map(d => `<option value="${esc(d.id)}" ${a.dom === d.id ? 'selected' : ''}>${esc(DDO.shown(d.n, OPTS.cur))}</option>`).join('')}</select>`}</td>` : ''}
    <td class="c">${cb(i, 'pk', a.pk, a.fk, 'Primary key')}</td><td class="c">${cb(i, 'nn', nnOf(a), a.pk || a.fk, 'Not null')}</td>${legacyUq ? `<td class="c">${cb(i, 'uq', a.uq, false, 'Unique')}</td>` : ''}${P ? `<td class="c">${cb(i, 'ai', a.ai, a.fk, 'Auto-increment')}</td>` : ''}
    <td class="nw"><button type="button" data-ae="${i}" title="Everything about this column">Edit…</button><button type="button" data-aup="${i}" title="Move up" aria-label="Move up" ${eeCanMove(D, i, -1) ? '' : 'disabled'}>↑</button><button type="button" data-adn="${i}" title="Move down" aria-label="Move down" ${eeCanMove(D, i, 1) ? '' : 'disabled'}>↓</button><button type="button" data-arem="${i}" title="${a.fk ? 'A foreign key stays while its relationship exists' : `Delete this ${P ? 'column' : 'attribute'}`}" aria-label="Delete" ${a.fk ? 'disabled' : ''}>✕</button></td></tr>`).join('');
  return `<table class="atbl"><thead><tr><th>${P ? 'Column' : 'Attribute'}</th><th>${P ? `Type (${tgt()})` : 'Type'}</th>${showDom ? '<th>Domain</th>' : ''}<th>PK</th><th>Not null</th>${legacyUq ? '<th>Unique</th>' : ''}${P ? '<th>Auto-inc</th>' : ''}<th></th></tr></thead><tbody>${rows || `<tr><td colspan="9" class="hint">This entity has no attributes.</td></tr>`}</tbody></table>
    <p><button type="button" data-nattr="1">+ ${P ? 'Column' : 'Attribute'}</button> <span class="hint">Nothing is saved until OK. Deleting a key column also removes the foreign key columns that copy it.</span></p>`;
}
// Delete on the Attributes tab: an attribute a key still lists is refused, any other asks "Delete this attribute?"; a foreign key cannot be deleted while its relationship exists (the button is greyed).
async function eeRemoveAttr(i) {
  const D = eeD, a0 = D.a[i]; $('ee-err').textContent = '';
  if ([...(D.ak || []), ...(D.idx || [])].some(k => (k.cols || []).includes(a0.id))) { $('ee-err').textContent = `${a0.n} is used by a key. Remove it from the key on the Keys tab first.`; return; }
  if (!(await askDelete('Delete this attribute?'))) return;
  const j = D.a.indexOf(a0); if (j < 0) return;
  const [a] = D.a.splice(j, 1); if (ent(M, eeId).a.some(x => x.id === a.id)) eeDel.push(a); eeRender();
}
// The Keys tab: a grid Name | Type | Keys with the primary key first, and Add / Edit / Delete; a key is edited in the Key Editor (below). Alternate keys are eeD.ak, inversion entries the non-unique eeD.idx.
let eeKeySel = null;
const keyRows = (D, pks) => [...(pks.length ? [{ id: 'pk', n: 'PK' + String(ent(M, eeId).no || ''), type: 'Primary Key', cols: pks }] : []),
  ...(D.ak || []).map((k, i) => ({ id: `ak:${i}`, n: k.n, type: 'Alternate Key', cols: (k.cols || []).map(c => (D.a.find(a => a.id === c) || {}).n).filter(Boolean) })),
  ...(D.idx || []).map((k, i) => ({ k, i })).filter(x => !x.k.uq).map(({ k, i }) => ({ id: `idx:${i}`, n: k.n, type: 'Inversion Entry', cols: (k.cols || []).map(c => (D.a.find(a => a.id === c) || {}).n).filter(Boolean) }))];
function keysTab(D) {
  const rows = keyRows(D, D.a.filter(a => a.pk).map(a => a.n)), sel0 = rows.some(r => r.id === eeKeySel) ? eeKeySel : null;
  return `${tableOf(['Name', 'Type', 'Keys'], rows.map(r => `<tr data-krow="${esc(r.id)}" data-kdbl="${esc(r.id)}" class="${r.id === sel0 ? 'sel' : ''}" tabindex="0"><td>${esc(r.n)}</td><td>${r.type}</td><td>${esc(r.cols.join(', '))}</td></tr>`), 'This entity has no keys. Tick PK on the Attributes tab, or add an alternate key.')}
    <p><button type="button" data-kadd="1">Add…</button> <button type="button" data-kedit="1" ${sel0 ? '' : 'disabled'}>Edit…</button> <button type="button" data-kdel="1" ${sel0 && sel0 !== 'pk' ? '' : 'disabled'}>Delete</button> <span class="hint">An alternate key is a unique constraint over one or more columns, an inversion entry a non-unique index. A key left without columns is removed. Nothing is saved until OK.</span></p>`;
}
// Edit Primary Key Name (a double-click on PK1 in the Keys tab): the name, and Selected Keys with Up and Down. The sentence above the list says the keys can be reordered only with PK Indexes > Manual Sequence
// (Model Options > General Options); reordering moves the key attributes among themselves, which is the order the key is written in.
const eeKeyEdit = ref => ref === 'pk' ? pkEditor() : openKe(ref);
function pkEditor() {
  const d = g4Dialog('pke', 'Edit Primary Key Name'), D = eeD, e = ent(M, eeId), manual = !!(M.opt && M.opt.pkSeq === 'man'), dflt = 'PK' + e.no; let name = D.pkn || dflt, sel = -1;
  const keys = () => D.a.filter(a => a.pk);
  const draw = () => { const ks = keys(); d.querySelector('.g4-body').innerHTML = `<label>Name <input data-pk-n maxlength="128" value="${esc(name)}" aria-label="Primary key name"></label>
    <p class="hint">Selected PK keys may be reordered by setting the "Manual" option in Model Options</p>
    <fieldset><legend>Selected Keys</legend><div class="g4-row"><table>${ks.map((a, i) => `<tr data-pk-row="${i}" class="${i === sel ? 'sel' : ''}" tabindex="0"><td>${esc(colName(a))}</td></tr>`).join('')}</table><span><button type="button" data-pk-mv="-1" ${manual && sel > 0 ? '' : 'disabled'}>Up</button> <button type="button" data-pk-mv="1" ${manual && sel >= 0 && sel < ks.length - 1 ? '' : 'disabled'}>Down</button></span></div></fieldset>`;
    d.querySelector('menu').innerHTML = `<button type="button" data-pk-b="ok" ${name.trim() ? '' : 'disabled'}>OK</button><button type="button" data-pk-b="cancel">Cancel</button><button type="button" data-pk-b="help">Help</button>`; };
  const before = D.a.map(a => a.id).join(); draw();
  d.oninput = ev => { if (ev.target.hasAttribute('data-pk-n')) { name = ev.target.value.replace(CTRL_G, ''); CTRL_G.lastIndex = 0; d.querySelector('[data-pk-b=ok]').disabled = !name.trim(); } };
  d.onclick = ev => {
    const t = ev.target, row = t.closest('[data-pk-row]'), mv = t.dataset.pkMv, b = t.dataset.pkB;
    if (row) { sel = +row.dataset.pkRow; draw(); } else if (mv) { const ks = keys(), i = ks.indexOf(ks[sel]), j = sel + +mv, x = D.a.indexOf(ks[sel]), y = D.a.indexOf(ks[j]); [D.a[x], D.a[y]] = [D.a[y], D.a[x]]; sel = j; draw(); void i; }
    else if (b === 'ok') { const n = name.trim(); if (n === dflt) delete D.pkn; else D.pkn = n; d.close(); eeRender(); } else if (b === 'cancel') { const order = before.split(','); D.a.sort((p, q) => order.indexOf(p.id) - order.indexOf(q.id)); d.close(); } else if (b === 'help') openHelp('entity');
  };
  d.onkeydown = ev => { if (ev.key === 'Escape') { ev.preventDefault(); d.querySelector('[data-pk-b=cancel]').click(); } };
  d.showModal();
}
// Where Used: the places that use the object grouped by kind, each with Switch To, and 'Show only submodels that use this object' (the subject areas). Switch To closes the editors and selects that object.
let eeSubOnly = false;
const SWITCHABLE = ['relationship', 'column', 'view'];
function usedHtml(uses, what) {
  const shown = eeSubOnly ? uses.filter(u => u.kind === 'diagram') : uses, kinds = [...new Set(shown.map(u => u.kind))];
  return `<label class="chk"><input type="checkbox" data-uso="1" ${eeSubOnly ? 'checked' : ''}> Show only submodels that use this object</label>
    ${kinds.map(k => `<h4>${esc(k)}</h4><ul class="used">${shown.filter(u => u.kind === k).map(u => `<li>${esc(u.label)} ${SWITCHABLE.includes(k) && u.id ? `<button type="button" data-swt="${esc(u.id)}">Switch To</button>` : ''}</li>`).join('')}</ul>`).join('') || `<p class="hint">Nothing else uses ${what}.</p>`}
    <p class="hint">Use Switch To on an object listed to go to it on the diagram.</p>`;
}
async function eeSwitchTo(id) { if (eeState() !== eeSnap && !(await askDelete('Discard all the changes?'))) return; ae.close(); ee.close(); sel = id; mode = pend = null; panel(); draw(); }
// Permissions: a matrix of the users and roles by the privileges; select cells (Ctrl+click adds), a user name selects its row, a column header the column, then Grant or Revoke.
// The same button pressed again on a cell that already has that state clears it; PUBLIC and a grantee typed in the small form under the matrix are rows too (a Db2 group needs its kind); Show inherited permissions, "with grant",
// cascade and Column Permissions are not modelled and are drawn disabled.
let eePerm = new Set();
const permKinds = [['user', 'Users'], ['', 'Roles'], ['group', 'Groups']];
const permRows = D => { const rows = [], seen = new Set(), add = (k, n) => { if (!seen.has(k + '\0' + n)) { seen.add(k + '\0' + n); rows.push({ k, n }); } };
  for (const u of M.dbusers || []) add('user', u.n); for (const r of M.dbroles || []) add('', r.n); add('', 'PUBLIC'); for (const g of D.gr || []) add(g.k || '', g.to); return rows; };
const permCell = (D, n, p) => { const g = (D.gr || []).find(x => x.to === n); return g && g.priv.includes(p) ? 'G' : g && (g.rv || []).includes(p) ? 'R' : ''; };
function permSet(D, k, n, p, v) {
  let g = (D.gr = D.gr || []).find(x => x.to === n); if (!g) { g = { id: uid(), to: n, ...(k ? { k } : {}), priv: [] }; D.gr.push(g); }
  g.priv = g.priv.filter(x => x !== p); g.rv = (g.rv || []).filter(x => x !== p); if (v === 'G') g.priv.push(p); else if (v === 'R') g.rv.push(p); if (!g.rv.length) delete g.rv;
  if (!g.priv.length && !(g.rv || []).length) D.gr.splice(D.gr.indexOf(g), 1);
}
function permHtml(D) {
  const cols = PRIV_COLS.filter(p => tgt() === 'oracle' || (p !== 'ALTER' && p !== 'INDEX')), rows = permRows(D), cell = (n, p) => { const v = permCell(D, n, p); return `<td data-pcell="${esc(n)}" data-pp="${p}" class="pc${eePerm.has(n + '\0' + p) ? ' sel' : ''}" role="gridcell" aria-label="${esc(n)} ${p}${v ? v === 'G' ? ' granted' : ' revoked' : ''}">${v === 'G' ? '✔' : v === 'R' ? '✖' : ''}</td>`; };
  return `<p class="hint">Select a cell, then GRANT or REVOKE. Ctrl+click selects several cells. Select a user name on the left to set all of its permissions, or a column header to set one permission for every user.</p>
    <table class="permx"><tr><th>Property</th>${cols.map(p => `<th data-pcol="${p}" class="pcol">${p}</th>`).join('')}</tr>${permKinds.map(([k, t]) => { const g = rows.filter(r => r.k === k); return g.length ? `<tr class="grp"><td colspan="${cols.length + 1}"><b>${t}</b></td></tr>${g.map(r => `<tr><td data-pname="${esc(r.n)}" class="pn">${esc(r.n)}</td>${cols.map(p => cell(r.n, p)).join('')}</tr>`).join('')}` : ''; }).join('')}</table>
    <p><label class="chk"><input type="checkbox" disabled title="Does not apply: roles here hold no members, so nothing is inherited."> Show inherited permissions</label></p>
    <fieldset><legend>GRANT Information</legend><button type="button" data-pgr="G" ${eePerm.size ? '' : 'disabled'}>Grant</button> <button type="button" data-pgr="R" ${eePerm.size ? '' : 'disabled'}>Revoke</button> <button type="button" disabled title="Does not apply: permissions are per table here, not per column.">Column Permissions</button>
      <p class="hint">Legend: ✔ Granted, ✖ Revoked. The users and roles are made under Model &gt; Users &amp; Roles; PUBLIC is everyone. Exported as GRANT and REVOKE statements when Generate object permission is on: the privileges of one user or role in alphabetical order, users first (Databricks has SELECT and MODIFY only; ALTER and INDEX are Oracle's; SQLite has no grants).</p></fieldset>
    <div class="row"><input data-pnew="n" placeholder="another user, role or group" aria-label="Another grantee"><select data-pnew="k" aria-label="Kind of grantee"><option value="">role</option><option value="user">user</option><option value="group">group</option></select><button type="button" data-padd="1">Add row</button></div>
    <p class="hint">Only Postgres, Oracle, SQL Server, Db2 and MySQL use the kind; Db2 needs it. The statements are written for PostgreSQL and MySQL too.</p>`;
}
// Oracle > Storage tab: Organization, Properties, Segment, Physical, Parallel, Storage and External Table. The settings listed in the hint under the tabs reach the DDL tab and the script (ddl.js oraStorage); the rest is stored, no effect.
function oraStorageHtml(D) {
  const o = (D.st || {}).ora || {}, num = (k, l, off) => `<label class="opt-f">${l} <input type="number" min="0" data-p="st.ora.${k}" data-ty="n" value="${esc(o[k] ?? '')}" ${off ? 'disabled' : ''} aria-label="${l}"></label>`, chk = (k, l, off, rr) => `<label class="chk"><input type="checkbox" data-p="st.ora.${k}" ${rr ? 'data-rr="1"' : ''} ${o[k] ? 'checked' : ''} ${off ? 'disabled' : ''}> ${l}</label>`,
    rad = (k, v, l, off) => `<label class="chk"><input type="radio" name="ora-${k}" data-p="st.ora.${k}" value="${v}" ${(o[k] || '') === v ? 'checked' : ''} ${off ? 'disabled' : ''}> ${l}</label>`;
  return `<div class="two"><fieldset><legend>Organization</legend>${rad('org', '', 'Heap')}${rad('org', 'iot', 'Index Organized')}${chk('cache', 'Cache')}</fieldset>
    <fieldset><legend>Physical</legend>${num('pctFree', 'Pct Free')}${num('pctUsed', 'Pct Used')}${num('iniTrans', 'Initial Trans')}${num('maxTrans', 'Max Trans')}</fieldset></div>
    <div class="two"><fieldset><legend>Properties</legend>${chk('temp', 'Temporary Table', false, true)}<span class="hint">ON COMMIT</span>${rad('onCommit', '', 'DELETE ROWS', !o.temp)}${rad('onCommit', 'preserve', 'PRESERVE ROWS', !o.temp)}${chk('compress', 'Enable Table Compression')}${chk('rowMove', 'Enable Row Movement')}</fieldset>
    <fieldset><legend>Storage</legend>${num('initExt', 'Initial Extent (KB)')}${num('nextExt', 'Next Extent (KB)')}${num('pctInc', 'Pct Increase')}${num('minExt', 'Min Extents')}${num('maxExt', 'Max Extents')}${num('freeLists', 'Free Lists')}${num('freeGroups', 'Free List Groups')}
      <label class="opt-f">Buffer Pool <select data-p="st.ora.buf" aria-label="Buffer Pool">${[['', '[NONE]'], ['DEFAULT', 'DEFAULT'], ['KEEP', 'KEEP'], ['RECYCLE', 'RECYCLE']].map(([v, t]) => `<option value="${v}" ${(o.buf || '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></fieldset></div>
    <div class="two"><fieldset><legend>Segment</legend>${inp('st.ts', 'Tablespace', '(none)')}${chk('nolog', 'No Logging')}</fieldset>
    <fieldset><legend>Parallel</legend>${chk('par', 'Parallel', false, true)}${num('parDeg', 'Degrees', !o.par)}${num('parInst', 'Instances', !o.par)}</fieldset></div>
    <fieldset><legend>External Table</legend>${chk('ext', 'Is External Table')}<button type="button" disabled title="Not built: external tables have no access driver, directory or location here.">Edit Properties</button></fieldset>
    <p class="hint">Written to the DDL tab and the script: Physical, Storage, Cache, No Logging, Row Movement and Compression. Parallel, Temporary Table, Index Organized and External Table are kept with the table, not written.</p>`;
}
// Oracle > Partitions tab: the type, the partition keys (Available / Selected, Up and Down) and the Partition Details grid (Name, Value Range, Tablespace, Logging).
// Partition By Reference, Interval and Subpartition Type are drawn disabled; the details are edited in the grid itself; stored, no effect on the script.
let eePt = { key: -1, row: -1 };
function partHtml(D) {
  const pt = (D.st || {}).pt || {}, sel = (pt.cols || []).map(id => D.a.find(a => a.id === id)).filter(Boolean), avail = D.a.filter(a => !(pt.cols || []).includes(a.id)), rows = pt.rows || [];
  return `<label class="chk"><input type="checkbox" disabled title="Not built: no partitioning by reference."> Partition By Reference</label>
    <fieldset><legend>Partition Keys and Type</legend><label>Type: <select data-pt="ty" aria-label="Partition type">${ORA_PART_TYPES.map(t => `<option ${pt.ty === t || (!pt.ty && t === 'RANGE') ? 'selected' : ''}>${t}</option>`).join('')}</select></label> <button type="button" disabled title="Not built: no subpartitions.">Subpartition Type</button> <label>Interval <input disabled aria-label="Interval" title="Not built: no interval partitioning."></label>
      <div class="two"><div><label>Available</label><select size="6" data-pk="avail" multiple aria-label="Available columns">${avail.map(a => `<option value="${esc(a.id)}">${esc(colName(a))}</option>`).join('')}</select></div>
      <div><button type="button" data-ptadd="1" ${avail.length ? '' : 'disabled'}>&gt;&gt;&gt;</button><br><button type="button" data-ptrem="1" ${sel.length ? '' : 'disabled'}>&lt;&lt;&lt;</button></div>
      <div><label>Selected</label><select size="6" data-pk="sel" multiple aria-label="Selected columns">${sel.map(a => `<option value="${esc(a.id)}">${esc(colName(a))}</option>`).join('')}</select><br><button type="button" data-ptup="-1">Up</button> <button type="button" data-ptup="1">Down</button></div></div></fieldset>
    <fieldset><legend>Partition Details</legend>${tableOf(['Name', 'Value Range', 'Tablespace', 'Logging', ''], rows.map((r, i) => `<tr data-ptrow="${i}" class="${i === eePt.row ? 'sel' : ''}"><td><input data-prow="${i}" data-pf="n" value="${esc(r.n || '')}" aria-label="Partition name"></td><td><input data-prow="${i}" data-pf="v" value="${esc(r.v || '')}" aria-label="Value range"></td><td><input data-prow="${i}" data-pf="ts" value="${esc(r.ts || '')}" aria-label="Partition tablespace"></td><td class="c"><input type="checkbox" data-prow="${i}" data-pf="nl" ${r.nl ? '' : 'checked'} aria-label="Logging"></td><td class="nw"><button type="button" data-prup="${i}:-1" ${i ? '' : 'disabled'} aria-label="Move up">↑</button><button type="button" data-prup="${i}:1" ${i < rows.length - 1 ? '' : 'disabled'} aria-label="Move down">↓</button><button type="button" data-prdel="${i}" aria-label="Delete">✕</button></td></tr>`), 'No partitions.')}
      <p><button type="button" data-pradd="1">Add</button></p></fieldset><p class="hint">RANGE partitions are written to the DDL tab and the script; other types are kept with the table, not written.</p>`;
}
// The Table Partition Editor: opened by Add on the Partitions tab. The grid of partitions (Up, Down), Partition Definition (Name, Max Value, a High Value for each key column), Physical, Storage, Segment (Tablespace, No Logging),
// Subpartition (Edit Subpartition, not built) and Close / Add / Cancel / Help. Add needs a name and a high value and keeps the dialog open for the next partition; Close keeps what was added, Cancel drops it. -> the new rows, or null.
const PT_PHYS = [['pctFree', 'Pct Free'], ['pctUsed', 'Pct Used'], ['iniTrans', 'Initial'], ['maxTrans', 'Max Trans']], PT_STOR = [['initExt', 'Initial', 'KB'], ['nextExt', 'Next', 'KB'], ['pctInc', 'Pct'], ['minExt', 'Min'], ['maxExt', 'Max Extents'], ['freeLists', 'Free Lists'], ['freeGroups', 'Free List']];
function partitionEditor(keyCols, rows0) {
  const d = g4Dialog('pted', 'Table Partition Editor'), rows = clone1(rows0), body = d.querySelector('.g4-body'), q = (k) => body.querySelector(`[data-pd="${k}"]`);
  const num = ([k, l, u]) => `<label class="opt-f">${l} <input data-pd="${k}" ${k === 'maxExt' ? 'list="pted-me"' : 'type="number" min="0"'} aria-label="${l}"> ${u || ''}</label>`;
  const grid = () => `<fieldset><legend>Partitions</legend><table><tr><th>Name</th><th>Value Range</th><th>Tablespace</th><th>Logging</th></tr>${rows.map(r => `<tr><td>${esc(r.n)}</td><td>${esc(r.v || '')}</td><td>${esc(r.ts || '')}</td><td>${r.nl ? '' : '&#10003;'}</td></tr>`).join('')}</table></fieldset>`;
  const draw = () => {
    body.innerHTML = `${grid()}<fieldset><legend>Partition Definition</legend><label>Name <input data-pd="n" maxlength="60" aria-label="Partition name"></label> <label class="chk"><input type="checkbox" data-pd="max"> Max Value</label>
      <table><tr><th>Column Name</th><th>High Value</th></tr>${keyCols.map((c, i) => `<tr><td>${esc(c)}</td><td><input data-pd-hv="${i}" aria-label="High value of ${esc(c)}"></td></tr>`).join('')}</table></fieldset>
      <div class="g4-row"><fieldset><legend>Physical</legend>${PT_PHYS.map(num).join('')}</fieldset><fieldset><legend>Storage</legend>${PT_STOR.map(num).join('')}<label class="opt-f">Buffer Pool <select data-pd="buf" aria-label="Buffer Pool"><option value="">[NONE]</option><option>DEFAULT</option><option>KEEP</option><option>RECYCLE</option></select></label><datalist id="pted-me"><option value="UNLIMITED"></datalist></fieldset></div>
      <div class="g4-row"><fieldset><legend>Segment</legend><label>Tablespace <input data-pd="ts" aria-label="Tablespace" placeholder="(none)"></label> <label class="chk"><input type="checkbox" data-pd="nl"> No Logging</label></fieldset><fieldset><legend>Subpartition</legend><button type="button" disabled title="Not built: no subpartitions.">Edit Subpartition</button></fieldset></div>`;
    d.querySelector('menu').innerHTML = '<button type="button" data-pdb="close">Close</button><button type="button" data-pdb="add" disabled>Add</button><button type="button" data-pdb="cancel">Cancel</button><button type="button" data-pdb="help">Help</button>';
  };
  const ready = () => { const hv = [...body.querySelectorAll('[data-pd-hv]')].every(i => i.value.trim()); d.querySelector('[data-pdb=add]').disabled = !(q('n').value.trim() && (q('max').checked || hv)); };
  return new Promise(res => {
    let out = null; draw();
    d.oninput = d.onchange = ev => { if (ev.target.dataset.pd === 'max') body.querySelectorAll('[data-pd-hv]').forEach(i => { i.disabled = ev.target.checked; }); ready(); };
    d.onclick = ev => {
      const b = ev.target.closest('button[data-pdb]'); if (!b) return; const k = b.dataset.pdb, err = d.querySelector('p.chk-error'); err.textContent = '';
      if (k === 'add') {
        const r = { n: q('n').value.trim(), v: q('max').checked ? keyCols.map(() => 'MAXVALUE').join(', ') : [...body.querySelectorAll('[data-pd-hv]')].map(i => i.value.trim()).join(', ') };
        if (CONTROL.test(r.n + r.v) || r.v.length > 200) { err.textContent = 'A name and a high value are one line of up to 200 characters.'; return; }
        if (rows.some(x => x.n.toLowerCase() === r.n.toLowerCase())) { err.textContent = `A partition named ${r.n} already exists.`; return; }
        if (q('ts').value.trim()) r.ts = q('ts').value.trim(); if (q('nl').checked) r.nl = true; if (q('buf').value) r.buf = q('buf').value;
        for (const [f] of [...PT_PHYS, ...PT_STOR]) { const v = q(f).value.trim(); if (v === '') continue; if (f === 'maxExt' && /^unlimited$/i.test(v)) r[f] = 'UNLIMITED'; else if (/^\d{1,9}$/.test(v)) r[f] = +v; else { err.textContent = `${v} is not a whole number.`; return; } }
        rows.push(r); draw();
      } else if (k === 'close') { out = rows; d.close(); } else if (k === 'cancel') d.close(); else if (k === 'help') openHelp('entity');
    };
    d.addEventListener('close', () => res(out), { once: true }); d.showModal();
  });
}
const ptOf = D => { D.st = D.st || {}; D.st.pt = D.st.pt || { ty: 'RANGE' }; return D.st.pt; };
function ptClean(D) { const pt = (D.st || {}).pt; if (!pt) return; if (pt.cols && !pt.cols.length) delete pt.cols; if (pt.rows && !pt.rows.length) delete pt.rows; if (!pt.cols && !pt.rows && (!pt.ty || pt.ty === 'RANGE')) delete D.st.pt; if (!Object.keys(D.st).length) delete D.st; }
// A Compare Options tree: 'Do not compare object', then Select/Deselect All over the properties (rows: [key, label, indent]). attr: the data attribute of the box (data-p on the entity draft, data-ap on the attribute draft).
function cmpTree(attr, cx, rows, none, note) {
  const on = k => !!cx[k], all = rows.every(([k]) => on(k)), box = (k, t, d) => `<label class="chk" style="margin-left:${d * 18}px"><input type="checkbox" ${attr}="cx.${k}" ${on(k) ? 'checked' : ''} ${cx.all ? 'disabled' : ''}> ${esc(t)}</label>`;
  return `<label class="chk"><input type="checkbox" ${attr}="cx.all" data-rr="1" ${cx.all ? 'checked' : ''}> ${esc(none)}</label><div class="flags" style="display:block"><label class="chk"><input type="checkbox" data-cxall="${attr}" ${all ? 'checked' : ''} ${cx.all ? 'disabled' : ''}> Select/Deselect All</label>${rows.map(([k, t, d]) => box(k, t, d + 1)).join('')}</div><p class="hint">${esc(note)}</p>`;
}
function eeRender() {
  const e = ent(M, eeId), D = eeD, T = eeTab;
  if (eeSel >= D.a.length) eeSel = D.a.length - 1; // (OK drops the rows that have no name: the selection stays on a row)
  $('ee-title').textContent = `Edit ${phys() ? 'Table' : 'Entity'}: ${e.n}`;
  $('ee-tabs').innerHTML = eeTabs().map(([k, t0]) => { const t = k === 'attrs' && phys() ? 'Columns' : t0; return (k === 'gloss' ? `<button type="button" role="tab" aria-disabled="true" disabled title="Terms come from a glossary server, which this tool does not have. The business glossary is under Govern > Business Glossary.">${t}</button>` : `<button type="button" role="tab" data-et="${k}" class="${T === k ? 'on' : ''}${EE_PHYSICAL.some(p => p[0] === k) ? ' ph' : ''}" aria-selected="${T === k}">${t}</button>`); }).join('');
  let h = ''; $('ee-ok').disabled = !String(D.n || '').trim();
  if (T === 'general') h = `<div class="two">${inp('n', 'Entity name', '', { max: entNameMax(M) + 1 })}${inp('pn', 'Table name', '', { val: physName(D.n) })}</div>${inp('sc', 'Owner / schema', 'the schema this table is created in')}${chk('lo', 'Logical only: keep it in the model but do not generate it in the database')}${phys() ? chk('po', 'Physical Only: the table exists only in the physical model (the script still writes it)') + chk('dng', 'Do Not Generate: leave its CREATE TABLE, and the foreign keys that point at it, out of the script') : ''}`;
  else if (T === 'def') h = area('d', 'Definition (also written to the database as a comment)');
  else if (T === 'note') h = area('note', 'Note');
  else if (T === 'attrs') h = attrsTab(D);
  else if (T === 'keys') h = keysTab(D, e);
  else if (T === 'rels') {
    const rows = M.r.filter(r => r.p === e.id || r.c === e.id).map(r => { const p = ent(M, r.p), c = ent(M, r.c), fks = r.card === 'N:M' ? '' : fkCols(c, r.id).map(a => a.n).join(', '); return `<tr data-go="${esc(r.id)}"><td>${esc(p.n)}</td><td>${esc(c.n)}</td><td>${esc(r.sc ? 'Subtype' : { ident: 'Identifying', nonid: 'Non-Identifying', nm: 'Non-Specific' }[relType(r)])}</td><td>${r.card === 'N:M' ? '' : r.opt ? 'Optional' : 'Mandatory'}</td><td>${esc(r.sc ? '' : relCardText(r))}</td><td>${esc(fks)}</td></tr>`; });
    h = tableOf(['Parent', 'Child', 'Type', 'Existence', 'Cardinality', 'Foreign key columns'], rows, 'This entity has no relationships.') + '<p class="hint">Click a row to select that relationship; double-click its line in the diagram to edit it.</p>';
  } else if (T === 'cons') h = `<p class="hint">A check constraint is a condition every row must meet, written in SQL with plain column names, e.g. <code>price &gt;= 0</code>. It is written into the database script as typed, so use only what your database accepts. Snowflake has no check constraints.</p>
    ${(D.ck || []).map((c, i) => `<div class="attr"><div class="row"><input data-l="ck" data-i="${i}" data-k="n" value="${esc(c.n)}" placeholder="constraint name" aria-label="Constraint name"><button type="button" data-ldel="ck:${i}" title="Remove">✕</button></div><input class="mono" data-l="ck" data-i="${i}" data-k="x" value="${esc(c.x)}" placeholder="condition" aria-label="Condition"></div>`).join('') || '<p class="hint">No check constraints.</p>'}<p><button type="button" data-ladd="ck">+ check constraint</button></p>`;
  else if (T === 'meta') h = `<div class="two">${inp('sub', 'Subdomain')}${inp('cls', 'Class (master, transactional, reference …)')}${inp('kind', 'Type')}${inp('steward', 'Steward')}</div>${inp('ref', 'Standards it follows')}
    <label>Tags</label>${tableOf(['Key', 'Value', ''], D.tagsL.map(([k, v], i) => `<tr><td><input data-tk="${i}" value="${esc(k)}" aria-label="Tag key"></td><td><input data-tv="${i}" value="${esc(v)}" aria-label="Tag value"></td><td><button type="button" data-tdel="${i}" title="Remove tag">✕</button></td></tr>`), 'No tags.')}<p><button type="button" data-tadd="1">+ tag</button></p>`;
  else if (T === 'naming') h = `<label>Naming Convention</label><select data-p="nt" data-rr="1"><option value="">[NONE]</option>${(M.nsts || []).map(t => `<option value="${esc(t.id)}" ${D.nt === t.id ? 'selected' : ''}>${esc(t.n)}</option>`).join('')}</select>${chk('frz', 'Freeze Names')}
      <p class="hint">A template bound here overrides the one picked in Apply Naming Convention, and its attributes follow it unless they have their own. Freeze Names keeps any naming standard from changing this name. Physical table name now: <code>${esc(tname({ ...D }))}</code>. Templates are in the explorer's Dictionary tab; Govern &gt; Apply Naming Convention applies them.</p>`;
  else if (T === 'sec') h = `${bpHtml('secprop', D, eeBp, 'entity')}<h4>Classification <span class="hint">(Archos DataLabs: written as tags on Databricks and Snowflake)</span></h4><label>Classification</label><select data-p="sec.cls"><option value="">Not classified</option>${SEC_CLASSES.map(c => `<option ${D.sec && D.sec.cls === c ? 'selected' : ''}>${c}</option>`).join('')}</select>${chk('sec.pii', 'Holds personal data (PII)')}
    <label>Regulations that apply (comma separated)</label><input data-p="sec.law" data-ty="l" value="${esc(((D.sec && D.sec.law) || []).join(', '))}" placeholder="GDPR, HIPAA, PCI-DSS"><p class="hint">Written to Databricks and Snowflake as tags (sec_classification, pii, compliance), and shown in the documentation.</p>`;
  else if (T === 'perm') h = permHtml(D);
  else if (T === 'attach') h = `${bpHtml('att', D, eeBp, 'entity')}<h4>Model custom properties <span class="hint">(Archos DataLabs: a quick text property for the whole model)</span></h4><p class="hint">Custom Properties are extra properties you define once for the whole model (an owner, a retention period, a link) and then fill in per entity.</p>
    ${tableOf(['Custom Property', 'Type', 'Choices (for a list)', ''], eeAtt.map((d, i) => `<tr><td><input data-al="n" data-i="${i}" value="${esc(d.n)}" aria-label="Custom Property name"></td><td><select data-al="t" data-i="${i}" data-rr="1">${ATT_TYPES.map(t => `<option ${d.t === t ? 'selected' : ''}>${t}</option>`).join('')}</select></td><td>${d.t === 'list' ? `<input data-al="opts" data-i="${i}" value="${esc((d.opts || []).join(', '))}" placeholder="a, b, c">` : ''}</td><td><button type="button" data-adel="${i}" title="Remove from the model">✕</button></td></tr>`), 'No custom properties defined.')}<p><button type="button" data-aadd="1">+ custom property</button></p>
    <h4>Values for this ${phys() ? 'table' : 'entity'}</h4>${eeAtt.map(d => `<label>${esc(d.n)}</label>${d.t === 'list' ? `<select data-p="att.${esc(d.id)}"><option value=""></option>${(d.opts || []).map(o => `<option ${(D.att || {})[d.id] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : `<input data-p="att.${esc(d.id)}" type="${d.t === 'date' ? 'date' : d.t === 'number' ? 'number' : 'text'}" value="${esc((D.att || {})[d.id] || '')}">`}`).join('') || '<p class="hint">Define a custom property above first.</p>'}`;
  else if (T === 'cmp') h = cmpTree('data-p', D.cx || {}, CX_ENT_LIST.map(([k, t]) => [k, t, 0]), 'Do not compare object', 'Selecting a property means differences in it are ignored in Compare and Merge. Archos DataLabs compares columns, indexes and foreign keys; the other properties are kept with the entity but change nothing in a comparison yet.');
  else if (T === 'deps') {
    const pa = M.r.filter(r => r.c === e.id).map(r => ent(M, r.p)).filter(Boolean), ch = M.r.filter(r => r.p === e.id).map(r => ent(M, r.c)).filter(Boolean), rx = new RegExp('\\b' + e.n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b|\\b' + tname(e).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
    const li = a => a.length ? `<ul>${[...new Set(a)].map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="hint">None.</p>';
    h = `<h4>Needs (parents)</h4>${li(pa.map(x => x.n))}<h4>Needed by (children)</h4>${li(ch.map(x => x.n))}<h4>Views that read it</h4>${li((M.views || []).filter(v => viewReads(M, v, e.id) || (!isStructured(v) && rx.test(v.sql || ''))).map(v => v.n))}<h4>Sub models that show it</h4>${li((M.diagrams || []).filter(d => d.objs.some(o => o.id === e.id)).map(d => d.n))}<p class="hint">Worked out from the model; nothing to edit here.</p>`;
  } else if (T === 'lineage') h = lnEntityTab(D, e);
  else if (T === 'used') {
    h = usedHtml(USE.whereUsed(M, eeId).uses, 'this entity') + UDMUI.html(eeId);
  } else if (T === 'ddl') h = `<p class="hint">The ${esc(tgt())} script for this table as it will be after OK.</p><pre class="ddl">${esc(eeDdl())}</pre>`;
  else if (T === 'idx') h = `<p class="hint">Indexes speed up lookups. A unique index also enforces uniqueness. ${tgt() === 'databricks' || tgt() === 'snowflake' ? `${tgt()} has no indexes: these are kept in the model but not exported.` : ''}</p>${pkRow(D)}${colList('idx', () => true, 'ix', 'Index', (x, i) => `<label><input type="checkbox" data-l="idx" data-i="${i}" data-k="uq" ${x.uq ? 'checked' : ''}> Unique</label>`)}`;
  else if (T === 'fks') {
    const rows = M.r.filter(r => r.c === e.id).map(r => { const p = ent(M, r.p), cs = fkCols(e, r.id); return `<tr><td>${esc(('fk_' + tname(e) + '_' + cs.map(cname).join('_')).slice(0, 60))}</td><td>${esc(cs.map(cname).join(', '))}</td><td>${esc(tname(p))}(${esc(cs.map(a => cname(attr(M, a.fk.ref))).join(', '))})</td><td>${p.lo ? 'parent is logical only: not exported' : r.opt ? 'optional' : 'mandatory'}</td></tr>`; });
    const rel = (r, other, mine) => { const o = ent(M, other), t = r.card === 'N:M' ? 'NON-SPECIFIC' : relType(r) === 'ident' ? 'IDENTIFYING' : `NON-IDENTIFYING, ${r.opt ? 'Optional' : 'Mandatory'}`; return `<tr data-eeopen="${esc(o.id)}"><td>${esc(tname(o))}</td><td>${t}</td><td>${esc(r.card === 'N:M' ? '' : fkCols(mine, r.id).map(cname).join(', '))}</td></tr>`; };
    const par = M.r.filter(r => r.c === e.id && ent(M, r.p)).map(r => rel(r, r.p, e)), chi = M.r.filter(r => r.p === e.id && r.p !== r.c && ent(M, r.c)).map(r => rel(r, r.c, ent(M, r.c)));
    h = `<p class="hint">The relationships of this entity. Double-click a parent or child to edit it.</p>` // Parents / Children tree with the type and the foreign keys
      + `<table class="fktree"><tr><th>Related Entities</th><th>Type</th><th>Foreign Keys</th></tr><tr class="grp"><td colspan="3"><b>Parents</b></td></tr>${par.join('') || '<tr><td colspan="3" class="hint">None.</td></tr>'}<tr class="grp"><td colspan="3"><b>Children</b></td></tr>${chi.join('') || '<tr><td colspan="3" class="hint">None.</td></tr>'}</table>`
      + tableOf(['Constraint', 'Columns', 'References', ''], rows, 'This table references no other table.') + '<p class="hint">Change a relationship by selecting its line in the diagram.</p>';
  } else if (T === 'part') h = partHtml(D);
  else if (T === 'store' && tgt() === 'oracle') h = oraStorageHtml(D);
  else if (T === 'store') {
    const st = D.st || {};
    h = `${inp('st.ts', tgt() === 'sqlserver' ? 'Filegroup' : 'Tablespace', 'the default')}<p class="hint">Postgres, Oracle, MySQL: TABLESPACE. Db2: IN. SQL Server: ON filegroup. Databricks, Snowflake and SQLite have none.</p>
      <h4>Partition by <span class="hint">(Databricks)</span></h4>${colChecks(D.a, st.part || [], 'data-st="part"')}<h4>Cluster by <span class="hint">(Databricks liquid clustering, Snowflake clustering key)</span></h4>${colChecks(D.a, st.clu || [], 'data-st="clu"')}`;
  } else if (T === 'cap') { // Capacity Planning: the inputs, and the sizes they give
    const cap = D.cap || {}, d = tgt();
    let cs = [], est = null; try { const T2 = { ...M, e: M.e.map(x => (x.id === eeId ? eeBuild() : x)) }, e2 = T2.e.find(x => x.id === eeId); cs = CAPX.columns(T2, e2, d); est = CAPX.estimate(T2, e2, d, { idx: eeCapIdx }); } catch (er) { /* a draft that cannot be exported has no sizes */ }
    const rad = (v, on, label) => `<label class="chk"><input type="radio" name="capdyn" data-p="cap.dyn" data-ty="b" data-rr="1" value="${v}" ${on ? 'checked' : ''}> ${label}</label>`, sel = (p, opts, cur) => `<select data-p="${p}" aria-label="${p}">${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    h = `<label>Starting Amount (Rows)</label><input type="number" min="0" data-p="cap.rows" data-ty="n" value="${esc(cap.rows ?? '')}" placeholder="0">
      <fieldset><legend>Data Growth</legend>${rad('0', !cap.dyn, 'Static (Object will not grow)')}${rad('1', !!cap.dyn, 'Dynamic - Object will grow by:')}
        <div class="row"><input type="number" min="0" data-p="cap.grow" data-ty="n" value="${esc(cap.grow ?? '')}" ${cap.dyn ? '' : 'disabled'} aria-label="Growth">${sel('cap.unit', [['percent', 'Percent'], ['rows', 'Rows']], cap.unit || 'percent')} <span>per</span> ${sel('cap.per', [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter']], cap.per || 'day')}</div></fieldset>
      <label>Maximum Size (Rows)</label><input type="number" min="0" data-p="cap.max" data-ty="n" value="${esc(cap.max ?? '')}">
      <h4>Column Properties</h4>${tableOf(['Column', 'Datatype', 'Nulls', 'Alloc. Width', 'Avg. Width', 'Percent Null'], cs.map(c => { const i = D.a.findIndex(a => a.id === c.id), a = D.a[i] || {}, k = a.cap || {};
        return `<tr><td>${esc(c.name)}</td><td>${esc(c.type)}</td><td>${c.nulls}</td><td>${c.alloc}</td><td><input type="number" min="0" data-p="a.${i}.cap.aw" data-ty="n" value="${esc(k.aw ?? '')}" placeholder="${c.alloc}" aria-label="Avg. Width of ${esc(c.name)}"></td><td>${c.pn === null ? '--' : `<input type="number" min="0" max="100" data-p="a.${i}.cap.pn" data-ty="n" value="${esc(k.pn ?? '')}" placeholder="0" aria-label="Percent Null of ${esc(c.name)}">`}</td></tr>`; }), 'No columns.')}
      <h4>Sizing Estimates</h4><div class="flags">${[['pk', 'PK'], ['ak', 'AK'], ['fk', 'FK'], ['ie', 'IE']].map(([k, l]) => `<label><input type="checkbox" data-capidx="${k}" ${eeCapIdx[k] ? 'checked' : ''}>${l}</label>`).join('')}<span class="hint">Index Options</span></div>
      ${est ? `<p>Average Row Size: <b>${est.row.toFixed(6)}</b></p>${tableOf(['', 'Tables', 'Index(es)'], [['Initial', est.initial], ['Projected - 3 months', est.p3], ['Projected - 6 months', est.p6], ['Projected - 1 year', est.p12]].map(([l, x]) => `<tr><td>${l}</td><td>${CAPX.fmt(x.table)}</td><td>${CAPX.fmt(x.index)}</td></tr>`), '')}` : ''}
      <p class="hint">Tables = rows x the sum of the Avg. Widths / 1024; an index = rows x the widths of its columns / 1024. Percent growth compounds each period; Rows growth is linear. Projections look 90, 180 and 365 days ahead. ${d === 'postgres' ? 'The table size is always 0.0K on PostgreSQL. ' : ''}The model-wide Growth Analysis is under Model &gt; Size Estimate.</p>`;
  } else if (T === 'sql') h = `<p class="chk-error">This is SQL you write yourself. It is exported exactly as typed, before or after the CREATE TABLE statement, so check it for ${esc(tgt())}. Comments and several statements are allowed; lines that run a SQL client command (GO, /, :r, \\ ...) are not.</p>${area('pre', 'PreSQL: runs before the table is created')}${area('post', 'PostSQL: runs after the table is created')}`;
  $('ee-body').innerHTML = h;
}

// ---- events
$('ee-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-et]'); if (b) { eeTab = b.dataset.et; eeRender(); } });
// Logical Order: a key added to the primary key goes after the last key, one taken out goes above the other attributes.
function eeKeyGroup(a) { const L = eeD.a.filter(x => x !== a), at = L.filter(x => x.pk).length; L.splice(at, 0, a); eeD.a = L; eeSel = at; }
function eeInput(ev) {
  const t = ev.target; if (t.dataset.p === 'n' || t.dataset.p === 'pn' || (t.dataset.ar !== undefined && (t.dataset.k === 'n' || t.dataset.k === 'pn'))) shiftLive(t); // Case Shift while typing: entity name, table name, attribute name, column name (also a table or column name typed over its default)
  const ty = t.dataset.ty, val = t.type === 'checkbox' ? t.checked : ty === 'l' ? t.value.split(',').map(s => s.trim()).filter(Boolean) : ty === 'n' ? (t.value === '' ? '' : +t.value) : ty === 'b' ? t.value === '1' : t.value;
  if (t.dataset.ar !== undefined) {
    const a = eeD.a[+t.dataset.ar], k = t.dataset.k; eeTouched.add(a.id); // (typed into: the row is saved with the entity)
    if (k === 'pk' && t.checked && !a.fk && !eeKeyOk && subtypeLink(M, eeId)) { // a subtype with a key of its own is no longer one to one with its supertype: a warning is shown, and OK makes the link an identifying relationship
      t.checked = false; ask(SUB_OWN_KEY_WARNING, 'OK', 'Cancel').then(ok => { if (ok) { eeKeyOk = true; a.pk = true; if (!eeFree()) eeKeyGroup(a); } eeRender(); }); return;
    }
    if (k === 'n' && a.fk) { a.n = t.value; const key = attr(M, a.fk.ref); if (key && t.value.trim() && t.value !== key.n) a.fk.role = t.value; else delete a.fk.role; } // a foreign key column's name is its role name
    else if (k === 'n' || k === 't') a[k] = t.value; else if (k === 'pk' || k === 'nn' || k === 'uq') { a[k] = t.checked; if (k === 'pk' && ev.type === 'change' && !eeFree()) eeKeyGroup(a); } else if (k === 'ai' || k === 'dom') setOrDrop(a, k, k === 'ai' ? t.checked : t.value); // (a check box fires input, then change: the pk move waits for the change, after which the grid is drawn again)
    else if (k === 'pn') { setOrDrop(a, 'pn', t.value.trim()); if (isOwned(M) && !ent(M, eeId).a.some(x => x.id === a.id)) a.n = t.value.trim(); } // a column added to an independent physical model: the name typed is its name (it has no logical one to derive it from)
    else if (k === 'pt') { a.pt = a.pt || {}; setOrDrop(a.pt, tgt(), t.value.trim()); if (!Object.keys(a.pt).length) delete a.pt; }
  } else if (t.dataset.pt === 'ty') { ptOf(eeD).ty = t.value; ptClean(eeD);
  } else if (t.dataset.prow !== undefined) { const r = ptOf(eeD).rows[+t.dataset.prow], f = t.dataset.pf; if (f === 'nl') { if (t.checked) delete r.nl; else r.nl = true; } else if (t.value === '') delete r[f]; else r[f] = t.value;
  } else if (t.dataset.capidx) { eeCapIdx[t.dataset.capidx] = t.checked; eeRender();
  } else if (t.dataset.p) {
    setP(eeD, t.dataset.p, val);
    if (t.dataset.p === 'd') markTyped(eeD);
    if (t.dataset.p === 'n') { $('ee-ok').disabled = !t.value.trim(); const pn = ee.querySelector('[data-p=pn]'); if (pn && !eeD.pn) pn.value = physName(t.value); } // OK stays off while the name is empty; the table name field mirrors the entity name as real text until it is typed over
  }
  else if (t.dataset.l) {
    const it = eeD[t.dataset.l][+t.dataset.i];
    if (t.dataset.c) it.cols = t.checked ? [...(it.cols || []), t.dataset.c] : (it.cols || []).filter(c => c !== t.dataset.c);
    else if (t.dataset.pr) it.priv = t.checked ? [...it.priv, t.dataset.pr] : it.priv.filter(p => p !== t.dataset.pr);
    else if (t.dataset.pv) { const p = t.dataset.pv; it.priv = it.priv.filter(x => x !== p); it.rv = (it.rv || []).filter(x => x !== p); if (t.value === 'G') it.priv.push(p); else if (t.value === 'R') it.rv.push(p); if (!it.rv.length) delete it.rv; }
    else if (t.dataset.k === 'n') it.n = val; // a key's name may be emptied while typing; it is checked on OK
    else if (val === '' || val === false) delete it[t.dataset.k]; else it[t.dataset.k] = val;
  } else if (t.dataset.st) { const s = (eeD.st = eeD.st || {}); s[t.dataset.st] = t.checked ? [...(s[t.dataset.st] || []), t.dataset.c] : (s[t.dataset.st] || []).filter(c => c !== t.dataset.c); if (!s[t.dataset.st].length) delete s[t.dataset.st]; }
  else if (t.dataset.tk !== undefined) eeD.tagsL[+t.dataset.tk][0] = t.value; else if (t.dataset.tv !== undefined) eeD.tagsL[+t.dataset.tv][1] = t.value;
  else if (t.dataset.al) { const d = eeAtt[+t.dataset.i]; if (t.dataset.al === 'opts') d.opts = t.value.split(',').map(s => s.trim()).filter(Boolean); else d[t.dataset.al] = t.value; }
  if (t.dataset.rr && ev.type === 'change') eeRender(); // a select that changes what else is shown
}
$('ee-body').addEventListener('focusin', ev => { const r = ev.target.closest && ev.target.closest('.atbl tr.attr'); if (!r) return; eeSel = [...r.parentNode.children].indexOf(r); r.parentNode.querySelectorAll('tr.sel').forEach(x => x.classList.remove('sel')); r.classList.add('sel'); });
$('ee-body').addEventListener('input', eeInput); $('ee-body').addEventListener('change', ev => { if (ev.target.dataset.rr) eeInput(ev); });
$('ee-body').addEventListener('click', ev => {
  const t = ev.target, ds = t.dataset, D = eeD, base = () => physName(D.n || 'ix');
  if (ds.tadd) { D.tagsL.push(['', '']); eeRender(); const i = ee.querySelectorAll('[data-tk]'); if (i.length) i[i.length - 1].focus(); }
  else if (ds.tdel !== undefined) { D.tagsL.splice(+ds.tdel, 1); eeRender(); }
  else if (ds.ladd) {
    const n = k => (D[k] || []).length + 1;
    if (ds.ladd === 'ak') (D.ak = D.ak || []).push({ id: uid(), n: '', cols: [] }); // no default name: the name is left for you to type
    else if (ds.ladd === 'ie' || ds.ladd === 'ix') (D.idx = D.idx || []).push({ id: uid(), n: '', cols: [], uq: false, ...(ds.ladd === 'ie' ? { ie: true } : {}) }); // no default name for an index or key (you type it); an inversion entry is only written to the database when Generate Database ticks Inversion Entries
    else if (ds.ladd === 'ck') (D.ck = D.ck || []).push({ id: uid(), n: `ck_${base()}_${n('ck')}`, x: '' });
    else if (ds.ladd === 'gr') (D.gr = D.gr || []).push({ id: uid(), to: '', priv: ['SELECT'] });
    eeRender();
  } else if (ds.cmv) { const [k, i, j, d] = ds.cmv.split(':'), c = D[k][+i].cols; [c[+j], c[+j + +d]] = [c[+j + +d], c[+j]]; eeRender(); }
  else if (ds.ptadd || ds.ptrem) { const box = ee.querySelector(`[data-pk=${ds.ptadd ? 'avail' : 'sel'}]`), ids = [...box.selectedOptions].map(o => o.value), pt = ptOf(D); pt.cols = ds.ptadd ? [...(pt.cols || []), ...ids] : (pt.cols || []).filter(c => !ids.includes(c)); ptClean(D); eeRender(); }
  else if (ds.ptup) { const box = ee.querySelector('[data-pk=sel]'), id = box.selectedOptions[0] && box.selectedOptions[0].value, c = ptOf(D).cols || [], i = c.indexOf(id), j = i + +ds.ptup; if (i >= 0 && j >= 0 && j < c.length) { [c[i], c[j]] = [c[j], c[i]]; eeRender(); ee.querySelector('[data-pk=sel]').value = id; } }
  else if (ds.pradd) { const keys = (ptOf(D).cols || []).map(id => D.a.find(a => a.id === id)).filter(Boolean).map(colName); ptClean(D); if (!keys.length) { $('ee-err').textContent = 'Choose the partition keys first (Available > Selected).'; return; } $('ee-err').textContent = ''; partitionEditor(keys, ptOf(D).rows || []).then(r => { if (r) { ptOf(D).rows = r; ptClean(D); eeRender(); } }); }
  else if (ds.prdel !== undefined) { ptOf(D).rows.splice(+ds.prdel, 1); ptClean(D); eeRender(); }
  else if (ds.prup) { const [i, d] = ds.prup.split(':').map(Number), r = ptOf(D).rows; [r[i], r[i + d]] = [r[i + d], r[i]]; eeRender(); }
  else if (ds.pgr) { for (const c of eePerm) { const [n, p] = c.split('\0'), r = permRows(D).find(x => x.n === n); permSet(D, r.k, n, p, permCell(D, n, p) === ds.pgr ? '' : ds.pgr); } eeRender(); }
  else if (ds.padd) { const n = (ee.querySelector('[data-pnew=n]').value || '').trim(), k = ee.querySelector('[data-pnew=k]').value; if (!n || !PRINCIPAL.test(n)) { $('ee-err').textContent = n ? `"${n}" is not a role or user name (letters, digits, _ $ # @ . - and spaces between words only).` : 'Type the name of a user, role or group.'; return; } $('ee-err').textContent = ''; permSet(D, k, n, 'SELECT', 'G'); eeRender(); }
  else if (t.closest('[data-pcell],[data-pname],[data-pcol]')) {
    const el = t.closest('[data-pcell],[data-pname],[data-pcol]'), cols = PRIV_COLS.filter(p => tgt() === 'oracle' || (p !== 'ALTER' && p !== 'INDEX')), keys = el.dataset.pcell !== undefined ? [el.dataset.pcell + '\0' + el.dataset.pp] : el.dataset.pname !== undefined ? cols.map(p => el.dataset.pname + '\0' + p) : permRows(D).map(r => r.n + '\0' + el.dataset.pcol);
    if (!(ev.ctrlKey || ev.metaKey)) eePerm = new Set(); for (const k of keys) eePerm.add(k); eeRender();
  }
  else if (ds.ldel) { const [k, i] = ds.ldel.split(':'); D[k].splice(+i, 1); eeRender(); }
  else if (ds.aadd) { eeAtt.push({ id: uid(), n: 'New custom property', t: 'text' }); eeRender(); }
  else if (ds.adel !== undefined) { const [d] = eeAtt.splice(+ds.adel, 1); if (D.att) delete D.att[d.id]; eeRender(); }
  else if (ds.ae !== undefined) openAe(+ds.ae);
  else if (ds.nattr) { const sel = eeSel >= 0 && eeSel < D.a.length ? eeSel : -1, at = sel < 0 ? D.a.length : !eeFree() && D.a[sel].pk ? D.a.reduce((m, x, i) => (x.pk ? i + 1 : m), 0) : sel + 1; D.a.splice(at, 0, { id: uid(), n: '', ...OPTS.modelAttr(M, OPTS.cur), pk: false }); eeSel = at; eeRender(); const f = ee.querySelectorAll('tr.attr')[at].querySelector('input:not([type=checkbox])'); if (f) { f.focus(); f.select(); } } // Add puts the new attribute directly after the selected row; Logical Order keeps a non-key out of the key block: after its last row; no selection: at the end
  else if (ds.arem !== undefined) eeRemoveAttr(+ds.arem);
  else if (ds.aup !== undefined || ds.adn !== undefined) { const i = +(ds.aup ?? ds.adn), d = ds.aup !== undefined ? -1 : 1; if (!eeCanMove(D, i, d)) return; [D.a[i], D.a[i + d]] = [D.a[i + d], D.a[i]]; eeSel = i + d; eeRender(); }
  else if (ds.swt) eeSwitchTo(ds.swt); else if (ds.uso) { eeSubOnly = t.checked; eeRender(); }
  else if (ds.cxall === 'data-p') { const all = t.checked; D.cx = {}; if (all) for (const [k] of CX_ENT_LIST) D.cx[k] = true; eeRender(); }
  else if (t.closest('[data-krow]')) { eeKeySel = t.closest('[data-krow]').dataset.krow; ee.querySelectorAll('[data-krow]').forEach(r => r.classList.toggle('sel', r.dataset.krow === eeKeySel)); ee.querySelector('[data-kedit]').disabled = false; ee.querySelector('[data-kdel]').disabled = eeKeySel === 'pk'; } // (not a redraw: a double-click needs the row to stay)
  else if (ds.kadd) openKe(null); else if (ds.kedit) { if (eeKeySel) eeKeyEdit(eeKeySel); }
  else if (ds.kdel) { if (eeKeySel && eeKeySel !== 'pk') { const [k, i] = eeKeySel.split(':'); D[k].splice(+i, 1); eeKeySel = null; eeRender(); } }
  else if (t.closest('[data-go]')) { const id = t.closest('[data-go]').dataset.go; ee.close(); sel = id; mode = pend = null; panel(); draw(); }
});
// Cancel (and Esc) always asks "Discard all the changes?", also when nothing was edited.
// The name field stops one character past the limit so the too-long message can appear, and Cancel judges a too-long name first, with no question.
async function eeCancel() { const n = String(eeD.n || '').trim(); if (n.length > entNameMax(M) && n !== ent(M, eeId).n) { $('ee-err').textContent = entNameProblem(M, n, eeId); return; } if (await askDelete('Discard all the changes?')) ee.close(); }
$('ee-cancel').addEventListener('click', eeCancel);
ee.addEventListener('cancel', ev => { ev.preventDefault(); eeCancel(); });
ee.addEventListener('dblclick', ev => { const r = ev.target.closest('[data-kdbl]'); if (r) { eeKeySel = r.dataset.kdbl; eeKeyEdit(eeKeySel); } const o = ev.target.closest('[data-eeopen]'); if (o) eeSwitch(o.dataset.eeopen); });
// Double-click on a parent or child in the Foreign Keys tab: "Save changes to this entity?" Yes / No / Cancel, then the other one opens. Yes presses OK (it stays open when OK refuses); No drops the changes.
function eeSwitch(id) {
  const d = $('eesv') || Object.assign(document.body.appendChild(document.createElement('dialog')), { id: 'eesv', innerHTML: '<p id="eesv-q"></p><menu><button type="button" data-sv="yes">Yes</button><button type="button" data-sv="no">No</button><button type="button" data-sv="cancel">Cancel</button></menu>' });
  $('eesv-q').textContent = `Save changes to this ${phys() ? 'table' : 'entity'}?`;
  d.onclick = ev => { const k = ev.target.dataset.sv; if (!k) return; d.close(); if (k === 'cancel') return; if (k === 'yes') $('ee-ok').click(); else ee.close(); if (!ee.open) openEe(id, 'fks'); };
  d.oncancel = () => { d.close(); }; d.showModal();
} // a key row (PK1 opens Edit Primary Key Name)
// friendly messages first; whatever slips through is caught by validate()
function eeCheck(o) {
  const nameless = (L, what) => (L || []).find(x => !String(x.n || x.to || '').trim()) && `A ${what} has no name.`;
  if (!o.n) return 'The entity needs a name.';
  if (o.n !== ent(M, eeId).n) { const np = entNameProblem(M, o.n, eeId); if (np) return np; } // an unchanged (imported, older) name is not re-judged
  if (o.pn && o.pn !== ent(M, eeId).pn && !o.lo) { const tp = tableNameProblem(M, o.pn, eeId); if (tp) return tp; }
  const seen = new Map();
  for (const a of o.a) { const k = String(a.n).trim().toLowerCase(); if (seen.has(k)) return a.pk || seen.get(k).pk ? 'Duplicate Primary Key.' : 'Duplicate Non-Key Attribute'; seen.set(k, a); } // ignoring case (a key on either side of the pair makes it the primary key message, whatever the order of the two rows, since a new key now sits above the non-keys)
  const keys = [...(o.ak || []), ...(o.idx || [])], e = ent(M, eeId), was = new Set([...(e.ak || []), ...(e.idx || [])].map(k => k.n.toLowerCase())), names = new Set();
  const unnamed = nameless(o.ak, 'key') || nameless(o.idx, 'key'); if (unnamed) return unnamed;
  for (const k of keys) { // an index name is unique within its owner
    const n = k.n.trim().toLowerCase(); if (names.has(n) || (!was.has(n) && M.e.some(x => x.id !== e.id && (x.sc || '') === (o.sc || '') && [...(x.ak || []), ...(x.idx || [])].some(y => y.n.toLowerCase() === n)))) return 'An index with the same name and owner already exists';
    names.add(n);
  }
  const c = (o.ck || []).find(x => !String(x.x).trim()); if (c) return `Check constraint ${c.n || '(unnamed)'} has no condition.`;
  const g = (o.gr || []).find(x => !x.to.trim() || !PRINCIPAL.test(x.to.trim())); if (g) return g.to.trim() ? `"${g.to}" is not a role or user name (letters, digits, _ $ # @ . - and spaces between words only).` : 'A permission has no role or user.';
  const gp = (o.gr || []).find(x => !x.priv.length && !(x.rv || []).length); if (gp) return `${gp.to} has no privilege to grant or revoke.`;
  const at = eeAtt.find(x => !x.n.trim()); if (at) return 'A custom property has no name.';
  return null; // a check constraint may have no name (an unnamed one stays empty)
}
$('ee-ok').addEventListener('click', () => {
  const e = ent(M, eeId), before = snap();
  for (const g of eeD.gr || []) g.to = g.to.trim();
  eeD.a = eeD.a.filter(a => String(a.n || '').trim() || ent(M, eeId).a.some(x => x.id === a.id)); // an attribute with no name is silently not added; an emptied name of an existing one is put back below
  eeD.a.forEach(a => { if (!String(a.n || '').trim()) a.n = ent(M, eeId).a.find(x => x.id === a.id).n; });
  for (const k of ['ak', 'idx']) if (eeD[k]) eeD[k] = eeD[k].filter(x => (x.cols || []).length); // a key whose columns were all removed is deleted
  const o = eeBuild(), msg = eeCheck(o); if (msg) { eeRender(); $('ee-err').textContent = msg; return; }
  o.a.forEach(a => { a.n = String(a.n).trim(); });
  for (const d of eeDoms) if (o.a.some(a => a.dom === d.id)) (M.domains = M.domains || []).push(d); // Create Domain: the domains the attributes were bound to
  M.e[M.e.findIndex(x => x.id === e.id)] = { ...o, a: [...o.a, ...eeDel] }; for (const d of eeDel) delAttr(M, d.id); // deleted columns go through delAttr, so keys, indexes and the foreign keys that copy them are cleaned too
  { const ne = ent(M, e.id); if (ne.n !== e.n) NSTD.entityRenamed(M, ne, e.n); for (const a of ne.a) { const was = e.a.find(x => x.id === a.id); if (was && was.n !== a.n) NSTD.attrRenamed(M, a); } } // Name Handling (Model Options) for (const d of eeDel) delAttr(M, d.id); // deleted columns go through delAttr, so keys, indexes and the foreign keys that copy them are cleaned too
  lnEeSave(); eeAtt.forEach(d => { d.n = d.n.trim(); }); if (eeAtt.length) M.attach = eeAtt; else delete M.attach;
  for (const x of M.e) if (x.att) { for (const k of Object.keys(x.att)) if (!eeAtt.some(d => d.id === k)) delete x.att[k]; if (!Object.keys(x.att).length) delete x.att; }
  const bad = validate(M); if (bad) { restoreM(before); $('ee-err').textContent = bad.replace(/^unsafe SQL: /, ''); return; }
  armDup(M, eeTouched); // a key typed into while a duplicate pair on it exists will ask the next time
  warnIfLocked(); commit(); ee.close(); panel(); draw();
});

// ---- Attribute Editor: everything about one column, on top of the Entity Editor (edits the draft; the entity's OK saves it)
function openAe(i) {
  aeI = i; aeTab = 'Datatype'; aeBp = {}; aeOv = {}; aeD = clone1(eeD.a[i]); { const t = termText(M)(aeD); if (t) aeD.gt = t; } aeD.tagsL = Object.entries(aeD.tags || {}); delete aeD.tags; $('ae-err').textContent = ''; aeRender(); ae.showModal();
}
const aInp = (p, label, ph, o = {}) => `<label>${label}</label><input data-ap="${p}" value="${esc(getP(aeD, p) ?? '')}" ${ph ? `placeholder="${esc(ph)}"` : ''} ${o.list ? `list="${o.list}"` : ''} ${o.off ? 'disabled' : ''}>`;
// A proposal for the term a column names none of (the glossary's names, synonyms and abbreviations), for the person to take or leave.
function termHint(a) {
  if (a.fk || a.gt || !(M.glossary || []).length) return '';
  const p = GLO.suggest({ glossary: M.glossary, e: [{ id: eeId, n: (ent(M, eeId) || {}).n, a: [a] }] })[0];
  return p ? `<p class="hint">Suggested term: <b>${esc(p.term)}</b> (${esc(p.why)}) <button type="button" data-apsg="${esc(p.term)}">Use it</button></p>` : '';
}
// The subtabs under the attribute form. Glossary has no column-level editor here yet (Where Used and Compare Options are below); Data Lineage and Data Movement Rules are in data-flow-dialogs.js.
const AE_TABS = ['Datatype', 'Default Value', 'Validation Rule/Constraint', 'Definition', 'Notes', 'Find Usages', 'Allowed Values', 'Naming Standards', 'Compare Options', 'Data Lineage', 'Security Information', 'Custom Property Bindings', 'Transfer Details Rules', 'Glossary', 'Metadata'];
let aeTab = 'Datatype', aeBp = {}, aeOv = {};
// NOT NULL as the form shows it: a foreign key column's own Allow Nulls (fk.nul) once edited, else what its relationship's existence gives.
const aeNotNull = (a, dm, ud) => (a.fk && a.fk.nul !== undefined ? !a.fk.nul : a.fk ? !!(a.nn || fkLinks(a).some(l => { const r = M.r.find(x => x.id === l.rel); return r && !r.opt; })) : !!(a.nn || a.pk || (dm && dm.nn) || (ud && ud.nn)));
const dictSel = (data, list, cur, off) => `<select data-ap="${data}" ${off ? 'disabled' : ''}><option value="">[NONE]</option>${(M[list] || []).map(o => `<option value="${esc(o.id)}" ${cur === o.id ? 'selected' : ''}>${esc(o.n)}</option>`).join('')}</select>`;
// The foreign key column's own fields: Logical Rolename, Default Column Rolename (typed only when 'Synchronize Column Rolename with Logical Rolename' is off: it then names the
// column in the physical model), and 'Edit Foreign Key Datatype', which unlocks the column's own datatype and Allow Nulls. A column that also serves another relationship has one name: no rolename here.
// Create Domain: typing a name that is not an existing domain's into the Domain Name box enables the checkbox; on Save the attribute is bound to a NEW domain of that name, made from the
// attribute's datatype. (The box is a separate text field next to the list, which keeps the list a plain pick.)
const domTaken = n => (M.domains || []).concat(eeDoms).some(d => d.n.toLowerCase() === n.trim().toLowerCase());
function newDomBox() {
  const n = aeOv.newDom || '', can = !!n.trim() && !domTaken(n);
  return `<div class="two"><div><label>New domain name</label><input data-adn="1" maxlength="128" value="${esc(n)}" placeholder="type a name to make a new domain"></div><div class="flags"><label class="chk"><input type="checkbox" data-adc="1" ${aeOv.createDom && can ? 'checked' : ''} ${can ? '' : 'disabled'}> Create Domain</label></div></div>`;
}
const fkShared = a => fkLinks(a).length > 1;
function fkBox(a) {
  const sync = !('crole' in a.fk) && !aeOv.unsync, shared = fkShared(a);
  return `<fieldset><legend>Foreign Key</legend><div class="two"><div><label>Logical Rolename</label><input data-afk="role" maxlength="100" value="${esc(a.fk.role || '')}" ${shared ? 'disabled title="This column also serves another relationship"' : ''}></div>
    <div><label>Default Column Rolename</label><input data-afk="crole" maxlength="100" value="${esc(a.fk.crole !== undefined ? a.fk.crole : a.fk.role || '')}" ${sync || shared ? 'disabled' : ''}></div></div>
    <label class="chk"><input type="checkbox" data-afk="sync" ${sync ? 'checked' : ''} ${shared ? 'disabled' : ''}> Synchronize Column Rolename with Logical Rolename</label>
    <label class="chk"><input type="checkbox" data-afk="ov" ${a.fk.ov ? 'checked' : ''}> Edit Foreign Key Datatype</label></fieldset>`;
}
// Definition of a bound attribute (Help > Options > Data Dictionary > Definition Updating): Disallow shows the domain's definition read-only; Allow lets the attribute's own text be edited
// (Override Bound Data ticked, greyed); per attribute (default) leaves Override Bound Data free and unticked. An attribute without a domain is not affected.
const defMode = dm => (dm ? OPTS.cur['dd.defn'] : '');
const defOvOn = (a, dm) => defMode(dm) === 'a' || (defMode(dm) === 'x' && (!!a.d || !!aeOv.d));
const defLock = (a, dm) => !!dm && !defOvOn(a, dm);
const defText = (a, dm) => (defLock(a, dm) ? dm.d || '' : a.d !== undefined ? a.d : defMode(dm) === 'a' && !aeOv.dT ? dm.d || '' : '');
const defOver = (a, dm) => (defMode(dm) && defMode(dm) !== 'd' ? `<label class="chk"><input type="checkbox" data-aov="d" ${defOvOn(a, dm) ? 'checked' : ''} ${defMode(dm) === 'a' ? 'disabled' : ''}> Override Bound Data</label>` : '');
function aeRender() {
  const a = aeD, doms = (M.domains || []).concat(eeDoms), fk = !!a.fk, dm = a.dom ? doms.find(d => d.id === a.dom) : undefined, ud = udtOf(M, a), bound = !!(dm || ud), ovDt = !!(a.ov && a.ov.dt), T = aeTab;
  const fkOv = fk && !!a.fk.ov, lockDt = (fk && !fkOv) || (bound && !ovDt), ovDef = !!(a.def || a.df) || aeOv.def, ovRule = !!(a.rt || a.ru) || aeOv.rule, facts = DDO.colFacts(M, { ...a, def: undefined, df: undefined, rt: undefined, ru: undefined }); // what the domain / datatype alone would give
  $('ae-title').textContent = `Edit Attribute: ${a.n}`;
  const types = [...$('ltypes').options].map(o => o.value).concat((M.udts || []).map(u => u.n));
  const top = `<div class="two">${aInp('n', fk ? 'Attribute Name (Read-Only)' : 'Attribute name', '', { off: fk })}${fk ? `<div><label>Default Column Name</label><input value="${esc(a.fk.crole || a.fk.role || a.fk.col || a.n)}" disabled></div>` : aInp('pn', 'Column name', physName(a.n))}</div>
    ${fk ? fkBox(a) : ''}
    <div class="two"><div><label>Domain Name</label><select data-ap="dom" ${fk ? 'disabled' : ''}><option value="">[NONE]</option>${doms.map(d => `<option value="${esc(d.id)}" ${a.dom === d.id ? 'selected' : ''}>${esc(DDO.shown(d.n, OPTS.cur))}</option>`).join('')}</select></div><div class="flags"><span>${a.pk ? '<b>Primary key</b>' : 'Not a primary key'}${fk ? ' · <b>Foreign key</b>' : ''}</span></div></div>
    ${fk ? '' : newDomBox()}
    <div class="ee-tabs" role="tablist">${AE_TABS.map(t => (t === 'Glossary' ? `<button type="button" role="tab" disabled aria-disabled="true" title="Terms come from a glossary server, which this tool does not have">${t}</button>` : `<button type="button" role="tab" data-aet="${esc(t)}" class="${T === t ? 'on' : ''}" aria-selected="${T === t}">${t}</button>`)).join('')}</div>`;
  const over = (k, on) => (bound ? `<label class="chk"><input type="checkbox" data-aov="${k}" ${on ? 'checked' : ''}> Override Bound Data</label>` : '');
  let h;
  if (T === 'Datatype') h = `<datalist id="aetypes">${types.map(t => `<option value="${esc(t)}">`).join('')}</datalist>${bound ? over('dt', ovDt) : ''}
    <div class="two"><div><label>Data type</label><input data-ap="t" list="aetypes" value="${esc(ud ? ud.n : a.t || '')}" placeholder="${fk && !fkOv ? 'set by the parent key' : ''}" ${lockDt ? 'disabled' : ''}></div>
    <div><label>Allow Nulls?</label><label class="chk"><input type="radio" name="aenn" data-aenn="0" ${!aeNotNull(a, dm, ud) ? 'checked' : ''} ${a.pk || (fk && !fkOv) ? 'disabled' : ''}> Yes</label> <label class="chk"><input type="radio" name="aenn" data-aenn="1" ${aeNotNull(a, dm, ud) ? 'checked' : ''} ${a.pk || (fk && !fkOv) ? 'disabled' : ''}> No</label>${a.uq ? `<label class="chk"><input type="checkbox" data-ap="uq" checked> Unique</label>` : ''}</div></div>
    <fieldset><legend>Identity Property</legend><label class="chk"><input type="checkbox" data-ap="ai" ${a.ai ? 'checked' : ''} ${fk || lockDt || !identityType(type(M, a)) ? 'disabled' : ''}> Identity Column</label>${a.ai ? `<div class="two">${aInp('seed', 'Seed', '1')}${aInp('inc', 'Increment', '1')}</div>` : ''}${a.ai && tgt() === 'postgres' ? `<label class="chk"><input type="checkbox" data-ap="gbd" ${a.gbd ? 'checked' : ''}> Generated by Default</label>` : ''}</fieldset>
    <label>Physical type for one database <span class="hint">(blank = mapped from the logical type)</span></label><div class="three">${TARGETS.map(d => `<div><span class="hint">${d}</span><input data-ap="pt.${d}" value="${esc((a.pt || {})[d] || '')}" placeholder="${esc(ptype(M, { ...a, pt: undefined }, d))}" ${fk && !fkOv ? 'disabled' : ''}></div>`).join('')}</div>`;
  else if (T === 'Default Value') h = `${over('def', ovDef)}<label>Default Value Binding</label>${dictSel('df', 'defaults', a.df, fk || (bound && !ovDef))}${bound && !ovDef && facts.def ? `<label>Bound Default Value Definition:</label><input value="${esc(facts.def)}" disabled>` : ''}${aInp('def', 'Declarative Default:', 'e.g. 0 or CURRENT_TIMESTAMP', { off: fk || !!a.df || (bound && !ovDef) })}<label class="chk"><input type="checkbox" disabled> Propagate Default to Child Keys</label>`;
  else if (T === 'Validation Rule/Constraint') h = `${over('rule', ovRule)}<label>Validation Rule Binding</label>${dictSel('ru', 'rules', a.ru, fk || (bound && !ovRule))}${bound && !ovRule && facts.rule ? `<label>Bound Validation Rule Definition:</label><input value="${esc(facts.rule)}" disabled>` : ''}${aInp('rn', 'Check Constraint:', 'constraint name', { off: fk })}${aInp('rt', 'Check Constraint Value:', '@var > 0', { off: fk || !!a.ru || (bound && !ovRule) })}<p class="hint">@var stands for the column; it is written as the column's name in the CHECK.</p>`;
  else if (T === 'Definition') h = `${defOver(a, dm)}<label>Definition</label><textarea data-ap="d" ${defLock(a, dm) ? 'disabled' : ''}>${esc(defText(a, dm))}</textarea><div class="two">${aInp('gt', 'Business term', '', { list: 'gterms' })}</div>${termHint(a)}`;
  else if (T === 'Notes') h = `<label>Notes</label><textarea data-ap="note">${esc(a.note || '')}</textarea>`;
  else if (T === 'Allowed Values') h = refBind(a, M, 'Attribute').replace('data-d="rv"', 'data-ap="rv"');
  else if (T === 'Naming Standards') h = `<label>Naming Convention</label>${dictSel('nt', 'nsts', a.nt)}<label class="chk"><input type="checkbox" data-ap="frz" ${a.frz ? 'checked' : ''}> Freeze Names</label><p class="hint">Freeze Names keeps any naming standard from changing this name. Without a template here the entity's is used.</p>`;
  else if (T === 'Security Information') h = bpHtml('secprop', a, aeBp, 'attr');
  else if (T === 'Custom Property Bindings') h = bpHtml('att', a, aeBp, 'attr');
  else if (T === 'Metadata') h = `<div class="two">${aInp('steward', 'Steward')}${aInp('rx', 'Validation rule (a regular expression)')}${aInp('ref', 'Standards it follows')}</div><label>Tags</label>${tableOf(['Key', 'Value', ''], a.tagsL.map(([k, v], i) => `<tr><td><input data-atk="${i}" value="${esc(k)}" aria-label="Tag key"></td><td><input data-atv="${i}" value="${esc(v)}" aria-label="Tag value"></td><td><button type="button" data-atdel="${i}">✕</button></td></tr>`), 'No tags.')}<p><button type="button" data-atadd="1">+ tag</button></p>`;
  else if (T === 'Data Lineage' || T === 'Transfer Details Rules') h = lnAttrTab(T, a);
  else if (T === 'Find Usages') h = usedHtml(USE.whereUsed(M, aeD.id).uses, 'this attribute');
  else if (T === 'Compare Options') h = cmpTree('data-ap', aeD.cx || {}, CX_ATTR_LIST, 'Do not compare object', 'Selecting a property means differences in it are ignored in Compare and Merge. Compare and Merge reads Datatype, Nullability and Identity; Domain and Identity Properties are kept with the attribute.');
  else h = `<p class="hint">${T} is not a separate editor for a column in Archos DataLabs yet.</p>`;
  $('ae-body').innerHTML = top + `<div id="ae-sub">${h}</div>`;
}
// A foreign key field of the attribute form changed (the draft aeD holds it until the entity's OK).
function fkEdit(t, k) {
  const f = aeD.fk;
  if (k === 'role') { const v = t.value.trim(); if (v) f.role = v; else delete f.role; if (!('crole' in f) && !aeOv.unsync) { const c = $('ae-body').querySelector('[data-afk=crole]'); if (c) c.value = v; } }
  else if (k === 'crole') { const v = t.value.trim(); f.crole = v; }
  else if (k === 'sync') { if (t.checked) { delete f.crole; aeOv.unsync = false; } else { aeOv.unsync = true; f.crole = f.role || ''; } aeRender(); }
  else if (k === 'ov') { // Edit Foreign Key Datatype: the column's own datatype and nulls, started from the parent's; unticked, the parent's again
    if (t.checked) { const own = { ...aeD, fk: { ...f, ov: undefined } }; aeD.t = type(M, own); const pt = typeSrc(M, own).pt; if (pt) aeD.pt = { ...pt }; f.ov = true; }
    else { delete f.ov; delete f.nul; delete aeD.t; delete aeD.pt; delete aeD.udt; }
    aeRender();
  }
}
$('ae-body').addEventListener('input', ev => {
  const t = ev.target, ds = t.dataset; if (ds.ap === 'n' || ds.ap === 'pn') shiftLive(t); // Case Shift while typing
  if (ds.ap) {
    const v = t.type === 'checkbox' ? t.checked : t.value;
    if (ds.ap === 't') { const u = (M.udts || []).find(x => x.n.toLowerCase() === t.value.trim().toLowerCase()); if (u) { aeD.udt = u.id; aeD.t = u.t; } else { delete aeD.udt; aeD.t = t.value; } if (ev.type === 'change') aeRender(); return; }
    if (ds.ap === 'd') aeOv.dT = true; // the text was typed in: an emptied definition stays empty (Allow Updating shows the domain's only until then)
    setP(aeD, ds.ap, v);
    if (ds.ap === 'd') markTyped(aeD);
    if (ds.ap === 'dom') { if (v) delete aeD.udt; const d = (M.domains || []).find(x => x.id === v); if (d && !String(aeD.n || '').trim()) { aeD.n = d.an; aeD.pn = d.cn; } if (!d && aeD.ov) delete aeD.ov; aeRender(); } // the attribute and column names start from the domain's
    else if (['ai', 'df', 'ru', 'rv', 'nt', 'frz', 'cx.all'].includes(ds.ap)) { if (ds.ap === 'df' && v) delete aeD.def; if (ds.ap === 'ru' && v) delete aeD.rt; aeRender(); }
  } else if (ds.adn) { aeOv.newDom = t.value; const c = $('ae-body').querySelector('[data-adc]'), can = !!t.value.trim() && !domTaken(t.value); c.disabled = !can; if (!can) { c.checked = false; aeOv.createDom = false; } }
  else if (ds.adc) aeOv.createDom = t.checked;
  else if (ds.afk) fkEdit(t, ds.afk);
  else if (ds.aenn !== undefined) { if (aeD.fk) aeD.fk.nul = ds.aenn === '0'; else if (ds.aenn === '1') aeD.nn = true; else delete aeD.nn; }
  else if (ds.aov) { // Override Bound Data: the column keeps its own value; unticked it goes back to what the domain gives
    const k = ds.aov; if (k === 'dt') { if (t.checked) { const src = domainOf(M, aeD) || udtOf(M, aeD); aeD.ov = { dt: true }; if (src) aeD.t = src.t; } else if (aeD.ov) { delete aeD.ov; } }
    else if (k === 'd') { aeOv.d = t.checked; if (t.checked) { const d = domainOf(M, aeD); if (d && aeD.d === undefined && d.d) aeD.d = d.d; } else delete aeD.d; aeRender(); }
    else { aeOv[k] = t.checked; if (!t.checked) { if (k === 'def') { delete aeD.def; delete aeD.df; } else { delete aeD.rt; delete aeD.ru; } } } aeRender();
  }
  else if (ds.atk !== undefined) aeD.tagsL[+ds.atk][0] = t.value; else if (ds.atv !== undefined) aeD.tagsL[+ds.atv][1] = t.value;
});
$('ae-body').addEventListener('click', ev => {
  const ds = ev.target.dataset, tb = ev.target.closest('[data-aet]');
  if (tb) { aeTab = tb.dataset.aet; aeRender(); } else if (ds.swt) eeSwitchTo(ds.swt); else if (ds.uso) { eeSubOnly = ev.target.checked; aeRender(); }
  else if (ds.cxall === 'data-ap') { aeD.cx = {}; if (ev.target.checked) for (const [k] of CX_ATTR_LIST) aeD.cx[k] = true; aeRender(); } else if (ds.apsg !== undefined) { aeD.gt = ds.apsg; aeRender(); } else if (ds.atadd) { aeD.tagsL.push(['', '']); aeRender(); } else if (ds.atdel !== undefined) { aeD.tagsL.splice(+ds.atdel, 1); aeRender(); }
});
$('ae-cancel').addEventListener('click', () => ae.close());
$('ae-ok').addEventListener('click', () => {
  const a = aeD, tags = {}; for (const [k, v] of a.tagsL) if (k.trim()) tags[k.trim()] = v;
  delete a.tagsL; if (Object.keys(tags).length) a.tags = tags;
  a.n = String(a.n || '').trim(); if (!a.n) { a.tagsL = Object.entries(tags); $('ae-err').textContent = 'The attribute needs a name.'; return; }
  for (const k of ['pn', 'gt', 'steward', 'rx', 'rn', 'ref', 'def', 'dom', 'rt', 'note', 'df', 'ru', 'rv', 'udt', 'nt']) if (typeof a[k] === 'string') { a[k] = a[k].trim(); if (!a[k]) delete a[k]; }
  if (!a.ai) delete a.gbd; if (!a.rt) delete a.rn; // Generated by Default and a check constraint's name belong to an identity column and a check
  for (const k of ['seed', 'inc']) { if (!a.ai) delete a[k]; else if (a[k] !== undefined && a[k] !== '') { const v = Number(a[k]); if (!Number.isSafeInteger(v)) { a.tagsL = Object.entries(tags); $('ae-err').textContent = `${k === 'seed' ? 'Seed' : 'Increment'} must be a whole number.`; return; } a[k] = v; } else delete a[k]; } // identity seed and increment
  { const g = a.gt && GLO.find(M, a.gt); if (g) { a.gt = g.term; a.gi = g.id; } else delete a.gi; } // the text in the field is what the person means: link it to the term it names, or leave it as a word
  if (a.pt) { for (const [k, v] of Object.entries(a.pt)) if (!String(v).trim()) delete a.pt[k]; if (!Object.keys(a.pt).length) delete a.pt; }
  if (!a.d) delete a.d;
  if (aeOv.createDom && !a.fk) { // Create Domain: a new domain made from this attribute (name, datatype, nulls), the attribute bound to it
    const dn = String(aeOv.newDom || '').trim();
    if (!dn || dn.length > 128 || CONTROL.test(dn) || domTaken(dn)) { a.tagsL = Object.entries(tags); $('ae-err').textContent = !dn || domTaken(dn) ? 'Give the new domain a name no other domain has.' : 'The domain name is not valid (up to 128 characters, no control characters).'; return; }
    const d = { id: uid(), n: dn, an: a.n, cn: a.pn || physName(a.n), t: type(M, a) || 'CHAR(10)', ...(a.pt ? { pt: { ...a.pt } } : {}), ...(a.nn && !a.pk ? { nn: true } : {}) };
    eeDoms.push(d); a.dom = d.id; delete a.udt; delete a.pt; delete a.t; delete a.nn;
  }
  if (a.fk) { // the foreign key's names: a rolename must be free in the entity; a column rolename that says what the logical name says is just the synchronized state
    const key = (attr(M, a.fk.ref) || {}).n || '', role = String(a.fk.role || '').trim(), want = role || key, crole = String(a.fk.crole === undefined ? '' : a.fk.crole).trim();
    if (role) a.fk.role = role; else delete a.fk.role;
    if (eeD.a.some((x, i) => i !== aeI && x.n === want)) { a.tagsL = Object.entries(tags); $('ae-err').textContent = `The rolename "${want}" is already an attribute of this entity.`; return; }
    if (crole && crole !== want && eeD.a.some((x, i) => i !== aeI && colNameFor(x).toLowerCase() === crole.toLowerCase())) { a.tagsL = Object.entries(tags); $('ae-err').textContent = `The column rolename "${crole}" is already a column of this table.`; return; }
    if (crole && crole !== want) a.fk.crole = crole; else delete a.fk.crole;
    if (!a.fk.ov) { delete a.fk.nul; }
  }
  eeD.a[aeI] = a; eeTouched.add(a.id); ae.close(); eeRender();
});

// ---- Inline attribute entry: after a new entity is named, Enter opens a box for its first key attribute on the diagram; Enter asks its datatype (a small Datatype box with a tick and a cross),
// Enter again adds it as a PRIMARY KEY attribute and opens the next row; Esc (or the cross) stops. A name that repeats a key of the entity is refused (the Entity Editor's own rule).
function inlineAttr(id) {
  const e = ent(M, id), at = e && P(e); if (!e || !at || phys() || concept() || document.getElementById('inla')) return;
  const st = $('stage'), sr = st.getBoundingClientRect(), cr = cv.getBoundingClientRect(), w = Math.max(110, DG.wOf(ctx(), e) * V.s), top = at.y + 31 + e.a.filter(a => a.pk).length * 20;
  const box = document.createElement('div'); box.id = 'inla'; box.className = 'inla';
  box.style.cssText = `position:absolute;left:${cr.left - sr.left + V.tx + (at.x + 24) * V.s}px;top:${cr.top - sr.top + V.ty + top * V.s}px;width:${Math.max(90, w - 30 * V.s)}px`;
  box.innerHTML = '<input id="inla-n" maxlength="128" aria-label="Attribute name" autocomplete="off"><div id="inla-t" hidden><label for="inla-d">Datatype</label><input id="inla-d" maxlength="100" aria-label="Datatype" list="ltypes" autocomplete="off"><button type="button" id="inla-ok" title="Add the attribute" aria-label="Add the attribute">✓</button><button type="button" id="inla-no" title="Stop" aria-label="Stop">✗</button></div>';
  st.appendChild(box); const nm = $('inla-n'), dt = $('inla-d'), dtp = $('inla-t'); nm.focus();
  let over = false;
  const end = () => { if (over) return; over = true; box.remove(); };
  const add = () => { // -> true when the attribute was added (the next row opens)
    const n = nm.value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; const t = dt.value.trim() || 'CHAR(10)';
    if (!n) return false;
    if (ent(M, id).a.some(a => a.n.toLowerCase() === n.toLowerCase())) { toast('Duplicate Primary Key.'); return false; } // the same wording as the Entity Editor's check
    const before = snap(); ent(M, id).a.push({ id: uid(), n, t, pk: true });
    const bad = validate(M); if (bad) { restoreM(before); toast(bad.replace(/^unsafe SQL: /, '')); return false; }
    commit(); panel(); draw(); return true;
  };
  const next = () => { end(); setTimeout(() => inlineAttr(id), 0); };
  nm.addEventListener('input', () => shiftLive(nm)); // Case Shift while typing
  nm.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); if (nm.value.trim()) { dtp.hidden = false; dt.value = dt.value || 'CHAR(10)'; dt.focus(); dt.select(); } } else if (ev.key === 'Escape') end(); });
  dt.addEventListener('keydown', ev => { ev.stopPropagation(); if (ev.key === 'Enter') { ev.preventDefault(); if (add()) next(); } else if (ev.key === 'Escape') end(); });
  $('inla-ok').addEventListener('click', () => { if (add()) next(); }); $('inla-no').addEventListener('click', end);
  box.addEventListener('focusout', ev => { if (!box.contains(ev.relatedTarget)) setTimeout(() => { if (!over && !box.contains(document.activeElement)) { if (nm.value.trim() && dtp.hidden) add(); end(); } }, 0); }); // clicking away keeps a typed name (with the default type), like the entity's own name box
}

// ---- Resize (Ctrl+R): the selected entities go back to the size that fits their text; a size made with a handle (in app.js) is dropped.
CMDS.resize = () => {
  const ids = multi.size ? [...multi] : sel ? [sel] : [], es = ids.map(i => ent(M, i)).filter(Boolean);
  if (!es.length) return toast('Select an entity first.');
  if (es.some(e => e.sz)) { es.forEach(e => delete e.sz); commit(); draw(); }
};

// ---- Comments (Alt+C): a list where each comment shows "<user> <date time>" with a red X, newest on top, then Add, Delete, Delete All (always enabled), a box for the new text, OK, Cancel (asks Discard all the changes? after an edit), Help.
// The list is e.cmt: {t, u, d} each (the Note tab's single text is separate). The sync box is drawn disabled (shared comment sync is not built).
const cmDlg = document.createElement('dialog'); cmDlg.id = 'cm';
cmDlg.innerHTML = '<h3 id="cm-t">Comments</h3><div id="cm-list" class="cm-list" role="listbox" aria-label="Comments"></div><menu class="cm-b"><button type="button" id="cm-add" disabled>Add</button><button type="button" id="cm-del" disabled>Delete</button><button type="button" id="cm-all">Delete All</button></menu><textarea id="cm-text" rows="4" maxlength="5000" aria-label="New comment"></textarea><menu><label class="chk" style="margin-right:auto" title="Not available in this version."><input type="checkbox" id="cm-sync" disabled> Sync comments (not available in this version)</label><button type="button" id="cm-ok">OK</button><button type="button" id="cm-cancel">Cancel</button><button type="button" id="cm-help">Help</button></menu>';
document.body.appendChild(cmDlg);
let cmId = null, cmL = [], cmSel = -1, cmUser = '', cmBase = ''; api.user().then(u => { cmUser = u || ''; }).catch(() => {});
const cmObj = c => (typeof c === 'string' ? { t: c } : c); // a comment saved before the stamp: text only
function cmRender() {
  const list = $('cm-list'); list.textContent = '';
  cmL = cmL.map(cmObj);
  for (let i = cmL.length - 1; i >= 0; i--) { // newest on top
    const c = cmL[i], row = document.createElement('div'), h = document.createElement('div'), t = document.createElement('div'), x = document.createElement('button');
    row.className = 'cm-item' + (i === cmSel ? ' on' : ''); row.dataset.i = i; row.setAttribute('role', 'option'); h.className = 'cm-h'; t.className = 'cm-t'; x.type = 'button'; x.className = 'cm-x'; x.title = 'Delete this comment'; x.textContent = '✕'; x.setAttribute('aria-label', 'Delete this comment');
    h.textContent = DDO.stamp(c); t.textContent = c.t; // text, never markup
    row.append(h, t, x); list.appendChild(row);
  }
  $('cm-del').disabled = cmSel < 0; $('cm-add').disabled = !$('cm-text').value.trim();
}
// ':pm' is the physical model node (the same dialog, titled "Comments - <model name>"; the list lives on the model's own entry, M.physical[].cmt); a subtype group has comments too (the dialog is titled just "Comments")
const cmHolder = id => (id === ':pm' ? (M.physical || []).find(x => x.id === M.pm) || { n: M.name || 'Untitled', cmt: undefined, implicit: true } : ent(M, id) || clusterOf(M, id));
function openComments(id) {
  const e = cmHolder(id); if (!e) return;
  cmId = id; cmL = [...(e.cmt || [])]; cmBase = JSON.stringify(cmL.map(cmObj)); cmSel = -1; $('cm-t').textContent = e.n === undefined ? 'Comments' : `Comments - ${e.n}`; $('cm-text').value = ''; cmRender(); cmDlg.showModal(); $('cm-text').focus();
}
CMDS.pmComments = () => openComments(':pm');
CMDS.entComments = () => (cmHolder(sel) ? openComments(sel) : toast('Select an entity first.'));
$('cm-text').addEventListener('input', () => { $('cm-add').disabled = !$('cm-text').value.trim(); });
$('cm-list').addEventListener('click', ev => { const r = ev.target.closest('.cm-item'); if (!r) return; const i = +r.dataset.i; if (ev.target.closest('.cm-x')) { cmL.splice(i, 1); cmSel = -1; } else cmSel = i; cmRender(); });
$('cm-add').addEventListener('click', () => { const t = $('cm-text').value.replace(new RegExp(NOTE_BAD.source, 'g'), '').trim(); if (!t || cmL.length >= 500) return; cmL.push({ t: t.slice(0, 5000), ...(cmUser ? { u: cmUser.slice(0, 128) } : {}), d: new Date().toISOString() }); $('cm-text').value = ''; cmSel = -1; cmRender(); });
$('cm-del').addEventListener('click', () => { if (cmSel >= 0) { cmL.splice(cmSel, 1); cmSel = -1; cmRender(); } });
$('cm-all').addEventListener('click', () => { cmL = []; cmSel = -1; cmRender(); });
$('cm-cancel').addEventListener('click', async () => { if (JSON.stringify(cmL.map(cmObj)) !== cmBase && !(await ask('Discard all the changes?', 'Yes', 'No'))) return; cmDlg.close(); }); // Cancel with an unsaved Add asks first (No keeps the dialog)
cmDlg.addEventListener('cancel', ev => { ev.preventDefault(); $('cm-cancel').click(); }); // Esc is Cancel
$('cm-help').addEventListener('click', () => openHelp());
$('cm-ok').addEventListener('click', () => {
  let e = cmHolder(cmId); cmDlg.close(); if (!e) return;
  if (JSON.stringify((e.cmt || []).map(cmObj)) === JSON.stringify(cmL)) return; if (e.implicit) e = ensurePhysical(M); /* the model had no entry of its own yet */ if (cmL.length) e.cmt = cmL; else delete e.cmt; commit(); panel(); draw();
});

// ---- Entity/Attributes Colors and Fonts and Selection Style. Per entity: bg (body background), ol (outline), fc {category: text colour}, ff {category: font}; the categories are the
// Category list (ENT_CATS in model.js). A setting left out means "use the model's" (Colors & Fonts). Current Text Selection: a click on an attribute row of the preview highlights it (the Category combo stays) and its Set Font / Set Color change that row only (e.rs[attribute id] = {c, f}). The Apply to all submodels box is shown but changes nothing (an entity's colours here are one setting for every diagram). A category the diagram does not draw (Triggers, Attachments, Data Security) keeps its setting with no visible effect.
const esDlg = document.createElement('dialog'); esDlg.id = 'es'; esDlg.className = 'wide'; document.body.appendChild(esDlg);
let esId = null, esD = {}, esCat = 'pk', esRow = null, esFontOpen = false; // esRow: the preview row clicked (an attribute id), the one Current Text Selection changes
const ES_DEFAULT = { bg: '#ffffff', ol: '#333333', fc: '#222222' };
function esPreview() {
  const e = ent(M, esId); if (!e) return;
  const d = { ...clone1(e), x: 0, y: 0 }; for (const k of ['bg', 'ol', 'fc', 'ff']) delete d[k];
  if (esD.bg) d.bg = esD.bg; if (esD.ol) d.ol = esD.ol; if (esD.fc && Object.keys(esD.fc).length) d.fc = esD.fc; if (esD.ff && Object.keys(esD.ff).length) d.ff = esD.ff; delete d.rs; if (esD.rs && Object.keys(esD.rs).length) d.rs = esD.rs;
  const T = { ...M, e: [d], r: [], views: [], vr: [], sc: [] };
  $('es-prev').innerHTML = DG.standalone({ ...ctx(), M: T, dg: null, phys: false, level: 'logical', sel: null, pend: null, multi: null, locks: null, detail: 'all', types: true, rowIds: true, hiRow: esRow });
}
function esRender() {
  const f = (esD.ff || {})[esCat] || {}, col = k => (typeof esD[k] === 'string' ? esD[k] : ES_DEFAULT[k]);
  esDlg.innerHTML = `<h3>Colors and Fonts for '${esc((ent(M, esId) || {}).n || '')}'</h3><div class="es"><div id="es-prev" class="cf-prev"></div><div>
    <fieldset><legend>Entity</legend><div class="two"><div><label>Background</label><input type="color" data-es="bg" value="${col('bg')}" aria-label="Background Set Color"> <button type="button" data-esclr="bg">Default</button></div>
      <div><label>Outline</label><input type="color" data-es="ol" value="${col('ol')}" aria-label="Outline Set Color"> <button type="button" data-esclr="ol">Default</button></div></div></fieldset>
    <fieldset><legend>Category</legend><select data-es="cat" aria-label="Category">${ENT_CATS.map(([k, t]) => `<option value="${k}" ${k === esCat ? 'selected' : ''}>${esc(t)}${(esD.fc || {})[k] || (esD.ff || {})[k] ? ' *' : ''}</option>`).join('')}</select>
      <label>Set Color</label><input type="color" data-es="fc" value="${(esD.fc || {})[esCat] || ES_DEFAULT.fc}" aria-label="Category Set Color"> <button type="button" data-esclr="fc">Default</button>
      <fieldset><legend>Set Font</legend>${fontFields(f, 'esf')}<p><button type="button" data-esclr="ff">Use the default font</button></p></fieldset></fieldset>
    <fieldset><legend>Current Text Selection</legend><label>Font:</label> <button type="button" data-esrow="font">Set Font</button> <label>Text Color:</label> <button type="button" data-esrow="color">Set Color</button><input type="color" data-es="rc" value="${(esD.rs && esD.rs[esRow] && esD.rs[esRow].c) || ES_DEFAULT.fc}" aria-label="Current Text Selection Set Color" tabindex="-1" style="position:absolute;opacity:0;width:0;height:0">
      ${esFontOpen && esRow ? `<div>${fontFields(((esD.rs || {})[esRow] || {}).f || {}, 'esr')}<p><button type="button" data-esclr="rs">Use the category font and colour</button></p></div>` : ''}</fieldset>
    <label class="chk" title="An entity's colours are one setting for every submodel here, so this box changes nothing."><input type="checkbox" data-es="all"> Apply to all submodels</label></div></div>
    <p id="es-err" class="err" role="alert"></p><menu><button type="button" id="es-ok">OK</button><button type="button" id="es-cancel">Cancel</button><button type="button" id="es-help">Help</button></menu>`;
  esPreview();
}
function openEntStyle(id, focus) {
  const e = ent(M, id); if (!e) return;
  esId = id; esD = { bg: e.bg, ol: e.ol, fc: { ...(e.fc || {}) }, ff: clone1(e.ff || {}) }; for (const k of ['bg', 'ol']) if (!esD[k]) delete esD[k];
  esCat = 'pk'; esRow = null; esFontOpen = false; esD.rs = clone1(e.rs || {}); esRender(); esDlg.showModal(); const c = focus && esDlg.querySelector(`[data-es=${focus}]`); if (c) c.focus();
}
esDlg.addEventListener('input', ev => {
  const t = ev.target, k = t.dataset.es, ff = t.dataset.esf;
  if (k === 'cat') { esCat = t.value; return esRender(); }
  if (k === 'rc') { const r = ((esD.rs = esD.rs || {})[esRow] = esD.rs[esRow] || {}); r.c = t.value; return esPreview(); }
  if (ev.target.dataset.esr) { const r = ((esD.rs = esD.rs || {})[esRow] = esD.rs[esRow] || {}), f = r.f || (r.f = {}); fontSet(f, ev.target.dataset.esr, t); if (!Object.keys(f).length) delete r.f; if (!Object.keys(r).length) delete esD.rs[esRow]; if (ev.target.dataset.esr === 'st' || t.type === 'checkbox') return esRender(); return esPreview(); }
  if (k === 'bg' || k === 'ol') esD[k] = t.value; else if (k === 'fc') (esD.fc = esD.fc || {})[esCat] = t.value;
  else if (ff) { esD.ff = esD.ff || {}; const f = esD.ff[esCat] || (esD.ff[esCat] = {}); fontSet(f, ff, t); if (!Object.keys(f).length) delete esD.ff[esCat]; if (ff === 'st' || t.type === 'checkbox') return esRender(); }
  esPreview();
});
esDlg.addEventListener('click', ev => {
  const pr = ev.target.closest('[data-esrow]'), row = ev.target.closest('#es-prev');
  if (row && !pr) { const r = ev.target.closest('[data-row]'); esRow = r ? r.dataset.row : null; esFontOpen = false; return esRender(); } // the entity name row (or blank space) highlights nothing
  if (pr) { if (!esRow) { $('es-err').textContent = 'Click a row in the preview first.'; return; } $('es-err').textContent = ''; if (pr.dataset.esrow === 'font') { esFontOpen = !esFontOpen; return esRender(); } return esDlg.querySelector('[data-es=rc]').click(); }
  const c = ev.target.closest('[data-esclr]'); if (!c) return; const k = c.dataset.esclr;
  if (k === 'rs') { delete (esD.rs || {})[esRow]; return esRender(); }
  if (k === 'bg' || k === 'ol') delete esD[k]; else if (esD[k === 'fc' ? 'fc' : 'ff']) delete esD[k === 'fc' ? 'fc' : 'ff'][esCat];
  esRender();
});
esDlg.addEventListener('click', ev => {
  if (ev.target.id === 'es-cancel') esDlg.close(); else if (ev.target.id === 'es-help') openHelp('diagram');
  else if (ev.target.id === 'es-ok') {
    const e = ent(M, esId); if (!e) return esDlg.close();
    if ([...Object.values(esD.ff || {}), ...Object.values(esD.rs || {}).map(r => r.f).filter(Boolean)].some(f => fontsProblem({ en: f }))) { $('es-err').textContent = 'A font name may use letters, digits, spaces, commas, dots, underscores and hyphens (up to 64 characters), and the size 6 to 72.'; return; }
    for (const k of ['bg', 'ol']) if (esD[k]) e[k] = esD[k]; else delete e[k];
    for (const k of ['fc', 'ff', 'rs']) if (esD[k] && Object.keys(esD[k]).length) e[k] = esD[k]; else delete e[k];
    esDlg.close(); commit(); panel(); draw();
  }
});
// ---- Entity Background/Outline Color: a small "Entity Color" dialog: Color Type (Background Color, Outline Color), Set Color, Apply to all submodels, OK, Cancel, Help. Set Color is the system colour picker;
// the Apply to all submodels box changes nothing (an entity's colours are one setting for every submodel here). It colours every selected entity.
const ecDlg = document.createElement('dialog'); ecDlg.id = 'ec';
ecDlg.innerHTML = `<h3>Entity Color</h3><fieldset><legend>Color Type</legend><label class="chk"><input type="radio" name="ec-t" value="bg" checked> Background Color</label> <label class="chk"><input type="radio" name="ec-t" value="ol"> Outline Color</label></fieldset>
  <p><button type="button" id="ec-set">Set Color</button><input type="color" id="ec-c" aria-label="Set Color" tabindex="-1" style="position:absolute;opacity:0;width:0;height:0"></p>
  <label class="chk" title="An entity's colours are one setting for every submodel here, so this box changes nothing."><input type="checkbox" id="ec-all"> Apply to all submodels</label>
  <menu><button type="button" id="ec-ok">OK</button><button type="button" id="ec-cancel">Cancel</button><button type="button" id="ec-help">Help</button></menu>`;
document.body.appendChild(ecDlg);
let ecIds = [], ecPick = {};
function openEntColor(id) {
  const es = esTargets(id); if (!es.length) return toast('Select an entity first.');
  ecIds = es.map(e => e.id); ecPick = {}; ecDlg.querySelector('[name=ec-t][value=bg]').checked = true; $('ec-all').checked = false; $('ec-c').value = es[0].bg || ES_DEFAULT.bg; ecDlg.showModal();
}
const ecType = () => ecDlg.querySelector('[name=ec-t]:checked').value;
ecDlg.addEventListener('change', ev => { if (ev.target.name === 'ec-t') $('ec-c').value = ecPick[ecType()] || (ent(M, ecIds[0]) || {})[ecType()] || ES_DEFAULT[ecType()]; });
$('ec-set').addEventListener('click', () => $('ec-c').click());
$('ec-c').addEventListener('input', () => { ecPick[ecType()] = $('ec-c').value; });
$('ec-cancel').addEventListener('click', () => ecDlg.close()); $('ec-help').addEventListener('click', () => openHelp('diagram'));
$('ec-ok').addEventListener('click', () => { // each colour picked is applied, an untouched one is left as it is
  const es = ecIds.map(i => ent(M, i)).filter(Boolean); ecDlg.close(); if (!es.length || !Object.keys(ecPick).length) return;
  for (const e of es) for (const [k, v] of Object.entries(ecPick)) e[k] = v;
  commit(); panel(); draw();
});
const ES_SWATCH = [['Black', '#000000'], ['Maroon', '#800000'], ['Green', '#008000'], ['Olive', '#808000'], ['Navy', '#000080'], ['Purple', '#800080'], ['Teal', '#008080'], ['Silver', '#c0c0c0'], ['Light Green', '#c0dcc0'], ['Light Blue', '#a6caf0'], ['Cream', '#fffbf0'], ['Gray', '#a0a0a4'], ['Dark Gray', '#808080'], ['Red', '#ff0000'], ['Lime', '#00ff00'], ['Yellow', '#ffff00'], ['Blue', '#0000ff'], ['Fuchsia', '#ff00ff'], ['Aqua', '#00ffff'], ['White', '#ffffff']]; // the gallery's 20 swatches in two rows of ten
const esTargets = id => (id && !multi.has(id) ? [id] : multi.size ? [...multi] : sel ? [sel] : []).map(i => ent(M, i)).filter(Boolean);
function esApply(id, kind, hexv) { // kind: bg | ol | text; hexv null = Automatic (back to the model's)
  const es = esTargets(id); if (!es.length) return toast('Select an entity first.');
  for (const e of es) {
    if (kind === 'text') { if (hexv) e.fc = Object.fromEntries(ENT_CATS.map(([k]) => [k, hexv])); else delete e.fc; } else if (hexv) e[kind] = hexv; else delete e[kind];
  }
  commit(); panel(); draw();
}
const esGallery = (id, kind) => [{ label: 'Automatic', swatch: '#000000', run: () => esApply(id, kind, null) }, ...ES_SWATCH.map(([label, h]) => ({ label, swatch: h, cell: true, run: () => esApply(id, kind, h) })), { sep: 1 }, { label: 'More Colors…', run: () => openEntStyle(esTargets(id)[0].id, kind === 'text' ? 'fc' : kind) }];
// The items shared by the Diagram ribbon's Selection Style and the entity menu's Entity Color and Font Settings (id: the entity right-clicked, none for the ribbon).
const entStyleItems = id => { const off = () => !esTargets(id).length, ctxMenu = !!id; // the entity's menu words them for the entity, the ribbon's Selection Style for the object
  const reset = { label: ctxMenu ? 'Set Entity to Use Submodel Defaults' : 'Set Object Back to Submodel Defaults', run: () => { for (const e of esTargets(id)) for (const k of ['bg', 'ol', 'fc', 'ff', 'rs', 'col']) delete e[k]; commit(); panel(); draw(); }, disabled: off };
  const dlg = { label: ctxMenu ? 'Entity/Attributes Colors and Fonts…' : 'Object Colors and Fonts…', run: () => openEntStyle(esTargets(id)[0].id), disabled: off };
  return ctxMenu ? [dlg, { label: 'Entity Background/Outline Color…', run: () => openEntColor(id), disabled: off }, reset]
    : [dlg, reset, { label: 'Background Color', sub: esGallery(id, 'bg'), disabled: off }, { label: 'Outline Color', sub: esGallery(id, 'ol'), disabled: off }, { label: 'Text Color', sub: esGallery(id, 'text'), disabled: off }]; };

// ---- entity menu: Create View (a view that reads this table, placed beside it) and Remove From Business Data Object
function entCreateView(id) {
  const e = ent(M, id), p = e && P(e); if (!p || concept()) return;
  const x = snapv(p.x + DG.wOf(ctx(), e) + 40), y = snapv(p.y), v = addView(M, { x, y, tables: [id] }), dg = dgObj();
  if (dg) dg.objs.push({ id: v.id, x, y }); multi.clear(); sel = v.id; commit(); panel(); draw();
}

// ---- Key Editor: Name (OK stays off while it is empty; no default name), Key Type (Alternate Key / Inversion Entry), Logical Only, then tabs Keys | Compare Options | Attachment Bindings.
// Keys: Available (every attribute, with Datatype and Nulls) and Selected, moved with Add, Remove, Up and Down. Cancel with edits asks "Ignore changes?". It edits the Entity Editor's draft; the entity's OK saves.
// Compare Options and Attachment Bindings of a key are listed but empty; Logical Only keeps the key out of the generated database.
const keDlg = document.createElement('dialog'); keDlg.id = 'ke'; keDlg.className = 'wide'; document.body.appendChild(keDlg);
let keRef = null, keD = null, keSnap = '', keTab = 'Keys', keAv = null, keSe = null; // keRef: 'ak:0' / 'idx:1' being edited, null = a new key
function openKe(ref) {
  const [l, i] = ref ? ref.split(':') : [], k = ref ? eeD[l][+i] : null;
  keRef = ref; keD = k ? { n: k.n, ie: l === 'idx', lo: !!k.lo, cols: [...(k.cols || [])] } : { n: '', ie: false, lo: false, cols: [] }; keSnap = JSON.stringify(keD); keTab = 'Keys'; keAv = keSe = null; keRender(); keDlg.showModal(); $('ke-n').focus();
}
function keRender() {
  const D = eeD, tabs = ['Keys', 'Compare Options', 'Custom Property Bindings'], nm = a => (a ? colName(a) : '?');
  let body;
  if (keTab === 'Keys') body = `<div class="two"><div><label>Available Keys</label>${tableOf(['Column Name', 'Datatype', 'Nulls'], D.a.map(a => `<tr data-kav="${esc(a.id)}" class="${keAv === a.id ? 'sel' : ''}" tabindex="0"><td>${esc(nm(a))}</td><td>${esc(phys() ? ptype(M, a, tgt()) : type(M, a))}</td><td>${a.pk || a.nn ? 'NOT NULL' : 'NULL'}</td></tr>`), 'No attributes.')}<button type="button" data-kact="add" ${keAv && !keD.cols.includes(keAv) ? '' : 'disabled'}>Add</button></div>
      <div><label>Selected Keys</label>${tableOf(['Column Name'], keD.cols.map((c, j) => `<tr data-ksel="${j}" class="${keSe === j ? 'sel' : ''}" tabindex="0"><td>${esc(nm(D.a.find(a => a.id === c)))}</td></tr>`), 'No columns selected.')}<button type="button" data-kact="rem" ${keSe !== null ? '' : 'disabled'}>Remove</button> <button type="button" data-kact="up" ${keSe ? '' : 'disabled'}>Up</button> <button type="button" data-kact="dn" ${keSe !== null && keSe < keD.cols.length - 1 ? '' : 'disabled'}>Down</button></div></div>`;
  else body = `<p class="hint">${keTab} of a key: nothing to set here yet.</p>`;
  keDlg.innerHTML = `<h3>Key Editor</h3><fieldset><legend>Properties</legend><label>Name</label><input id="ke-n" maxlength="128" value="${esc(keD.n)}" aria-label="Key name">
    <div class="flags"><span>Key Type</span><label class="chk"><input type="radio" name="ke-t" data-ke="ak" ${keD.ie ? '' : 'checked'}> Alternate Key</label><label class="chk"><input type="radio" name="ke-t" data-ke="ie" ${keD.ie ? 'checked' : ''}> Inversion Entry</label><label class="chk"><input type="checkbox" data-ke="lo" ${keD.lo ? 'checked' : ''}> Logical Only</label></div></fieldset>
    <div class="ee-tabs" role="tablist">${tabs.map(t => `<button type="button" role="tab" data-ket="${t}" class="${keTab === t ? 'on' : ''}">${t}</button>`).join('')}</div><div>${body}</div>
    <menu><button type="button" id="ke-ok" ${keD.n.trim() ? '' : 'disabled'}>OK</button><button type="button" id="ke-cancel">Cancel</button></menu>`;
}
keDlg.addEventListener('input', ev => { const t = ev.target; if (t.id === 'ke-n') { keD.n = t.value.replace(CTRL_G, ''); CTRL_G.lastIndex = 0; $('ke-ok').disabled = !keD.n.trim(); } else if (t.dataset.ke === 'lo') keD.lo = t.checked; else if (t.dataset.ke) keD.ie = t.dataset.ke === 'ie'; });
keDlg.addEventListener('click', async ev => {
  const t = ev.target, ds = t.dataset, row = t.closest('[data-kav],[data-ksel]');
  if (ds.ket) { keTab = ds.ket; keRender(); }
  else if (row && row.dataset.kav) { keAv = row.dataset.kav; keSe = null; keRender(); } else if (row && row.dataset.ksel !== undefined) { keSe = +row.dataset.ksel; keAv = null; keRender(); }
  else if (ds.kact) { const c = keD.cols; if (ds.kact === 'add' && keAv && !c.includes(keAv) && c.length < 64) { c.push(keAv); keSe = c.length - 1; keAv = null; } else if (ds.kact === 'rem' && keSe !== null) { c.splice(keSe, 1); keSe = null; } else if (ds.kact === 'up' && keSe) { [c[keSe - 1], c[keSe]] = [c[keSe], c[keSe - 1]]; keSe--; } else if (ds.kact === 'dn' && keSe !== null && keSe < c.length - 1) { [c[keSe + 1], c[keSe]] = [c[keSe], c[keSe + 1]]; keSe++; } keRender(); }
  else if (t.id === 'ke-cancel') { if (JSON.stringify(keD) === keSnap || await askDelete('Ignore changes?')) keDlg.close(); }
  else if (t.id === 'ke-ok') {
    if (!keD.n.trim()) return;
    const list = keD.ie ? 'idx' : 'ak', old = keRef ? eeD[keRef.split(':')[0]][+keRef.split(':')[1]] : null, key = { ...(old || {}), id: old ? old.id : uid(), n: keD.n.trim(), cols: [...keD.cols] };
    if (keD.lo) key.lo = true; else delete key.lo; if (keD.ie) { key.uq = false; key.ie = true; } else { delete key.uq; delete key.ie; }
    if (keRef) { const [l, i] = keRef.split(':'); if (l === list) eeD[l][+i] = key; else { eeD[l].splice(+i, 1); (eeD[list] = eeD[list] || []).push(key); } } else (eeD[list] = eeD[list] || []).push(key);
    keDlg.close(); eeKeySel = null; eeRender();
  }
});
keDlg.addEventListener('cancel', ev => { ev.preventDefault(); $('ke-cancel').click(); });
