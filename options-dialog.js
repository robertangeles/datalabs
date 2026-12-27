// Help > Options: the 18-page dialog.
// Page script (needs the DOM and app.js's globals). A category combo and a page list pick one of 18 pages; OK saves, Cancel discards. The values are the USER's, kept by main.js in options.json (options-store.js
// validates them); a few controls show the app's own current state instead (Show Status Bar, Display) and apply on OK.
// A control for something this application does not have is listed but DISABLED, with a tooltip that says so; it is never an enabled control that does nothing.
// All user-visible words of the dialog are in PAGES, NA and OPT_TEXT below.
// Auto-Save writes the open model's own file every Interval minutes (only a model that already has a file; a model in a repository is committed deliberately); the Reports folder
// holds the report folders; Colors & Fonts Settings opens the open model's colours and fonts; Display maps to this app's display options (below).
const OPT_TEXT = { title: 'Options', ok: 'OK', cancel: 'Cancel', help: 'Help', selectAll: 'Select All', deselectAll: 'Deselect All', folder: 'Choose a folder', badPath: 'Enter a full folder path, or leave the box empty.', badText: 'That text is not allowed here.', cantSave: 'The options could not be saved: ' };
const OPT_NA = {
  none: 'Does not apply: this application has no such feature.',
  tools: 'Does not apply: this application starts no outside tool.',
  oneset: 'Does not apply: this application keeps one setting for the whole model. Set it on the Logical page.',
  nowarn: 'Does not apply: this application asks nothing before this operation.',
  fixed: 'Does not apply: this is fixed in this application.',
};
// Control kinds: chk (check box), rad (radio group), int (number box), txt, dir (folder path + button), sel (list), btn, note.
// k: a stored option (options-store.js); live: the application's current state (read when the dialog opens, applied on OK); na: why a control does not apply (it shows v, disabled).
const oChk = (l, o) => ({ t: 'chk', l, ...o }), oRad = (l, opts, o) => ({ t: 'rad', l, opts, ...o }), oInt = (l, o) => ({ t: 'int', l, ...o }), oTxt = (l, o) => ({ t: 'txt', l, ...o }), oDir = (l, o) => ({ t: 'dir', l, ...o }), oSel = (l, opts, o) => ({ t: 'sel', l, opts, ...o }), oBtn = (l, o) => ({ t: 'btn', l, ...o }), oNote = l => ({ t: 'note', l });
const SYNC3 = [['complete', 'Complete Synchronization'], ['partial', 'Partial Synchronization'], ['none', 'No Synchronization']];
const NOTATION4 = [['idef1x', 'IDEF1X'], ['martin', 'IE (James Martin)'], ['filtered', 'Filtered IE (No FKs)'], ['ie', "IE (Crow's Feet)"]];
const RI_P = [['', 'None'], ['R', 'Restrict'], ['C', 'Cascade'], ['SN', 'Set Null'], ['SD', 'Set Default']], RI_C = [['', 'None'], ['R', 'Restrict']];
const OPT_UNDO = [['Creating Physical Model'], ['Importing Physical Model'], ['Deleting Physical Model'], ['Creating Source Target Model', 'undo.srcmodel'], ['Importing Source Target Model'], ['Updating Source Target Model'], ['Deleting Source Target Model'],
  ['Changing Diagram and Object Display Options', 'undo.disp'], ['Changing Database Platform'], ['Table Reshaping Operations', 'undo.dnmap'], ['Merging Model'], ['Sync Submodels changes', 'undo.subsync'], ['Automation Script Execution', 'undo.macro'], ['Version Control Operations'],
  ['Changing Layout Properties', 'undo.layprops'], ['Creating Data Lineage Data Flow', 'undo.dflow'], ['Deleting Data Lineage Data Flow']]; // 17 in all; seven have a matching question here
const DISP_MODES = [['model', 'Attribute (Model Order)'], ['logical', 'Attribute (Logical Order)'], ['physical', 'Attribute (Physical Order)']]; // = the working Display Level of the logical and the physical model
const MODE_SET = { model: { detail: 'all', pdetail: 'physical' }, logical: { detail: 'all', pdetail: 'all' }, physical: { detail: 'physical', pdetail: 'physical' } };
const PAGES = [
  { id: 'app', title: 'Application', groups: [
    ['Application Defaults', [oChk('Maximize Application Window', { k: 'app.maximize' }), oChk('Show Status Bar', { live: 'statusBar' }), oChk('Show Full Path In Title Bar', { k: 'app.fullPath' }), oChk('Preserve UI State', { na: 'none', v: true })]],
    ['Explorer Tree Expansion', [oRad('', [['active', 'Active model'], ['model', 'Model Level'], ['sub', 'Submodel level']], { na: 'none', v: 'active', name: 'ete' })]],
    ['Auto-Save', [oChk('Enable File Auto-Save', { k: 'app.autoSave' }), oInt('Interval (minutes)', { k: 'app.autoSaveMin', needs: 'app.autoSave' }), oChk('Auto-Save Attribute/Column Changes', { na: 'none', v: false })]],
    ['Unification Options', [oRad('', [['n', 'Compare Names Only'], ['nd', 'Compare Names & Datatypes'], ['op', 'Compare Originating Parents']], { na: 'fixed', v: 'n', name: 'uni' }), oChk('Prompt to Resolve FK Columns', { na: 'fixed', v: false })]],
    ['Submodel Drag and Drop', [oRad('', [['warn', 'Display Warning'], ['nowarn', "Don't Display Warning"], ['no', 'Disallow']], { na: 'none', v: 'warn', name: 'smd' })]],
    ['Column Order', [oRad('New Model:', [['l', 'Logical Order'], ['p', 'Physical Order']], { k: 'co.new' }), oRad('Reverse Engineer:', [['l', 'Logical Order'], ['p', 'Physical Order']], { k: 'co.re' })]],
    ['Reverse Engineer', [oRad('', [['both', 'Logical and Physical Models'], ['log', 'Logical Model Only']], { na: 'none', v: 'both', name: 're' })]],
    ['Default Colors & Fonts', [oBtn('Colors & Fonts Settings...', { act: 'fonts', tip: "Opens the colours and fonts of the open model (a new model starts with the built-in ones)." })]],
  ] },
  { id: 'logical', title: 'Logical', groups: [
    ['Naming Rules', [oInt('Max Entity Name Length', { k: 'lg.entLen' }), oRad('Case Shift', [['preserve', 'Preserve Case'], ['lower', 'Lower Case'], ['upper', 'Upper Case']], { k: 'lg.case' })]],
    ['Default Datatype', [oSel('Datatype', 'types', { k: 'lg.dtype' }), oInt('Width', { k: 'lg.width', sized: 1 }), oInt('Scale', { k: 'lg.scale', sized: 2 }), oRad('Null', [['yes', 'Yes'], ['no', 'No']], { k: 'lg.null', offFor: OPTS.NULL_OFF })]],
    ['Main Model Display', [oBtn('Background Color', { na: 'none' }), oSel('Zoom Level', [['100', '100']], { na: 'none', v: '100' })]],
    ['PK Indexes', [oRad('', [['man', 'Manual Sequence'], ['auto', 'Automatic Sequence']], { na: 'fixed', v: 'auto', name: 'pki' })]],
    ['Miscellaneous', [oTxt('Auto Rolename Prefix', { k: 'lg.prefix' }), oRad('FK Column Definition/Note', [['none', 'None'], ['partial', 'Partial']], { k: 'lg.fkNote' })]],
    ['Notation', [oRad('', NOTATION4, { k: 'lg.notation' })]],
  ] },
  { id: 'physical', title: 'Physical', groups: [
    ['Naming Rules', [oInt('Max Table Name Length', { na: 'fixed', v: 255 }), oChk('Ignore Maximum Length', { na: 'none', v: false })]],
    ['Default Datatype', [oSel('Datatype', [['CHAR', 'CHAR']], { na: 'none', v: 'CHAR' }), oInt('Width', { na: 'none', v: 10 }), oInt('Scale', { na: 'none', v: 0 }), oRad('Null', [['yes', 'Yes'], ['no', 'No']], { na: 'none', v: 'yes', name: 'pnull' })]],
    ['Main Model Display', [oBtn('Background Color', { na: 'none' })]],
    ['Auto PK Options', [oRad('Apply cluster option to new primary key indexes', [['yes', 'Yes'], ['no', 'No']], { na: 'none', v: 'yes', name: 'apk' })]],
    ['Default Database', [oSel('', 'targets', { k: 'ph.target' })]],
    ['Miscellaneous', [oTxt('Auto Rolename Prefix', { na: 'oneset', v: '' }), oRad('FK Column Definition/Note', [['none', 'None'], ['partial', 'Partial']], { na: 'oneset', v: 'partial', name: 'pfk' })]],
    ['Notation', [oRad('', NOTATION4, { na: 'oneset', v: 'ie', name: 'pnot' })]],
  ] },
  { id: 'names', title: 'Name Handling', groups: [
    ['Logical Name Handling Options', [oRad('Entity and Table', SYNC3, { k: 'nh.ent' }), oRad('Attribute and Column', SYNC3, { k: 'nh.attr' })]],
    ['Physical Name Handling Options', [oRad('Table and Entity', SYNC3, { k: 'nh.pent' }), oRad('Column and Attribute', SYNC3, { k: 'nh.pattr' }), oChk('Enable Logical Name Editing', { k: 'nh.logicalEdit' })]],
    ['Attribute Name Editing Options', [oChk('Allow unification when editing names', { k: 'nh.unify' })]],
    ['In-Editor Naming Standards', [oChk('Enable automatic name translation', { k: 'nh.autoTranslate' }), oChk('Use entity/table naming convention for children', { k: 'nh.childNst', needs: 'nh.autoTranslate' })]],
  ] },
  { id: 'display', title: 'Display', groups: [
    ['Model Display', [oChk('Shadow', { live: 'shadow' }), oChk('Page Boundaries', { na: 'none', v: false }), oChk('Turn on Grid And Snap', { live: 'grid' }), oChk('Cardinality', { live: 'rcard' }), oChk('Verb Phrases', { live: 'verbs' }), oChk('Rolename Notation', { live: 'rfull' }),
      oSel('Line Drawing', [['orthogonal', 'Elbowed Lines'], ['straight', 'Straight Lines']], { k: 'dp.lines', tip: 'The line style of NEW models.' }), oChk('Roll Up Contained Objects', { live: 'rcont' })]],
    ['Entity Display Settings', [oSel('Display Mode', 'modes', { live: 'mode' }), oChk('Datatype', { live: 'types' }), oChk('Domain', { live: 'dom' }), oChk('Null Option', { live: 'nul' }), oChk('Alternate Key', { live: 'akt' }), oChk('Owner', { na: 'none', v: false }), oChk('Inversion Entry', { live: 'iet' }), oChk('Attribute Bitmap', { live: 'bmp' })]],
    ['View Display Settings', [oSel('Display Mode', [['a', 'Attribute']], { na: 'none', v: 'a' }), oChk('Owner', { na: 'none', v: false }), oChk('Parent Name', { na: 'none', v: false })]],
    ['Schema Object Display Settings', [oSel('Display Mode', [['s', 'Schema Object']], { na: 'none', v: 's' })]],
    ['Image Export Settings', [oChk('Export model and object background color', { na: 'fixed', v: true }), oChk('Use legacy image export', { na: 'none', v: false })]],
  ] },
  { id: 'dirs', title: 'Directories', groups: [
    ['Folders', [oDir('Models', { k: 'dir.models', tip: 'Where Open and Save start when there is no last used folder.' }), oDir('Database Scripts', { k: 'dir.scripts', tip: 'Where Export SQL starts.' }), oDir('Reports', { k: 'dir.reports', tip: 'The report folders are made inside this folder.' }),
      oDir('Automation Scripts', { na: 'none', v: '' }), oDir('Quick Launch', { k: 'dir.quicklaunch', tip: 'Where the Quick Launch file dialogs start.' }), oDir('Datatype Mapping', { na: 'none', v: '' }), oDir('RDF Export', { na: 'none', v: '' }), oChk('Use last used directory as default directory', { k: 'dir.useLast' })]],
  ] },
  { id: 'tools', title: 'Tools', groups: [
    ['Outside tools', [oDir('SQL Client Path', { na: 'tools', v: '' }), oDir('Command-line SQL Path', { na: 'tools', v: '' }), oDir('Startup Directory', { na: 'tools', v: '' })]],
    ['Import Bridge Options', [oChk('Enable real-time logging in the Import Bridge', { na: 'none', v: true })]],
  ] },
  { id: 'diagram', title: 'Diagram', groups: [
    ['Help Options', [oSel('Entity', [['a', 'Attribute Info.']], { na: 'none', v: 'a' }), oSel('Schema Object', [['n', 'None']], { na: 'none', v: 'n' }), oInt('Loiter Time', { na: 'none', v: 2 }), oBtn('Background Color', { na: 'none' })]],
    ['In Place Editing', [oChk('Allow set data types dialog', { na: 'none', v: true })]],
    ['Layout Options', [oChk('Display Partial Layout Warning', { k: 'dg.partialWarn' })]],
    ['Editor Options', [oChk('Use Popout Attribute/Column Editor', { na: 'none', v: false }), oChk('Use Limited Submodel Editor', { na: 'none', v: false }), oChk('Enable Spell Check', { na: 'none', v: true })]],
    ['Explorer Tree Font', [oBtn('Set Font', { na: 'none' })]],
  ] },
  { id: 'view', title: 'View', groups: [
    ['View', [oChk('Same background color for all views', { na: 'none', v: false }), oChk('Hide Invalid Bitmap', { na: 'none', v: false }), oChk('Reverse-Engineer/Import Invalid Views', { na: 'none', v: true }), oChk('Use "Create or Replace" or "Replace" for new Views when supported', { na: 'none', v: false }), oChk("Don't look for missing derived table columns", { na: 'none', v: false })]],
    ['View Column Propagation', [oRad('', [['nk', 'Propagate nonkeys only'], ['all', 'Propagate all columns'], ['none', "Don't propagate any columns"]], { na: 'none', v: 'nk', name: 'vcp' }), oRad("Propagate new columns to that view's child views", [['yes', 'Yes'], ['no', 'No']], { na: 'none', v: 'yes', name: 'vcc' })]],
    ['Duplicate View Column Name Resolution', [oRad('', [['prompt', 'Prompt'], ['no', "Don't propagate"], ['fix', 'Attach prefix and/or suffix']], { na: 'none', v: 'prompt', name: 'vdup' }), oChk('Prefix', { na: 'none', v: true }), oChk('Suffix', { na: 'none', v: false })]],
    ['SQL Validation', [oChk('Display SQL Validation Dialog', { na: 'none', v: true })]],
    ['Column Sorting', [oChk('Alphabetical Order', { na: 'none', v: false })]],
  ] },
  { id: 'schema', title: 'Schema Objects', groups: [
    ['Triggers', [oChk('Show triggers', { na: 'fixed', v: true }), oNote('Actions a new relationship starts with:'),
      oSel('Parent Insert', [['', 'None']], { na: 'fixed', v: '' }), oSel('Parent Update', RI_P, { k: 'sc.pu' }), oSel('Parent Delete', RI_P, { k: 'sc.pd' }),
      oSel('Child Insert', RI_C, { k: 'sc.ci' }), oSel('Child Update', RI_C, { k: 'sc.cu' }), oSel('Child Delete', [['', 'None']], { na: 'fixed', v: '' }),
      oChk('Apply default (system) triggers to tables when relationships are created', { na: 'none', v: false }), oChk('Hide Invalid Schema Object Bitmap', { na: 'none', v: false })]],
  ] },
  { id: 'types', title: 'Object Types', groups: [
    ['Build Database Script', [oNote('The object types ticked when a new model is generated to a database:'), oChk('All Object Types', { na: 'none', v: false }), oChk('Validation Rules', { k: 'obj.rules' }), oChk('Default Values', { k: 'obj.defaults' }), oChk('Default Table Stored Procedures', { na: 'none', v: false }), oChk('User-Defined Datatypes', { k: 'obj.udts' }), oChk('Defined Stored Procedures', { na: 'none', v: false })]],
  ] },
  { id: 'objnames', title: 'Object Names', groups: [
    ['System generated database objects', [oNote('Names for system generated triggers and procedures.'),
      ...[['Update Trigger', 'UpdTrig'], ['Insert Trigger', 'InsTrig'], ['Delete Trigger', 'DelTrig'], ['Insert Procedure', 'InsProc'], ['Update Procedure', 'UpdProc'], ['Delete Procedure', 'DelProc'], ['Select Procedure', 'SelProc']]
        .flatMap(([l, v], i) => [oTxt(l, { na: 'none', v }), oRad('', [['pre', 'Prefix'], ['suf', 'Suffix']], { na: 'none', v: 'suf', name: 'on' + i })])]],
  ] },
  { id: 'auto', title: 'Automation Options', groups: [
    ['Automation Interface Options', [oChk('Create Handlers', { na: 'none', v: false }), oChk('Update Handlers', { na: 'none', v: false }), oChk('Delete Handlers', { na: 'none', v: false })]],
  ] },
  { id: 'dict', title: 'Data Dictionary', groups: [
    ['Data Dictionary Object Name Display', [oChk('Show data dictionary name when displaying dictionary objects', { k: 'dd.show' }), oRad('', [['dn', 'Display as <dictionary_name>.<object_name>'], ['no', 'Display as <object_name>.<dictionary_name>']], { k: 'dd.fmt', needs: 'dd.show', name: 'ddn' })]],
    ['Domain Drag and Drop', [oRad('Within Data Dictionary', [['w', 'Display warning message'], ['n', "Don't display warning message"], ['d', 'Disallow drag and drop']], { k: 'dd.drag' }), oChk("Migrate domain custom property bindings during drag 'n' drop", { k: 'dd.migrate' })]],
    ['Attribute/Column Definition Updating', [oRad('', [['a', 'Allow Updating'], ['d', 'Disallow Updating'], ['x', 'Allow updating on an attribute-by-attribute basis']], { k: 'dd.defn', name: 'ddu' })]],
  ] },
  { id: 'comments', title: 'Comments', groups: [
    ['Comment Notification', [oChk('Show Comment Notifications', { na: 'none', v: false }), oInt('Days (0 shows any comment)', { na: 'none', v: 0 })]],
  ] },
  { id: 'where', title: 'Find Usages', groups: [
    ['Double-click action', [oRad('', [['map', 'Edit Mapping'], ['go', 'Switch To']], { na: 'none', v: 'map', name: 'wu' })]],
  ] },
  { id: 'erx', title: 'ERX File Import', groups: [
    ['ERX File Import Options', [oChk('Import Views', { na: 'none', v: true }), oChk('Validate Views', { na: 'none', v: true }), oChk('Import Stored Procedures', { na: 'none', v: true }), oChk('Validate Stored Procedures', { na: 'none', v: true }), oRad('Column Order', [['l', 'Logical'], ['p', 'Physical']], { na: 'none', v: 'l', name: 'erxo' }), oChk('Import Foreign Key Indexes', { na: 'none', v: true }), oChk('Use Logical Index Names when Physical Index Names are not defined', { na: 'none', v: false })]],
  ] },
  { id: 'undo', title: 'Undo', groups: [] },
];

let optD = null, optPage = 'app', optSkipBlur = false;
const optEsc = s => esc(String(s));
// ---- load and save (the user's options.json, through main.js)
async function optsLoad() { try { OPTS.cur = OPTS.clean(await api.optionsGet()); } catch { OPTS.cur = OPTS.defaults(); } optsApply(false); }
// Change some options without the dialog (the "Do not display this dialog again" ticks); a refusal is shown and nothing changes.
async function optsSet(part) {
  const next = { ...OPTS.cur, ...part }, r = await api.optionsSet(next);
  if (r && r.error) toast(r.error); else if (r) { OPTS.cur = OPTS.clean(r); }
}
// What the current options change in the running application.
let optTimer = null;
function optsApply(retitle = true) {
  const cap = OPTS.cur['undo.max'];
  while (hist.length > cap + 1) { if (hi > 0) { hist.shift(); hi--; } else hist.pop(); } // a lower limit drops the oldest steps (or the redo steps when nothing older is left)
  clearInterval(optTimer); optTimer = OPTS.cur['app.autoSave'] ? setInterval(optsAutoSave, OPTS.cur['app.autoSaveMin'] * 60000) : null;
  if (retitle) title();
}
async function optsAutoSave() { if (OPTS.cur['app.autoSave'] && dirty && cur && !repo) await doSave(false); } // a model with a file only: no dialog is ever opened from here
// ---- the live state the dialog shows and applies
const optLive = () => {
  const mode = Object.keys(MODE_SET).find(m => MODE_SET[m].detail === DISP.detail && MODE_SET[m].pdetail === DISP.pdetail) || 'custom';
  return { statusBar: !$('status').hidden, shadow: DISP.shadow, grid: DISP.grid, rcard: DISP.rcard, verbs: DISP.verbs, rfull: DISP.rfull, rcont: DISP.rcont, types: DISP.types, dom: DISP.dom, nul: DISP.nul, akt: DISP.akt, iet: DISP.iet, bmp: DISP.bmp, mode };
};
const OPT_DISP_KEYS = ['shadow', 'grid', 'rcard', 'verbs', 'rfull', 'rcont', 'types', 'dom', 'nul', 'akt', 'iet', 'bmp'];
function optLiveApply(before, now) {
  if (now.statusBar !== before.statusBar) CMDS.toggleStatus();
  const ch = {}; for (const k of OPT_DISP_KEYS) if (now[k] !== before[k]) ch[k] = now[k];
  if (now.mode !== before.mode && MODE_SET[now.mode]) Object.assign(ch, MODE_SET[now.mode]);
  if (Object.keys(ch).length) { dispRemember({ ...DISP, ...ch }); draw(); }
}
// ---- the dialog
const optNullOff = c => !!c.offFor && c.offFor.includes(optD['lg.dtype']); // BIT, COUNTER and SERIAL grey the Null radios, which read No (BIT also has no Width or Scale)
const optVal = c => (optNullOff(c) ? 'no' : c.k ? optD[c.k] : c.live ? optD.live[c.live] : c.v);
const optOn = c => !c.na && !optNullOff(c) && (!c.needs || optD[c.needs]) && (!c.sized || (c.sized === 1 ? OPTS.SIZED : OPTS.SCALED).includes(optD['lg.dtype']));
const optAttrs = c => `${c.k ? `data-k="${c.k}"` : c.live ? `data-live="${c.live}"` : ''} ${optOn(c) ? '' : 'disabled'}`;
function optControl(c, gi, ci) {
  const tip = c.na ? OPT_NA[c.na] : c.tip || '', ti = tip ? ` title="${optEsc(tip)}"` : '', off = optOn(c) ? '' : ' off', v = optVal(c), name = `o${gi}_${ci}`;
  if (c.t === 'note') return `<p class="hint">${optEsc(c.l)}</p>`;
  if (c.t === 'chk') return `<label class="chk${off}"${ti}><input type="checkbox" ${optAttrs(c)} ${v ? 'checked' : ''}> ${optEsc(c.l)}</label>`;
  if (c.t === 'rad') return `<div class="opt-rg${off}" role="radiogroup" aria-label="${optEsc(c.l || 'Choice')}"${ti}>${c.l ? `<span class="opt-lb">${optEsc(c.l)}</span>` : ''}${c.opts.map(([ov, ol]) => `<label class="chk"><input type="radio" name="${c.name || name}" value="${optEsc(ov)}" ${optAttrs(c)} ${ov === v ? 'checked' : ''}> ${optEsc(ol)}</label>`).join('')}</div>`;
  if (c.t === 'btn') return `<button type="button" ${c.act ? `data-act="${c.act}"` : ''} ${c.na ? 'disabled' : ''}${ti}>${optEsc(c.l)}</button>`;
  const opts = c.opts === 'types' ? [...LOGICAL_LIST].sort().map(x => [x, x]) : c.opts === 'targets' ? TARGETS.map(x => [x, x]) : c.opts === 'modes' ? (v === 'custom' ? [['custom', '(set in Arrange > Display Options)'], ...DISP_MODES] : DISP_MODES) : c.opts;
  const box = c.t === 'sel' ? `<select ${optAttrs(c)} aria-label="${optEsc(c.l || 'Choice')}">${opts.map(([ov, ol]) => `<option value="${optEsc(ov)}" ${ov === v ? 'selected' : ''} ${ov === 'custom' ? 'disabled' : ''}>${optEsc(ol)}</option>`).join('')}</select>`
    : `<input type="text" ${c.t === 'int' ? 'inputmode="numeric"' : ''} ${optAttrs(c)} value="${optEsc(v)}" maxlength="${c.t === 'int' ? 6 : c.t === 'dir' ? 1024 : 128}" aria-label="${optEsc(c.l)}">${c.t === 'dir' ? `<button type="button" data-act="pick" data-for="${c.k || ''}" ${optOn(c) ? '' : 'disabled'} aria-label="${OPT_TEXT.folder}" title="${OPT_TEXT.folder}">…</button>` : ''}`;
  return `<label class="opt-f${off}"${ti}><span class="opt-lb">${optEsc(c.l)}</span>${box}</label>`;
}
function optUndoPage() {
  const rows = OPT_UNDO.map(([l, k]) => `<label class="chk${k ? '' : ' off'}"${k ? '' : ` title="${OPT_NA.nowarn}"`}><input type="checkbox" ${k ? `data-k="${k}"` : 'disabled'} ${k ? (optD[k] ? 'checked' : '') : 'checked'}> Show Undo Warning For ${optEsc(l)}</label>`).join('');
  return `<div class="opt-undo"><div class="opt-list" role="group" aria-label="Undo warnings">${rows}</div><div class="opt-side"><button type="button" data-act="all">${OPT_TEXT.selectAll}</button><button type="button" data-act="none">${OPT_TEXT.deselectAll}</button></div></div>
    <label class="opt-f"><span class="opt-lb">Maximum number of undo</span><input type="text" inputmode="numeric" data-k="undo.max" value="${optEsc(optD['undo.max'])}" maxlength="6" aria-label="Maximum number of undo" style="width:5em"></label>
    <p class="hint" style="white-space:pre-wrap">Enter a number from 0 to 64. 0 turns Undo off.</p>`;
}
function optRender() {
  const d = $('opt'), P = PAGES.find(p => p.id === optPage);
  d.querySelector('#opt-cat').value = optPage;
  d.querySelector('#opt-nav').innerHTML = PAGES.map(p => `<button type="button" role="tab" data-page="${p.id}" aria-selected="${p.id === optPage}" class="${p.id === optPage ? 'on' : ''}">${optEsc(p.title)}</button>`).join('');
  d.querySelector('#opt-page').innerHTML = P.id === 'undo' ? optUndoPage() : P.groups.map(([lg, cs], gi) => `<fieldset><legend>${optEsc(lg)}</legend>${cs.map((c, ci) => optControl(c, gi, ci)).join('')}</fieldset>`).join('');
}
function optEnsure() {
  if ($('opt')) return;
  const d = g4Dialog('opt', OPT_TEXT.title); d.classList.add('opt');
  d.querySelector('.g4-body').innerHTML = `<div class="opt-top"><select id="opt-cat" aria-label="Page">${PAGES.map(p => `<option value="${p.id}">${optEsc(p.title)}</option>`).join('')}</select></div><div class="opt-main"><div id="opt-page" role="tabpanel"></div><div id="opt-nav" role="tablist" aria-orientation="vertical" aria-label="Pages"></div></div>`;
  d.querySelector('menu').innerHTML = `<button type="button" id="opt-ok">${OPT_TEXT.ok}</button><button type="button" id="opt-cancel">${OPT_TEXT.cancel}</button><button type="button" id="opt-help">${OPT_TEXT.help}</button>`;
  const s = document.createElement('style');
  s.textContent = 'dialog.opt{width:min(880px,94vw)}dialog.opt .g4-body{height:min(460px,68vh)}dialog.opt .opt-main{display:flex;gap:12px}dialog.opt #opt-page{flex:1;min-width:0;display:flex;flex-wrap:wrap;gap:4px 10px;align-content:flex-start}dialog.opt #opt-page fieldset{flex:1 1 260px}'
    + 'dialog.opt #opt-nav{display:flex;flex-direction:column;gap:2px;width:11em;flex:none}dialog.opt #opt-nav button.on{font-weight:600;border-color:var(--accent,#345)}dialog.opt .opt-top{margin-bottom:8px}dialog.opt .opt-top select{width:14em}'
    + 'dialog.opt .off,dialog.opt .opt-f.off{opacity:.6}dialog.opt .opt-f{display:flex;gap:8px;align-items:center}dialog.opt .opt-f input[type=text],dialog.opt .opt-f select{flex:1;margin:0}dialog.opt .opt-lb{min-width:9em;font-weight:400}dialog.opt .opt-rg{margin:4px 0}'
    + 'dialog.opt .opt-undo{display:flex;gap:10px}dialog.opt .opt-list{flex:1;max-height:15em;overflow:auto;border:1px solid #c9cdd6;padding:4px}dialog.opt .opt-side{display:flex;flex-direction:column;gap:6px}';
  document.head.appendChild(s);
  const go = id => { if (!optCommitVisible()) { $('opt-cat').value = optPage; return; } optPage = id; optRender(); }; // the page list and the combo move together
  d.addEventListener('click', async ev => {
    const t = ev.target.closest('button'); if (!t || !d.contains(t)) return;
    if (t.dataset.page) return go(t.dataset.page);
    if (t.dataset.act === 'fonts') return openFonts();
    if (t.dataset.act === 'all' || t.dataset.act === 'none') { for (const [, k] of OPT_UNDO) if (k) optD[k] = t.dataset.act === 'all'; return optRender(); }
    if (t.dataset.act === 'pick') { const r = await api.reportPickDir(); if (r && r.dir) { optD[t.dataset.for] = r.dir; optRender(); } return; }
  });
  d.addEventListener('change', ev => {
    const t = ev.target;
    if (t.id === 'opt-cat') return go(t.value);
    if (!t.closest('#opt-page')) return;
    if (t.dataset.k) {
      const k = t.dataset.k;
      if (t.type === 'checkbox') optD[k] = t.checked; else if (t.type === 'radio') { if (t.checked) optD[k] = t.value; } else if (t.tagName === 'SELECT') optD[k] = t.value; else return optCommit(t);
      if (k === 'lg.dtype' && OPTS.NULL_OFF.includes(optD[k])) optD['lg.null'] = 'no'; // (the stored default is No)
      if (k === 'app.autoSave' || k === 'nh.autoTranslate' || k === 'lg.dtype' || k === 'dd.show') optRender();
    } else if (t.dataset.live) { const k = t.dataset.live; optD.live[k] = t.type === 'checkbox' ? t.checked : t.value; }
  });
  $('opt-cancel').addEventListener('click', () => d.close());
  const help = () => openDialogHelp('options');
  $('opt-help').addEventListener('click', help);
  d.addEventListener('keydown', ev => {
    if (ev.key === 'F1' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && !ev.metaKey) { ev.preventDefault(); ev.stopPropagation(); help(); }
  });
  $('opt-ok').addEventListener('click', optOk);
}
// A typed value (number, folder, prefix) is checked when the box is left. A bad value goes back to the last good one.
function optCommit(t) {
  const k = t.dataset.k, err = $('opt').querySelector('p.chk-error'); err.textContent = '';
  const num = typeof OPTS.defaults()[k] === 'number', bad = num ? OPTS.intProblem(k, t.value) : null;
  if (bad) { t.value = optD[k]; optMessage(bad, t); return false; }
  const v = num ? Number(t.value.trim()) : t.value.trim();
  if (!OPTS.good(k, v)) { err.textContent = k.startsWith('dir.') ? OPT_TEXT.badPath : OPT_TEXT.badText; t.value = optD[k]; return false; }
  optD[k] = v; return true;
}
const optCommitVisible = () => { for (const t of $('opt').querySelectorAll('#opt-page input[type=text][data-k]:not(:disabled)')) if (!optCommit(t)) return false; return true; };
// The small message box (icon, text, OK) shown for a bad number.
function optMessage(m, back) {
  let d = $('opt-msg');
  if (!d) { d = document.createElement('dialog'); d.id = 'opt-msg'; d.setAttribute('role', 'alertdialog'); d.innerHTML = '<p><span class="opt-ic" aria-hidden="true"></span> <span class="opt-tx"></span></p><menu><button type="button" id="opt-msg-ok">OK</button></menu>'; document.body.appendChild(d); $('opt-msg-ok').addEventListener('click', () => d.close()); }
  d.querySelector('.opt-ic').textContent = m.icon === 'error' ? '✖' : '⚠'; d.querySelector('.opt-ic').dataset.icon = m.icon; d.querySelector('.opt-tx').textContent = m.msg;
  d.onclose = () => { if (back) back.focus(); }; d.showModal(); $('opt-msg-ok').focus();
}
async function optOk() {
  if (window.aiDraftBlocks?.() || !optCommitVisible()) return false; // an unsaved Model Personality draft keeps Options open
  const draft = optD, { live, ...values } = draft, r = await api.optionsSet(values).catch(() => null), dialog = $('opt');
  if (draft !== optD || !dialog.open) return false;
  if (!r || r.error) { dialog.querySelector('p.chk-error').textContent = OPT_TEXT.cantSave + ((r && r.error) || ''); return false; }
  const before = optLive0; OPTS.cur = OPTS.clean(r); optsApply(); optLiveApply(before, live); $('opt').close(); draw();
  return true;
}
let optLive0 = null;
CMDS.options = () => {
  optEnsure(); optD = { ...OPTS.cur, live: optLive() }; optLive0 = { ...optD.live }; $('opt').querySelector('p.chk-error').textContent = ''; optRender(); $('opt').showModal();
};
