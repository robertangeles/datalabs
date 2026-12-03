// Generate Database wizard (script output only): 1 Select Target for Output, 2 the objects and options
// (tabs Tables | Indexes | General Options), 3 Summary with SQL Preview. A page script loaded after app.js: it shares M, tgt, toast, api, lint, commit ...
// Multiple-file output and the Users / Roles tabs (SQL Server, Oracle) are built; the SQL Server rules / defaults / user datatype options are on its General Options tab.
// Quick Launch keeps named settings in this app's local storage.
// Every listed option has a control; one the script writer does not honour is shown disabled with its reason (kind 'x'), never as a dead live control.
// Not built: generating into a live database, a script into Git, the SQL Server / Databricks database page, JSON output (its controls are listed disabled), model-level Pre/Post SQL, Open in a SQL client and the question
// about loading the script into an interactive SQL utility (there is none). Finish writes to the page-1 script file and shows the SQL Generation log window.
const GD_NOT_YET = 'Not generated yet: ticking it would change nothing in the script.', GD_ALWAYS = 'Always on: the script always includes it, so it cannot be switched off here.';
const GD_UI = { // [kind, key, label, only?]  kind: h heading, c checkbox, r radio group (options), t text, x ['x', label, tip, checked, only?]: a control the script writer does not honour (disabled, the tip says why)
  tables: [
    ['h', 'Primary Key Options'], ['r', 'pk', [['none', 'Do Not Generate'], ['index', 'Generate as Unique index'], ['constraint', 'Generate as primary key constraints']]], ['c', 'pkName', 'Generate Constraint Name'], ['c', 'pkAlter', 'Generate Primary Key by ALTER statement'], ['c', 'pkClustered', 'Clustered', 'sqlserver'], ['x', 'Generate Unique Index', GD_NOT_YET, false, '!postgres'],
    ['h', 'Unique Constraint Options'], ['r', 'uk', [['none', 'Do Not Generate'], ['constraint', 'Generate as Unique Constraints']]], ['c', 'ukName', 'Generate Constraint Name'], ['c', 'ukAlter', 'Generate by ALTER TABLE'], ['x', 'Generate Unique Index', GD_NOT_YET, false, '!postgres'],
    ['h', 'Generation Options'], ['c', 'create', 'CREATE Statements'], ['c', 'drop', 'DROP Statements'], ['c', 'pre', 'Pre-SQL'], ['c', 'post', 'Post-SQL'], ['c', 'comments', 'Generate COMMENTS'], ['c', 'tblConName', 'Generate Table Constraint Name'], ['c', 'perms', 'Generate object permission', '!sqlite&!postgres'], // (the PostgreSQL list has no Generate Unique Index, Generate object permission or Generate Physical Indexes)
    ['h', 'Column Options'], ['c', 'colDefault', 'Generate Column Default'], ['c', 'colConstraint', 'Generate Column Constraint'], ['c', 'colConName', 'Generate Column Constraint Name'], ['c', 'colComments', 'Generate Column Comments'],
    ['h', 'Generate Embedded JSON', 'postgres'], ['xr', 0, [['Output files', 1], ['Ignore', 0]], 'postgres'], ['h', 'Generate Embedded JSON As', 'postgres'], ['xr', 0, [['JSON Instance', 1], ['JSON Schema', 0]], 'postgres'],
    ['h', 'JSON Schema Options', 'postgres'], ['xr', 0, [['Draft 07', 1], ['Draft 2020-12', 0]], 'postgres'], ['xr', 0, [['All Nested Objects', 1], ['Only reused Nested Objects', 0]], 'postgres'], ['xr', 0, [['Address relative to Root', 1], ['Address relative to Base URI', 0], ['Roll up Nested Objects', 0]], 'postgres'],
    ['h', 'Table Storage Options', 'postgres|db2'], ['x', 'Table Space', 'Always on: a table\'s tablespace (its Storage tab) is written whenever it is set.', true, 'postgres'], ['x', 'Tablespace', 'Always on: a table\'s tablespace (its Storage tab) is written whenever it is set.', true, 'db2'],
    ...['Index Tablespace', 'Long Tablespace', 'Log Data Changes', 'Not Logged Initially', 'Table Distribution', 'Dimensions', 'Table Partitions'].map(l => ['x', l, GD_NOT_YET, false, 'db2']),
  ],
  indexes: [
    ['h', 'Generation Options'], ['c', 'idxCreate', 'CREATE Statements'], ['c', 'idxDrop', 'DROP Statements'], ['c', 'idxUnique', 'Generate Defined Unique Indexes'], ['c', 'idxNonunique', 'Generate Defined Nonunique Indexes'],
    ['h', 'Generate Physical Indexes', '!postgres'], ['c', 'akIdx', 'Alternate Keys', '!postgres'], ['c', 'ieIdx', 'Inversion Entries', '!postgres'], ['c', 'fkIdx', 'Foreign Keys', '!postgres'],
    ['h', 'Index Storage Options', 'db2|postgres'], ...['PctFree', 'MinPctUsed', 'Include', 'Reverse Scans'].map(l => ['x', l, GD_NOT_YET, false, 'db2']), ...['Table Space', 'Include'].map(l => ['x', l, GD_NOT_YET, false, 'postgres']), // (PostgreSQL: Table Space, Include)
  ],
  users: [['h', 'Generation Options'], ['x', 'CREATE Statements', GD_ALWAYS, true], ['x', 'Generate system permissions', GD_NOT_YET, false]],
  schemas: [['h', 'Generation Options'], ['x', 'CREATE Statements', GD_ALWAYS, true, 'databricks|snowflake'], ['x', 'CREATE Statements', 'Not generated yet: this database\'s script has no CREATE SCHEMA statements.', false, '!databricks&!snowflake'], ['x', 'Permissions', GD_NOT_YET, false]],
  model: [['h', 'Generation Options'], ['x', 'Pre-SQL', 'Not generated yet: model-level SQL is not kept; a table\'s own Pre-SQL is on the Tables tab.', false], ['x', 'Post-SQL', 'Not generated yet: model-level SQL is not kept; a table\'s own Post-SQL is on the Tables tab.', false]],
  general: [
    ['h', 'Other Object Types'], ['x', 'Default Table Stored Procedures', GD_NOT_YET, false], ['x', 'Generate System Triggers', GD_NOT_YET, false, '!postgres'], // PostgreSQL lists only Default Table Stored Procedures and Table-level Check Constraint; Oracle and MySQL add System Triggers
    ['c', 'rules', 'Generate Validation Rules', 'sqlserver'], ['r', 'ruleMode', [['bind', 'using sp_bindrule'], ['inline', 'using inline CHECK constraint']], 'sqlserver'], ['c', 'ruleDrop', 'Generate Validation Rule DROP Statement', 'sqlserver'],
    ['c', 'defaults', 'Generate Default Values', 'sqlserver'], ['r', 'defMode', [['bind', 'using sp_bindefault'], ['inline', 'using inline declared default']], 'sqlserver'], ['c', 'defDrop', 'Generate Default Value DROP Statement', 'sqlserver'],
    ['c', 'udts', 'Generate User-defined Datatypes', 'sqlserver'], ['c', 'udtDrop', 'Generate UserDatatype DROP Statement', 'sqlserver'],
    ['x', 'Generate User-defined Datatypes', 'Not generated yet: only SQL Server scripts create user datatypes.', false, '!sqlserver&!postgres&!oracle&!mysql'], ['x', 'Generate UserDatatype DROP Statement', 'Not generated yet: only SQL Server scripts create user datatypes.', false, '!sqlserver&!postgres&!oracle&!mysql'],
    ['c', 'tableCheck', 'Generate Table-level Check Constraint'],
    ['h', 'Referential Integrity Implementation'], ['r', 'ri', [['none', 'Do not implement'], ['alter', 'Generate foreign key constraints: Implement via ALTER TABLE'], ['create', 'Generate foreign key constraints: Implement via CREATE TABLE']]],
    ['r', 'riOrder', [['dependency', 'Generate Tables in dependency order'], ['alphabetical', 'Generate Tables in alphabetical order']]],
    ['c', 'fkName', 'Generate Constraint Name'], ['c', 'fkSupply', 'Supply Constraint Names for unnamed FK Constraints'], ['c', 'fkDrop', 'Generate Foreign Key DROP statements'], ['c', 'fkDng', 'Generate FKs for "Do Not Generate" Tables'],
    ['h', 'Generation Options'], ['c', 'owner', 'Generate Owner'], ['c', 'quote', 'Enclose Names in Quotes'], ['r', 'quoteMode', [['all', 'Enclose All Names'], ['conflict', 'Enclose Names That Conflict Database Rules']]], ['c', 'header', 'Generate Object Header Comments'], ['c', 'verify', 'Generate Object Creation Verification Code', 'sqlserver'],
    ['t', 'delim', 'SQL Statement delimiter'],
  ],
};
GD_UI.roles = GD_UI.users;
let gdPath = '', gdLog = null, gdPage = 1, gdTab = 'tables', gdOpt = {}, gdSkip = new Set(), gdPreview = false, gdMulti = false, gdGit = false, gdUsers = new Set(), gdRoles = new Set(); // gdUsers / gdRoles: the ticked ones (none by default)
const gdOnly = (o, d) => !o || o.split('&').every(t => (t[0] === '!' ? t.slice(1) !== d : t.split('|').includes(d))); // a control that exists on some platforms only: 'sqlserver', 'postgres|db2', '!sqlite', '!databricks&!snowflake'
const gdWhere = x => (x[0] === 'h' ? x[2] : x[0] === 'x' ? x[4] : x[3]);
const gdHasUR = () => tgt() === 'sqlserver' || tgt() === 'oracle'; // the Users and Roles tabs exist for these two
// The options as the dialog shows them: the defaults for this platform plus what the model saved.
const gdCurrent = () => genOf({ ...M.gen, pf: pfOf() }, tgt());
const gdLocked = () => ((PLAT.profileById(gdOpt.pf) || {}).flags || {}).lock || []; // the options this platform version offers no choice about (Redshift has no Indexes tab, Azure Synapse has no foreign keys ...)
function gdLabel(k, label) { // the platform's own word for the quote character
  if (k === 'quote') return tgt() === 'sqlserver' ? 'Enclose Names in Brackets' : tgt() === 'mysql' || tgt() === 'databricks' ? 'Enclose Names in Backticks' : label;
  return label;
}
function gdControls(tab) {
  return GD_UI[tab].filter(x => gdOnly(gdWhere(x), tgt())).map(x => {
    if (x[0] === 'h') return `<h4>${esc(x[1])}</h4>`;
    if (x[0] === 'x') return `<label class="chk off" title="${esc(x[2])}"><input type="checkbox" disabled ${x[3] ? 'checked' : ''}> ${esc(x[1])}</label>`;
    if (x[0] === 'xr') return x[2].map(([l, on]) => `<label class="chk off" title="${esc(GD_NOT_YET)}"><input type="radio" disabled ${on ? 'checked' : ''}> ${esc(l)}</label>`).join('');
    const off = gdLocked().includes(x[1]) ? ' disabled title="This platform version has no such choice"' : '';
    if (x[0] === 'c') return `<label class="chk"><input type="checkbox" data-gk="${x[1]}"${off} ${gdOpt[x[1]] ? 'checked' : ''}> ${esc(gdLabel(x[1], x[2]))}</label>`;
    if (x[0] === 'r') return x[2].map(([v, l]) => `<label class="chk"><input type="radio" name="gk-${x[1]}" data-gk="${x[1]}"${off} value="${v}" ${gdOpt[x[1]] === v ? 'checked' : ''}> ${esc(l)}</label>`).join('');
    return `<label>${esc(x[2])}<input data-gk="${x[1]}" value="${esc(gdOpt[x[1]] || '')}" maxlength="6" style="max-width:8em"></label>`;
  }).join('');
}
const gdTables = () => activeView(M).e.filter(e => !e.lo); // the tables of the physical model on screen (an independent one has its own ids)
// Which tabs a platform has: Tables, Indexes, then Users, Roles, Schemas where the platform has them, then Model and General Options. Users / Roles are live only where the script writes them.
const GD_EXTRA = { oracle: ['users', 'roles'], sqlserver: ['users', 'roles', 'schemas'], db2: ['users', 'schemas'], snowflake: ['users', 'roles', 'schemas'], databricks: ['schemas'] };
const GD_TABS = { tables: 'Tables', indexes: 'Indexes', users: 'Users', roles: 'Roles', schemas: 'Schemas', model: 'Model', general: 'General Options' };
const gdTabList = () => ['tables', ...(gdLocked().includes('idxCreate') ? [] : ['indexes']), ...(GD_EXTRA[tgt()] || []), 'model', 'general'];
const GD_TIP_GIT = 'Not built yet: the Git Integration dialog is listed, but nothing is cloned or written to a repository. Choose a script file to go on.', GD_TIP_DB = 'Not available yet: the output is a script file, not a live database.';
// ---- Wizard Quick Launch: named settings, kept in this app's local storage. An entry: {n name, o options that differ from the platform's defaults, m multiple files, t / u / r the ticked table / user / role names}.
// Quick Launch (quicklaunch-ui.js): the settings are {o: the options that differ from the platform's defaults, multi}, the objects {t, u, r: the ticked table / user / role names}; kept in the diagram or in a .ddo file.
const gdqNames = a => (Array.isArray(a) && a.length <= 5000 && a.every(x => typeof x === 'string' && x.length <= 200) ? a : []);
// Options that carry over: once the primary key, unique-constraint, foreign key or supplied-name option or Generate Table-level Check Constraint is changed and a script generated, the next dialog on any model or platform
// starts with it so. Generate Table Constraint Name, Generate Column Constraint Name and Generate Column Constraint come up ticked again in every dialog (GD_RESET: never carried, never kept by the model). Each key is dropped where the platform version locks its option.
const GDN_KEY = 'archos.gd.names.v1', GDN = { pkName: 'pk', ukName: 'uk', fkName: 'ri', fkSupply: 'ri', tableCheck: 'tableCheck' }, GD_RESET = ['tblConName', 'colConName', 'colConstraint']; // GDN: option -> the option whose lock takes it away
function gdnLoad() { try { const o = JSON.parse(localStorage.getItem(GDN_KEY) || '{}'); return Object.fromEntries(Object.keys(GDN).filter(k => o && typeof o[k] === 'boolean').map(k => [k, o[k]])); } catch (e) { return {}; } }
function gdnStore(o) { try { const keep = gdnLoad(), lk = gdLocked(); for (const k of Object.keys(GDN)) if (!lk.includes(GDN[k]) && typeof o[k] === 'boolean') keep[k] = o[k]; localStorage.setItem(GDN_KEY, JSON.stringify(keep)); } catch (e) { /* not remembered */ } }
function gdqApply({ settings: s, objects: ob }, withObjects) { // a stale file is taken one option at a time: cleanGen keeps only the ones this program knows
  gdOpt = { ...genOf({ ...cleanGen(s.o && typeof s.o === 'object' ? s.o : {}), pf: pfOf() }, tgt()) }; gdMulti = s.multi === true;
  if (!withObjects) { gdSkip = new Set(); gdUsers = new Set(); gdRoles = new Set(); return; }
  const pick = (list, names, key) => new Set(list.filter(x => names.includes(key(x))).map(x => x.id)), t = gdqNames(ob.t);
  gdSkip = new Set(gdTables().filter(e => !t.includes(tname(e))).map(e => e.id)); gdUsers = pick(M.dbusers || [], gdqNames(ob.u), u => u.n); gdRoles = pick(M.dbroles || [], gdqNames(ob.r), r => r.n);
}
function gdqCollect() { const tick = (list, set, key) => list.filter(x => set.has(x.id)).map(key); return { settings: { o: gdDiff(gdOpt), multi: gdMulti }, objects: { t: gdTables().filter(e => !gdSkip.has(e.id)).map(tname), u: tick(M.dbusers || [], gdUsers, u => u.n), r: tick(M.dbroles || [], gdRoles, r => r.n) } }; }
const gdq = QLUI.make('gendb', { objects: false, err: m => { $('gd-err').textContent = m; }, rerender: () => { const e = $('gd-err').textContent; gdRender(); $('gd-err').textContent = e; }, collect: () => (gdSave(), gdqCollect()), apply: gdqApply, go: () => { gdPage = 3; gdPreview = false; } });
function gdRender() {
  const body = $('gd-body'); $('gd-err').textContent = ''; $('gd-next').disabled = false;
  const lg = !!gdLog; $('gd-back').hidden = lg || gdPage === 1; $('gd-next').hidden = lg || gdPage === 3; $('gd-prev').hidden = lg || gdPage < 2; $('gd-finish').hidden = lg || gdPage < 3; $('gd-prev').textContent = 'SQL Preview'; $('gd-cancel').hidden = $('gd-help').hidden = lg; for (const b of ['gd-save', 'gd-print', 'gd-close']) $(b).hidden = !lg;
  $('gd-title').textContent = lg ? 'SQL Generation:' : `Build Database Script: ${platText()} - Page ${gdPage} of 3`;
  if (lg) { body.innerHTML = `<h4>SQL Generation:</h4><pre id="gd-log" class="ddl">${esc(gdLog.join('\n'))}</pre>`; return; }
  if (gdPage === 1) {
    body.innerHTML = `<h4>Select Target for Output</h4>
      <label class="chk"><input type="radio" name="gd-target" data-gm="0" ${gdMulti || gdGit ? '' : 'checked'}> Generate a Single, Ordered Script File</label>
      <label class="chk"><input type="radio" name="gd-target" data-gm="1" ${gdMulti ? 'checked' : ''}> Generate Objects To Multiple Files <span class="hint">(Header.sql, then one file per object in a folder per kind of object, in a folder you choose)</span></label>
      <label class="gd-path">Database Creation Script File:<span class="rrow"><input id="gd-path" value="${esc(gdPath)}" ${gdMulti || gdGit ? 'disabled' : ''} maxlength="1024" autocomplete="off" aria-label="Database Creation Script File"> <button type="button" id="gd-pick" ${gdMulti || gdGit ? 'disabled' : ''} title="Choose the file">...</button></span></label>
      <label class="chk off" title="${GD_TIP_DB}"><input type="radio" name="gd-target" disabled> Generate Objects with a Database Connection</label> <button type="button" disabled title="${GD_TIP_DB}">Connect ...</button>
      <label class="chk"><input type="radio" name="gd-target" data-gm="2" ${gdGit ? 'checked' : ''}> Generate a Script File to Git</label> <button type="button" id="gd-git" ${gdGit ? '' : 'disabled'}>Connect ...</button>
      ${gdGit ? `<p class="hint" role="status">${GD_TIP_GIT}</p>` : ''}
      <p class="hint">Target database: <b>${esc(platText())}</b>. Finish writes the script to the file above${gdMulti ? ' (Multiple Files: you choose the folder when you finish)' : ''}.</p>${gdq.page1()}`;
    $('gd-next').disabled = gdGit; // (a Git target has nowhere to write yet)
  } else if (gdPage === 2) {
    const tabs = gdTabList(); if (!tabs.includes(gdTab)) gdTab = 'tables';
    const tabBar = `<div class="ee-tabs" role="tablist">${tabs.map(k => `<button type="button" role="tab" data-gtab="${k}" aria-selected="${k === gdTab}" class="${k === gdTab ? 'on' : ''}">${GD_TABS[k]}</button>`).join('')}</div>`;
    const btns = '<div><button type="button" id="gd-all">Select All</button> <button type="button" id="gd-none">Unselect All</button></div>';
    const urList = (k, set, what, none) => { const l = M[k] || [], live = gdHasUR(), a = k === 'dbusers' ? 'u' : 'r'; return `<div class="gd-list">${btns}${l.map(u => `<label class="chk"><input type="checkbox" data-g${a}="${esc(u.id)}" ${set.has(u.id) ? 'checked' : ''} ${live ? '' : 'disabled'}> ${esc(String(u.n).replace(/\s+/g, '_'))}</label>`).join('') || `<p class="hint">${none}</p>`}</div><div class="gd-opts">${gdControls(gdTab)}<p class="hint">${live ? `Nothing is ticked at first: tick the ${what} the script should create. Make them under Model &gt; Users &amp; Roles.` : `${esc(PLATFORM[tgt()])} scripts do not create users and roles yet (SQL Server and Oracle only).`}</p></div>`; };
    let inner;
    if (gdTab === 'users' || gdTab === 'roles') { const u = gdTab === 'users'; inner = urList(u ? 'dbusers' : 'dbroles', u ? gdUsers : gdRoles, u ? 'users' : 'roles', u ? 'This model has no users.' : 'This model has no roles.'); }
    else if (gdTab === 'schemas') { const names = [...new Set([...(M.schemas || []).map(x => x.n), ...gdTables().map(e => e.sc).filter(Boolean)])], lake = tgt() === 'databricks' || tgt() === 'snowflake';
      inner = `<div class="gd-list">${names.map(n => `<label class="chk off" title="${lake ? GD_ALWAYS : GD_NOT_YET}"><input type="checkbox" disabled ${lake ? 'checked' : ''}> ${esc(n)}</label>`).join('') || '<p class="hint">This model has no schemas.</p>'}</div><div class="gd-opts">${gdControls('schemas')}</div>`; }
    else if (gdTab === 'model') inner = `<div class="gd-list"></div><div class="gd-opts">${gdControls('model')}</div>`;
    else inner = `<div class="gd-list">${gdTab === 'tables' ? `${btns}${gdTables().map(e => `<label class="chk"><input type="checkbox" data-gt="${esc(e.id)}" ${gdSkip.has(e.id) ? '' : 'checked'}> ${esc(tname(e))}</label>`).join('') || '<p class="hint">This model has no tables.</p>'}` : ''}</div><div class="gd-opts">${gdControls(gdTab)}</div>`;
    body.innerHTML = `${tabBar}<div class="gd-cols">${inner}</div>`;
  } else {
    const n = gdTables().filter(e => !gdSkip.has(e.id)).length, on = [].concat(...Object.values(GD_UI)).filter(x => x[0] === 'c' && gdOnly(gdWhere(x), tgt()));
    body.innerHTML = `<h4>Summary</h4><p>${n} of ${gdTables().length} table${gdTables().length === 1 ? '' : 's'} selected for ${esc(platText())}.</p>
      <p class="hint" id="gd-sum">${esc(on.filter(x => gdOpt[x[1]]).map(x => gdLabel(x[1], x[2])).join('; '))}</p>${gdq.last()}${gdPreview ? `<pre class="ddl" id="gd-pre">${esc(gdPreviewText())}</pre>` : ''}`;
  }
}
function gdSave() { // what the dialog holds -> gdOpt
  $('gd-body').querySelectorAll('[data-gk]').forEach(i => { const k = i.dataset.gk; if (i.type === 'checkbox') gdOpt[k] = i.checked; else if (i.type === 'radio') { if (i.checked) gdOpt[k] = i.value; } else gdOpt[k] = i.value.trim() || undefined; });
  const ts = $('gd-body').querySelectorAll('[data-gt]'); if (ts.length) ts.forEach(i => (i.checked ? gdSkip.delete(i.dataset.gt) : gdSkip.add(i.dataset.gt)));
  for (const [a, set] of [['data-gu', gdUsers], ['data-gr', gdRoles]]) $('gd-body').querySelectorAll(`[${a}]`).forEach(i => (i.checked ? set.add(i.getAttribute(a)) : set.delete(i.getAttribute(a))));
  const m = $('gd-body').querySelector('[data-gm]:checked'); if (m) { gdMulti = m.dataset.gm === '1'; gdGit = m.dataset.gm === '2'; }
  const pf = $('gd-path'); if (pf) gdPath = pf.value.trim();
}
const gdWhen = () => { const t = new Date(), p = n => String(n).padStart(2, '0'); return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`; }; // local time, 2026-11-17 10:11
const gdOptions = (o = gdOpt, skip = gdSkip) => ({ ...o, skip: [...skip], users: [...gdUsers], roles: [...gdRoles], banner: bannerOf(M, gdWhen(), cur ? base(cur) : '', APP_VERSION) });
function gdScript(o = gdOpt, skip = gdSkip) { return sql(M, tgt(), gdOptions(o, skip)); }
function gdPreviewText() { try { return gdScript(); } catch (e) { return e.message; } } // a script that cannot be written says why in the preview instead of failing the page
// The options that differ from the platform's defaults are what the model keeps.
function gdDiff(o) { const base = genOf({ pf: pfOf() }, tgt()), out = {}; for (const k of Object.keys(GEN)) if (!GD_RESET.includes(k) && k !== 'pf' && k !== 'skip' && k !== 'banner' && k !== 'inlineComment' && k !== 'users' && k !== 'roles' && o[k] !== undefined && o[k] !== base[k]) out[k] = o[k]; return out; }
function openGenDb() {
  gdOpt = { ...gdCurrent() }; const base = genOf({ pf: pfOf() }, tgt()); for (const k of GD_RESET) gdOpt[k] = base[k]; for (const [k, v] of Object.entries(gdnLoad())) if (!gdLocked().includes(GDN[k])) gdOpt[k] = v; gdSkip = new Set(); gdUsers = new Set(); gdRoles = new Set(); gdMulti = false; gdGit = false; gdPage = 1; gdTab = 'tables'; gdPreview = false; gdLog = null; gdPath = ''; gdq.reset();
  gdRender(); $('gd').showModal();
  api.sqlDefault({ name: `${(M.name || 'model').replace(/[^\w.-]+/g, '_')}.sql` }).then(d => { if (d && d.path && !gdPath && $('gd').open && !gdLog) { if (gdPage === 1) gdSave(); gdPath = d.path; if (gdPage === 1) gdRender(); } }); // the default file
}
// The saved options write the script (the ribbon's SQL Script button uses them without asking).
const gdQuickScript = () => sql(M, tgt(), { ...M.gen, pf: pfOf(), banner: bannerOf(M, gdWhen(), cur ? base(cur) : '', APP_VERSION) });
async function gdFinish() {
  gdSave(); let text, files; try { if (gdMulti) files = sqlFiles(M, tgt(), gdOptions()); else text = gdScript(); } catch (e) { $('gd-err').textContent = e.message; return; }
  if (!gdMulti && !gdPath) { $('gd-err').textContent = 'Type the name of the script file (page 1).'; return; }
  const L = lint(M, tgt()), r = gdMulti ? await api.exportMany({ files }) : await api.sqlWrite({ path: gdPath, text: scriptFile(text, M) }); // (the file's line endings: scriptFile) one file per object, in a folder per kind of object, under the folder chosen
  if (r && r.error) { $('gd-err').textContent = r.error; return; } if (!r || r.canceled) return;
  gdnStore(gdOpt); const d = gdDiff(gdOpt); if (JSON.stringify(d) !== JSON.stringify(M.gen || {})) { if (Object.keys(d).length) M.gen = d; else delete M.gen; commit('gen'); }
  const errs = L.filter(x => x.level === 'error').length, names = gdTables().filter(e => !gdSkip.has(e.id)).map(tname), sec = (t, on = true) => (on ? [t, ...names.map(n => '  ' + n), ''] : []);
  gdLog = [`Starting time: ${gdWhen()}`, '', ...sec('Generating Tables ...'), ...sec('Generating Indexes ...', gdOpt.idxCreate || gdOpt.idxDrop), ...sec('Generating Foreign Keys ...', gdOpt.ri !== 'none'), `Ending time: ${gdWhen()}`, '',
    ...L.slice(0, 20).map(x => `${x.level === 'error' ? 'Error' : 'Warning'}: ${x.msg}`), ...(L.length ? [''] : []), gdMulti ? `Wrote ${r.count} file(s) to '${r.dir}'.` : `Wrote the script '${r.path.split(/[\\/]/).pop()}' to '${r.dir}'.`];
  gdRender();
  toast(L.length ? `Generated for ${tgt()} with ${errs} error(s), ${L.length - errs} warning(s). First: ${L[0].msg}` : `Generated for ${tgt()}.`, !errs);
}
$('gd-close').addEventListener('click', () => { $('gd').close(); });
$('gd').addEventListener('close', () => { gdLog = null; });
$('gd-help').addEventListener('click', () => openHelp());
$('gd-save').addEventListener('click', async () => { const r = await api.reportPickDir(); if (!r || !r.dir) return; const w = await api.reportWrite({ dir: r.dir, files: [{ path: 'SQL_Generation_Log.txt', text: gdLog.join('\n') + '\n' }], overwrite: true, open: '' }); toast(w && w.error ? w.error : `Log saved to ${r.dir}`, !(w && w.error)); });
$('gd-print').addEventListener('click', () => printText(gdLog.join('\n')));
$('gd-cancel').addEventListener('click', () => $('gd').close());
$('gd-back').addEventListener('click', () => { gdSave(); gdPage--; gdPreview = false; gdRender(); });
$('gd-next').addEventListener('click', () => { gdSave(); gdPage++; gdPreview = false; gdRender(); });
$('gd-prev').addEventListener('click', () => { gdSave(); gdPreview = true; if (gdPage === 3) gdRender(); else { gdPage = 3; gdRender(); } });
$('gd-finish').addEventListener('click', gdFinish);
$('gd-body').addEventListener('change', ev => { if (ev.target.dataset.ql) { gdSave(); gdq.handle(ev); } else if (ev.target.dataset.gm !== undefined) { gdSave(); gdRender(); } }); // Single / Multiple Files: the script file box is for the single file
// Connect ... under Generate a Script File to Git opens Git Integration: Server URL, User Name, Password / Personal Access Token, Location with a folder button, "Enable warning before discarding
// uncommitted changes", Test and Clone / Update (grey until the fields are filled), Cancel, Help. Not built: Test, Clone / Update and the folder button do nothing here, so they stay grey and say so; nothing is kept
// (the token is never stored) and nothing is sent anywhere.
function gdGitDialog() {
  const d = g4Dialog('gdgit', 'Git Integration'), why = 'Not built yet: nothing is cloned or sent to a server.';
  d.querySelector('.g4-body').innerHTML = `<label>Server URL<input data-gg="url" maxlength="500" autocomplete="off"></label><label>User Name<input data-gg="user" maxlength="200" autocomplete="off"></label>
    <label>Password / Personal Access Token<input data-gg="token" type="password" maxlength="500" autocomplete="off"></label>
    <label>Location<span class="rrow"><input data-gg="loc" maxlength="1024" autocomplete="off" aria-label="Location"> <button type="button" disabled title="${why}">...</button></span></label>
    <label class="chk"><input type="checkbox" data-gg="warn"> Enable warning before discarding uncommitted changes</label>`;
  d.querySelector('menu').innerHTML = `<button type="button" disabled title="${why}">Test</button><button type="button" disabled title="${why}">Clone / Update</button><button type="button" id="gdgit-cancel">Cancel</button><button type="button" id="gdgit-help">Help</button>`;
  if (!d._wired) { d._wired = true; d.addEventListener('click', ev => { if (ev.target.id === 'gdgit-cancel') d.close(); else if (ev.target.id === 'gdgit-help') openHelp(); }); }
  d.showModal();
}
$('gd-body').addEventListener('click', async ev => {
  if (ev.target.id === 'gd-git') { gdSave(); gdGitDialog(); return; }
  if (ev.target.id === 'gd-pick') { gdSave(); const r = await api.sqlPick({ path: gdPath }); if (r && r.path) { gdPath = r.path; $('gd-path').value = r.path; } return; }
  if (ev.target.closest('[data-ql]')) { gdSave(); gdq.handle(ev); return; }
  const t = ev.target.closest('[data-gtab]'); if (t) { gdSave(); gdTab = t.dataset.gtab; gdRender(); return; }
  const all = ev.target.id === 'gd-all', none = ev.target.id === 'gd-none';
  if (all || none) {
    if (gdTab === 'users' || gdTab === 'roles') { const [set, l] = gdTab === 'users' ? [gdUsers, M.dbusers || []] : [gdRoles, M.dbroles || []]; set.clear(); if (all) l.forEach(u => set.add(u.id)); gdRender(); }
    else if (all) { gdSkip.clear(); gdRender(); } else { gdSkip = new Set(gdTables().map(e => e.id)); gdRender(); }
  }
});
