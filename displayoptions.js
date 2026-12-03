// Display Options (Arrange > Show): tabs Diagram | Entity | Relationship | View | Drawing Shapes | Security Objects | Apply To.
// A page script loaded after relationship-editor.js; it shares app.js's globals (M, DISP, commit, draw, resetHistory ...). Edits go into a DRAFT; OK applies them. Entity, relationship-line and view
// options are the viewer's working options (remembered per browser, like the Entity tab always was); a sub model ticked in Apply To gets its own copy (d.disp, stored with the model); Relationship Style and
// Relationship Notation are the model's (M.lines, M.notation).
const DSP_TABS = [['diagram', 'Diagram'], ['entity', 'Entity'], ['rel', 'Relationship'], ['view', 'View'], ['shapes', 'Drawing Shapes'], ['sec', 'Security Objects'], ['apply', 'Apply To']];
const DSP_REL = [['rcard', 'Cardinality'], ['verbs', 'Verb Phrases'], ['rbn', 'Relationship Business Name'], ['rcn', 'Relationship Constraint Name'], ['rtrg', 'Trigger Action'], ['rcont', 'Containment'], ['rfull', 'Full Rolename']];
const DSP_NOTATIONS = [['idef1x', 'IDEF1X'], ['martin', 'IE (Martin/Finkelstein)'], ['ie', 'IE (Crows Foot)'], ['filtered', 'IE (Hide Foreign Keys)']];
const DSP_UNITS = [['in', 'Inches'], ['cm', "CM's"]]; // the Units combo's two items
// The Entity tab's Available Options in order. All are live and remembered; only Datatype, Domain, Null Option, the keys, Indexes, Name Compartment, Attribute Bitmaps, Display
// Table Names and Display Column Names change the drawing: Owner, Hidden Attributes Marker, Custom Properties, Default, Wrap Name and Security Classification do
// not. [key, label, parent key (the sub-option stays grey until its parent is ticked)]. The two name options are worded the other way round in a physical model.
const DSP_ENT_OPTS = P => [['types', 'Datatype'], ['dom', 'Domain'], ['nul', 'Null Option'], ['akt', 'Alternate Key'], ['iet', 'Inversion Entry'], ['downer', 'Owner'], ['tnames', P ? 'Display Entity Names' : 'Display Table Names'], ['cnames', P ? 'Display Attribute Names' : 'Display Column Names'],
  ['hmark', 'Hidden Attributes Marker'], ['idxc', 'Indexes'], ['cprop', 'Custom Properties'], ['cpval', 'Custom Property Values', 'cprop'], ['dflt', 'Default'], ['ncomp', 'Name Compartment'], ['wrap', 'Wrap Name'], ['secls', 'Security Classification'], ['secv', 'Security Classification Values', 'secls'], ['bmp', 'Attribute Bitmaps']];
const DSP_KEYS = Object.keys(DISP).filter(k => k !== 'detail').concat('detail'); // everything Apply To copies to a sub model
let dspTab = 'entity', dspD = null, dspTo = null;

// "<what> cannot be undone, and it clears the undo history. Continue?" with Do not display this dialog again; the tick turns the matching Help > Options > Undo warning off (and the box there turns it back on).
const UNDO_OPT = { disp: 'undo.disp', dnmap: 'undo.dnmap', macro: 'undo.macro', layprops: 'undo.layprops', dflow: 'undo.dflow', srcmodel: 'undo.srcmodel', subsync: 'undo.subsync' };
function askUndoable(text, key) {
  if (OPTS.cur[UNDO_OPT[key]] === false) return Promise.resolve(true);
  const dlg = $('uq'); $('uq-q').textContent = text; $('uq-skip').checked = false;
  return new Promise(done => {
    const fin = new AbortController(), finish = v => { fin.abort(); dlg.close(); if (v && $('uq-skip').checked) optsSet({ [UNDO_OPT[key]]: false }); done(v); }, o = { signal: fin.signal };
    $('uq-yes').addEventListener('click', () => finish(true), o); $('uq-no').addEventListener('click', () => finish(false), o);
    dlg.addEventListener('cancel', ev => { ev.preventDefault(); finish(false); }, o); dlg.showModal(); $('uq-no').focus();
  });
}
async function openDisp() {
  if (!(await askUndoable('Changing display options cannot be undone, and it clears the undo history. Continue?', 'disp'))) return;
  dspD = { ...dispOf(), lines: M.lines === 'orthogonal' ? 'orthogonal' : 'straight', notation: M.notation || 'ie' };
  dspTo = new Set([curDg || '']); dspRender(); $('dsp').showModal();
}
const dspChk = (k, t, off) => `<label class="chk${off ? ' off' : ''}"><input type="checkbox" data-o="${k}" ${dspD[k] ? 'checked' : ''} ${off ? 'disabled' : ''}> ${t}</label>`;
const dspRad = (k, v, t, off) => `<label class="chk${off ? ' off' : ''}"><input type="radio" name="dsp-${k}" data-o="${k}" value="${v}" ${dspD[k] === v ? 'checked' : ''} ${off ? 'disabled' : ''}> ${t}</label>`;
function dspRender() {
  const D = dspD, P = phys(), lk = P ? 'pdetail' : 'detail'; $('dsp-tabs').innerHTML = DSP_TABS.map(([k, tt]) => [k, P && k === 'entity' ? 'Table' : tt]).map(([k, t]) => `<button type="button" role="tab" data-dt="${k}" class="${dspTab === k ? 'on' : ''}" aria-selected="${dspTab === k}">${t}</button>`).join('');
  let h = '';
  if (dspTab === 'diagram') h = `<fieldset><legend>Diagram Display Preferences</legend>${dspChk('pgb', 'Show Page Boundaries', true)}${dspChk('pgc', 'Auto-center Diagram over Pages', true)}</fieldset>
    <fieldset><legend>Diagram Grid Preferences</legend>${dspChk('grid', 'Display and Enable Snap to Grid')}
    <div class="rrow"><label>Grid Step Size <input type="number" data-o="gstep" min="0.01" max="100" step="any" value="${D.gstep}" style="width:6em"></label><label>Grid Steps Per Line <input type="number" data-o="gper" min="1" max="99" step="1" value="${D.gper}" style="width:6em"></label>
    <label>Units: <select data-o="gunit">${DSP_UNITS.map(([v, t]) => `<option value="${v}" ${D.gunit === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div></fieldset>`;
  else if (dspTab === 'entity') h = `<fieldset><legend>Display Level</legend>${dspChk('shadow', 'Shadow')}<div id="dsp-levels">${DISP_LEVELS.map(([v, t]) => dspRad(lk, v, P && v === 'names' ? 'Table' : t)).join('<br>')}</div></fieldset>
    <fieldset><legend>Available Options</legend><div id="dsp-opts" class="flags">${DSP_ENT_OPTS(P).map(([k, t, par]) => dspChk(k, t, par && !D[par])).join('')}</div></fieldset>
    <fieldset><legend>Dimensional Options</legend>${[['Dimensional Type Icons', 1], ['Hide Fact Attributes'], ['Hide Dimension Attributes']].map(([t, on]) => `<label class="chk off" title="Not drawn here: there are no dimensional models"><input type="checkbox" disabled ${on ? 'checked' : ''}> ${t}</label>`).join('')}</fieldset>`; // (Dimensional Type Icons ticked, greyed)
  else if (dspTab === 'rel') h = `<div class="two"><fieldset><legend>Relationship Style</legend>${dspRad('lines', 'orthogonal', 'Elbowed')}<br>${dspRad('lines', 'straight', 'Straight')}</fieldset>
    <fieldset><legend>Relationship Notation</legend>${DSP_NOTATIONS.map(([v, t]) => dspRad('notation', v, t)).join('<br>')}</fieldset></div>
    <fieldset><legend>Available Options</legend><div class="flags">${DSP_REL.map(([k, t]) => dspChk(k, t)).join('')}</div></fieldset>`;
  else if (dspTab === 'view') h = `<fieldset><legend>Display Views and View Relationships</legend>${dspChk('dviews', 'Display Views')}${dspChk('dvrel', 'Display View Relationships', true)}</fieldset>
    <fieldset><legend>Display Level</legend>${['Attribute', 'Primary Key', 'All Keys', 'View', 'Definition', 'Note'].map((t, i) => `<label class="chk off"><input type="radio" disabled ${i ? '' : 'checked'}> ${t}</label>`).join('<br>')}</fieldset>
    <fieldset><legend>Available Options</legend><div class="flags">${['Owner', 'Parent Name', 'Name Compartment', 'Wrap Name'].map(t => `<label class="chk off"><input type="checkbox" disabled> ${t}</label>`).join('')}</div></fieldset>
    <p class="hint">Views are drawn as one box with their SQL here; only Display Views changes what is drawn.</p>`;
  else if (dspTab === 'shapes') h = `<div class="two"><fieldset><legend>Display Preferences</legend>${dspChk('dshapes', 'Display Drawing Shapes')}${dspChk('dsrel', 'Display Shape Relationships')}${dspChk('dnames', 'Display Drawing Names')}</fieldset>
    <fieldset><legend>Shape Line Display Preferences</legend>${dspChk('sverbs', 'Display Verb Phrases')}${dspChk('slname', 'Display Shape Line Name')}</fieldset></div>`;
  else if (dspTab === 'sec') h = `<fieldset><legend>Display Security Objects</legend>${dspChk('secall', 'Display All Security Objects')}</fieldset><fieldset><legend>Display Level</legend>${dspRad('secl', 'n', 'Security Object Name')}<br>${dspRad('secl', 'd', 'Description')}</fieldset>
    <p class="hint">Security objects are not drawn on the diagram here: the choices are kept but change nothing.</p>`; // enabled, Display All unticked, Display Level = Security Object Name
  else h = `<div class="dsp-tree"><b>Model</b><div>Logical</div><div class="dsp-sub">${[['', 'Main Model'], ...(M.diagrams || []).map(d => [d.id, d.n])].map(([id, n]) => `<label class="chk"><input type="checkbox" data-dto="${esc(id)}" ${dspTo.has(id) ? 'checked' : ''}> ${esc(n)}</label>`).join('<br>')}</div></div>
    <p><button type="button" data-dall="1">Select All</button> <button type="button" data-dall="0">Unselect All</button></p>`;
  $('dsp-body').innerHTML = h; $('dsp-err').textContent = '';
}
$('dsp-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-dt]'); if (b) { dspTab = b.dataset.dt; dspRender(); } });
$('dsp-body').addEventListener('input', ev => {
  const t = ev.target, k = t.dataset.o;
  if (t.dataset.dto !== undefined) { if (t.checked) dspTo.add(t.dataset.dto); else dspTo.delete(t.dataset.dto); return; }
  if (!k || (t.type === 'radio' && !t.checked)) return;
  dspD[k] = t.type === 'checkbox' ? t.checked : t.type === 'number' ? +t.value : t.value;
  for (const [sk, , par] of DSP_ENT_OPTS(false)) if (par === k) { const c = $('dsp-body').querySelector(`[data-o=${sk}]`); if (c) { c.disabled = !t.checked; c.parentElement.classList.toggle('off', !t.checked); } } // a sub-option follows its parent
});
$('dsp-body').addEventListener('click', ev => { const b = ev.target.closest('[data-dall]'); if (b) { dspTo = new Set(b.dataset.dall === '1' ? ['', ...(M.diagrams || []).map(d => d.id)] : []); dspRender(); } });
$('dsp-cancel').addEventListener('click', () => $('dsp').close());
$('dsp-help').addEventListener('click', () => openHelp('keys-rel'));
// The working display options become `copy` (a complete set of DSP_KEYS) and are remembered for the next start; Help > Options > Display uses this too.
function dispRemember(copy) { Object.assign(DISP, copy); try { for (const k of DSP_KEYS) localStorage.setItem('er.disp.' + k, typeof copy[k] === 'boolean' ? (copy[k] ? '1' : '0') : String(copy[k])); localStorage.setItem('er.disp.detail2', copy.detail); } catch { /* not remembered */ } }
$('dsp-ok').addEventListener('click', () => {
  const D = dspD; if (!(D.gstep > 0 && D.gstep <= 100) || !(Number.isInteger(D.gper) && D.gper >= 1 && D.gper <= 99)) { dspTab = 'diagram'; dspRender(); $('dsp-err').textContent = 'The grid step size must be above 0 and the steps per line a whole number from 1 to 99.'; return; }
  const copy = {}; for (const k of DSP_KEYS) copy[k] = D[k];
  for (const id of dspTo) {
    if (!id) dispRemember(copy);
    else { const d = (M.diagrams || []).find(x => x.id === id); if (d) d.disp = { ...copy }; }
  }
  const lines = D.lines, nt = D.notation === 'ie' ? undefined : D.notation;
  if (M.lines !== lines) M.lines = lines; if (M.notation !== nt) { if (nt) M.notation = nt; else delete M.notation; }
  $('dsp').close(); commit(); resetHistory(); panel(); draw(); // not undoable: the history starts again here; the diagram stays where it was (OK does not refit)
});

// ---- Colors & Fonts (right-click the diagram): tabs Colors | Fonts. Colors: a combo of 34 colour roles (COLOR_ROLES), Set Color, 'Inherit from parent entity foreground'
// (Relationships and the inherited key roles) and a live preview; M.colors / M.cinh. Fonts: a combo of what has a font (FONT_ROLES) and Set Font = family, style (Regular / Italic / Bold / Bold Italic),
// size, Strikeout, Underline and a sample (no colour in the font dialog); M.fonts. Roles the diagram does not draw are listed and marked.
const CF_FAMILIES = ['Arial', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Georgia', 'Times New Roman', 'Courier New', 'sans-serif', 'serif', 'monospace'];
let cfTab = 'colors', cfD = {}, cfSel = 'en', cfC = {}, cfI = {}, cfCol = 'mb', cfAll = {}; // cfC / cfI: the Colors tab's draft of M.colors / M.cinh
const cfStyle = f => (f.b && f.i ? 'Bold Italic' : f.b ? 'Bold' : f.i ? 'Italic' : 'Regular');
function openFonts() {
  cfD = JSON.parse(JSON.stringify(M.fonts || {})); cfC = { ...(M.colors || {}) }; cfI = { ...(M.cinh || {}) }; cfTab = 'colors'; cfSel = 'en'; cfCol = 'mb'; cfAll = {}; cfRender(); $('cf').showModal();
}
// The Set Font form (family, style, size, strikeout, underline, sample) for font f; each control carries data-<at>="f|st|s|x|u". Shared by Colors & Fonts and the entity's own dialog; fontSet applies one change.
function fontFields(f, at) {
  const css = [f.f ? `font-family:'${f.f}'` : '', f.s ? `font-size:${f.s}px` : '', f.b ? 'font-weight:700' : '', f.i ? 'font-style:italic' : '', f.u || f.x ? `text-decoration:${[f.u && 'underline', f.x && 'line-through'].filter(Boolean).join(' ')}` : ''].filter(Boolean).join(';');
  return `<div class="two"><div><label>Font</label><input data-${at}="f" list="cf-fam" maxlength="64" value="${esc(f.f || '')}" placeholder="the diagram's own font"><datalist id="cf-fam">${CF_FAMILIES.map(x => `<option value="${esc(x)}">`).join('')}</datalist></div>
      <div><label>Font Style</label><select data-${at}="st">${['Regular', 'Italic', 'Bold', 'Bold Italic'].map(x => `<option ${cfStyle(f) === x ? 'selected' : ''}>${x}</option>`).join('')}</select></div></div>
    <div class="two"><div><label>Size</label><input data-${at}="s" type="number" min="6" max="72" step="1" value="${f.s || ''}" placeholder="default"></div>
      <div class="flags"><label class="chk"><input type="checkbox" data-${at}="x" ${f.x ? 'checked' : ''}> Strikeout</label><label class="chk"><input type="checkbox" data-${at}="u" ${f.u ? 'checked' : ''}> Underline</label></div></div>
    <label>Sample</label><p class="cf-sample" style="${esc(css)}">AaBbYyZz</p>`;
}
function fontSet(f, k, t) { // t: the control that changed
  if (k === 'f') { const v = t.value.trim(); if (v) f.f = v; else delete f.f; }
  else if (k === 's') { const v = Math.round(+t.value); if (t.value !== '' && Number.isFinite(v)) f.s = v; else delete f.s; }
  else if (k === 'st') { f.b = /Bold/.test(t.value); f.i = /Italic/.test(t.value); if (!f.b) delete f.b; if (!f.i) delete f.i; }
  else if (t.checked) f[k] = true; else delete f[k];
}
// The live preview of the Colors tab: a small sample (a parent, a child with an inherited key and an inherited non-key, a view) drawn by the diagram's own renderer with the draft colours.
const CF_DEFAULT = { mb: '#fafafa', ef: '#333333', eb: '#ffffff', et: '#222222', pk: '#222222', fpk: '#c0261c', nk: '#222222', fnk: '#1a4fb3', rl: '#333333', vf: '#333333', vb: '#e6e6e6', vt: '#222222', vc: '#222222', vr: '#333333', tf: '#000000', sht: '#000000', shf: '#000000', shb: '#ffffff', shx: '#000000', ln: '#000000', bot: '#000000', bof: '#555555', bob: '#eef1f6', sot: '#000000', sof: '#000000', sob: '#ffffff', sor: '#000000', ipk: '#222222', iuq: '#222222', inu: '#222222', tr: '#222222', at: '#222222', sp: '#222222', dt: '#222222' };
function cfPreview() {
  const at = (id, n, o = {}) => ({ id, n, t: 'CHAR(10)', ...o }), T = { ...M, e: [{ id: 'sp1', n: 'Entity', x: 10, y: 10, a: [at('sa1', 'Key', { pk: true }), at('sa2', 'Attribute')] }, { id: 'sp2', n: 'Other', x: 10, y: 130, a: [at('sb1', 'Id', { pk: true })] },
    { id: 'sc1', n: 'Child', x: 250, y: 10, a: [at('sc2', 'Key', { pk: true, fk: { rel: 'sr1', ref: 'sa1' } }), at('sc3', 'Attribute', { fk: { rel: 'sr2', ref: 'sb1' } })] }],
    r: [{ id: 'sr1', p: 'sp1', c: 'sc1', ident: true, card: '1:N' }, { id: 'sr2', p: 'sp2', c: 'sc1', card: '1:N' }], views: [{ id: 'sv1', n: 'View', x: 250, y: 130, tb: [], vc: [{ id: 'svc', t: 'x', x: 'Column' }] }], vr: [], sc: [], diagrams: [], bdo: [{ id: 'sbd', n: 'Entity Group', ents: [], x: 250, y: 250 }], draw: [{ id: 'ssh', k: 'shape', x: 10, y: 250, w: 90, h: 60, n: 'Shape', t: 'Shape Text' }, { id: 'stx', k: 'text', x: 130, y: 262, w: 90, h: 24, t: 'Text Block' }, { id: 'sln', k: 'line', a: 'ssh', b: 'stx', ta: 'triangle' }], colors: cfC, cinh: cfI, fonts: cfD };
  T.vr = []; $('cf-prev').innerHTML = cfSamples(DG.standalone({ ...ctx(), M: T, dg: null, phys: false, level: 'logical', sel: null, pend: null, multi: null, locks: null, detail: 'all', types: true, dnames: true }));
  $('cf-prev').classList.toggle('cf-all', cfTab === 'fonts' && cfSel === 'all'); // hatch every text of the preview while All Diagram Objects is chosen
}
// What the diagram has no object for here is shown as a sample: an entity's Primary Key / Unique / Non-Unique Index, Trigger, Custom Property and Security Properties lines,
// and a Schema Object with its relationship. They read the colour and font of their role; the index lines are also drawn on entities when Indexes is on. Dimensional Type Label has no sample.
function cfSamples(svg) {
  const m = /viewBox="(-?[\d.]+) (-?[\d.]+) ([\d.]+) ([\d.]+)" width="[\d.]+" height="[\d.]+"/.exec(svg); if (!m) return svg;
  const [a, b, w, h] = m.slice(1).map(Number), c = k => cfC[k] || CF_DEFAULT[k], x = a + w - 14, y = b + 26, W = w + 214;
  const rows = [['ipk', 'ipk', 'Primary Key Index'], ['iuq', 'iuq', 'Unique Index'], ['inu', 'inu', 'Non-Unique Index'], ['tr', 'tr', 'Trigger'], ['at', 'at', 'Custom Property'], ['sp', 'ds', 'Security Properties']];
  const extra = `<g transform="translate(${x},${y})"><rect x="0" y="0" width="180" height="${rows.length * 20 + 8}" fill="${c('eb')}" stroke="${c('ef')}"/>${rows.map(([ck, fk, t], i) => `<text class="f-${fk}" x="8" y="${18 + i * 20}" fill="${c(ck)}">${t}</text>`).join('')}
    <rect x="20" y="${rows.length * 20 + 40}" width="140" height="28" rx="8" fill="${c('sob')}" stroke="${c('sof')}"/><text class="f-so" x="90" y="${rows.length * 20 + 59}" text-anchor="middle" font-weight="700" fill="${c('sot')}">Schema Object</text>
    <line x1="90" y1="${rows.length * 20 + 68}" x2="90" y2="${rows.length * 20 + 118}" stroke="${c('sor')}" stroke-dasharray="3 3"/></g>`;
  return svg.replace(m[0], `viewBox="${a} ${b} ${W} ${h}" width="${W}" height="${h}"`).replace(/<\/svg>$/, extra + '</svg>');
}
function cfRender() {
  $('cf-tabs').innerHTML = [['colors', 'Colors'], ['fonts', 'Fonts']].map(([k, t]) => `<button type="button" role="tab" data-ct="${k}" class="${cfTab === k ? 'on' : ''}" aria-selected="${cfTab === k}">${t}</button>`).join('');
  if (cfTab === 'colors') {
    const role = COLOR_ROLES.find(x => x[0] === cfCol);
    $('cf-body').innerHTML = `<label>Colors for</label><select data-cc="sel">${COLOR_ROLES.map(([k, t, d]) => `<option value="${k}" ${k === cfCol ? 'selected' : ''}>${esc(t)}${cfC[k] || cfI[k] ? ' *' : ''}${d ? '' : ' (not drawn here)'}</option>`).join('')}</select>
      <div class="two"><div><label>Set Color</label><input type="color" data-cc="col" value="${cfC[cfCol] || CF_DEFAULT[cfCol] || '#000000'}" aria-label="Color"> <button type="button" data-ccdef="1">Use the default</button></div>
      <div class="flags">${COLOR_INHERIT.includes(cfCol) ? `<label class="chk"><input type="checkbox" data-cc="inh" ${cfI[cfCol] ? 'checked' : ''}> Inherit from parent entity foreground</label>` : ''}</div></div>
      ${role && !role[2] ? '<p class="hint">This diagram does not have it, so the colour is kept but has no effect.</p>' : ''}<div id="cf-prev" class="cf-prev"></div>`;
    cfPreview(); $('cf-err').textContent = ''; return;
  }
  // All Diagram Objects: the last item; one font chosen there is given to every role at once. It has no setting of its own: the draft below only feeds the roles.
  const all = cfSel === 'all', f = all ? cfAll : cfD[cfSel] || {}, role = FONT_ROLES.find(x => x[0] === cfSel);
  $('cf-body').innerHTML = `<label>Font for</label><select data-cs="1">${[...FONT_ROLES, ['all', 'All Diagram Objects', 1]].map(([k, t, sel]) => `<option value="${k}" ${k === cfSel ? 'selected' : ''}>${esc(t)}${sel ? (cfD[k] ? ' *' : '') : ' (not drawn here)'}</option>`).join('')}</select>
    <fieldset><legend>Set Font</legend>${fontFields(f, 'cf')}<p><button type="button" data-cdef="1">Use the default font</button></p></fieldset>${role && !role[2] ? '<p class="hint">This diagram does not have it, so the setting is kept but has no effect.</p>' : ''}<div id="cf-prev" class="cf-prev"></div>`;
  cfPreview();
  $('cf-err').textContent = '';
}
$('cf-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-ct]'); if (b) { cfTab = b.dataset.ct; cfRender(); } });
$('cf-body').addEventListener('input', ev => {
  const t = ev.target, k = t.dataset.cf, cc = t.dataset.cc;
  if (cc === 'sel') { cfCol = t.value; return cfRender(); }
  if (cc === 'col') { cfC[cfCol] = t.value; return cfPreview(); } // not a full redraw: that would close the colour chooser
  if (cc === 'inh') { if (t.checked) cfI[cfCol] = true; else delete cfI[cfCol]; return cfRender(); }
  if (t.dataset.cs) { cfSel = t.value; return cfRender(); }
  if (!k) return;
  if (cfSel === 'all') { fontSet(cfAll, k, t); for (const [r] of FONT_ROLES) { if (Object.keys(cfAll).length) cfD[r] = { ...cfAll }; else delete cfD[r]; } } // every role gets the one font
  else { const f = cfD[cfSel] || (cfD[cfSel] = {}); fontSet(f, k, t); if (!Object.keys(f).length) delete cfD[cfSel]; }
  if (k === 'st' || t.type === 'checkbox') cfRender(); else cfPreview();
});
$('cf-body').addEventListener('click', ev => { if (ev.target.closest('[data-cdef]')) { if (cfSel === 'all') { cfAll = {}; cfD = {}; } else delete cfD[cfSel]; cfRender(); } else if (ev.target.closest('[data-ccdef]')) { delete cfC[cfCol]; delete cfI[cfCol]; cfRender(); } });
$('cf-cancel').addEventListener('click', () => $('cf').close());
$('cf-help').addEventListener('click', () => openHelp('keys-rel'));
$('cf-ok').addEventListener('click', () => {
  const bad = fontsProblem(cfD); if (bad) { cfTab = 'fonts'; cfRender(); $('cf-err').textContent = 'A font name may use letters, digits, spaces, commas, dots, underscores and hyphens (up to 64 characters), and the size 6 to 72.'; return; }
  if (colorsProblem(cfC, cfI)) { cfTab = 'colors'; cfRender(); $('cf-err').textContent = 'A colour must be chosen with the colour chooser.'; return; }
  if (Object.keys(cfD).length) M.fonts = cfD; else delete M.fonts;
  if (Object.keys(cfC).length) M.colors = cfC; else delete M.colors; if (Object.keys(cfI).length) M.cinh = cfI; else delete M.cinh;
  $('cf').close(); commit(); draw();
});
