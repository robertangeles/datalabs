// Diagram Properties and Model Properties (Model ribbon > Options). One modal dialog with OK / Cancel / Help; Cancel after a change asks "Discard all the changes?".
// Diagram Properties (one per file): Information (Name = the file name until typed, Author, Company, Version, Copyright year + owner), Description, Attachment Bindings. Model Properties (per model): Security Information and
// Attachment Bindings; a physical model also PreSQL & PostSQL (the Generate box is ticked by default) and Name Handling (three read-only strings, applied by Generate Physical Model).
// Binding to the model (the bind control of the Data Dictionary is reused, the bindings sit in M.ab / M.lp / M.pp), the editor is a plain text box (no line numbers), and the Name Handling values come from
// the wizard's answers kept on the physical model (pp.nh). A page script loaded after dictionary-dialogs.js (it shares M, cur, phys, commit, snap, restoreM, validate, ask, bpHtml ...).
const MPT = { // every label of this feature, in one place
  diagram: 'Diagram Properties', model: 'Model Properties', ok: 'OK', cancel: 'Cancel', help: 'Help', discard: 'Discard all the changes?',
  tabs: { info: 'Information', desc: 'Description', att: 'Custom Property Bindings', sec: 'Security Information', sql: 'PreSQL & PostSQL', nh: 'Name Handling' },
  name: 'Name', author: 'Author', company: 'Company', version: 'Version', copyright: 'Copyright', owner: 'Copyright owner', descLabel: 'Diagram Description', generate: 'Generate', pre: 'PreSQL', post: 'PostSQL',
  nhGroup: 'Name Handling Options Applied to The Model', nhSpaces: 'Spaces embedded in Names', nhCase: 'Case Shift of Names', nhInvalid: 'Invalid SQL characters in Name',
  sp: { '': 'Preserve spaces', remove: 'Remove spaces', underscore: 'Replace with underscores _' }, cs: { '': 'Preserve case', lower: 'Convert to lower case', upper: 'Convert to upper case' }, iv: { '': 'Preserve invalid characters', underscore: 'Replace with underscores' },
};
document.body.insertAdjacentHTML('beforeend', `<dialog id="mp" class="wide mp"><h3 id="mp-title"></h3><div class="ee-tabs" id="mp-tabs" role="tablist"></div><div id="mp-body"></div><p id="mp-err" class="err" role="alert"></p>
  <menu><button type="button" id="mp-ok">${MPT.ok}</button><button type="button" id="mp-cancel">${MPT.cancel}</button><button type="button" id="mp-help">${MPT.help}</button></menu></dialog>`);
let MP = null; // {kind: 'diagram' | 'model', tab, D: the draft, was: its text when opened, st: the bind control's state, sub: 'pre' | 'post'}
const mpPlain = s => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, '');
const mpFile = () => (cur ? base(cur) : 'Untitled'); // what the diagram is called until it is named
function mpOpen(kind) {
  const D = kind === 'diagram'
    ? { name: M.name !== undefined ? M.name : mpFile(), desc: M.desc || '', au: M.au || '', co: M.co || '', ve: M.ve || '', cy: String(copyYear(M)), cr: M.cr || '', ab: JSON.parse(JSON.stringify(M.ab || [])) }
    : (src => ({ ab: JSON.parse(JSON.stringify(src.ab || [])), sv: JSON.parse(JSON.stringify(src.sv || [])), pre: src.pre || '', post: src.post || '', gen: !src.off }))((phys() ? M.pp : M.lp) || {});
  MP = { kind, tab: kind === 'diagram' ? 'info' : 'sec', D, was: JSON.stringify(D), st: {}, sub: 'pre' };
  $('mp-title').textContent = MPT[kind]; $('mp-err').textContent = ''; mpRender(); $('mp').showModal();
}
const mpTabs = () => (MP.kind === 'diagram' ? ['info', 'desc', 'att'] : phys() ? ['sec', 'att', 'sql', 'nh'] : ['sec', 'att']);
function mpRender() {
  const D = MP.D, t = MP.tab, f = (k, l, extra = '') => `<label>${l}<input data-mp="${k}" maxlength="200" value="${esc(D[k])}" autocomplete="off" ${extra}></label>`;
  $('mp-tabs').innerHTML = mpTabs().map(k => `<button type="button" role="tab" data-mt="${k}" class="${k === t ? 'on' : ''}" aria-selected="${k === t}">${esc(MPT.tabs[k])}</button>`).join('');
  const nh = (phys() && (M.pp || {}).nh) || {}, ro = (l, v) => `<label>${l}: <input readonly disabled value="${esc(v)}"></label>`;
  $('mp-body').innerHTML = t === 'info' ? `${f('name', MPT.name + ':')}${f('au', MPT.author + ':')}${f('co', MPT.company + ':')}${f('ve', MPT.version + ':')}
      <div class="two"><label>${MPT.copyright}:<input data-mp="cy" type="number" min="1000" max="9999" step="1" value="${esc(D.cy)}"></label><label>${MPT.owner}:<input data-mp="cr" maxlength="200" value="${esc(D.cr)}" autocomplete="off"></label></div>`
    : t === 'desc' ? `<label>${MPT.descLabel}:<textarea data-mp="desc" rows="8" maxlength="20000">${esc(D.desc)}</textarea></label>`
    : t === 'att' ? bpHtml('att', D, MP.st, 'model') : t === 'sec' ? bpHtml('secprop', D, MP.st, 'model')
    : t === 'sql' ? `<div class="mp-sql"><label>${MP.sub === 'pre' ? MPT.pre : MPT.post}:<textarea data-mp="${MP.sub}" rows="10" maxlength="20000" spellcheck="false" class="mono">${esc(D[MP.sub])}</textarea></label>
      <label class="chk"><input type="checkbox" data-mp="gen" ${D.gen ? 'checked' : ''}> ${MPT.generate}</label><div class="ee-tabs">${['pre', 'post'].map(k => `<button type="button" data-ms="${k}" class="${k === MP.sub ? 'on' : ''}">${MPT[k]}</button>`).join('')}</div></div>`
    : `<fieldset><legend>${MPT.nhGroup}</legend>${ro(MPT.nhSpaces, MPT.sp[nh.sp || ''])}${ro(MPT.nhCase, MPT.cs[nh.cs || ''])}${ro(MPT.nhInvalid, MPT.iv[nh.iv || ''])}</fieldset>`;
}
$('mp-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-mt]'); if (b) { MP.tab = b.dataset.mt; MP.st = {}; mpRender(); } });
$('mp-body').addEventListener('input', ev => { const k = ev.target.dataset.mp; if (k) MP.D[k] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value; });
$('mp-body').addEventListener('change', ev => { if (ev.target.dataset.mp === 'gen') MP.D.gen = ev.target.checked; });
$('mp-body').addEventListener('click', ev => { const b = ev.target.closest('[data-ms]'); if (b) { MP.sub = b.dataset.ms; mpRender(); } });
bpWire('mp-body', () => (MP && (MP.tab === 'att' || MP.tab === 'sec') ? { kind: MP.tab === 'att' ? 'att' : 'secprop', x: MP.D, st: MP.st, cls: 'model' } : null), () => mpRender());
async function mpCancel() { if (MP && JSON.stringify(MP.D) !== MP.was && !(await ask(MPT.discard, 'Yes', 'No'))) return; $('mp').close(); }
$('mp-cancel').addEventListener('click', mpCancel);
$('mp').addEventListener('cancel', ev => { ev.preventDefault(); mpCancel(); }); // Esc
$('mp-help').addEventListener('click', () => openHelp('diagram'));
// Keep a value off the model when it is the default or empty (a smaller file, and "the file name" keeps following the file).
const mpSet = (o, k, v) => { if (v === undefined || v === '' || v === false) delete o[k]; else o[k] = v; };
$('mp-ok').addEventListener('click', () => {
  const D = MP.D, before = snap(), fail = m => { restoreM(before); $('mp-err').textContent = m; };
  if (MP.kind === 'diagram') {
    const cy = Number(D.cy);
    if (!Number.isInteger(cy) || cy < 1000 || cy > 9999) return ($('mp-err').textContent = 'The copyright year is a four-digit year.');
    const name = mpPlain(D.name).trim();
    mpSet(M, 'name', name === mpFile() && M.name === undefined ? '' : name); // typed over the file name = named; left alone = still the file name
    mpSet(M, 'desc', D.desc.replace(/\u0000/g, '')); mpSet(M, 'au', mpPlain(D.au).trim()); mpSet(M, 'co', mpPlain(D.co).trim()); mpSet(M, 've', mpPlain(D.ve).trim()); mpSet(M, 'cr', mpPlain(D.cr).trim());
    if (cy !== copyYear(M) || M.cy !== undefined) M.cy = cy; // the year is stored once it is typed; until then it is the current year
    mpSet(M, 'ab', (D.ab || []).length ? D.ab : undefined);
  } else {
    const o = {}; mpSet(o, 'ab', (D.ab || []).length ? D.ab : undefined); mpSet(o, 'sv', (D.sv || []).length ? D.sv : undefined);
    if (phys()) { const old = M.pp || {}; mpSet(o, 'pre', D.pre.replace(/\u0000/g, '')); mpSet(o, 'post', D.post.replace(/\u0000/g, '')); mpSet(o, 'off', D.gen ? false : true); if (old.nh) o.nh = old.nh; }
    mpSet(M, phys() ? 'pp' : 'lp', Object.keys(o).length ? o : undefined);
  }
  const bad = validate(M); if (bad) return fail(bad.replace(/^unsafe SQL: /, ''));
  $('mp').close(); commit('props'); panel();
});
Object.assign(CMDS, { diagramProps: () => mpOpen('diagram'), modelProps: () => mpOpen('model') });
