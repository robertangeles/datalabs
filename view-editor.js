// View Editor (a modal window): View Name and Owner on top; 13 tabs Entity | Attribute (Table | Column in a physical model) | Where | Group By | Having | DDL | Options |
// Definition | Notes | Find Usages (Where Used) | Permissions | Security Information | Custom Property Bindings (Attachment Bindings); Logical Only (logical model) or Physical Only (physical model) at the foot. Table: the tables and views it reads, each with an alias (a view relationship from each).
// Column: the columns it selects (none at the start), with an alias and a column expression. DDL: the generated CREATE VIEW (read only). A view that only has SQL text (imported) keeps a
// DDL tab you can type in. A page script loaded after subtype-editor.js; edits go into a DRAFT, OK writes them back as ONE undo step.
const veDlg = $('vwe');
const veTabs = () => [['tb', phys() ? 'Table' : 'Entity'], ['col', phys() ? 'Column' : 'Attribute'], ['w', 'Where'], ['g', 'Group By'], ['h', 'Having'], ['ddl', 'DDL'], ['opt', 'Options'], ['def', 'Definition'], ['note', 'Notes'], ['used', 'Find Usages'], ['perm', 'Permissions'], ['sec', 'Security Information'], ['att', 'Custom Property Bindings']];
const VE_RAW_TABS = ['ddl', 'def', 'note', 'used', 'perm', 'sec', 'att'], VE_PRIVS = ['INSERT', 'SELECT', 'UPDATE', 'DELETE', 'REFERENCES']; // (Dependencies is gone: the Table tab lists what the view reads) // the Permissions grid's columns, in order
const veBp = { sel: null, row: null }, VE_DUP = 'The view %s has duplicate column names, which make invalid SQL. Give each duplicate column its own alias: double-click its Alias field.';
let veId = null, veTab = 'tb', veD = null, veAll = true, veAvail = new Set(), veRows = new Set(), veAvC = new Set(), veVc = new Set(), veSel = new Set(), veExtra = [], veOpen = {};

function openVe(id, tab) {
  const v = viewOf(id); if (!v) return;
  veId = id; veD = clone1(v); veBp.sel = veBp.row = null; veAll = true; veAvail.clear(); veRows.clear(); veAvC.clear(); veVc.clear(); veSel.clear(); veExtra = []; veOpen = { users: (veD.gr || []).some(g => g.k === 'user'), roles: (veD.gr || []).some(g => g.k !== 'user') }; $('vwe-err').textContent = '';
  veTab = tab || (isStructured(v) ? 'tb' : 'ddl'); veRender(); veDlg.showModal();
}
const veName = (w, c, depth = 0) => c.al || (c.a ? (attr(M, c.a) || {}).n : c.c && depth < 20 ? veSrcName(w, c, depth + 1) : '') || ''; // (depth: a bound, validate already refuses cycles)
const veSrcName = (w, c, depth = 0) => { const row = w.tb.find(t => t.id === c.t), s = row && viewOf(row.e), k = s && (s.vc || []).find(x => x.id === c.c); return k ? veName(s, k, depth) : ''; };
const veColText = (D, c) => { const row = D.tb.find(t => t.id === c.t); return row ? `${row.al}.${c.a ? (attr(M, c.a) || {}).n : c.c ? veSrcName(D, c) : ''}` : ''; };
const veSrcCols = (D, row) => { const e = ent(M, row.e), w = viewOf(row.e); return e ? e.a.map(a => ({ a: a.id, n: a.n })) : w ? (w.vc || []).map(c => ({ c: c.id, n: veName(w, c) })) : []; };
const veTarget = () => { const X = cloneM(); const i = X.views.findIndex(v => v.id === veId); X.views[i] = { ...clone1(veD), id: veId }; return X; };
function veDdl() { try { return viewDdl(veTarget(), veId, tgt()) || '-- the view has no columns yet: it is not generated'; } catch (e) { return `-- ${e.message}`; } }
const veDupName = D => { const seen = new Set(); for (const c of D.vc || []) { const n = (veName(D, c) || '').toLowerCase(); if (n && seen.has(n)) return true; seen.add(n); } return false; };

// The Permissions tab: a grid (Property | INSERT | SELECT | UPDATE | DELETE | REFERENCES, expandable Users and Roles rows, Grant and Revoke buttons, a legend). Select cells (a user name takes its row, a
// column heading its column; Ctrl or Shift adds), then Grant or Revoke. Users and Roles are the model's (Database > Users & Roles); a grantee typed under "Other" shows under the group of its kind. The GRANT / REVOKE lines are written
// from it; there is a Clear button, the Other grantee box, and no "with grant", cascade or inherited states (the model has none, so the legend shows them greyed).
const vePrincipals = D => {
  const users = (M.dbusers || []).map(u => ({ to: u.n, k: 'user' })), roles = (M.dbroles || []).map(r => ({ to: r.n, k: '' })), all = () => [...users, ...roles], has = n => all().some(r => r.to.toLowerCase() === n.toLowerCase());
  for (const g of [...(D.gr || []), ...veExtra]) if (!has(g.to)) (g.k === 'user' ? users : roles).push({ to: g.to, k: g.k === 'group' ? 'group' : g.k === 'user' ? 'user' : '' });
  return { users, roles, all: [...users, ...roles] };
};
function vePerm(D) {
  const P = vePrincipals(D), cell = (r, p) => { const g = (D.gr || []).find(x => x.to.toLowerCase() === r.to.toLowerCase()); return g ? (g.priv.includes(p) ? '&#10004;' : (g.rv || []).includes(p) ? '&#10008;' : '') : ''; };
  const grp = (key, label, list) => { const open = !!(veOpen[key] && list.length); return `<tr class="vp-g${list.length ? '' : ' off'}"><th data-vpg="${key}" aria-expanded="${open}">${list.length ? (open ? '&#9662;' : '&#9656;') : '&#9657;'} ${label}</th><td colspan="${VE_PRIVS.length}"></td></tr>`
    + (open ? list.map(r => `<tr><th data-vpr="${P.all.indexOf(r)}" class="vp-n${VE_PRIVS.every(p => veSel.has(r.to + '\t' + p)) ? ' on' : ''}">${esc(r.to)}</th>${VE_PRIVS.map(p => `<td data-vpc="${P.all.indexOf(r)}:${p}" class="vp-c${veSel.has(r.to + '\t' + p) ? ' on' : ''}">${cell(r, p)}</td>`).join('')}</tr>`).join('') : ''); };
  return `<p class="hint">Select a cell, then GRANT or REVOKE. Several cells can be selected. Select a user name on the left to set all of its permissions, or a column header to set one permission for every user. Written as GRANT and REVOKE statements after the view when Generate object permission is on (the script lines are this application's own).</p>
    <table class="vp"><thead><tr><th>Property</th>${VE_PRIVS.map(p => `<th data-vph="${p}">${p}</th>`).join('')}</tr></thead><tbody>${grp('users', 'Users', P.users)}${grp('roles', 'Roles', P.roles)}</tbody></table>
    <div class="row"><label class="chk" title="Not available: users and roles are not linked to each other here, so nothing is inherited."><input type="checkbox" disabled> Show inherited permissions</label>
      <input data-vpn="1" placeholder="other user or role" aria-label="Other user or role" maxlength="128"><select data-vpk="1" aria-label="Kind of grantee"><option value="">role</option><option value="user">user</option><option value="group">group</option></select><button type="button" data-vb="padd">Add</button></div>
    <fieldset class="vp-gi"><legend>GRANT Information</legend><div class="vp-b"><button type="button" data-vb="pgrant" ${veSel.size ? '' : 'disabled'}>Grant</button><button type="button" data-vb="prevoke" ${veSel.size ? '' : 'disabled'}>Revoke</button><button type="button" data-vb="pclear" ${veSel.size ? '' : 'disabled'} title="Remove the permission from the selected cells">Clear</button></div>
      <div class="vp-l"><b>Legend</b><span>&#10004; Granted</span><span>&#10008; Revoked</span><span class="off" title="Not available here">&#10004;+ "with grant"</span><span class="off" title="Not available here">&#10008;+ Revoked with cascade option</span><span class="off" title="Not available here">Blue permissions are inherited via roles</span></div></fieldset>`;
}
// Apply Grant, Revoke or Clear to the selected cells; a grantee left with nothing is dropped.
function vePermSet(how) {
  const D = veD, all = vePrincipals(D).all;
  for (const key of veSel) {
    const [to, p] = key.split('\t'), r = all.find(x => x.to === to); if (!r) continue;
    let g = (D.gr = D.gr || []).find(x => x.to.toLowerCase() === to.toLowerCase());
    if (!g) { if (how === 'pclear') continue; g = { id: uid(), to, ...(r.k ? { k: r.k } : {}), priv: [] }; D.gr.push(g); }
    g.priv = g.priv.filter(x => x !== p); g.rv = (g.rv || []).filter(x => x !== p);
    if (how === 'pgrant') g.priv.push(p); else if (how === 'prevoke') g.rv.push(p);
    if (!g.rv.length) delete g.rv;
  }
  D.gr = (D.gr || []).filter(g => g.priv.length || (g.rv || []).length); if (!D.gr.length) delete D.gr;
}
function veRender() {
  const D = veD, st = isStructured(D), T = veTab, tabs = veTabs().filter(([k]) => st || VE_RAW_TABS.includes(k));
  $('vwe-head').innerHTML = `<label>View Name:</label><input data-vp="n" value="${esc(D.n)}" maxlength="128" aria-label="View Name"><label>Owner:</label><input data-vp="sc" value="${esc(D.sc || '')}" maxlength="128" list="vwe-owners" aria-label="Owner"><datalist id="vwe-owners">${(M.schemas || []).map(s => `<option value="${esc(s.n)}">`).join('')}</datalist>`;
  $('vwe-tabs').innerHTML = tabs.map(([k, t]) => `<button type="button" role="tab" data-vt="${k}" class="${T === k ? 'on' : ''}" aria-selected="${T === k}">${t}</button>`).join('');
  $('vwe-flag').querySelector('span').textContent = phys() ? 'Physical Only' : 'Logical Only'; $('vwe-flag').querySelector('input').checked = !!(phys() ? D.po : D.lo);
  let h = '';
  if (T === 'tb') {
    const taken = new Set(D.tb.map(t => t.e)), rel = new Set(veAll ? [] : [...relatedOf(M, [...taken]), ...taken]);
    const avail = [...M.e.map(e => ({ id: e.id, n: e.n, k: 'Table' })), ...(M.views || []).filter(v => v.id !== veId && isStructured(v)).map(v => ({ id: v.id, n: v.n, k: 'View' }))].filter(o => veAll || !D.tb.length || rel.has(o.id));
    h = `<div class="ve-two"><div><b>Available Tables</b><select multiple size="12" data-vl="avail" aria-label="Available Tables">${avail.map(o => `<option value="${esc(o.id)}" ${veAvail.has(o.id) ? 'selected' : ''}>${esc(o.n)}${o.k === 'View' ? ' (view)' : ''}</option>`).join('')}</select></div>
      <div class="ve-btns"><button type="button" data-vb="addall" aria-label="Add all tables">&gt;&gt;</button><button type="button" data-vb="add" aria-label="Add the selected tables">&gt;</button><button type="button" data-vb="del" aria-label="Remove the selected tables">&lt;</button><button type="button" data-vb="delall" aria-label="Remove all tables">&lt;&lt;</button></div>
      <div><b>Selected Tables</b>${tableOf(['Table', 'Alias'], D.tb.map(t => `<tr data-row="${esc(t.id)}" class="${veRows.has(t.id) ? 'on' : ''}"><td>${esc(((ent(M, t.e) || viewOf(t.e) || {}).n) || '?')}</td><td><input data-va="${esc(t.id)}" value="${esc(t.al)}" maxlength="128" aria-label="Alias"></td></tr>`), 'No table yet.')}</div></div>
      <label class="chk"><input type="checkbox" data-vp="all" ${veAll ? 'checked' : ''}> Show all tables/views in model.</label>`;
  } else if (T === 'col') {
    h = `<div class="ve-two"><div><b>Available Columns</b><div class="ve-tree" role="tree">${D.tb.map(t => `<div class="ve-tn">${esc(((ent(M, t.e) || viewOf(t.e) || {}).n) || '?')} (${esc(t.al)})</div>${veSrcCols(D, t).map(c => { const k = t.id + '|' + (c.a || c.c); return `<div class="ve-c${veAvC.has(k) ? ' on' : ''}" data-ac="${esc(k)}" role="treeitem">${esc(c.n)}</div>`; }).join('')}`).join('') || '<p class="hint">Select the tables first.</p>'}</div></div>
      <div class="ve-btns"><button type="button" data-vb="cadd" aria-label="Add the selected columns">&gt;</button><button type="button" data-vb="caddall" aria-label="Add all columns">&gt;&gt;</button><button type="button" data-vb="cdel" aria-label="Remove the selected columns">&lt;</button><button type="button" data-vb="cdelall" aria-label="Remove all columns">&lt;&lt;</button><button type="button" data-vb="cup" aria-label="Move up">&uarr;</button><button type="button" data-vb="cdown" aria-label="Move down">&darr;</button></div>
      <div><b>View Columns</b>${tableOf(['Column', 'Alias', 'Column Expression', 'Definition'], (D.vc || []).map(c => `<tr data-vc="${esc(c.id)}" class="${veVc.has(c.id) ? 'on' : ''}"><td>${esc(c.x !== undefined ? '' : veColText(D, c))}</td><td><input data-vcf="al" data-id="${esc(c.id)}" value="${esc(c.al || '')}" maxlength="128" aria-label="Alias"></td><td><input data-vcf="x" data-id="${esc(c.id)}" value="${esc(c.x || '')}" aria-label="Column Expression"></td><td><input data-vcf="d" data-id="${esc(c.id)}" value="${esc(c.d || '')}" aria-label="Definition"></td></tr>`), 'No columns are selected: columns are not selected automatically.')}</div></div>
      <label class="chk"><input type="checkbox" data-vp="dist" ${D.dist ? 'checked' : ''}> Select distinct</label> <label class="chk"><input type="checkbox" data-vp="cl" ${D.cl ? 'checked' : ''}> Include view column list in DDL</label>`;
  } else if (T === 'w' || T === 'g' || T === 'h') h = `<p class="hint">${{ w: 'The WHERE condition, written in SQL with the table aliases (for example Ord.Total &gt; 100).', g: 'The GROUP BY columns, written in SQL with the table aliases.', h: 'The HAVING condition, written in SQL.' }[T]}</p><textarea data-vp="${T}" spellcheck="false" aria-label="${veTabs().find(x => x[0] === T)[1]}">${esc(D[T] || '')}</textarea>`;
  else if (T === 'ddl') h = isStructured(D) ? `<textarea readonly spellcheck="false" aria-label="DDL">${esc(veDdl())}</textarea><p><button type="button" data-vb="validate">Validate</button></p>`
    : `<p class="hint">This view was imported as SQL text. Edit the SELECT statement here (exported as CREATE VIEW).</p><textarea data-vp="sql" spellcheck="false" aria-label="SQL">${esc(D.sql || '')}</textarea><p><button type="button" data-vb="validate">Validate</button></p>`;
  else if (T === 'opt') h = `<label class="chk"><input type="checkbox" data-vp="chk" ${D.chk ? 'checked' : ''}> With Check Option</label><fieldset><legend>Column Sorting</legend><label class="chk"><input type="checkbox" data-vp="alpha" ${D.alpha ? 'checked' : ''}> Alphabetical Order</label></fieldset>`;
  else if (T === 'def') h = `<textarea data-vp="d" aria-label="Definition">${esc(D.d || '')}</textarea>`;
  else if (T === 'note') h = `<textarea data-vp="note" aria-label="Notes">${esc(D.note || '')}</textarea>`;
  else if (T === 'used') h = `<h4>Sub models that show it</h4>${veList((M.diagrams || []).filter(d => d.objs.some(o => o.id === veId)).map(d => d.n))}<h4>Views that read it</h4>${veList((M.views || []).filter(v => v.id !== veId && viewReads(M, v, veId)).map(v => v.n))}`;
  else if (T === 'att' || T === 'sec') h = bpHtml(T === 'att' ? 'att' : 'secprop', D, veBp, 'view');
  else if (T === 'perm') h = vePerm(D);
  $('vwe-body').innerHTML = h;
}
const veList = a => (a.length ? `<ul>${[...new Set(a)].map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="hint">None.</p>');
const veNotify = (title, msg) => info(title, `<p>${esc(msg)}</p>`);
function veAddCols(list) { // each {t: table row id, a | c}; the same column twice is allowed (alias it)
  for (const x of list) (veD.vc = veD.vc || []).push({ id: uid(), t: x.t, ...(x.a ? { a: x.a } : { c: x.c }) });
  if (veDupName(veD)) veNotify('Duplicate column names', VE_DUP.replace('%s', `<${veD.n}>`));
}
function veClick(ev) {
  const t = ev.target, D = veD, b = t.closest('[data-vb]'), rowEl = t.closest('[data-row]'), ac = t.closest('[data-ac]'), vcEl = t.closest('[data-vc]');
  if (ac) { const k = ac.dataset.ac; if (veAvC.has(k)) veAvC.delete(k); else veAvC.add(k); return veRender(); }
  if (vcEl && !t.closest('input')) { const k = vcEl.dataset.vc; if (veVc.has(k)) veVc.delete(k); else veVc.add(k); return veRender(); }
  if (rowEl && !t.closest('input')) { const k = rowEl.dataset.row; if (veRows.has(k)) veRows.delete(k); else veRows.add(k); return veRender(); }
  const pg = t.closest('[data-vpg]'), pr = t.closest('[data-vpr]'), pc = t.closest('[data-vpc]'), ph = t.closest('[data-vph]');
  if (pg) { veOpen[pg.dataset.vpg] = !veOpen[pg.dataset.vpg]; return veRender(); }
  if (pr || pc || ph) { // select: a plain click replaces the selection, Ctrl or Shift adds to it
    const all = vePrincipals(D).all, keys = pr ? VE_PRIVS.map(p => all[+pr.dataset.vpr].to + '\t' + p) : ph ? all.map(r => r.to + '\t' + ph.dataset.vph) : [(() => { const [i, p] = pc.dataset.vpc.split(':'); return all[+i].to + '\t' + p; })()];
    if (!(ev.ctrlKey || ev.shiftKey || ev.metaKey)) veSel.clear(); const on = keys.every(k => veSel.has(k)); for (const k of keys) { if (on && (ev.ctrlKey || ev.metaKey)) veSel.delete(k); else veSel.add(k); } return veRender();
  }
  if (!b) return;
  const k = b.dataset.vb, rowsOf = (pred) => D.tb.filter(pred);
  const addTables = ids => { for (const e of ids) {
      if (viewCycle(M, veId, e)) { veNotify('View', 'A view cannot read itself, directly or through other views.'); continue; }
      const taken = new Set(D.tb.map(r => String(r.al).toLowerCase())); D.tb.push({ id: uid(), e, al: viewAlias((ent(M, e) || viewOf(e) || {}).n || '', taken) }); } veAvail.clear(); };
  const dropTables = pred => { const gone = new Set(rowsOf(pred).map(r => r.id)); D.tb = D.tb.filter(r => !gone.has(r.id)); D.vc = (D.vc || []).filter(c => !gone.has(c.t)); veRows.clear(); };
  if (k === 'add') addTables([...veAvail]); else if (k === 'addall') addTables([...document.querySelectorAll('#vwe [data-vl=avail] option')].map(o => o.value));
  else if (k === 'del') dropTables(r => veRows.has(r.id)); else if (k === 'delall') dropTables(() => true);
  else if (k === 'cadd' || k === 'caddall') { const all = D.tb.flatMap(r => veSrcCols(D, r).map(c => ({ t: r.id, ...c, key: r.id + '|' + (c.a || c.c) }))); veAddCols(all.filter(c => k === 'caddall' || veAvC.has(c.key))); veAvC.clear(); }
  else if (k === 'cdel') { D.vc = (D.vc || []).filter(c => !veVc.has(c.id)); veVc.clear(); } else if (k === 'cdelall') { D.vc = []; veVc.clear(); }
  else if (k === 'cup' || k === 'cdown') { const v = D.vc || [], d = k === 'cup' ? -1 : 1, idx = v.map((c, i) => (veVc.has(c.id) ? i : -1)).filter(i => i >= 0); for (const i of d < 0 ? idx : idx.reverse()) { if (v[i + d]) [v[i], v[i + d]] = [v[i + d], v[i]]; } }
  else if (k === 'pgrant' || k === 'prevoke' || k === 'pclear') vePermSet(k);
  else if (k === 'padd') { const n = $('vwe-body').querySelector('[data-vpn]').value.trim(), kd = $('vwe-body').querySelector('[data-vpk]').value; if (!n || !PRINCIPAL.test(n)) return ($('vwe-err').textContent = n ? `"${n}" is not a role or user name (letters, digits, _ $ # @ . - and spaces between words only).` : 'Type the name of a role or user first.'); $('vwe-err').textContent = ''; if (!vePrincipals(D).all.some(r => r.to.toLowerCase() === n.toLowerCase())) veExtra.push({ to: n, ...(kd ? { k: kd } : {}) }); veOpen[kd === 'user' ? 'users' : 'roles'] = true; }
  else if (k === 'validate') { const sql = isStructured(D) ? veDdl().replace(/^CREATE VIEW[\s\S]*? AS\n/, '') : D.sql || ''; const p = viewProblem(sql); return veNotify('SQL Validation', p ? `The SQL statement is not valid: ${p}` : 'SQL statement validated'); }
  veRender();
}
function veInput(ev) {
  const t = ev.target, D = veD;
  if (t.dataset.vl === 'avail') { veAvail = new Set([...t.selectedOptions].map(o => o.value)); return; }
  if (t.dataset.va) { const r = D.tb.find(x => x.id === t.dataset.va); if (r) r.al = t.value; return; }
  if (t.dataset.vcf) { const c = (D.vc || []).find(x => x.id === t.dataset.id); if (c) { if (t.value) c[t.dataset.vcf] = t.value; else delete c[t.dataset.vcf]; } return; }
  const p = t.dataset.vp; if (!p) return;
  if (p === 'all') { veAll = t.checked; return veRender(); }
  const v = t.type === 'checkbox' ? t.checked : t.value; if (p === 'n') D.n = v; else setP(D, p, v);
}
$('vwe-body').addEventListener('click', veClick);
$('vwe-body').addEventListener('input', ev => { if (ev.target.type !== 'checkbox') veInput(ev); });
$('vwe-body').addEventListener('change', veInput);
$('vwe-head').addEventListener('input', veInput);
$('vwe-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-vt]'); if (b) { veTab = b.dataset.vt; veRender(); } });
bpWire('vwe-body', () => (veTab === 'att' || veTab === 'sec' ? { kind: veTab === 'att' ? 'att' : 'secprop', x: veD, st: veBp, cls: 'view' } : null), () => veRender());
$('vwe-flag').addEventListener('change', ev => { const k = phys() ? 'po' : 'lo'; if (ev.target.checked) veD[k] = true; else delete veD[k]; });
$('vwe-cancel').addEventListener('click', () => veDlg.close());
$('vwe-help').addEventListener('click', () => openHelp('keys-view'));
$('vwe-ok').addEventListener('click', () => {
  const v = viewOf(veId); if (!v) return veDlg.close();
  const D = veD, before = snap(), name = String(D.n || '').trim();
  if (!name) return ($('vwe-err').textContent = 'The view needs a name.');
  if (isStructured(D) && veDupName(D)) return ($('vwe-err').textContent = VE_DUP.replace('%s', `<${name}>`));
  const gr = (D.gr || []).map(g => ({ ...g, to: g.to.trim() })); { const bp = gr.find(g => !g.to || !PRINCIPAL.test(g.to)), np = gr.find(g => !g.priv.length && !(g.rv || []).length); if (bp) return ($('vwe-err').textContent = bp.to ? `"${bp.to}" is not a role or user name (letters, digits, _ $ # @ . - and spaces between words only).` : 'A permission has no role or user.'); if (np) return ($('vwe-err').textContent = `${np.to} has no privilege to grant or revoke.`); }
  v.n = name;
  for (const k of ['sc', 'd', 'note', 'w', 'g', 'h']) { const x = String(D[k] || '').trim(); if (x) v[k] = D[k]; else delete v[k]; }
  for (const k of ['ab', 'sv']) { if (D[k] && D[k].length) v[k] = D[k]; else delete v[k]; }
  if (gr.length) v.gr = gr; else delete v.gr;
  for (const k of ['lo', 'po', 'dist', 'cl', 'chk', 'alpha']) { if (D[k]) v[k] = true; else delete v[k]; }
  if (isStructured(D)) { v.tb = D.tb; v.vc = (D.vc || []).filter(c => D.tb.some(t => t.id === c.t)); for (const c of v.vc) for (const k of ['al', 'x', 'd']) if (c[k] === '') delete c[k]; v.vc = v.vc.filter(c => c.a !== undefined || c.c !== undefined || c.x !== undefined); syncViewRels(M, v); } else v.sql = D.sql || '';
  const bad = validate(M); if (bad) { restoreM(before); return ($('vwe-err').textContent = bad.replace(/^unsafe SQL: /, '')); }
  warnIfLocked(); commit(); veDlg.close(); panel(); draw();
});
