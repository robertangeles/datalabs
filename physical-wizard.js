// Generate Physical Model wizard: 1 name, type, platform, validation, Quick Launch; 2 the objects and the options of
// the Tables tab; 3 naming conventions; 4 global default storage; 5 general options. Finish materializes a new INDEPENDENT physical model (physical-generate.js) and makes it the active one.
// A page script loaded after app.js: it shares M, tgt, toast, api, ask, commit ... Every user-visible label of the wizard is in PW_T / PW_TIP below, so a rename pass changes one place.
// Creating a physical model IS one undo step, so the first message says so (and has no "do not display again" box).
// A blank name is refused on Finish. Disabled: Dimensional, Create as Tables with Exceptions,
// Create tables without relationship, the Business Data Object / Users / Roles tabs, Select External ..., the Indexes naming tab, the Oracle datatype defaults and the other storage fields of page 4.
const PW_T = {
  title: 'Generate Physical Model', confirm: 'Generate a new physical model? It becomes the active physical model and is independent of the logical model from the start. Edit > Undo (Ctrl+Z) removes it again.', yes: 'Proceed', no: 'Cancel',
  p1: 'Create a physical model from the logical model.', name: 'What is the name of the physical model?', type: 'What kind of physical model is this?', relational: 'Relational', dimensional: 'Dimensional', platform: 'What is the target database platform?',
  validate: 'Check the model after it is made?', noValidate: 'Do not validate', doValidate: 'Validate after generating Physical Model',
  p2: 'Choose the entities and views to include, and set their options.', tabs: ['Entity Group', 'Tables', 'Views', 'Users', 'Roles'], selAll: 'Select All', unselAll: 'Unselect All',
  pkIdx: 'PK Index Options', clustered: 'Clustered', genIdx: 'Generate Physical Indexes for', ak: 'Alternate Keys', ie: 'Inversion Entries', fk: 'Foreign Keys',
  extFk: 'What should happen to foreign keys from entities that are left out?', delAttr: 'Delete Attributes', native: 'Make Native', tbl: 'How are entities turned into tables?', allTables: 'Create All as Tables', unlessTables: 'Create as Tables with Exceptions',
  sub: 'How should subtype relationships become tables?', subId: 'Identifying Relationship', subInh: 'Inheritance Relationship',
  p3: 'Set the naming rules for the new physical model.', nst: 'Naming Standards', none: '[none]', external: 'Select External ...', p3tabs: ['Tables', 'Views', 'Indexes', 'General Options'],
  prefix: 'Prefix for all names', suffix: 'Suffix for all names', owner: 'Ownership Handling:', retain: 'Retain current owner names', apply: 'Apply new owner name globally:', noOwner: 'Do not include owner',
  spaces: 'How should spaces in names be handled?', preserveSp: 'Preserve spaces', removeSp: 'Remove spaces', underSp: 'Replace with underscores _',
  casing: 'How should the case of names change?', preserveCase: 'Preserve case', lower: 'Convert to lower case', upper: 'Convert to upper case',
  invalid: 'How should invalid SQL characters in names be handled?', preserveInv: 'Preserve invalid character', underInv: 'Replace with underscores',
  p4: 'Default storage for all tables and indexes.', p4tabs: ['Tables', 'Indexes'], storage: 'Storage',
  p5: 'General options for the new physical model.', nm: 'How should non-specific (many-to-many) relationships be handled?', assoc: 'Create associative entity', noRel: 'Create tables without relationship',
  artifacts: 'Bring these into the physical model:', submodels: 'Include Submodels', textBlocks: 'Include Text Blocks', shapes: 'Include Drawing Shapes', mapping: 'Datatype mapping for the physical model:',
  ql: 'Wizard Quick Launch', qlUse: 'Use File-Based Quick Launch Settings', qlSel: 'Select Settings File', qlNone: 'None', qlUseBtn: 'Use Settings', qlGo: 'Go!', qlSettings: 'Settings Only', qlObjects: 'Settings and Objects',
  qlOpts: 'Wizard Quick Launch Options', qlSave: 'Save As ...', qlRename: 'Rename', qlDelete: 'Delete',
  cancel: 'Cancel', help: 'Help', back: 'Back', next: 'Next', finish: 'Finish',
};
const PW_TIP = {
  dim: 'Not available: Dimensional models are not built in this version.', unless: 'Not available: this needs nested objects, which are not generated.',
  noRel: 'Not available: this option is not built in this version.', tab: 'Not available yet: nothing in this model feeds this tab.', ext: 'Not available: naming standards come from the Naming Conventions of this model.',
  idx: 'Index names are not changed by naming conventions here.', clu: 'A clustered primary key is a SQL Server option.', inh: 'PostgreSQL only.', idxStore: 'Indexes have no storage setting yet.', noStore: 'This platform has no table storage setting here.',
  file: 'Quick Launch settings are kept in this browser profile.', gen: 'not yet generated', map: 'The system datatype mappings of this platform; edit one under Govern > Datatype Mapping Editor.',
};
let pw = null;
const pwL = () => rootOf(M); // the LOGICAL model: the wizard reads it even while an independent physical model is on screen
// The platform lists (platforms.js): a family and its versions; a family that is not generated yet is listed but cannot be chosen. pw.platform is the family's id (the SQL dialects keep their own names).
const pwDefVer = f => (f.versions.find(v => v.def) || f.versions[0]).name;
const pwFamOpts = (cur, wizard) => PLAT.families({ wizard }).map(f => `<option value="${esc(f.id)}" ${f.id === cur ? 'selected' : ''} ${f.gen ? '' : `disabled title="${esc(f.why || PW_TIP.gen)}"`}>${esc(f.name)}</option>`).join('');
// Page 1 lists every platform VERSION in one combo (value: family id, a tab, the version's name); a family that is not generated yet is listed but cannot be chosen.
const pwPlatOpts = () => PLAT.families({ wizard: true }).flatMap(f => f.versions.map(v => `<option value="${esc(f.id)}\t${esc(v.name)}" ${f.id === pw.platform && v.name === pwVerName() ? 'selected' : ''} ${f.gen ? '' : `disabled title="${esc(f.why || PW_TIP.gen)}"`}>${esc(v.name)}</option>`)).join('');
const pwVerOpts = (fam, cur) => PLAT.family(fam).versions.map(v => `<option value="${esc(v.name)}" ${v.name === cur ? 'selected' : ''}>${esc(v.name)}</option>`).join('');
const pwMapOpts = (fam, cur) => PLAT.family(fam).versions.map(v => `<option value="${esc(v.name)}" ${v.name === cur ? 'selected' : ''}>${esc(v.name)} (system)</option>`).join('');
const pwVerName = () => (PLAT.version(pw.platform, pw.version) || { name: pwDefVer(PLAT.family(pw.platform)) }).name;
const pwDialect = () => PLAT.family(pw.platform).dialect;
const pwDefaults = () => ({ ...PGEN.defaults(pwL()), page: 1, tab: 'tables', p3tab: 'tables', p4tab: 'tables' });
const pwTsLabel = () => (pwDialect() === 'sqlserver' ? 'Filegroup' : 'Table Space'); // the platform's own word for where a table is kept (its Storage tab)
const pwHasTs = () => !['databricks', 'snowflake', 'sqlite'].includes(pwDialect());
// ---- Quick Launch: named settings kept in this app's local storage. An entry: {n name, o the options except the name and the selection, t / v the names of the ticked tables and views}.
const pwqOptions = () => { const { name, entities, views, page, tab, p3tab, p4tab, ...o } = pw; return o; };
function pwqApply({ settings: o, objects: ob }, withObjects) { // -> an error text, or nothing
  const L = pwL(), keep = { ...PGEN.defaults(L), ...pwqOptions() }, d = PGEN.defaults(L), names = a => (Array.isArray(a) && a.every(x => typeof x === 'string') ? a : []);
  for (const k of Object.keys(d)) if (k !== 'name' && k !== 'entities' && k !== 'views' && Object.prototype.hasOwnProperty.call(o, k) && typeof o[k] === typeof d[k]) keep[k] = o[k];
  try { PGEN.check(L, { ...keep, name: 'x', entities: [], views: [] }); } catch (e) { return 'Those settings do not fit this model: ' + e.message; }
  Object.assign(pw, keep);
  if (withObjects) { const t = names(ob.t), v = names(ob.v); pw.entities = L.e.filter(e => t.includes(e.n)).map(e => e.id); pw.views = (L.views || []).filter(x => v.includes(x.n)).map(x => x.id); }
}
const pwq = QLUI.make('physical', { objects: true, useLabel: PW_T.qlUse, selLabel: PW_T.qlSel, boxLabel: PW_T.ql, err: m => { $('pw-err').textContent = m; }, rerender: () => { const e = $('pw-err').textContent; pwRender(); $('pw-err').textContent = e; },
  collect: () => (pwSave(), { settings: pwqOptions(), objects: { t: pwL().e.filter(e => pw.entities.includes(e.id)).map(e => e.n), v: (pwL().views || []).filter(v => pw.views.includes(v.id)).map(v => v.n) } }), apply: pwqApply, go: () => { pw.page = 5; } });
// ---- pages
const pwRadio = (name, key, items, dis = {}) => items.map(([v, label]) => `<label class="chk ${dis[v] ? 'off' : ''}" ${dis[v] ? `title="${esc(dis[v])}"` : ''}><input type="radio" name="pw-${name}" data-pk="${key}" value="${v}" ${pw[key] === v ? 'checked' : ''} ${dis[v] ? 'disabled' : ''}> ${esc(label)}</label>`).join('');
const pwCheck = (key, label, dis) => `<label class="chk ${dis ? 'off' : ''}" ${dis ? `title="${esc(dis)}"` : ''}><input type="checkbox" data-pk="${key}" ${pw[key] ? 'checked' : ''} ${dis ? 'disabled' : ''}> ${esc(label)}</label>`;
const pwTabs = (names, on, attr, dis = []) => `<div class="ee-tabs" role="tablist">${names.map((n, i) => `<button type="button" role="tab" data-${attr}="${i}" aria-selected="${i === on}" class="${i === on ? 'on' : ''}" ${dis.includes(i) ? `disabled title="${esc(PW_TIP.tab)}"` : ''}>${esc(n)}</button>`).join('')}</div>`;
function pwObjects(list, key, label) { // a checklist of entities or views
  return `<div class="gd-list"><div><button type="button" data-pa="all-${key}">${PW_T.selAll}</button> <button type="button" data-pa="none-${key}">${PW_T.unselAll}</button></div>${list.map(x => `<label class="chk"><input type="checkbox" data-po="${key}" value="${esc(x.id)}" ${pw[key].includes(x.id) ? 'checked' : ''}> ${esc(label(x))}</label>`).join('') || `<p class="hint">The logical model has no ${key === 'entities' ? 'entities' : 'views'}.</p>`}</div>`;
}
function pwPage() {
  const d = pw.page;
  if (d === 1) {
    return `<h4>${PW_T.p1}</h4><label>${PW_T.name} <input id="pw-name" data-pk="name" maxlength="60" value="${esc(pw.name)}" autocomplete="off"></label>
      <h4>${PW_T.type}</h4>${pwRadio('type', 'type', [['relational', PW_T.relational]])}<label class="chk off" title="${esc(PW_TIP.dim)}"><input type="radio" name="pw-type" disabled> ${PW_T.dimensional}</label>
      <label>${PW_T.platform} <select id="pw-platform" data-pk="platver">${pwPlatOpts()}</select></label>
      <h4>${PW_T.validate}</h4>${pwRadio('validate', 'validate', [[false, PW_T.noValidate], [true, PW_T.doValidate]])}${pwq.page1()}`;
  }
  if (d === 2) {
    const names = PW_T.tabs, on = pw.tab === 'views' ? 2 : 1, tabs = pwTabs(names, on, 'pt', [0, 3, 4]);
    if (on === 2) return `<h4>${PW_T.p2}</h4>${tabs}<div class="gd-cols">${pwObjects(pwL().views || [], 'views', v => v.n)}<div class="gd-opts"></div></div>`;
    const sqlsrv = pwDialect() === 'sqlserver', pg = pwDialect() === 'postgres' && !(PLAT.family(pw.platform).flags || {}).noInherit;
    const right = `<h4>${PW_T.pkIdx}</h4>${pwCheck('pkClustered', PW_T.clustered, sqlsrv ? '' : PW_TIP.clu)}
      <h4>${PW_T.genIdx}</h4>${pwCheck('akIdx', PW_T.ak)}${pwCheck('ieIdx', PW_T.ie)}${pwCheck('fkIdx', PW_T.fk)}
      <h4>${PW_T.extFk}</h4>${pwRadio('ext', 'extFk', [['delete', PW_T.delAttr], ['native', PW_T.native]])}
      <h4>${PW_T.tbl}</h4>${pwRadio('tbl', 'tables', [['all', PW_T.allTables]])}<label class="chk off" title="${esc(PW_TIP.unless)}"><input type="radio" name="pw-tbl" disabled> ${PW_T.unlessTables}</label>
      ${pg ? `<h4>${PW_T.sub}</h4>${pwRadio('sub', 'subtypes', [['identifying', PW_T.subId], ['inheritance', PW_T.subInh]])}` : ''}`;
    return `<h4>${PW_T.p2}</h4>${tabs}<div class="gd-cols">${pwObjects(pwL().e, 'entities', e => e.n)}<div class="gd-opts">${right}</div></div>`;
  }
  if (d === 3) {
    const t = pw.p3tab, tabs = pwTabs(PW_T.p3tabs, ['tables', 'views', 'idx', 'general'].indexOf(t), 'p3', [2]);
    const nst = `<label>${PW_T.nst} <select data-pk="nst"><option value="">${PW_T.none}</option>${(M.nsts || []).map(x => `<option value="${esc(x.id)}" ${pw.nst === x.id ? 'selected' : ''}>${esc(x.n)}</option>`).join('')}</select></label> <button type="button" disabled title="${esc(PW_TIP.ext)}">${PW_T.external}</button>`;
    let body;
    if (t === 'general') body = `<h4>${PW_T.spaces}</h4>${pwRadio('sp', 'spaces', [['preserve', PW_T.preserveSp], ['remove', PW_T.removeSp], ['underscore', PW_T.underSp]])}<h4>${PW_T.casing}</h4>${pwRadio('cs', 'case', [['preserve', PW_T.preserveCase], ['lower', PW_T.lower], ['upper', PW_T.upper]])}<h4>${PW_T.invalid}</h4>${pwRadio('iv', 'invalid', [['preserve', PW_T.preserveInv], ['underscore', PW_T.underInv]])}`;
    else {
      const [pk, sk] = t === 'views' ? ['vprefix', 'vsuffix'] : ['prefix', 'suffix'];
      body = `<div class="rrow"><label>${PW_T.prefix} <input data-pk="${pk}" maxlength="60" value="${esc(pw[pk])}" autocomplete="off"></label><label>${PW_T.suffix} <input data-pk="${sk}" maxlength="60" value="${esc(pw[sk])}" autocomplete="off"></label></div>
        <h4>${PW_T.owner}</h4>${pwRadio('own', 'owner', [['retain', PW_T.retain]])}<label class="chk"><input type="radio" name="pw-own" data-pk="owner" value="apply" ${pw.owner === 'apply' ? 'checked' : ''}> ${PW_T.apply}</label> <input data-pk="ownerName" maxlength="128" value="${esc(pw.ownerName)}" ${pw.owner === 'apply' ? '' : 'disabled'} aria-label="Owner name" autocomplete="off">${pwRadio('own', 'owner', [['none', PW_T.noOwner]])}`;
    }
    return `<h4>${PW_T.p3}</h4>${nst}${tabs}<div class="gd-opts">${t === 'idx' ? '' : body}</div>`;
  }
  if (d === 4) {
    const t = pw.p4tab, tabs = pwTabs(PW_T.p4tabs, t === 'indexes' ? 1 : 0, 'p4'), ts = pwTsLabel(), live = pwHasTs() && t !== 'indexes', tip = t === 'indexes' ? PW_TIP.idxStore : pwHasTs() ? '' : PW_TIP.noStore;
    return `<h4>${PW_T.p4}</h4>${tabs}<fieldset><legend>${PW_T.storage}</legend><label ${tip ? `title="${esc(tip)}"` : ''}>${ts} <input ${live ? 'data-pk="tableSpace"' : ''} maxlength="128" value="${live ? esc(pw.tableSpace) : ''}" ${live ? '' : 'disabled'} autocomplete="off"></label></fieldset>`;
  }
  return `<h4>${PW_T.p5}</h4><h4>${PW_T.nm}</h4>${pwRadio('nm', 'nm', [['associative', PW_T.assoc]])}<label class="chk off" title="${esc(PW_TIP.noRel)}"><input type="radio" name="pw-nm" disabled> ${PW_T.noRel}</label>
    <h4>${PW_T.artifacts}</h4><div class="rrow">${pwCheck('submodels', PW_T.submodels)}${pwCheck('textBlocks', PW_T.textBlocks)}${pwCheck('shapes', PW_T.shapes)}</div>
    <h4>${PW_T.mapping}</h4><select data-pk="mapping" title="${esc(PW_TIP.map)}" aria-label="Datatype mapping">${pwMapOpts(pw.platform, pw.mapping || pwVerName())}</select>${pwq.last()}`;
}
function pwRender() {
  $('pw-body').innerHTML = pwPage(); $('pw-back').disabled = pw.page === 1; $('pw-next').disabled = pw.page === 5; $('pw-title').textContent = `${PW_T.title} - Page ${pw.page} of 5`;
}
function pwSave() { // what the page holds -> pw (the selection lists are saved as they are ticked)
  $('pw-body').querySelectorAll('[data-pk]').forEach(i => {
    if (i.dataset.pk === 'platver') { const [f, ver] = i.value.split('\t'); pw.platform = f; pw.version = ver; return; }
    const k = i.dataset.pk, v = i.type === 'checkbox' ? i.checked : i.type === 'radio' ? (i.checked ? (i.value === 'true' ? true : i.value === 'false' ? false : i.value) : undefined) : i.value;
    if (v !== undefined) pw[k] = v;
  });
}
function pwOptions() { const { page, tab, p3tab, p4tab, ...o } = pw; return o; }
async function pwFinish() {
  pwSave(); $('pw-err').textContent = '';
  try { PGEN.check(pwL(), pwOptions()); } catch (e) { $('pw-err').textContent = e.message; if (/Name the/.test(e.message)) { pw.page = 1; pwRender(); $('pw-err').textContent = e.message; } return; }
  if (!(await ask(PW_T.confirm, PW_T.yes, PW_T.no))) return;
  const r = await generatePhysicalModel(pwOptions()); // (app.js)
  if (r.error) { $('pw-err').textContent = r.error; return; }
  $('pw').close(); if (pw.validate) CMDS.checks(); // shows the model checks
  toast(`Generated the physical model ${pw.name.trim()}.`, true);
}
function openPw() {
  if (!pwL().e.length) return toast('There are no entities to generate a physical model from: add entities first.');
  pw = pwDefaults(); pwq.reset(); $('pw-err').textContent = ''; pwRender(); $('pw').showModal(); $('pw-name').focus();
}
$('pw-cancel').addEventListener('click', () => $('pw').close());
$('pw-help').addEventListener('click', () => openHelp('physical-wizard'));
$('pw-back').addEventListener('click', () => { pwSave(); pw.page -= pw.page === 5 && !pwHasTs() ? 2 : 1; pwRender(); }); // a platform with no table storage has no page 4 (Snowflake goes from page 3 to page 5)
$('pw-next').addEventListener('click', () => { pwSave(); pw.page += pw.page === 3 && !pwHasTs() ? 2 : 1; pwRender(); });
$('pw-finish').addEventListener('click', pwFinish);
$('pw-body').addEventListener('change', ev => {
  const t = ev.target;
  if (t.dataset.ql) { pwSave(); pwq.handle(ev); return; }
  if (t.dataset.po) { const l = pw[t.dataset.po]; if (t.checked) { if (!l.includes(t.value)) l.push(t.value); } else pw[t.dataset.po] = l.filter(x => x !== t.value); return; }
  if (t.dataset.pk) { pwSave(); if (t.dataset.pk === 'platform') { pw.version = ''; pw.mapping = ''; } if (['platform', 'platver', 'version', 'owner'].includes(t.dataset.pk)) { if (t.dataset.pk !== 'owner') pw.mapping = ''; if (pwDialect() !== 'postgres' || (PLAT.family(pw.platform).flags || {}).noInherit) pw.subtypes = 'identifying'; if (pwDialect() !== 'sqlserver') pw.pkClustered = false; pwRender(); } }
});
$('pw-body').addEventListener('click', ev => {
  if (ev.target.closest('[data-ql]')) { pwSave(); pwq.handle(ev); return; }
  const t = ev.target.closest('[data-pt],[data-p3],[data-p4]'); if (t && !t.disabled) { pwSave(); if (t.dataset.pt !== undefined) pw.tab = +t.dataset.pt === 2 ? 'views' : 'tables'; else if (t.dataset.p3 !== undefined) pw.p3tab = ['tables', 'views', 'idx', 'general'][+t.dataset.p3]; else pw.p4tab = +t.dataset.p4 ? 'indexes' : 'tables'; pwRender(); return; }
  const a = ev.target.closest('[data-pa]'); if (a) { const [what, key] = a.dataset.pa.split('-'); pwSave(); pw[key] = what === 'all' ? (key === 'entities' ? pwL().e : pwL().views || []).map(x => x.id) : []; pwRender(); }
});

// ---- Change Database Platform: the platform, its version and the datatype mapping of a physical model, from the model's tree menu or the Physical Models dialog. The first message about undo is left out
// (this is undoable); the Select Mapping list offers the system mappings of the versions of the chosen family. Another platform
// asks before it goes ahead: an independent model throws away its tables' storage values when the SQL dialect changes.
const PWP_T = { title: 'Change Database Platform', group: 'Database Platform', platform: 'Database Platform:', version: 'DB Platform Version:', mapping: 'Datatype Mapping', select: 'Select Mapping:' };
let pwpId = null, pwpSel = null;
// What a physical model names now: its platform, version and mapping; a model that names none is on the default version of its target (a mapping equal to the version is the same as none).
function pwpCurrent(cur) {
  const pr = PLAT.resolve(cur.target || 'postgres', cur.platform, cur.version, cur.mapping);
  return { platform: pr.family.id, version: pr.version.name, mapping: cur.mapping && PLAT.version(pr.family, cur.mapping) ? cur.mapping : pr.version.name };
}
function pwpRender() {
  const p = pwpSel, f = PLAT.family(p.platform);
  $('pwp-platform').innerHTML = pwFamOpts(p.platform, false); $('pwp-version').innerHTML = pwVerOpts(p.platform, p.version); $('pwp-mapping').innerHTML = pwMapOpts(p.platform, p.mapping);
  $('pwp-version').disabled = f.versions.length < 2; $('pwp-version').title = f.versions.length < 2 ? `${f.name} has one version` : '';
}
function openChangePlatform(id) {
  const e = pmList().find(x => x.id === (id || M.pm)); if (!e) return toast('Add a physical model first: Database > Physical Models.');
  const cur = e.id === M.pm ? M : e; pwpId = e.id; pwpSel = pwpCurrent(cur);
  $('pwp-title').textContent = `${PWP_T.title}: ${e.n}`; $('pwp-err').textContent = ''; pwpRender(); $('pwp').showModal();
}
async function changePlatform(id, sel) { // sel: {platform: family id, version, mapping}; the old call with a SQL dialect name still means that dialect's default version
  const e = pmList().find(x => x.id === id), f = e && PLAT.family(typeof sel === 'string' ? sel : sel.platform); if (!e || !f || !f.gen) return false; const cur = e.id === M.pm ? M : e;
  const v = typeof sel === 'string' ? pwDefVer(f) : sel.version, mp = typeof sel === 'string' ? v : sel.mapping || v;
  if (!PLAT.version(f, v) || !PLAT.version(f, mp)) return false;
  const now = pwpCurrent(cur);
  if (now.platform === f.id && now.version === v && now.mapping === mp) return true;
  const own = !!e.owned, dialect = f.dialect !== (cur.target || 'postgres'), name = v === f.name || v.includes(f.name) ? v : `${f.name} ${v}`;
  if (!(await ask(own && dialect ? `Change "${e.n}" to ${name}? Its tables' storage values (table space, partition and cluster columns) are thrown away and datatypes are converted; check the syntax of its default values and validation rules afterwards. Edit > Undo brings everything back.`
    : `Change "${e.n}" to ${name}? Datatypes are converted; check the syntax of default values and validation rules afterwards. ${own ? '' : 'Storage values stay with the logical entities. '}Edit > Undo reverses it.`, 'Change platform', 'Cancel'))) return false;
  if (e.id === M.pm && !(await confirmNoViews(f.dialect, { platform: f.id, version: v }))) return false;
  return pmTry(() => { setPlatform(cur, f.dialect, f.id, v, mp !== v ? mp : undefined); if (dialect) { delete cur.typemap; if (own) for (const x of e.owned.entities) delete x.st; } syncPhysical(M); });
}
$('pwp-cancel').addEventListener('click', () => $('pwp').close());
$('pwp').addEventListener('change', ev => {
  const t = ev.target.id, f = PLAT.family;
  if (t === 'pwp-platform') pwpSel = { ...pwpSel, platform: ev.target.value, version: pwDefVer(f(ev.target.value)), mapping: pwDefVer(f(ev.target.value)) };
  else if (t === 'pwp-version') pwpSel = { ...pwpSel, version: ev.target.value, mapping: ev.target.value }; // the system mapping of the chosen version is the default
  else if (t === 'pwp-mapping') pwpSel = { ...pwpSel, mapping: ev.target.value };
  else return;
  pwpRender();
});
$('pwp-ok').addEventListener('click', async () => { const id = pwpId, sel = pwpSel; $('pwp').close(); if (await changePlatform(id, sel)) { syncBar(); panel(); draw(); if ($('pm').open) pmRender(); toast('Changed the database platform.', true); } });
