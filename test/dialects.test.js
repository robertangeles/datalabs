// run: node test/dialects.test.js — Oracle, SQL Server and Db2: DDL, lint, comparison scripts and DDL import.
// No server for these engines exists here, so this proves the generator, the parser and the comparer agree with EACH OTHER and with the
// documented syntax of each engine; it does not prove a real server accepts the output. (README says so.)
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), CMP = require('../compare.js'), rv = require('../reverse.js'), { parseDDL } = require('../ddlparse.js');
const { sample, clone, find, att, norm, mutations } = require('./fixtures');
const has = (s, f) => assert.ok(s.includes(f), `missing: ${f}\n--- in ---\n${s}`);
const lacks = (s, f) => assert.ok(!s.includes(f), `unexpected: ${f}\n--- in ---\n${s}`);
const NEW = ['oracle', 'sqlserver', 'db2'];

assert.deepStrictEqual([...ddl.DIALECTS].sort(), [...m.TARGETS].sort(), 'the model and the DDL generator know the same dialects');
for (const d of ddl.DIALECTS) assert.strictEqual(m.validate({ ...sample(), target: d }), null, d + ' is a valid target');
assert.ok(m.validate({ ...sample(), target: 'informix' }), 'unknown targets are still refused');

// ---- types and quoting
{
  const T = (t, d) => ddl.mapType(t, d);
  // BOOLEAN and BLOB are old names for the logical BIT and VARBINARY
  assert.deepStrictEqual(['INTEGER', 'BIGINT', 'VARCHAR(40)', 'TEXT', 'BOOLEAN', 'TIMESTAMP', 'NUMERIC(10,2)', 'UUID'].map(t => T(t, 'oracle')),
    ['NUMBER(38, 0)', 'NUMBER(19, 0)', 'VARCHAR2(40)', 'CLOB', 'NUMBER(1, 0)', 'TIMESTAMP(6)', 'NUMBER(10, 2)', 'RAW(16)']);
  assert.deepStrictEqual(['INTEGER', 'BIGINT', 'VARCHAR(40)', 'TEXT', 'BOOLEAN', 'TIMESTAMP', 'NUMERIC(10,2)', 'UUID', 'BLOB'].map(t => T(t, 'sqlserver')),
    ['int', 'bigint', 'varchar(40)', 'text', 'bit', 'timestamp', 'numeric(10, 2)', 'uniqueidentifier', 'varbinary(18)']);
  assert.strictEqual(T('TIMESTAMP', 'sqlserver'), 'timestamp', 'TIMESTAMP is written as timestamp on SQL Server (a row version there; an open question)');
  assert.deepStrictEqual(['INTEGER', 'VARCHAR', 'NUMERIC(10,2)', 'FLOAT', 'TEXT', 'BOOLEAN'].map(t => T(t, 'db2')), ['INTEGER', 'VARCHAR(18)', 'DECIMAL(10, 2)', 'FLOAT', 'CLOB(1M)', 'BOOLEAN']);
  assert.strictEqual(T('VARCHAR2(30)', 'sqlserver'), 'varchar(30)', "a type typed in another engine's spelling maps across");
  assert.strictEqual(T('DATETIME2', 'oracle'), 'TIMESTAMP(6)');
  assert.strictEqual(ddl.quoteId('sqlserver', 'a]b'), '[a]]b]'); assert.strictEqual(ddl.quoteId('oracle', 'a"b'), '"a""b"'); assert.strictEqual(ddl.quoteId('db2', 'x'), 'x', 'plain names stay bare'); assert.strictEqual(ddl.quoteId('db2', 'x y'), '"x y"'); assert.strictEqual(ddl.quoteId('db2', 'order'), 'order', 'a reserved word is NOT quoted by default'); assert.strictEqual(ddl.quoteId('db2', 'order', { quote: true, quoteMode: 'conflict' }), '"order"', 'reserved words are quoted when asked');
  assert.strictEqual(ddl.strLit('sqlserver', "it's"), "N'it''s'"); assert.strictEqual(ddl.strLit('oracle', "it's \\"), "'it''s \\'", 'no backslash escapes in Oracle');
  { const TM = require('../typemap.js'); assert.ok(TM.identityType('INTEGER') && TM.identityType('NUMERIC(10,2)') && TM.identityType('tinyint') && !TM.identityType('CHAR(3)') && !TM.identityType('FLOAT') && !TM.identityType('MONEY'), 'identity: integer and decimal types only'); }
}

// ---- generated DDL (CREATE TABLE name( ... ) then the delimiter on its own line, columns aligned, comments off unless asked)
{
  const M = sample(), G = { comments: true, colComments: true, perms: true };
  const rx = (x, re) => assert.ok(re.test(x), `missing: ${re}\n--- in ---\n${x}`);
  const o = ddl.sql(M, 'oracle', G);
  rx(o, /CREATE TABLE Customer\(\n    Id +NUMBER\(38, 0\) GENERATED ALWAYS AS IDENTITY \(START WITH 1 INCREMENT BY 1 NOCYCLE\),/); // identity: no NOT NULL written on Oracle
  rx(o, /Email +VARCHAR2\(120\) +NOT NULL,/); has(o, 'UNIQUE (Email)'); rx(o, /Joined +TIMESTAMP\(6\) +DEFAULT CURRENT_TIMESTAMP,/); rx(o, /Active +NUMBER\(1, 0\)/);
  has(o, 'ALTER TABLE "Customer Order" ADD CONSTRAINT RefCustomer1 \n    FOREIGN KEY (Customer_Id)\n    REFERENCES Customer(Id)\n;');
  has(o, "COMMENT ON TABLE Customer IS 'A person who buys things'\n;"); has(o, "IS 'Login address (it''s unique) \\ really'\n;");
  has(o, 'CREATE VIEW "Expensive Products" AS\nSELECT id FROM product WHERE price > 100\n;'); lacks(o, 'GO\n'); lacks(o, 'AUTO_INCREMENT'); lacks(ddl.sql(M, 'oracle'), 'COMMENT ON');
  const s = ddl.sql(M, 'sqlserver', G);
  rx(s, /CREATE TABLE Customer\(\n    Id +int IDENTITY\(1,1\),/); rx(s, /Joined +timestamp +DEFAULT CURRENT_TIMESTAMP NULL,/); rx(s, /Active +bit +NULL/);
  rx(s, /exec sys\.sp_addextendedproperty 'MS_Description', 'A person who buys things', 'schema', @schema\w+, 'table', 'Customer'\n\ngo/); // (the schema is the login's default one, read once per statement: a server refuses 'dbo' for a table created in another schema, Msg 15135)
  has(s, "'table', 'Customer', 'column', 'Email'\n\ngo"); has(s, 'CREATE VIEW [Expensive Products]   AS\nSELECT id FROM product WHERE price > 100\n\ngo'); lacks(s, 'COMMENT ON'); lacks(s, 'GO\n');
  has(s, "IF OBJECT_ID('Customer') IS NOT NULL\n    PRINT 'Created table Customer'\nELSE\n    PRINT 'Could not create table Customer'\ngo"); // object creation verification
  assert.ok(s.indexOf('sp_addextendedproperty') < s.indexOf('CREATE VIEW'), 'the view comes last');
  const d = ddl.sql(M, 'db2', G);
  rx(d, /Id +INTEGER GENERATED ALWAYS AS IDENTITY \(START WITH 1, INCREMENT BY 1, NO CACHE\),/); rx(d, /Price +DECIMAL\(10, 2\) +WITH DEFAULT 0,/); rx(d, /Active +BOOLEAN/); has(d, "COMMENT ON COLUMN Product.Price IS 'Unit price'\n;");
  for (const [x, dn] of [[o, 'oracle'], [s, 'sqlserver'], [d, 'db2']]) { has(x, dn === 'sqlserver' ? 'CONSTRAINT PK4 PRIMARY KEY NONCLUSTERED (Id, [Customer Order_Id], Product_Id)' : 'CONSTRAINT PK4 PRIMARY KEY (Id, "Customer Order_Id", Product_Id)'); lacks(x, '`'); }
  // names are written as modelled in every dialect, including an explicit physical name (no upper-casing for Oracle/Db2)
  const N = sample(); find(N, 'cust').pn = 'Cust_Tbl'; att(N, 'cust', 'Email').pn = 'eMail';
  has(ddl.sql(N, 'oracle'), 'CREATE TABLE Cust_Tbl('); rx(ddl.sql(N, 'oracle'), /eMail +VARCHAR2/); has(ddl.sql(N, 'sqlserver'), 'CREATE TABLE Cust_Tbl('); rx(ddl.sql(N, 'sqlserver'), /eMail +varchar/);
  // a hostile name cannot leave its quotes
  const H = sample(); find(H, 'cust').pn = 'a]; DROP TABLE x; --'; has(ddl.sql(H, 'sqlserver'), '[a]]; DROP TABLE x; --]'); find(H, 'cust').pn = 'a"; DROP TABLE x; --'; has(ddl.sql(H, 'oracle'), '"a""; DROP TABLE x; --"');
  const C = sample(); find(C, 'cust').d = "x'); DROP TABLE y; --"; has(ddl.sql(C, 'sqlserver', G), "'x''); DROP TABLE y; --'"); has(ddl.sql(C, 'db2', G), "'x''); DROP TABLE y; --'");
  // Enclose Names in Quotes: reserved words are quoted only on request; 'conflict' quotes them but not plain names
  const Q = sample(); find(Q, 'cust').pn = 'Order';
  has(ddl.sql(Q, 'oracle'), 'CREATE TABLE Order('); has(ddl.sql(Q, 'oracle', { quote: true, quoteMode: 'conflict' }), 'CREATE TABLE "Order"('); has(ddl.sql(Q, 'oracle', { quote: true, quoteMode: 'conflict' }), 'CREATE TABLE Product(');
  has(ddl.sql(Q, 'oracle', { quote: true }), 'CREATE TABLE "Product"('); has(ddl.sql(Q, 'sqlserver', { quote: true }), 'CREATE TABLE [Product]('); has(ddl.sql(Q, 'sqlserver'), 'CREATE TABLE Order(');
}

// ---- lint
{
  const L = (M, d) => ddl.lint(M, d).filter(x => !(x.refused && /\.Joined\b/.test(x.msg))).map(x => x.level + ': ' + x.msg); // (the sample's Customer.Joined is a timestamp with a default, which SQL Server refuses: asserted below and in the last block)
  const some = (M, d, re, level) => assert.ok(L(M, d).some(x => re.test(x) && (!level || x.startsWith(level))), `${d}: expected ${re} in\n${L(M, d).join('\n')}`);
  for (const d of NEW) assert.deepStrictEqual(L(sample(), d), [], d + ': the sample model is clean');
  assert.deepStrictEqual(ddl.lint(sample(), 'sqlserver').filter(x => x.refused).length, 1, 'but a real SQL Server refuses its Customer.Joined (timestamp with a default, Msg 1755): the one warning');
  const long = sample(); find(long, 'cust').pn = 'x'.repeat(129); for (const d of NEW) some(long, d, /longer than 128/, 'error');
  const mid = sample(); find(mid, 'cust').pn = 'y'.repeat(40); some(mid, 'oracle', /longer than 30/, 'warn'); assert.ok(!L(mid, 'sqlserver').length, 'only Oracle cares about 30');
  const lob = sample(); att(lob, 'person', 'Name').uq = true;
  for (const d of NEW) some(lob, d, /cannot be part of a key or index/, 'error'); assert.ok(!L(lob, 'postgres').some(x => /key or index/.test(x)), 'TEXT is indexable on postgres');
  const lobIdx = sample(); find(lobIdx, 'person').idx = [{ id: 'pi', n: 'ix_p', cols: ['personName'], uq: false }]; some(lobIdx, 'oracle', /CLOB cannot be part of a key or index/, 'error');
  const big = sample(); att(big, 'prod', 'Sku').t = 'VARCHAR(5000)'; some(big, 'oracle', /longer than oracle allows \(4000\)/, 'error'); assert.ok(!L(big, 'sqlserver').length && !L(big, 'db2').length, '5000 is fine on SQL Server and Db2');
  att(big, 'prod', 'Sku').t = 'VARCHAR(40000)'; for (const d of NEW) some(big, d, /allows/, 'error');
  const idDef = sample(); att(idDef, 'cust', 'Id').def = '1'; for (const d of NEW) some(idDef, d, /auto-increment column cannot also have a default/, 'error');
  const uq = sample(); att(uq, 'cust', 'Joined').uq = true; /* (not Sku: it has a unique index on the same column, which Oracle refuses, ORA-01408, and lint now says) */ some(uq, 'sqlserver', /only one NULL/, 'warn'); some(uq, 'db2', /Db2 requires UNIQUE columns to be NOT NULL/, 'warn'); assert.ok(!L(uq, 'oracle').length, 'Oracle allows several NULLs in a unique column');
  const num = sample(); att(num, 'prod', 'Price').t = 'NUMERIC'; assert.strictEqual(ddl.ptype(num, att(num, 'prod', 'Price'), 'sqlserver'), 'numeric(10, 0)', 'an unsized NUMERIC gets the mapping default (10,0), so the engine default (18,0 / 5,0) never applies'); assert.ok(!L(num, 'sqlserver').length && !L(num, 'db2').length && !L(num, 'oracle').length);
  const tm = sample(); find(tm, 'prod').a.push({ id: 'tm', n: 'Opens', t: 'TIME', pk: false }); some(tm, 'oracle', /no TIME type/, 'warn'); assert.ok(!L(tm, 'sqlserver').length);
  const dup = sample(); find(dup, 'cust').pn = 'a'; find(dup, 'prod').pn = 'a'; some(dup, 'oracle', /Two entities map to table "a"/, 'error'); some(dup, 'db2', /Two entities map to table "a"/, 'error');
  const dupc = sample(); att(dupc, 'cust', 'Email').pn = 'x'; att(dupc, 'cust', 'Active').pn = 'x'; some(dupc, 'oracle', /two columns named "x"/, 'error');
}

// ---- comparison: every kind of change is found, scripted and merged; after the merge the two sides are identical
const diff = (A, B, d) => CMP.diffSchemas(ddl.toSchema(A, d), ddl.toSchema(B, d), d, { compareViewSql: true }).items;
for (const d of NEW) {
  assert.deepStrictEqual(diff(sample(), sample(), d), [], d + ': a model equals itself');
  for (const [name, mutate, want] of mutations) {
    const A = sample(), B = clone(A); mutate(B);
    const items = diff(A, B, d);
    assert.ok(items.length > 0, `${d}/${name}: a change is detected`);
    for (const k of want.split(',')) if (want.split(',').length === 1 || /^(add table|drop FK|add FK)/.test(name)) assert.ok(items.some(i => i.kind === k), `${d}/${name}: expected ${k}`);
    const merged = clone(A), warnings = CMP.applyToModel(merged, items, d);
    assert.strictEqual(m.validate(merged), null, `${d}/${name}: merged model is valid`);
    assert.deepStrictEqual(diff(merged, B, d).map(i => i.label), [], `${d}/${name}: merge converges (${warnings})`);
    const { sql } = CMP.scriptFor(items, d);
    lacks(sql, 'undefined'); lacks(sql, '[object Object]'); lacks(sql, 'ADD COLUMN ' + (d === 'db2' ? 'XX' : '')); // (no unrendered values)
    assert.ok(sql.startsWith(`-- Archos DataLabs schema update (${d})`));
  }
}
{
  const run = (d, mutate) => { const A = sample(), B = clone(A); mutate(B); return CMP.scriptFor(diff(A, B, d), d).sql; };
  const add = B => find(B, 'prod').a.push({ id: 'w', n: 'Weight', t: 'NUMERIC(8,2)', pk: false });
  const ren = B => { find(B, 'ord').n = 'Purchase'; att(B, 'prod', 'Sku').n = 'Code'; };
  const typ = B => { att(B, 'prod', 'Price').t = 'INTEGER'; att(B, 'person', 'Name').nn = true; att(B, 'cust', 'Joined').def = '1'; };
  const dropPk = B => m.setIdent(B, B.r.find(r => r.p === 'ord' && r.c === 'line').id, false);
  let x = run('oracle', add); has(x, 'ALTER TABLE Product ADD Weight NUMBER(8, 2);'); lacks(x, 'ADD COLUMN'); lacks(x, 'BEGIN'); lacks(x, 'COMMIT'); has(x, 'Oracle commits DDL statements immediately');
  x = run('oracle', ren); has(x, 'ALTER TABLE "Customer Order" RENAME TO Purchase;'); has(x, 'ALTER TABLE Product RENAME COLUMN Sku TO Code;');
  x = run('oracle', typ); has(x, 'ALTER TABLE Product MODIFY (Price NUMBER(38, 0));'); has(x, 'ALTER TABLE Person MODIFY (Name NOT NULL);'); has(x, 'ALTER TABLE Customer MODIFY (Joined DEFAULT 1);');
  x = run('oracle', B => { delete att(B, 'cust', 'Joined').def; }); has(x, 'MODIFY (Joined DEFAULT NULL);');
  x = run('oracle', B => { delete att(B, 'cust', 'Id').ai; }); has(x, '-- MANUAL: Oracle: switching Customer.Id off an identity column');
  x = run('oracle', dropPk); has(x, 'ALTER TABLE OrderLine DROP PRIMARY KEY;');
  x = run('oracle', B => { B.views = []; }); has(x, 'DROP VIEW "Expensive Products";');

  x = run('sqlserver', add); has(x, 'ALTER TABLE Product ADD Weight numeric(8, 2) NULL;'); lacks(x, 'ADD COLUMN'); has(x, '\nBEGIN TRANSACTION;\n'); assert.ok(x.trimEnd().endsWith('COMMIT;')); lacks(x, '\nBEGIN;\n');
  x = run('sqlserver', ren); has(x, "EXEC sp_rename N'[Customer Order]', N'Purchase';"); has(x, "EXEC sp_rename N'Product.Sku', N'Code', N'COLUMN';");
  x = run('sqlserver', typ); has(x, '-- MANUAL: SQL Server refuses to change the type of Product.Price while it has a DEFAULT constraint (Msg 5074)'); lacks(x, 'ALTER TABLE Product ALTER COLUMN Price'); has(x, 'ALTER TABLE Person ALTER COLUMN Name text NOT NULL;'); has(x, '-- MANUAL: SQL Server keeps a default as a named constraint'); // (Price has a default: the server refuses, so MANUAL)
  x = run('sqlserver', B => { delete att(B, 'cust', 'Id').ai; }); has(x, '-- MANUAL: SQL Server cannot add or remove IDENTITY');
  x = run('sqlserver', dropPk); has(x, 'ALTER TABLE OrderLine DROP CONSTRAINT PK4;'); // a model now carries its primary-key constraint name (PK<n>)
  x = run('sqlserver', B => { find(B, 'prod').idx = []; }); has(x, 'DROP INDEX ix_product_sku ON Product;');
  x = run('sqlserver', B => { B.views[0].sql = 'SELECT 1'; }); has(x, 'DROP VIEW [Expensive Products];'); has(x, 'GO\nCREATE VIEW [Expensive Products] AS'); has(x, 'GO lines separate batches');
  x = run('sqlserver', B => m.delAttr(B, att(B, 'cust', 'Active').id)); has(x, 'DROP COLUMN Active;'); has(x, 'refuses DROP COLUMN while the column has a DEFAULT constraint');

  x = run('db2', add); has(x, 'ALTER TABLE Product ADD COLUMN Weight DECIMAL(8, 2);'); lacks(x, 'BEGIN'); has(x, 'Db2 commits DDL statements immediately');
  x = run('db2', ren); has(x, 'RENAME TABLE "Customer Order" TO Purchase;'); has(x, 'ALTER TABLE Product RENAME COLUMN Sku TO Code;');
  x = run('db2', typ); has(x, 'ALTER TABLE Product ALTER COLUMN Price SET DATA TYPE INTEGER;'); has(x, 'ALTER TABLE Person ALTER COLUMN Name SET NOT NULL;'); has(x, 'ALTER TABLE Customer ALTER COLUMN Joined SET DEFAULT 1;');
  has(x, `CALL SYSPROC.ADMIN_CMD('REORG TABLE Product');`); has(x, `CALL SYSPROC.ADMIN_CMD('REORG TABLE Person');`);
  x = run('db2', dropPk); has(x, 'ALTER TABLE OrderLine DROP PRIMARY KEY;');
  x = run('db2', B => { delete att(B, 'cust', 'Id').ai; }); has(x, '-- MANUAL: Db2:');
  // a table name with a quote cannot break out of the REORG string
  { const A = sample(), B = clone(A); find(A, 'prod').pn = "o'brien"; find(B, 'prod').pn = "o'brien"; att(B, 'prod', 'Price').t = 'INTEGER'; x = CMP.scriptFor(diff(A, B, 'db2'), 'db2').sql; has(x, `'REORG TABLE "o''brien"'`); }
  // a hostile name stays inside its quoting in every statement kind
  { const A = sample(), B = clone(A); find(B, 'ord').pn = "x'] ; DROP TABLE t; --"; x = CMP.scriptFor(diff(A, B, 'sqlserver'), 'sqlserver').sql; has(x, "EXEC sp_rename N'[Customer Order]', N'x''] ; DROP TABLE t; --';"); }
}

// ---- export -> parse -> import -> export is stable, and the parsed schema equals the exported one
for (const d of NEW) {
  const CM = { comments: true, colComments: true }; // comments are off by default: the script carries them so the parsed schema can equal the model's
  const M0 = sample(), sql1 = ddl.sql(M0, d, CM);
  const p1 = parseDDL(sql1, d);
  assert.deepStrictEqual(p1.warnings, [], `${d}: our own DDL parses without warnings`);
  assert.deepStrictEqual(norm(p1.schema), norm(ddl.toSchema(M0, d)), `${d}: the parsed schema equals the exported one`);
  const { model: M1, warnings } = rv.schemaToModel(p1.schema, d), sql2 = ddl.sql(M1, d, CM), p2 = parseDDL(sql2, d);
  assert.deepStrictEqual(warnings, [], `${d}: importing our own DDL is silent`);
  assert.deepStrictEqual(norm(p2.schema), norm(p1.schema), `${d}: re-exported schema differs from the first export`);
  assert.strictEqual(ddl.sql(rv.schemaToModel(p2.schema, d).model, d, CM), sql2, `${d}: export is stable after one import`);
  assert.strictEqual(M1.e.length, M0.e.length + 1, `${d}: all tables (incl. the junction table) imported`);
  assert.strictEqual(M1.target, d);
  assert.deepStrictEqual(CMP.diffSchemas(p1.schema, ddl.toSchema(M1, d), d, {}).items.map(i => i.label), [], `${d}: the model imported from the DDL compares equal to the DDL`);
  if (d !== 'sqlserver') assert.ok(M1.e.every(e => !e.pn), `${d}: upper-case names need no physical-name overrides`);
}

// ---- real-world scripts
{
  // SQL Server Management Studio output
  const SSMS = `
SET ANSI_NULLS ON
GO
SET QUOTED_IDENTIFIER ON
GO
CREATE TABLE [dbo].[Customers](
	[Id] [int] IDENTITY(1,1) NOT NULL,
	[Email] [nvarchar](120) NOT NULL,
	[Joined] [datetime2](7) NOT NULL,
	[Note] [nvarchar](max) NULL,
	[Active] [bit] NOT NULL,
	[Calc] AS ([Id] * 2),
 CONSTRAINT [PK_Customers] PRIMARY KEY CLUSTERED
(
	[Id] ASC
)WITH (PAD_INDEX = OFF, STATISTICS_NORECOMPUTE = OFF, IGNORE_DUP_KEY = OFF) ON [PRIMARY]
) ON [PRIMARY] TEXTIMAGE_ON [PRIMARY]
GO
CREATE TABLE [dbo].[Orders](
	[Id] [int] NOT NULL,
	[CustomerId] [int] NULL,
	[Total] [decimal](10, 2) NOT NULL,
PRIMARY KEY CLUSTERED ([Id] ASC)
)
GO
ALTER TABLE [dbo].[Customers] ADD  DEFAULT ((1)) FOR [Active]
GO
ALTER TABLE [dbo].[Customers] ADD  CONSTRAINT [DF_Customers_Joined]  DEFAULT (getdate()) FOR [Joined]
GO
ALTER TABLE [dbo].[Orders]  WITH CHECK ADD  CONSTRAINT [FK_Orders_Customers] FOREIGN KEY([CustomerId])
REFERENCES [dbo].[Customers] ([Id])
GO
ALTER TABLE [dbo].[Orders] CHECK CONSTRAINT [FK_Orders_Customers]
GO
CREATE UNIQUE NONCLUSTERED INDEX [IX_Customers_Email] ON [dbo].[Customers] ([Email] ASC) WITH (PAD_INDEX = OFF) ON [PRIMARY]
GO
CREATE NONCLUSTERED INDEX [IX_Orders_Customer] ON [dbo].[Orders] ([CustomerId]) INCLUDE ([Total])
GO
CREATE VIEW [dbo].[ActiveCustomers] AS SELECT Id, Email FROM dbo.Customers WHERE Active = 1
GO
EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'Who it''s sold to' , @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Customers'
GO
EXEC sys.sp_addextendedproperty @name=N'MS_Description', @value=N'Login address' , @level0type=N'SCHEMA',@level0name=N'dbo', @level1type=N'TABLE',@level1name=N'Customers', @level2type=N'COLUMN',@level2name=N'Email'
GO
`;
  const p = parseDDL(SSMS, 'sqlserver'), t = n => p.schema.tables.find(x => x.name === n), c = (tn, cn) => t(tn).columns.find(x => x.name === cn);
  assert.deepStrictEqual(p.schema.tables.map(x => x.name), ['Customers', 'Orders']);
  assert.deepStrictEqual(t('Customers').columns.map(x => x.name), ['Id', 'Email', 'Joined', 'Note', 'Active'], 'the computed column is skipped');
  assert.deepStrictEqual([c('Customers', 'Id').type, c('Customers', 'Id').ai, c('Customers', 'Id').nullable], ['int', true, false]);
  assert.strictEqual(c('Customers', 'Email').type, 'nvarchar(120)'); assert.strictEqual(c('Customers', 'Note').type, 'nvarchar(max)'); assert.strictEqual(ddl.canon(c('Orders', 'Total').type), 'numeric(10,2)', 'spacing inside (10, 2) is the source\'s own');
  assert.deepStrictEqual(t('Customers').pk, ['Id']); assert.deepStrictEqual(t('Orders').pk, ['Id']);
  assert.strictEqual(c('Customers', 'Active').def, '((1))'); assert.strictEqual(c('Customers', 'Joined').def, '(getdate())');
  assert.deepStrictEqual(t('Orders').fks, [{ name: 'FK_Orders_Customers', cols: ['CustomerId'], refTable: 'Customers', refOwner: 'dbo', refCols: ['Id'] }], 'a named foreign key keeps its constraint name');
  assert.deepStrictEqual(t('Customers').indexes, [{ name: 'IX_Customers_Email', cols: ['Email'], unique: true }]); assert.deepStrictEqual(t('Orders').indexes.map(i => i.name), ['IX_Orders_Customer']);
  assert.strictEqual(t('Customers').comment, "Who it's sold to"); assert.strictEqual(c('Customers', 'Email').comment, 'Login address');
  assert.deepStrictEqual(p.schema.views.map(v => v.name), ['ActiveCustomers']);
  assert.deepStrictEqual(p.warnings, ['Not modeled: computed columns (skipped) (1).'], 'only the computed column is reported');
  const { model } = rv.schemaToModel(p.schema, 'sqlserver'), cust = model.e.find(e => e.n === 'Customers');
  assert.strictEqual(m.validate(model), null); assert.strictEqual(cust.a.find(a => a.n === 'Email').t, 'VARCHAR(120)');
  assert.deepStrictEqual(cust.a.find(a => a.n === 'Email').pt, { sqlserver: 'nvarchar(120)' }, 'the exact SQL Server type is kept');
  assert.strictEqual(cust.a.find(a => a.n === 'Active').t, 'BIT'); assert.strictEqual(model.r.length, 1);
  const back = ddl.sql(model, 'sqlserver'); assert.ok(/Email +nvarchar\(120\) +NOT NULL/.test(back), back); assert.ok(/Id +int IDENTITY\(1,1\),/.test(back), back);
  assert.ok(!ddl.lint(model, 'sqlserver').some(x => x.level === 'error'), 'what we imported exports cleanly');

  // no semicolons and no GO: a CREATE at the start of a line begins a new statement
  const bare = parseDDL('CREATE TABLE a (id INT NOT NULL PRIMARY KEY)\nCREATE TABLE b (id INT NOT NULL PRIMARY KEY, a_id INT REFERENCES a(id))\nALTER TABLE b\n  ADD note NVARCHAR(10)\nALTER TABLE a ADD c INT', 'sqlserver');
  assert.deepStrictEqual(bare.schema.tables.map(x => x.name + ':' + x.columns.length), ['a:2', 'b:3']);
  // a column called GO, and a batch separator with a count
  const go = parseDDL('CREATE TABLE t (\n  go INT NOT NULL,\n  x INT\n)\nGO 2\nCREATE TABLE u (a INT)', 'sqlserver');
  assert.deepStrictEqual(go.schema.tables.map(x => x.name + ':' + x.columns.map(c => c.name)), ['t:go,x', 'u:a']);
  // N'' strings and ]] in names
  const nn = parseDDL("CREATE TABLE [we]]ird] ([a b] NVARCHAR(5) DEFAULT N'it''s; ok' NOT NULL)", 'sqlserver');
  assert.deepStrictEqual([nn.schema.tables[0].name, nn.schema.tables[0].columns[0].name, nn.schema.tables[0].columns[0].def], ['we]ird', 'a b', "'it''s; ok'"]);

  // Oracle
  const ORA = `
CREATE TABLE customers (
  id NUMBER(10) GENERATED BY DEFAULT ON NULL AS IDENTITY NOT NULL,
  email VARCHAR2(120 CHAR) NOT NULL,
  joined TIMESTAMP(6) DEFAULT SYSTIMESTAMP,
  notes CLOB,
  "MixedCase" NUMBER,
  CONSTRAINT pk_customers PRIMARY KEY (id) USING INDEX ENABLE,
  CONSTRAINT uq_email UNIQUE (email)
) TABLESPACE users;
CREATE TABLE orders (id NUMBER(10) NOT NULL, customer_id NUMBER(10), PRIMARY KEY (id));
ALTER TABLE orders ADD CONSTRAINT fk_o_c FOREIGN KEY (customer_id) REFERENCES customers (id);
ALTER TABLE orders ADD (note VARCHAR2(50), qty NUMBER(5) DEFAULT 1 NOT NULL, CONSTRAINT uq_note UNIQUE (note));
COMMENT ON TABLE customers IS 'Who buys';
COMMENT ON COLUMN customers.email IS 'Login';
CREATE INDEX ix_orders_cust ON orders (customer_id DESC);
CREATE UNIQUE INDEX ix_fn ON orders (UPPER(note));
CREATE OR REPLACE FORCE VIEW v_c (a) AS SELECT id FROM customers
/
CREATE SEQUENCE s1;
`;
  const po = parseDDL(ORA, 'oracle'), to = n => po.schema.tables.find(x => x.name === n);
  assert.deepStrictEqual(po.schema.tables.map(x => x.name), ['customers', 'orders'], 'unquoted names are kept as written');
  assert.deepStrictEqual(to('customers').columns.map(x => x.name), ['id', 'email', 'joined', 'notes', 'MixedCase'], 'quoted names keep their case');
  assert.deepStrictEqual([to('customers').columns[0].ai, to('customers').columns[0].type, to('customers').columns[1].type], [true, 'NUMBER(10)', 'VARCHAR2(120 CHAR)']);
  assert.deepStrictEqual(to('customers').pk, ['id']); assert.deepStrictEqual(to('customers').uniques, [{ name: 'uq_email', cols: ['email'] }]);
  assert.deepStrictEqual(to('orders').columns.map(x => x.name), ['id', 'customer_id', 'note', 'qty']); assert.strictEqual(to('orders').columns[3].def, '1');
  assert.deepStrictEqual(to('orders').fks, [{ name: 'fk_o_c', cols: ['customer_id'], refTable: 'customers', refCols: ['id'] }]); assert.deepStrictEqual(to('orders').uniques.map(u => u.cols), [['note']]);
  assert.deepStrictEqual(to('orders').indexes, [{ name: 'ix_orders_cust', cols: ['customer_id'], unique: false }]);
  assert.strictEqual(to('customers').comment, 'Who buys'); assert.strictEqual(to('customers').columns[1].comment, 'Login');
  assert.deepStrictEqual(po.schema.views.map(v => v.name), ['v_c']);
  assert.ok(po.warnings.some(w => /expression indexes/.test(w)) && po.warnings.some(w => /CREATE SEQUENCE/.test(w)), po.warnings.join('|'));
  const ro = rv.schemaToModel(po.schema, 'oracle');
  assert.ok(!ro.warnings.some(w => /upper-case/.test(w)), 'no case warning: names are exported as they are written');
  assert.ok(ro.model.e.every(e => !e.pn), 'names as written need no override'); assert.strictEqual(ro.model.e[0].a.find(a => a.n === 'MixedCase').pn, undefined, 'the exact name is already the default name: no override');
  assert.deepStrictEqual(ro.model.e[0].a.find(a => a.n === 'email').pt, { oracle: 'VARCHAR2(120 CHAR)' }, 'CHAR-length semantics survive');
  assert.strictEqual(ro.model.e[0].a.find(a => a.n === 'id').t, 'NUMERIC(10)');

  // Db2
  const DB2 = `
CREATE TABLE CUSTOMERS (
  ID INTEGER NOT NULL GENERATED ALWAYS AS IDENTITY (START WITH 1, INCREMENT BY 1),
  EMAIL VARCHAR(120) NOT NULL,
  CODE CHAR(16) FOR BIT DATA,
  PRIMARY KEY (ID)
) IN USERSPACE1;
CREATE TABLE ORDERS (ID INTEGER NOT NULL, CUST INTEGER, CONSTRAINT PK_O PRIMARY KEY (ID));
ALTER TABLE ORDERS ADD CONSTRAINT FK_O_C FOREIGN KEY (CUST) REFERENCES CUSTOMERS (ID) ON DELETE CASCADE;
COMMENT ON TABLE customers IS 'Who buys';
`;
  const pd = parseDDL(DB2, 'db2'), td = n => pd.schema.tables.find(x => x.name === n);
  assert.deepStrictEqual([td('CUSTOMERS').columns[0].ai, td('CUSTOMERS').columns[2].type, td('CUSTOMERS').pk, td('ORDERS').fks.length, td('CUSTOMERS').comment], [true, 'CHAR(16) FOR BIT DATA', ['ID'], 1, 'Who buys']);
  assert.deepStrictEqual(pd.warnings, []);
}

// ---- hostile / odd input never throws or hangs
{
  for (const d of NEW) for (const src of ['CREATE TABLE [', "CREATE TABLE t (a N'", 'CREATE TABLE t (a INT IDENTITY(', 'ALTER TABLE t ADD (', 'EXEC sp_addextendedproperty @name=', 'GO\nGO\n/\n/', 'CREATE TABLE t (a INT) GO', "ALTER TABLE t ADD DEFAULT FOR", 'CREATE UNIQUE CLUSTERED INDEX', 'ALTER TABLE x WITH CHECK']) {
    assert.doesNotThrow(() => parseDDL(src, d), `${d}: ${src}`);
  }
  // a default that tries to smuggle a statement is refused by the model boundary, as in the other dialects
  for (const d of NEW) assert.throws(() => rv.schemaToModel(parseDDL('CREATE TABLE a (id INT PRIMARY KEY, d INT DEFAULT (1; DROP TABLE b))', d).schema, d), /Import rejected/, d);
  const big = 'CREATE TABLE t (' + Array.from({ length: 4000 }, (_, i) => `c${i} NUMBER(10) DEFAULT ${i} NOT NULL`).join(',') + ');';
  const t0 = Date.now(); assert.strictEqual(parseDDL(big, 'oracle').schema.tables[0].columns.length, 4000); assert.ok(Date.now() - t0 < 3000, 'a 4000-column table parses quickly');
}
// A column a real server refuses although the script is as generated: lint warns (refused), the SQL does not change. The rejected cells are the platforms' `rejects` lists (the engine tests check them against real servers).
{
  const PL = require('../platforms.js'), TM = require('../typemap.js');
  const one = (type, o = {}, M0 = {}) => ({ v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true }, { id: 'c', n: 'C', t: type, pk: false, ...o }] }], r: [], views: [], target: 'sqlserver', ...M0 });
  const refused = (M, d = 'sqlserver') => ddl.lint(M, d).filter(x => x.refused);
  const V25 = { platform: 'sqlserver', version: 'Microsoft SQL Server 2025' };
  // a marked type (JSON_OBJECT: written as typed in the legacy grid, a placeholder in the others); the same type a real one in 2025 (JSON) or mapped to a real one by the model is not
  assert.strictEqual(refused(one('JSON_OBJECT')).length, 1); assert.strictEqual(refused(one('JSON_OBJECT'), 'sqlserver')[0].level, 'warn');
  assert.match(refused(one('JSON_OBJECT'))[0].msg, /^T\.C: Microsoft SQL Server 2022 refuses the datatype JSON_OBJECT \(logical type JSON_OBJECT\)\. The script is left as generated; change the column before running it\.$/);
  assert.strictEqual(refused(one('JSON_STRING(40)', {}, V25)).length, 1, 'the 2025 grid marks the same placeholders'); assert.strictEqual(refused(one('JSON', {}, V25)).length, 0, 'JSON is a real type of SQL Server 2025'); assert.strictEqual(refused(one('VARCHAR(10)')).length, 0);
  assert.strictEqual(refused(one('COUNTER')).length, 1, 'COUNTER is typed as it is in the legacy grid'); assert.strictEqual(refused(one('COUNTER', {}, { typemap: { sqlserver: { COUNTER: 'int' } } })).length, 0, 'a type the model maps itself is the user\'s own');
  assert.strictEqual(refused(one('JSON_OBJECT', { pt: { sqlserver: 'xml' } })).length, 0, 'and so is a physical type typed on the column');
  assert.strictEqual(refused(one('JSON_OBJECT'), 'postgres').length, 0, 'a platform with no list warns about nothing');
  // timestamp (rowversion) with a DEFAULT (Msg 1755): the column's own default, one from its domain, a rowversion column; not without a default, not when Generate Column Default is off, not on the grid that maps it to datetime2
  const ts = refused(one('TIMESTAMP', { def: 'CURRENT_TIMESTAMP' })); assert.strictEqual(ts.length, 1); assert.match(ts[0].msg, /^T\.C: Microsoft SQL Server 2022 refuses a DEFAULT on a timestamp \(rowversion\) column \(Msg 1755\)\./);
  assert.strictEqual(refused(one('ROWVERSION', { def: '0' })).length, 1); assert.strictEqual(refused(one('TIMESTAMP')).length, 0); assert.strictEqual(refused(one('TIMESTAMP', { def: '0' }, { gen: { colDefault: false } })).length, 0);
  assert.strictEqual(refused(one('TIMESTAMP', { def: '0' }, { platform: 'sqlserver', version: 'Microsoft Azure Synapse Analytics' })).length, 0);
  const withDom = one('TIMESTAMP'); { const D = require('../dictionary.js'), d1 = D.add(withDom, 'domain', { n: 'Stamp', an: 'Stamp', cn: 'Stamp', t: 'TIMESTAMP', def: 'CURRENT_TIMESTAMP' }); withDom.e[0].a[1].dom = d1.id; }
  assert.strictEqual(refused(withDom).length, 1, 'a default taken from a domain counts');
  // IDENTITY (the SERIAL cell of the legacy and 2022 grids) on a column that allows NULL (Msg 8147)
  const id = refused(one('SERIAL')); assert.strictEqual(id.length, 1); assert.match(id[0].msg, /refuses IDENTITY on a column that allows NULL \(Msg 8147\)/);
  assert.strictEqual(refused(one('SERIAL', { nn: true })).length, 0, 'NOT NULL is fine'); assert.strictEqual(refused(one('SERIAL', {}, V25)).length, 0, 'the 2025 grid writes a plain int'); assert.strictEqual(refused(one('INTEGER', { ai: true })).length, 0, 'an identity column is NOT NULL');
  // a valid model warns about nothing, and a rejected-cell model's script is the very text generated: the warning is never in it, lint changes nothing
  assert.strictEqual(refused(sample()).filter(x => !/Customer\.Joined/.test(x.msg)).length, 0);
  const bad = one('JSON_OBJECT', { def: undefined }); bad.e[0].a.push({ id: 'j', n: 'J', t: 'TIMESTAMP', def: 'CURRENT_TIMESTAMP', pk: false }, { id: 's', n: 'S', t: 'SERIAL', pk: false });
  const before = ddl.sql(bad, 'sqlserver', { header: false }); assert.strictEqual(refused(bad).length, 3);
  for (const re of [/\n    C +JSON_OBJECT +NULL,/, /\n    J +timestamp +DEFAULT CURRENT_TIMESTAMP NULL,/, /\n    S +int IDENTITY\(1,1\) +NULL,/]) assert.match(before, re); lacks(before, 'refuses'); lacks(before, 'Msg ');
  assert.strictEqual(ddl.sql(bad, 'sqlserver', { header: false }), before, 'linting does not change the script'); assert.deepStrictEqual(Object.keys(refused(bad)[0]).sort(), ['ids', 'level', 'msg', 'refused']);
  // every listed name is a logical type, and the lists exist where the engine tests read them
  for (const f of PL.families({ gen: true })) for (const [k, l] of Object.entries(f.rejects || {})) { assert.ok(f.maps[k], f.id + ': ' + k + ' is a grid'); for (const n of l) assert.ok(TM.LOGICAL_LIST.includes(n), f.id + ' ' + k + ': ' + n); }
  assert.ok(PL.resolve('mysql', 'mysql', 'MySQL 8.x').rejects.includes('JSON_OBJECT') && PL.defaultProfile('oracle').rejects.includes('COUNTER') && PL.resolve('db2', 'db2', 'IBM Db2 for LUW 11.x-12.x').rejects.includes('VECTOR'));
  // Oracle, Db2 and MySQL warn about their listed cells too
  assert.strictEqual(refused(one('JSON_BOOLEAN', {}, { target: 'oracle', platform: 'oracle', version: 'Oracle 26ai' }), 'oracle').length, 1); assert.strictEqual(refused(one('VECTOR', {}, { target: 'db2', platform: 'db2', version: 'IBM Db2 for LUW 11.x-12.x' }), 'db2').length, 1);
  assert.strictEqual(refused(one('ARRAY', {}, { target: 'mysql', platform: 'mysql', version: 'MySQL 8.x' }), 'mysql').length, 1);
}
console.log('dialects ok');
