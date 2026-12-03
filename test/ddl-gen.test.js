// run: node test/ddl-gen.test.js — Generate Database: script layout, constraint names, quoting, indexes, datatype mapping, identity, options.
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), TM = require('../typemap.js'), P = require('../ddlparse.js'), R = require('../reverse.js');
const has = (s, f) => assert.ok(s.includes(f), `missing: ${f}\n--- in ---\n${s}`);
const lacks = (s, f) => assert.ok(!s.includes(f), `unexpected: ${f}\n--- in ---\n${s}`);
const rx = (s, re) => assert.ok(re.test(s), `missing: ${re}\n--- in ---\n${s}`);
const E = (id, n, attrs) => ({ id, n, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(o || {}) })) });
// The model: entities created in this order, relationships 1 Customer Order->Order Line (identifying), 2 Product->Order Line (identifying), 3 Customer->Customer Order.
const model = () => {
  const M = { v: 2, e: [
    E('cu', 'Customer', [['Customer Identifier', 'CHAR(10)', { pk: true }], ['Customer Code', 'CHAR(10)'], ['Customer Name', 'CHAR(10)']]),
    E('co', 'Customer Order', [['Order Identifier', 'CHAR(10)', { pk: true }], ['Order Date', 'DATE'], ['OrderDate', 'VARCHAR(10)'], ['order', 'VARCHAR(10)'], ['Order.Total', 'INTEGER', { def: '0', d: 'Total order value' }], ['2nd Address', 'VARCHAR(10)']]),
    E('pr', 'Product', [['Product Identifier', 'CHAR(10)', { pk: true }]]),
    E('ol', 'Order Line', [['Line Number', 'CHAR(10)', { pk: true }]]),
    E('or', 'Order', [['Order Number', 'CHAR(10)', { pk: true }]]),
  ], r: [], views: [] };
  m.addRel(M, 'co', 'ol', { ident: true }); m.addRel(M, 'pr', 'ol', { ident: true }); m.addRel(M, 'cu', 'co', {});
  M.e[0].ak = [{ id: 'k1', n: 'AK1', cols: ['cuCustomerCode_1'] }]; M.e[0].idx = [{ id: 'i1', n: 'IE1', cols: ['cuCustomerName_2'], uq: false, ie: true }];
  M.e[1].d = 'A customer order.'; M.e[1].ck = [{ id: 'ck1', n: 'CK Seq', x: '"Order Seq" > 0' }];
  assert.strictEqual(m.validate(M), null);
  return M;
};

// ---- the logical datatype list and the mapping
assert.strictEqual(TM.LOGICAL_LIST.length, 66); assert.strictEqual(new Set(TM.LOGICAL_LIST).size, 66, 'no duplicates'); // (the order is the grids' cell order: a renamed type keeps its place, so the list is not alphabetical)
assert.ok(!TM.LOGICAL_LIST.some(t => /^(BOOLEAN|CLOB|DOUBLE)$/.test(t) || t.includes('/')), 'there is no BOOLEAN, CLOB or DOUBLE entry, and no name with a slash');
{
  const T = (t, d) => ddl.mapType(t, d), P7 = ['postgres', 'oracle', 'sqlserver', 'mysql', 'db2', 'snowflake', 'databricks'];
  // a row per logical type, copied from the Type Test script of each platform: [type, pg, oracle, mssql, mysql, db2, snowflake, databricks]
  const rows = [['CHAR(10)', 'character(10)', 'CHAR(10)', 'char(10)', 'CHAR(10)', 'CHAR(10)', 'CHAR(10)', 'string'], ['VARCHAR(10)', 'varchar(10)', 'VARCHAR2(10)', 'varchar(10)', 'VARCHAR(10)', 'VARCHAR(10)', 'VARCHAR(10)', 'string'],
    ['DECIMAL(10,0)', 'decimal(10, 0)', 'NUMBER(10, 0)', 'decimal(10, 0)', 'DECIMAL(10, 0)', 'DECIMAL(10, 0)', 'DECIMAL(10, 0)', 'decimal(10, 0)'], ['INTEGER', 'integer', 'NUMBER(38, 0)', 'int', 'INT', 'INTEGER', 'INTEGER', 'int'],
    ['BIT', 'boolean', 'NUMBER(1, 0)', 'bit', 'BIT(1)', 'BOOLEAN', 'BOOLEAN', 'boolean'], ['DOUBLE PRECISION', 'double precision', 'BINARY_DOUBLE', 'double precision', 'DOUBLE(18, 0)', 'DOUBLE', 'DOUBLE PRECISION', 'double'],
    ['LARGE BINARY', 'bytea', 'LONG RAW', 'image', 'LONGBLOB', 'LONG VARCHAR FOR BIT DATA', 'VARBINARY', 'binary'], ['TIMESTAMP', 'timestamp(6)', 'TIMESTAMP(6)', 'timestamp', 'TIMESTAMP', 'TIMESTAMP(6)', 'TIMESTAMP', 'timestamp'],
    ['TIME', 'time(6)', 'DATE', 'time(7)', 'TIME', 'TIME', 'TIME', 'timestamp'], ['XML', 'xml', 'SYS.XMLType', 'xml', 'LONGBLOB', 'XML', 'VARCHAR(18)', 'string'], ['UUID', 'uuid', 'RAW(16)', 'uniqueidentifier', 'BINARY(16)', 'CHAR(16)', 'VARCHAR(18)', 'string'],
    ['NCHAR(10)', 'char(10)', 'NCHAR(10)', 'nchar(10)', 'NATIONAL CHAR(10)', 'GRAPHIC(10)', 'CHARACTER(10)', 'string'], ['SERIAL', 'serial', 'NUMBER(38, 0) GENERATED ALWAYS AS IDENTITY (START WITH 1 INCREMENT BY 1 NOCYCLE)', 'int IDENTITY(1,1)', 'INT', 'INTEGER', 'INT IDENTITY(1,1)', 'int'],
    ['TEXT', 'text', 'CLOB', 'text', 'TEXT', 'CLOB(1M)', 'TEXT(18)', 'string'], ['OBJECT', 'jsonb', 'VARCHAR2(18)', 'varchar(18)', 'OBJECT', 'VARCHAR(18)', 'OBJECT', 'struct<>']];
  for (const [t, ...want] of rows) assert.deepStrictEqual(P7.map(d => T(t, d)), want, t);
  assert.deepStrictEqual(P7.map(d => T('ARRAY', d)), ['varchar[]', 'VARCHAR2(18)', 'varchar(18)', 'ARRAY', 'VARCHAR(18)', 'ARRAY', 'string'], 'an unsized text-like type gets the default length 18');
  assert.strictEqual(T('VARCHAR(120)', 'oracle'), 'VARCHAR2(120)', 'an explicit width is used'); assert.strictEqual(T('NUMERIC(12,2)', 'postgres'), 'numeric(12, 2)'); assert.strictEqual(T('NUMERIC', 'postgres'), 'numeric(10, 0)', 'default precision 10, scale 0');
  assert.strictEqual(T('RANGEDATE', 'oracle'), 'RANGEDATE', 'no mapping on that platform: the logical name is written'); assert.strictEqual(T('RANGEDATE', 'postgres'), 'daterange', 'PostgreSQL rows come from the Datatype Mapping Editor');
  assert.strictEqual(T('VARBINARY', 'sqlserver'), 'varbinary(18)', 'the part before the slash names the type'); assert.strictEqual(T('BOOLEAN', 'oracle'), 'NUMBER(1, 0)', 'old logical names still export');
  assert.strictEqual(ddl.PHYSICAL_TYPES('mysql').includes('LONGBLOB'), true);
}

// ---- constraint and index names, layout and order
{
  const M = model(), G = { akIdx: true, ieIdx: true, fkIdx: true }, pg = ddl.sql(M, 'postgres', G);
  const S = ddl.toSchema(M, 'postgres', G);
  assert.deepStrictEqual(S.tables.map(t => [t.name, t.pkName]), [['Customer', 'PK1'], ['Customer Order', 'PK2'], ['Product', 'PK3'], ['Order Line', 'PK4'], ['Order', 'PK5']], 'PK<entity number>');
  assert.deepStrictEqual(S.tables.flatMap(t => t.fks.map(f => f.name)).sort(), ['RefCustomer3', 'RefCustomer_Order1', 'RefProduct2'], 'Ref<Parent, spaces as _><relationship number>');
  assert.deepStrictEqual(S.tables.flatMap(t => t.indexes.map(i => i.name)).sort(), ['AK1', 'IE1', 'Ref13', 'Ref21', 'Ref32'], 'FK index Ref<parent entity number><relationship number>; AK and IE names are the ones the user typed');
  // tables alphabetical, then indexes, then the foreign keys; the PK is last in CREATE TABLE
  const at = s => pg.indexOf(s);
  const order = ['CREATE TABLE "Customer"(', 'CREATE TABLE "Customer Order"(', 'CREATE TABLE "Order"(', 'CREATE TABLE "Order Line"(', 'CREATE TABLE "Product"(', 'CREATE UNIQUE INDEX "AK1"', 'CREATE INDEX "IE1"', 'CREATE INDEX "Ref13"', 'ALTER TABLE "Customer Order" ADD CONSTRAINT "RefCustomer3"', 'ALTER TABLE "Order Line" ADD CONSTRAINT "RefCustomer_Order1"', 'ALTER TABLE "Order Line" ADD CONSTRAINT "RefProduct2"'];
  assert.deepStrictEqual(order.map(at).every(i => i >= 0) && order.map(at), order.map(at).slice().sort((a, b) => a - b), 'order of the script');
  assert.ok(at('"RefCustomer_Order1"') < at('"RefProduct2"'), 'within one child table the foreign keys follow the relationship number');
  has(pg, 'CREATE TABLE "Customer"(\n    "Customer Identifier"  character(10)    NOT NULL,\n    "Customer Code"        character(10),\n    "Customer Name"        character(10),\n    CONSTRAINT "PK1" PRIMARY KEY ("Customer Identifier")\n)\n;');
  has(pg, '-- Table: "Customer Order"\nCREATE TABLE'); has(pg, '-- Index: "AK1"\nCREATE UNIQUE INDEX "AK1" ON "Customer"("Customer Code")\n;');
  has(pg, 'ALTER TABLE "Customer Order" ADD CONSTRAINT "RefCustomer3" \n    FOREIGN KEY ("Customer Identifier")\n    REFERENCES "Customer"("Customer Identifier")\n;');
  lacks(pg, 'UNIQUE ('); // a unique index is CREATE UNIQUE INDEX, never a constraint in the table
  // the Table Editor DDL: the foreign keys sit INSIDE the CREATE TABLE
  const td = ddl.tableDdl(M, 'co', 'postgres');
  has(td, 'CONSTRAINT "PK2" PRIMARY KEY ("Order Identifier"),\n    CONSTRAINT "RefCustomer3" FOREIGN KEY ("Customer Identifier")\n    REFERENCES "Customer"("Customer Identifier")\n)\n;'); lacks(td, 'ALTER TABLE'); lacks(td, '-- TABLE');
  assert.strictEqual(ddl.tableDdl(M, 'nope', 'postgres'), '');
  // a script from this app keeps its numbers when it is read back
  for (const d of ['postgres', 'oracle', 'sqlserver', 'db2', 'snowflake', 'databricks']) {
    const sql = ddl.sql(M, d, G), back = R.schemaToModel(P.parseDDL(sql, d).schema, d).model;
    assert.deepStrictEqual(back.e.map(e => [e.n, e.no]).sort((x, y) => x[1] - y[1]), [['Customer', 1], ['Customer Order', 2], ['Product', 3], ['Order Line', 4], ['Order', 5]], d + ': PK<n> is read back');
    assert.deepStrictEqual(back.r.map(r => r.no).sort(), [1, 2, 3], d + ': Ref<Parent><m> is read back');
  }
}

// ---- quoting: a name is quoted only when the platform needs it; reserved words are not
{
  const M = model(), q = d => ddl.sql(M, d, { header: false });
  const pg = q('postgres'); has(pg, 'CREATE TABLE "Customer Order"('); has(pg, '"OrderDate"'); rx(pg, /\n    order +varchar\(10\),/); has(pg, '"Order.Total"'); has(pg, '"2nd Address"'); has(pg, 'CREATE TABLE "Order"('); has(pg, 'CONSTRAINT "PK2"');
  const or = q('oracle'); has(or, 'CREATE TABLE "Customer Order"('); rx(or, /\n    OrderDate +VARCHAR2\(10\),/); rx(or, /\n    order +VARCHAR2\(10\),/); has(or, 'CREATE TABLE Order('); has(or, 'CREATE TABLE Customer('); has(or, 'CONSTRAINT PK2 PRIMARY KEY'); has(or, '"Order.Total"'); has(or, '"2nd Address"');
  const ms = q('sqlserver'); has(ms, 'CREATE TABLE [Customer Order]('); has(ms, '[Order.Total]'); has(ms, '[2nd Address]'); has(ms, 'CREATE TABLE Order('); rx(ms, /\n    order +varchar\(10\) +NULL,/);
  has(q('mysql'), 'CREATE TABLE `Customer Order`('); has(q('databricks'), 'CREATE TABLE `Customer Order`'); has(q('db2'), 'CREATE TABLE "Customer Order"('); has(q('snowflake'), 'CREATE TABLE "Customer Order"(');
  // Enclose Names in Quotes: all, or only the names that conflict with the database
  const all = ddl.sql(M, 'oracle', { header: false, quote: true }); has(all, 'CREATE TABLE "Customer"('); has(all, 'CONSTRAINT "PK2"'); has(all, '"order"');
  const cf = ddl.sql(M, 'oracle', { header: false, quote: true, quoteMode: 'conflict' }); has(cf, 'CREATE TABLE "Order"('); rx(cf, /\n    "order" +VARCHAR2\(10\),/); has(cf, 'CREATE TABLE Customer('); has(cf, 'CONSTRAINT PK2'); has(cf, '"Customer Order"(');
  has(ddl.sql(M, 'sqlserver', { header: false, quote: true }), 'CREATE TABLE [Order](');
  // the check constraint name is quoted like any other name (left bare it is invalid SQL on Oracle, SQL Server and Snowflake)
  has(ddl.sql(M, 'oracle', { header: false, tableCheck: true }), 'CONSTRAINT "CK Seq" CHECK ("Order Seq" > 0)');
}

// ---- indexes, one-to-one, checks, comments, permissions: defaults and options
{
  const M = model(), d0 = ddl.sql(M, 'oracle', { header: false });
  lacks(d0, 'INDEX'); lacks(d0, 'CHECK'); lacks(d0, 'COMMENT'); lacks(d0, 'GRANT'); // AK, IE and FK indexes, table checks, comments and permissions are all OFF by default
  has(ddl.sql(M, 'oracle', { header: false, akIdx: true }), 'CREATE UNIQUE INDEX AK1 ON Customer("Customer Code")\n;'); lacks(ddl.sql(M, 'oracle', { header: false, akIdx: true }), 'INDEX IE1'); has(ddl.sql(M, 'oracle', { header: false, ieIdx: true }), 'CREATE INDEX IE1 ON Customer("Customer Name")\n;');
  has(ddl.sql(M, 'oracle', { header: false, fkIdx: true }), 'CREATE INDEX Ref21 ON "Order Line"(');
  const S = ddl.toSchema(M, 'oracle', { akIdx: true, fkIdx: true }); assert.deepStrictEqual(S.tables.find(t => t.name === 'Customer').indexes.map(i => i.name), ['AK1']);
  // one-to-one: a plain FK, no UNIQUE
  const O = { v: 2, e: [E('a', 'Customer', [['Id', 'CHAR(10)', { pk: true }]]), E('b', 'Customer Profile', [['Profile Id', 'CHAR(10)', { pk: true }]])], r: [] }; m.addRel(O, 'a', 'b', { card: '1:1', opt: true });
  const o1 = ddl.sql(O, 'oracle', { fkIdx: true }); lacks(o1, 'UNIQUE'); has(o1, 'ALTER TABLE "Customer Profile" ADD CONSTRAINT RefCustomer1 \n    FOREIGN KEY (Id)\n    REFERENCES Customer(Id)\n;'); has(o1, 'CREATE INDEX Ref11 ON "Customer Profile"(Id)');
  // checks and comments when asked
  const c = ddl.sql(M, 'oracle', { header: false, tableCheck: true, comments: true, colComments: true });
  rx(c, /"Order.Total" +NUMBER\(38, 0\) +DEFAULT 0,/); has(c, '    CONSTRAINT "CK Seq" CHECK ("Order Seq" > 0),\n    CONSTRAINT PK2 PRIMARY KEY');
  assert.ok(c.indexOf('COMMENT ON COLUMN "Customer Order"."Order.Total" IS \'Total order value\'\n;') < c.indexOf('COMMENT ON TABLE "Customer Order" IS \'A customer order.\'\n;'), 'column comments before the table comment');
  const ms = ddl.sql(M, 'sqlserver', { header: false, comments: true, colComments: true });
  // Generate Owner off: the tables are created unqualified, in the login's default schema, so the comment names that schema through a variable (exec takes no function call), not dbo; each statement its own variable (a Compare script holds several in one batch)
  rx(ms, /declare (@schema\w*) sysname = schema_name\(\)\nif exists \(select \* from ::fn_listextendedproperty\('MS_Description', 'schema', \1, 'table', 'Customer Order', default, default\)\)/);
  rx(ms, /exec sys\.sp_addextendedproperty 'MS_Description', 'Total order value', 'schema', (@schema\w*), 'table', 'Customer Order', 'column', 'Order\.Total'\n\ngo/); rx(ms, /sp_dropextendedproperty 'MS_Description', 'schema', @schema\w*, 'table', 'Customer Order' END/);
  assert.ok(!/'schema', ''/.test(ms) && !/'schema', 'dbo'/.test(ms), 'no comment statement keeps the empty schema a real server refuses (Msg 15600), nor assumes dbo (Msg 15135 under another default schema)');
  { const names = ms.match(/^declare (@schema\w*)/gm); assert.ok(names.length > 1 && new Set(names).size === names.length, 'one variable name per statement: two declares in one batch are Msg 134'); }
  const deep = ddl.sql({ ...M, e: M.e.map(e => (e.n === 'Customer Order' ? { ...e, sc: 'db.sales' } : e)) }, 'sqlserver', { header: false, comments: true, colComments: true, owner: true }); // a three-part name: the schema is the part before the table, not 'db.sales' (Msg 15135)
  has(deep, "'schema', 'sales', 'table', 'Customer Order', 'column', 'Order.Total'"); lacks(deep, "'db.sales'");
  const own = ddl.sql({ ...M, e: M.e.map(e => (e.n === 'Customer Order' ? { ...e, sc: 'sales' } : e)) }, 'sqlserver', { header: false, comments: true, colComments: true, owner: true }); // Generate Owner: the schema the table is qualified with
  has(own, "'schema', 'sales', 'table', 'Customer Order', 'column', 'Order.Total'"); assert.ok(!/'schema', ''/.test(own) && !/'schema', 'dbo', 'table', 'Customer Order'/.test(own), 'the owner, not dbo');
  // a table name is split at every dot, by CREATE TABLE (quoteId) and by the comment statements alike, so the statement names the schema and table the script created; ddlparse reads the comments back onto that table, also from a bracketed dotted name written by hand
  for (const sc of [undefined, 'sales', 'db.sales']) {
    const x = ddl.sql({ ...M, e: M.e.map(e => (e.n === 'Customer Order' ? { ...e, sc } : e)) }, 'sqlserver', { header: false, comments: true, colComments: true, owner: true }), t = P.parseDDL(x, 'sqlserver').schema.tables.find(t => t.name === 'Customer Order');
    assert.deepStrictEqual([t.comment, t.columns.find(c => c.name === 'Order.Total').comment, t.owner], ['A customer order.', 'Total order value', sc && sc.split('.').pop()], `round trip, schema ${sc}`);
    if (sc) rx(x, new RegExp(`CREATE TABLE ${sc.split('.').map(p => '\\[?' + p + '\\]?').join('\\.')}\\.\\[?Customer Order\\]?\\(`)); }
  { const r = P.parseDDL("CREATE TABLE [my.schema].[t] (id int);\nexec sys.sp_addextendedproperty 'MS_Description', 'dotted', 'schema', 'my.schema', 'table', 't';", 'sqlserver'); assert.deepStrictEqual(r.schema.tables.map(t => [t.owner, t.name, t.comment]), [['my.schema', 't', 'dotted']]); }
  rx(ddl.sql(M, 'mysql', { header: false, comments: true, colComments: true }), /`Order.Total` +INT +DEFAULT 0 COMMENT 'Total order value',/); has(ddl.sql(M, 'mysql', { header: false, comments: true }), ")ENGINE=INNODB\nCOMMENT='A customer order.'\n;");
  rx(ddl.sql(M, 'db2', { header: false }), /"Order.Total" +INTEGER +WITH DEFAULT 0,/); rx(ddl.sql(M, 'databricks', { header: false, colComments: true }), /`Order.Total` +int +DEFAULT 0 COMMENT 'Total order value',/);
  has(ddl.sql(M, 'databricks', { header: false, comments: true }), "COMMENT ON TABLE `Customer Order` IS 'A customer order.'"); has(ddl.sql(M, 'databricks', { header: false, tableCheck: true }), 'ALTER TABLE `Customer Order` ADD \n    CONSTRAINT `CK Seq` CHECK ("Order Seq" > 0)\n;');
  // permissions: one GRANT per privilege, after the column comments and before the table comment
  M.e[1].gr = [{ id: 'g', to: 'analysts', priv: ['INSERT', 'SELECT'] }];
  const gr = ddl.sql(M, 'oracle', { header: false, perms: true, comments: true }); has(gr, 'GRANT INSERT ON "Customer Order" TO analysts\n;\nGRANT SELECT ON "Customer Order" TO analysts\n;'); // statements follow each other with no blank line assert.ok(gr.indexOf('GRANT INSERT') < gr.indexOf('COMMENT ON TABLE')); lacks(ddl.sql(M, 'oracle', { header: false }), 'GRANT');
}

// ---- platform layouts and terminators (script format)
{
  const M = model(), ms = ddl.sql(M, 'sqlserver', { banner: { project: 'Shop' }, akIdx: true });
  assert.ok(ms.startsWith('/*\n * Archos DataLabs\n * Model:    Shop\n * Platform: Microsoft SQL Server 2022\n */\n\n'), ms.slice(0, 200));
  has(ms, '/* Table: Customer */\nCREATE TABLE Customer(\n    [Customer Identifier]  char(10)    NOT NULL,'); has(ms, 'CONSTRAINT PK1 PRIMARY KEY NONCLUSTERED ([Customer Identifier])\n)\n\ngo\n\n\nIF OBJECT_ID(\'Customer\') IS NOT NULL\n    PRINT \'Created table Customer\'\nELSE\n    PRINT \'Could not create table Customer\'\ngo');
  has(ms, "IF EXISTS (SELECT * FROM sys.indexes WHERE object_id=OBJECT_ID('Customer') AND name='AK1')\n    PRINT 'Created index Customer.AK1'\nELSE\n    PRINT 'Could not create index Customer.AK1'"); has(ddl.sql(M, 'sqlserver', { header: false, pkClustered: true }), 'PRIMARY KEY CLUSTERED ('); lacks(ddl.sql(M, 'sqlserver', { header: false, verify: false }), 'PRINT');
  rx(ms, /\[Customer Code\] +char\(10\) +NULL,/); // SQL Server writes NULL / NOT NULL for every column
  const pg = ddl.sql(M, 'postgres', { banner: ddl.bannerOf(M, '2026-11-17 10:11', '', '1.3.3') }); assert.ok(pg.startsWith('-- Archos DataLabs 1.3.3\n-- Model:    Untitled\n-- Platform: PostgreSQL 13.x-16.x\n-- Created:  2026-11-17 10:11\n\n-- Table:'), 'header: one line per fact, ONE blank line before the first object');
  const my = ddl.sql(M, 'mysql', { header: false }); has(my, 'PRIMARY KEY (`Customer Identifier`)\n)ENGINE=INNODB\n;'); lacks(my, 'CONSTRAINT PK1');
  const db = ddl.sql(M, 'databricks', { header: false, fkIdx: true, ieIdx: true, akIdx: true }); has(db, 'CREATE TABLE Customer\n(\n    `Customer Identifier`'); has(db, 'ADD CONSTRAINT RefCustomer3 \n    FOREIGN KEY (`Customer Identifier`)\n    REFERENCES Customer\n;'); has(db, 'CREATE BLOOMFILTER INDEX\nON TABLE Customer\nFOR COLUMNS (`Customer Name`)\n;'); lacks(db, 'INDEX AK1'); lacks(db, 'INDEX Ref');
  const sf = ddl.sql(M, 'snowflake', { header: false, fkIdx: true, ieIdx: true, akIdx: true }); lacks(sf, 'INDEX AK1'); has(sf, 'CREATE INDEX IE1 ON Customer('); has(sf, 'CREATE INDEX Ref13 ON');
  const hd = ddl.sql(M, 'oracle', { header: false }); lacks(hd, '-- TABLE'); has(ddl.sql(M, 'oracle', { delim: '/' }), 'PRIMARY KEY (Customer_Id)'.slice(0, 0) + ')\n/\n');
}

// ---- identity: integer and decimal only, always NOT NULL, one syntax per platform
{
  const M = { v: 2, e: [E('t', 'Type Test', [['Id', 'CHAR(10)', { pk: true }], ['Order Seq', 'INTEGER', { ai: true, seed: 100, inc: 5 }], ['Chars', 'CHAR(5)', { ai: true }], ['Amount', 'DECIMAL(10,0)', { ai: true }]])], r: [] };
  const want = { oracle: /"Order Seq" +NUMBER\(38, 0\) GENERATED ALWAYS AS IDENTITY \(START WITH 100 INCREMENT BY 5 NOCYCLE\),/, sqlserver: /\[Order Seq\] +int IDENTITY\(100,5\),/, mysql: /`Order Seq` +INT AUTO_INCREMENT,/,
    db2: /"Order Seq" +INTEGER GENERATED ALWAYS AS IDENTITY \(START WITH 100, INCREMENT BY 5, NO CACHE\),/, snowflake: /"Order Seq" +INTEGER IDENTITY\(100,5\),/, databricks: /`Order Seq` +int +NOT NULL,/, postgres: /"Order Seq" +integer GENERATED ALWAYS AS IDENTITY \(START WITH 100 INCREMENT BY 5\),/ };
  for (const [d, re] of Object.entries(want)) { const s = ddl.sql(M, d, { header: false }); rx(s, re); assert.ok(!/Chars.*(IDENTITY|AUTO_INCREMENT)/.test(s), d + ': a CHAR column cannot be identity'); }
  assert.ok(!ddl.toSchema(M, 'databricks').tables[0].columns.some(c => c.ai), 'Databricks has no identity'); assert.strictEqual(ddl.isNullable(M, M.e[0].a[1]), false, 'identity forces NOT NULL');
  assert.ok(ddl.lint(M, 'postgres').some(x => /identity column must be an integer or decimal/.test(x.msg)));
  assert.ok(m.validate({ ...M, e: [{ ...M.e[0], a: [{ ...M.e[0].a[0], seed: 'x; DROP' }] }] }), 'a seed is a whole number'); assert.strictEqual(m.validate({ ...M }), null);
  const o = ddl.sql({ ...M, e: [{ ...M.e[0], a: [{ ...M.e[0].a[1], seed: 1.5 }, M.e[0].a[0]] }] }, 'oracle', { header: false }); has(o, 'START WITH 1 INCREMENT BY 5'); // a seed that is not a whole number is ignored
}

// ---- the other Generate Database options
{
  const M = model();
  // DROP statements: FK drops, table drops, then the creates, each index DROP right before its CREATE
  const dr = ddl.sql(M, 'oracle', { header: false, drop: true, fkDrop: true, idxDrop: true, akIdx: true }), at = s => dr.indexOf(s);
  has(dr, 'ALTER TABLE "Customer Order"\nDROP CONSTRAINT RefCustomer3\n;'); has(dr, 'DROP TABLE Customer CASCADE CONSTRAINTS\n;'); has(dr, 'DROP INDEX AK1\n;\n\nCREATE UNIQUE INDEX AK1');
  assert.ok(at('DROP CONSTRAINT RefCustomer3') < at('DROP TABLE Customer') && at('DROP TABLE Product') < at('CREATE TABLE Customer(') && at('CREATE TABLE Product(') < at('DROP INDEX AK1') && at('CREATE UNIQUE INDEX AK1') < at('ADD CONSTRAINT RefCustomer3'));
  lacks(ddl.sql(M, 'oracle', { header: false, create: false }), 'CREATE TABLE');
  // referential integrity: none / inside CREATE TABLE (dependency or alphabetical order) / ALTER TABLE
  lacks(ddl.sql(M, 'oracle', { header: false, ri: 'none' }), 'FOREIGN KEY'); const ct = ddl.sql(M, 'oracle', { header: false, ri: 'create' });
  lacks(ct, 'ALTER TABLE'); has(ct, 'CONSTRAINT RefCustomer3 FOREIGN KEY ("Customer Identifier")\n    REFERENCES Customer("Customer Identifier")');
  assert.ok(ct.indexOf('CREATE TABLE "Customer Order"(') < ct.indexOf('CREATE TABLE "Order Line"(') && ct.indexOf('CREATE TABLE Product(') < ct.indexOf('CREATE TABLE "Order Line"('), 'dependency order: parents first');
  assert.ok(ddl.sql(M, 'oracle', { header: false, ri: 'create', riOrder: 'alphabetical' }).indexOf('CREATE TABLE "Order Line"(') < ddl.sql(M, 'oracle', { header: false, ri: 'create', riOrder: 'alphabetical' }).indexOf('CREATE TABLE Product('));
  lacks(ddl.sql(M, 'oracle', { header: false, fkName: false }), 'RefCustomer3'); has(ddl.sql(M, 'oracle', { header: false, fkName: false }), 'ADD \n    FOREIGN KEY (');
  // primary key: none / unique index / by ALTER; names off
  lacks(ddl.sql(M, 'oracle', { header: false, pk: 'none' }), 'PRIMARY KEY'); has(ddl.sql(M, 'oracle', { header: false, pk: 'index' }), 'CREATE UNIQUE INDEX PK1 ON Customer("Customer Identifier")'); has(ddl.sql(M, 'oracle', { header: false, pkAlter: true }), 'ALTER TABLE Customer ADD CONSTRAINT PK1 PRIMARY KEY ("Customer Identifier")');
  has(ddl.sql(M, 'oracle', { header: false, pkName: false }), '    PRIMARY KEY ("Customer Identifier")'); lacks(ddl.sql(M, 'oracle', { header: false, pkName: false }), 'CONSTRAINT PK1');
  // owner, delimiter, header comments, pre/post SQL, unticked tables
  const S = { v: 2, e: [{ ...E('a', 'Customer', [['Id', 'CHAR(10)', { pk: true }]]), sc: 'sales', pre: 'DROP TABLE x', post: 'SELECT 1' }], r: [] };
  has(ddl.sql(S, 'oracle', { header: false }), 'CREATE TABLE Customer('); has(ddl.sql(S, 'oracle', { header: false, owner: true }), 'CREATE TABLE sales.Customer('); has(ddl.sql(S, 'snowflake', { header: false }), 'CREATE TABLE Customer('); has(ddl.sql(S, 'snowflake', { header: false, owner: true }), 'CREATE TABLE sales.Customer(');
  lacks(ddl.sql(S, 'oracle', { header: false, pre: false, post: false }), 'PreSQL'); has(ddl.sql(S, 'oracle', { header: false }), '-- PreSQL for sales.Customer (hand-written)\nDROP TABLE x;');
  has(ddl.sql(S, 'oracle', { header: false, delim: '/' }), ')\n/\n'); has(ddl.sql(S, 'oracle', { header: false, delim: 'DROP' }), ')\n;\n'); // a delimiter that is not on the short list is ignored
  const sk = ddl.sql(M, 'oracle', { header: false, skip: ['cu', 'or'] }); lacks(sk, 'CREATE TABLE Customer('); lacks(sk, 'CREATE TABLE Order('); has(sk, 'CREATE TABLE Product('); lacks(sk, 'RefCustomer3'); has(sk, 'RefProduct2');
  // saved options are cleaned: only known keys with the right kind of value
  assert.deepStrictEqual(ddl.cleanGen({ pk: 'none', ri: 'x', evil: true, comments: 'yes', delim: 'go', skip: ['a', 5] }), { pk: 'none', delim: 'go' });
  assert.ok(m.validate({ ...M, gen: { comments: true, delim: 'go' } }) === null && m.validate({ ...M, gen: { comments: { a: 1 } } }) && m.validate({ ...M, gen: [] }));
}
// ---- hostile names cannot change the structure of the script: quotes, */, #, $ and line breaks in an entity, column, index or project name
{
  const build = (n, c, ix) => { const M = { v: 2, e: [E('a', n, [['id', 'CHAR(10)', { pk: true }], [c, 'CHAR(5)']]), E('b', 'Other', [['id', 'CHAR(10)', { pk: true }]])], r: [] }; M.e[0].idx = [{ id: 'i1', n: ix, cols: ['a' + c.replace(/\W/g, '') + '_1'], uq: false }]; m.addRel(M, 'b', 'a', {}); return M; };
  const bad = "x'y */ ; DROP TABLE victim; -- #$ z", plain = 'plain';
  // a tokenizer pass: comments, literals and quoted identifiers become blanks, so only real statement text is left
  const bare = s => s.replace(/\/\*[\s\S]*?\*\/|--[^\n]*|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[(?:[^\]]|\]\])*\]/g, ' ');
  for (const d of ddl.DIALECTS) {
    const G = { akIdx: true, fkIdx: true, ieIdx: true, comments: true, colComments: true, banner: { project: 'P */ DROP TABLE victim; --\nQ', when: "now' */" } };
    const hostile = ddl.sql(build(bad, bad, bad), d, G), calm = ddl.sql(build(plain, 'col', 'ixn'), d, G);
    const words = s => bare(s).split(/\s+/).filter(Boolean), count = (s, w) => words(s).filter(x => x.toLowerCase() === w).length;
    assert.ok(!/\bvictim\b/i.test(bare(hostile)), d + ': nothing of a name is left outside quotes, literals or comments:\n' + bare(hostile));
    assert.strictEqual(count(hostile, 'drop'), 0, d); assert.strictEqual(count(hostile, 'create'), count(calm, 'create'), d + ': same statements'); assert.strictEqual(count(hostile, 'alter'), count(calm, 'alter'), d);
    assert.strictEqual(count(hostile, 'go'), count(calm, 'go'), d); assert.strictEqual((bare(hostile).match(/;/g) || []).length, (bare(calm).match(/;/g) || []).length, d + ': same number of ; delimiters');
    for (const where of [[bad + '\nz', 'c', 'i'], ['t', bad + '\nz', 'i'], ['t', 'c', bad + '\nz']]) assert.throws(() => ddl.sql(build(...where), d, G), /control character/, d + ': a name with a line break is refused (a quoted identifier is no longer the line of defence)');
    const t = P.parseDDL(hostile, d); assert.strictEqual(t.schema.tables.length, 2, d + ': our own parser sees the two tables and nothing else: ' + t.warnings.join('|'));
  }
  // SQL Server: names inside the verification literals have their quotes doubled
  const ms = ddl.sql(build("it's", 'c', "ix'1"), 'sqlserver', { akIdx: true, fkIdx: true });
  has(ms, "IF OBJECT_ID('it''s') IS NOT NULL"); has(ms, "PRINT 'Created table it''s'"); has(ms, "name='ix''1')"); has(ms, "PRINT 'Created index it''s.ix''1'");
  // plain names: no # or $ unquoted (MySQL, Databricks and the rest), PostgreSQL also quotes upper case
  for (const d of ddl.DIALECTS) { assert.strictEqual(ddl.quoteName(d, 'a#b') !== 'a#b' && ddl.quoteName(d, 'a$b') !== 'a$b' && ddl.quoteName(d, '#tmp') !== '#tmp', true, d); assert.strictEqual(ddl.quoteName(d, 'abc_1'), 'abc_1'); }
  // header and banner text cannot end the comment
  const hd = ddl.sql(build('a */ b', 'c', 'i'), 'sqlserver', { banner: { project: '*/ x' } }); has(hd, ' * Model:    * / x'); has(hd, '/* Table: [a * / b] */'); assert.ok(!/\bx\b/.test(bare(hd)), 'the project name stays inside the comment');
}
console.log('ddl-gen ok');
