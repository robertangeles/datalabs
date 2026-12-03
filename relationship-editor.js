// Relationship Editor (a modal window): the four read-only facts on top, then one tab per kind of fact about a relationship.
// A page script loaded after entityeditor.js: it shares app.js's globals (M, commit, validate, panel, draw, sel ...). Every edit goes into a DRAFT; OK writes it back as ONE undo step
// if the whole model still validates, Cancel throws it away. Also the Delete Relationship question (with "Make Foreign Keys Native").
const reDlg = $('re');
const RE_TABS = [['props', 'Properties'], ['phr', 'Phrases'], ['name', 'Name'], ['trg', 'Trigger'], ['def', 'Definition'], ['note', 'Note'], ['role', 'RoleName'], ['cmp', 'Compare Options'], ['att', 'Custom Property Bindings']];
const RE_SETNULL = 'Set Null is not allowed on a mandatory relationship.'; // shown when Parent Action Update / Delete is set to Set Null on a mandatory relationship; the list goes back to what it was
const RE_ACT = [['', 'None'], ['R', 'Restrict'], ['C', 'Cascade'], ['SN', 'Set Null'], ['SD', 'Set Default']]; // the RI actions (the Trigger tab's lists)
const RE_CMP = [['name', 'Relationship Name'], ['bn', 'Relationship Business Name'], ['card', 'Cardinality'], ['phr', 'Phrases'], ['def', 'Definition'], ['note', 'Notes'], ['att', 'Custom Properties']];
let reId = null, reTab = 'props', reD = null;

function openRe(id, tab) {
  const r = relOf(id); if (!r) return;
  if (r.sc) return openSc(r.sc); // a subtype link has no Edit Relationship: it is edited through its cluster
  reId = id; reTab = tab || 'props'; reBp = {}; $('re-err').textContent = '';
  reD = { type: relType(r), opt: relOpt(r), copt: relChildOpt(r), cd: r.cd || 'zm', cn: r.cn || 0, lo: !!r.lo, po: !!r.po, dng: !!r.dng, nck: !!r.nck, nfr: !!r.nfr, dis: !!r.dis, dfr: !!r.dfr, idf: !!r.idf, nvl: !!r.nvl, inh: !!r.inh, bn: r.bn || '', cname: r.cname || '', sn: !!r.sn, vp: r.vp || '', vc: r.vc || '', d: r.d || '', dh: r.dh || '', noteh: r.noteh || '', note: r.note || '',
    ab: clone1(r.ab || []), cx: { ...(r.cx || {}) }, pkey: r.pkey || '', cnt: { ...(r.cnt || {}) }, att: { ...(r.att || {}) }, trg: clone1(r.trg || {}), roles: {}, croles: {} };
  reRender(); reDlg.showModal();
}
const reFlagBoxes = { po: 'phys', dng: 'phys', nck: 'mssql', nfr: 'mssql', dis: 'oracle', dfr: 'oracle', idf: 'oracle', nvl: 'oracle' }; // which flag boxes show: Physical Only and Do Not Generate in a physical model, NOCHECK and Not For Replication in a SQL Server one, Disable / Deferrable / Initially Deferred / NoValidate in an Oracle one; Logical Only only in the logical model; PostgreSQL, MySQL and Db2 LUW have no more
const reName = verb => `${verb} ${phys() ? 'Foreign Key' : 'Relationship'}${verb === 'Edit' ? '…' : ''}`; // the physical model calls a relationship a foreign key; the one place for these labels
const reOnPlat = k => phys() && tgt() === ({ mssql: 'sqlserver', oracle: 'oracle' })[k];
const inheritable = () => phys() && tgt() === 'postgres'; // the Inherits box: PostgreSQL physical models only
const reCardLabel = (D, v) => `${D.type !== 'ident' && D.opt ? 'Zero or One' : 'One'} to ${{ zm: 'Zero or More', om: 'One or More (P)', zo: 'Zero or One (Z)', n: 'Exactly:' }[v]}`;
const reRadio = (name, val, label, on, off) => `<label class="chk${off ? ' off' : ''}"><input type="radio" name="${name}" value="${val}" data-rp="${name}" ${on ? 'checked' : ''} ${off ? 'disabled' : ''}> ${label}</label>`;
function reHead() {
  const r = relOf(reId), pe = ent(M, r.p), ce = ent(M, r.c), ns = reD.type === 'nm', none = 'None for Non-Specific Relationships';
  const key = reD.pkey && (pe.ak || []).find(k => k.id === reD.pkey), pk = (key ? key.cols.map(id => (attr(M, id) || {}).n) : pe.a.filter(a => a.pk).map(a => a.n)).join(', '), fk = fkCols(ce, r.id).map(a => a.n).concat((r.sk || []).map(k => (attr(M, k) || {}).n)).filter(Boolean).join(', ');
  $('re-head').innerHTML = `<label>Parent Entity</label><span class="v">${esc(pe.n)}</span><label>Child Entity</label><span class="v">${esc(ce.n)}</span>
    <label>Parent Key(s)</label><span class="v">${esc(ns ? none : pk)}</span><label>Child Key(s)</label><span class="v">${esc(ns ? none : fk)}</span>`;
}
// Rich text for the Definition and Note tabs: Bold, Italic, Underline, Strikethrough, Cut, Copy, Paste, Font, Find, Bullets and the four alignments. The text itself stays the plain `d` / `note` (what the script comments
// and the reports read); the formatting is kept beside it as `dh` / `noteh`, cleaned to a short list of tags and styles whenever it is read back (richClean).
const RICH_TAGS = new Set(['B', 'I', 'U', 'STRIKE', 'S', 'STRONG', 'EM', 'UL', 'OL', 'LI', 'BR', 'DIV', 'P', 'SPAN', 'FONT']), RICH_STYLES = ['fontWeight', 'fontStyle', 'textDecorationLine', 'fontFamily', 'textAlign'];
function richClean(html) {
  const doc = new DOMParser().parseFromString('<body>' + html, 'text/html'), out = document.createElement('div');
  const walk = (src, dst) => { for (const n of src.childNodes) { if (n.nodeType === 3) dst.append(n.textContent); else if (n.nodeType === 1 && RICH_TAGS.has(n.tagName)) { const c = document.createElement(n.tagName.toLowerCase()); if (n.tagName === 'FONT' && n.getAttribute('face')) c.setAttribute('face', n.getAttribute('face').replace(/[^\w ,-]/g, '')); for (const k of RICH_STYLES) if (n.style && n.style[k]) c.style[k] = n.style[k]; walk(n, c); dst.append(c); } else if (n.nodeType === 1) walk(n, dst); } };
  walk(doc.body, out); return out.innerHTML;
}
const richFormatted = html => /<(?:b|i|u|s|strike|strong|em|ul|ol|li|font|span)\b|text-align/i.test(html);
const RICH_FONTS = ['Arial', 'Courier New', 'Georgia', 'Times New Roman', 'Verdana'];
function richBox(key, plain, html, label) {
  const tb = [['bold', 'B', 'Bold'], ['italic', 'I', 'Italic'], ['underline', 'U', 'Underline'], ['strikeThrough', 'S', 'Strikethrough'], ['cut', 'Cut', 'Cut'], ['copy', 'Copy', 'Copy'], ['paste', 'Paste', 'Paste'], ['find', 'Find', 'Find'], ['insertUnorderedList', '\u2022 List', 'Bullets'], ['justifyLeft', 'Left', 'Align Left'], ['justifyCenter', 'Center', 'Center'], ['justifyRight', 'Right', 'Align Right'], ['justifyFull', 'Justify', 'Justify']];
  return `<div class="rich-tb" role="toolbar" aria-label="Text formatting">${tb.map(([c, t, tip]) => `<button type="button" data-rcmd="${c}" title="${tip}" aria-label="${tip}">${t}</button>`).join('')}<select data-rfont aria-label="Font"><option value="">Font</option>${RICH_FONTS.map(f => `<option>${f}</option>`).join('')}</select></div>
    <div class="rich" contenteditable="true" role="textbox" aria-multiline="true" aria-label="${label}" data-rich="${key}">${html ? richClean(html) : esc(plain || '').replace(/\n/g, '<br>')}</div>`;
}
function richInput(el) { const k = el.dataset.rich, html = richClean(el.innerHTML); reD[k] = el.innerText.replace(/\n+$/, ''); reD[k + 'h'] = richFormatted(html) ? html : ''; }
let reBp = {}; // the bind control's selection (dictionary-dialogs.js bpHtml / bpEvent: Available | arrows | grid)
// The role names of a relationship's keys as the editors show them: one entry per parent key {k, col (the child's foreign key column), shared (it also serves another relationship), own (the key is its own foreign key), role, crole}.
function reRoleRows(r, D) {
  const pe = ent(M, r.p), ce = ent(M, r.c);
  return pe.a.filter(a => a.pk).map(k => {
    const col = ce.a.find(a => { const l = linkOf(a, r.id); return l && l.ref === k.id; }), shared = col && fkLinks(col).length > 1, own = (r.sk || []).includes(k.id);
    const mine = col && col.fk && fkLinks(col)[0].rel === r.id, role0 = k.id in D.roles ? D.roles[k.id] : mine && col.fk.role ? col.fk.role : '', role = role0 || (col && !shared && !own && ce.a.some(x => x !== col && x.fk && fkLinks(x).some(l => l.ref === k.id)) ? k.n : ''), crole = k.id in D.croles ? D.croles[k.id] : mine && col.fk.crole ? col.fk.crole : role0; // (a column split off from a shared one: the first relationship shows the key's name; its state is unchanged)
    return { k, col, shared, own, role, crole };
  });
}
// Edit Rolenames: a small dialog, not the Relationship Editor. Per key: Parent Entity, Child Entity, Attribute Name (read-only), Logical Rolename, Default Column Name, Default Column Rolename and
// Synchronize Column Rolename with Logical Rolename (ticked while the two are the same). OK sets the role names as the editor's RoleName tab does.
function openRoleName(id) {
  const r = relOf(id); if (!r || r.card === 'N:M' || r.sc) return; const D = { roles: {}, croles: {} }, rows = reRoleRows(r, D).filter(x => x.col && !x.own); if (!rows.length) return openRe(id, 'role');
  const d = $('rn') || Object.assign(document.body.appendChild(document.createElement('dialog')), { id: 'rn', className: 'wide' });
  const pe = ent(M, r.p), ce = ent(M, r.c), st = rows.map(x => ({ ...x, role: x.role, crole: x.crole, sync: x.crole === x.role }));
  d.innerHTML = `<h3>Edit RoleName</h3><p class="hint">A rolename gives a foreign key its own name. To keep separate foreign keys, enter a rolename below.</p>${st.map((x, i) => `<fieldset data-rn="${i}"><label>Parent Entity</label><input value="${esc(pe.n)}" readonly aria-label="Parent Entity"> <label>Child Entity</label><input value="${esc(ce.n)}" readonly aria-label="Child Entity">
    <label>Attribute Name (Read-Only)</label><input value="${esc(x.k.n)}" readonly aria-label="Attribute Name"><label>Logical Rolename</label><input data-rnf="role" maxlength="100" value="${esc(x.role)}" list="rn-roles" aria-label="Logical Rolename">
    <label>Default Column Name</label><input value="${esc(x.crole || colNameFor(x.col))}" readonly data-rnf="dcn" aria-label="Default Column Name"><label>Default Column Rolename</label><input data-rnf="crole" maxlength="100" value="${esc(x.crole)}" list="rn-roles" ${x.sync ? 'disabled' : ''} aria-label="Default Column Rolename">
    <label class="chk"><input type="checkbox" data-rnf="sync" ${x.sync ? 'checked' : ''}> Synchronize Column Rolename with Logical Rolename</label></fieldset>`).join('')}<datalist id="rn-roles">${[...new Set(M.e.flatMap(e => e.a.map(a => a.fk && a.fk.role).filter(Boolean)))].map(v => `<option value="${esc(v)}">`).join('')}</datalist>
    <p class="chk-error" role="alert" id="rn-err"></p><menu><button type="button" id="rn-ok">OK</button><button type="button" id="rn-cancel">Cancel</button><button type="button" id="rn-help">Help</button></menu>`;
  d.oninput = d.onchange = ev => { const f = ev.target.closest('fieldset[data-rn]'), k = ev.target.dataset.rnf; if (!f || !k) return; const x = st[+f.dataset.rn];
    if (k === 'role') { x.role = ev.target.value; if (x.sync) { x.crole = x.role; f.querySelector('[data-rnf=crole]').value = x.role; f.querySelector('[data-rnf=dcn]').value = x.role || colNameFor(x.col); } }
    else if (k === 'crole') { x.crole = ev.target.value; f.querySelector('[data-rnf=dcn]').value = x.crole || colNameFor(x.col); }
    else if (k === 'sync') { x.sync = ev.target.checked; f.querySelector('[data-rnf=crole]').disabled = x.sync; if (x.sync) { x.crole = x.role; f.querySelector('[data-rnf=crole]').value = x.role; } } };
  d.onclick = async ev => {
    const b = ev.target.id; if (b === 'rn-cancel') d.close(); else if (b === 'rn-help') openHelp('keys-rel');
    else if (b === 'rn-ok') {
      const before = snap(), fail = msg => { restoreM(before); $('rn-err').textContent = msg; };
      for (const x of st) if (!setRole(M, r.id, x.k.id, x.role, x.sync ? undefined : x.crole)) return fail(`The role name "${String(x.role).trim()}" cannot be used (it is already a column of ${ce.n}, or the column also serves another relationship).`);
      syncFks(M); const bad = validate(M); if (bad) return fail(bad.replace(/^unsafe SQL: /, '')); warnIfLocked(); commit(); d.close(); panel(); draw();
    }
  };
  d.showModal();
}
function reRender() {
  const r = relOf(reId), D = reD, T = reTab, self = r.p === r.c, ns = D.type === 'nm', ident = D.type === 'ident';
  reHead(); $('re-title').textContent = reName('Edit').replace('…', ''); $('re-tabs').innerHTML = RE_TABS.map(([k, t]) => `<button type="button" role="tab" data-rt="${k}" class="${T === k ? 'on' : ''}" aria-selected="${T === k}">${t}</button>`).join('');
  $('re-lo').hidden = phys(); $('re-lo').querySelector('input').checked = D.lo;
  for (const k of Object.keys(reFlagBoxes)) { const b = $('re-' + k); b.hidden = reFlagBoxes[k] === 'phys' ? !phys() : !reOnPlat(reFlagBoxes[k]); b.querySelector('input').checked = D[k]; }
  $('re-idf').classList.toggle('off', !D.dfr); $('re-idf').querySelector('input').disabled = !D.dfr; // Initially Deferred is greyed until Deferrable is ticked
  const inhOn = D.inh && ident && !self && inheritable(); // Inherits ticked: Existence and Cardinality are greyed (the Type radios are not)
  let h = '';
  if (T === 'props') {
    const aks = ((ent(M, r.p) || {}).ak || []).filter(k => k.cols.length); // the Parent combo: the parent's alternate keys by name, then Primary Key; off while only the primary key exists
    h = `<label>Parent</label><select data-rp="pkey" ${ns || self || !aks.length ? 'disabled' : ''}>${aks.map(k => `<option value="${esc(k.id)}" ${D.pkey === k.id ? 'selected' : ''}>${esc(k.n)}</option>`).join('')}<option value="" ${D.pkey ? '' : 'selected'}>Primary Key</option></select>
    <fieldset><legend>Relationship Type</legend><div class="rrow">${reRadio('type', 'ident', 'Identifying', ident, self)}${reRadio('type', 'nonid', 'Non-Identifying', D.type === 'nonid')}${reRadio('type', 'nm', 'Non-Specific', ns)}</div></fieldset>
    ${inheritable() ? `<label class="chk${ident && !self ? '' : ' off'}"><input type="checkbox" data-rp="inh" ${D.inh && ident ? 'checked' : ''} ${ident && !self ? '' : 'disabled'}> Inherits</label>` : ''}
    <fieldset><legend>Existence</legend>${ns ? `<div class="rrow"><b>P:</b>${reRadio('opt', 'true', 'Optional', D.opt)}${reRadio('opt', 'false', 'Mandatory', !D.opt)}</div><div class="rrow"><b>C:</b>${reRadio('copt', 'true', 'Optional', D.copt)}${reRadio('copt', 'false', 'Mandatory', !D.copt)}</div>`
      : `<div class="rrow">${reRadio('opt', 'true', 'Optional', D.opt && !ident, ident || inhOn)}${reRadio('opt', 'false', 'Mandatory', !D.opt || ident, inhOn)}</div>`}</fieldset>
    <fieldset><legend>Cardinality</legend><div class="rrow">${['zm', 'om', 'zo', 'n'].map(v => reRadio('cd', v, reCardLabel(D, v), (ns ? 'zm' : D.cd) === v, ns || inhOn)).join('')}<input type="number" min="0" max="99999" step="1" data-rp="cn" value="${D.cn}" style="width:6em" aria-label="Exactly N" ${ns || inhOn || D.cd !== 'n' ? 'disabled' : ''}></div></fieldset>`;
    if (!(M.opt && M.opt.noContain)) h += `<fieldset><legend>Containment</legend><div class="rrow"><label class="chk"><input type="checkbox" data-rp="cnt.c" ${D.cnt.c ? 'checked' : ''}> Containing</label><label class="chk${D.cnt.c ? '' : ' off'}"><input type="checkbox" data-rp="cnt.pc" ${D.cnt.pc ? 'checked' : ''} ${D.cnt.c ? '' : 'disabled'}> Parent is Container</label></div></fieldset>`;
    if (self) h += '<p class="hint">A recursive relationship cannot be identifying.</p>';
  } else if (T === 'phr') h = `<label>Verb Phrase (parent to child)</label><input data-rp="vp" value="${esc(D.vp)}" maxlength="200" placeholder="e.g. places"><label>Inverse Verb Phrase (child to parent)</label><input data-rp="vc" value="${esc(D.vc)}" maxlength="200" placeholder="e.g. is placed by">`;
  else if (T === 'name') h = `<p class="hint">Give the relationship a business name, and a constraint name for the generated SQL. Either can be shown on the diagram.</p>
    <label>Business Name:</label><input data-rp="bn" value="${esc(D.bn)}" maxlength="200"><label>Constraint Name:</label><input data-rp="cname" value="${esc(D.sn ? D.bn : D.cname)}" maxlength="200" ${D.sn ? 'disabled' : ''}>
    <label class="chk"><input type="checkbox" data-rp="sn" ${D.sn ? 'checked' : ''}> Synchronize constraint name with business name</label>`;
  else if (T === 'trg') {
    const sel1 = (path, opts, v, off) => `<select data-rp="${path}" ${off ? 'disabled' : ''}>${opts.map(([k, t]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`, g = (o, k) => (D.trg[o] || {})[k] || '';
    const none = [['', 'None']], rst = [['', 'None'], ['R', 'Restrict']];
    const words = x => x.split(' ').filter(Boolean).map(k => RE_ACT.find(a => a[0] === k)[1]).join(', ') || 'none', ra = RI_ACTIONS[tgt()] || ['', ''], // what the target database's script writes
      plat = phys() ? `<p class="hint">${esc(PLATFORM[tgt()])} script: ON DELETE ${words(ra[0])}; ON UPDATE ${words(ra[1])}. Any other parent action, and every child action, writes no SQL (no trigger is generated).</p>` : '';
    h = `${plat}${ns ? '<p class="hint">Referential integrity actions do not apply to a non-specific relationship.</p>' : ''}<div class="two"><fieldset><legend>Parent Action</legend>
      <label>Insert</label>${sel1('trg.p.i', none, '', true)}<label>Update</label>${sel1('trg.p.u', RE_ACT, g('p', 'u'), ns)}<label>Delete</label>${sel1('trg.p.d', RE_ACT, g('p', 'd'), ns)}</fieldset>
      <fieldset><legend>Child Action</legend><label>Insert</label>${sel1('trg.c.i', rst, g('c', 'i'), ns)}<label>Update</label>${sel1('trg.c.u', rst, g('c', 'u'), ns)}<label>Delete</label>${sel1('trg.c.d', none, '', true)}</fieldset></div>`;
  } else if (T === 'def') h = `<p class="hint">Optional notes about this relationship. Its entities, properties and verb phrases already describe it.</p>${richBox('d', D.d, D.dh, 'Definition')}`;
  else if (T === 'note') h = richBox('note', D.note, D.noteh, 'Note');
  else if (T === 'role') {
    const rows = ns ? [] : reRoleRows(r, D).map(({ k, col, shared, own, role, crole }) =>
      `<tr><td>${esc(k.n)}</td><td><input data-ro="${esc(k.id)}" value="${esc(role)}" maxlength="100" aria-label="Logical Rolename of ${esc(k.n)}" ${!col ? 'disabled' : ''} ${shared ? 'title="This column also serves another relationship: a rolename gives this relationship a column of its own"' : ''}></td><td>${esc(own ? k.n + ' (its own foreign key)' : crole || (col ? colNameFor(col) : ''))}</td><td><input data-rc="${esc(k.id)}" value="${esc(crole)}" maxlength="100" aria-label="Default Column Rolename of ${esc(k.n)}" ${!col || own ? 'disabled' : ''}></td></tr>`);
    h = tableOf(['Key Name', 'Logical Rolename', 'Default Column Name', 'Default Column Rolename'], rows, ns ? 'None for Non-Specific Relationships' : 'The parent has no primary key yet.') + '<p class="hint">A role name replaces the foreign key column\'s name. A Default Column Rolename that differs from it names the column in the physical model only (Synchronize Column Rolename with Logical Rolename off). Other relationships over the same key share the column (unified) and keep its name.</p>';
  } else if (T === 'cmp') h = `<label class="chk"><input type="checkbox" data-rp="cx.all" ${D.cx.all ? 'checked' : ''}> Do not compare object</label><p><label class="chk"><input type="checkbox" data-rcall="1" ${RE_CMP.every(([k]) => D.cx[k]) ? 'checked' : ''}> Select/Deselect All</label></p>
    <div class="flags">${RE_CMP.map(([k, t]) => `<label class="chk"><input type="checkbox" data-rp="cx.${k}" ${D.cx[k] ? 'checked' : ''}> ${t}</label>`).join('')}</div><p class="hint">What Compare and Merge ignores for this relationship.</p>`;
  else if (T === 'att') h = bpHtml('att', D, reBp, 'rel') + ((M.attach || []).length ? `<h4>Model custom properties <span class="hint">(Archos DataLabs: a quick value for the whole model's properties)</span></h4>${(M.attach || []).map(d => `<label>${esc(d.n)}</label>${d.t === 'list' ? `<select data-rp="att.${esc(d.id)}"><option value=""></option>${(d.opts || []).map(o => `<option ${D.att[d.id] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : `<input data-rp="att.${esc(d.id)}" type="${d.t === 'date' ? 'date' : d.t === 'number' ? 'number' : 'text'}" value="${esc(D.att[d.id] || '')}">`}`).join('')}` : '');
  $('re-body').innerHTML = h;
}
// A field was edited: put it in the draft. data-rp="a.b" is a path; radio groups carry their value.
function reInput(ev) {
  const t = ev.target, p = t.dataset.rp; if (!p) return;
  if (t.dataset.rcall) { for (const [k] of RE_CMP) reD.cx[k] = t.checked; return reRender(); }
  if (t.type === 'radio' && !t.checked) return;
  const v = t.type === 'checkbox' ? t.checked : t.value, D = reD;
  if (p === 'type') { D.type = v; if (v === 'ident') D.opt = false; else if (v === 'nm') { D.opt = true; D.copt = true; } else if (D.opt === undefined) D.opt = false; return reRender(); }
  if (p === 'opt' || p === 'copt') { D[p] = v === 'true'; return reRender(); }
  if (p === 'cd') { D.cd = v; return reRender(); }
  if ((p === 'trg.p.u' || p === 'trg.p.d') && v === 'SN' && (D.type === 'ident' || !D.opt)) { reRender(); return info('Relationship', `<p>${esc(RE_SETNULL)}</p>`); }
  if (p === 'cn') { D.cn = Math.max(0, Math.floor(+v) || 0); return; }
  if (p === 'lo') { D.lo = v; return; }
  if (p === 'pkey') { D.pkey = v; return reRender(); }
  if (p === 'cnt.c') { if (v) D.cnt.c = true; else D.cnt = {}; return reRender(); }
  if (p === 'cnt.pc') { if (v) D.cnt.pc = true; else delete D.cnt.pc; return; }
  if (p === 'inh') { D.inh = v; return reRender(); }
  if (p === 'sn') { D.sn = v; if (v) D.cname = D.bn; return reRender(); }
  if (p === 'bn') { D.bn = v; return; }
  if (p === 'cx.all') { if (v) D.cx.all = true; else delete D.cx.all; return; }
  setP(D, p, typeof v === 'boolean' ? (v || false) : v);
}
$('re-body').addEventListener('input', ev => {
  if (ev.target.dataset.ro !== undefined) { const k = ev.target.dataset.ro, c = $('re-body').querySelector(`[data-rc="${CSS.escape(k)}"]`); if (c && !(k in reD.croles) && (c.value === (reD.roles[k] || '') || !c.value)) c.value = ev.target.value; reD.roles[k] = ev.target.value; return; } // (a column rolename never typed in follows the logical one)
  if (ev.target.dataset.rc !== undefined) { reD.croles[ev.target.dataset.rc] = ev.target.value; return; } if (ev.target.type === 'radio' || ev.target.type === 'checkbox' || ev.target.tagName === 'SELECT') return; reInput(ev); });
$('re-body').addEventListener('change', reInput);
$('re-body').addEventListener('input', ev => { if (ev.target.dataset && ev.target.dataset.rich) richInput(ev.target); });
$('re-body').addEventListener('mousedown', ev => { if (ev.target.closest('[data-rcmd]')) ev.preventDefault(); }); // (the text keeps its selection while a button is pressed)
$('re-body').addEventListener('click', async ev => {
  const b = ev.target.closest('[data-rcmd]'); if (!b) return; const box = $('re-body').querySelector('[data-rich]'), c = b.dataset.rcmd; box.focus();
  if (c === 'paste') { try { document.execCommand('insertText', false, await navigator.clipboard.readText()); } catch (e) { $('re-err').textContent = 'Paste is not allowed here: use Ctrl+V.'; } }
  else if (c === 'find') { const r = await askInput('Find', [{ key: 'q', label: 'Find what' }]); if (r && r.q) { box.focus(); window.find(r.q); } }
  else document.execCommand(c, false, null);
  richInput(box);
});
$('re-body').addEventListener('change', ev => { if (ev.target.dataset.rfont !== undefined && ev.target.value) { const box = $('re-body').querySelector('[data-rich]'); box.focus(); document.execCommand('fontName', false, ev.target.value); richInput(box); } });
for (const k of ['lo', ...Object.keys(reFlagBoxes)]) $('re-' + k).addEventListener('change', ev => { reD[k] = ev.target.checked; if (k === 'dfr') { if (!reD.dfr) reD.idf = false; reRender(); } });
$('re-body').addEventListener('click', ev => { if (reTab === 'att' && bpEvent(ev, 'att', reD, reBp, 'rel') === true) reRender(); });
$('re-body').addEventListener('input', ev => { if (reTab === 'att') bpEvent(ev, 'att', reD, reBp, 'rel'); });
$('re-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-rt]'); if (b) { reTab = b.dataset.rt; reRender(); } });
$('re-cancel').addEventListener('click', () => reDlg.close());
$('re-help').addEventListener('click', () => openHelp('keys-rel'));
$('re-ok').addEventListener('click', async () => {
  const D = reD, r0 = relOf(reId); if (!r0) return reDlg.close();
  const before = snap(); let res;
  if (relType(r0) === 'nm' && D.type !== 'nm') { // the keys come back: the same questions as when a relationship is drawn
    const items = fkItems(r0.p, r0.c, r0.id);
    if (items.length) { res = await askFk(items, { parent: ent(M, r0.p), child: ent(M, r0.c) }); if (!res) return; }
  }
  const fail = msg => { restoreM(before); $('re-err').textContent = msg; };
  const r = relOf(reId); if (!r) return reDlg.close();
  if (D.type === 'ident' && relType(r) !== 'ident') { const ring = identRing(M, r.p, r.c, r.id); if (ring) return fail(ring); }
  if (relType(r) !== D.type) setRelType(M, r.id, D.type, res);
  if (D.type === 'nm') { r.opt = D.opt; r.copt = D.copt; } else { r.opt = D.type === 'ident' ? false : D.opt; setRelCard(r, D.cd, D.cn); }
  const text = (k, v) => { v = String(v || '').trim(); if (v) r[k] = v; else delete r[k]; };
  const cn0 = r.cname || ''; /* a Constraint Name typed on a relationship of a duplicate pair: the next relationship asks */ text('bn', D.bn); text('cname', D.sn ? D.bn : D.cname); if ((r.cname || '') !== cn0) { delete r.cfz; if (r.cname) armRel(M, r.id); } text('vp', D.vp); text('vc', D.vc); text('d', D.d); text('note', D.note); text('dh', D.d ? D.dh : ''); text('noteh', D.note ? D.noteh : '');
  if (D.sn) r.sn = true; else delete r.sn; for (const k of ['lo', ...Object.keys(reFlagBoxes)]) if (D[k]) r[k] = true; else delete r[k]; if (D.inh && D.type === 'ident' && r.p !== r.c) r.inh = true; else delete r.inh;
  const cx = Object.fromEntries(Object.entries(D.cx).filter(([, v]) => v)); if (Object.keys(cx).length) r.cx = cx; else delete r.cx;
  if (D.type !== 'nm' && D.cnt.c) r.cnt = { c: true, ...(D.cnt.pc ? { pc: true } : {}) }; else delete r.cnt;
  if (D.type !== 'nm' && D.pkey) r.pkey = D.pkey; else delete r.pkey; // (syncFks puts the foreign key columns on the chosen key's columns)
  const att = Object.fromEntries(Object.entries(D.att).filter(([, v]) => String(v).trim())); if (D.ab && D.ab.length) r.ab = D.ab; else delete r.ab; if (Object.keys(att).length) r.att = att; else delete r.att;
  const trg = {}; for (const o of ['p', 'c']) for (const [k, v] of Object.entries(D.trg[o] || {})) if (v && !(D.type === 'nm')) (trg[o] = trg[o] || {})[k] = v; if (Object.keys(trg).length) r.trg = trg; else delete r.trg;
  const colOf = k => ce0.a.find(a => a.fk && fkLinks(a)[0].rel === r.id && fkLinks(a)[0].ref === k), ce0 = ent(M, r.c);
  for (const k of new Set([...Object.keys(D.roles), ...Object.keys(D.croles)])) { // the logical rolename, and the Default Column Rolename (only when it was typed)
    const role = k in D.roles ? D.roles[k] : ((colOf(k) || { fk: {} }).fk.role || '');
    if (!setRole(M, r.id, k, role, k in D.croles ? D.croles[k] : undefined)) return fail(`The role name "${String(role).trim()}" cannot be used (it is already a column of ${ent(M, r.c).n}, or the column also serves another relationship).`);
  }
  syncFks(M);
  const bad = validate(M); if (bad) return fail(bad.replace(/^unsafe SQL: /, ''));
  warnIfLocked(); commit(); reDlg.close(); panel(); draw();
});

// ---- Delete Relationship and Delete Entity: the questions asked (text and checkbox), one dialog; resolves {native} or null for No
function askDelete(q, label) { // label: the checkbox's text (none = a plain Yes / No question)
  const dlg = $('reldel');
  $('reldel-q').textContent = q; $('reldel-native').parentElement.hidden = !label; if (label) $('reldel-lbl').textContent = label; $('reldel-native').checked = false;
  return new Promise(done => {
    const fin = new AbortController(), finish = v => { fin.abort(); dlg.close(); done(v); }, o = { signal: fin.signal };
    $('reldel-yes').addEventListener('click', () => finish({ native: $('reldel-native').checked }), o); $('reldel-no').addEventListener('click', () => finish(null), o);
    dlg.addEventListener('cancel', ev => { ev.preventDefault(); finish(null); }, o); dlg.showModal(); $('reldel-no').focus();
  });
}
const askDeleteRel = r => askDelete(`Are you sure you want to delete the relationship ${r.bn || ''}, \nparent: ${ent(M, r.p).n} -> child: ${ent(M, r.c).n}?`, 'Make Foreign Keys Native');
async function delRelFlow(id) {
  const r = relOf(id); if (!r) return;
  const a = await askDeleteRel(r); if (!a) return;
  deleteRel(M, id, a); sel = null; commit(); panel(); draw();
}
// Delete on several selected relationship lines: one question for all of them; No deletes nothing (the lines stay selected), Yes deletes them in one undo step.
async function delRelsFlow(ids) {
  const a = await askDelete('Are you sure you want to delete the selected relationships?', 'Make Foreign Keys Native'); if (!a) return;
  for (const id of ids) if (relOf(id)) deleteRel(M, id, a);
  sel = null; multi.clear(); commit(); panel(); draw();
}
// Delete Entity (right-click, or the Delete key): "Make All Child FK's Native" keeps the foreign key columns the entity's children got from it as ordinary columns.
async function delEntityFlow(ids) {
  let any = false;
  for (const id of ids) { const e = ent(M, id); if (!e) continue; const a = await askDelete(`Are you sure you want to delete the entity ${e.n}?`, "Make All Child FK's Native"); if (a) { delEntity(M, id, a); any = true; } }
  if (any) { sel = null; multi.clear(); commit(); panel(); draw(); }
}

// ---- Relationship Color > Edit Settings: the colour chooser only (no font here; fonts are under Colors & Fonts on the diagram's menu). The line colour is the relationship's own, in every sub model
// (there is no per-sub-model colour, so Apply to All Submodels has nothing to apply).
// The colour dialog: Basic colors (the standard 48), Custom Colors, Define Custom Colors, Apply to All Submodels. The chosen colour is the value of the hidden colour input #rcol-in.
const RC_BASIC = ['FF8080', 'FFFF80', '80FF80', '00FF80', '80FFFF', '0080FF', 'FF80C0', 'FF80FF', 'FF0000', 'FFFF00', '80FF00', '00FF40', '00FFFF', '0080C0', '8080C0', 'FF00FF', '804040', 'FF8040', '00FF00', '008080', '004080', '8080FF', '800040', 'FF0080', '800000', 'FF8000', '008000', '008040', '0000FF', '0000A0', '800080', '8000FF', '400000', '804000', '004000', '004040', '000080', '000040', '400040', '400080', '000000', '808000', '808040', '808080', '408080', 'C0C0C0', '400040', 'FFFFFF'].map(h => '#' + h.toLowerCase());
const rcCustom = [];
function rcDraw() {
  const cur = $('rcol-in').value, sw = c => `<button type="button" class="rcsw${c === cur ? ' on' : ''}" data-rc="${c}" style="background:${c}" title="${c}" aria-label="${c}" role="option" aria-selected="${c === cur}"></button>`;
  $('rcol-basic').innerHTML = RC_BASIC.map(sw).join(''); $('rcol-custom').innerHTML = rcCustom.map(sw).join('');
}
function openRelColor(id) {
  const r = relOf(id); if (!r) return;
  $('rcol-in').value = /^#[0-9a-fA-F]{6}$/.test(r.col || '') ? r.col.toLowerCase() : '#333333'; rcDraw();
  const fin = new AbortController(), o = { signal: fin.signal }, close = () => { fin.abort(); $('rcol').close(); };
  $('rcol').addEventListener('click', ev => { const b = ev.target.closest('[data-rc]'); if (b) { $('rcol-in').value = b.dataset.rc; rcDraw(); } }, o);
  $('rcol-def').addEventListener('click', () => { try { $('rcol-in').showPicker(); } catch (e) { $('rcol-in').click(); } }, o);
  $('rcol-in').addEventListener('change', () => { const v = $('rcol-in').value; if (!RC_BASIC.includes(v) && !rcCustom.includes(v)) { rcCustom.push(v); if (rcCustom.length > 16) rcCustom.shift(); } rcDraw(); }, o);
  $('rcol-ok').addEventListener('click', () => { r.col = $('rcol-in').value; delete r.cinh; close(); commit(); draw(); }, o);
  $('rcol-cancel').addEventListener('click', close, o); $('rcol').addEventListener('close', () => fin.abort(), { ...o, once: true });
  $('rcol').showModal();
}
