// Built-in example macros: DATA ONLY (folder + name + the source of a function body). They run through automation.js, in the sandbox, only when the user clicks Run.
// A macro sees `model`, `tools`, `print`, `output`, `inputs` and `context` (see automation.js, MACRO_HEADER below).
// The samples are listed as Sample Automation Scripts > <folder> > <script>; they are JavaScript, written for this project.
// A macro declares each question in a header comment `// @prompt <key> = <label>` and the app asks before it runs, passing the answers as `inputs.<key>`.
// `context` = {level: 'logical' | 'physical', selection: {entities: [id]}, submodel: id of the active sub model or ''}: what a macro reads from the active diagram.
// `view({zoom, disp, select})` asks the page for what is not in the model: the zoom in percent, display options of the diagram on screen, the selected entities (see automation.js).
// A macro declares its dialog in header comments: `// @prompt key = label` (a text box; inputs.key is the text), `// @check key = label` (a check box; inputs.key is true/false),
// `// @choice key = label | first | second ...` (radio buttons, the first is the default; inputs.key is the chosen text).
// `// @check key = label | on` starts the box ticked. `// @group <caption>` puts the check boxes that follow in a captioned group (until the next group or choice).
const MACRO_PROMPT = /^\/\/ @(?:(prompt|check|choice) (\w{1,30}) = (.{1,200})|(group) (.{1,100}))$/gm;
const MACRO_PROMPTS = code => [...String(code).matchAll(MACRO_PROMPT)].map(m => {
  if (m[4]) return { type: 'group', label: m[5].trim() };
  if (m[1] === 'prompt') return { key: m[2], label: m[3].trim() };
  if (m[1] === 'check') { const on = /\s*\|\s*on$/.test(m[3]); return { key: m[2], label: m[3].replace(/\s*\|\s*on$/, '').trim(), type: 'check', ...(on ? { on: true } : {}) }; } // `| on` = the box starts ticked
  const [label, ...choices] = m[3].split('|').map(x => x.trim()); return { key: m[2], label, type: 'choice', choices: choices.filter(Boolean).slice(0, 8) };
});
const MACRO_HEADER = (inputs, context) => `const inputs = Object.freeze(${JSON.stringify(inputs || {})}), context = Object.freeze(${JSON.stringify(context || { level: 'logical', selection: { entities: [] } })});\n`;
const MACRO_FOLDERS = ['Naming and Structure', 'Documentation', 'Diagram Layout', 'Checks and Extras'];
const MACRO_EXAMPLES = [
    { folder: MACRO_FOLDERS[0], name: 'Prefix All Entity Names', code: `// @prompt prefix = Text to put before each name:
// Puts the text in front of every entity name (logical model) or table name (physical model).
const prefix = inputs.prefix;
if (!prefix) print('No prefix was entered.');
else {
  for (const e of model.e) { if (context.level === 'physical') e.pn = prefix + tools.tname(e); else e.n = prefix + e.n; }
  print('Added the prefix ' + prefix + ' to ' + model.e.length + ' ' + (context.level === 'physical' ? 'table' : 'entity') + ' name(s).');
}
` },
    { folder: MACRO_FOLDERS[0], name: 'Prefix Selected Entity Names', code: `// @prompt prefix = Text to put before each name:
// Same as Prefix All Entity Names, for the entities selected on the diagram only.
const prefix = inputs.prefix, ids = new Set(context.selection.entities);
if (!ids.size) print('Select the entities first.');
else if (!prefix) print('No prefix was entered.');
else {
  for (const e of model.e) if (ids.has(e.id)) { if (context.level === 'physical') e.pn = prefix + tools.tname(e); else e.n = prefix + e.n; }
  print('Added the prefix ' + prefix + ' to ' + ids.size + ' name(s).');
}
` },
    { folder: MACRO_FOLDERS[3], name: 'Add created_at / updated_at to every entity', code: `// Adds created_at and updated_at (TIMESTAMP, NOT NULL, default CURRENT_TIMESTAMP) to every entity that lacks them.
let n = 0;
for (const e of model.e) {
  for (const name of ['created_at', 'updated_at']) {
    if (e.a.some(a => a.n.toLowerCase() === name)) continue;
    tools.addAttribute(model, e.id, { n: name, t: 'TIMESTAMP', nn: true, def: 'CURRENT_TIMESTAMP' });
    n++;
  }
}
print('Added ' + n + ' column(s).');
` },
    { folder: MACRO_FOLDERS[0], name: 'Change Name Case', code: `// @group Apply to
// @check entity = Entity names
// @check table = Table names
// @check columns = Column names
// @check attributes = Attribute names
// @choice mode = New case | UPPER CASE | lower case | Title Case
// Works on the selected entities only; with nothing selected nothing changes.
// Title Case capitalises the first letter of each word and leaves the other letters as typed.
const ids = new Set(context.selection.entities);
const conv = s => (inputs.mode === 'lower case' ? s.toLowerCase() : inputs.mode === 'Title Case' ? s.replace(/(^|\\s)(\\S)/g, (m, a, b) => a + b.toUpperCase()) : s.toUpperCase());
let n = 0;
for (const e of model.e) {
  if (!ids.has(e.id)) continue;
  if (inputs.entity && conv(e.n) !== e.n) { e.n = conv(e.n); n++; }
  if (inputs.table) { const t = tools.tname(e); if (conv(t) !== t) { e.pn = conv(t); n++; } }
  for (const a of e.a) {
    if (inputs.attributes && conv(a.n) !== a.n) { a.n = conv(a.n); n++; }
    if (inputs.columns) { const c = tools.cname(a); if (conv(c) !== c) { a.pn = conv(c); n++; } }
  }
}
if (n) print('Changed ' + n + ' name(s).');
` },
    { folder: MACRO_FOLDERS[0], name: 'Rename Primary Keys', code: `// @choice mode = Name each primary key | PK_ and the table name | Text, then the table name | Table name, then the text
// @prompt text = Text:
// PK_ and the table name gives PK_Cust, PK_OrdC ...; the other two put the text before or after the table name.
let n = 0;
for (const e of model.e) {
  if (!e.a.some(a => a.pk)) continue;
  const t = tools.tname(e), x = inputs.text || '';
  const name = inputs.mode === 'Text, then the table name' ? x + t : inputs.mode === 'Table name, then the text' ? t + x : 'PK_' + t;
  if (e.pkn !== name) { e.pkn = name; n++; }
}
print('Named ' + n + ' primary key constraint(s).');
` },
    { folder: MACRO_FOLDERS[0], name: 'Rename Foreign Keys', code: `// @choice order = Build each name from | Parent, then child | Parent | Child | Child, then parent
// @prompt max = Longest name allowed (blank = no limit):
// @prompt part = Characters kept from each table name (blank = all):
// @prompt prefix = Start with:
// @prompt sep = Between the table names:
// @prompt suffix = End with:
// The name is: start + table names (joined by the text between) + end. With Parent, then child, start fk and _ between, a key becomes fkCust_OrdC. A blank box is not used.
const cut = (s, n) => (n > 0 ? s.slice(0, n) : s), part = Number(inputs.part) || 0, max = Number(inputs.max) || 0;
let n = 0;
for (const r of model.r) {
  const p = model.e.find(e => e.id === r.p), c = model.e.find(e => e.id === r.c); if (!p || !c || r.card === 'N:M') continue;
  const P = cut(tools.tname(p), part), C = cut(tools.tname(c), part), o = inputs.order, sep = inputs.sep || '';
  const mid = o === 'Parent' ? P : o === 'Child' ? C : o === 'Child, then parent' ? C + sep + P : P + sep + C;
  const name = cut((inputs.prefix || '') + mid + (inputs.suffix || ''), max);
  if (r.cname !== name) { r.cname = name; delete r.cfz; n++; }
}
print('Named ' + n + ' foreign key constraint(s).');
` },
    { folder: MACRO_FOLDERS[0], name: 'Index All Foreign Keys', code: `// Adds a non-unique index idx_<column> on every foreign key column in the model; a repeated name gets _1, _2 ...
// A foreign key column that already starts an index is skipped.
const used = new Map(); let n = 0;
for (const e of model.e) for (const a of e.a) if (a.fk) {
  if ((e.idx || []).some(i => i.cols[0] === a.id)) continue;
  const base = 'idx_' + tools.cname(a), k = used.get(base) || 0; used.set(base, k + 1);
  (e.idx = e.idx || []).push({ id: tools.uid(), n: k ? base + '_' + k : base, cols: [a.id], uq: false }); n++;
}
print('Created ' + n + ' index(es).');
` },
    { folder: MACRO_FOLDERS[0], name: 'Add Starter Domains', code: `// Adds a set of common domains to the data dictionary. Identifier is a NOT NULL BIGINT identity (seed 1, step 1).
// A domain whose name is already used is left alone.
const T = { Identifier: 'BIGINT', Code: 'VARCHAR(20)', ShortName: 'VARCHAR(50)', FullName: 'VARCHAR(200)', Description: 'VARCHAR(1000)', Flag: 'BOOLEAN',
  Amount: 'DECIMAL(18,2)', Rate: 'DECIMAL(9,6)', Percentage: 'DECIMAL(5,2)', Quantity: 'INTEGER', CalendarDate: 'DATE', EventTimestamp: 'TIMESTAMP',
  EmailAddress: 'VARCHAR(254)', PhoneNumber: 'VARCHAR(32)', WebAddress: 'VARCHAR(2048)', CountryCode: 'CHAR(2)', CurrencyCode: 'CHAR(3)', PostalCode: 'VARCHAR(16)', DisplayOrder: 'INTEGER' };
model.domains = model.domains || []; let n = 0;
for (const name of Object.keys(T)) {
  if (model.domains.some(d => d.n.toLowerCase() === name.toLowerCase())) continue;
  model.domains.push({ id: tools.uid(), n: name, t: T[name], ...(name === 'Identifier' ? { nn: true, idn: { seed: 1, inc: 1 } } : {}) }); n++;
}
print('Created ' + n + ' domain(s).');
` },
    { folder: MACRO_FOLDERS[0], name: 'Index Foreign Keys of Chosen Tables', code: `// @choice tables = Tables | Selected tables | All tables
// Adds a non-unique index ix_<table>_<column> on each foreign key column of the chosen tables.
// A foreign key column that already starts an index, or is the whole primary key, is skipped.
const ids = new Set(context.selection.entities), all = inputs.tables === 'All tables';
if (!all && !ids.size) print('Select the tables first.');
else {
  let n = 0;
  for (const e of model.e) {
    if (!all && !ids.has(e.id)) continue;
    const pk = e.a.filter(a => a.pk);
    for (const a of e.a.filter(a => a.fk)) {
      if (pk.length === 1 && pk[0] === a) continue;
      if ((e.idx || []).some(i => i.cols.length >= 1 && i.cols[0] === a.id)) continue;
      (e.idx = e.idx || []).push({ id: tools.uid(), n: 'ix_' + tools.tname(e) + '_' + tools.cname(a), cols: [a.id], uq: false });
      n++;
    }
  }
  print('Created ' + n + ' index(es).');
}
` },
    { folder: MACRO_FOLDERS[0], name: 'Sort Attributes by Name', code: `// @choice tables = Tables | Selected tables | All tables
// @choice by = Sort by | Attribute name | Column name
// Sorts the attributes of each table A to Z, ignoring case. When the model keeps attributes in physical order every attribute is sorted together;
// otherwise the keys are sorted among themselves and stay on top. Tables with fewer than 2 attributes are skipped.
// It changes the logical model, so an independent physical model is not touched.
const ids = new Set(context.selection.entities), all = inputs.tables === 'All tables', free = !!(model.opt && model.opt.attrOrder === 'p');
if (!all && !ids.size) print('Select the tables first.');
else {
  const key = a => String(inputs.by === 'Column name' ? tools.cname(a) : a.n).toUpperCase(), by = (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  for (const e of model.e) {
    if ((!all && !ids.has(e.id)) || e.a.length < 2) continue;
    if (free) e.a.sort(by); else e.a = [...e.a.filter(a => a.pk).sort(by), ...e.a.filter(a => !a.pk).sort(by)];
  }
  print('Sorted.');
}
` },
    { folder: MACRO_FOLDERS[0], name: 'Move Keys to the Top', code: `// @choice tables = Tables | Selected tables | All tables
// @check fk = Foreign keys | on
// @check pk = Primary keys | on
// Primary keys move to the top first, then foreign keys, so with both ticked the foreign keys end up above the primary keys. Each group keeps its own order.
// An independent physical model is not touched (see Sort Attributes by Name).
const ids = new Set(context.selection.entities), all = inputs.tables === 'All tables';
if (!all && !ids.size) print('Select the tables first.');
else {
  const up = (e, f) => { e.a = [...e.a.filter(f), ...e.a.filter(a => !f(a))]; };
  for (const e of model.e) if (all || ids.has(e.id)) { if (inputs.pk) up(e, a => a.pk); if (inputs.fk) up(e, a => a.fk); }
  print('Moved.');
}
` },
    { folder: MACRO_FOLDERS[0], name: 'Select Parents and Children', code: `// @check parents = Parents | on
// @check children = Children | on
// Adds the direct parents and/or children of the selected entities to the selection; the model does not change.
// Inside a sub model only the entities it shows are added.
const dg = context.submodel && (model.diagrams || []).find(d => d.id === context.submodel);
const ids = context.selection.entities;
if (!ids.length) print('Select one or more entities first.');
else {
  const seen = new Set(ids), out = [...ids];
  for (const r of model.r) {
    for (const id of [inputs.parents && ids.includes(r.c) ? r.p : null, inputs.children && ids.includes(r.p) ? r.c : null]) {
      if (id && !seen.has(id) && (!dg || dg.objs.some(o => o.id === id))) { seen.add(id); out.push(id); }
    }
  }
  view({ select: out });
}
` },
    { folder: MACRO_FOLDERS[0], name: 'Describe Lookup Entities', code: `// Logical model only. Each selected entity gets the definition "Lists the kinds of <name>.", where a trailing "Type" is dropped (CustomerType: Customer).
// A name that starts with Type is used whole.
if (context.level === 'physical') print('This script works on the logical model only.');
else {
  const ids = new Set(context.selection.entities);
  if (!ids.size) print('Select the entities first.');
  else for (const e of model.e) if (ids.has(e.id)) {
    const i = e.n.indexOf('Type');
    e.d = 'Lists the kinds of ' + ((i > 0 ? e.n.slice(0, i) : e.n).trim() || e.n) + '.';
  }
}
` },
    { folder: MACRO_FOLDERS[0], name: 'Rename Indexes', code: `// @choice tables = Tables | Selected tables | All tables
// @choice type = Indexes | Primary key | Unique | Non-unique | All
// @choice using = Base name | Current name | Table name | Tablespace name
// @prompt prefix = Start with:
// @prompt suffix = End with:
// @check trunc = Shorten the base name
// @prompt cutstart = Drop this many characters from the start:
// @prompt cutend = Drop this many characters from the end:
// @prompt cutlen = Then keep at most this many (blank or ALL = no limit):
// @check inc = Number the indexes of each table
// @choice incmode = Numbering | 1, 2, 3 | A, B, C
// @check preview = Preview only (nothing is renamed)
// @check log = Also write the problems to the output (Save output...)
// New name = start + base (shortened) + number + end. The number counts the indexes of one table from 1 (or A, B ... Z, AA, AB ...).
// Unique covers alternate keys and unique indexes. Tablespace name works only in a physical model; a table without a tablespace keeps its index names.
const physical = context.level === 'physical', errs = [], lines = [];
const num = s => { s = String(s || '').trim(); return s === '' ? 0 : /^\\d{1,4}$/.test(s) ? Number(s) : NaN; };
const cutS = inputs.trunc ? num(inputs.cutstart) : 0, cutE = inputs.trunc ? num(inputs.cutend) : 0, lenTxt = String(inputs.cutlen || '').trim();
const cutL = !inputs.trunc || lenTxt === '' || lenTxt.toUpperCase() === 'ALL' ? 0 : num(lenTxt);
const ids = new Set(context.selection.entities), all = inputs.tables === 'All tables', ctrl = /[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]/;
const letters = n => { let s = ''; for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(65 + ((k - 1) % 26)) + s; return s; };
if (!physical && inputs.using === 'Tablespace name') print('Tablespace name works only in a physical model.');
else if (Number.isNaN(cutS) || Number.isNaN(cutE) || Number.isNaN(cutL)) print('The truncate values must be whole numbers.');
else if (!all && !ids.size) print('Select the tables first.');
else {
  let done = 0;
  for (const e of model.e) {
    if (!all && !ids.has(e.id)) continue;
    const T = inputs.type, found = [];
    if ((T === 'Primary key' || T === 'All') && e.a.some(a => a.pk)) found.push({ o: e, k: 'pkn', cur: e.pkn || (e.no !== undefined ? 'PK' + e.no : '') });
    for (const k of (T === 'Unique' || T === 'All') ? e.ak || [] : []) found.push({ o: k, k: physical ? 'pn' : 'n', cur: physical ? k.pn || tools.physName(k.n) : k.n });
    for (const i of e.idx || []) if (T === 'All' || (T === 'Unique' ? i.uq : T === 'Non-unique' && !i.uq)) found.push({ o: i, k: physical ? 'pn' : 'n', cur: physical ? i.pn || tools.physName(i.n) : i.n });
    let count = 0;
    for (const x of found) {
      let base = inputs.using === 'Table name' ? (physical ? tools.tname(e) : e.n) : inputs.using === 'Tablespace name' ? String((e.st && e.st.ts) || '') : x.cur;
      if (!base) { errs.push(inputs.using === 'Tablespace name' ? e.n + ' has no tablespace; its index names stay as they are.' : 'An index of ' + e.n + ' has no name.'); continue; }
      if (inputs.trunc) { base = base.slice(cutS); if (cutE) base = base.slice(0, Math.max(0, base.length - cutE)); if (cutL) base = base.slice(0, cutL); }
      const inc = inputs.inc ? (inputs.incmode === 'A, B, C' ? letters(++count) : String(++count)) : '', name = (inputs.prefix || '') + base + inc + (inputs.suffix || '');
      if (!base || ctrl.test(name) || name.length > 128) { errs.push('Not renamed (' + e.n + ', ' + x.cur + '): ' + (!base ? 'nothing is left of the name.' : 'the new name has a control character or is longer than 128 characters.')); continue; }
      lines.push(e.n + ': ' + x.cur + ' -> ' + name);
      if (!inputs.preview && x.cur !== name) { x.o[x.k] = name; done++; }
    }
  }
  lines.forEach(l => print(l)); errs.forEach(l => print(l));
  if (inputs.log && errs.length) output(errs.join('\\n') + '\\n');
  print(inputs.preview ? 'Preview: ' + lines.length + ' name(s), nothing renamed.' : 'Renamed ' + done + ' index(es).');
}
` },
    { folder: MACRO_FOLDERS[2], name: 'Line Up Selected Entities on the Left', code: `// Moves every selected entity to the left edge of the left-most one; vertical positions stay, so entities may overlap.
// Inside a sub model its own positions are used.
const dg = context.submodel && (model.diagrams || []).find(d => d.id === context.submodel);
const ps = context.selection.entities.map(id => (dg ? dg.objs.find(o => o.id === id) : model.e.find(e => e.id === id))).filter(Boolean);
if (!context.selection.entities.length) print('Select the entities first.');
else { const x = Math.min(...ps.map(p => p.x)); for (const p of ps) p.x = x; }
` },
    { folder: MACRO_FOLDERS[2], name: 'Highlight Entities with Foreign Keys', code: `// Gives every entity on the diagram that has a foreign key a magenta (#FF00FF) background and clears the selection.
// Inside a sub model only the entities it shows. If inherited attributes are drawn in magenta (see Detailed Display Style), those entities get black text for them so it stays readable.
const MAG = '#ff00ff', dg = context.submodel && (model.diagrams || []).find(d => d.id === context.submodel);
for (const e of model.e) {
  if ((dg && !dg.objs.some(o => o.id === e.id)) || !e.a.some(a => a.fk)) continue;
  e.bg = MAG;
  if (String((model.colors || {}).fnk || '').toLowerCase() === MAG && !(e.fc && e.fc.fnk)) (e.fc = e.fc || {}).fnk = '#000000';
}
view({ select: [] });
` },
    { folder: MACRO_FOLDERS[2], name: 'Merge Selected Entities', code: `// Replaces the selected entities with one new entity at their average position, holding each non-foreign-key attribute as <Entity>_<Attribute> (key, datatype and null kept; a clash adds _1, _2 ...).
// The originals go, with their relationships. The new name joins the old names with underscores, last selected first (Third then Dst gives Dst_Third_).
// A name that is too long or already used stops the script before anything changes.
const ids = context.selection.entities.filter(id => model.e.some(e => e.id === id)), dg = context.submodel && (model.diagrams || []).find(d => d.id === context.submodel);
if (ids.length < 2) print('Select two or more entities first.');
else {
  const sel = ids.map(id => model.e.find(e => e.id === id));
  let name = ''; for (const e of sel) name = e.n + '_' + name;
  const bad = tools.entNameProblem({ ...model, e: model.e.filter(e => !ids.includes(e.id)) }, name);
  if (bad) print('Not merged. ' + bad.split('\\n')[0]);
  else {
    const attrs = [], used = new Set();
    for (const e of sel) for (const a of e.a) {
      if (a.fk) continue;
      let n = e.n + '_' + a.n, k = 0; while (used.has(n.toLowerCase())) n = e.n + '_' + a.n + '_' + (++k);
      used.add(n.toLowerCase()); attrs.push({ n, t: a.t, pk: !!a.pk, ...(a.nn ? { nn: true } : {}) });
    }
    const avg = pts => ({ x: Math.round(pts.reduce((s, p) => s + p.x, 0) / pts.length), y: Math.round(pts.reduce((s, p) => s + p.y, 0) / pts.length) });
    const chain = []; for (let d = dg; d; d = d.par && model.diagrams.find(x => x.id === d.par)) chain.push([d, avg(ids.map(id => d.objs.find(o => o.id === id)).filter(Boolean))]);
    const at = avg(sel);
    for (const id of ids) tools.delEntity(model, id);
    const ne = tools.addEntity(model, name, { key: false }); ne.x = at.x; ne.y = at.y;
    for (const s of attrs) tools.addAttribute(model, ne.id, s);
    for (const [d, p] of chain) if (Number.isFinite(p.x)) d.objs.push({ id: ne.id, x: p.x, y: p.y });
  }
}
` },
    { folder: MACRO_FOLDERS[2], name: 'Detailed Display Style', code: `// Shows all attributes with their datatypes and domains at 50% zoom, draws non-key attributes bold and underlined, and inherited non-key attributes in magenta.
// Fonts and colours belong to the whole model, so every diagram changes. An entity with a magenta background gets black text for inherited attributes instead.
const MAG = '#ff00ff';
model.fonts = { ...(model.fonts || {}), nk: { ...((model.fonts || {}).nk || {}), b: true, u: true } };
model.colors = { ...(model.colors || {}), fnk: MAG };
if (model.cinh) { delete model.cinh.fnk; if (!Object.keys(model.cinh).length) delete model.cinh; }
for (const e of model.e) if (String(e.bg || model.colors.eb || '').toLowerCase() === MAG && !(e.fc && e.fc.fnk)) (e.fc = e.fc || {}).fnk = '#000000';
view({ disp: { detail: 'all', types: true, dom: true }, zoom: 50 });
` },
    { folder: MACRO_FOLDERS[3], name: 'Report: entities without a key or a description', code: `// Prints problems; changes nothing.
for (const e of model.e) {
  if (!e.a.some(a => a.pk)) print('No primary key: ' + e.n);
  if (!e.d) print('No description: ' + e.n);
}
print(model.e.length + ' entities checked.');
` },
    { folder: MACRO_FOLDERS[1], name: 'Export Definitions and Notes (CSV)', code: `// Writes one CSV row per column with its table, type, key, definition and note (Save output...). Cells that start with = + - @ are prefixed so a spreadsheet does not run them as formulas.
const cell = v => { v = String(v === undefined ? '' : v); if (/^[=+\\-@\\t\\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
const rows = [['Table', 'Column', 'Type', 'Key', 'Nullable', 'Description', 'Note']];
for (const e of model.e) for (const a of e.a) rows.push([e.n, a.n, tools.type(model, a), [a.pk && 'PK', a.fk && 'FK'].filter(Boolean).join(' '), a.pk || a.nn ? 'no' : 'yes', a.d || '', a.note || '']);
output(rows.map(r => r.map(cell).join(',')).join('\\n') + '\\n');
print(rows.length - 1 + ' column(s) written to the output.');
` },
    { folder: MACRO_FOLDERS[0], name: 'Check Spelling', code: `// @check entity = Entity names
// @check attribute = Attribute names
// @check view = View names
// @check procedure = Procedure names
// @check trigger = Trigger names
// @check definition = Definitions
// @check note = Notes
// Does nothing until you give it words: no dictionary ships with the app. Paste your own list between the quotes below,
// words separated by spaces or lines (every form of a word is its own word: there is no stemming). Words of one or two letters are not checked; names are split at capitals, digits and punctuation.
const WORDS = '';
const dict = new Set(WORDS.toLowerCase().split(/[^\\p{L}']+/u).filter(Boolean));
if (!dict.size) print('No word list yet. Edit this script and paste your words into WORDS.');
else {
  const seen = new Set(); let n = 0, rows = 0;
  const check = (where, what, text) => {
    for (const w of String(text || '').replace(/(\\p{Ll})(\\p{Lu})/gu, '$1 $2').split(/[^\\p{L}']+/u)) {
      const k = w.replace(/^'+|'+$/g, '').toLowerCase(); if (k.length < 3 || dict.has(k)) continue;
      n++; const line = where + ' (' + what + '): ' + k; if (!seen.has(line) && rows < 300) { seen.add(line); rows++; print(line); }
    }
  };
  for (const e of model.e) {
    if (inputs.entity) check('Entity ' + e.n, 'name', e.n);
    if (inputs.definition) check('Entity ' + e.n, 'definition', e.d);
    if (inputs.note) check('Entity ' + e.n, 'note', e.note);
    for (const a of e.a) {
      if (inputs.attribute) check('Attribute ' + e.n + '.' + a.n, 'name', a.n);
      if (inputs.definition) check('Attribute ' + e.n + '.' + a.n, 'definition', a.d);
      if (inputs.note) check('Attribute ' + e.n + '.' + a.n, 'note', a.note);
    }
  }
  for (const v of model.views || []) { if (inputs.view) check('View ' + v.n, 'name', v.n); if (inputs.definition) check('View ' + v.n, 'definition', v.d); }
  for (const p of model.procs || []) if (p.kind === 'trigger' ? inputs.trigger : inputs.procedure) check((p.kind === 'trigger' ? 'Trigger ' : 'Procedure ') + p.n, 'name', p.n);
  print(n ? n + ' word(s) not in the word list' + (rows < n ? ' (the first ' + rows + ' different ones are listed)' : '') + '.' : 'No spelling mistakes found.');
}
` },
  ];
MACRO_EXAMPLES.sort((a, b) => MACRO_FOLDERS.indexOf(a.folder) - MACRO_FOLDERS.indexOf(b.folder)); // grouped by folder; the array position is the option value in the dialog
if (typeof module !== 'undefined') module.exports = Object.assign(MACRO_EXAMPLES, { MACRO_HEADER, MACRO_PROMPTS, MACRO_FOLDERS });
