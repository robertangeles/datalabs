// run: node test/modeljson.test.js — the model.json importer and the golden thread (a small synthetic model in the same shape as the real files).
const assert = require('assert');
const MJ = require('../modeljson.js'), U = require('../usage.js'), m = require('../model.js'), d = require('../ddl.js'), P = require('../ddlparse.js'), R = require('../reverse.js'), C = require('../compare.js'), REPO = require('../repo.js');
const GLO = require('../glossary.js'); const { modelJson: make } = require('./fixtures');

assert.throws(() => MJ.fromJson({}), /not a model\.json/); assert.throws(() => MJ.fromJson({ model: { domains: [{ name: 'a', products: [] }] } }), /no data products/);
assert.deepStrictEqual(MJ.jargons('SKU (Stock Keeping Unit), P&L (Profit & Loss (summary)), Plain Term'), [{ abbr: 'SKU', term: 'Stock Keeping Unit' }, { abbr: 'P&L', term: 'Profit & Loss (summary)' }, { term: 'Plain Term' }]);
assert.strictEqual(MJ.title('policy_coverage_x'), 'Policy Coverage X');

const { model: M, report } = MJ.fromJson(make());
// ---- counts, and the three levels
assert.deepStrictEqual([report.domains, report.products, report.attributes, report.foreignKeys, report.metricViews, report.glossary], [3, 5, 17, 5, 1, 3]);
assert.deepStrictEqual(report.unresolvedForeignKeys, []); assert.ok(report.warnings.some(w => /nowhere/.test(w) || /ghost/i.test(w)), 'an FK to something that is not in the model is reported: ' + report.warnings.join('|'));
assert.strictEqual(m.validate(M), null); assert.strictEqual(M.target, 'databricks'); assert.strictEqual(M.catalog, 'shop_cat', 'the catalog the metric views were written for'); assert.strictEqual(M.name, 'Shop_Co');
assert.deepStrictEqual([M.e.length, M.r.length, M.concepts.length, M.crels.length], [5, 4, 5, 4], 'every level has the same five things (and 4 resolved relationships)');
assert.ok(M.concepts.every(c => c.e && m.ent(M, c.e).n === c.n) && M.crels.every(r => r.r), 'every concept and concept relationship is linked');
// ---- logical = business names; physical = the real names; metadata kept
const cust = M.e.find(e => e.n === 'Customer'), em = cust.a.find(a => d.cname(a) === 'email');
assert.deepStrictEqual([cust.sc, cust.sub, cust.cls, cust.kind, cust.ref, cust.steward, cust.tags], ['customer', 'customer_core', 'master_data', 'Master', 'GS1', 'Ann', { gold: '' }], 'a steward set on the subdomain applies to its products');
assert.deepStrictEqual([em.n, em.gt, em.rx, em.ref, em.steward, em.tags, d.ptype(M, em, 'databricks')], ['Email Address', 'Email Address', '^.+@.+$', 'RFC 5322', 'Bo', { pii: '', pii_category: 'contact' }, 'string']);
assert.strictEqual(cust.a.find(a => d.cname(a) === 'notes').n, 'Email Address (notes)', 'a repeated business name is made unique'); assert.strictEqual(M.e.find(e => e.n === 'Address').a.find(a => d.cname(a) === 'lines').n, 'Lines', 'no glossary term: the column name, tidied');
assert.strictEqual(cust.a.find(a => d.cname(a) === 'customer_id').n, 'Customer Identifier'); assert.ok(cust.a.find(a => d.cname(a) === 'customer_id').pk); assert.strictEqual(d.tname(cust), 'customer'); assert.strictEqual(d.tname(M.e.find(e => e.n === 'Sales Order')), 'sales_order');
assert.deepStrictEqual(M.schemas.map(s => s.n), ['customer', 'sales', 'fin']); assert.deepStrictEqual(M.schemas[0].tags, { domain_owner: 'cx', dbx_division: 'business' }); assert.strictEqual(M.schemas[2].d, 'Money.');
assert.deepStrictEqual(M.glossary.slice(0, 3).map(g => g.abbr || g.term), ['SKU', 'P&L', 'Plain Term']); assert.strictEqual(report.termsFromColumns, M.glossary.length - 3, 'every term a column names is defined (as a draft) after the jargons'); assert.ok(M.glossary.slice(3).every(g => g.status === 'draft' && !g.def) && GLO.undefinedTerms(M).length === 0); assert.strictEqual(M.desc, 'A retailer.'); assert.strictEqual(M.props.industry_alignment, 'Retail'); assert.strictEqual(M.props.source, 'Vibe Modelling Agent 5.0.2');
assert.deepStrictEqual([M.metrics[0].n, M.metrics[0].sc], ['sales_orders', '_metrics']); assert.ok(M.metrics[0].yaml.includes("It's here") && !M.metrics[0].yaml.includes('$$'));
// ---- one sub model per domain (entities and concepts together), plus the master data overview
assert.deepStrictEqual(M.diagrams.map(g => g.n), ['Customer', 'Sales', 'Finance', 'Master data overview']); const cd = M.diagrams[0]; assert.strictEqual(cd.objs.length, 4, 'two entities and their two concepts'); assert.ok(cd.objs.every(o => Number.isFinite(o.x) && Number.isFinite(o.y)));
assert.ok(M.diagrams[1].objs.some(o => m.conOf(M, o.id)) && M.diagrams[1].objs.some(o => m.ent(M, o.id)));
// ---- Databricks and Snowflake scripts: both read back to the same thing, with the metric view in the Databricks one
for (const t of ['databricks', 'snowflake']) {
  const CM = { comments: true, colComments: true }, sql = d.sql(M, t, CM), back = R.schemaToModel(P.parseDDL(sql, t).schema, t); assert.strictEqual(back.warnings.length, 0, t + back.warnings.join('|')); assert.strictEqual(d.sql(back.model, t, CM), sql, t + ': identical after a round trip');
  assert.strictEqual(C.diffSchemas(d.toSchema(M, t), d.toSchema(back.model, t), t, {}).items.length, 0);
}
const db = d.sql(M, 'databricks'); assert.ok(db.includes('CREATE OR REPLACE VIEW shop_cat._metrics.sales_orders\nWITH METRICS\nLANGUAGE YAML\nAS $$') && db.includes("ALTER TABLE shop_cat.customer.customer ALTER COLUMN email SET TAGS ('dbx_business_glossary_term' = 'Email Address', 'pii' = '', 'pii_category' = 'contact', 'steward' = 'Bo')\n;"));
assert.ok(d.lint(M, 'snowflake').some(w => /metric view/.test(w.msg)), 'Snowflake does not get metric views, and says so'); assert.ok(!d.sql(M, 'snowflake').includes('METRICS'));
// ---- the golden thread
{
  const t = U.thread(M, M.concepts.find(c => c.n === 'Customer').id);
  assert.strictEqual(t.concept.n, 'Customer'); assert.strictEqual(t.entity.n, 'Customer'); assert.deepStrictEqual(t.physical, { databricks: 'shop_cat.customer.customer', snowflake: 'SHOP_CAT.CUSTOMER.CUSTOMER' }); assert.strictEqual(t.columns.length, 5); assert.strictEqual(t.relationships.length, 2);
  const c0 = t.columns.find(c => c.physical === 'email'); assert.deepStrictEqual([c0.logical, c0.term, c0.type, c0.databricks, c0.snowflake, c0.key], ['Email Address', 'Email Address', 'TEXT', 'string', 'TEXT(18)', ''] /* TEXT is string on Databricks and TEXT(18) on Snowflake */); assert.strictEqual(t.columns[0].key, 'PK');
  assert.strictEqual(U.thread(M, t.entity.id).concept.id, t.concept.id, 'the same thread from the entity'); assert.strictEqual(U.thread(M, 'nope'), null);
  const chk = U.threadCheck(M), by = n => chk.checks.find(c => c.name.includes(n));
  assert.deepStrictEqual(chk.levels, { conceptual: 5, logical: 5, physical: 5 }); assert.ok(by('has a concept').ok && by('linked to a logical').ok && by('between concepts').ok && by('primary key').ok && by('in a schema').ok);
  assert.ok(!by('entity has a steward').ok && by('entity has a steward').count === 3, 'no steward on Sales Order, Order Line, Ledger: ' + JSON.stringify(by('entity has a steward'))); assert.ok(!by('attribute has a description').ok && by('attribute has a description').sample[0] === 'Customer.Email Address (notes)');
  assert.ok(by('Databricks script').ok && by('Snowflake script').ok);
  // break the thread and the checks say so
  const X = JSON.parse(JSON.stringify(M)); X.concepts[0].e = undefined; delete X.concepts[0].e; m.syncConcepts(X); const x = U.threadCheck(X); assert.ok(!x.checks.find(c => c.name.includes('linked to a logical')).ok && !x.checks.find(c => c.name.includes('has a concept')).ok);
  const rows = U.threadRows(M); assert.strictEqual(rows[0].join('|'), U.THREAD_HEAD.join('|')); assert.strictEqual(rows.length - 1, 17, 'one row per attribute');
  const r = rows.find(x => x[5] === 'Email Address'); assert.deepStrictEqual([r[0], r[1], r[2], r[3], r[4], r[7], r[9], r[10], r[11], r[12], r[13], r[14], r[18], r[19]], ['customer', 'customer_core', 'Customer', 'Customer', 'Master', '', 'customer', 'customer', 'email', 'string', 'TEXT(18)', 'yes', 'Bo', 'pii; pii_category=contact']);
  const E = JSON.parse(JSON.stringify(M)); E.e[0].a[1].d = '=HYPERLINK("x")'; assert.ok(U.threadCsv(E).includes(`"'=HYPERLINK(""x"")"`), 'a spreadsheet cannot run a description as a formula');
}
// ---- save it as a repository and read it back (every level, links, metadata)
{
  const files = REPO.toFiles(M), back = REPO.fromFiles(files).model;
  assert.ok([...files.keys()].some(p => p.startsWith('metrics/')) && [...files.keys()].some(p => p.startsWith('concepts/'))); assert.strictEqual(back.concepts.length, 5); assert.strictEqual(back.e.length, 5); assert.strictEqual(back.metrics.length, 1); assert.strictEqual(back.catalog, 'shop_cat'); assert.deepStrictEqual(back.schemas, M.schemas);
  // eslint-disable-next-line no-unused-vars -- stm's assertion sits inside the trailing comment, so it never runs: a check to add
  assert.strictEqual(back.diagrams.length, 4); assert.strictEqual(back.diagrams[0].objs.length, 4); assert.strictEqual(back.e.find(e => e.n === 'Customer').a.find(a => d.cname(a) === 'email').gt, 'Email Address'); const stm = x => x.replace(/CONSTRAINT PK\d+ /g, 'CONSTRAINT PK<n> ').split('\n\n').sort().join('\n\n'); // PK<n> is the table's ordinal in model order, and a repository lists entities by name assert.strictEqual(stm(d.sql(back, 'databricks')), stm(d.sql(M, 'databricks')), 'the same statements (a repository lists entities by name)');
}
{ // facts found in the real industry models: long value patterns, free-text "tags", and ids that must never collide in a model with tens of thousands of attributes
  const J = JSON.parse(JSON.stringify(make())), prod = J.model.domains[0].products[0], a0 = prod.attributes[0], a1 = prod.attributes[1];
  a0.value_regex = 'x|'.repeat(185) + 'y'; delete a1.tag_set; a1.tags = '[enum-ref-candidate: class_1|class_2 \u2014 promote to reference product]'; // 371 characters; a note, not key=value
  const { model } = MJ.fromJson(J), e = model.e.find(x => x.pn === (prod.table_name || prod.name)); assert.strictEqual(e.a[0].rx.length, 371); assert.ok(!e.a[1].tags || !Object.keys(e.a[1].tags).length, 'free text is not a tag');
  a1.tags = 'owner=sales, pii=true'; assert.deepStrictEqual(MJ.fromJson(J).model.e.find(x => x.pn === (prod.table_name || prod.name)).a[1].tags, { owner: 'sales', pii: 'true' });
  a0.business_glossary_term = 'Term '.repeat(50).trim(); assert.ok(MJ.fromJson(J).model.glossary.some(g => g.term.length === 249), 'a 249-character business term (the banking model has a 202-character one) is accepted');
  const ids = new Set(); for (let i = 0; i < 300000; i++) ids.add(m.uid()); assert.strictEqual(ids.size, 300000, 'ids are unique');
}
console.log('modeljson ok');
