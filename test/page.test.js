// run: node test/page.test.js — the page loads these scripts as plain <script>s (no require): a name a script needs but the page does not
// provide, or a top-level name two scripts both declare, only fails there. This loads them the way the page does (in index.html's order,
// into ONE context with no `require`) and checks they give the same answers as under Node. The e2e suite covers the rest of the UI.
const assert = require('assert'), vm = require('vm'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map(m => m[1]).filter(f => !['app.js', 'entityeditor.js', 'generate-db.js', 'physical-wizard.js', 'relationship-editor.js', 'subtype-editor.js', 'view-editor.js', 'displayoptions.js', 'dictionary-dialogs.js', 'data-flow-dialogs.js', 'compare-wizard.js', 'import-wizard.js', 'denormalize-dialogs.js', 'submodel-hide.js', 'submodel-editor.js', 'model-props.js', 'submodel-sync-ui.js', 'diagram-objects-dialogs.js', 'objects.js', 'helpcentre.js', 'shell.js', 'inspector.js', 'sqlpane.js', 'layout-ui.js', 'report-wizard.js', 'automation-ui.js', 'mappings-ui.js', 'quicklaunch-ui.js', 'tools-ui.js', 'xsd-wizard.js', 'export-image.js', 'rdf-ui.js', 'naming-utility-dialog.js', 'reverse-wizard.js', 'options-dialog.js'].includes(f)); // app.js and shell.js need the DOM
assert.ok(['usage.js', 'model.js', 'typemap.js', 'ddl.js', 'compare.js', 'reverse.js', 'infer.js', 'diagram.js', 'report.js'].every(f => scripts.includes(f)), 'index.html lists the shared scripts: ' + scripts);

// Every script the page loads (and the files main.js requires) must be in the installer, or the packaged app is broken while every test passes.
{ const files = new Set(require('../package.json').build.files); for (const m of require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8').matchAll(/<img[^>]*\ssrc="([^"]+)"/g)) if (!m[1].startsWith('data:')) assert.ok(files.has(m[1]), `${m[1]} is not in the installer`); }
{ const files = new Set(require('../package.json').build.files); for (const f of [...scripts, 'app.js', 'entityeditor.js', 'generate-db.js', 'physical-wizard.js', 'relationship-editor.js', 'subtype-editor.js', 'view-editor.js', 'displayoptions.js', 'dictionary-dialogs.js', 'data-flow-dialogs.js', 'compare-wizard.js', 'import-wizard.js', 'denormalize-dialogs.js', 'submodel-hide.js', 'submodel-editor.js', 'model-props.js', 'submodel-sync-ui.js', 'diagram-objects-dialogs.js', 'objects.js', 'helpcentre.js', 'shell.js', 'inspector.js', 'sqlpane.js', 'layout-ui.js', 'report-wizard.js', 'automation-ui.js', 'mappings-ui.js', 'quicklaunch-ui.js', 'tools-ui.js', 'xsd-wizard.js', 'export-image.js', 'rdf-ui.js', 'naming-utility-dialog.js', 'reverse-wizard.js', 'options-dialog.js']) assert.ok(files.has(f), `${f} is loaded by index.html but is not in package.json build.files`); }

// Top-level names are shared by every <script> on the page: two scripts declaring the same one is a SyntaxError that only the page shows
// (app.js needs the DOM, so it is checked by reading its declarations rather than running it).
{
  const owner = new Map();
  for (const f of [...scripts, 'app.js', 'entityeditor.js', 'generate-db.js', 'physical-wizard.js', 'relationship-editor.js', 'subtype-editor.js', 'view-editor.js', 'displayoptions.js', 'dictionary-dialogs.js', 'data-flow-dialogs.js', 'compare-wizard.js', 'import-wizard.js', 'denormalize-dialogs.js', 'submodel-hide.js', 'submodel-editor.js', 'model-props.js', 'submodel-sync-ui.js', 'diagram-objects-dialogs.js', 'objects.js', 'helpcentre.js', 'shell.js', 'inspector.js', 'sqlpane.js', 'layout-ui.js', 'report-wizard.js', 'automation-ui.js', 'mappings-ui.js', 'quicklaunch-ui.js', 'tools-ui.js', 'xsd-wizard.js', 'export-image.js', 'rdf-ui.js', 'naming-utility-dialog.js', 'reverse-wizard.js', 'options-dialog.js']) {
    const src = fs.readFileSync(path.join(root, f), 'utf8');
    for (const m of src.matchAll(/^(?:const|let|var|function\*?|async function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      assert.ok(!owner.has(m[1]) || owner.get(m[1]) === f, `top-level name "${m[1]}" is declared by both ${owner.get(m[1])} and ${f}`);
      owner.set(m[1], f);
    }
  }
}

const ctx = vm.createContext({});
for (const f of scripts) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f }); // a redeclared name or a missing global throws here
const page = code => { const v = vm.runInContext(code, ctx); return v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v; }; // JSON copy: arrays made inside the context are another realm's

const nodeM = require('../model.js'), nodeD = require('../ddl.js'), nodeC = require('../compare.js'), nodeR = require('../reverse.js'), nodeG = require('../diagram.js'), nodeP = require('../report.js');
const { sample, clone, att, find } = require('./fixtures');
const A = sample(), B = clone(A); att(B, 'prod', 'Price').t = 'INTEGER'; find(B, 'ord').n = 'Purchase'; B.views = [];
ctx.A = JSON.parse(JSON.stringify(A)); ctx.B = JSON.parse(JSON.stringify(B));

assert.deepStrictEqual(page('TARGETS'), nodeM.TARGETS); assert.deepStrictEqual(page('DIALECTS'), nodeD.DIALECTS);
for (const d of nodeD.DIALECTS) {
  assert.strictEqual(page(`sql(A, '${d}')`), nodeD.sql(A, d), `${d}: the page generates the same DDL`);
  assert.deepStrictEqual(page(`lint(A, '${d}')`), nodeD.lint(A, d), `${d}: the page lints the same`);
  const nodeItems = nodeC.diffSchemas(nodeD.toSchema(A, d), nodeD.toSchema(B, d), d, {}).items;
  ctx.items = vm.runInContext(`CMP.diffSchemas(toSchema(A, '${d}'), toSchema(B, '${d}'), '${d}', {}).items`, ctx);
  assert.deepStrictEqual(page('items.map(i => i.label)'), nodeItems.map(i => i.label), `${d}: the page finds the same differences`);
  assert.strictEqual(page(`CMP.scriptFor(items, '${d}').sql`), nodeC.scriptFor(nodeItems, d).sql, `${d}: the page writes the same script`);
  const merged = clone(A); ctx.merged = JSON.parse(JSON.stringify(A));
  assert.deepStrictEqual(page(`CMP.applyToModel(merged, items, '${d}')`), nodeC.applyToModel(merged, nodeItems, d), `${d}: the page merges the same`);
  assert.deepStrictEqual(page('merged'), merged, `${d}: ... into the same model`);
  const schema = nodeD.toSchema(A, d); ctx.schema = JSON.parse(JSON.stringify(schema));
  assert.deepStrictEqual(page(`schemaToModel(schema, '${d}').warnings`), nodeR.schemaToModel(schema, d).warnings, `${d}: the page reverse-engineers the same`);
  assert.strictEqual(page(`DG.standalone({ M: A, dg: null, phys: true, target: '${d}' })`), nodeG.standalone({ M: A, dg: null, phys: true, target: d }), `${d}: the page draws the same`);
  assert.strictEqual(page(`RP.buildReport({ ...A, target: '${d}' }, { phys: true })`), nodeP.buildReport({ ...A, target: d }, { phys: true }), `${d}: the page documents the same`);
}
// lineage: the same text, drawing and trace in the page as under Node
{
  const nodeL = require('../lineage.js'), L = clone(A);
  const crm = nodeL.addSystem(L, { n: 'CRM', kind: 'database', tables: [{ n: 'accounts', cols: ['id', 'email'] }] });
  nodeL.addFlow(L, { s: crm.id, t: 'accounts', c: 'email' }, { e: 'cust', a: att(L, 'cust', 'Email').id }, { rule: 'lower(email)' });
  nodeL.addFlow(L, { e: 'cust', a: att(L, 'cust', 'Email').id }, { e: 'prod', a: att(L, 'prod', 'Sku').id });
  ctx.L = JSON.parse(JSON.stringify(L));
  const start = { e: 'cust', a: att(L, 'cust', 'Email').id }; ctx.start = start;
  assert.strictEqual(page('LIN.csv(L)'), nodeL.csv(L)); assert.strictEqual(page("LIN.svg(L, LIN.trace(L, start, 'both'))"), nodeL.svg(L, nodeL.trace(L, start, 'both')));
  assert.deepStrictEqual(page("LIN.trace(L, start, 'up').nodes.map(n => n.key)"), nodeL.trace(L, start, 'up').nodes.map(n => n.key));
  assert.strictEqual(page('RP.buildReport(L, {})'), nodeP.buildReport(L, {}));
  assert.strictEqual(page('validate(L)'), null); assert.strictEqual(page('delSystem(L, L.systems[0].id), L.flows.length'), 1);
}
{ // find and where-used give the same answers in the page
  const nodeU = require('../usage.js'); ctx.A2 = JSON.parse(JSON.stringify(A));
  assert.deepStrictEqual(page("USE.find(A2, 'cust').map(x => x.label)"), nodeU.find(A, 'cust').map(x => x.label)); assert.deepStrictEqual(page("USE.whereUsed(A2, 'cust').uses.map(u => u.label)"), nodeU.whereUsed(A, 'cust').uses.map(u => u.label));
}
{ // XML schema and dictionary import: the same in the page
  const nodeX = require('../xsd.js'), nodeD = require('../dict.js'); ctx.A3 = JSON.parse(JSON.stringify(A)); const csv = 'Table,Column,Description\nCustomer,Email,hello';
  ctx.TextEncoder = TextEncoder; // (the bare test context has none; the page has)
  { const o = { base: 'https://example.org/p#', skos: true, now: new Date('2026-01-02T03:04:05Z') }; ctx.RO = { base: o.base, skos: true }; page("RO.now = new Date('2026-01-02T03:04:05Z')"); /* (a Date made outside the context is not an instance of its Date) */ assert.strictEqual(page('RDF.turtle(A3, RO)'), require('../rdf.js').turtle(A, o), 'Export RDF (Turtle): the page writes the same file as node'); }
  assert.strictEqual(page('XSD.generate(A3)'), nodeX.generate(A)); assert.deepStrictEqual(page(`DICT.plan(A3, ${JSON.stringify(csv)})`), nodeD.plan(A, csv));
  { const N = clone(A); nodeD.apply(N, nodeD.plan(N, csv).updates); assert.deepStrictEqual(page(`(() => { DICT.apply(A3, DICT.plan(A3, ${JSON.stringify(csv)}).updates); return A3; })()`), N, 'applying a dictionary in the page'); ctx.A3 = JSON.parse(JSON.stringify(A)); }
  ctx.A3.typemap = { postgres: { TIMESTAMP: 'TIMESTAMPTZ' } }; A.typemap = { postgres: { TIMESTAMP: 'TIMESTAMPTZ' } }; assert.strictEqual(page("sql(A3, 'postgres')"), nodeD && require('../ddl.js').sql(A, 'postgres'), 'datatype mapping in the page'); delete A.typemap;
// platforms and versions: the registry loaded by the page's scripts answers like the node one (the grid of a version, the flags, a model's platform checked)
assert.strictEqual(page("PLAT.families().length"), 17); assert.strictEqual(page("mapType('BIT', 'oracle', PLAT.resolve('oracle', 'oracle', 'Oracle 26ai'))"), 'BOOLEAN'); assert.strictEqual(page("mapType('BIT', 'oracle')"), 'NUMBER(1, 0)', 'an old file keeps the legacy grid'); assert.strictEqual(page("hasViews('mysql', { platform: 'mysql', version: 'MySQL 8.x' })"), false);
assert.strictEqual(page("platProblem('oracle', 'oracle', 'Oracle 99')"), 'unknown database platform version'); assert.strictEqual(page("platProblem('oracle', 'oracle', 'Oracle 19c')"), null);
}
{ // the model.json importer, the thread and the metric-view scripts: the same in the page
  const MJ2 = require('../modeljson.js'), U2 = require('../usage.js'), D2 = require('../ddl.js'), { modelJson } = require('./fixtures'); ctx.LJ = modelJson();
  const n = MJ2.fromJson(modelJson()), norm = r => ({ report: r.report, db: r.db, sf: r.sf, csv: r.csv, check: r.check, names: r.names });
  const pg = page("(() => { const r = MJ.fromJson(LJ); return { report: r.report, db: sql(r.model, 'databricks'), sf: sql(r.model, 'snowflake'), csv: USE.threadCsv(r.model), check: USE.threadCheck(r.model), names: r.model.diagrams.map(d => d.n + ':' + d.objs.length) }; })()");
  assert.deepStrictEqual(norm(pg), norm({ report: n.report, db: D2.sql(n.model, 'databricks'), sf: D2.sql(n.model, 'snowflake'), csv: U2.threadCsv(n.model), check: U2.threadCheck(n.model), names: n.model.diagrams.map(d => d.n + ':' + d.objs.length) }), 'importing a model file in the page gives what Node gives');
}
{ // the glossary: the same in the page
  const G2 = require('../glossary.js'), X = clone(A); X.e[0].a[0].gt = 'Customer Key'; ctx.G0 = JSON.parse(JSON.stringify(X)); const text = 'Term,Status,Definition\nCustomer Key,approved,"a, b"\n';
  assert.deepStrictEqual(page('GLO.undefinedTerms(G0)'), G2.undefinedTerms(X)); assert.deepStrictEqual(page(`GLO.plan(G0, ${JSON.stringify(text)})`), G2.plan(X, text));
  G2.fromAttributes(X); assert.strictEqual(page('(GLO.fromAttributes(G0), GLO.csv(G0))'), G2.csv(X), 'the page writes the same glossary CSV'); }
{ // Data Dictionary objects and naming standards: the same in the page (a bound default, rule and user datatype reach the DDL; a template translates the same)
  const DX = require('../dictionary.js'), NX = require('../namingstd.js'), X = clone(A); const df = DX.add(X, 'default', { n: 'Zero', x: '0' }), ru = DX.add(X, 'rule', { n: 'Pos', x: '@var > 0' }), u = DX.add(X, 'udt', { n: 'Money', t: 'DECIMAL(12,2)', df: df.id, ru: ru.id });
  att(X, 'prod', 'Sku').udt = u.id; att(X, 'prod', 'Sku').ru = ru.id; ctx.DX0 = JSON.parse(JSON.stringify(X)); const T = NX.newTemplate({ id: 't', physical: { Table: { case: 'UPPER', pre: 'TB_' } }, abbr: [{ l: 'Customer', p: 'CUST', pri: 'primary' }] }); ctx.T0 = JSON.parse(JSON.stringify(T));
  for (const d of nodeD.DIALECTS) assert.strictEqual(page(`sql(DX0, '${d}')`), nodeD.sql(X, d), `${d}: the page writes the same DDL with dictionary objects`);
  assert.deepStrictEqual(page('DDO.colFacts(DX0, DX0.e.find(e => e.id === "prod").a.find(a => a.n === "Sku"))'), DX.colFacts(X, att(X, 'prod', 'Sku'))); assert.strictEqual(page('NSTD.translate(T0, "Customer Order", "l2p", "Table")'), NX.translate(T, 'Customer Order', 'l2p', 'Table'));
}
// the About dialog and the SQL banner show the package version: one number, kept in step by this check
assert.ok(fs.readFileSync(path.join(root, 'app.js'), 'utf8').includes(`const APP_VERSION = '${require('../package.json').version}';`), 'app.js APP_VERSION is not package.json version');
console.log('page ok');
