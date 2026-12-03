// Clipboard (cut / copy / paste of entities and drawing objects) and procedures / triggers / functions. A page script loaded after app.js: it shares app.js's
// globals (M, CMDS, commit, snap, validate, panel, draw, sel, multi ...) and adds its own commands to CMDS. Like the Entity Editor, each dialog edits a DRAFT;
// OK keeps it as ONE undo step only if the whole model still validates.
let CLIP = null, pasteN = 0; // the copied entities stay in memory, so they can be pasted into another project opened in the same window
const clipIds = () => (multi.size ? [...multi] : sel ? [sel] : []).filter(id => ent(M, id) || DOB.has(M, id)); // entities, and shapes, text blocks ... (diagram-objects.js)
const clipEnts = () => clipIds().filter(id => ent(M, id)), clipDraw = () => clipIds().filter(id => DOB.has(M, id));
const clipNoun = (ne, nd) => [ne && `${ne} ${ne === 1 ? 'entity' : 'entities'}`, nd && `${nd} drawing object${nd === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
CMDS.copy = () => {
  const ids = clipEnts(), dr = clipDraw(); if (concept()) return toast('Copy works on entities: switch to the logical model.');
  if (!ids.length && !dr.length) return toast('Select one or more entities first.');
  CLIP = copyEntities(M, ids); CLIP.draw = DOB.copyOut(M, dr); pasteN = 0; toast(`Copied ${clipNoun(ids.length, dr.length)}.`, true);
};
CMDS.cut = () => {
  const ids = clipEnts(), dr = clipDraw(); if (concept()) return toast('Cut works on entities: switch to the logical model.');
  if (!ids.length && !dr.length) return toast('Select one or more entities first.');
  CLIP = copyEntities(M, ids); CLIP.draw = DOB.copyOut(M, dr); pasteN = 0; ids.forEach(id => delEntity(M, id)); dr.forEach(id => DOB.del(M, id)); sel = null; multi.clear(); commit('cut'); panel(); draw();
  toast(`Cut ${clipNoun(ids.length, dr.length)}. Paste puts them back (Ctrl+V).`, true);
};
CMDS.paste = () => {
  if (concept()) return toast('Paste works on entities: switch to the logical model.');
  if (!CLIP) return toast('Nothing copied yet. Select entities and press Ctrl+C.');
  const before = snap(); pasteN++; const made = pasteEntities(M, CLIP, 40 * pasteN, 40 * pasteN), g = dgObj(), dm = DOB.pasteIn(M, CLIP.draw, 40 * pasteN, 40 * pasteN, DOB.scopeOf(ctx()));
  if (g) for (const id of made) { const e = ent(M, id); g.objs.push({ id, x: e.x, y: e.y }); } // a sub model shows what was pasted into it
  GLO.sync(M); const bad = validate(M); if (bad) { restoreM(before); pasteN--; return toast('Cannot paste: ' + bad.replace(/^unsafe SQL: /, '')); }
  multi.clear(); made.forEach(id => multi.add(id)); sel = made[0] || dm[0] || null; if (multi.size < 2) multi.clear();
  commit('paste'); panel(); draw(); toast(`Pasted ${clipNoun(made.length, dm.length)}.`, true);
};

// (Business Data Objects: the editor and the container drawn on the diagram are in diagram-objects-dialogs.js)

// ---------- procedures, functions and triggers ----------
const px = $('px'); let pxD = [], pxI = 0;
const PX_LABEL = { procedure: 'Procedure', function: 'Function', trigger: 'Trigger' };
function pxTemplate(kind, e) { // a starting point for the target database; the user finishes it
  const d = tgt(), t = e ? tname(e) : 'my_table', n = { procedure: 'sp_', function: 'fn_', trigger: 'trg_' }[kind] + (e ? tname(e) : 'new');
  const T = {
    procedure: { postgres: `CREATE OR REPLACE PROCEDURE ${n}()\nLANGUAGE SQL\nAS 'SELECT 1'`, mysql: `CREATE PROCEDURE ${n}()\nBEGIN\n  SELECT 1;\nEND`, sqlserver: `CREATE OR ALTER PROCEDURE ${n} AS\nBEGIN\n  SET NOCOUNT ON;\n  SELECT 1;\nEND`, oracle: `CREATE OR REPLACE PROCEDURE ${n} AS\nBEGIN\n  NULL;\nEND;` },
    function: { postgres: `CREATE OR REPLACE FUNCTION ${n}() RETURNS INTEGER\nLANGUAGE SQL\nAS 'SELECT 1'`, mysql: `CREATE FUNCTION ${n}() RETURNS INT DETERMINISTIC\nBEGIN\n  RETURN 1;\nEND`, sqlserver: `CREATE OR ALTER FUNCTION ${n}() RETURNS INT AS\nBEGIN\n  RETURN 1;\nEND`, oracle: `CREATE OR REPLACE FUNCTION ${n} RETURN NUMBER AS\nBEGIN\n  RETURN 1;\nEND;` },
    trigger: { postgres: `CREATE TRIGGER ${n}\nAFTER INSERT ON ${t}\nFOR EACH ROW\nEXECUTE FUNCTION my_trigger_function()`, mysql: `CREATE TRIGGER ${n} AFTER INSERT ON ${t}\nFOR EACH ROW\nBEGIN\n  SET @x = 1;\nEND`, sqlserver: `CREATE OR ALTER TRIGGER ${n} ON ${t}\nAFTER INSERT AS\nBEGIN\n  SET NOCOUNT ON;\nEND`, oracle: `CREATE OR REPLACE TRIGGER ${n}\nAFTER INSERT ON ${t}\nFOR EACH ROW\nBEGIN\n  NULL;\nEND;`, sqlite: `CREATE TRIGGER ${n} AFTER INSERT ON ${t}\nBEGIN\n  SELECT 1;\nEND` },
  };
  return { n, sql: (T[kind] && T[kind][d]) || `-- Write the CREATE ${kind.toUpperCase()} statement for ${d} here.` };
}
function openPx(opts = {}) {
  pxD = JSON.parse(JSON.stringify(M.procs || [])); pxI = Math.max(0, pxD.findIndex(p => p.id === opts.id)); $('px-err').textContent = '';
  if (opts.kind) { const e = opts.e && ent(M, opts.e); pxD.push({ id: uid(), n: '', kind: opts.kind, ...(e ? { e: e.id } : {}), sql: '' }); pxI = pxD.length - 1; } // an empty editor: no default name, no body; Insert a template is also offered
  pxRender(); px.showModal();
}
function pxRender() {
  $('px-list').innerHTML = pxD.map((p, i) => `<li data-pi="${i}" class="${i === pxI ? 'on' : ''}">${esc(p.n)} <span class="hint">${p.kind}</span></li>`).join('') || '<li class="hint">None yet. New adds one.</li>';
  const p = pxD[pxI]; if (!p) { $('px-form').innerHTML = '<p class="hint">Create one with New.</p>'; return; }
  $('px-form').innerHTML = `<div class="two"><div><label>Name</label><input data-pf="n" value="${esc(p.n)}" maxlength="128"></div><div><label>Kind</label><select data-pf="kind" data-rr="1">${PROC_KINDS.map(k => `<option value="${k}" ${p.kind === k ? 'selected' : ''}>${PX_LABEL[k]}</option>`).join('')}</select></div></div>
    <div class="two"><div><label>On table <span class="hint">(a trigger needs one)</span></label><select data-pf="e"><option value="">none</option>${M.e.map(e => `<option value="${esc(e.id)}" ${p.e === e.id ? 'selected' : ''}>${esc(e.n)}</option>`).join('')}</select></div><div><label>Description</label><input data-pf="d" value="${esc(p.d || '')}"></div></div>
    <label>SQL for ${esc(tgt())}</label><textarea id="px-sql" data-pf="sql" spellcheck="false">${esc(p.sql)}</textarea><p><button type="button" id="px-tpl">Insert a template for ${esc(tgt())}</button></p>`;
}
$('px-list').addEventListener('click', ev => { const li = ev.target.closest('[data-pi]'); if (li) { pxI = +li.dataset.pi; pxRender(); } });
$('px-new').addEventListener('click', () => { pxD.push({ id: uid(), n: '', kind: 'procedure', sql: '' }); pxI = pxD.length - 1; pxRender(); });
$('px-del').addEventListener('click', () => { if (pxD[pxI]) { pxD.splice(pxI, 1); pxI = Math.max(0, pxI - 1); pxRender(); } });
$('px-form').addEventListener('input', ev => { const t = ev.target, p = pxD[pxI]; if (p && t.dataset.pf) { if (t.value === '' && ['e', 'd'].includes(t.dataset.pf)) delete p[t.dataset.pf]; else p[t.dataset.pf] = t.value; if (t.dataset.pf === 'n') $('px-list').querySelector('.on').firstChild.textContent = t.value + ' '; } });
$('px-form').addEventListener('change', ev => { if (ev.target.dataset.rr) pxRender(); });
$('px-form').addEventListener('click', ev => { if (ev.target.id === 'px-tpl') { const p = pxD[pxI]; p.sql = pxTemplate(p.kind, p.e && ent(M, p.e)).sql; pxRender(); } });
$('px-cancel').addEventListener('click', () => px.close());
$('px-ok').addEventListener('click', () => {
  const before = snap(), list = pxD.map(p => ({ ...p, n: String(p.n || '').trim() }));
  const noName = list.find(p => !p.n); if (noName) { $('px-err').textContent = 'Every procedure, function and trigger needs a name.'; return; }
  const noTable = list.find(p => p.kind === 'trigger' && !p.e); if (noTable) { $('px-err').textContent = `Trigger ${noTable.n} needs a table: choose "On table".`; return; }
  if (list.length) M.procs = list; else delete M.procs;
  const bad = validate(M); if (bad) { restoreM(before); $('px-err').textContent = bad.replace(/^unsafe SQL: /, ''); return; }
  commit('procs'); px.close(); panel(); draw();
});
CMDS.procs = () => openPx();
CMDS.newProc = e => openPx({ kind: 'procedure', e });
CMDS.newTrigger = e => openPx({ kind: 'trigger', e });

// ---------- database users and roles (SQL Server and Oracle write them) ----------
const ur = $('ur'); let urD = { u: [], r: [] }, urK = 'u', urI = 0;
function openUr() { urD = { u: JSON.parse(JSON.stringify(M.dbusers || [])), r: JSON.parse(JSON.stringify(M.dbroles || [])) }; urK = urD.u.length || !urD.r.length ? 'u' : 'r'; urI = 0; $('ur-err').textContent = ''; urRender(); ur.showModal(); }
// The Oracle user's options as the User Wizard lays them out: Properties (User Name, Password, Password / Externally / Globally, Account Locked, Password Encrypted, Password Expired)
// and Extended Properties (Default Tablespace, Temporary, Profile). `at` is the data attribute the dialog reads. Roles and Tablespace Quota (Set Quota...) are not built.
const oraUserHtml = (x, at, nameHtml = '') => { const f = (k, l) => `<label>${l}<input data-${at}="${k}" value="${esc(x[k] || '')}" maxlength="128" autocomplete="off"></label>`, c = (k, l) => `<label class="chk"><input type="checkbox" data-${at}="${k}" ${x[k] ? 'checked' : ''}> ${l}</label>`, r = (v, l) => `<label class="chk"><input type="radio" name="ou-pwk" data-${at}="pwk" value="${v}" ${(x.pwk || '') === v ? 'checked' : ''}> ${l}</label>`;
  return `<fieldset><legend>Properties</legend>${nameHtml}${f('pw', 'Password')}<p>${r('', 'Password')} ${r('external', 'Externally')} ${r('global', 'Globally')}</p><p>${c('lock', 'Account Locked')} ${c('penc', 'Password Encrypted')} ${c('expire', 'Password Expired')}</p></fieldset>
    <fieldset><legend>Extended Properties</legend>${f('dts', 'Default Tablespace')}${f('tts', 'Temporary')}${f('prof', 'Profile')}</fieldset>`; };
function urRender() {
  $('ur-list').innerHTML = [['u', 'User'], ['r', 'Role']].flatMap(([k, w]) => urD[k].map((x, i) => `<li data-ui="${k}:${i}" class="${k === urK && i === urI ? 'on' : ''}">${esc(x.n || '(no name)')} <span class="hint">${w.toLowerCase()}</span></li>`)).join('') || '<li class="hint">None yet. New User or New Role adds one.</li>';
  const x = urD[urK][urI]; if (!x) { $('ur-form').innerHTML = '<p class="hint">Create a user or a role.</p>'; return; }
  const d = tgt(), user = urK === 'u', ora = d === 'oracle';
  $('ur-form').innerHTML = `<label>${user ? 'User Name' : 'Role Name'}</label><input data-uf="n" value="${esc(x.n)}" maxlength="128" autocomplete="off">
    ${user && !ora ? `<label>Login Name <span class="hint">(SQL Server: CREATE USER ... FOR LOGIN)</span></label><input data-uf="login" value="${esc(x.login || '')}" maxlength="128" autocomplete="off">` : ''}
    ${ora ? (user ? oraUserHtml(x, 'uf') : `<label>Password</label><input data-uf="pw" value="${esc(x.pw || '')}" maxlength="128" autocomplete="off"><label class="chk"><input type="checkbox" data-uf="ni" ${x.ni ? 'checked' : ''}> Not Identified</label>`) : ''}
    <p class="hint">Written to the script of a SQL Server or Oracle target only (the Users and Roles tabs of Build Database Script). Letters, digits and _ $ # @ . - only, with spaces inside; the script spells spaces in a user name as _. ${ora ? 'A password is written into the script as typed.' : ''} Role membership and quotas are not modelled.</p>`;
}
$('ur-list').addEventListener('click', ev => { const li = ev.target.closest('[data-ui]'); if (li) { [urK, urI] = [li.dataset.ui[0], +li.dataset.ui.slice(2)]; urRender(); } });
for (const [id, k] of [['ur-newu', 'u'], ['ur-newr', 'r']]) $(id).addEventListener('click', () => { urD[k].push({ id: uid(), n: '' }); urK = k; urI = urD[k].length - 1; urRender(); const f = $('ur-form').querySelector('[data-uf=n]'); if (f) f.focus(); });
$('ur-del').addEventListener('click', () => { if (urD[urK][urI]) { urD[urK].splice(urI, 1); urI = Math.max(0, urI - 1); urRender(); } });
$('ur-form').addEventListener('input', ev => { const t = ev.target, x = urD[urK][urI]; if (x && t.dataset.uf) { const v = t.type === 'checkbox' ? t.checked : t.value; if (v === '' || v === false) delete x[t.dataset.uf]; else x[t.dataset.uf] = v; if (t.dataset.uf === 'n') { const li = $('ur-list').querySelector('.on'); if (li) li.firstChild.textContent = (t.value || '(no name)') + ' '; } } });
$('ur-cancel').addEventListener('click', () => ur.close());
$('ur-ok').addEventListener('click', () => {
  const before = snap(), all = [...urD.u, ...urD.r];
  const bad0 = all.find(x => !String(x.n || '').trim()); if (bad0) { $('ur-err').textContent = 'Every user and role needs a name.'; return; }
  all.forEach(x => { x.n = x.n.trim(); for (const f of ['dts', 'tts', 'prof']) if (x[f]) { x[f] = x[f].trim(); if (!x[f]) delete x[f]; } if (x.login) x.login = x.login.trim(); if (!x.login) delete x.login; });
  if (new Set(all.map(x => x.n.toLowerCase())).size !== all.length) { $('ur-err').textContent = 'Two users or roles have the same name.'; return; }
  if (urD.u.length) M.dbusers = urD.u; else delete M.dbusers; if (urD.r.length) M.dbroles = urD.r; else delete M.dbroles; pruneDraw(M); // the symbols of deleted users and roles go
  const bad = validate(M); if (bad) { restoreM(before); $('ur-err').textContent = bad; return; }
  commit('users'); ur.close(); panel(); draw();
});
CMDS.users = () => openUr();

// ---------- Capacity Planning (the model-wide utility): tabs Sizing Options (the table's inputs, also in its Table Editor tab), Growth Analysis, Growth Parameters ----------
const cp = $('cp'); let cpId = null, cpIdx = { pk: true }, cpMonths = 1, cpTab = 'size', cpShow = { initial: true, projected: true, maximum: true };
const cpCsv = v => '"' + String(v).replace(/^([=+\-@\t\r])/, "'$1").replace(/"/g, '""') + '"'; // a spreadsheet must not run a table name as a formula
const CP_TABS = [['size', 'Sizing Options'], ['growth', 'Growth Analysis'], ['params', 'Growth Parameters']];
const CP_PARAMS = [['Row Overhead', '0'], ['Table Overhead', '1.000000'], ['Index Overhead', '0'], ['Blob Overhead', '1.000000'], ['BlobBlock Size', '2048']]; // the defaults; they are not applied to the sizes
const cpCols = () => [['Initial Size', 'initial'], ['Projected Size', 'projected'], ['Maximum Size', 'maximum']].filter(([, k]) => cpShow[k]);
function cpRender() {
  const d = tgt(), MV = viewNow(), tables = MV.e.filter(e => !e.lo && !e.dng).sort((a, b) => tname(a).localeCompare(tname(b))), e = tables.find(x => x.id === cpId) || tables[0], x = e && CAPX.estimate(MV, e, d, { idx: cpIdx }); cpId = e ? e.id : null;
  const n = v => (v === null ? '--' : CAPX.fmt(v)), mo = { 1: '1 month', 3: '3 months', 6: '6 months', 12: '1 year' }, cap = (e && e.cap) || {};
  const tabs = `<div class="ee-tabs" role="tablist">${CP_TABS.map(([k, l]) => `<button type="button" role="tab" data-cptab="${k}" aria-selected="${k === cpTab}" class="${k === cpTab ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  $('cp-report').hidden = cpTab !== 'growth';
  let h;
  if (!tables.length) h = '<p class="hint">This model has no tables.</p>';
  else if (cpTab === 'size') {
    const cs = CAPX.columns(MV, e, d), num = (f, v, extra = '') => `<input type="number" min="0" data-cpf="${f}" value="${esc(v ?? '')}" ${extra}>`, sel = (f, opts, cur, dis) => `<select data-cpf="${f}" ${dis ? 'disabled' : ''}>${opts.map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    h = `<label>Select Table: <select id="cp-t">${tables.map(t => `<option value="${esc(t.id)}" ${t === e ? 'selected' : ''}>${esc(tname(t))}</option>`).join('')}</select></label>
    <label>Starting Amount (Rows) ${num('rows', cap.rows, 'placeholder="0" aria-label="Starting Amount (Rows)"')}</label>
    <fieldset><legend>Data Growth</legend><label class="chk"><input type="radio" name="cp-dyn" data-cpf="dyn" value="0" ${cap.dyn ? '' : 'checked'}> Static (Object will not grow)</label><label class="chk"><input type="radio" name="cp-dyn" data-cpf="dyn" value="1" ${cap.dyn ? 'checked' : ''}> Dynamic - Object will grow by:</label>
      <div class="rrow">${num('grow', cap.grow, `${cap.dyn ? '' : 'disabled'} aria-label="Growth"`)} ${sel('unit', [['percent', 'Percent'], ['rows', 'Rows']], cap.unit || 'percent', !cap.dyn)} <span>per</span> ${sel('per', [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['quarter', 'Quarter']], cap.per || 'day', !cap.dyn)}</div>
      <label>Maximum Size (Rows) ${num('max', cap.max, `${cap.dyn ? '' : 'disabled'} aria-label="Maximum Size (Rows)"`)}</label></fieldset>
    <h4>Column Properties</h4><table><tr><th>Column</th><th>Datatype</th><th>Nulls</th><th>Alloc. Width</th><th>Avg. Width</th><th>Percent Null</th></tr>${cs.map(c => { const a = e.a.find(y => y.id === c.id), k = (a && a.cap) || {};
      return `<tr><td>${esc(c.name)}</td><td>${esc(c.type)}</td><td>${c.nulls}</td><td>${c.alloc}</td><td>${num('aw:' + c.id, k.aw, `placeholder="${c.alloc}" aria-label="Avg. Width of ${esc(c.name)}"`)}</td><td>${c.pn === null ? '--' : num('pn:' + c.id, k.pn, `max="100" placeholder="0" aria-label="Percent Null of ${esc(c.name)}"`)}</td></tr>`; }).join('') || '<tr><td colspan="6" class="hint">No columns.</td></tr>'}</table>
    <h4>Sizing Estimates</h4><div class="flags">${[['pk', 'PK'], ['ak', 'AK'], ['fk', 'FK'], ['ie', 'IE']].map(([k, l]) => `<label><input type="checkbox" data-cpi="${k}" ${cpIdx[k] ? 'checked' : ''}>${l}</label>`).join('')}<span class="hint">Index Options</span></div>
    ${x ? `<p>Average Row Size: <b>${x.row.toFixed(6)}</b></p><table><tr><th></th><th>Tables</th><th>Index(es)</th></tr>${[['Initial', x.initial], ['Projected - 3 months', x.p3], ['Projected - 6 months', x.p6], ['Projected - 1 year', x.p12]].map(([l, v]) => `<tr><td>${l}</td><td>${CAPX.fmt(v.table)}</td><td>${CAPX.fmt(v.index)}</td></tr>`).join('')}</table>` : ''}
    <p class="hint">The inputs are the table's own: the same as in its Table Editor, Size Estimate tab. Leave Avg. Width or Percent Null blank to use the allocated width. K = 1024 bytes. ${d === 'postgres' ? 'The table size is always 0.0K on PostgreSQL.' : ''}</p>`;
  } else if (cpTab === 'growth') {
    const A = CAPX.analysis(M, d, { idx: cpIdx, months: cpMonths }), cols = cpCols();
    h = `<fieldset><legend>Analysis Options</legend><label>Report Type <select disabled title="Only tables are sized: indexes are counted with their table"><option>Tables</option></select></label>
      <div class="rrow">${[['initial', 'Initial Size'], ['projected', 'Projected Size'], ['maximum', 'Maximum Size']].map(([k, l]) => `<label class="chk"><input type="checkbox" data-cps="${k}" ${cpShow[k] ? 'checked' : ''}> ${l}</label>`).join('')}
      <select id="cp-m" aria-label="Projected size after">${Object.entries(mo).map(([k, l]) => `<option value="${k}" ${+k === cpMonths ? 'selected' : ''}>${l}</option>`).join('')}</select></div></fieldset>
    <table><tr><th>Object Name</th><th>Type</th><th>Location</th>${cols.map(([l]) => `<th>${l}</th>`).join('')}</tr>${A.rows.map(r => `<tr><td>${esc(r.name)}</td><td>${r.type}</td><td>${esc(r.location)}</td>${cols.map(([, k]) => `<td>${n(r[k])}</td>`).join('')}</tr>`).join('')}<tr><th>Total</th><td></td><td></td>${cols.map(([, k]) => `<td>${n(A.total[k])}</td>`).join('')}</tr></table>
    <p class="hint">K = 1024 bytes. ${d === 'postgres' ? 'The table size is always 0.0K on PostgreSQL.' : ''}</p>`;
  } else h = `<p class="hint">Parameters that tailor the sizes to a database's own overhead for rows, tables, indexes and large objects. They are shown with their default values and are not applied to the sizes yet.</p>${CP_PARAMS.map(([l, v]) => `<label>${l} <input value="${v}" disabled title="Not applied to the sizes"></label>`).join('')}`;
  $('cp-body').innerHTML = tabs + h;
}
CMDS.capacity = () => { if (!phys()) return toast('Size Estimate works on a physical model: switch to one first.'); cpRender(); cp.showModal(); };
// One input of the Sizing Options tab -> the table's e.cap / the column's a.cap (the model's own bounds, model.js validate); a blank clears it.
function cpSet(el) {
  const e = M.e.find(x => x.id === cpId); if (!e) return; // cpRender chose it
  const f = el.dataset.cpf, [k, aid] = f.split(':'), a = aid ? e.a.find(y => y.id === aid) : null, o = a ? (a.cap = a.cap || {}) : (e.cap = e.cap || {});
  const put = (key, v) => { if (v === undefined) delete o[key]; else o[key] = v; };
  if (k === 'dyn') put('dyn', el.value === '1' ? true : undefined);
  else if (k === 'unit' || k === 'per') put(k, el.value === (k === 'unit' ? 'percent' : 'day') ? undefined : el.value);
  else { const v = el.value === '' ? undefined : +el.value, hi = k === 'pn' ? 100 : k === 'aw' ? 1e9 : 1e15; if (v !== undefined && !(Number.isFinite(v) && v >= 0 && v <= hi)) { toast(`Enter a number from 0 to ${hi.toLocaleString('en-US')}.`); return cpRender(); } put(k, v); }
  if (!Object.keys(o).length) { if (a) delete a.cap; else delete e.cap; }
  commit('capacity'); cpRender();
}
$('cp-body').addEventListener('change', ev => { const t = ev.target;
  if (t.id === 'cp-t') cpId = t.value; else if (t.id === 'cp-m') cpMonths = +t.value; else if (t.dataset.cpi) cpIdx[t.dataset.cpi] = t.checked; else if (t.dataset.cps) cpShow[t.dataset.cps] = t.checked; else if (t.dataset.cpf) return cpSet(t); else return; cpRender(); });
$('cp-body').addEventListener('click', ev => { const b = ev.target.closest('[data-cptab]'); if (b) { cpTab = b.dataset.cptab; cpRender(); } });
$('cp-close').addEventListener('click', () => cp.close());
$('cp-report').addEventListener('click', async () => {
  const A = CAPX.analysis(M, tgt(), { idx: cpIdx, months: cpMonths }), f = v => (v === null ? '' : CAPX.fmt(v)), cols = cpCols(), row = r => [r.name, r.type || '', r.location || '', ...cols.map(([, k]) => f(r[k]))].map(cpCsv).join(',');
  const r = await api.exportText({ name: 'capacity.csv', text: [['Object Name', 'Type', 'Location', ...cols.map(([l]) => l)].map(cpCsv).join(','), ...A.rows.map(row), row(A.total)].join('\r\n') + '\r\n' });
  if (r && r.error) toast(r.error);
});
