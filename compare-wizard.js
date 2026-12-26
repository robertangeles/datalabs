// Compare and Merge wizard: 1 Select Target, 2 Select Target SubModel (a model target), 3 Comparison options
// (Objects | General Options), 4 Specific Model Objects, 5 Results (Current | Resolution | Target), 6 Generate Modify Database SQL Script File (only when something is merged into the target).
// A page script loaded after app.js: it shares M, tgt, toast, api, commit, validate ... The comparison itself is CMP.compareModels (compare.js).
// A LOGICAL model (Model level = Logical) compares against another model FILE only and shows Logical > Entities > Attributes (+ Relationships, and our own data dictionary rows): CMP.compareLogical / applyLogical, no SQL, Merge into Target rewrites the target file.
// Report... (a merge report as RTF or HTML) and the Save Matches Options dialog. Quick Launch (cwq: no password, no path, no connection fields; the script file is chosen on its page, never read from a Quick Launch). Not built: version-control and Git targets, cross-file mappings (Save Matches writes User-Defined Mappings only: mappings.js), Notes / Attachments / Domain properties.
// Merge into Target: a model FILE target is rewritten after "Do you want to save the changes to <file>?", behind safety rails: a timestamped backup first (option, default on), the same merge engine as Merge into Current,
// the model's own checks before anything is written, an atomic write, and a refusal if the file changed on disk since it was picked (compare.js mergeIntoFile / writeTarget, main.js file:mergeWrite).
// Another physical model of this file shares this model's entities (by design), and a database is never written by the app: for those, and when the update option is off, Merge into Target only writes the script.
let cw = null;
const CW_FILTERS = [['all', 'Show All Resolutions'], ['ignore', 'Show Only Ignored Resolutions'], ['toTarget', 'Show Only Merge Into Target'], ['toCurrent', 'Show Only Merge into Current'], ['delTarget', 'Show Only Delete from Target'], ['delCurrent', 'Show Only Delete from Current']];
const CW_SETALL = [['', ''], // (the first item is blank)
   ['ignore', 'Set All Resolutions to Ignore'], ['toCurrent', 'Set All to Merge into Current'], ['toTarget', 'Set All to Merge into Target'], ['safeTarget', 'Set All Except Drops to Merge into Target (Archos DataLabs)']];
const cwPages = () => ['target', ...(cw.target.kind === 'thisfile' || cw.target.kind === 'file' ? ['model'] : []), 'options', 'objects', 'results', ...(cw.needScript ? ['script'] : [])];
const cwMeta = { sqlite: 'SQLite database file', postgres: 'PostgreSQL database', mysql: 'MySQL / MariaDB database', sqlserver: 'SQL Server database', oracle: 'Oracle database', db2: 'Db2 database (experimental)' }; // the live targets (each but SQLite has a connection: app.js DBK)
const cwTree = () => (cw.level === 'logical' ? CMP.CMP_LOGICAL : cwIsLogical() ? CMP.withoutFlags(CMP.CMP_PROPS) : CMP.CMP_PROPS); // (against the logical model of this file there is no Physical Only / NoCheck / Not For Replication option)
const cwDefault = level => ({ level, page: 'target', target: { kind: level === 'logical' ? 'file' : 'thisfile', dialect: tgt(), db: 'sqlite' }, props: CMP.defaultProps(level === 'logical' ? CMP.CMP_LOGICAL : CMP.CMP_PROPS), general: { ignoreCase: false, noDefs: false, noNotes: false, noAtt: false, matchNative: true, deleteNative: true }, gen: false, tab: 'tables', filter: 'all', onlyDiff: true,
  rows: [], open: new Set(), notes: [], forced: [], forcedA: [], curSel: null, tgtSel: null, viewCur: null, viewTgt: null, rebuildViews: true, pre: true, post: true, hex: Math.random().toString(16).slice(2).padEnd(8, '0').slice(0, 8), noCurrent: false, sel: null, needScript: false, upd: false, backup: true });
// A LOGICAL-vs-PHYSICAL comparison (from an independent physical model: its tables are its own, so the diff is real): the target list gains Logical > Main Model. The logical side is the schema the logical model derives
// for this platform (the file's model without its independent lists); tables and columns are matched on the logical object each was made from (src), then by name. A table or column that exists only in the physical model
// (no source) shows as a Physical Only difference: expected, and ignored unless you choose to merge it. Merge into Current writes the independent model's own lists; Merge into Target writes the logical model's lists (this
// open model, one undo step with the rest); neither writes a script.
const cwLogicalOK = () => cw.level === 'physical' && isOwned(M);
const cwLogicalView = () => { const root = rootOf(M); return { ...root, physical: (root.physical || []).map(({ owned, ...q }) => q) }; };
const cwIsLogical = () => !!(cw && cw.models && cw.models[cw.modelPick] && cw.models[cw.modelPick].logical);
const cwErr = m => { $('cw-err').textContent = m || ''; };
const cwModelName = () => (M.physical || []).find(p => p.id === M.pm)?.n || PLATFORM[tgt()] || tgt();
// ---- Quick Launch (quicklaunch-ui.js): the settings are the wizard's options, the target and the target model's NAME; the objects the ticked names. No password, no path is kept (a model-file target asks for its file again).
const CW_NOT_OPEN = 'The target model file is not currently open. If the merge changes it, you will be asked to save it.'; // (after choosing a target file that is not open: OK only)
const cwIsOpen = path => cur === path || docs.some(d => d !== curDoc && d.state && d.state.cur === path);
const CW_MISSING_MODEL = 'The target model saved in the Quick Launch file is not in this wizard, so its object selection is not used.';
const cwTreeIds = ns => ns.flatMap(n => [...(n.id ? [n.id] : []), ...cwTreeIds(n.kids || [])]);
const cwBools = ['mergeOnlySelected', 'matchNative', 'deleteNative', 'ignoreCase', 'ignoreBinding', 'noDefs', 'noNotes', 'noAtt'];
const cwqNames = a => (Array.isArray(a) && a.length <= 20000 && a.every(x => typeof x === 'string' && x.length <= 200) ? a : []);
function cwqCollect() {
  const m = cw.models && cw.models[cw.modelPick], t = cw.target, st = k => (cw[k] instanceof Set ? [...cw[k]] : []);
  return { settings: { level: cw.level, target: { kind: t.kind, dialect: t.dialect, db: t.db }, ...(m ? { model: m.n } : {}), props: [...cw.props], general: { ...cw.general }, gen: !!cw.gen, upd: !!cw.upd, backup: !!cw.backup, pre: !!cw.pre, post: !!cw.post, rebuildViews: !!cw.rebuildViews, onlyDiff: !!cw.onlyDiff },
    objects: { cur: st('curSel'), tgt: st('tgtSel'), viewCur: st('viewCur'), viewTgt: st('viewTgt'), forced: cw.forced, forcedA: cw.forcedA } };
}
function cwqApply({ settings: s, objects: o }, withObjects) { // -> an error text, or nothing; what the file names that this model lacks is dropped silently
  if (s.level !== undefined && s.level !== cw.level) return `That Quick Launch was saved for a ${s.level} model; this is a ${cw.level} model.`;
  const t = s.target || {}, kinds = cw.level === 'logical' ? ['file'] : ['thisfile', 'file', 'sql', 'live'];
  if (typeof t.kind === 'string' && kinds.includes(t.kind) && (t.kind !== 'thisfile' || pmList().some(p => p.id !== M.pm) || cwLogicalOK())) cw.target.kind = t.kind;
  if (DIALECTS.includes(t.dialect)) cw.target.dialect = t.dialect; if (Object.hasOwn(cwMeta, t.db)) cw.target.db = t.db;
  const ids = new Set(cwTreeIds(cwTree())); if (Array.isArray(s.props)) cw.props = new Set(cwqNames(s.props).filter(x => ids.has(x)));
  if (s.general && typeof s.general === 'object') for (const k of cwBools) if (typeof s.general[k] === 'boolean') { cw.general[k] = s.general[k]; if (k === 'ignoreCase') cw.icSet = true; }
  for (const k of ['gen', 'upd', 'backup', 'pre', 'post', 'rebuildViews', 'onlyDiff']) if (typeof s[k] === 'boolean') cw[k] = s[k];
  cw.ql = { model: typeof s.model === 'string' ? s.model : undefined, objects: withObjects ? o : null };
}
// The target model and the objects of a Quick Launch are applied when the wizard reaches them (Next, or Go! which presses Next up to the results): an unknown model is told in a modal and the wizard stays on page 1; unknown objects are dropped silently.
async function cwqModel() {
  if (!cw.ql || cw.ql.model === undefined || !cwPages().includes('model')) return true;
  const i = cw.models.findIndex(m => m.n === cw.ql.model); if (i < 0) { cw.ql = null; await QLUI.alert(CW_MISSING_MODEL); return false; }
  cw.modelPick = i; return true;
}
function cwqObjects() {
  if (!cw.ql || !cw.ql.objects || !cw.curSel) return; const o = cw.ql.objects; cw.ql.objects = null;
  const pick = (key, names) => { if (!Array.isArray(o[names])) return; const have = new Set(cwList(key)); cw[key] = new Set(cwqNames(o[names]).filter(n => have.has(n))); };
  pick('curSel', 'cur'); pick('tgtSel', 'tgt'); if (cw.level !== 'logical') { pick('viewCur', 'viewCur'); pick('viewTgt', 'viewTgt'); }
  const pairs = (a, n) => (Array.isArray(a) ? a.filter(x => Array.isArray(x) && x.length === n && x.every(y => typeof y === 'string' && y.length <= 200)).slice(0, 5000) : []);
  cw.forced = pairs(o.forced, 2); if (cw.level === 'logical') cw.forcedA = pairs(o.forcedA, 3);
}
async function cwqGo() { // Go!: Next until the results page (a page that does not advance stopped on a message)
  for (let n = 0; n < 6 && cw && cw.page !== 'results'; n++) { const before = cw.page; await cwNext(); if (!cw || cw.page === before) break; }
}
const cwq = QLUI.make('compare', { objects: true, boxLabel: 'Comparison Quick Launch', err: m => { if (cw) cwErr(m); }, rerender: () => { if (!cw) return; const e = $('cw-err').textContent; cwRender(); $('cw-err').textContent = e; }, collect: cwqCollect, apply: cwqApply, go: cwqGo });

// ---- page 1: Select Target
function cwTargetHtml() {
  const t = cw.target, k = t.kind, lg = cw.level === 'logical', others = pmList().filter(p => p.id !== M.pm).length + (cwLogicalOK() ? 1 : 0), r = (v, label, dis, extra = '') => `<label class="chk"><input type="radio" name="cw-kind" value="${v}" ${k === v ? 'checked' : ''} ${dis ? 'disabled' : ''}> ${label}</label>${extra}`;
  const plat = id => `<select id="${id}" aria-label="Database Platform">${DIALECTS.map(d => `<option value="${d}" ${t.dialect === d ? 'selected' : ''}>${esc(PLATFORM[d])}</option>`).join('')}</select>`;
  const pm = lg ? ' <span class="hint">(not available for a logical model)</span>' : k === 'thisfile' && !others ? ' <span class="hint">(this file has no other physical model: add one under Model &gt; Physical Models, or make this one independent to compare it with the logical model)</span>' : '';
  return `<p>Compare this model with another one and merge the differences.</p><p>Choose what to compare it with.</p>
    ${r('thisfile', 'Another model in this file.', !others || lg, pm)}
    ${r('file', 'A model in another file (.erm).')}
    ${r('repo', 'A model file under version control.', true, ' <span class="hint">(not available: use Team &gt; Repository)</span>')}
    ${r('sql', 'An SQL file.', lg, `${lg ? ' <span class="hint">(not available for a logical model)</span>' : ''}<div class="cw-sub" ${k === 'sql' ? '' : 'hidden'}><label>Database Platform: ${plat('cw-dialect')}</label></div>`)}
    ${r('git', 'A file from Git.', true, ' <span class="hint">(not available: use Team &gt; Repository)</span>')}
    ${r('live', 'A live database.', lg, `${lg ? ' <span class="hint">(not available for a logical model)</span>' : ''}<div class="cw-sub" ${k === 'live' ? '' : 'hidden'}><label>Database <select id="cw-db">${Object.entries(cwMeta).map(([v, l]) => `<option value="${v}" ${t.db === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div id="cw-conn" ${t.db === 'sqlite' ? 'hidden' : ''}><label>Host <input id="cw-host" value="localhost"></label><label>Port <input id="cw-port" inputmode="numeric" placeholder="default"></label><label><span id="cw-dblabel">Database</span> <input id="cw-database"></label>
      <label id="cw-auth-row">Authentication <select id="cw-auth"><option value="default">SQL login</option><option value="ntlm">Windows (NTLM) - not verified</option></select></label><label id="cw-domain-row">Domain <input id="cw-domain"></label><label>User <input id="cw-user"></label>
      <label>Password <input id="cw-password" type="password" placeholder="blank = saved password, if any"></label><label id="cw-schema-row">Schema <input id="cw-schema"></label>
      <div id="cw-schemas-row"><button type="button" id="cw-schemas-load" title="Read the schemas of this database">Several schemas…</button> <select id="cw-schemas" multiple size="4" aria-label="Schemas to compare together" hidden></select><p class="chk-warn" id="cw-schemas-note" role="status"></p></div>
      <label class="chk"><input type="checkbox" id="cw-ssl"> Use TLS (verifies the server certificate)</label><label class="chk" id="cw-insecure-row"><input type="checkbox" id="cw-insecure" disabled> Skip certificate verification (self-signed server; insecure)</label><p class="hint" id="cw-insecure-note">Oracle and Db2: this app always verifies the server certificate: there is no option to skip it.</p><label class="chk"><input type="checkbox" id="cw-plain"> No encryption (plain text; only on a network you trust)</label></div></div>`)}
    ${cwq.page1()}`;
}
// ---- page 2: Select Target SubModel
const cwModelHtml = () => `<p>Choose the model to compare with.</p><p>Target submodel:</p>${cw.level === 'logical' ? '<p class="cw-fold-name">Logical</p>' : ''}<ul class="cw-models">${cw.models.map((p, i) => `<li ${p.depth ? `style="margin-left:${p.depth * 16}px"` : ''}><label class="chk"><input type="radio" name="cw-model" value="${i}" ${cw.modelPick === i ? 'checked' : ''}> ${esc(p.n)}</label></li>`).join('')}</ul>`;
// ---- page 3: Comparison options
const CW_NOWRITE = 'Only another model file is updated. A database is never written by Archos DataLabs, and another physical model of this file shares this model\'s entities: the script is the result';
const cwCanWrite = () => cw.target.kind === 'file';
function cwNodes(nodes, parentOn) {
  return `<ul class="cw-tree">${nodes.map(n => {
    const impl = n.impl !== false && n.id, me = parentOn && n.def !== false, checked = impl ? cw.props.has(n.id) : me;
    return `<li><label class="chk"><input type="checkbox" ${impl ? `data-p="${n.id}"` : 'disabled'} ${checked ? 'checked' : ''} ${impl ? '' : 'title="Not compared here: Archos DataLabs has no data for it"'}> ${esc(n.label)}</label>${n.kids ? cwNodes(n.kids, impl ? cw.props.has(n.id) : me) : ''}</li>`;
  }).join('')}</ul>`;
}
function cwOptionsHtml() {
  const g = cw.general, tab = cw.tab, lg = cw.level === 'logical', tabs = [['tables', 'Objects'], ['general', 'General Options']];
  // a General Merge Option: live where it has an effect (`on`), else drawn disabled with the reason
  const opt = (key, label, def, on, why) => (on ? `<label class="chk"><input type="checkbox" data-g="${key}" ${g[key] ? 'checked' : ''} ${key === 'deleteNative' && !g.matchNative ? 'disabled' : ''}> ${esc(label)}</label>`
    : `<label class="chk"><input type="checkbox" disabled ${def ? 'checked' : ''} title="No effect here: ${esc(why)}"> ${esc(label)}</label>`);
  const body = tab === 'tables' ? `<label class="chk"><input type="checkbox" id="cw-all"> Select/Unselect All</label><div class="cw-treebox">${cwNodes(cwTree(), true)}</div>`
    : `<h4>General Merge Options:</h4>${opt('mergeOnlySelected', 'Merge only the selected objects', false, false, 'only the rows you resolve are merged')}${opt('matchNative', 'Match native attributes to foreign keys', true, lg, 'a physical model has no native and foreign attributes to match')}${opt('deleteNative', 'Delete the native attribute when it matches a foreign key', true, lg, 'a physical model has no native and foreign attributes to match')}
      ${opt('ignoreCase', 'Ignore case when comparing names', false, true)}${opt('ignoreBinding', 'Ignore bound defaults when merging column defaults', false, false, 'columns here have no default bindings')}
      <h4>Options for new Tables and Columns:</h4>${opt('noDefs', 'Exclude Definitions', false, true)}${opt('noNotes', 'Exclude Notes', false, lg, 'a physical comparison does not carry notes to new objects')}${opt('noAtt', 'Exclude Custom Properties', false, lg, 'a physical comparison does not carry custom properties to new objects')}`;
  // Offline ALTER SQL (physical only): `Update target model` is grey until `Generate .sql` is ticked, then enabled and ticked. A logical comparison has no script: it always offers to save the target file.
  const off = cwIsLogical() ? '<p class="hint">The target is the logical model of this file: Merge into Target changes it (and Merge into Current changes this physical model) in one undo step. There is no script.</p>' : lg ? `<label class="chk"><input type="checkbox" data-o="backup" ${cw.backup ? 'checked' : ''} title="Safety: a timestamped copy of the target file is written next to it before it is changed"> Back up the target file first (Archos DataLabs)</label>`
    : `<fieldset class="cw-alter"><legend>ALTER script options</legend><label class="chk"><input type="checkbox" id="cw-gen" ${cw.gen ? 'checked' : ''}> Generate .sql for changes merged to target model.</label>
    <label class="chk"><input type="checkbox" data-o="upd" ${cwCanWrite() ? (cw.gen && cw.upd ? 'checked' : '') : cw.target.kind === 'sql' ? 'checked' : ''} ${cwCanWrite() && cw.gen ? '' : `disabled title="${cwCanWrite() ? 'Tick Generate .sql first' : CW_NOWRITE}"`}> Update target model when merge is executed</label>
    <label class="chk"><input type="checkbox" data-o="backup" ${cwCanWrite() && cw.gen && cw.upd && cw.backup ? 'checked' : ''} ${cwCanWrite() && cw.gen && cw.upd ? '' : 'disabled'} title="Safety: a timestamped copy of the target file is written next to it before it is changed"> Back up the target file first (Archos DataLabs)</label></fieldset>`;
  return `<p>Choose the comparison options.</p><div class="ee-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" data-ctab="${k}" aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>${body}${off}`;
}
// ---- page 4: Specific model objects
// The names a page 4 list offers: tables / views of a schema (physical) or the entities of a model (logical). selKey: curSel | tgtSel | viewCur | viewTgt.
function cwList(selKey) {
  const cur = selKey === 'curSel' || selKey === 'viewCur', views = selKey.startsWith('view'), S = cur ? cw.mine : cw.other;
  return (cw.level === 'logical' ? S.e.map(e => e.n) : S[views ? 'views' : 'tables'].map(x => x.name)).sort((a, b) => a.localeCompare(b));
}
function cwObjectsHtml() {
  const lg = cw.level === 'logical', tab = cw.tab === 'views' && !lg ? 'views' : 'objects', sc = tab === 'views' ? ['viewCur', 'viewTgt'] : ['curSel', 'tgtSel'], what = lg ? 'Entities' : tab === 'views' ? 'Views' : 'Tables';
  const list = (id, selKey) => `<div class="cw-list"><h4>${id === 'c' ? 'Current' : 'Target'} Model ${what}</h4><label class="chk"><input type="checkbox" data-all="${selKey}" ${cwList(selKey).every(n => cw[selKey].has(n)) ? 'checked' : ''}> Select/Unselect All</label>
    ${cwList(selKey).map(n => `<label class="chk"><input type="checkbox" data-pick="${selKey}" data-n="${esc(n)}" ${cw[selKey].has(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('') || '<p class="hint">None.</p>'}</div>`;
  // a logical model's tabs; only Objects (entities) is compared so far
  const tabs = lg ? [['objects', 'Objects', 1], ['views', 'Views'], ['users', 'Users'], ['roles', 'Roles'], ['shapes', 'Shapes'], ['bdo', 'Entity Groups']] : [['objects', 'Objects', 1], ['views', 'Views', 1], ['procs', 'Stored Procedures'], ['funcs', 'Functions'], ['seqs', 'Sequences']]; // the physical page also lists these three; none of them is compared yet
  return `<p>Choose the objects to compare.</p><div class="ee-tabs" role="tablist">${tabs.map(([k, l, live]) => `<button type="button" role="tab" ${live ? `data-ctab="${k}"` : 'disabled title="Not compared yet"'} aria-selected="${k === tab}" class="${k === tab ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="cw-cols">${list('c', sc[0])}${list('t', sc[1])}</div>${lg ? '<label>Display: <select disabled><option>Logical Names</option></select></label>' : ''}
    ${cwq.last()}`;
}
// ---- page 5: Results
const cwShown = r => cw.filter === 'all' || r.res === cw.filter;
const cwResOpts = (r, v) => CMP.resolutions(r).map(x => `<option value="${x}" ${v === x ? 'selected' : ''}>${esc(CMP.RES[x])}</option>`).join('');
function cwGroups() { // tables (with their rows) and views
  const by = new Map();
  for (const r of cw.rows) { if (/^V\|/.test(r.id)) continue; const k = String(r.table).toLowerCase(); if (!by.has(k)) by.set(k, { name: r.table, head: null, kids: [] }); const g = by.get(k); if (/^T\|/.test(r.id)) g.head = r; else g.kids.push(r); }
  if (!cw.onlyDiff) for (const n of new Set([...cw.mine.tables, ...cw.other.tables].map(t => t.name))) if (!by.has(n.toLowerCase())) by.set(n.toLowerCase(), { name: n, head: null, kids: [], same: true });
  return { tables: [...by.values()].sort((a, b) => a.name.localeCompare(b.name)), views: cw.rows.filter(r => /^V\|/.test(r.id)) };
}
function cwFolderValue(g) { const l = [g.head, ...g.kids].filter(Boolean); const v = [...new Set(l.map(r => r.res))]; return v.length === 1 ? v[0] : ''; }
function cwRowHtml(r, lvl, tog = '') {
  // the tree rows are plain names (`Alpha`, `a_char`, `from -> Beta`); only the merge report says `Entity: X` (compare.js reportRows). The property rows of a one-sided object keep their names with no value.
  const dne = '<span class="dne">Does Not Exist</span>', txt = v => esc(v);
  const cur = r.info ? esc(r.cur) : r.side === 'tgt' ? dne : txt(r.cur), tg = r.info ? esc(r.tgt) : r.side === 'cur' ? dne : txt(r.tgt);
  const flags = `${r.po ? '<span class="tag" title="Only in the physical model, by design: it has no logical source">physical only</span>' : ''}${r.destructive ? '<span class="tag bad" title="destructive">⚠</span>' : ''}${r.risky ? `<span class="tag" title="${esc(r.risky)}">⚠</span>` : ''}`;
  return `<tr data-rid="${esc(r.id)}" class="cw-row lvl${lvl} ${cw.sel === r.id ? 'sel' : ''} ${r.res === 'ignore' ? '' : 'chg'} ${r.destructive ? 'destructive' : ''}"><td>${tog ? `<span class="cw-tg" aria-hidden="true">${tog}</span> ` : ''}${cur}</td><td>${r.same ? '' : `<select data-res="${esc(r.id)}" aria-label="Resolution">${cwResOpts(r, r.res)}</select>${flags}`}</td><td>${tg}</td></tr>`;
}
// SQL Difference: enabled when the selected row is a difference of a long text (a table's Definition; this comparison has no Note and DDL rows).
const cwLongText = () => { const r = cw.level === 'physical' && cw.sel && cw.rows.find(x => x.id === cw.sel); return r && (r.kind === 'alter-comment' || r.long) && r.side === 'both' ? r : null; };
let cwDiffAt = -1;
function cwSqlDiff() {
  const r = cwLongText(); if (!r) return;
  const L = CMP.lineDiff(...(r.raw || [r.cur, r.tgt])); cwDiffAt = -1;
  $('cwd-body').innerHTML = `<p class="hint">Current model: ${esc(M.name || 'Model')} (lines only here are marked -), Target model: ${esc(cw.label)} (lines only there are marked +).</p><pre class="cwd-text" tabindex="0">${L.map(x => `<span class="cwd-${x.k}">${x.k === 'cur' ? '- ' : x.k === 'tgt' ? '+ ' : '  '}${esc(x.t)}</span>`).join('\n')}</pre>`;
  $('cwd').showModal();
}
function cwDiffStep(by) { // Next Difference / Prev Difference: the start of the next run of changed lines
  const spans = [...$('cwd-body').querySelectorAll('span')], starts = spans.map((s, i) => (s.className !== 'cwd-same' && (i === 0 || spans[i - 1].className === 'cwd-same') ? i : -1)).filter(i => i >= 0); if (!starts.length) return;
  const to = by > 0 ? starts.find(i => i > cwDiffAt) : [...starts].reverse().find(i => i < cwDiffAt); if (to === undefined) return;
  cwDiffAt = to; spans.forEach(s => s.classList.remove('cwd-now')); spans[to].classList.add('cwd-now'); spans[to].scrollIntoView({ block: 'nearest' });
}
// ---- Report...: Report Title (default Merge Report), Report Type RTF/HTML, Report Filename + Browse..., Expand All Nodes / Preserve Current Tree Expansion; then "Open the report now?"
document.body.insertAdjacentHTML('beforeend', `<dialog id="cwr"><h3>Report</h3><label>Report Title <input id="cwr-title" value="Merge Report" maxlength="200"></label>
  <fieldset><legend>Report Type</legend><label class="chk"><input type="radio" name="cwr-type" value="rtf" checked> RTF Report</label><label class="chk"><input type="radio" name="cwr-type" value="html"> HTML Report</label></fieldset>
  <label>Report Filename <input id="cwr-file" maxlength="1000"></label><button type="button" id="cwr-browse">Browse...</button>
  <fieldset><label class="chk"><input type="radio" name="cwr-exp" value="all" checked> Expand All Nodes</label><label class="chk"><input type="radio" name="cwr-exp" value="keep"> Preserve Current Tree Expansion</label></fieldset>
  <p id="cwr-err" class="chk-error" role="alert"></p><menu><button type="button" id="cwr-ok" disabled>OK</button><button type="button" id="cwr-cancel">Cancel</button><button type="button" id="cwr-help">Help</button></menu></dialog>`);
const cwrExt = () => ($('cwr').querySelector('[name=cwr-type]:checked').value === 'rtf' ? 'rtf' : 'htm');
$('cwr-file').addEventListener('input', () => { $('cwr-ok').disabled = !$('cwr-file').value.trim(); });
$('cwr').addEventListener('change', ev => { if (ev.target.name === 'cwr-type') { const f = $('cwr-file'); f.value = f.value.replace(/\.(rtf|html?)$/i, '.' + cwrExt()); } });
$('cwr-browse').addEventListener('click', async () => { const r = await api.reportPickDir(); if (r && r.dir) { const sep = r.dir.includes('\\') && !r.dir.includes('/') ? '\\' : '/'; $('cwr-file').value = r.dir.replace(/[\\/]$/, '') + sep + 'Merge_Report.' + cwrExt(); $('cwr-ok').disabled = false; } });
$('cwr-cancel').addEventListener('click', () => $('cwr').close()); $('cwr-help').addEventListener('click', () => openHelp('compare'));
$('cwr-ok').addEventListener('click', async () => {
  const err = m => { $('cwr-err').textContent = m; }, m = /^(.*)[\\/]([^\\/]+)$/.exec($('cwr-file').value.trim()), ext = cwrExt(), title = $('cwr-title').value.trim() || 'Merge Report';
  if (!m || !/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(m[1] + '/') || !/^[\w][\w.-]{0,95}$/.test(m[2]) || !new RegExp(`\\.${ext === 'rtf' ? 'rtf' : 'html?'}$`, 'i').test(m[2])) return err(`Type a full path to a file that ends in .${ext}.`);
  const keep = $('cwr').querySelector('[name=cwr-exp]:checked').value === 'keep', rows = CMP.reportRows(cw.rows, keep ? cwShown : () => true), cols = [cwHeads()[0], 'Resolution', cwHeads()[1]];
  const text = ext === 'rtf' ? RP.tableRtf(title, cols, rows) : RP.tableHtml(title, cols, rows);
  const r = await api.reportWrite({ dir: m[1], files: [{ path: m[2], text }], overwrite: true, open: '' }); if (r && r.error) return err(r.error);
  $('cwr').close(); if (await ask('Open the report now?', 'Yes', 'No')) api.reportWrite({ dir: m[1], files: [{ path: m[2], text }], overwrite: true, open: m[2] });
});
// ---- Save Matches Options: the choices are kept in cw.sm; cwSaveMatches writes the User-Defined Mappings.
document.body.insertAdjacentHTML('beforeend', `<dialog id="cwsm" class="wide"><h3>Save Matches Options</h3><p>Save matched objects as mappings, to record how the models relate.</p>
  <fieldset><legend>Select Matches to Save</legend><label class="chk"><input type="radio" name="cwsm-m" value="forced"> Forced matches only, so these objects match on their own next time</label>
  <label class="chk"><input type="radio" name="cwsm-m" value="replica"> Replica matches only</label>
  <label class="chk"><input type="radio" name="cwsm-m" value="all" checked> All matches, including hidden matches with no differences</label></fieldset>
  <fieldset><legend>Mapping Type</legend><label class="chk"><input type="radio" name="cwsm-t" value="universal" checked> Cross-Model Links: link objects in different model files</label>
  <label class="chk"><input type="radio" name="cwsm-t" value="user"> User-Defined Mappings: entities, tables, attributes and columns in this file only</label></fieldset>
  <fieldset><legend>Save matches for the following object types</legend>${['Entity/Table', 'Shape', 'Attribute/Column', 'View'].map(x => `<label class="chk"><input type="checkbox" data-smt="${x}" checked> ${x}</label>`).join('')}</fieldset>
  <fieldset><legend>Unmatch Options</legend><label class="chk"><input type="checkbox" data-smu="force"> Remove mappings when objects are force unmatched</label><label class="chk"><input type="checkbox" data-smu="all"> Remove all mappings for selected object types</label></fieldset>
  <label class="chk"><input type="checkbox" disabled> Sync mapping changes on Finish (not available in this version)</label>
  <menu><button type="button" id="cwsm-ok">OK</button><button type="button" id="cwsm-cancel">Cancel</button><button type="button" id="cwsm-help">Help</button></menu></dialog>`);
$('cwsm').addEventListener('change', ev => { if (ev.target.name === 'cwsm-t') $('cwsm').querySelectorAll('[data-smt]').forEach(i => { i.disabled = ev.target.value === 'user' && ['Shape', 'View'].includes(i.dataset.smt); }); }); // User-Defined Mappings: Shape and View grey out and stay ticked
$('cwsm-ok').addEventListener('click', () => { const d = $('cwsm'), v = n => d.querySelector(`[name=${n}]:checked`).value; cw.sm = { match: v('cwsm-m'), type: v('cwsm-t'), kinds: [...d.querySelectorAll('[data-smt]')].filter(i => i.checked).map(i => i.dataset.smt), unmatch: [...d.querySelectorAll('[data-smu]')].filter(i => i.checked).map(i => i.dataset.smu) }; d.close(); });
$('cwsm-cancel').addEventListener('click', () => $('cwsm').close()); $('cwsm-help').addEventListener('click', () => openHelp('compare'));
document.body.insertAdjacentHTML('beforeend', `<dialog id="cwd" class="wide"><h3>SQL Difference</h3><div id="cwd-body"></div><menu><button type="button" id="cwd-next">Next Difference</button><button type="button" id="cwd-prev">Prev Difference</button><button type="button" id="cwd-ok">OK</button><button type="button" id="cwd-help">Help</button></menu></dialog>`);
$('cwd-next').addEventListener('click', () => cwDiffStep(1)); $('cwd-prev').addEventListener('click', () => cwDiffStep(-1)); $('cwd-ok').addEventListener('click', () => $('cwd').close()); $('cwd-help').addEventListener('click', () => openHelp('compare'));
// The rows of a physical comparison under one table: the table's property rows first, then the folders Columns, Indexes, Relationships, Constraints.
const CW_FOLDERS = [['Columns', /^Cn?\|/], ['Indexes', /^I\|/], ['Relationships', /^F\|/], ['Constraints', /^(PK|U|K)\|/]];
function cwTableRows(kids, rows) {
  const into = r => CW_FOLDERS.find(([, re]) => re.test(r.id));
  for (const r of kids.filter(r => !into(r))) rows.push(cwRowHtml(r, 2));
  for (const [name] of CW_FOLDERS) { const k = kids.filter(r => into(r) && into(r)[0] === name); if (k.length) { rows.push(`<tr class="cw-row cw-sub lvl2"><td>${name}</td><td></td><td>${name}</td></tr>`); for (const r of k) rows.push(cwRowHtml(r, 3)); } }
}
const cwFoldable = r => cw.level === 'logical' && (r.cls === 'attr' || r.cls === 'rel');
// A logical comparison: Logical > Entities > entity > (properties, Attributes, Relationships), then our data dictionary sections. A row shows when it matches the filter or something below it does.
function cwLogicalRows() {
  const byId = new Map(cw.rows.map(r => [r.id, r])), vis = new Set();
  for (const r of cw.rows) if (cwShown(r) && !(r.same && cw.filter !== 'all' && cw.filter !== 'ignore')) for (let x = r; x && !vis.has(x.id); x = byId.get(x.parent)) vis.add(x.id);
  const rows = []; let sec = null, grp = null;
  const hasKids = new Set(cw.rows.filter(r => r.parent).map(r => r.parent)), folded = r => cwFoldable(r) && cw.filter === 'all' && !cw.open.has(r.id); // an attribute or relationship row keeps its property rows folded (right-click, Expand)
  const hidden = new Set();
  for (const r of cw.rows) {
    if (hidden.has(r.parent)) hidden.add(r.id);
    if (!vis.has(r.id) || hidden.has(r.id)) continue;
    const s = r.cls === 'dict' || r.sec ? r.sec : 'Entities';
    if (s !== sec) { sec = s; grp = null; rows.push(`<tr class="cw-fold"><td colspan="3">Logical &gt; ${esc(s)}</td></tr>`); }
    if (r.cls === 'entity') grp = null;
    if (r.grp !== grp && r.grp && r.lvl === 3) { grp = r.grp; rows.push(`<tr class="cw-row cw-sub lvl2"><td>${esc(grp)}</td><td></td><td>${esc(grp)}</td></tr>`); }
    if (folded(r)) hidden.add(r.id);
    rows.push(cwRowHtml(r, r.lvl, cwFoldable(r) && hasKids.has(r.id) ? (cw.open.has(r.id) ? '-' : '+') : ''));
  }
  return rows;
}
// The two model headings of the results grid and the report (`Current Model: <file>(Logical - Main Model)`).
const cwHeads = () => (cw.level === 'logical' ? [`Current Model: ${M.name || 'Model'}(Logical - Main Model)`, `Target Model: ${cw.label}(Logical - ${cw.models[cw.modelPick].n})`] : [`Current Model: ${M.name || 'Model'}(Physical - ${cwModelName()})`, `Target Model: ${cwIsLogical() ? `${M.name || 'Model'}(Logical - Main Model)` : cw.label}`]);
function cwResultsHtml() {
  const lg = cw.level === 'logical', rows = [];
  if (lg) rows.push(...cwLogicalRows());
  else {
    const { tables, views } = cwGroups();
    rows.push(`<tr class="cw-fold"><td colspan="3">Physical &gt; Tables</td></tr>`);
    for (const g of tables) {
      const kids = g.kids.filter(cwShown), headOk = g.head && cwShown(g.head); if (!headOk && !kids.length && !(g.same && cw.filter === 'all') && !(cw.filter === 'ignore' && g.same)) continue;
      if (g.head) rows.push(cwRowHtml(g.head, 1));
      else { const opts = ['ignore', 'toTarget', 'toCurrent'].map(x => `<option value="${x}" ${cwFolderValue(g) === x ? 'selected' : ''}>${esc(CMP.RES[x])}</option>`).join(''); rows.push(`<tr class="cw-row lvl1 folder"><td>${esc(g.name)}</td><td>${g.same ? '' : `<select data-fold="${esc(g.name.toLowerCase())}" aria-label="Resolution">${cwFolderValue(g) === '' ? '<option value="" selected></option>' : ''}${opts}</select>`}</td><td>${esc(g.name)}</td></tr>`); }
      cwTableRows(kids, rows);
    }
    const vs = views.filter(cwShown); if (vs.length) { rows.push(`<tr class="cw-fold"><td colspan="3">Physical &gt; Views</td></tr>`); for (const r of vs) rows.push(cwRowHtml(r, 1)); }
  }
  const empty = ''; // (identical models give an empty tree and no message)
  const any = cw.rows.some(r => r.res !== 'ignore');
  const head = cwHeads();
  return `<p>Resolve the differences between the current model and the target. Nothing changes until you Finish.</p>
    <div class="cw-grid"><table id="cw-grid"><thead><tr><th>${esc(head[0])}</th><th>Resolution</th><th>${esc(head[1])}</th></tr></thead><tbody>${rows.join('')}</tbody></table>${empty}</div>
    <div class="cw-tools"><label>Filter Results <select id="cw-filter">${CW_FILTERS.map(([v, l]) => `<option value="${v}" ${cw.filter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <label>Set All Resolutions <select id="cw-setall">${CW_SETALL.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join('')}</select></label>
      <button type="button" id="cw-sqldiff" ${cwLongText() ? '' : 'disabled'} title="Shows how a long text (a definition) differs; select such a difference row first">SQL Difference...</button>
      <span>Results Navigation <button type="button" data-nav="first" aria-label="First difference">|&lt;--</button><button type="button" data-nav="prev" aria-label="Previous difference">&lt;--</button><button type="button" data-nav="next" aria-label="Next difference">--&gt;</button><button type="button" data-nav="last" aria-label="Last difference">--&gt;|</button></span>
      <label class="chk"><input type="checkbox" id="cw-onlydiff" ${cw.onlyDiff ? 'checked' : ''}> Show only differences</label><button type="button" id="cw-report" ${cw.rows.length ? '' : 'disabled'}>Report...</button>
      <label class="chk"><input type="checkbox" id="cw-sm" ${cw.saveMatches ? 'checked' : ''}> Save Matches</label><button type="button" id="cw-smo" aria-label="Save Matches Options">...</button></div>
    <p class="hint">${esc(cw.notes.join(' '))} To force-match two ${lg ? 'entities (or two attributes of the same entity)' : 'tables'}: select one that exists only in the current model, then right-click one that exists only in the target. ${any ? '' : 'Every resolution is Ignore: nothing will change.'}</p>
    <div id="cw-menu" class="cw-menu" hidden></div>`;
}
// ---- page 6: Generate Modify Database SQL Script File
// The file the script is written to: a full path, by default <reports folder>/<model>.sql; the folder button picks the folder.
const cwScriptName = () => `${cwModelName().replace(/[^\w.-]+/g, '_')}.sql`;
const cwScriptPath = () => (cw.scriptPath !== undefined ? cw.scriptPath : cw.scriptDir ? cw.scriptDir.replace(/[\\/]$/, '') + (cw.scriptDir.includes('\\') && !cw.scriptDir.includes('/') ? '\\' : '/') + cwScriptName() : cwScriptName());
function cwScriptHtml() {
  const isOra = tgt() === 'oracle';
  return `<h4>Generate Modify Database SQL Script File</h4><label class="chk"><input type="radio" name="cw-dest" checked> Generate File to a Folder</label>
    <label>Database Alter Script File: <input id="cw-file" value="${esc(cwScriptPath())}" maxlength="1000"></label><button type="button" id="cw-pick" aria-label="Choose folder">...</button><label class="chk"><input type="radio" name="cw-dest" disabled> Generate File to Git <span class="hint">(not available yet)</span></label>
    <fieldset><legend>Rebuild Options</legend><label class="chk"><input type="checkbox" disabled checked title="Not supported yet"> Rebuild Dependent Procedures</label><label class="chk"><input type="checkbox" data-o="rebuildViews" ${cw.rebuildViews ? 'checked' : ''}> Rebuild Dependent Views</label>
      <label class="chk"><input type="checkbox" disabled checked title="Not supported yet"> Rebuild Dependent Triggers</label><label class="chk"><input type="checkbox" disabled ${isOra ? '' : 'checked'} title="${isOra ? 'Not supported yet' : 'Packages exist on Oracle only'}"> Rebuild Dependent Packages</label>
      <label class="chk"><input type="checkbox" disabled checked title="Not supported yet"> Rebuild Dependent Functions</label></fieldset>
    <fieldset><legend>Pre/Post SQL Options</legend><label class="chk"><input type="checkbox" data-o="pre" ${cw.pre ? 'checked' : ''}> Include Pre SQL for New Objects</label><label class="chk"><input type="checkbox" data-o="post" ${cw.post ? 'checked' : ''}> Include Post SQL for New Objects</label></fieldset>
    <label>Script <textarea id="cw-script" readonly spellcheck="false">${esc(cw.script || '')}</textarea></label>`;
}

function cwRender() {
  const pages = cwPages(), i = pages.indexOf(cw.page), p = cw.page;
  $('cw-body').innerHTML = (p !== 'target' && cw.liveNotes && cw.liveNotes.length ? `<p class="chk-warn cw-live-notes" role="status">${cw.liveNotes.map(esc).join('<br>')}</p>` : '') + { target: cwTargetHtml, model: cwModelHtml, options: cwOptionsHtml, objects: cwObjectsHtml, results: cwResultsHtml, script: cwScriptHtml }[p]();
  if (p === 'target' && $('cw-ssl')) dbSync('cw', cw.target.db);
  $('cw-back').disabled = i === 0;
  const anyRes = cw.rows.some(r => r.res !== 'ignore'), targetRes = cw.rows.some(r => CMP.isTargetRes(r.res));
  $('cw-next').hidden = p === 'script'; $('cw-next').disabled = p === 'model' ? cw.modelPick === undefined : p === 'results' ? !targetRes || cw.level === 'logical' || cwIsLogical() : false;
  $('cw-finish').disabled = p === 'script' ? false : p === 'results' ? !anyRes || (cw.needScript && cw.target.kind === 'sql') : true; // against an SQL file the script page is not optional once something goes into the target: Next is live and Finish grey // results: Finish as soon as a resolution is not Ignore; Next leads to the script page when something goes into the target
  if (p === 'script') { cw.script = cwScriptText().sql; $('cw-script').value = cw.script; }
  $('cw-title').textContent = `Compare and Merge Utility - Page ${i + 1} of ${pages.length}`;
}
// The two lists of objects to compare, as the tables and views the user kept.
function cwFiltered() {
  const keep = (S, tsel, vsel) => ({ ...S, tables: S.tables.filter(t => tsel.has(t.name)), views: S.views.filter(v => vsel.has(v.name)) });
  return [keep(cw.mine, cw.curSel, cw.viewCur), keep(cw.other, cw.tgtSel, cw.viewTgt)];
}
function cwCompare() {
  if (cw.level === 'logical') return cwCompareLogical();
  const [a, b] = cwFiltered(), old = new Map(cw.rows.map(r => [r.id, r.res])), r = CMP.compareModels(a, b, cw.dialect, { props: cwIsLogical() ? CMP.propsWithoutFlags(cw.props) : cw.props, ignoreCase: cw.general.ignoreCase, forced: cw.forced, compareViewSql: cw.isModel });
  if (cw.noCurrent) for (const x of r.rows) x.b = null; // another physical model shares this model's logical model: merging into it would rename things for both
  r.rows.forEach(x => { if (old.has(x.id) && CMP.resolutions(x).includes(old.get(x.id))) x.res = old.get(x.id); });
  if (cwIsLogical()) CMP.markPhysicalOnly(r.rows, cw.mine);
  cw.rows = r.rows; cw.notes = r.notes; cwUpdate();
}
function cwCompareLogical() {
  const old = new Map(cw.rows.map(r => [r.id, r.res])), r = CMP.compareLogical(cw.mine, cw.other, { props: cw.props, ignoreCase: cw.general.ignoreCase, forced: cw.forced, forcedA: cw.forcedA, selCur: cw.curSel, selTgt: cw.tgtSel, all: !cw.onlyDiff });
  r.rows.forEach(x => { if (old.has(x.id) && CMP.resolutions(x).includes(old.get(x.id))) x.res = old.get(x.id); });
  cw.rows = r.rows; cw.notes = r.notes; cwUpdate();
}
const cwUpdate = () => { cw.needScript = cw.level === 'physical' && !cwIsLogical() && cw.rows.some(r => CMP.isTargetRes(r.res)); if (cw.needScript) cw.gen = true; }; // a logical comparison has no script
function cwStrip(items) { // Exclude Definitions: new tables and columns come over without their definitions
  if (!cw.general.noDefs) return items;
  return items.map(it => (it.kind !== 'add-table' && it.kind !== 'add-column' ? it : { ...it, ops: it.ops.filter(o => o.op !== 'comment').map(o => (o.op === 'createTable' ? { ...o, table: { ...o.table, comment: undefined, columns: o.table.columns.map(c => ({ ...c, comment: undefined })) } } : o.op === 'addColumn' ? { ...o, col: { ...o.col, comment: undefined } } : o)) }));
}
// The platform version the script is written for: its string-literal rules (a backslash escape on Redshift, Greenplum) must reach the comment statements.
function cwPf() { try { const X = cw.isModel && cw.otherModel; if (!X) return PLAT.defaultProfile(cw.dialect).id; const p = PLAT.resolve(cw.dialect, X.platform, X.version, X.mapping); return p && p.dialect === cw.dialect ? p.id : undefined; } catch { return undefined; } } // the TARGET's platform (the script runs there): a model carries its own; a SQL file or a live database is picked by plain dialect name (PostgreSQL, not Netezza or Redshift), so its default platform; no platform at all: comments with a backslash become MANUAL notes (compare.js commentSql)
function cwScriptText() {
  const { target } = CMP.chosen(cw.rows);
  const items = cwStrip(target).map(it => (cw.rebuildViews ? it : { ...it, ops: it.ops.filter(o => o.aux !== 'view') })); // (only the views dropped and recreated around a change, marked aux: 'view' in compare.js: the other aux operations, a foreign key dropped and added back, are needed either way)
  return CMP.modifyScript(items, cw.dialect, { target: cw.other, rebuild: true, pre: cw.pre, post: cw.post, rand: () => cw.hex, pf: cwPf() });
}

// ---- moving between pages
async function cwLoadTarget() { // false = stay on the page
  const t = cw.target, k = t.kind; let r;
  cw.isModel = k === 'thisfile' || k === 'file'; cw.noCurrent = k === 'thisfile' && !cwLogicalOK(); cw.dialect = tgt(); cw.models = null; cw.modelPick = undefined; cw.file = null; cw.otherModel = null; cw.liveNotes = []; // (noCurrent: another physical model shares the logical entities, so changing the current one would change both; an independent current model is its own)
  if (k === 'thisfile') {
    cw.models = [...(cwLogicalOK() ? [{ n: 'Logical > Main Model', logical: true, view: cwLogicalView }] : []), ...pmList().filter(p => p.id !== M.pm).map(p => ({ n: p.n, id: p.id, view: () => physicalView(rootOf(M), p.id) }))]; cw.label = 'this model'; // (an independent current model's file: its own lists are the current side, the others derive)
    if (!cw.models.length) { cwErr('This file has no other physical model.'); return false; }
    return true;
  }
  $('cw-next').disabled = true;
  try {
    if (k === 'file') r = await api.pickModel();
    else if (k === 'sql') { cw.dialect = $('cw-dialect').value; t.dialect = cw.dialect; r = await api.importDdl({ dialect: cw.dialect }); }
    else if (t.db === 'sqlite') { r = await api.reverseSqlite(); cw.dialect = 'sqlite'; }
    else { cw.dialect = t.db; r = await api.reverseDb(dbConn('cw', t.db)); $('cw-password').value = ''; }
  } catch (e) { r = { error: String(e.message || e) }; }
  $('cw-next').disabled = false;
  if (!r) return false; // a file dialog was cancelled
  if (r.error) { cwErr(r.error + (r.warnings && r.warnings.length ? '\n' + r.warnings.join('\n') : '')); return false; }
  if (k === 'file' && !cwIsOpen(r.path)) await QLUI.alert(CW_NOT_OPEN);
  if (k === 'file' && cw.level === 'logical') { // Select a Target SubModel: Logical > Main Model and the file's submodels
    const m = r.model, subs = (par, depth) => (m.diagrams || []).filter(d => (d.par || null) === par).flatMap(d => [{ n: d.n, sub: d.id, depth, view: () => m }, ...subs(d.id, depth + 1)]);
    cw.label = base(r.path); cw.file = r; cw.models = [{ n: 'Main Model', depth: 0, view: () => m }, ...subs(null, 1)]; return true;
  }
  if (k === 'file') { const l = r.model.physical || []; cw.label = base(r.path); cw.file = r; cw.models = l.length ? l.map(p => ({ n: p.n, id: p.id, view: () => physicalView(r.model, p.id) })) : [{ n: 'Main Model', view: () => r.model }]; return true; }
  if (!cw.icSet) cw.general.ignoreCase = cw.dialect === 'oracle' || cw.dialect === 'db2'; // Oracle and Db2 write every name in upper case (the model's Customer is their CUSTOMER): Ignore Case starts ticked for them; icSet = the user (or a Quick Launch) chose
  cw.label = r.source ? base(r.source) : `the ${t.db} database`; cw.other = CMP.ownedSchema(r.schema, cw.dialect);
  if (t.db !== 'sqlite') cw.liveNotes = [...(r.read || []).slice(0, 5), ...((r.read || []).length > 5 ? [`... and ${r.read.length - 5} more note(s) of the reader.`] : [])]; // a live database's own notices (the plain-connection notice, the server-version notice) stay on the pages that follow; r.read = what the reader said, before the model conversion
  return cwCheckOther();
}
function cwCheckLogical() { // the target is a logical model: the entities of a submodel are the ones its diagram shows
  const m = cw.models[cw.modelPick], d = m.sub && (m.view().diagrams || []).find(x => x.id === m.sub); cw.other = m.view(); cw.mine = M;
  cw.curSel = new Set(M.e.map(e => e.n)); cw.tgtSel = new Set(cw.other.e.filter(e => !d || d.objs.some(o => o.id === e.id)).map(e => e.n)); cw.forced = []; cw.forcedA = [];
  return true;
}
function cwCheckOther() {
  const bad = CMP.checkSchema(cw.other); // the other side is untrusted input: refuse it if anything in it could become live SQL
  if (bad) { cwErr('Cannot compare: ' + bad + '.'); return false; }
  try { cw.mine = CMP.addModelFacts(activeView(M), physicalSchema(M, null, cw.dialect, undefined, true)); } catch (e) { cwErr(e.message); return false; }
  if (cw.isModel && cw.otherModel) (cwIsLogical() ? CMP.addLogicalFacts : CMP.addModelFacts)(cw.otherModel, cw.other);
  if (cwIsLogical()) cw.mine = CMP.withoutPhysicalOnly(cw.mine); // a Physical Only table is not offered against the logical model
  cw.curSel = new Set(cw.mine.tables.map(t => t.name)); cw.tgtSel = new Set(cw.other.tables.map(t => t.name)); cw.viewCur = new Set(cw.mine.views.map(v => v.name)); cw.viewTgt = new Set(cw.other.views.map(v => v.name));
  return true;
}
async function cwNext() {
  cwErr(); const pages = cwPages(), p = cw.page;
  if (p === 'target') { if (!(await cwLoadTarget())) return; if (!(await cwqModel())) return; }
  else if (p === 'model') {
    const m = cw.models[cw.modelPick]; let v;
    if (cw.level === 'logical') cwCheckLogical();
    else if (cw.target.kind === 'thisfile' && (v = m.view()) && tgt() !== (v.target || 'postgres')) return cwErr(`${m.n} is for another database (${v.target}); only models for the same database can be compared.`);
    else {
      try {
        cw.otherModel = m.view();
        cw.other = physicalSchema(m.id ? cw.file?.model || rootOf(M) : cw.otherModel, m.id, cw.dialect, undefined, true);
      } catch (e) { return cwErr(e.message); }
      if (!cwCheckOther()) return;
    }
  } else if (p === 'objects') cwCompare();
  cwqObjects(); cw.page = pages[pages.indexOf(p) + 1]; if (cw.page === 'options') cw.tab = 'tables'; if (cw.page === 'objects') cw.tab = 'objects'; cwRender();
}
function cwBack() { cwErr(); const pages = cwPages(); cw.page = pages[Math.max(0, pages.indexOf(cw.page) - 1)]; cw.tab = cw.page === 'options' ? 'tables' : 'objects'; cwRender(); }

const cwLopts = () => ({ matchNative: cw.general.matchNative, deleteNative: cw.general.deleteNative, noDefs: cw.general.noDefs, noNotes: cw.general.noNotes, noAtt: cw.general.noAtt });
// Write the script to the file named on the script page: a full path to a .sql file (main checks the folder and the name again).
async function cwWriteScript(text) {
  if (!cw.scriptDir && cw.scriptPath === undefined) { const r = await api.reportDir(); cw.scriptDir = r && r.dir; }
  const full = cwScriptPath().trim(), m = /^(.*)[\\/]([^\\/]+)$/.exec(full);
  if (!m || !/^(\/|[A-Za-z]:[\\/]|\\\\)/.test(m[1] + '/') || !/^[\w][\w.-]{0,95}\.sql$/i.test(m[2])) return { error: 'Type a full path to a file that ends in .sql.' };
  const r = await api.reportWrite({ dir: m[1], files: [{ path: m[2], text: modifyFile(text) }], overwrite: true, open: '' }); // (the file's line endings: modifyFile)
  return r && r.error ? r : { path: full };
}
// Logical models: Merge into Target rewrites the target model FILE after "Do you want to save the changes to <file>?"; Merge into Current changes the open model in one undo step.
// Save Matches: `Save as User-Defined Mappings` writes M.udm for the matched objects of THIS file (an independent physical model's tables and the logical entities they were made from); Universal
// Mappings are not built (no shared server). Written after the merge as its own undo step; Attribute/Column mappings, "Remove mappings when objects are force unmatched" and Replica matches are not built (no replicas here).
function cwSaveMatches() {
  if (!cw.saveMatches) return;
  const o = cw.sm || { match: 'all', type: 'universal', kinds: UDM.KINDS, unmatch: [] };
  if (o.type !== 'user') return toast('Save Matches: Cross-Model Links are not available in Archos DataLabs, so no mappings were written. Choose Save as User-Defined Mappings in the options (...).');
  if (!cwIsLogical()) return toast('Save Matches: only matches between objects of the same file can be saved as User-Defined Mappings, so none were written.');
  if (!o.kinds.some(k => UDM.KINDS_USER.includes(k))) return toast('Save Matches: no object type that User-Defined Mappings keep is ticked, so none were written.');
  const low = x => String(x).toLowerCase(), forced = cw.forced.map(([a, b]) => `${low(a)}|${low(b)}`);
  const pairs = o.match === 'replica' ? [] : UDM.matches(M).filter(p => o.match === 'all' || forced.includes(`${low(p.names[0])}|${low(p.names[1])}`));
  if (o.unmatch.includes('all')) { const ids = new Set(UDM.objects(M).map(x => x.e.id)); M.udm = (M.udm || []).filter(x => !(ids.has(x.a) && ids.has(x.b))); if (!M.udm.length) delete M.udm; }
  const n = UDM.add(M, pairs); if (n || o.unmatch.includes('all')) { commit(); panel(); }
  toast(`Save Matches: ${n} User-Defined Mapping${n === 1 ? '' : 's'} saved.`, true);
}
async function cwFinishLogical() {
  cwErr(); const { target, current } = CMP.chosen(cw.rows), lo = cwLopts();
  if (!target.length && !current.length) return cwErr('Every resolution is Ignore: nothing to do.');
  let merged = null;
  if (target.length) { merged = CMP.mergeIntoFile(cw.file.model, null, target, null, { validate, sync: GLO.sync, apply: (X, its) => CMP.applyLogical(X, its, lo) }); if (merged.error) return cwErr(merged.error); }
  if (merged) {
    if (await ask(`Do you want to save the changes to ${cw.file.path}?`, 'Yes', 'No')) {
      const w = await api.mergeWrite({ path: cw.file.path, model: merged.model, backup: cw.backup, open: cur || '' });
      if (w.error) return cwErr(w.error);
      if (merged.warnings.length) toast(`Saved the changes to ${base(w.path)}. ${merged.warnings.length} warning(s): ${merged.warnings[0]}`); // (says something only when there are warnings)
    } else toast(`${base(cw.file.path)} was not changed.`);
  }
  if (current.length) {
    const backup = snap(), warnings = CMP.applyLogical(M, current, lo); GLO.sync(M); const err = validate(M);
    if (err) { restoreM(backup); return cwErr('The merge would produce an invalid model (' + err + '); nothing was changed in the model.'); }
    sel = null; commit('merge'); panel(); fit();
    toast(`Applied ${current.length} change(s) to the model.${warnings.length ? ' ' + warnings.length + ' warning(s): ' + warnings[0] : ''}`, !warnings.length);
  }
  cwSaveMatches();
  $('cw').close();
}
async function cwFinish() {
  if (cw.level === 'logical') return cwFinishLogical();
  cwErr(); const { target, current } = CMP.chosen(cw.rows), items = cwStrip(current);
  if (!target.length && !items.length) return cwErr('Every resolution is Ignore: nothing to do.');
  let script, merged = null; const toLogical = cwIsLogical();
  if (target.length && !toLogical && cwCanWrite() && cw.upd) { // Merge into Target of a model file: build and check the new file first, so a bad result stops before anything is written
    merged = CMP.mergeIntoFile(cw.file.model, cw.models[cw.modelPick].id, cwStrip(target), cw.dialect, { validate, sync: GLO.sync, activatePhysical, mount: mountOwned, rootOf });
    if (merged.error) return cwErr(merged.error);
  }
  if (target.length && !toLogical) {
    script = cwScriptText(); const r = await cwWriteScript(script.sql);
    if (r.error) return cwErr(r.error);
    toast(`The database modification script file ${base(r.path)} has been created.${script.manual.length ? ` ${script.manual.length} change(s) cannot be generated for ${cw.dialect} and are marked MANUAL.` : ''}`, !script.manual.length);
  }
  if (merged) { // ask before rewriting the target file
    if (await ask(`Do you want to save the changes to ${cw.file.path}?`, 'Yes', 'No')) {
      const w = await api.mergeWrite({ path: cw.file.path, model: merged.model, backup: cw.backup, open: cur || '' });
      if (w.error) return cwErr(`${w.error} The script file was written.`);
      if (merged.warnings.length) toast(`Saved the changes to ${base(w.path)}. ${merged.warnings.length} warning(s): ${merged.warnings[0]}`);
    } else toast(`${base(cw.file.path)} was not changed.`);
  }
  if (items.length || (toLogical && target.length)) {
    const backup = snap(); // a merge is all-or-nothing and one undo step
    mountActive(); // an independent active physical model: the merge writes to the lists that were compared (its own), whichever level is on screen
    const warnings = items.length ? CMP.applyToModel(M, items, cw.dialect) : []; GLO.sync(M);
    if (toLogical && target.length) { // Merge into Target of the logical model: the file's own lists, after the independent model's are written back (so nothing the merge changed there is overwritten)
      const root = rootOf(M); warnings.push(...CMP.applyToModel(root, cwStrip(target), cw.dialect)); GLO.sync(root); M = root; syncMount();
    }
    const err = validate(rootOf(M)) || validate(M) || (isMounted(M) && ownedProblem(rootOf(M), mountedId(M)));
    if (err) { restoreM(backup); syncMount(); return cwErr('The merge would produce an invalid model (' + err + '); nothing was changed in the model.'); }
    sel = null; commit('merge'); panel(); draw(); fit();
    toast(`Applied ${items.length + (toLogical ? target.length : 0)} change(s) to the model.${warnings.length ? ' ' + warnings.length + ' warning(s): ' + warnings[0] : ''}`, !warnings.length);
  }
  cwSaveMatches();
  $('cw').close();
}

// ---- events
const cwSetAll = v => {
  for (const r of cw.rows) {
    if (v === 'safeTarget') { if (CMP.resolutions(r).includes('toTarget')) r.res = 'toTarget'; else if (!r.destructive && CMP.resolutions(r).includes('delTarget')) r.res = 'ignore'; }
    else if (v === 'ignore') r.res = 'ignore';
    else if (CMP.resolutions(r).includes(v)) r.res = v;
    else if (v === 'toTarget' && CMP.resolutions(r).includes('delTarget')) r.res = 'delTarget'; // a target-only object is deleted when everything is merged into the target
    else if (v === 'toCurrent' && CMP.resolutions(r).includes('delCurrent')) r.res = 'delCurrent';
  }
};
$('cw-cancel').addEventListener('click', () => $('cw').close());
$('cw-help').addEventListener('click', () => openHelp('compare'));
$('cw-back').addEventListener('click', cwBack);
$('cw-next').addEventListener('click', cwNext);
$('cw-finish').addEventListener('click', () => { if (cw.page === 'script') cwFinish(); else cwFinish(); });
$('cw-body').addEventListener('change', ev => {
  if (ev.target.dataset.ql) { cwq.handle(ev); return; }
  const t = ev.target; cwErr();
  if (t.name === 'cw-kind') { cw.target.kind = t.value; cwRender(); }
  else if (t.id === 'cw-db') { cw.target.db = t.value; cwRender(); }
  else if (t.id === 'cw-ssl' || t.id === 'cw-auth') dbSync('cw', cw.target.db);
  else if (t.id === 'cw-dialect') cw.target.dialect = t.value;
  else if (t.name === 'cw-model') { cw.modelPick = +t.value; $('cw-next').disabled = false; }
  else if (t.dataset.p) {
    const id = t.dataset.p, kids = n => (n.kids || []).flatMap(k => [k.id && k.impl !== false ? k.id : null, ...kids(k)]).filter(Boolean), find = (ns, id, path = []) => { for (const n of ns) { if (n.id === id) return { n, path }; const r = n.kids && find(n.kids, id, [...path, n]); if (r) return r; } };
    const { n, path } = find(cwTree(), id);
    if (t.checked) { cw.props.add(id); for (const a of path) if (a.id) cw.props.add(a.id); } else { cw.props.delete(id); for (const k of kids(n)) cw.props.delete(k); }
    cwRender();
  } else if (t.id === 'cw-all') { const all = []; const walk = ns => ns.forEach(n => { if (n.id && n.impl !== false) all.push(n.id); if (n.kids) walk(n.kids); }); walk(cwTree()); cw.props = t.checked ? new Set(all) : new Set(); cwRender(); }
  else if (t.dataset.g) { cw.general[t.dataset.g] = t.checked; if (t.dataset.g === 'ignoreCase') cw.icSet = true; if (t.dataset.g === 'matchNative') cwRender(); } // Delete Native follows Match Native
  else if (t.id === 'cw-gen') { cw.gen = t.checked; cw.upd = t.checked && cwCanWrite(); cwRender(); } // Update target model is grey until Generate .sql is ticked, then ticked
  else if (t.dataset.all) { cw[t.dataset.all] = t.checked ? new Set(cwList(t.dataset.all)) : new Set(); cwRender(); }
  else if (t.dataset.pick) { t.checked ? cw[t.dataset.pick].add(t.dataset.n) : cw[t.dataset.pick].delete(t.dataset.n); }
  else if (t.id === 'cw-filter') { cw.filter = t.value; cwRender(); }
  else if (t.id === 'cw-onlydiff') { cw.onlyDiff = t.checked; if (cw.level === 'logical') cwCompare(); cwRender(); }
  else if (t.id === 'cw-sm') { cw.saveMatches = t.checked; cwRender(); }
  else if (t.id === 'cw-setall') { if (t.value) { cwSetAll(t.value); cwUpdate(); } cwRender(); }
  else if (t.dataset.res) { CMP.setResolution(cw.rows, t.dataset.res, t.value); cwUpdate(); cwRender(); }
  else if (t.dataset.fold) {
    const g = cwGroups().tables.find(x => x.name.toLowerCase() === t.dataset.fold); if (g) for (const r of [g.head, ...g.kids].filter(Boolean)) if (CMP.resolutions(r).includes(t.value)) r.res = t.value; else if (t.value === 'ignore') r.res = 'ignore';
    cwUpdate(); cwRender();
  } else if (t.dataset.o) { cw[t.dataset.o] = t.checked; cwRender(); }
});
$('cw-body').addEventListener('input', ev => { if (ev.target.id === 'cw-file') cw.scriptPath = ev.target.value; });
$('cw-body').addEventListener('click', async ev => {
  if (ev.target.closest('[data-ql]')) { cwq.handle(ev); return; }
  if (ev.target.closest('#cw-schemas-load')) { dbSchemas('cw', cw.target.db, cwErr); return; }
  if (ev.target.closest('#cw-pick')) { const r = await api.reportPickDir(); if (r && r.dir && cw) { cw.scriptPath = r.dir.replace(/[\\/]$/, '') + (r.dir.includes('\\') && !r.dir.includes('/') ? '\\' : '/') + cwScriptName(); cwRender(); } return; }
  const tab = ev.target.closest('[data-ctab]'); if (tab) { cw.tab = tab.dataset.ctab; cwRender(); return; }
  if (ev.target.closest('#cw-sqldiff')) return cwSqlDiff();
  if (ev.target.closest('#cw-report')) { $('cwr-err').textContent = ''; $('cwr-ok').disabled = !$('cwr-file').value.trim(); return $('cwr').showModal(); }
  if (ev.target.closest('#cw-smo')) return $('cwsm').showModal();
  const nav = ev.target.closest('[data-nav]');
  if (nav) {
    const ids = [...$('cw-grid').querySelectorAll('tr[data-rid]')].map(r => r.dataset.rid); if (!ids.length) return;
    const at = ids.indexOf(cw.sel), to = { first: 0, last: ids.length - 1, next: Math.min(ids.length - 1, at + 1), prev: Math.max(0, at < 0 ? 0 : at - 1) }[nav.dataset.nav];
    cw.sel = ids[to]; cwRender(); const el = $('cw-grid').querySelector('tr.sel'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' }); return;
  }
  const menu = ev.target.closest('#cw-menu button');
  if (menu && menu.dataset.act === 'expandall') { cw.rows.filter(x => x.parent === menu.dataset.rid && cwFoldable(x)).forEach(x => cw.open.add(x.id)); cwRender(); return; } // Expand on an entity opens the property rows of its attributes and relationships
  if (menu && (menu.dataset.act === 'expand' || menu.dataset.act === 'collapse')) { menu.dataset.act === 'expand' ? cw.open.add(menu.dataset.rid) : cw.open.delete(menu.dataset.rid); cwRender(); return; }
  if (menu) {
    const p = menu.dataset.pair.split('\n'), same = (u, v) => u.length === v.length && u.every((x, i) => x === v[i]);
    if (p.length === 3) { if (menu.dataset.act === 'match') cw.forcedA.push(p); else cw.forcedA = cw.forcedA.filter(x => !same(x, p)); } // an attribute pair: [entity, current attribute, target attribute]
    else if (menu.dataset.act === 'match') cw.forced.push(p); else cw.forced = cw.forced.filter(x => !same(x, p));
    cwCompare(); cwRender(); return;
  }
  const row = ev.target.closest('tr[data-rid]'); if (row && ev.target.tagName !== 'SELECT') { cw.sel = row.dataset.rid; cwRender(); }
});
$('cw-body').addEventListener('contextmenu', ev => { // Force Match: the current object stays selected, right-click the target object: tables / entities and, in one entity, attributes
  const row = ev.target.closest('tr[data-rid]'); if (!row || cw.page !== 'results') return; ev.preventDefault();
  const r = cw.rows.find(x => x.id === row.dataset.rid), s = cw.rows.find(x => x.id === cw.sel), menu = $('cw-menu'), lg = cw.level === 'logical'; let act = null, pair;
  const kindOf = x => (lg ? x.cls : /^T\|/.test(x.id) ? 'entity' : null), parentCur = x => { const p = cw.rows.find(y => y.id === x.parent); return p && p.cur; };
  const forcedHere = !r ? null : !lg ? (r.kind === 'rename-table' && cw.forced.find(([c, t]) => c.toLowerCase() === String(r.cur).toLowerCase() && t.toLowerCase() === String(r.tgt).toLowerCase()))
    : r.kind === 'entity' ? cw.forced.find(([c, t]) => c === r.cur && t === r.tgt) : r.kind === 'attr' ? cw.forcedA.find(([e, c, t]) => e === parentCur(r) && c === r.cur && t === r.tgt) : null;
  if (forcedHere) { act = 'unmatch'; pair = forcedHere; }
  else if (r && s && r !== s && kindOf(r) && kindOf(r) === kindOf(s) && s.side === 'cur' && r.side === 'tgt' && (kindOf(r) === 'entity' || (kindOf(r) === 'attr' && s.parent === r.parent))) { act = 'match'; pair = kindOf(r) === 'attr' ? [parentCur(r), s.cur, r.tgt] : [s.cur, r.tgt]; }
  const fold = r && cwFoldable(r) && cw.rows.some(x => x.parent === r.id) ? `<button type="button" data-act="${cw.open.has(r.id) ? 'collapse' : 'expand'}" data-rid="${esc(r.id)}">${cw.open.has(r.id) ? 'Collapse' : 'Expand'}</button>` : ''; // (Expand and Collapse are the only items on an attribute)
  const isEnt = r && kindOf(r) === 'entity'; // an entity or table row: Match Objects, Unmatch Objects (grey unless it applies), Expand; an attribute row has Expand only
  if (!act && !fold && !isEnt) { menu.hidden = true; return; }
  const one = (a, label) => (act === a ? `<button type="button" data-act="${a}" data-pair="${esc(pair.join('\n'))}">${label}</button>` : `<button type="button" disabled>${label}</button>`);
  menu.innerHTML = isEnt ? one('match', 'Match Objects') + one('unmatch', 'Unmatch Objects') + (lg && cw.rows.some(x => x.parent === r.id && cwFoldable(x) && cw.rows.some(y => y.parent === x.id)) ? `<button type="button" data-act="expandall" data-rid="${esc(r.id)}">Expand</button>` : '<button type="button" disabled>Expand</button>')
    : fold + (act ? `<button type="button" data-act="${act}" data-pair="${esc(pair.join('\n'))}">${act === 'match' ? 'Match Objects' : 'Unmatch Objects'}</button>` : ''); menu.hidden = false;
  const box = $('cw-body').getBoundingClientRect(); menu.style.left = ev.clientX - box.left + 'px'; menu.style.top = ev.clientY - box.top + 'px';
});
$('cw').addEventListener('close', () => { if ($('cw-password')) $('cw-password').value = ''; cw = null; });

// Open the wizard. The level is the open model's: Model level = Physical compares physical models, anything else compares LOGICAL models.
// preset: {pm: name of the other physical model} starts at page 2 (the Physical Models dialog's "Compare with active"), always physical.
function openCompare(preset) {
  cw = cwDefault(preset && preset.pm || VIEW === 'physical' ? 'physical' : 'logical'); cwErr(); cwq.reset();
  if (cw.level === 'physical' && preset && preset.pm) cw.target.kind = 'thisfile';
  if (cw.level === 'physical' && !pmList().some(p => p.id !== M.pm)) cw.target.kind = 'file';
  api.reportDir().then(r => { if (cw && r && r.dir) cw.scriptDir = r.dir; });
  cw.page = 'target'; cwRender(); $('cw').showModal();
  if (preset && preset.pm) cwNext().then(() => { const i = cw && cw.models ? cw.models.findIndex(x => x.n === preset.pm) : -1; if (i >= 0) { cw.modelPick = i; cwRender(); } });
}
