// SQL Server live reverse engineering and Compare against a real server: SQL Server in rootless Podman (container er-mssql-live; 2022 by default, MSSQL_IMAGE=mcr.microsoft.com/mssql/server:2017-latest or :2019-latest for another; MSSQL_PODMAN=1), started by test/engines.js ('mssql-live'; ENGINES_ONLY=mssql-live runs just it).
// The whole section must pass on a version for db.js VERIFIED to list it: 2017, 2019 and 2022 did (no reader defect found; the 2019 image runs as uid 10001, so mssql-conf below runs as root). 2016 and 2025 did not run.
// db-mssql.js reads an ODD database written as raw SQL (bracketed names, composite keys, all four foreign key actions, named and unnamed defaults, IDENTITY(5,2), computed columns, filtered/descending/included indexes, a second and a third schema with
// cross-schema keys, comments, views, an encrypted view, a trigger, a sequence, a synonym, a procedure, a partitioned and a temporal table, an alias type); the exact warnings are pinned. Then the round trip model -> DDL -> server -> introspect -> model -> DDL
// -> server, Compare (script and merge) over the `mutations` list with what SQL Server cannot do pinned per mutation, least-privilege logins, and the connection facts (certificate, forced encryption, wrong password, a server that offers no TLS).
const assert = require('assert'), net = require('net'), { execFileSync } = require('child_process');

const ODD = String.raw`CREATE SCHEMA [Sales Ops]
go
CREATE SCHEMA hr
go
CREATE TYPE dbo.Phone FROM nvarchar(20) NOT NULL
go
CREATE TABLE dbo.Region (Id int NOT NULL CONSTRAINT PK_Region PRIMARY KEY, Name nvarchar(50) NOT NULL, Code char(2) NULL)
CREATE TABLE dbo.Status (Id int NOT NULL CONSTRAINT PK_Status PRIMARY KEY)
CREATE TABLE dbo.Tier (Id int NOT NULL CONSTRAINT PK_Tier PRIMARY KEY)
CREATE TABLE dbo.Kind (Id int NOT NULL CONSTRAINT PK_Kind PRIMARY KEY)
go
CREATE TABLE dbo.[Cust [odd]]] (
  [Cust Id] int IDENTITY(5,2) NOT NULL,
  [Region Id] int NULL, [Status Id] int NULL, [Tier Id] int NOT NULL CONSTRAINT DF_Tier DEFAULT (1), [Kind Id] int NULL, [Ref By] int NULL,
  Notes nvarchar(max) NULL, Price decimal(12,4) NOT NULL CONSTRAINT DF_Price DEFAULT ((0)), Created datetime2(3) NOT NULL DEFAULT (sysdatetime()), Seen datetime NULL DEFAULT (getdate()),
  Flag bit NOT NULL DEFAULT 1, Label varchar(20) NULL DEFAULT 'n/a', Guid uniqueidentifier NULL DEFAULT newid(), Phone dbo.Phone, Raw varbinary(max), Name2 nvarchar(40), Ratio float, Born date, Alt time(3),
  Doubled AS ([Cust Id] * 2), Tripled AS ([Cust Id] * 3) PERSISTED,
  CONSTRAINT PK_Cust PRIMARY KEY ([Cust Id]),
  CONSTRAINT [FK Region] FOREIGN KEY ([Region Id]) REFERENCES dbo.Region(Id) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT FK_Status FOREIGN KEY ([Status Id]) REFERENCES dbo.Status(Id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT FK_Tier FOREIGN KEY ([Tier Id]) REFERENCES dbo.Tier(Id) ON DELETE SET DEFAULT ON UPDATE SET DEFAULT,
  CONSTRAINT FK_Kind FOREIGN KEY ([Kind Id]) REFERENCES dbo.Kind(Id),
  CONSTRAINT FK_Self FOREIGN KEY ([Ref By]) REFERENCES dbo.[Cust [odd]]]([Cust Id]),
  CONSTRAINT UQ_Name UNIQUE (Name2), CONSTRAINT CK_Price CHECK (Price >= 0))
go
CREATE INDEX [ix plain] ON dbo.[Cust [odd]]](Label, Seen)
CREATE UNIQUE INDEX ux_guid ON dbo.[Cust [odd]]](Guid) WHERE Guid IS NOT NULL
CREATE INDEX ix_desc ON dbo.[Cust [odd]]](Ratio DESC)
CREATE INDEX ix_incl ON dbo.[Cust [odd]]](Born) INCLUDE (Alt)
CREATE UNIQUE INDEX ux_alt ON dbo.[Cust [odd]]](Born, Alt)
go
CREATE TABLE dbo.Line (OrderNo int NOT NULL, [Line No] int NOT NULL, Qty int NULL, CONSTRAINT PK_Line PRIMARY KEY (OrderNo, [Line No]))
CREATE TABLE dbo.LineNote (Id int IDENTITY NOT NULL PRIMARY KEY, OrderNo int NOT NULL, [Line No] int NOT NULL, Txt nvarchar(100), CONSTRAINT FK_LineNote FOREIGN KEY (OrderNo, [Line No]) REFERENCES dbo.Line(OrderNo, [Line No]) ON DELETE CASCADE, CONSTRAINT UQ_Note UNIQUE (OrderNo, Txt))
go
CREATE INDEX ix_filt ON dbo.Line(Qty) WHERE Qty > 0
CREATE UNIQUE INDEX ux_lineno ON dbo.Line(OrderNo, [Line No], Qty)
go
CREATE TRIGGER dbo.trg_line ON dbo.Line AFTER INSERT AS SET NOCOUNT ON;
go
CREATE SEQUENCE dbo.seq_a AS int
go
CREATE SYNONYM dbo.syn_line FOR dbo.Line
go
CREATE PROCEDURE dbo.p_one AS SELECT 1
go
CREATE TABLE [Sales Ops].Deal (Id int NOT NULL PRIMARY KEY, CustId int NOT NULL, Amount money, CONSTRAINT FK_Deal_Cust FOREIGN KEY (CustId) REFERENCES dbo.[Cust [odd]]]([Cust Id]) ON DELETE CASCADE)
CREATE TABLE hr.Emp (Id int NOT NULL PRIMARY KEY, DealId int NULL, CONSTRAINT FK_Emp_Deal FOREIGN KEY (DealId) REFERENCES [Sales Ops].Deal(Id) ON DELETE SET NULL)
go
CREATE VIEW dbo.v_cust AS SELECT [Cust Id], Label FROM dbo.[Cust [odd]]]
go
CREATE VIEW [Sales Ops].v_deal WITH SCHEMABINDING AS SELECT Id, Amount FROM [Sales Ops].Deal
go
CREATE VIEW dbo.v_secret WITH ENCRYPTION AS SELECT Id FROM dbo.Region
go
CREATE PARTITION FUNCTION pf(int) AS RANGE LEFT FOR VALUES (10, 20)
go
CREATE PARTITION SCHEME ps AS PARTITION pf ALL TO ([PRIMARY])
go
CREATE TABLE dbo.Big (Id int NOT NULL, V int) ON ps(Id)
go
CREATE TABLE dbo.Temporal (Id int NOT NULL PRIMARY KEY, V int, SysStart datetime2 GENERATED ALWAYS AS ROW START NOT NULL, SysEnd datetime2 GENERATED ALWAYS AS ROW END NOT NULL, PERIOD FOR SYSTEM_TIME (SysStart, SysEnd)) WITH (SYSTEM_VERSIONING = ON (HISTORY_TABLE = dbo.Temporal_History))
go
EXEC sp_addextendedproperty 'MS_Description', 'The regions', 'SCHEMA', 'dbo', 'TABLE', 'Region'
EXEC sp_addextendedproperty 'MS_Description', 'Region it''s code', 'SCHEMA', 'dbo', 'TABLE', 'Region', 'COLUMN', 'Code'
EXEC sp_addextendedproperty 'MS_Description', 'Customer ''odd'' \ table', 'SCHEMA', 'dbo', 'TABLE', 'Cust [odd]'
EXEC sp_addextendedproperty 'MS_Description', 'Other comment (ignored)', 'SCHEMA', 'dbo', 'TABLE', 'Line'
EXEC sp_updateextendedproperty 'MS_Description', 'Other comment', 'SCHEMA', 'dbo', 'TABLE', 'Line'
go`;

module.exports = async ctx => {
  if (!ctx.msc.available) return ctx.note('mssql-live', 'UNVERIFIED (set MSSQL_PODMAN=1 to read a real SQL Server 2022 in rootless Podman with the live importer and to run Compare scripts on it; test/db-mssql.test.js only checks the importer against a fake driver)');
  const ms = await ctx.msc.start('er-mssql-live');
  try { await module.exports.body(ctx, ms); } finally { ms.stop(); }
};

module.exports.ODD = ODD; // (test/e2e/live-sqlserver-oracle.js drives the wizard on the same database)
module.exports.body = async ({ note, m, ddl, db, rv, CMP, fx, msc, sample }, ms) => {
  const { clone, mutations } = fx, labels = r => r.items.map(i => i.label), sleep = t => new Promise(r => setTimeout(r, t));
  const q = (sql, d = 'master') => msc.query(ms, 'SET QUOTED_IDENTIFIER ON\ngo\n' + sql, d); // (sqlcmd starts with QUOTED_IDENTIFIER off; tedious, which the app uses, with it on)
  const fresh = d => q(`IF DB_ID('${d}') IS NOT NULL ALTER DATABASE ${d} SET SINGLE_USER WITH ROLLBACK IMMEDIATE\ngo\nIF DB_ID('${d}') IS NOT NULL DROP DATABASE ${d}\ngo\nCREATE DATABASE ${d}`);
  const conn = (extra = {}) => db.parseConn({ kind: 'sqlserver', host: '127.0.0.1', port: ms.port, user: 'sa', password: ms.pw, database: 'odd', ...extra });
  const read = (extra, d) => db.introspectSqlserver(conn({ ...(d ? { database: d } : {}), ...extra })).then(r => { fx.assertNeutralSchema(r.schema); return r; });
  const err = p => p.then(() => null, e => e);
  const tab = (r, n, s) => r.schema.tables.find(t => t.name === n && t.schema === s), colOf = (t, n) => t.columns.find(c => c.name === n);
  const ALL = ['dbo', 'Sales Ops', 'hr'];
  let ver;


  // ---- the odd database, read: facts and the exact warnings
  async function oddDatabase() {
    ver = await q("SELECT CAST(SERVERPROPERTY('ProductVersion') AS varchar(20))");
    await fresh('odd'); await q(ODD, 'odd');
    const fingerprint = () => q("SELECT CONCAT(count(*), ':', CHECKSUM_AGG(CHECKSUM(object_id, modify_date))) FROM sys.objects", 'odd'), before = await fingerprint();
    const one = await read({});
    // one schema: plain names, no owner
    assert.deepStrictEqual(one.schema.tables.map(t => t.name), ['Big', 'Cust [odd]', 'Kind', 'Line', 'LineNote', 'Region', 'Status', 'Temporal', 'Tier'], 'the history table of the temporal table is not a table of its own');
    assert.ok(one.schema.tables.every(t => t.schema === undefined) && one.schema.views.every(v => v.schema === undefined));
    const C = tab(one, 'Cust [odd]');
    assert.deepStrictEqual(C.columns.map(c => [c.name, c.type, c.nullable, c.ai, c.def]), [
      ['Cust Id', 'int', false, true, undefined], ['Region Id', 'int', true, false, undefined], ['Status Id', 'int', true, false, undefined], ['Tier Id', 'int', false, false, '1'], ['Kind Id', 'int', true, false, undefined], ['Ref By', 'int', true, false, undefined],
      ['Notes', 'nvarchar(MAX)', true, false, undefined], ['Price', 'decimal(12,4)', false, false, '0'], ['Created', 'datetime2(3)', false, false, 'sysdatetime()'], ['Seen', 'datetime', true, false, 'getdate()'], ['Flag', 'bit', false, false, '1'],
      ['Label', 'varchar(20)', true, false, "'n/a'"], ['Guid', 'uniqueidentifier', true, false, 'newid()'], ['Phone', 'Phone', false, false, undefined], ['Raw', 'varbinary(MAX)', true, false, undefined], ['Name2', 'nvarchar(40)', true, false, undefined],
      ['Ratio', 'float', true, false, undefined], ['Born', 'date', true, false, undefined], ['Alt', 'time(3)', true, false, undefined], ['Doubled', 'int', true, false, undefined], ['Tripled', 'int', true, false, undefined]],
    "types as T-SQL writes them (nvarchar length in characters, MAX), defaults without the server's parentheses, named and unnamed alike");
    assert.deepStrictEqual([C.pk, C.pkName, C.uniques, C.indexes], [['Cust Id'], 'PK_Cust', [{ name: 'UQ_Name', cols: ['Name2'] }], [{ name: 'ix plain', cols: ['Label', 'Seen'], unique: false }, { name: 'ux_alt', cols: ['Born', 'Alt'], unique: true }]]);
    assert.deepStrictEqual(C.fks.map(f => [f.name, f.cols, f.refTable, f.onDelete, f.onUpdate]), [['FK Region', ['Region Id'], 'Region', 'CASCADE', undefined], ['FK_Status', ['Status Id'], 'Status', 'SET NULL', 'CASCADE'], ['FK_Tier', ['Tier Id'], 'Tier', 'SET DEFAULT', 'SET DEFAULT'],
      ['FK_Kind', ['Kind Id'], 'Kind', undefined, undefined], ['FK_Self', ['Ref By'], 'Cust [odd]', undefined, undefined]], 'all four actions and NO ACTION');
    assert.strictEqual(C.comment, "Customer 'odd' \\ table");
    assert.deepStrictEqual([tab(one, 'Region').comment, colOf(tab(one, 'Region'), 'Code').comment, tab(one, 'Line').comment], ['The regions', "Region it's code", 'Other comment'], 'MS_Description, also after sp_updateextendedproperty');
    assert.deepStrictEqual([tab(one, 'Line').pk, tab(one, 'LineNote').fks.map(f => [f.cols, f.refCols, f.onDelete]), tab(one, 'LineNote').uniques], [['OrderNo', 'Line No'], [[['OrderNo', 'Line No'], ['OrderNo', 'Line No'], 'CASCADE']], [{ name: 'UQ_Note', cols: ['OrderNo', 'Txt'] }]], 'composite keys');
    assert.deepStrictEqual(tab(one, 'Line').indexes, [{ name: 'ux_lineno', cols: ['OrderNo', 'Line No', 'Qty'], unique: true }]); assert.ok(/^PK__LineNote__/.test(tab(one, 'LineNote').pkName), 'an unnamed key keeps the name the server made');
    assert.deepStrictEqual(C.unread.map(u => u.text), ['IDENTITY(5,2) of column Cust Id', 'computed column Doubled: ([Cust Id]*(2))', 'computed column Tripled (PERSISTED): ([Cust Id]*(3))', 'index ux_guid (filtered)', 'index ix_desc (descending)', 'index ix_incl (included columns)', 'CHECK constraint CK_Price: ([Price]>=(0))']);
    assert.deepStrictEqual(tab(one, 'Line').unread.map(u => u.text), ['index ix_filt (filtered)', 'trigger trg_line: CREATE TRIGGER dbo.trg_line ON dbo.Line AFTER INSERT AS SET NOCOUNT ON;']);
    assert.deepStrictEqual([tab(one, 'Big').unread, tab(one, 'Temporal').unread], [[{ text: 'partitioning (3 partition(s))' }], [{ text: 'system-versioned temporal table (history table dbo.Temporal_History)' }]]);
    assert.deepStrictEqual(one.schema.views, [{ name: 'v_cust', sql: 'SELECT [Cust Id], Label FROM dbo.[Cust [odd]]]' }], 'the CREATE VIEW header is gone, the text is exact');
    assert.deepStrictEqual(one.warnings, [
      'Column Cust [odd].Cust Id: IDENTITY(5,2) seed and increment not imported.', 'Column Cust [odd].Phone: type Phone (based on nvarchar(20)) is kept by name; its definition is not imported.', 'Computed column Cust [odd].Doubled: imported as a plain column.',
      'Computed column Cust [odd].Tripled: imported as a plain column.', 'Index ux_guid on Cust [odd] (filtered) is not imported.', 'Index ix_desc on Cust [odd] (descending) is not imported.', 'Index ix_incl on Cust [odd] (included columns) is not imported.',
      'Index ix_filt on Line (filtered) is not imported.', '1 CHECK constraint(s) (SQL Server rewrites their text) not imported.', '1 trigger(s) not imported.', '1 stored procedure(s)/function(s) not imported.', '1 sequence(s) not imported.', '1 synonym(s) not imported.',
      '1 system-versioned temporal table(s) are imported as plain tables; the versioning and the history table are not imported.', '1 partitioned table(s) are imported as plain tables; their partitioning and 3 partition(s) are not imported.',
      'View v_secret: its definition is encrypted; skipped.'], one.warnings.join('\n'));
    assert.deepStrictEqual(one.schema.has, { names: true, comments: true, checks: false });
    // a key into a schema that was not chosen is skipped with the way out; all schemas in one run keep it (owner, refSchema)
    assert.deepStrictEqual((await read({ schema: 'Sales Ops' })).warnings, ['Foreign key FK_Deal_Cust on Deal(CustId) references dbo.Cust [odd], which is not in this schema; skipped. Select both schemas on the first page to keep it.']);
    const all = await read({ schemas: ALL });
    assert.deepStrictEqual([tab(all, 'Deal', 'Sales Ops').fks.map(f => [f.refSchema, f.refTable, f.onDelete]), tab(all, 'Emp', 'hr').fks.map(f => [f.refSchema, f.refTable, f.onDelete])], [[['dbo', 'Cust [odd]', 'CASCADE']], [['Sales Ops', 'Deal', 'SET NULL']]]);
    assert.deepStrictEqual(all.schema.views.map(v => [v.schema, v.name, v.sql]), [['dbo', 'v_cust', 'SELECT [Cust Id], Label FROM dbo.[Cust [odd]]]'], ['Sales Ops', 'v_deal', 'SELECT Id, Amount FROM [Sales Ops].Deal']]);
    assert.ok(all.warnings.includes('Column dbo.Cust [odd].Cust Id: IDENTITY(5,2) seed and increment not imported.') && !all.warnings.some(w => /not in (this|the selected)/.test(w)), all.warnings.join('\n'));
    assert.deepStrictEqual(await db.listSchemasSqlserver(conn()), { schemas: ['dbo', 'hr', 'Sales Ops'], warnings: [] },'the system schemas and the fixed roles are not offered');
    // the importer only reads: the catalog is as it was, and no session is left
    assert.strictEqual(await fingerprint(), before, 'nothing in the database changed');
    assert.strictEqual(await q("SELECT count(*) FROM sys.dm_exec_sessions WHERE program_name = 'archos-datalabs'"), '0', 'the import connections are closed');
    // the model keeps what it can: owners, keys, the four actions; the importer's notes cover the rest
    const { model, warnings } = rv.schemaToModel(all.schema, 'sqlserver');
    assert.strictEqual(m.validate(model), null); assert.deepStrictEqual(warnings, ['Foreign key dbo.Cust [odd](Tier Id) -> dbo.Tier: ON DELETE SET DEFAULT, ON UPDATE SET DEFAULT is imported but the Microsoft SQL Server 2022 script this tool writes cannot express it.'], 'the one note: SET DEFAULT is read and kept, the script cannot write it'); assert.strictEqual(model.r.length, 8); assert.strictEqual(model.e.find(e => e.n === 'Deal').sc, 'Sales Ops');
    const trg = n => (model.r.find(r => r.cname === n) || {}).trg;
    assert.deepStrictEqual([trg('FK Region'), trg('FK_Status'), trg('FK_Tier'), trg('FK_Kind'), trg('FK_Emp_Deal')], [{ p: { d: 'C' } }, { p: { d: 'SN', u: 'C' } }, { p: { d: 'SD', u: 'SD' } }, undefined, { p: { d: 'SN' } }]);
    note(`mssql-live ${ver}: reverse engineering of an odd database (bracketed names, composite keys, four actions, defaults, IDENTITY(5,2), computed columns, filtered/descending/included indexes, comments, views, schemas with cross-schema keys); exact warnings; read-only (catalog unchanged, sessions closed)`, 'VERIFIED');
  }

  // ---- model -> DDL -> real server -> introspect -> model -> DDL -> real server: the facts the model keeps are equal
  const target = () => { const M = sample(); M.target = 'sqlserver'; M.r.find(r => r.p === 'emp').opt = true; M.e.flatMap(e => e.a).find(a => a.n === 'Joined').t = 'DATETIME'; return M; }; // (a TIMESTAMP default is refused by the server, Msg 1755: see the mssql section)
  async function roundTrip() {
    const CMT = { comments: true, colComments: true }, M = target();
    await fresh('rt'); await q(ddl.sql(M, 'sqlserver', CMT), 'rt');
    const first = await read({}, 'rt'), t = n => tab(first, n);
    assert.strictEqual(first.schema.tables.length, 10); assert.strictEqual(first.schema.tables.reduce((n, x) => n + x.fks.length, 0), 8);
    assert.ok(t('Customer').columns[0].ai, 'IDENTITY detected'); assert.strictEqual(t('Customer').comment, 'A person who buys things');
    assert.strictEqual(colOf(t('Customer'), 'Email').comment, "Login address (it's unique) \\ really", 'a comment with a quote and a backslash survives sp_addextendedproperty and back');
    assert.deepStrictEqual([colOf(t('Customer'), 'Email').type, colOf(t('Product'), 'Price').type, colOf(t('Customer'), 'Joined').def, colOf(t('Product'), 'Price').def], ['varchar(120)', 'numeric(10,2)', 'getdate()', '0'], 'CURRENT_TIMESTAMP is stored as (getdate()), 0 as ((0))');
    assert.ok(t('Product').indexes.some(i => i.name === 'ix_product_sku' && i.unique), 'a unique index stays an index'); assert.deepStrictEqual(first.schema.views.map(v => v.name), ['Expensive Products']);
    assert.strictEqual(first.schema.views[0].sql, 'SELECT id FROM product WHERE price > 100', 'the comment the script puts before CREATE VIEW is not part of the view');
    assert.deepStrictEqual([t('Customer').pk, t('Customer').pkName], [['Id'], 'PK1']); assert.deepStrictEqual(first.warnings, [], 'a database of tables, keys, indexes and a view has nothing to report');
    const { model } = rv.schemaToModel(first.schema, 'sqlserver'); assert.strictEqual(m.validate(model), null);
    await fresh('rt'); await q(ddl.sql(model, 'sqlserver', CMT), 'rt');
    assert.deepStrictEqual(fx.norm((await read({}, 'rt')).schema), fx.norm(first.schema), 'DB -> model -> DDL -> DB -> introspect is stable');
    // the odd database through the model: what the SQL Server script generator writes (ddl.js RI_ACTIONS: delete CASCADE and SET NULL, update CASCADE) comes back; SET DEFAULT is not written, by design of that table
    const odd = await read({ schemas: ALL }), omr = rv.schemaToModel({ ...odd.schema, views: [] }, 'sqlserver'), om = omr.model;
    // what the importer reads but the script cannot write is said at import (the SQL Server script has no ON DELETE SET DEFAULT and no ON UPDATE SET NULL / SET DEFAULT) and by lint, and the script stays as it is
    assert.deepStrictEqual(omr.warnings.filter(w => /cannot express it/.test(w)), ['Foreign key dbo.Cust [odd](Tier Id) -> dbo.Tier: ON DELETE SET DEFAULT, ON UPDATE SET DEFAULT is imported but the Microsoft SQL Server 2022 script this tool writes cannot express it.']);
    assert.deepStrictEqual(ddl.lint(om, 'sqlserver').filter(x => /cannot express it/.test(x.msg)).map(x => x.msg), ['DELETE', 'UPDATE'].map(k => `Relationship Tier -> Cust [odd]: ON ${k} SET DEFAULT is set, but the Microsoft SQL Server 2022 script this tool writes cannot express it; the foreign key is written without it.`));
    await fresh('odd2'); await q('CREATE SCHEMA [Sales Ops]\ngo\nCREATE SCHEMA hr\ngo\nCREATE TYPE dbo.Phone FROM nvarchar(20) NOT NULL\ngo\n' + ddl.sql(om, 'sqlserver', { owner: true }), 'odd2');
    const back = await read({ schemas: ALL }, 'odd2'), acts = r => tab(r, 'Cust [odd]', 'dbo').fks.map(f => [f.name, f.onDelete, f.onUpdate].join('|')).sort().join();
    assert.strictEqual(acts(odd), 'FK Region|CASCADE|,FK_Kind||,FK_Self||,FK_Status|SET NULL|CASCADE,FK_Tier|SET DEFAULT|SET DEFAULT');
    assert.strictEqual(acts(back), 'FK Region|CASCADE|,FK_Kind||,FK_Self||,FK_Status|SET NULL|CASCADE,FK_Tier||', 'the generator writes no SET DEFAULT for SQL Server (the importer reads it, so the loss is visible)');
    assert.deepStrictEqual(back.schema.tables.filter(x => x.schema === 'Sales Ops' || x.schema === 'hr').map(x => [x.schema, x.name, x.fks.map(f => [f.refSchema, f.refTable, f.onDelete])]), [['hr', 'Emp', [['Sales Ops', 'Deal', 'SET NULL']]], ['Sales Ops', 'Deal', [['dbo', 'Cust [odd]', 'CASCADE']]]], 'keys between schemas survive');
    note(`mssql-live ${ver}: round trip model -> DDL -> SQL Server -> introspect -> model -> DDL -> SQL Server (identity, defaults, types, comments, composite keys, unique index, view, cross-schema keys, actions)`, 'VERIFIED');
  }

  // ---- Compare: the generated script and the model merge converge on the real server. What SQL Server cannot do, or what the script marks MANUAL, is pinned by mutation name with the reason.
  async function compare() {
    const PINNED = { // [the MANUAL text, what the database still differs by after the script]
      'change type': [/refuses to change the type of Product\.Price while it has a DEFAULT constraint \(Msg 5074\)/, ['Change Product.Price: type numeric(10,2) → int']],
      'change default': [/SQL Server keeps a default as a named constraint/, ['Change Product.Price: default 0 → 1']],
      'drop default': [/SQL Server keeps a default as a named constraint/, ['Change Customer.Joined: default getdate() → none']],
      'auto-increment off': [/SQL Server cannot add or remove IDENTITY on the existing column Customer\.Id/, ['Change Customer.Id: auto-increment off']],
    };
    const reset = text => fresh('t').then(() => text && q(text, 't')), live = () => read({}, 't').then(r => r.schema);
    let converged = 0;
    for (const [name, mutate] of mutations.filter(([n]) => !/rename/.test(n))) { // renames need ids, which a database does not have
      const A = target(), B = clone(A); mutate(B);
      const opts = name === 'change view' ? { compareViewSql: true } : {}; // (the text of an existing view is compared only when asked: see below)
      const diff = (from, to) => CMP.diffSchemas(from, to, 'sqlserver', opts);
      await reset(ddl.sql(A, 'sqlserver'));
      const { sql, manual } = CMP.scriptFor(diff(await live(), ddl.toSchema(B, 'sqlserver')).items, 'sqlserver');
      try { await q(sql, 't'); } catch (e) { throw new Error(`${name}: the generated script failed: ${e.message}\n${sql}`); }
      const left = labels(diff(await live(), ddl.toSchema(B, 'sqlserver')));
      if (PINNED[name]) assert.ok(manual.length === 1 && PINNED[name][0].test(manual[0]) && /-- MANUAL: /.test(sql) && JSON.stringify(left) === JSON.stringify(PINNED[name][1]), `${name}: pinned as MANUAL\n${manual}\n${left}\n${sql}`);
      else { assert.deepStrictEqual(manual, [], name + ': nothing manual'); assert.deepStrictEqual(left, [], `script direction: ${name}\n${sql}`); converged++; }
      await reset(ddl.sql(B, 'sqlserver'));
      const SB = await live(), A2 = clone(A);
      CMP.applyToModel(A2, diff(ddl.toSchema(A2, 'sqlserver'), SB).items, 'sqlserver');
      assert.strictEqual(m.validate(A2), null, name + ': merged model valid: ' + m.validate(A2));
      assert.deepStrictEqual(labels(diff(ddl.toSchema(A2, 'sqlserver'), SB)), [], `merge direction: ${name}`);
    }
    // the text of a view that exists on both sides is not compared unless asked (the default for every database but SQLite): a changed view is no item
    { const A = target(), B = clone(A); B.views[0].sql = 'SELECT id FROM product WHERE price > 500'; await reset(ddl.sql(A, 'sqlserver')); assert.deepStrictEqual(labels(CMP.diffSchemas(await live(), ddl.toSchema(B, 'sqlserver'), 'sqlserver')), []); }
    assert.ok(converged >= 17, 'kinds of change that converge: ' + converged);
    note(`mssql-live ${ver}: compare — script and merge converge on a real server for ${converged} kinds of change; ${Object.keys(PINNED).join(', ')} are MANUAL (default constraints are named, IDENTITY cannot be switched), pinned with their reason`, 'VERIFIED');
  }

  // ---- logins: db_datareader + VIEW DEFINITION is all the importer needs; without VIEW DEFINITION the import says it may be incomplete
  async function logins() {
    await q("CREATE LOGIN rdr WITH PASSWORD = 'Rd1!aaaaaaaaaa'\ngo\nCREATE LOGIN noview WITH PASSWORD = 'Nv1!aaaaaaaaaa'\ngo\nCREATE LOGIN blind WITH PASSWORD = 'Bl1!aaaaaaaaaa'");
    await q('CREATE USER rdr FOR LOGIN rdr\ngo\nALTER ROLE db_datareader ADD MEMBER rdr\ngo\nGRANT VIEW DEFINITION TO rdr\ngo\nCREATE USER noview FOR LOGIN noview\ngo\nALTER ROLE db_datareader ADD MEMBER noview\ngo\nCREATE USER blind FOR LOGIN blind', 'odd');
    const as = (user, password) => read({ user, password }), sa = await read({});
    assert.deepStrictEqual(await as('rdr', 'Rd1!aaaaaaaaaa'), sa, 'db_datareader + VIEW DEFINITION reads exactly what sa reads');
    const nv = await as('noview', 'Nv1!aaaaaaaaaa');
    assert.ok(/^This login has no VIEW DEFINITION permission: .*views may be missing here/.test(nv.warnings[0]), nv.warnings[0]); assert.ok(!sa.warnings.some(w => /VIEW DEFINITION permission/.test(w)));
    assert.deepStrictEqual([nv.schema.tables.length, nv.schema.views.length, nv.warnings.includes('View v_cust: its definition is not readable (VIEW DEFINITION is needed); skipped.')], [9, 0, true], 'the tables are visible with SELECT, the view text is not');
    assert.strictEqual(colOf(tab(nv, 'Cust [odd]'), 'Phone'), undefined, 'a column of an alias type the login cannot see is missing: the first warning says so');
    const bl = await as('blind', 'Bl1!aaaaaaaaaa'); assert.deepStrictEqual([bl.schema.tables.length, bl.warnings.length, /VIEW DEFINITION/.test(bl.warnings[0]), bl.warnings[1]], [0, 2, true, 'No tables found in schema "dbo".']);
    note(`mssql-live ${ver}: least privilege — db_datareader + VIEW DEFINITION reads everything; without VIEW DEFINITION the view text, alias-typed columns and routines are missing and the first warning says so; a login with no rights sees no tables`, 'VERIFIED');
  }

  // ---- the connection: certificate, wrong password, the password never in a message
  async function tlsAndLogin() {
    await q("CREATE LOGIN pwuser WITH PASSWORD = 'Right-Pass-1', CHECK_POLICY = OFF");
    assert.deepStrictEqual((await read({})).warnings.filter(w => /not encrypted/.test(w)), [], 'this computer: no encryption by choice, no warning');
    const verified = await err(read({ ssl: true })); assert.ok(verified && verified.code === 'ESOCKET' && /self-signed certificate/.test(verified.message), verified && verified.message);
    assert.strictEqual((await read({ ssl: true, sslInsecure: true })).schema.tables.length, 9, 'TLS with verification skipped (the container makes a self-signed certificate)');
    const auto = await err(read({ host: 'localhost.' })); // a host that is not this computer: TLS first, verified; a certificate problem is an error with the way out, never a reason to go plain
    assert.ok(auto && auto.code === 'ESOCKET' && /self-signed certificate/.test(auto.message) && /\(Tick "Use TLS" and "Skip certificate verification" for a self-signed server, or "No encryption" on a network you trust\.\)$/.test(auto.message), auto && auto.message);
    const PN = db.plainWarning(conn({ host: 'localhost.', plain: true })); // No encryption ticked on a host that is not this computer: connects (this server accepts plain), and the notice is returned, also with the schema list and on an error
    assert.ok((await read({ host: 'localhost.', plain: true })).warnings.includes(PN), 'the notice is returned'); assert.deepStrictEqual((await db.listSchemasSqlserver(conn({ host: 'localhost.', plain: true }))).warnings, [PN]);
    const plainWrong = await err(read({ host: 'localhost.', plain: true, user: 'sa', password: 'not-the-password' })); assert.ok(plainWrong && plainWrong.code === 'ELOGIN' && plainWrong.message === `Login failed for user 'sa'. (${PN})`, plainWrong && plainWrong.message);
    const wrong = await err(read({ user: 'sa', password: 'not-the-password' })); assert.ok(wrong && wrong.code === 'ELOGIN' && wrong.message === "Login failed for user 'sa'.", wrong && wrong.message);
    const echo = await err(read({ user: 'pwuser', password: 'pwuser' })); // the wrong password equals the user name, which the server's message repeats
    assert.ok(echo && echo.code === 'ELOGIN' && echo.message === "Login failed for user '***'." && !String(echo.stack).includes("'pwuser'"), echo && echo.stack);
    assert.strictEqual((await read({ user: 'pwuser', password: 'Right-Pass-1', database: 'master' })).schema.tables.length, 0, 'a login that exists connects (to master: no tables)');
    note(`mssql-live ${ver}: connection — plain loopback, TLS verified (self-signed certificate refused: ESOCKET), verification skipped, a non-loopback host with the hint, wrong password (ELOGIN) scrubbed from the message`, 'VERIFIED');
  }

  // ---- ForceEncryption: a plain client is refused with tedious's own text (and our way out); TLS with verification skipped works
  async function forcedEncryption() {
    const podman = (...a) => execFileSync('podman', a, { stdio: 'pipe', timeout: 120000 }).toString();
    podman('exec', '--user', 'root', ms.name, '/opt/mssql/bin/mssql-conf', 'set', 'network.forceencryption', '1'); /* (root: the 2019 image runs as uid 10001, which is not in the mssql group mssql-conf asks for) */ podman('restart', '-t', '5', ms.name);
    for (let i = 0; i < 60; i++) { try { await q('SELECT 1'); break; } catch { await sleep(2000); } }
    await sleep(5000); // (the databases come back after the login does)
    const plain = await err(read({}));
    assert.ok(plain && plain.code === 'EENCRYPT' && plain.message === "Server requires encryption, set 'encrypt' config option to `true`. (Tick \"Use TLS\", and \"Skip certificate verification\" for a self-signed server.)", plain && plain.message);
    assert.strictEqual((await read({ ssl: true, sslInsecure: true })).schema.tables.length, 9, 'TLS with verification skipped connects');
    const short = await err(read({ password: 'p' })); assert.ok(short && short.code === 'EENCRYPT' && /^Server requires encryption, set 'encrypt' config option/.test(short.message), 'a one-letter password does not mangle the fixed text: ' + (short && short.message));
    note(`mssql-live ${ver}: connection — a server that forces encryption refuses a plain client (EENCRYPT "Server requires encryption"), the hint is appended; TLS with verification skipped connects`, 'VERIFIED');
  }

  // ---- a server that offers no TLS: a real SQL Server 2022 never answers so (it makes its own certificate), so a stub sends the PRELOGIN answer ENCRYPT_NOT_SUP and a login acknowledgement; the text is tedious's own
  async function noTlsServer() {
    const NOT_SUP = Buffer.from([0, 0, 11, 0, 6, 1, 0, 17, 0, 1, 0xFF, 16, 0, 0, 0, 0, 0, 2]); // the VERSION and ENCRYPTION options; ENCRYPT_NOT_SUP
    const packet = body => { const b = Buffer.concat([Buffer.alloc(8), body]); b[0] = 4; b[1] = 1; b.writeUInt16BE(b.length, 2); b[6] = 1; return b; }, done = Buffer.concat([Buffer.from([0xFD]), Buffer.alloc(12)]), seen = [];
    const srv = net.createServer(s => {
      s.on('error', () => {});
      s.on('data', d => {
        seen.push(d[0]);
        if (d[0] === 0x12) s.write(packet(NOT_SUP));
        else if (d[0] === 0x10) { const info = Buffer.concat([Buffer.from([1, 0x74, 0, 0, 4, 4]), Buffer.from('stub', 'ucs2'), Buffer.from([16, 0, 0, 0])]); s.write(packet(Buffer.concat([Buffer.from([0xAD, info.length & 255, info.length >> 8]), info, done]))); } // LOGINACK, DONE
        else s.write(packet(done));
      });
    });
    await new Promise(r => srv.listen(0, '127.0.0.1', r)); const port = srv.address().port;
    try {
      const cfg = o => db.parseConn({ kind: 'sqlserver', host: 'localhost.', port, user: 'u', password: 'en', database: 'd', ...o }); // (the password is a piece of the driver's message: it must not break the test of that message)
      const stopped = await err(db.openSqlserver(cfg())); // nothing ticked: TLS asked, the stub says "not supported" (so would an attacker rewriting the answer): the connection STOPS, no plain PRELOGIN and no login follows
      assert.ok(stopped && stopped.message === 'The server localhost. does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)', stopped && stopped.message); assert.deepStrictEqual(seen, [0x12], 'one PRELOGIN (TLS asked), then nothing');
      seen.length = 0; const r = await db.openSqlserver(cfg({ plain: true })); r.conn.close();
      assert.strictEqual(r.plain, true, 'No encryption ticked: plain, with the notice'); assert.deepStrictEqual(seen.slice(0, 3), [0x12, 0x10, 1], 'one PRELOGIN (not asking for TLS), the login, the initial SQL');
      const required = await err(db.openSqlserver(cfg({ ssl: true })));
      assert.ok(required && required.code === 'EENCRYPT' && /^Server did not negotiate encryption, but the 'encrypt' config option is set to `true`\./.test(required.message) && /\(This server offers no TLS: untick "Use TLS", or tick "No encryption" on a network you trust\.\)$/.test(required.message), required && required.message);
      assert.strictEqual(db.plainWarning(cfg()), 'The connection to localhost. was not encrypted (No encryption is ticked): the schema crossed the network in plain text, and the login was not TLS-protected either (TDS only scrambles the password with a reversible obfuscation).');
      note(`mssql-live ${ver}: connection — a server that offers no TLS (tedious's EENCRYPT "did not negotiate encryption", from a PRELOGIN stub: a real SQL Server 2022 always offers TLS): the connection stops with the refusal when nothing is ticked, plain with the notice only with No encryption ticked, "Use TLS" refused with the hint`, 'VERIFIED');
    } finally { srv.close(); }
  }

  await oddDatabase(); await roundTrip(); await compare(); await logins(); await tlsAndLogin(); await forcedEncryption(); await noTlsServer();
};
