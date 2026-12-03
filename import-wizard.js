// Import From SQL File, a single-page dialog: the file, the target database (empty until chosen), the inference options (all off),
// then a log with Save to File. The result is a NEW model holding logical and physical names that are the SQL names verbatim. A page script loaded after app.js.
// Not built: JSON nested-object choices, Dimensional, "Use Physical Parser", custom datatypes for unsupported types.
// The platform list is our 8 platforms. `Infer Foreign Keys from Indexes` is greyed for a platform without indexes (Snowflake; Databricks too, it has none either).
// The Initial Layout buttons run that Layout command on the new model (Hierarchical, the default, keeps the importer's placement).
// The file comes from a native dialog (the page never supplies a path), so the target database is chosen BEFORE the file: the platform decides how the file is read.
let isq = null;
const ISQL_INFER = [['pk', 'Infer Primary Keys'], ['fkIdx', 'Infer Foreign Keys from Indexes'], ['fkName', 'Infer Foreign Keys from Names'], ['dom', 'Infer Domains (Create a Domain for each Column)']];
const ISQL_LAYOUTS = [['Circular', 'circular'], ['Orthogonal', 'orthogonal'], ['Tree', 'tree'], ['Hierarchical', 'hierarchical'], ['Symmetric', 'symmetric']];
const isqlName = () => base(isq.file.source).replace(/\.[^.]*$/, '');
function isqlRender() {
  const ok = isq.file && isq.platform, o = isq.o;
  $('isql-body').innerHTML = `<label>Select a Database SQL File<span class="isql-row"><input id="isql-path" readonly value="${esc(isq.file ? isq.file.source : '')}" aria-label="SQL file"><button type="button" id="isql-choose" ${isq.platform ? '' : 'disabled title="Choose the target database first"'}>Choose…</button></span></label>
    <label>Select the target database <select id="isql-platform"><option value=""></option>${DIALECTS.map(d => `<option value="${d}" ${isq.platform === d ? 'selected' : ''}>${esc(PLATFORM[d])}</option>`).join('')}</select></label>
    <p>These options infer relationships between entities when the script declares none.</p>
    ${ISQL_INFER.map(([k, l]) => `<label class="chk"><input type="checkbox" data-i="${k}" ${o[k] ? 'checked' : ''} ${k === 'fkIdx' && LAKE[isq.platform] ? 'disabled title="This platform has no indexes"' : ''}> ${l}</label>${k === 'fkName' ? `<label class="chk" style="margin-left:22px"><input type="checkbox" data-i="ic" ${o.ic ? 'checked' : ''} ${o.fkName ? '' : 'disabled'}> Ignore Case</label>` : ''}`).join('')}
    <fieldset disabled><legend>How should repeated elements be handled?</legend><label class="chk"><input type="radio" name="isql-rep"> Create a new nested object for each</label><label class="chk"><input type="radio" name="isql-rep" checked> Combine into single nested object</label></fieldset>
    <fieldset><legend>Select the Initial Layout Option</legend><div class="isql-layout">${ISQL_LAYOUTS.map(([l, v]) => `<label class="chk"><input type="radio" name="isql-lay" data-lay="${v}" ${(o.lay || 'hierarchical') === v ? 'checked' : ''}> ${l}</label>`).join('')}</div></fieldset>
    <fieldset><legend>What kind of physical model is this?</legend><label class="chk"><input type="radio" name="isql-pt" checked> Relational</label><label class="chk"><input type="radio" name="isql-pt" disabled title="Not available yet"> Dimensional</label></fieldset>
    <fieldset disabled><legend>Select the Logical View Parser Option</legend><label class="chk"><input type="checkbox"> Use Physical Parser</label></fieldset>
    <label class="chk"><input type="checkbox" disabled> Create custom datatypes for unsupported types</label>
    <p class="hint">${isq.file ? `${isq.file.schema.tables.length} table(s), ${isq.file.schema.views.length} view(s) read from the file.` : 'Choose the target database, then the file.'}</p>`;
  $('isql-ok').disabled = !ok; $('isql-err').textContent = isq.err || '';
}
let isqLast = ''; // the target database of the last import this session: the dialog reopens on it; the file is chosen anew (it comes from a native dialog only)
function openImportSql() { isq = { platform: isqLast, file: null, o: {}, err: '' }; isqlRender(); $('isql').showModal(); }
$('isql-body').addEventListener('change', ev => {
  const t = ev.target; isq.err = '';
  if (t.id === 'isql-platform') { isq.platform = t.value; isq.file = null; if (LAKE[t.value]) isq.o.fkIdx = false; } else if (t.dataset.lay) isq.o.lay = t.dataset.lay; else if (t.dataset.i) isq.o[t.dataset.i] = t.checked;
  isqlRender();
});
$('isql-body').addEventListener('click', async ev => {
  if (ev.target.id !== 'isql-choose') return;
  let r; try { r = await api.importDdl({ dialect: isq.platform }); } catch (e) { r = { error: String(e.message || e) }; }
  if (!r) return; if (r.error) { isq.err = r.error + (r.warnings && r.warnings.length ? '\n' + r.warnings.join('\n') : ''); isq.file = null; } else { isq.file = r; isq.err = ''; }
  isqlRender();
});
$('isql-cancel').addEventListener('click', () => $('isql').close());
$('isql-help').addEventListener('click', () => openHelp('import'));
// Tables and indexes in the order the script declares them: an index written inside CREATE TABLE follows its table, a CREATE INDEX statement stands where the script puts it (a script that ends with all its CREATE INDEX lines logs them last).
function sqlImportLog(schema, order) {
  const tbl = new Map(schema.tables.map(t => [t.name, t])), seen = new Set(), out = [], stmt = new Set((order || []).filter(o => o.index).map(o => o.table + '\u0000' + o.index));
  for (const o of order || []) {
    if (o.index) { const t = tbl.get(o.table); if (t && t.indexes.some(i => i.name === o.index)) out.push(`Index: ${o.index}`); } else if (tbl.has(o.table) && !seen.has(o.table)) { const t = tbl.get(o.table); seen.add(o.table); out.push(`Table: ${t.name}`, ...t.indexes.filter(i => !stmt.has(t.name + '\u0000' + i.name)).map(i => `Index: ${i.name}`)); }
  }
  for (const t of schema.tables) if (!seen.has(t.name)) out.push(`Table: ${t.name}`, ...t.indexes.map(i => `Index: ${i.name}`)); // a source with no statement order (or a table the order missed)
  return out;
}
async function isqlRun() {
  const d = isq.platform, S = JSON.parse(JSON.stringify(isq.file.schema)), o = isq.o, notes = [];
  if (o.pk) { const n = INF.inferPrimaryKeys(S); notes.push(`Inferred ${n} primary key(s).`); }
  if (o.fkIdx) { const n = INF.inferFkFromIndexes(S); notes.push(`Inferred ${n} foreign key(s) from indexes.`); }
  if (o.fkName) { const n = INF.inferFkFromNames(S, !!o.ic); notes.push(`Inferred ${n} foreign key(s) from names.`); }
  let r; try { r = schemaToModel(S, d, OPTS.cur['co.re']); } catch (e) { isq.err = e.message; return isqlRender(); }
  const model = r.model; model.name = isqlName();
  if (o.dom) { const n = INF.inferDomains(model, uid); notes.push(`Created ${n} domain(s).`); }
  const warnings = [...isq.file.warnings, ...r.warnings.filter(w => !isq.file.warnings.includes(w))];
  const P0 = isq.file.schema, // the log lists what the file declared: inference may take a unique index as the key (it is still listed)
    procs = model.procs || [], lines = [...sqlImportLog(P0, isq.file.order), // the log follows the script's statement order
    ...(procs.some(p => p.kind !== 'trigger') ? ['Generating Procedures ...', ...procs.filter(p => p.kind !== 'trigger').map(p => `   Procedure: ${p.n}`)] : []),
    ...(procs.some(p => p.kind === 'trigger') ? ['Generating Triggers ...', ...procs.filter(p => p.kind === 'trigger').map(p => `   Trigger: ${p.n}`)] : []),
    ...notes, ...warnings.map(w => `Warning: ${w}`), '', `SQL import complete: ${isq.file.statements || 0} statements processed`];
  $('isql').close(); isqLast = d; const nd = intoDoc(model, null, true, warnings); if (nd) nd.title = model.name; /* a new document, its tab named after the file */ if (o.lay && o.lay !== 'hierarchical') CMDS['layout_' + o.lay](); else layoutImported();
  $('isql-note').textContent = warnings.length ? 'The import finished with errors or warnings. See the log for details.' : '';
  $('isql-text').value = lines.join('\n'); $('isql-log').showModal();
}
$('isql-ok').addEventListener('click', isqlRun);
$('isql-close').addEventListener('click', () => $('isql-log').close());
$('isql-print').addEventListener('click', () => printText($('isql-text').value));
$('isql-save').addEventListener('click', async () => { const r = await api.exportText({ name: 'sql-import.log', text: $('isql-text').value }); if (r && r.error) toast(r.error); else if (r) toast('Log saved.', true); });
