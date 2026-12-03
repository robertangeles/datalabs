// Reverse Engineer Wizard pages 2-5. Page 1 is the connection dialog (app.js): its Next button reads
// the database or file and comes here; its Import button imports everything at once, as before. 2 Include (which kinds of object), 3 the objects of each kind (Available / Selected), 4 inference,
// dependencies and initial layout, 5 model type and the summary of the selected objects. Finish is on pages 3-5 (grey on page 2). The selection is reverse.js (restrictSchema).
// Only what our sources hold is offered: tables and views (SQLite, PostgreSQL, MySQL, SQL Server, Oracle). Not built: the other object kinds (system tables and views, triggers, procedures, sequences,
// synonyms, users, roles ...), object permissions and Capacity Planning, "Reverse Engineer Other Dependencies", the Logical View Parser option, embedded JSON, repeated elements, Dimensional,
// the naming standards template and custom datatypes of page 5, Quick Launch files. View Dependencies: a kept view's unselected parents are added after a warning at Finish; the source's own dependency list says what a view reads (PostgreSQL; else its text is scanned).
// the Include list shows only what we read and starts with user tables only; the page-1 Import button keeps tables AND views.
const RV_KINDS = [['tables', 'Tables'], ['views', 'Views']]; // the only user-visible object-kind words of this wizard
let rv = null; // {kind, res, page, inc: {tables, views}, sel: {tables: Set, views: Set}, o, tab, filter}
const rvDialect = () => rv.res.model.target;
function rvStart(res, kind) {
  const db = kind === 'sqlite' ? base(res.source || '') : `${$('imp-host').value.trim()}:${$('imp-port').value.trim() || DBK[kind].port}`;
  rvEnsure();
  const owners = [...new Set(res.schema.tables.filter(t => !t.dep).map(t => t.schema).filter(Boolean))]; // several schemas in one run: each table carries its schema
  rv = { kind, res, page: 2, db, owner: owners.length ? owners.join(', ') : DBK[kind] && DBK[kind].multi ? ($('imp-schema').value.trim() || DBK[kind].schema || '') : kind === 'mysql' ? $('imp-database').value.trim() : '', inc: { tables: true, views: false },
    sel: { tables: new Set(res.schema.tables.filter(t => !t.dep).map(qname)), views: new Set(res.schema.views.map(qname)) }, o: { pk: false, fkIdx: false, fkName: false, ic: false, dom: false, deps: true, layout: 'hierarchical' }, tab: 'tables', filter: 'all' };
  rvRender(); $('rv').showModal();
}
const rvLabel = n => (DBK[rv.kind] && DBK[rv.kind].multi && rv.owner && !rv.owner.includes(',') && n.startsWith(rv.owner + '.') ? n.slice(rv.owner.length + 1) : n); // one owner chosen: bare names (the names stay qualified inside when a view pulled in a table of another schema)
const rvKindsOn = () => RV_KINDS.map(k => k[0]).filter(k => rv.inc[k]);
const rvNames = k => (k === 'tables' ? rv.res.schema.tables.filter(t => !t.dep) : rv.res.schema.views).map(qname); // (dep: a table of another schema that only a view reads: not offered, pulled in with that view) // schema.name when the run reads several schemas
// the schema this run will build: the chosen kinds and objects, plus what a chosen view reads
function rvSchema() {
  const S = JSON.parse(JSON.stringify(rv.res.schema)), pick = k => (rv.inc[k] ? rvNames(k).filter(n => rv.sel[k].has(n)) : []);
  return restrictSchema(S, { tables: pick('tables'), views: pick('views'), deps: rv.o.deps });
}
const rvOpt = (k, label, dis) => `<label class="chk"><input type="checkbox" data-rv="${k}" ${rv.o[k] ? 'checked' : ''} ${dis ? 'disabled' : ''}> ${esc(label)}</label>`;
function rvTake() { // the page on screen -> state
  const b = $('rv').querySelector('.g4-body'); if (rv.page === 2) for (const [k] of RV_KINDS) rv.inc[k] = b.querySelector(`[data-rvinc="${k}"]`).checked;
  else if (rv.page === 4) { for (const k of ['pk', 'fkIdx', 'fkName', 'ic', 'dom', 'deps']) rv.o[k] = b.querySelector(`[data-rv="${k}"]`).checked; const l = b.querySelector('[name="rv-lay"]:checked'); if (l) rv.o.layout = l.value; }
  else if (rv.page === 5) rv.filter = b.querySelector('[data-rv="filter"]').value;
}
// ---- Quick Launch: page 1 has only a path field, "..." and Go!; there is no save. A file (quicklaunch.js, wizard "reverse") holds the include kinds and options (settings) and the object names (objects);
// Go! applies both and jumps to the summary; names this source lacks are dropped silently. The box sits on the first page of this wizard (the data source page before it is the Import dialog).
const rvqHtml = () => `<fieldset class="ql"><legend>Wizard Quick Launch</legend><div class="rrow"><label>Select Settings <input data-rvql="path" readonly value="${esc(rv.qlPath || '')}" aria-label="Quick Launch file"></label> <button type="button" data-rvql="pick" aria-label="Choose a Quick Launch file">...</button> <button type="button" data-rvql="go" ${rv.ql ? '' : 'disabled'}>Go!</button></div></fieldset>`;
async function rvqClick(k) {
  const err = $('rv').querySelector('p.chk-error');
  if (k === 'pick') {
    const r = await api.qlOpen({ ext: QL.WIZ.reverse.ext }); if (!r || !rv) return; if (r.error) { err.textContent = r.error; return; }
    const p = QL.parse(r.text, 'reverse'); if (p.error) { rv.ql = null; rv.qlPath = ''; rvRender(); err.textContent = p.error; return; } rv.ql = p; rv.qlPath = r.path; rvRender();
  } else if (k === 'go' && rv.ql) {
    const { settings: s, objects: ob } = rv.ql, names = a => (Array.isArray(a) ? a.filter(x => typeof x === 'string') : []);
    if (s.inc && typeof s.inc === 'object') for (const [key] of RV_KINDS) if (typeof s.inc[key] === 'boolean') rv.inc[key] = s.inc[key];
    if (s.o && typeof s.o === 'object') { for (const key of ['pk', 'fkIdx', 'fkName', 'ic', 'dom', 'deps']) if (typeof s.o[key] === 'boolean') rv.o[key] = s.o[key]; if (LAYOUT.STYLES.some(([v]) => v === s.o.layout && !['global', 'incremental'].includes(v))) rv.o.layout = s.o.layout; }
    for (const [key] of RV_KINDS) if (Array.isArray(ob[key])) rv.sel[key] = new Set(names(ob[key]).filter(n => rvNames(key).includes(n)));
    rv.page = 5; rvRender();
  }
}
function rvRender() {
  const b = $('rv').querySelector('.g4-body'), S = rv.res.schema; $('rv').querySelector('h3').textContent = `Reverse Engineer Wizard - Page ${rv.page} of 5`; $('rv').querySelector('p.chk-error').textContent = '';
  if (rv.page === 2) b.innerHTML = `<div class="g4-two" style="grid-template-columns:1fr 1fr"><div><label>Datasource Name <input readonly value="${esc(rv.db)}"></label><label>Datasource Type <input readonly value="${esc(PLATFORM[rvDialect()] || rvDialect())}"></label>
    ${rv.owner ? `<label>${rv.kind === 'mysql' ? 'Database' : 'Owner'} List <input readonly value="${esc(rv.owner)}"></label>` : ''}</div>
    <fieldset><legend>Include</legend>${RV_KINDS.map(([k, l]) => `<label class="chk"><input type="checkbox" data-rvinc="${k}" ${rv.inc[k] ? 'checked' : ''}> ${l} (${rvNames(k).length})</label>`).join('')}
    <div class="g4-row"><button type="button" data-rvall="1">Select All</button><button type="button" data-rvall="0">Deselect All</button></div>
    <p class="hint">Other kinds of object (triggers, procedures, sequences, users ...) are not read from this source.</p></fieldset></div>${rvqHtml()}`;
  else if (rv.page === 3) {
    const kinds = rvKindsOn(); if (!kinds.includes(rv.tab)) rv.tab = kinds[0];
    const list = (k, side) => `<select multiple size="12" data-rvlist="${side}" aria-label="${side === 'a' ? 'Available' : 'Selected'} objects">${rvNames(rv.tab).filter(n => rv.sel[rv.tab].has(n) === (side === 's')).map(n => `<option value="${esc(n)}">${esc(rvLabel(n))}</option>`).join('')}</select>`;
    b.innerHTML = kinds.length ? `<p>Choose the database objects to reverse engineer.</p><div class="g4-row" role="tablist">${kinds.map(k => `<button type="button" role="tab" aria-selected="${rv.tab === k}" data-rvtab="${k}" ${rv.tab === k ? 'style="font-weight:600"' : ''}>${RV_KINDS.find(x => x[0] === k)[1]}</button>`).join('')}</div>
      <div class="g4-two"><div>Available Objects${list(rv.tab, 'a')}</div><div class="g4-mid"><button type="button" data-rvmv="all" aria-label="Select all objects">&gt;&gt;</button><button type="button" data-rvmv="add" aria-label="Select the chosen objects">&gt;</button><button type="button" data-rvmv="rm" aria-label="Remove the chosen objects">&lt;</button><button type="button" data-rvmv="none" aria-label="Remove all objects">&lt;&lt;</button></div><div>Selected Objects${list(rv.tab, 's')}</div></div>`
      : '<p class="hint">Nothing is included: go Back and tick Tables or Views.</p>';
  } else if (rv.page === 4) b.innerHTML = `<p>These options infer relationships between entities when the database declares none.</p>
    ${ISQL_INFER.map(([k, l]) => `<label class="chk"><input type="checkbox" data-rv="${k}" ${rv.o[k] ? 'checked' : ''}> ${l}</label>${k === 'fkName' ? `<label class="chk" style="margin-left:22px"><input type="checkbox" data-rv="ic" ${rv.o.ic ? 'checked' : ''}> Ignore Case</label>` : ''}`).join('')}
    <p>These options also bring in the objects that your selection depends on.</p>${rvOpt('deps', 'Reverse Engineer View Dependencies')}<label class="chk"><input type="checkbox" disabled> Reverse Engineer Other Dependencies (e.g. Procedures, Triggers, etc)</label>
    <fieldset><legend>Select the Initial Layout Option</legend><div class="g4-row">${LAYOUT.STYLES.filter(([v]) => !['global', 'incremental'].includes(v)).map(([v, l]) => `<label class="chk"><input type="radio" name="rv-lay" value="${v}" ${rv.o.layout === v ? 'checked' : ''}> ${esc(l.replace(/ Layout$/, ''))}</label>`).join('')}</div></fieldset>`;
  else { // 5
    const rs = rvSchema(), rows = [...(rv.filter !== 'views' ? rs.schema.tables.map(t => ['Table', t.schema || rv.owner, t.name]) : []), ...(rv.filter !== 'tables' ? rs.schema.views.map(v => ['View', v.schema || rv.owner, v.name]) : [])];
    b.innerHTML = `<fieldset><legend>What kind of physical model is this?</legend><label class="chk"><input type="radio" checked> Relational</label><label class="chk"><input type="radio" disabled title="Not available yet"> Dimensional</label></fieldset>
      <label>Summary of Selected Objects <select data-rv="filter">${[['all', 'All'], ['tables', 'Tables'], ['views', 'Views']].map(([v, l]) => `<option value="${v}" ${rv.filter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      <div class="g4-res"><table><tr><th>Object Type</th><th>Owner</th><th>Object Name</th></tr>${rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('') || '<tr><td colspan="3" class="hint">Nothing is selected.</td></tr>'}</table></div>
      ${rs.added.length ? `<p class="hint">${rs.added.length} object(s) are included because a selected view reads them: ${esc(rs.added.slice(0, 8).join(', '))}${rs.added.length > 8 ? ' ...' : ''}.</p>` : ''}`;
  }
  const any = rvSchema().schema; $('rv-next').disabled = rv.page === 5; $('rv-finish').disabled = rv.page === 2 || !(any.tables.length || any.views.length);
}
async function rvFinish() {
  rvTake(); const err = $('rv').querySelector('p.chk-error'), { schema: S } = rvSchema(), o = rv.o, dialect = rvDialect(), notes = [];
  if (o.pk) notes.push(`Inferred ${INF.inferPrimaryKeys(S)} primary key(s).`);
  if (o.fkIdx) notes.push(`Inferred ${INF.inferFkFromIndexes(S)} foreign key(s) from indexes.`);
  if (o.fkName) notes.push(`Inferred ${INF.inferFkFromNames(S, !!o.ic)} foreign key(s) from names.`);
  const why = rvSchema().why; // a kept view reads something that was not selected (Reverse Engineer View Dependencies is on): say so, then add it
  if (why.length && !(await ask(`${why.slice(0, 6).map(([v, n]) => `The view ${v} reads ${n}, which was not selected.`).join('\n')}${why.length > 6 ? `\n... and ${why.length - 6} more.` : ''}\nReverse Engineer View Dependencies is on, so ${why.length === 1 ? 'it is' : 'they are'} added to the model.`, 'OK', 'Cancel'))) return;
  let r; try { r = schemaToModel(S, dialect, OPTS.cur['co.re']); } catch (e) { err.textContent = e.message; return; }
  const model = r.model; if (o.dom) notes.push(`Created ${INF.inferDomains(model, uid)} domain(s).`);
  const warnings = [...rv.res.read, ...r.warnings, ...notes];
  $('rv').close(); intoDoc(model, null, true, warnings); // a new document
  let crowd = ''; if (o.layout !== 'hierarchical') { await layoutApply(o.layout); crowd = crowdNote(); } else crowd = layoutImported(); // (the hierarchical default: Auto-Arrange for the boxes as drawn)
  toast(`Imported ${model.e.length} table(s), ${model.r.length} relationship(s), ${model.views.length} view(s).${warnings.length ? ` ${warnings.length} note(s) in the side panel.` : ''}${crowd ? ' ' + crowd : ''}`, true);
  rv = null;
}
function rvEnsure() {
  if ($('rv')) return;
  const d = g4Dialog('rv', 'Reverse Engineer Wizard'); d.querySelector('menu').innerHTML = '<button type="button" id="rv-cancel">Cancel</button><button type="button" id="rv-help">Help</button><button type="button" id="rv-back">Back</button><button type="button" id="rv-next">Next</button><button type="button" id="rv-finish">Finish</button>';
  d.addEventListener('click', ev => {
    const t = ev.target.closest('button'); if (!t || !rv) return;
    if (t.dataset.rvql) { rvTake(); rvqClick(t.dataset.rvql); return; }
    if (t.dataset.rvall !== undefined) d.querySelectorAll('[data-rvinc]').forEach(i => (i.checked = t.dataset.rvall === '1'));
    else if (t.dataset.rvtab) { rv.tab = t.dataset.rvtab; rvRender(); }
    else if (t.dataset.rvmv) { const set = rv.sel[rv.tab], op = t.dataset.rvmv, pick = side => [...d.querySelectorAll(`[data-rvlist="${side}"] option:checked`)].map(o => o.value);
      if (op === 'all') rvNames(rv.tab).forEach(n => set.add(n)); else if (op === 'none') set.clear(); else if (op === 'add') pick('a').forEach(n => set.add(n)); else pick('s').forEach(n => set.delete(n)); rvRender(); }
  });
  d.addEventListener('change', ev => { if (rv && ev.target.dataset.rv === 'filter') { rvTake(); rvRender(); } });
  $('rv-cancel').addEventListener('click', () => { d.close(); rv = null; }); $('rv-help').addEventListener('click', () => openHelp('import'));
  $('rv-back').addEventListener('click', () => { rvTake(); if (rv.page === 2) { d.close(); imp.showModal(); } else { rv.page--; rvRender(); } });
  $('rv-next').addEventListener('click', () => { rvTake(); rv.page++; rvRender(); });
  $('rv-finish').addEventListener('click', rvFinish);
}
