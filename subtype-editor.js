// Subtype Cluster Editor (a modal window): tabs Subtype | Attachment Bindings. The Subtype tab: the supertype and its subtypes (read only),
// Type (Complete | Incomplete), Membership Type (Exclusive | Inclusive) and the Discriminator (<None> or one attribute of the supertype, printed in bold beside the symbol).
// A page script loaded after relationship-editor.js: it shares app.js's globals. Edits go into a DRAFT; OK writes them back as ONE undo step, Cancel throws them away.
const scDlg = $('sce');
let scId = null, scTab = 'sub', scD = null;

function openSc(id) {
  const sc = clusterOf(M, id); if (!sc) return;
  scId = id; scTab = 'sub'; $('sce-err').textContent = '';
  scD = { type: sc.type, mem: sc.mem, disc: sc.disc || '', att: { ...(sc.att || {}) } };
  scRender(); scDlg.showModal();
}
function scRender() {
  const sc = clusterOf(M, scId), p = ent(M, sc.p), D = scD, kids = clusterRels(M, sc.id).map(r => ent(M, r.c).n);
  $('sce-tabs').innerHTML = [['sub', 'Subtype'], ['att', 'Custom Property Bindings']].map(([k, t]) => `<button type="button" role="tab" data-st="${k}" class="${scTab === k ? 'on' : ''}" aria-selected="${scTab === k}">${t}</button>`).join('');
  const radio = (name, val, label, on) => `<label class="chk"><input type="radio" name="${name}" value="${val}" data-sp="${name}" ${on ? 'checked' : ''}> ${label}</label>`;
  let h;
  if (scTab === 'sub') {
    h = `<label>Supertype:</label><span class="v sce-v">${esc(p.n)}</span>
      <label>Subtypes (read-only):</label><ul class="sce-list" aria-label="Subtypes (read-only)">${kids.map(k => `<li>${esc(k)}</li>`).join('')}</ul>
      <fieldset><legend>Properties</legend><div class="rrow"><b>Type:</b>${radio('type', 'c', 'Complete', D.type === 'c')}${radio('type', 'i', 'Incomplete', D.type === 'i')}</div>
      <div class="rrow"><b>Membership Type:</b>${radio('mem', 'x', 'Exclusive', D.mem === 'x')}${radio('mem', 'i', 'Inclusive', D.mem === 'i')}</div>
      <label>Discriminator:</label><select data-sp="disc" aria-label="Discriminator"><option value="">&lt;None&gt;</option>${p.a.map(a => `<option value="${esc(a.id)}" ${D.disc === a.id ? 'selected' : ''}>${esc(a.n)}</option>`).join('')}</select></fieldset>`;
  } else h = (M.attach || []).length ? (M.attach || []).map(d => `<label>${esc(d.n)}</label>${d.t === 'list' ? `<select data-sp="att.${esc(d.id)}"><option value=""></option>${(d.opts || []).map(o => `<option ${D.att[d.id] === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>` : `<input data-sp="att.${esc(d.id)}" type="${d.t === 'date' ? 'date' : d.t === 'number' ? 'number' : 'text'}" value="${esc(D.att[d.id] || '')}">`}`).join('')
    : '<p class="hint">No custom properties are defined in this model. Define them on an Entity Editor\'s Custom Property Bindings tab, then give this group its values here.</p>';
  $('sce-body').innerHTML = h;
}
function scInput(ev) {
  const t = ev.target, p = t.dataset.sp; if (!p || (t.type === 'radio' && !t.checked)) return;
  if (p === 'type' || p === 'mem' || p === 'disc') scD[p] = t.value; else setP(scD, p, t.value);
}
$('sce-body').addEventListener('change', scInput); $('sce-body').addEventListener('input', ev => { if (ev.target.type !== 'radio' && ev.target.tagName !== 'SELECT') scInput(ev); });
$('sce-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-st]'); if (b) { scTab = b.dataset.st; scRender(); } });
$('sce-cancel').addEventListener('click', () => scDlg.close());
$('sce-help').addEventListener('click', () => openHelp('keys-sub'));
$('sce-ok').addEventListener('click', () => {
  const sc = clusterOf(M, scId); if (!sc) return scDlg.close();
  const before = snap(), att = Object.fromEntries(Object.entries(scD.att).filter(([, v]) => String(v).trim()));
  setCluster(M, sc.id, { type: scD.type, mem: scD.mem, disc: scD.disc });
  if (Object.keys(att).length) sc.att = att; else delete sc.att;
  const bad = validate(M); if (bad) { restoreM(before); return ($('sce-err').textContent = bad.replace(/^unsafe SQL: /, '')); }
  warnIfLocked(); commit(); scDlg.close(); panel(); draw();
});
