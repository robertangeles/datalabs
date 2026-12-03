// run: node test/cloud-dialects.test.js — Databricks and Snowflake: namespaces, metadata, DDL, parsing, round trip, comparison.
const assert = require('assert');
const m = require('../model.js'), d = require('../ddl.js'), P = require('../ddlparse.js'), R = require('../reverse.js'), C = require('../compare.js');
const { sample, clone, find, att } = require('./fixtures');
const LK = ['databricks', 'snowflake'], CM = { comments: true, colComments: true }; // comments are off by default: the round trips below write them
const shopM = () => { const M = sample(); M.catalog = 'shop'; M.schemas = [{ n: 'sales', d: 'Sales domain', tags: { dbx_division: 'business' } }]; M.e.forEach(e => { e.sc = 'sales'; }); M.views = [];
  const c = find(M, 'cust'); c.tags = { confidential: '' }; c.cls = 'master_data'; c.sub = 'customer_core'; c.steward = 'Ann'; const em = att(M, 'cust', 'Email'); em.tags = { pii_email: 'true' }; em.gt = 'Email Address'; return M; };

// ---- the dialects exist everywhere the six old ones do
assert.deepStrictEqual(d.DIALECTS, m.TARGETS); assert.ok(LK.every(x => d.DIALECTS.includes(x)));
assert.strictEqual(d.mapType('VARCHAR(120)', 'databricks'), 'string'); assert.strictEqual(d.mapType('VARCHAR(120)', 'snowflake'), 'VARCHAR(120)'); assert.strictEqual(d.mapType('TIMESTAMP', 'snowflake'), 'TIMESTAMP'); assert.strictEqual(d.mapType('TIMESTAMPTZ', 'snowflake'), 'TIMESTAMP_TZ'); assert.strictEqual(d.mapType('JSON', 'snowflake'), 'VARCHAR(18)', 'JSON has no native Snowflake mapping'); assert.strictEqual(d.mapType('VARIANT', 'snowflake'), 'VARIANT'); assert.strictEqual(d.mapType('NUMERIC(18,2)', 'databricks'), 'decimal(18, 2)');
assert.strictEqual(d.mapType('STRING', 'postgres'), 'varchar(18)'); assert.strictEqual(d.quoteId('databricks', 'a.b'), 'a.b'); assert.strictEqual(d.quoteId('databricks', 'a.order'), 'a.order', 'reserved words are not quoted by default'); assert.strictEqual(d.quoteId('databricks', 'a.order', { quote: true, quoteMode: 'conflict' }), 'a.`order`'); assert.strictEqual(d.quoteId('snowflake', 'a.b c'), 'a."b c"'); assert.strictEqual(d.fold('snowflake', 'ab'), 'ab', 'names are written as modelled'); assert.strictEqual(d.fold('databricks', 'Ab'), 'Ab');

// ---- metadata is validated like everything else
{
  const M = shopM(); assert.strictEqual(m.validate(M), null);
  const bad = (f, re, msg) => { const X = clone(M); f(X); const e = m.validate(X); assert.ok(e && re.test(e), `${msg}: ${e}`); };
  bad(X => { X.catalog = 'a.b'; }, /dot/, 'a dot in the catalog'); bad(X => { X.schemas = [{ n: 'a' }, { n: 'A' }]; }, /bad schema/, 'duplicate schema'); bad(X => { X.schemas[0].d = 'x\nGO\ny'; }, /bad description/, 'a client line in a schema description');
  bad(X => { X.e[0].sc = 'a.b'; }, /dot/, 'a dot in a schema name'); bad(X => { X.e[0].tags = { k: 5 }; }, /tag is not valid/, 'a tag value that is not text'); bad(X => { X.e[0].tags = ['a']; }, /not a key\/value/, 'tags as a list'); bad(X => { X.e[0].a[0].tags = { ['k'.repeat(101)]: 'v' }; }, /tag is not valid/, 'a long tag key');
  bad(X => { X.e[0].a[0].gt = 'a\u0000b'; }, /not valid text/, 'control characters in a glossary term'); bad(X => { X.e[0].steward = 'x'.repeat(201); }, /not valid text/, 'a long steward');
  const t = clone(M); t.e[0].tags = Object.fromEntries(Array.from({ length: 201 }, (_, i) => ['k' + i, 'v'])); assert.ok(/not a key\/value/.test(m.validate(t)), 'too many tags');
}

// ---- the DDL
{
  const M = shopM(), G = { header: false, comments: true, perms: true }, db = d.sql(M, 'databricks', G), sf = d.sql(M, 'snowflake', G);
  assert.ok(db.startsWith('CREATE CATALOG IF NOT EXISTS shop\n;') && db.includes("CREATE SCHEMA IF NOT EXISTS shop.sales COMMENT 'Sales domain'\n;") && db.includes("ALTER SCHEMA shop.sales SET TAGS ('dbx_division' = 'business')\n;"));
  assert.ok(db.includes('CREATE TABLE shop.sales.Customer\n(') && /\)\n;/.test(db) && !db.includes('USING DELTA') /* no USING clause */ && db.includes("COMMENT ON TABLE shop.sales.Customer IS 'A person who buys things'\n;") && db.includes('CONSTRAINT PK1 PRIMARY KEY (Id)') && /\n    Id +int +NOT NULL,/.test(db), 'Databricks writes no identity: just NOT NULL');
  assert.ok(db.includes("ALTER TABLE shop.sales.Customer SET TAGS ('confidential' = '', 'dbx_data_type' = 'master_data', 'dbx_domain' = 'sales', 'dbx_subdomain' = 'customer_core', 'steward' = 'Ann')\n;") && db.includes("ALTER TABLE shop.sales.Customer ALTER COLUMN Email SET TAGS ('dbx_business_glossary_term' = 'Email Address', 'pii_email' = 'true')\n;"));
  assert.ok(/ALTER TABLE shop\.sales\.`Customer Order` ADD CONSTRAINT RefCustomer1 \n    FOREIGN KEY \(Customer_Id\)\n    REFERENCES shop\.sales\.Customer\n;/.test(db), 'foreign keys come last, fully qualified, named Ref<Parent><n>, no column list after REFERENCES on Databricks'); assert.ok(!db.includes('UNIQUE'), 'Databricks has no UNIQUE');
  assert.ok(sf.startsWith('CREATE DATABASE IF NOT EXISTS shop\n;') && sf.includes('CREATE TAG IF NOT EXISTS shop._TAGS.pii_email\n;') && /\n    Id +INTEGER IDENTITY\(1,1\),/.test(sf) && sf.includes("COMMENT ON TABLE shop.sales.Customer IS 'A person who buys things'\n;") && /Email +VARCHAR\(120\) +NOT NULL,/.test(sf) && sf.includes('UNIQUE (Email)'));
  assert.ok(sf.includes(`ALTER TABLE shop.sales.Customer MODIFY COLUMN Email SET TAG shop._TAGS.dbx_business_glossary_term = 'Email Address', shop._TAGS.pii_email = 'true'\n;`) && sf.includes('shop.sales."Customer Order" ADD CONSTRAINT RefCustomer1 \n    FOREIGN KEY (Customer_Id)'), 'Snowflake names are written as modelled');
  // a junction table made from a many-to-many relationship lives in its parents' schema
  assert.ok(db.includes('shop.sales.`Student Course`')); assert.ok(!/CREATE TABLE IF NOT EXISTS shop\.`Student Course`/.test(db));
  // the other dialects still write schema-qualified names when a schema is set, and none when it is not
  assert.ok(d.sql(M, 'postgres', { owner: true }).includes('CREATE TABLE sales."Customer"(')); assert.ok(!d.sql(M, 'postgres').includes('sales.'), 'Generate Owner is off by default');
}

// ---- text that tries to break out of a literal stays a literal (and reads back the same)
{
  const M = shopM(), evil = "it's \\ a \"test\"; DROP TABLE x; -- ", tagv = "v'); DROP TABLE y; --";
  find(M, 'cust').d = evil; att(M, 'cust', 'Email').d = evil + 'col'; find(M, 'cust').tags = { ["k'1"]: tagv }; M.schemas[0].d = evil;
  for (const t of LK) {
    const sql = d.sql(M, t, CM), back = R.schemaToModel(P.parseDDL(sql, t).schema, t).model, c = back.e.find(e => e.n.toLowerCase() === 'customer');
    assert.strictEqual(c.d, evil, t + ': the table comment survives'); assert.strictEqual(c.a.find(a => a.n.toLowerCase() === 'email').d, evil + 'col'); assert.strictEqual(c.tags["k'1"], tagv, t + ': a tag with quotes survives'); assert.strictEqual(back.schemas.find(s => s.n.toLowerCase() === 'sales').d, evil);
    assert.strictEqual(P.parseDDL(sql, t).warnings.filter(w => /Could not parse/.test(w)).length, 0, t);
  }
  assert.throws(() => d.strLit('databricks', 'a\nGO\nb'), /Refusing/);
}

// ---- reading DDL: the style the imported models are written in
{
  const sql = `-- Schema for Domain: audience
CREATE CATALOG IF NOT EXISTS \`ads\`;
CREATE DATABASE IF NOT EXISTS \`ads\`.\`audience\` COMMENT 'SSOT for audience data';
CREATE OR REPLACE TABLE \`ads\`.\`audience\`.\`segment\` (
    \`segment_id\` BIGINT COMMENT 'Unique identifier. Primary key.',
    \`taxonomy_id\` BIGINT COMMENT 'Foreign key linking to audience.taxonomy.',
    \`kind\` STRING COMMENT 'Valid values are \`a|b\`',
    \`tags\` ARRAY<STRING>,
    \`score\` DECIMAL(10,2),
    CONSTRAINT pk_segment PRIMARY KEY(\`segment_id\`)
) COMMENT 'Master record of audience segments.' TBLPROPERTIES ('quality' = 'silver');
CREATE OR REPLACE TABLE \`ads\`.\`audience\`.\`taxonomy\` (\`taxonomy_id\` BIGINT, CONSTRAINT pk_taxonomy PRIMARY KEY(\`taxonomy_id\`)) COMMENT 'Taxonomy.';
ALTER SCHEMA \`ads\`.\`audience\` SET TAGS ('dbx_division' = 'business');
ALTER TABLE \`ads\`.\`audience\`.\`segment\` SET TAGS ('dbx_domain' = 'audience', 'dbx_subdomain' = 'segments');
ALTER TABLE \`ads\`.\`audience\`.\`segment\` ALTER COLUMN \`kind\` SET TAGS ('pii' = '', 'dbx_business_glossary_term' = 'Segment Kind');
ALTER TABLE \`ads\`.\`audience\`.\`segment\` ADD CONSTRAINT \`fk_audience_segment_taxonomy_id\` FOREIGN KEY (\`taxonomy_id\`) REFERENCES \`ads\`.\`audience\`.\`taxonomy\`(\`taxonomy_id\`);
CREATE OR REPLACE VIEW \`ads\`.\`_metrics\`.\`audience_segment\`
WITH METRICS
LANGUAGE YAML
AS $$
  version: 1.1
  source: ads.audience.segment
$$;`;
  const r = P.parseDDL(sql, 'databricks'), S = r.schema;
  assert.deepStrictEqual(r.warnings, [], r.warnings.join('|')); assert.strictEqual(S.catalog, 'ads'); assert.deepStrictEqual(S.tables.map(t => t.name), ['audience.segment', 'audience.taxonomy']);
  const seg = S.tables[0]; assert.deepStrictEqual(seg.pk, ['segment_id']); assert.strictEqual(seg.comment, 'Master record of audience segments.'); assert.strictEqual(seg.columns[2].comment, 'Valid values are `a|b`'); assert.strictEqual(seg.columns[3].type, 'ARRAY<STRING>'); assert.deepStrictEqual(seg.fks, [{ name: 'fk_audience_segment_taxonomy_id', cols: ['taxonomy_id'], refTable: 'audience.taxonomy', refCols: ['taxonomy_id'] }]);
  assert.deepStrictEqual(seg.tags, { dbx_domain: 'audience', dbx_subdomain: 'segments' }); assert.deepStrictEqual(seg.columns[2].tags, { pii: '', dbx_business_glossary_term: 'Segment Kind' }); assert.deepStrictEqual(S.schemas, [{ name: 'audience', comment: 'SSOT for audience data', tags: { dbx_division: 'business' } }]);
  assert.deepStrictEqual(S.metrics, [{ name: '_metrics.audience_segment', yaml: '  version: 1.1\n  source: ads.audience.segment' }], 'a metric view body is kept whole');
  const M = R.schemaToModel(S, 'databricks').model; assert.strictEqual(m.validate(M), null); const e = M.e[0];
  assert.deepStrictEqual([M.catalog, e.n, e.sc, e.sub, e.a[2].gt], ['ads', 'segment', 'audience', 'segments', 'Segment Kind']); assert.strictEqual(e.a[3].t, 'ARRAY<STRING>', 'a type with no logical equivalent stays exactly as written'); assert.strictEqual(d.ptype(M, e.a[3], 'databricks'), 'ARRAY<STRING>'); assert.strictEqual(M.r.length, 1);
  // Snowflake
  const sf = P.parseDDL(`CREATE DATABASE IF NOT EXISTS SHOP;\nCREATE SCHEMA IF NOT EXISTS SHOP.SALES COMMENT = 'Sales';\nCREATE TABLE IF NOT EXISTS SHOP.SALES.T (ID NUMBER(38,0) AUTOINCREMENT NOT NULL COMMENT 'Key', N VARCHAR(30), TS TIMESTAMP_NTZ(9), V VARIANT, CONSTRAINT PK_T PRIMARY KEY (ID)) COMMENT = 'Tbl';\nALTER TABLE SHOP.SALES.T SET TAG SHOP.TAGS.PII = 'yes', SHOP.TAGS.OWNER = 'x';`, 'snowflake');
  assert.deepStrictEqual(sf.warnings, [], sf.warnings.join('|')); assert.deepStrictEqual(sf.schema.tables[0].tags, { PII: 'yes', OWNER: 'x' }); assert.strictEqual(sf.schema.tables[0].columns[0].ai, true); assert.strictEqual(sf.schema.catalog, 'SHOP'); assert.strictEqual(sf.schema.tables[0].name, 'SALES.T');
  const SM = R.schemaToModel(sf.schema, 'snowflake').model; assert.deepStrictEqual(SM.e[0].a.map(a => a.t), ['NUMERIC(38,0)', 'VARCHAR(30)', 'TIMESTAMP', 'JSON']);
}

// ---- round trip: model -> SQL -> model -> SQL is the same text, with every piece of metadata kept
for (const t of LK) {
  const M = shopM(); M.target = t; const sql = d.sql(M, t, CM), back = R.schemaToModel(P.parseDDL(sql, t).schema, t), N = back.model;
  assert.deepStrictEqual(back.warnings, [], t + ': ' + back.warnings.join('|')); assert.strictEqual(m.validate(N), null);
  assert.strictEqual(d.sql(N, t, CM), sql, t + ': the script is identical after a round trip'); assert.strictEqual(N.e.length, M.e.length + 1, 'the many-to-many came back as its junction table'); assert.strictEqual(N.r.length, M.r.length + 1);
  const c = N.e.find(e => e.n.toLowerCase() === 'customer'); assert.deepStrictEqual([c.cls, c.sub, c.steward, c.tags], ['master_data', 'customer_core', 'Ann', { confidential: '' }]); assert.strictEqual(c.a.find(a => a.n.toLowerCase() === 'email').gt, 'Email Address');
  const diff = C.diffSchemas(d.toSchema(M, t), d.toSchema(N, t), t, {}); assert.deepStrictEqual(diff.items.map(i => i.label), [], t + ': comparing a model with its own re-import finds nothing');
}

// ---- comparison writes Databricks / Snowflake ALTERs
for (const t of LK) {
  const A = shopM(), B = clone(A); att(B, 'cust', 'Email').t = 'VARCHAR(300)'; att(B, 'prod', 'Price').nn = true; find(B, 'prod').a.push({ id: 'zz', n: 'Weight', t: 'NUMERIC(8,2)', pk: false, d: 'Shipping weight' }); find(B, 'stu').a.push({ id: 'zy', n: 'Gone', t: 'INTEGER', pk: false });
  const diff = C.diffSchemas(d.toSchema(A, t), d.toSchema(B, t), t, {}), sql = C.scriptFor(diff.items, t).sql, up = x => (t === 'snowflake' ? x.toUpperCase() : x);
  assert.ok(sql.includes(t === 'databricks' ? "ADD COLUMN Weight decimal(8, 2) COMMENT 'Shipping weight'" : `ADD COLUMN Weight NUMBER(8, 2) COMMENT 'Shipping weight'`), sql); assert.ok(/ALTER COLUMN Price SET NOT NULL/.test(sql)); assert.ok(/ADD COLUMN Gone/.test(sql));
  if (t === 'snowflake') assert.ok(sql.includes('SET DATA TYPE VARCHAR(300)')); else assert.ok(!/email/i.test(sql), 'Databricks writes VARCHAR as STRING: a longer VARCHAR is no change');
  assert.ok(!/BEGIN/.test(sql), 'DDL commits as it goes: no transaction wrapper');
}

// ---- lint
{
  const M = shopM(); att(M, 'cust', 'Email').uq = true; find(M, 'cust').idx = [{ id: 'i1', n: 'ix', cols: [att(M, 'cust', 'Email').id] }]; delete find(M, 'prod').sc;
  const L = d.lint(M, 'databricks').map(x => x.msg); assert.ok(L.some(x => /no UNIQUE constraint/.test(x)) && L.some(x => /writes only non-unique indexes/.test(x)) && L.some(x => /no schema/.test(x)), L.join('|')); assert.ok(!d.lint(M, 'snowflake').some(x => /UNIQUE/.test(x.msg)));
}
console.log('cloud-dialects ok');
