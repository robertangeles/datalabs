// run: node test/engines.js   Executes generated DDL in real engines (sql.js SQLite, isolated Postgres; an isolated MySQL if MYSQL_HOME names an extracted MySQL Community tarball; SQL Server in rootless Podman if MSSQL_PODMAN=1).
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js');
const pgc = require('./pgcluster'), myc = require('./mysqlcluster'), msc = require('./mssqlcluster');

const fx = require('./fixtures'), { norm, clone, mutations } = fx;
// Names are written as modelled (Customer, "Customer Order", PK1, RefCustomer1). PostgreSQL then needs the view bodies to say so too.
const pgView = M => { for (const v of M.views) v.sql = v.sql.replace(/\b(customer|product|id|price)\b/g, w => `"${w[0].toUpperCase()}${w.slice(1)}"`); return M; };
// A saved model keeps its object numbers (PK<n>, Ref<Parent><n>), so a changed copy of it must too: number the base (and resolve its many-to-many) before it is copied.
const sample = () => { const M = fx.sample(); M.r.filter(r => r.card === 'N:M').forEach(r => m.resolveNM(M, r.id)); m.numberObjects(M); return M; }; // the junction table is a real entity of the saved model, with its own numbers
const CMT = { comments: true, colComments: true }; // comments are written only when asked (the Generate Database wizard's options)
const pgSample = () => pgView(sample());
const CMP = require('../compare.js');
const rv = require('../reverse.js'), db = require('../db.js');
const results = [];
const note = (name, status) => { results.push([name, status]); console.log(status.padEnd(10), name); };
// PostgreSQL: ER_PG_VERSION=<major> selects /usr/lib/postgresql/<major> (README, "Reproduce the verification"). pgStart prints the server major version (asked of the server) and pgc.start asserts it is the selected one.
const noPg = name => note(name, `UNVERIFIED (no PostgreSQL server binaries${process.env.ER_PG_VERSION ? ` for version ${process.env.ER_PG_VERSION}` : ''} under /usr/lib/postgresql; install a server, or set ER_PG_VERSION to one that is installed)`);
const pgStart = async () => { const pg = await pgc.start(); console.log(`           (PostgreSQL ${pg.version} server)`); assert.ok(pg.version >= 10, 'the server major version is known: ' + pg.version); pgVersions.add(pg.version); return pg; };
const pgVersions = new Set();

async function sqlite() {
  const initSqlJs = require('sql.js');
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run('PRAGMA foreign_keys=ON');
  const M = sample();
  M.r.find(r => r.p === 'emp').opt = true; // a new relationship is mandatory (the default), so the recursive one is made optional here
  assert.deepStrictEqual(ddl.lint(M, 'sqlite').filter(x => x.level === 'error'), []);
  db.exec(ddl.sql(M, 'sqlite'));
  const tables = db.exec("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")[0].values.flat();
  assert.deepStrictEqual(tables.filter(t => !t.startsWith('sqlite_')), ['Course', 'Customer', 'Customer Order', 'Employee', 'OrderLine', 'Party', 'Person', 'Product', 'Student', 'Student Course'].sort());
  assert.ok(db.exec("SELECT 1 FROM sqlite_master WHERE type='view' AND name='Expensive Products'")[0], 'view created');
  assert.ok(db.exec("SELECT 1 FROM sqlite_master WHERE type='index' AND name='ix_product_sku'")[0], 'index created');
  db.run("INSERT INTO Customer (Email) VALUES ('a@x')");
  db.run('INSERT INTO "Customer Order" (Customer_Id) VALUES (1)');
  assert.throws(() => db.run('INSERT INTO "Customer Order" (Customer_Id) VALUES (99)'), /FOREIGN KEY/, 'FK enforced');
  assert.throws(() => db.run('INSERT INTO "Customer Order" (Customer_Id) VALUES (NULL)'), /NOT NULL/, 'mandatory parent => NOT NULL');
  assert.throws(() => db.run("INSERT INTO Customer (Email) VALUES ('a@x')"), /UNIQUE/, 'unique enforced');
  db.run('INSERT INTO Employee ("Parent Id") VALUES (NULL)'); // recursive FK is nullable
  assert.strictEqual(db.exec('SELECT Id FROM Customer')[0].values[0][0], 1, 'autoincrement assigned an id');
  db.run('INSERT INTO Party DEFAULT VALUES');
  assert.throws(() => db.run('INSERT INTO Person (Party_Id) VALUES (7)'), /FOREIGN KEY/, 'subtype key must exist in supertype');
  db.run('INSERT INTO Person (Party_Id, Name) VALUES (1, \'p\')');
  assert.throws(() => db.run('INSERT INTO Person (Party_Id) VALUES (1)'), /UNIQUE|PRIMARY/, 'subtype key is the PK');
  note('sqlite: DDL executes; FKs, NOT NULL, UNIQUE, autoincrement, view, index behave', 'VERIFIED');
}

async function sqliteReverse() {
  const SQL = await require('sql.js')();
  const make = text => { const d = new SQL.Database(); d.exec(text); const b = d.export(); d.close(); return b; };
  const { schema, warnings } = await db.introspectSqlite(make(ddl.sql(sample(), 'sqlite'))); fx.assertNeutralSchema(schema);
  const names =schema.tables.map(t => t.name);
  for (const t of ['Customer', 'Customer Order', 'OrderLine', 'Student Course', 'Person', 'Employee']) assert.ok(names.includes(t), 'missing ' + t);
  assert.strictEqual(schema.tables.reduce((n, t) => n + t.fks.length, 0), 8, 'foreign keys');
  assert.deepStrictEqual(schema.views.map(v => v.name), ['Expensive Products']);
  assert.ok(/^SELECT id FROM product/i.test(schema.views[0].sql), 'view body extracted: ' + schema.views[0].sql);
  const cust = schema.tables.find(t => t.name === 'Customer');
  assert.deepStrictEqual(cust.pk, ['Id']); assert.strictEqual(cust.columns[0].ai, true, 'AUTOINCREMENT detected');
  assert.strictEqual(cust.columns.find(c => c.name === 'Joined').def, 'CURRENT_TIMESTAMP');
  assert.ok(cust.uniques.some(u => u.cols[0] === 'Email'));
  assert.ok(schema.tables.find(t => t.name === 'Product').indexes.some(i => i.name === 'ix_product_sku' && i.unique));
  const { model } = rv.schemaToModel(schema, 'sqlite');
  assert.strictEqual(m.validate(model), null);
  const again = (await db.introspectSqlite(make(ddl.sql(model, 'sqlite')))).schema;
  assert.deepStrictEqual(norm(again), norm(schema), 'DB -> model -> DDL -> DB -> introspect is stable');
  await assert.rejects(db.introspectSqlite(Buffer.from('definitely not sqlite, just text....')), /Not a SQLite/);
  await assert.rejects(db.introspectSqlite(new Uint8Array(4)), /Not a SQLite/);
  assert.deepStrictEqual(warnings, [], "a database with only tables, keys, indexes and a view has nothing to report");
  note('sqlite: introspection round trip (tables, FKs, indexes, views, autoincrement, defaults)', 'VERIFIED');
}

// ---- compare: DB_A + generated script == B (script direction), and model A + merge(DB_B) == DB_B (merge direction)
const names = res => res.items.map(i => i.label);
async function sqliteCompare() {
  const SQL = await require('sql.js')();
  const open = text => { const d = new SQL.Database(); d.exec('PRAGMA foreign_keys=ON'); d.exec(text); return d; };
  const intro = d => db.introspectSqlite(d.export()).then(r => r.schema);
  // changes SQLite can apply with real DDL (it cannot alter columns/keys/FKs in place, and has no names for inline constraints)
  const ok = ['add nullable column', 'add NOT NULL column with default', 'drop column', 'add table with FK and index', 'drop table', 'drop index', 'add index', 'change index columns', 'add view', 'drop view', 'change view'];
  for (const [name, mutate] of mutations.filter(([n]) => ok.includes(n))) {
    const A = sample(), B = clone(A); mutate(B);
    const dbA = open(ddl.sql(A, 'sqlite'));
    const items = CMP.diffSchemas(await intro(dbA), ddl.toSchema(B, 'sqlite'), 'sqlite').items;
    const { sql, manual } = CMP.scriptFor(items, 'sqlite');
    assert.deepStrictEqual(manual, [], name + ': nothing manual');
    dbA.exec(sql);
    const left = CMP.diffSchemas(await intro(dbA), ddl.toSchema(B, 'sqlite'), 'sqlite');
    assert.deepStrictEqual(names(left), [], `script direction: ${name}\n${sql}`);
    // merge direction
    const dbB = open(ddl.sql(B, 'sqlite')), SB = await intro(dbB), A2 = clone(A);
    CMP.applyToModel(A2, CMP.diffSchemas(ddl.toSchema(A2, 'sqlite'), SB, 'sqlite').items, 'sqlite');
    assert.strictEqual(m.validate(A2), null, name + ': merged model valid: ' + m.validate(A2));
    assert.deepStrictEqual(names(CMP.diffSchemas(ddl.toSchema(A2, 'sqlite'), SB, 'sqlite')), [], `merge direction: ${name}`);
  }
  // what SQLite cannot do is reported, never emitted as broken SQL, and the script still runs
  for (const name of ['change type', 'primary key change', 'drop FK but keep the column', 'add FK on a new column']) {
    const A = sample(), B = clone(A); mutations.find(x => x[0] === name)[1](B);
    const dbA = open(ddl.sql(A, 'sqlite')), res = CMP.diffSchemas(await intro(dbA), ddl.toSchema(B, 'sqlite'), 'sqlite');
    const { sql, manual } = CMP.scriptFor(res.items, 'sqlite');
    assert.ok(manual.length >= 1 && /-- MANUAL/.test(sql), name);
    dbA.exec(sql); // comments only (or valid statements): must not throw
  }
  note('sqlite: compare — generated script and model merge both converge on real databases; unsupported operations are reported as MANUAL', 'VERIFIED');
}

async function postgresCompare(pg) {
  const cfg = db.parseConn({ kind: 'postgres', ...pg.config, port: pg.port, schema: 'public' });
  const reset = async text => { const c = await pgc.client(pg.config); await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;'); if (text) await c.query(text); await c.end(); };
  const intro = () => db.introspectPostgres(cfg).then(r => fx.assertNeutralSchema(r.schema));
  let n = 0;
  for (const [name, mutate] of mutations.filter(([n]) => !/rename|change view/.test(n))) { // renames need ids, which a database does not have
    const A = pgSample(), B = clone(A); mutate(B); pgView(B);
    await reset(ddl.sql(A, 'postgres'));
    const items = CMP.diffSchemas(await intro(), ddl.toSchema(B, 'postgres'), 'postgres').items;
    const { sql, manual } = CMP.scriptFor(items, 'postgres');
    assert.deepStrictEqual(manual, [], name + ': nothing manual on postgres');
    const c = await pgc.client(pg.config);
    try { await c.query(sql); } catch (e) { throw new Error(`${name}: the generated script failed: ${e.message}\n${sql}`); } finally { await c.end(); }
    assert.deepStrictEqual(names(CMP.diffSchemas(await intro(), ddl.toSchema(B, 'postgres'), 'postgres')), [], `script direction: ${name}\n${sql}`);
    await reset(ddl.sql(B, 'postgres'));
    const SB = await intro(), A2 = clone(A);
    CMP.applyToModel(A2, CMP.diffSchemas(ddl.toSchema(A2, 'postgres'), SB, 'postgres').items, 'postgres');
    assert.strictEqual(m.validate(A2), null, name + ': merged model valid: ' + m.validate(A2));
    assert.deepStrictEqual(names(CMP.diffSchemas(ddl.toSchema(A2, 'postgres'), SB, 'postgres')), [], `merge direction: ${name}`);
    n++;
  }
  note(`postgres ${pg.version}: compare — script and merge converge on a real server for ${n} kinds of change`, 'VERIFIED');
}

async function postgres() {
  if (!pgc.available) return noPg('postgres');
  const pg = await pgStart();
  try {
    const c = await pgc.client(pg.config);
    const M = pgSample();
    assert.deepStrictEqual(ddl.lint(M, 'postgres').filter(x => x.level === 'error'), []);
    await c.query(ddl.sql(M, 'postgres', CMT));
    const names = (await c.query("SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1")).rows.map(r => r.table_name);
    for (const t of ['Customer', 'Customer Order', 'OrderLine', 'Student Course', 'Person', 'Employee', 'Expensive Products']) assert.ok(names.includes(t), 'missing ' + t + ' in ' + names);
    assert.strictEqual((await c.query("SELECT count(*)::int n FROM information_schema.table_constraints WHERE constraint_type='FOREIGN KEY'")).rows[0].n, 8, 'cust-ord, ord-line, prod-line, 2x junction, party-person, emp self, cust-person');
    await c.query("INSERT INTO \"Customer\" (\"Email\") VALUES ('a@x')");
    await c.query('INSERT INTO "Customer Order" ("Customer_Id") VALUES (1)');
    await assert.rejects(c.query('INSERT INTO "Customer Order" ("Customer_Id") VALUES (99)'), /foreign key/i);
    await assert.rejects(c.query('INSERT INTO "Customer Order" ("Customer_Id") VALUES (NULL)'), /null value/i);
    await assert.rejects(c.query("INSERT INTO \"Customer\" (\"Email\") VALUES ('a@x')"), /unique/i);
    assert.strictEqual((await c.query('SELECT "Id" FROM "Customer"')).rows[0].Id, 1, 'identity column assigned an id');
    assert.strictEqual((await c.query("SELECT data_type FROM information_schema.columns WHERE table_name='Product' AND column_name='Price'")).rows[0].data_type, 'numeric');
    assert.strictEqual((await c.query("SELECT data_type FROM information_schema.columns WHERE table_name='Customer' AND column_name='Joined'")).rows[0].data_type, 'timestamp without time zone');
    await c.end();
    note(`postgres ${pg.version}: DDL executes in a real server; FKs, NOT NULL, UNIQUE, identity, types behave`, 'VERIFIED');
    // --- reverse engineer the database we just built
    const cfg = { kind: 'postgres', ...pg.config, schema: 'public' };
    const first = await db.introspectPostgres(db.parseConn({ ...cfg, port: pg.port })); fx.assertNeutralSchema(first.schema);
    const t = n => first.schema.tables.find(x => x.name === n);
    assert.strictEqual(first.schema.tables.length, 10);
    assert.strictEqual(first.schema.tables.reduce((n, x) => n + x.fks.length, 0), 8);
    assert.ok(t('Customer').columns[0].ai, 'identity column detected');
    assert.strictEqual(t('Customer').comment, 'A person who buys things', 'table comment read back from the server');
    assert.strictEqual(t('Customer').columns.find(x => x.name === 'Email').comment, "Login address (it's unique) \\ really", 'column comment with a quote and a backslash survives COMMENT ON and back');
    assert.strictEqual(t('Customer').columns.find(x => x.name === 'Email').type, 'character varying(120)');
    assert.strictEqual(t('Customer').columns.find(x => x.name === 'Joined').def, 'CURRENT_TIMESTAMP');
    assert.ok(t('Product').indexes.some(i => i.name === 'ix_product_sku' && i.unique), 'unique index kept as an index');
    assert.deepStrictEqual(first.schema.views.map(v => v.name), ['Expensive Products']);
    const { model } = rv.schemaToModel(first.schema, 'postgres');
    assert.strictEqual(m.validate(model), null);
    const c2 = await pgc.client(pg.config);
    await c2.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await c2.query(ddl.sql(model, 'postgres', CMT));
    await c2.end();
    const second = await db.introspectPostgres(db.parseConn({ ...cfg, port: pg.port }));
    assert.deepStrictEqual(norm(second.schema), norm(first.schema), 'DB -> model -> DDL -> DB -> introspect is stable');
    // read-only: introspection must not leave anything behind or need write access
    const c3 = await pgc.client(pg.config);
    assert.strictEqual((await c3.query("SELECT count(*)::int n FROM pg_stat_activity WHERE application_name='archos-datalabs'")).rows[0].n, 0, 'introspection connection closed');
    await c3.end();
    note(`postgres ${pg.version}: introspection round trip (identity, defaults, FKs, unique index, views)`, 'VERIFIED');
    await postgresCompare(pg);
  } finally { pg.stop(); }
}

// a PostgreSQL database with two schemas, read through the real catalog queries (serials, free sequences, referential actions, schema-spanning keys, the notes)
const PG_SCHEMAS = `
CREATE SCHEMA crm; CREATE SCHEMA shop;
CREATE TABLE crm.region (id integer PRIMARY KEY, name text NOT NULL);
CREATE TABLE crm.customer (customer_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, region_id integer, referred_by integer, email text,
  CONSTRAINT customer_region_fk FOREIGN KEY (region_id) REFERENCES crm.region(id) ON DELETE SET NULL,
  CONSTRAINT customer_ref_fk FOREIGN KEY (referred_by) REFERENCES crm.customer(customer_id),
  CONSTRAINT customer_email_chk CHECK (email LIKE '%@%'));
CREATE TABLE crm.contact_note (note_id serial PRIMARY KEY, customer_id integer NOT NULL, note text,
  CONSTRAINT note_customer_fk FOREIGN KEY (customer_id) REFERENCES crm.customer(customer_id) ON DELETE CASCADE ON UPDATE RESTRICT);
CREATE SEQUENCE shop.invoice_seq;
CREATE TYPE shop.order_state AS ENUM ('new', 'paid');
CREATE TABLE shop.orders (order_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, customer_id integer NOT NULL, invoice_no bigint DEFAULT nextval('shop.invoice_seq'), state shop.order_state DEFAULT 'new',
  CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES crm.customer(customer_id) ON DELETE CASCADE);
CREATE TABLE shop.audit (id integer PRIMARY KEY, order_id bigint DEFAULT 0, n integer);
ALTER TABLE shop.audit ADD CONSTRAINT audit_order_fk FOREIGN KEY (order_id) REFERENCES shop.orders(order_id) ON DELETE SET DEFAULT NOT VALID;
ALTER TABLE shop.audit ADD CONSTRAINT audit_n_chk CHECK (n > 0) NOT VALID;
CREATE TABLE shop.line (id integer PRIMARY KEY, order_id bigint, CONSTRAINT line_order_fk FOREIGN KEY (order_id) REFERENCES shop.orders(order_id) DEFERRABLE INITIALLY DEFERRED);
CREATE FUNCTION shop.touch() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
CREATE TRIGGER orders_trg BEFORE INSERT ON shop.orders FOR EACH ROW EXECUTE FUNCTION shop.touch();
CREATE MATERIALIZED VIEW shop.mv AS SELECT 1 AS one;
CREATE TABLE shop.big (d date, v int) PARTITION BY RANGE (d); CREATE TABLE shop.big_2024 PARTITION OF shop.big FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
COMMENT ON TABLE crm.region IS 'Sales regions'; COMMENT ON COLUMN crm.contact_note.note IS 'Free-form note';`;
async function postgresSchemas() {
  if (!pgc.available) return noPg('postgres schemas');
  const pg = await pgStart();
  try {
    const c = await pgc.client(pg.config); await c.query(PG_SCHEMAS); await c.end();
    const read = extra => db.introspectPostgres(db.parseConn({ kind: 'postgres', ...pg.config, port: pg.port, ...extra }));
    // one schema (the default): plain names, no owner; the key to another schema is skipped with a note that says how to keep it
    const crm = await read({ schema: 'crm' }), tab = (r, n) => r.schema.tables.find(t => t.name === n), colOf = (t, n) => t.columns.find(x => x.name === n);
    assert.deepStrictEqual(crm.schema.tables.map(t => t.name), ['contact_note', 'customer', 'region']); assert.ok(crm.schema.tables.every(t => t.schema === undefined));
    assert.deepStrictEqual([colOf(tab(crm, 'contact_note'), 'note_id').type, colOf(tab(crm, 'contact_note'), 'note_id').ai, colOf(tab(crm, 'contact_note'), 'note_id').def], ['serial', false, undefined], 'a serial stays serial');
    assert.deepStrictEqual([colOf(tab(crm, 'customer'), 'customer_id').ai, colOf(tab(crm, 'customer'), 'customer_id').gbd], [true, undefined], 'GENERATED ALWAYS identity');
    assert.deepStrictEqual(tab(crm, 'customer').fks.map(f => [f.name, f.onDelete]).sort(), [['customer_ref_fk', undefined], ['customer_region_fk', 'SET NULL']]);
    assert.deepStrictEqual(tab(crm, 'contact_note').fks.map(f => [f.onDelete, f.onUpdate]), [['CASCADE', 'RESTRICT']]);
    assert.strictEqual(tab(crm, 'customer').checks[0].name, 'customer_email_chk');
    assert.deepStrictEqual(crm.warnings, []);
    const shop = await read({ schema: 'shop' });
    const inv = colOf(tab(shop, 'orders'), 'invoice_no'); assert.deepStrictEqual([inv.ai, inv.def], [false, "nextval('shop.invoice_seq'::regclass)"], 'a free sequence is a default, not an identity');
    assert.deepStrictEqual([colOf(tab(shop, 'orders'), 'order_id').ai, colOf(tab(shop, 'orders'), 'order_id').gbd], [true, true]);
    assert.strictEqual(tab(shop, 'orders').fks.length, 0, 'the key to crm is not read in a single-schema run');
    assert.deepStrictEqual(shop.warnings.slice().sort(), [
      '1 enum/domain type(s) are kept by name in the column types; their definitions are not imported.', '1 function(s)/procedure(s) not imported.', '1 materialized view(s) not imported.',
      '1 partitioned table(s) are imported as plain tables; their partitioning and 1 partition(s) are not imported.', '1 sequence(s) (not owned by a column) not imported.', '1 trigger(s) not imported.',
      'CHECK constraint audit_n_chk on audit: NOT VALID not imported.', 'Foreign key audit_order_fk on audit: NOT VALID not imported (the relationship is imported as an enforced, immediate key).',
      'Foreign key line_order_fk on line: DEFERRABLE INITIALLY DEFERRED not imported (the relationship is imported as an enforced, immediate key).',
      'Foreign key orders_customer_fk on orders(customer_id) references crm.customer, which is not in this schema; skipped. Select both schemas on the first page to keep it.'].sort(), shop.warnings.join('\n'));
    assert.ok(!shop.warnings.some(w => /comments|exclusion|could not be read/.test(w)), 'no blanket or false sentence');
    assert.deepStrictEqual(tab(shop, 'audit').fks.map(f => f.onDelete), ['SET DEFAULT']);
    // both schemas in one run: owners, the key between them, the same names kept apart
    const both = await read({ schemas: ['crm', 'shop'] });
    assert.ok(tab(both, 'orders').schema === 'shop' && tab(both, 'region').schema === 'crm');
    assert.deepStrictEqual(tab(both, 'orders').fks.map(f => [f.refSchema, f.refTable, f.onDelete]), [['crm', 'customer', 'CASCADE']]);
    assert.ok(!both.warnings.some(w => /another schema|not in the selected/.test(w)));
    const { model, warnings } = rv.schemaToModel(both.schema, 'postgres');
    assert.strictEqual(m.validate(model), null); assert.strictEqual(model.e.find(e => e.n === 'orders').sc, 'shop'); assert.strictEqual(model.r.length, 6, warnings.join('\n'));
    const sql = ddl.sql(model, 'postgres', { tableCheck: true });
    assert.ok(/ON DELETE CASCADE/.test(sql) && /customer_email_chk/.test(sql), 'actions and CHECK are written back');
    assert.ok(!/customer_email_chk/.test(ddl.sql(model, 'postgres')), 'CHECK stays out of the default script');
    assert.deepStrictEqual(await (async () => { const c2 = await pgc.client(pg.config); const r = (await c2.query("SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' ORDER BY 1")).rows.map(x => x.nspname); await c2.end(); return r; })(), ['crm', 'public', 'shop']);
    assert.deepStrictEqual(await db.listSchemasPostgres(db.parseConn({ kind: 'postgres', ...pg.config, port: pg.port })), { schemas: ['crm', 'public', 'shop'], warnings: [] });
    // the TLS policy against a real server that has no SSL (the cluster is not configured for it), reached through a host name that is not loopback ('localhost.'): nothing ticked stops with the refusal; No encryption connects plain with the notice (also on the schema list and on an error)
    const rem = extra => db.parseConn({ kind: 'postgres', ...pg.config, port: pg.port, host: 'localhost.', ...extra }), PN = db.plainWarning(rem({ plain: true }));
    await assert.rejects(db.introspectPostgres(rem({})), e => e.message === 'The server localhost. does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)', 'no TLS: the connection stops');
    assert.strictEqual((await db.introspectPostgres(rem({ plain: true, schema: 'crm' }))).warnings[0], PN); assert.deepStrictEqual((await db.listSchemasPostgres(rem({ plain: true }))).warnings, [PN]);
    await assert.rejects(db.introspectPostgres(rem({ plain: true, schema: 'crm', database: 'nosuchdb' })), e => /nosuchdb/.test(e.message) && e.message.endsWith(`(${PN})`), 'a failing plain connection carries the notice');
    note(`postgres ${pg.version}: serial vs free sequence, referential actions, notes, several schemas in one run; the TLS policy against a server without SSL`, 'VERIFIED');
  } finally { pg.stop(); }
}

// serials, named unique constraints, a key to a unique column, view dependencies, same-name tables, quoted names, inheritance, partitions: invented names, read from a real server
const PG_KEYS = `
CREATE SCHEMA crm; CREATE SCHEMA shop; CREATE SCHEMA t25; CREATE SCHEMA "Mixed Case";
CREATE TABLE crm.customer (customer_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, full_name text NOT NULL);
CREATE TABLE crm.contact_note (note_id serial PRIMARY KEY, customer_id integer NOT NULL REFERENCES crm.customer ON DELETE CASCADE, body text);
CREATE TABLE shop.product (product_id serial PRIMARY KEY, sku varchar(12) NOT NULL, tag bigserial, small smallserial, CONSTRAINT product_sku_uq UNIQUE (sku), CONSTRAINT product_tag_small_key UNIQUE (tag, small));
CREATE TABLE shop.orders (order_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY, customer_id integer NOT NULL REFERENCES crm.customer(customer_id), product_id integer DEFAULT 0 REFERENCES shop.product ON DELETE SET DEFAULT ON UPDATE RESTRICT,
  sku varchar(12), CONSTRAINT orders_sku_fk FOREIGN KEY (sku) REFERENCES shop.product(sku));
CREATE VIEW shop.v_customer_orders AS SELECT c.customer_id, c.full_name, o.order_id FROM crm.customer c JOIN shop.orders o ON o.customer_id = c.customer_id;
CREATE TABLE public.dup (id integer PRIMARY KEY, note text); CREATE TABLE t25.dup (id integer PRIMARY KEY, pid integer REFERENCES public.dup);
CREATE TABLE "Mixed Case"."Order Line" ("Line No" integer PRIMARY KEY, "Weird""Name" text, lower_col integer UNIQUE);
CREATE TABLE "Mixed Case"."Ref" (id integer PRIMARY KEY, ol integer REFERENCES "Mixed Case"."Order Line"("Line No") ON DELETE SET NULL);
CREATE TABLE t25.par (id integer PRIMARY KEY, alt integer UNIQUE);
CREATE TABLE t25.chi (id integer PRIMARY KEY, a integer, b integer DEFAULT 1, c integer, d integer, e integer REFERENCES t25.par(alt),
  CONSTRAINT chi_a FOREIGN KEY (a) REFERENCES t25.par ON DELETE RESTRICT ON UPDATE CASCADE, CONSTRAINT chi_b FOREIGN KEY (b) REFERENCES t25.par ON DELETE SET DEFAULT ON UPDATE SET NULL,
  CONSTRAINT chi_c FOREIGN KEY (c) REFERENCES t25.par ON DELETE NO ACTION ON UPDATE RESTRICT, CONSTRAINT chi_d FOREIGN KEY (d) REFERENCES t25.par ON DELETE CASCADE ON UPDATE SET DEFAULT);
CREATE TABLE t25.big (d date, v int) PARTITION BY RANGE (d); CREATE TABLE t25.big_2024 PARTITION OF t25.big FOR VALUES FROM ('2024-01-01') TO ('2025-01-01');
CREATE TABLE t25.animal (id integer PRIMARY KEY, name text); CREATE TABLE t25.dog (breed text) INHERITS (t25.animal);`;
async function postgresKeys() {
  if (!pgc.available) return noPg('postgres keys');
  const pg = await pgStart();
  try {
    const c = await pgc.client(pg.config); await c.query(PG_KEYS); await c.end();
    const read = (extra, o) => db.introspectPostgres(db.parseConn({ kind: 'postgres', ...pg.config, port: pg.port, ...extra }), o).then(r => { fx.assertNeutralSchema(r.schema); return r; }), tab = (r, s, n) => r.schema.tables.find(t => t.name === n && t.schema === s);
    const all = await read({ schemas: ['crm', 'shop', 't25', 'Mixed Case', 'public'] });
    assert.deepStrictEqual(['product_id', 'tag', 'small'].map(n => tab(all, 'shop', 'product').columns.find(x => x.name === n)).map(x => [x.type, x.ai, x.def]), [['serial', false, undefined], ['bigserial', false, undefined], ['smallserial', false, undefined]], 'serials stay serials');
    assert.deepStrictEqual(tab(all, 'crm', 'customer').columns[0].ai, true, 'an identity is an identity');
    assert.deepStrictEqual(tab(all, 'shop', 'product').uniques.map(u => u.name).sort(), ['product_sku_uq', 'product_tag_small_key']);
    assert.ok(all.warnings.some(w => /^1 table\(s\) inherit from another table/.test(w)), all.warnings.join('\n')); assert.ok(all.warnings.some(w => /1 partitioned table/.test(w)));
    const { model, warnings } = rv.schemaToModel(all.schema, 'postgres');
    assert.strictEqual(m.validate(model), null); assert.strictEqual(model.r.length, 11, warnings.join('\n')); assert.deepStrictEqual(warnings, []);
    const trg = n => (model.r.find(r => r.cname === n) || {}).trg;
    assert.deepStrictEqual([trg('chi_a'), trg('chi_b'), trg('chi_c'), trg('chi_d'), trg('orders_product_id_fkey')], [{ p: { d: 'R', u: 'C' } }, { p: { d: 'SD', u: 'SN' } }, { p: { u: 'R' } }, { p: { d: 'C', u: 'SD' } }, { p: { d: 'SD', u: 'R' } }], 'RESTRICT, CASCADE, SET NULL, SET DEFAULT, NO ACTION on both clauses');
    assert.deepStrictEqual(model.e.filter(e => e.n === 'dup').map(e => e.sc).sort(), ['public', 't25'], 'the same table name in two schemas: both kept, each with its owner');
    const dupKid = model.r.find(r => r.cname === 'dup_pid_fkey'); assert.deepStrictEqual([model.e.find(e => e.id === dupKid.p).sc, model.e.find(e => e.id === dupKid.c).sc], ['public', 't25'], 'the key goes to the dup of ITS schema');
    assert.ok(model.e.find(e => e.n === 'Order Line' && e.sc === 'Mixed Case').a.some(a => a.n === 'Weird"Name'), 'quoted and mixed-case names are kept exactly');
    assert.ok(model.r.find(r => r.cname === 'chi_e_fkey').pkey, 'a key to a unique column keeps that column as its parent key');
    // the generated script runs in a real server and gives back serials, the named constraints and the key to the unique column (the owners are not written, so one name per table)
    const noDup = rv.schemaToModel(await read({ schemas: ['crm', 'shop', 't25', 'Mixed Case'] }).then(r => ({ ...r.schema, views: [], tables: r.schema.tables.filter(t => t.name !== 'dup') })), 'postgres').model;
    const sql = ddl.sql(noDup, 'postgres');
    const c2 = await pgc.client(pg.config); await c2.query('CREATE DATABASE o25copy'); await c2.end();
    const c3 = await pgc.client({ ...pg.config, database: 'o25copy' });
    try { await c3.query(sql); } catch (e) { throw new Error('the generated script failed: ' + e.message + '\n' + sql); }
    const got = (await c3.query("SELECT pg_get_serial_sequence('product', 'product_id') AS s1, pg_get_serial_sequence('product', 'tag') AS s2, (SELECT string_agg(conname, ',' ORDER BY conname) FROM pg_constraint WHERE contype='u' AND conrelid='product'::regclass) AS u, pg_get_constraintdef((SELECT oid FROM pg_constraint WHERE conname='orders_sku_fk')) AS fk, (SELECT data_type FROM information_schema.columns WHERE table_name='orders' AND column_name='product_id') AS t")).rows[0];
    await c3.end();
    assert.ok(got.s1 && got.s2, 'the serial columns own a sequence again'); assert.strictEqual(got.u, 'product_sku_uq,product_tag_small_key'); assert.ok(/REFERENCES product\(sku\)/.test(got.fk), got.fk); assert.strictEqual(got.t, 'integer', 'the child of a serial is a plain integer');
    // View Dependencies: only shop is chosen, its view reads crm.customer: that table is read too (dep), the view lists what it reads, and the key to it is kept
    const shop = await read({ schema: 'shop' }, { viewDeps: true }), plain = await read({ schema: 'shop' });
    assert.deepStrictEqual(shop.schema.tables.map(t => [t.schema, t.name, !!t.dep]), [['crm', 'customer', true], ['shop', 'orders', false], ['shop', 'product', false]]); assert.deepStrictEqual(shop.schema.views[0].deps, ['crm.customer', 'shop.orders']);
    assert.deepStrictEqual(plain.schema.tables.map(t => t.name), ['orders', 'product'], 'without the option nothing outside the chosen schema is read (compare and the plain import are unchanged)');
    const kept = rv.restrictSchema(shop.schema, { tables: ['shop.orders', 'shop.product'], views: ['shop.v_customer_orders'], deps: true });
    assert.deepStrictEqual([kept.added, kept.why], [['crm.customer'], [['shop.v_customer_orders', 'crm.customer']]]);
    assert.strictEqual(rv.schemaToModel(kept.schema, 'postgres').model.r.filter(r => r.cname === 'orders_customer_id_fkey').length, 1, 'the key to the pulled-in table is kept');
    assert.deepStrictEqual(rv.restrictSchema(shop.schema, { tables: ['shop.orders', 'shop.product'], views: [], deps: true }).added, [], 'no view kept: nothing pulled in');
    note(`postgres ${pg.version}: serials, named unique keys, key to a unique column, view dependencies, same-name tables, quoted names, actions, inheritance, partitions`, 'VERIFIED');
  } finally { pg.stop(); }
}

// MySQL (MYSQL_HOME, an extracted MySQL Community tarball): everything lives in test/mysql.engine.js.
const mysql = () => require('./mysql.engine')({ note, m, ddl, db, rv, CMP, fx, myc, sample, CMT });

// SQL Server: the script (GO separators and all) through the sqlcmd inside the official image, for a file that names no platform (the legacy grid) and for models that name 2022 and 2025. A rejected statement carries the server's own "Msg <number>".
// What the script writes that a real server refuses stays in the script and lint warns about it (ddl.js lint, `refused`): the sample's Customer.Joined is a TIMESTAMP with a default (timestamp is rowversion: Msg 1755), so it is proved warned and rejected as generated and the rest runs with it changed.
// The comments (sp_addextendedproperty) are written with the schema the table lands in (not '', which fails with Msg 15600): the owner, else the login's default schema; they run as generated, also for a user whose default schema is not dbo.
// Logical types, one column each: the server must refuse exactly the cells platforms/sqlserver.js `rejects` lists plus what lint's column rules flag (SERIAL's IDENTITY on a NULL column, Msg 8147): a cell refused but not marked, or marked but accepted, fails here.
// The image is SQL Server 2022: JSON and VECTOR of the 2025 grid are real types of 2025 and not yet of this server.
const MS_IMAGE_LACKS = { 2025: ['JSON', 'VECTOR'] };
async function mssql() {
  if (!msc.available) return note('mssql', 'UNVERIFIED (set MSSQL_PODMAN=1 to run the generated DDL in the official SQL Server image under rootless Podman; the unit tests only check the text)');
  const ms = await msc.start(), q = (sql, d = 't') => msc.query(ms, sql, d), fresh = () => q('IF DB_ID(\'t\') IS NOT NULL DROP DATABASE t\ngo\nCREATE DATABASE t', 'master');
  try {
    for (const version of [null, 'Microsoft SQL Server 2017', 'Microsoft SQL Server 2022', 'Microsoft SQL Server 2025']) { // (2017: its grid run on this 2022 server; the types it names all exist in 2017)
      const M = sample(); M.target = 'sqlserver'; if (version) Object.assign(M, { platform: 'sqlserver', version });
      M.r.find(r => r.p === 'emp').opt = true;
      assert.deepStrictEqual(ddl.lint(M, 'sqlserver').filter(x => x.level === 'error'), []);
      const tag = version || 'legacy grid', sql = ddl.sql(M, 'sqlserver', CMT);
      assert.ok(ddl.lint(M, 'sqlserver').some(x => x.refused && /^Customer\.Joined: .*Msg 1755/.test(x.msg)), tag + ': the timestamp default is warned about');
      await fresh(); await assert.rejects(q(sql), /Msg 1755/, tag + ': a default on timestamp (rowversion) is refused as generated');
      M.e.flatMap(e => e.a).find(a => a.n === 'Joined').t = 'DATETIME';
      assert.ok(!ddl.lint(M, 'sqlserver').some(x => x.refused), tag + ': and nothing else is warned about');
      await fresh(); const out = await q(ddl.sql(M, 'sqlserver', CMT)); assert.ok(!/Could not create/.test(out), tag + ': every object the script checks for exists, the comments as generated: ' + out); assert.strictEqual((out.match(/Created table /g) || []).length, 10, tag + ': a verify line per table (the guard above is not vacuous)');
      assert.strictEqual(await q('SELECT count(*) FROM sys.tables'), '10', tag);
      assert.strictEqual(await q('SELECT count(*) FROM sys.foreign_keys'), '8', tag);
      assert.strictEqual(await q("SELECT CONCAT(name COLLATE DATABASE_DEFAULT, ' ', type_desc COLLATE DATABASE_DEFAULT) FROM sys.indexes WHERE object_id = OBJECT_ID('Customer') AND is_primary_key = 1"), 'PK1 NONCLUSTERED', 'the primary key keeps its modelled name');
      assert.strictEqual(await q("SELECT name FROM sys.foreign_keys WHERE parent_object_id = OBJECT_ID('Customer Order')"), 'RefCustomer1', 'and so does the foreign key');
      await q("INSERT INTO Customer (Email) VALUES ('a@x')");
      assert.strictEqual(await q('SELECT Id FROM Customer'), '1', 'IDENTITY assigned an id');
      await q('INSERT INTO [Customer Order] (Customer_Id) VALUES (1)');
      await assert.rejects(q('INSERT INTO [Customer Order] (Customer_Id) VALUES (99)'), /Msg 547/, 'FK enforced');
      await assert.rejects(q('INSERT INTO [Customer Order] (Customer_Id) VALUES (NULL)'), /Msg 515/, 'mandatory parent => NOT NULL');
      await assert.rejects(q("INSERT INTO Customer (Email) VALUES ('a@x')"), /Msg 2627/, 'unique enforced');
      await q('INSERT INTO Employee ([Parent Id]) VALUES (NULL)'); // recursive FK is nullable
      await q('INSERT INTO Party DEFAULT VALUES');
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (7)'), /Msg 547/, 'subtype key must exist in supertype');
      await q("INSERT INTO Person (Party_Id, Name) VALUES (1, 'p')");
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (1)'), /Msg 2627.*PK8/s, 'subtype key is the PK');
      const col = (t, c) => q(`SELECT CONCAT(DATA_TYPE, '(', COALESCE(CHARACTER_MAXIMUM_LENGTH, NUMERIC_PRECISION), ',', NUMERIC_SCALE, ')') FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '${t}' AND COLUMN_NAME = '${c}'`);
      assert.strictEqual(await col('Customer', 'Email'), 'varchar(120,)'); assert.strictEqual(await col('Product', 'Price'), 'numeric(10,2)');
      assert.strictEqual(await q("SELECT value FROM sys.extended_properties WHERE major_id = OBJECT_ID('Customer') AND minor_id = COLUMNPROPERTY(OBJECT_ID('Customer'), 'Email', 'ColumnId')"), "Login address (it's unique) \\ really", 'column comment with a quote and a backslash survives');
      assert.strictEqual(await q("SELECT value FROM sys.extended_properties WHERE major_id = OBJECT_ID('Customer') AND minor_id = 0"), 'A person who buys things');
      assert.strictEqual(await q("SELECT is_unique FROM sys.indexes WHERE name = 'ix_product_sku'"), '1', 'unique index created');
      await q('SELECT count(*) FROM [Expensive Products]'); // the view is valid against its table
      { // the exists / drop pair of a comment: running a comment again replaces it
        const re = ddl.commentStmts({ name: 'Customer', comment: 'Replaced', columns: [] }, 'sqlserver', { comments: true, colComments: true }, n => n);
        await q(re.tbl.join('\ngo\n')); assert.strictEqual(await q("SELECT count(*) FROM sys.extended_properties WHERE major_id = OBJECT_ID('Customer') AND minor_id = 0"), '1'); assert.strictEqual(await q("SELECT value FROM sys.extended_properties WHERE major_id = OBJECT_ID('Customer') AND minor_id = 0"), 'Replaced', tag + ': the old comment is dropped and the new one added');
      }
      if (!version) { // Generate Owner: the comment goes to the schema the table is qualified with
        const O = { v: 2, e: [{ id: 'e', n: 'Thing', sc: 'sales', x: 0, y: 0, d: 'A thing', a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true, d: 'Its key' }] }], r: [], views: [], target: 'sqlserver' };
        await q('CREATE SCHEMA sales'); await q(ddl.sql(O, 'sqlserver', { header: false, owner: true, ...CMT }));
        assert.strictEqual(await q("SELECT value FROM sys.extended_properties WHERE major_id = OBJECT_ID('sales.Thing') AND minor_id = 0"), 'A thing', 'the table comment lands on the owner-qualified table');
        const RV = { v: 2, e: [{ id: 'e', n: 'R', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true }, { id: 'c', n: 'C', t: 'ROWVERSION', pk: false, def: '0' }] }], r: [], views: [], target: 'sqlserver' };
        assert.ok(ddl.lint(RV, 'sqlserver').some(x => x.refused && /Msg 1755/.test(x.msg))); await assert.rejects(q(ddl.sql(RV, 'sqlserver', { header: false })), /Msg 1755/, 'rowversion with a default is refused as generated, and warned about too');
        { // a three-part name (Generate Owner): the comment's schema is the part before the table, not 'db.schema' (Msg 15135)
          const D3 = { v: 2, e: [{ id: 'e', n: 'Deep', sc: 't.sales', x: 0, y: 0, d: 'Three parts', a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true, d: 'Its key' }] }], r: [], views: [], target: 'sqlserver' };
          await fresh(); await q('CREATE SCHEMA sales'); await q(ddl.sql(D3, 'sqlserver', { header: false, owner: true, ...CMT })); // (a fresh database: a primary key's name is unique in it)
          assert.strictEqual(await q("SELECT value FROM sys.extended_properties WHERE major_id = OBJECT_ID('sales.Deep') AND minor_id = 0"), 'Three parts', 'db.schema.table: the comment lands on the table');
          await assert.rejects(q("exec sys.sp_addextendedproperty 'MS_Description', 'x', 'schema', 't.sales', 'table', 'Deep'"), /Msg 15135/, 'the whole qualifier as the schema is what the server refuses');
        }
        { // Generate Owner off: the tables go to the login's default schema, so the comment must follow it (a fixed dbo is Msg 15135 for a user whose DEFAULT_SCHEMA is another), also several statements in one batch as a Compare script has them
          await fresh(); await q('CREATE SCHEMA s2\ngo\nCREATE USER u2 WITHOUT LOGIN WITH DEFAULT_SCHEMA = s2\ngo\nGRANT CREATE TABLE TO u2\nGRANT ALTER ON SCHEMA::s2 TO u2');
          const U = { v: 2, e: ['Thing', 'Other'].map(n => ({ id: n, n, x: 0, y: 0, d: 'About ' + n, a: [{ id: 'k' + n, n: 'Id', t: 'INTEGER', pk: true, d: 'Key of ' + n }] })), r: [], views: [], target: 'sqlserver' };
          await q("EXECUTE AS USER = 'u2'\ngo\n" + ddl.sql(U, 'sqlserver', { header: false, ...CMT }));
          assert.strictEqual(await q("SELECT STRING_AGG(CONCAT(SCHEMA_NAME(t.schema_id), '.', t.name, ':', CAST(ep.value AS varchar(40))), ' ' ) WITHIN GROUP (ORDER BY t.name, ep.minor_id) FROM sys.extended_properties ep JOIN sys.tables t ON t.object_id = ep.major_id"), 's2.Other:About Other s2.Other:Key of Other s2.Thing:About Thing s2.Thing:Key of Thing', 'tables and comments in the default schema s2, not dbo');
          await assert.rejects(q("EXECUTE AS USER = 'u2'\ngo\nexec sys.sp_addextendedproperty 'MS_Description', 'x', 'schema', 'dbo', 'table', 'Thing'"), /Msg 15135/, 'dbo is refused for that user');
          const cs = ['Thing', 'Other'].flatMap(n => { const r = ddl.commentStmts({ name: n, comment: 'Again ' + n, columns: [{ name: 'Id', comment: 'Key again' }] }, 'sqlserver', { owner: true, comments: true, colComments: true }, x => x); return [...r.col, ...r.tbl].map(x => x + ';'); });
          await q("EXECUTE AS USER = 'u2'\ngo\n" + cs.join('\n')); // (one batch: a variable declared twice would be Msg 134)
          assert.strictEqual(await q("SELECT CAST(value AS varchar(40)) FROM sys.extended_properties WHERE major_id = OBJECT_ID('s2.Other') AND minor_id = 0"), 'Again Other', 'the second run replaces the comment');
        }
      }
      { // SERIAL is IDENTITY (int IDENTITY(1,1)): in a table with no other identity column the server refuses it only on a column that allows NULL (Msg 8147), and lint warns of exactly that; NOT NULL runs and lint is silent
        const ser = nn => { const T = { v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true }, { id: 'c', n: 'C', t: 'SERIAL', pk: false, nn }] }], r: [], views: [], target: 'sqlserver' }; if (version) Object.assign(T, { platform: 'sqlserver', version }); return T; };
        await fresh(); const nul = ser(false), nn = ser(true);
        const ident = /\bIDENTITY\b/.test(ddl.sql(nul, 'sqlserver', { header: false })); // (the 2017 and 2025 grids map SERIAL to a plain int: nothing to refuse there)
        assert.strictEqual(ident, !/2017|2025/.test(version || ''), tag + ': which grids write SERIAL as an IDENTITY');
        if (ident) {
          assert.ok(ddl.lint(nul, 'sqlserver').some(x => x.refused && /^T\.C: .*IDENTITY on a column that allows NULL \(Msg 8147\)/.test(x.msg)), tag + ': lint warns of a nullable IDENTITY');
          await assert.rejects(q(ddl.sql(nul, 'sqlserver', { header: false })), /Msg 8147.*Could not create IDENTITY attribute on nullable column 'C'/s, tag + ': SERIAL on a nullable column, no other identity column: refused for the NULL');
        } else { assert.deepStrictEqual(ddl.lint(nul, 'sqlserver'), [], tag + ': no IDENTITY, lint is silent'); await q(ddl.sql(nul, 'sqlserver', { header: false })); await q('DROP TABLE T'); }
        assert.deepStrictEqual(ddl.lint(nn, 'sqlserver'), [], tag + ': NOT NULL: lint is silent');
        await q(ddl.sql(nn, 'sqlserver', { header: false })); assert.strictEqual(await q("SELECT COLUMNPROPERTY(OBJECT_ID('T'), 'C', 'IsIdentity')"), ident ? '1' : '0', tag + ': and the server takes it');
      }
      // every logical type, one column each: the server accepts what the grid maps, and only the unmapped/placeholder ones are rejected
      const bad = [], want = []; await fresh(); // (a primary key's name is unique in the database, so each table is dropped before the next)
      for (const t of require('../typemap.js').LOGICAL_LIST) {
        const T = { v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true }, { id: 'c', n: 'C', t, pk: false }] }], r: [], views: [], target: 'sqlserver' }; if (version) Object.assign(T, { platform: 'sqlserver', version });
        try { await q('DROP TABLE IF EXISTS T\ngo\n' + ddl.sql(T, 'sqlserver', { header: false })); } catch (e) { bad.push(t); }
        if (ddl.lint(T, 'sqlserver').some(x => x.refused) || (MS_IMAGE_LACKS[version ? version.slice(-4) : 'legacy'] || []).includes(t)) want.push(t);
      }
      assert.ok(want.length || version === 'Microsoft SQL Server 2017', tag + ': some cells are marked (the 2017 grid has none: every cell is a real type)'); assert.deepStrictEqual(bad, want, tag + ': the server refuses what is marked (platforms/sqlserver.js rejects, lint column rules) and nothing else');
    }
    { // names with [ ] " and ': the existence checks the script writes (OBJECT_ID reads its text as a quoted name) must find the tables and indexes that exist; before the fix every name with [ ] or " said it could not create the object
      const names = ['a[b', 'c]d', 'e[f]g', 'h"i', "j'k", 'Plain Name'], O = { v: 2, target: 'sqlserver', r: [], e: names.map((n, i) => ({ id: 'e' + i, n, x: 0, y: 0, d: 'the ' + n, a: [{ id: 'k' + i, n: 'Id', t: 'INTEGER', pk: true }, { id: 'c' + i, n: 'col' + n, t: 'INTEGER', pk: false, d: 'col ' + n }], idx: [{ id: 'i' + i, n: 'ix_' + i, cols: ['c' + i], uq: false }] })) };
      for (const owner of [false, true]) {
        O.e.forEach(e => { if (owner) e.sc = 'dbo'; else delete e.sc; }); await fresh(); const out = await q(ddl.sql(O, 'sqlserver', { ...CMT, owner }));
        assert.ok(!/Could not create/.test(out), 'odd names, owner ' + owner + ': ' + out); assert.strictEqual((out.match(/Created table /g) || []).length, names.length, 'odd names, owner ' + owner + ': ' + out); assert.strictEqual((out.match(/Created index /g) || []).length, names.length, 'odd names, owner ' + owner + ': ' + out);
        assert.strictEqual(await q('SELECT count(*) FROM sys.tables'), String(names.length));
      }
    }
    note('mssql: DDL executes in a real server (legacy grid, 2017, 2022, 2025 grids on a 2022 server); names with [ ] " \' and their existence checks; FKs, NOT NULL, UNIQUE, IDENTITY, PK names, comments as generated, view, types behave, and the cells it refuses are exactly the marked ones', 'VERIFIED');
    for (const [v, ts] of Object.entries(MS_IMAGE_LACKS)) note(`mssql: the ${v} grid's ${ts.join(' and ')} cells`, `UNVERIFIED (this image is SQL Server 2022 and lacks the type: the cell is expected refused here, which says nothing about SQL Server ${v}; MS_IMAGE_LACKS)`);
  } finally { ms.stop(); }
}

// Oracle Database Free in rootless Podman (ORACLE_PODMAN=1): everything lives in test/oracle.engine.js.
const oracle = () => require('./oracle.engine').run({ ddl, sample, CMT, note, typemap: require('../typemap.js') });

// Db2 Community Edition in rootless Podman (DB2_PODMAN=1): everything lives in test/db2.engine.js.
const db2 = () => require('./db2.engine').run({ ddl, sample, CMT, note, typemap: require('../typemap.js') });

(async () => {
  let failed = 0;
  const sections = [['sqlite', sqlite], ['sqlite-reverse', sqliteReverse], ['sqlite-compare', sqliteCompare], ['postgres', postgres], ['postgres-schemas', postgresSchemas], ['postgres-keys', postgresKeys], ['mysql', mysql], ['mssql', mssql], ['mssql-live', () => require('./mssql.live.engine')({ note, m, ddl, db, rv, CMP, fx, msc, sample })], ['oracle', oracle], ['oracle-live', () => require('./oracle.live.engine').run({ note, m, ddl, db, rv, CMP, fx, sample, CMT })], ['db2', db2]];
  const only = process.env.ENGINES_ONLY ? process.env.ENGINES_ONLY.split(',') : null; // (ENGINES_ONLY=mssql-live: one section, e.g. against another SQL Server image)
  const unknown = only ? only.filter(n => !sections.some(([s]) => s === n)) : [];
  if (unknown.length) { console.log(`FAIL      ENGINES_ONLY names no section: ${unknown.join(', ')} (sections: ${sections.map(([s]) => s).join(', ')})`); process.exit(1); } // (nothing ran: that is never a pass)
  for (const [n, f] of sections) {
    if (only && !only.includes(n)) continue;
    try { await f(); } catch (e) { failed++; console.log('FAIL      ' + n + '\n  ' + e.stack.split('\n').slice(0, +process.env.LINES || 5).join('\n  ')); }
  }
  const verified = results.filter(([, s]) => /^VERIFIED/.test(s)).length;
  console.log(`\n${verified} verified, ${results.length - verified} unverified${failed ? `, ${failed} section(s) FAILED` : ''}${pgVersions.size ? ` (PostgreSQL ${[...pgVersions].join(', ')})` : ''}`);
  process.exit(failed ? 1 : 0);
})();
