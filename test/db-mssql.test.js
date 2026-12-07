// run: node test/db-mssql.test.js — the live SQL Server importer (db.introspectSqlserver) against a fake tedious: what it reads from catalog rows, what it reports as not imported (the exact warnings), that every statement
// it sends is a read-only catalog query, and that the password never leaves it in an error. (Against a real server: test/mssql.live.engine.js.)
const assert = require('assert');
const db = require('../db.js'), fx = require('./fixtures');

// The importer opens its own connection through tedious: the fake takes that module's place for this run. Rows are matched by a regex of the statement; `fail` maps a regex to the error the statement raises.
const real = require.resolve('tedious');
const sent = [], state = { closed: 0, connects: 0 };
const install = (rows, { fail = [], connectError } = {}) => {
  sent.length = 0; state.closed = 0; state.connects = 0;
  class Connection {
    constructor(cfg) { this.cfg = cfg; }
    on() {}
    connect(cb) { state.connects++; const e = typeof connectError === 'function' ? connectError(state.connects) : connectError; setImmediate(() => cb(e)); }
    close() { state.closed++; }
    execSql(req) {
      fx.assertReadOnlySql(req.sql); sent.push({ sql: req.sql, params: req.params }); // (every statement of every test, not only the ones a check() looks at)
      setImmediate(() => {
        const f = fail.find(([re]) => re.test(req.sql)); if (f) return req.cb(f[1]);
        const hit = Object.entries(rows).find(([re]) => new RegExp(re).test(req.sql));
        for (const r of hit ? hit[1] : []) req.handlers.row(Object.entries(r).map(([colName, value]) => ({ metadata: { colName }, value })));
        req.cb(null);
      });
    }
  }
  class Request { constructor(sql, cb) { this.sql = sql; this.cb = cb; this.params = {}; this.handlers = {}; } addParameter(k, type, v) { this.params[k] = v; } on(ev, f) { this.handlers[ev] = f; } }
  require.cache[real] = { id: real, filename: real, loaded: true, exports: { Connection, Request, TYPES: { NVarChar: 'nvarchar' } } };
};
const conn = (extra = {}) => db.parseConn({ kind: 'sqlserver', host: '127.0.0.1', port: 1433, user: 'u', password: 'pw-secret-9', database: 'd', ...extra });
const read = async (rows, o = {}, cfg = conn()) => { install(rows, o); try { return await db.introspectSqlserver(cfg); } finally { delete require.cache[real]; } };

// ---- catalog rows as tedious returns them (bit -> boolean, int -> number, text -> string)
const T = (oid, name, o = {}) => ({ oid, name, schema: 'dbo', mem: false, temporal: 0, hschema: null, hname: null, comment: null, ...o });
const C = (oid, name, tname, o = {}) => ({ oid, name, tname, udt: false, tschema: 'sys', bname: null, len: 4, prec: 10, sc: 0, nullable: true, ident: false, seed: null, inc: null, computed: false, cdef: null, persisted: false, def: null, comment: null, ...o });
const X = (oid, iid, name, col, o = {}) => ({ oid, iid, name, kind: 2, unique: false, pk: false, uqc: false, filtered: false, disabled: false, incl: false, dir: false, col, ...o });
const F = (fid, oid, name, col, refoid, reftable, refcol, o = {}) => ({ fid, oid, name, d: 'NO_ACTION', u: 'NO_ACTION', disabled: false, untrusted: false, nfr: false, refoid, refschema: 'dbo', reftable, col, refcol, ...o });
const base = (over = {}) => ({
  'HAS_PERMS_BY_NAME': [{ v: 1 }],
  'AS mem': [T(1, 'a', { comment: 'Table a' }), T(2, 'b'), T(3, 'h', { temporal: 2, hschema: 'dbo', hname: 'h_history' }), T(4, 'mem', { mem: true })],
  'FROM sys.columns c': [
    C(1, 'id', 'int', { nullable: false, ident: true, seed: '5', inc: '2' }), C(1, 'name', 'nvarchar', { len: 80 }), C(1, 'big', 'nvarchar', { len: -1 }), C(1, 'code', 'varchar', { len: 10 }), C(1, 'raw', 'varbinary', { len: -1 }),
    C(1, 'price', 'decimal', { len: 9, prec: 10, sc: 2 }), C(1, 'ts', 'datetime2', { sc: 7 }), C(1, 'ts3', 'datetime2', { sc: 3 }), C(1, 'who', 'char', { len: 3 }), C(1, 'f', 'float', { len: 8 }),
    C(1, 'd0', 'int', { def: '((0))' }), C(1, 'd1', 'datetime', { def: '(getdate())' }), C(1, 'd2', 'varchar', { len: 9, def: "('x''y')" }), C(1, 'd3', 'int', { def: '((1)+(2))' }), C(1, 'd4', 'int', { def: '((-5))' }), C(1, 'd5', 'nvarchar', { len: 8, def: "(N'n')" }),
    C(1, 'phone', 'Phone', { udt: true, tschema: 'dbo', bname: 'nvarchar', len: 40 }), C(1, 'ph2', 'Zip', { udt: true, tschema: 'geo', bname: 'char', len: 5 }),
    C(1, 'calc', 'int', { computed: true, cdef: '([id]*(2))', persisted: true, comment: 'Calculated' }),
    C(2, 'id', 'int', { nullable: false }), C(2, 'a_id', 'int'), C(2, 'a2', 'int'), C(2, 'a3', 'int'), C(2, 'a4', 'int'), C(2, 'a5', 'int'), C(2, 'a6', 'int'), C(2, 'o', 'int'), C(2, 'u', 'int'), C(2, 'v', 'int'),
    C(3, 'id', 'int', { nullable: false }), C(4, 'id', 'int', { nullable: false })],
  'AS iid': [
    X(1, 1, 'PK_a', 'id', { kind: 1, unique: true, pk: true }), X(1, 2, 'uq_name', 'name', { unique: true, uqc: true }),
    X(1, 3, 'ix_code', 'code'), X(1, 3, 'ix_code', 'who'), X(1, 4, 'ix_uniq', 'who', { unique: true }), X(1, 5, 'ix_desc', 'code', { dir: true }), X(1, 6, 'ix_filt', 'code', { filtered: true }), X(1, 7, 'ix_incl', 'code'), X(1, 7, 'ix_incl', 'who', { incl: true }),
    X(1, 8, 'cs', 'code', { kind: 6 }), X(1, 9, 'xml', 'raw', { kind: 3 }), X(1, 10, 'sp', 'raw', { kind: 4 }), X(1, 11, 'ix_off', 'ts', { disabled: true }), X(1, 12, 'ix_dupkey', 'name', { unique: true }),
    X(1, 13, 'ix_hash', 'ts3', { kind: 7 }), X(2, 1, 'PK_b', 'id', { kind: 1, unique: true, pk: true })],
  'AS refoid': [
    F(10, 2, 'fk_cascade', 'a_id', 1, 'a', 'id', { d: 'CASCADE', u: 'SET_NULL' }), F(11, 2, 'fk_default', 'a2', 1, 'a', 'id', { d: 'SET_DEFAULT', u: 'NO_ACTION' }), F(12, 2, 'fk_off', 'a3', 1, 'a', 'id', { disabled: true }),
    F(13, 2, 'fk_untrusted', 'a4', 1, 'a', 'id', { untrusted: true }), F(14, 2, 'fk_repl', 'a5', 1, 'a', 'id', { nfr: true }), F(15, 2, 'fk_other', 'a6', 99, 'far', 'k', { refschema: 'other' }),
    F(16, 2, 'fk_comp', 'o', 1, 'a', 'id', { d: 'NO_ACTION', u: 'CASCADE' }), F(16, 2, 'fk_comp', 'u', 1, 'a', 'code')],
  'check_constraints': [{ oid: 1, name: 'ck_price', body: '([price]>(0))' }],
  'sys.triggers': [{ oid: 1, name: 'trg_a', body: 'CREATE TRIGGER trg_a ON a AFTER INSERT AS\n  SELECT 1' }, { oid: 77, name: 'trg_gone', body: 'x' }],
  'sys.data_spaces': [{ oid: 1, n: 4 }],
  "'routine'": [{ k: 'routine', n: 2 }, { k: 'sequence', n: 1 }, { k: 'synonym', n: 3 }],
  'FROM sys.views': [{ name: 'v1', schema: 'dbo', body: 'CREATE VIEW [dbo].[v1]\nAS\nSELECT id FROM a', encrypted: 0 }, { name: 'v2', schema: 'dbo', body: 'create view dbo.v2 (x, y) with schemabinding as select id, name from dbo.a', encrypted: 0 },
    { name: 'v6', schema: 'dbo', body: '/* VIEW: v6 */\n-- a note\nCREATE VIEW [v6]   AS\nSELECT 6', encrypted: 0 }, { name: 'v3', schema: 'dbo', body: null, encrypted: 1 }, { name: 'v4', schema: 'dbo', body: null, encrypted: 0 }, { name: 'v5', schema: 'dbo', body: 'this is not a view', encrypted: 0 }],
  ...over,
});
// (a few rows make the main table big: the FK source columns above exist in b)

(async () => {
  const r = await read(base()), A = r.schema.tables.find(t => t.name === 'a'), B = r.schema.tables.find(t => t.name === 'b');
  fx.assertNeutralSchema(r.schema);
  const col = n => A.columns.find(c => c.name === n);

  // ---- tables: shipped ones are never asked for (the statement says so), the history table of a temporal table is not a table of its own
  assert.deepStrictEqual(r.schema.tables.map(t => t.name), ['a', 'b', 'h', 'mem']); assert.ok(r.schema.tables.every(t => t.schema === undefined), 'one schema: no owner');
  assert.strictEqual(A.comment, 'Table a');
  assert.deepStrictEqual(r.schema.has, { names: true, comments: true, checks: false });

  // ---- types: bytes -> characters for nchar/nvarchar, -1 -> MAX, precision and scale, the default scale 7 stays unwritten
  assert.deepStrictEqual(['name', 'big', 'code', 'raw', 'price', 'ts', 'ts3', 'who', 'f', 'id'].map(n => col(n).type), ['nvarchar(40)', 'nvarchar(MAX)', 'varchar(10)', 'varbinary(MAX)', 'decimal(10,2)', 'datetime2', 'datetime2(3)', 'char(3)', 'float', 'int']);
  assert.deepStrictEqual([col('phone').type, col('ph2').type], ['Phone', 'geo.Zip'], 'an alias type is kept by its (schema-qualified) name');
  assert.deepStrictEqual([col('id').nullable, col('name').nullable], [false, true]);

  // ---- identity, defaults (the server's parentheses are not part of the default), comments, computed columns
  assert.deepStrictEqual([col('id').ai, col('name').ai], [true, false]);
  assert.deepStrictEqual(['d0', 'd1', 'd2', 'd3', 'd4', 'd5', 'name'].map(n => col(n).def), ['0', 'getdate()', "'x''y'", '((1)+(2))', '-5', "N'n'", undefined]);
  assert.strictEqual(col('calc').comment, 'Calculated'); assert.strictEqual(col('calc').def, undefined, 'a computed column has no default');

  // ---- keys, unique keys, indexes: one fact per column list; what the importer cannot read is named
  assert.deepStrictEqual([A.pk, A.pkName], [['id'], 'PK_a']); assert.deepStrictEqual(A.uniques, [{ name: 'uq_name', cols: ['name'] }]);
  assert.deepStrictEqual(A.indexes.map(i => [i.name, i.cols, i.unique]), [['ix_code', ['code', 'who'], false], ['ix_uniq', ['who'], true], ['ix_off', ['ts'], false], ['ix_dupkey', ['name'], true]], 'a key and a unique index on the same columns are two facts, like in a model; the index behind a key is not repeated as an index');
  assert.deepStrictEqual(A.unread.map(u => u.text), ['IDENTITY(5,2) of column id', 'computed column calc (PERSISTED): ([id]*(2))', 'index ix_desc (descending)', 'index ix_filt (filtered)', 'index ix_incl (included columns)', 'index cs (columnstore)', 'index xml (XML)', 'index sp (spatial)', 'index ix_hash (hash)',
    'CHECK constraint ck_price: ([price]>(0))', 'trigger trg_a: CREATE TRIGGER trg_a ON a AFTER INSERT AS SELECT 1', 'partitioning (4 partition(s))']);
  assert.deepStrictEqual(A.unread.filter(u => u.index).map(u => u.index), ['ix_desc', 'ix_filt', 'ix_incl', 'cs', 'xml', 'sp', 'ix_hash'], 'a skipped index is named, so a script cannot create another of that name');

  // ---- foreign keys: the four actions, composite keys, what the model cannot hold, a key out of the selected schema
  assert.deepStrictEqual(B.fks.map(f => [f.name, f.cols, f.refTable, f.refCols, f.onDelete, f.onUpdate]), [
    ['fk_cascade', ['a_id'], 'a', ['id'], 'CASCADE', 'SET NULL'], ['fk_default', ['a2'], 'a', ['id'], 'SET DEFAULT', undefined], ['fk_off', ['a3'], 'a', ['id'], undefined, undefined], ['fk_untrusted', ['a4'], 'a', ['id'], undefined, undefined],
    ['fk_repl', ['a5'], 'a', ['id'], undefined, undefined], ['fk_comp', ['o', 'u'], 'a', ['id', 'code'], undefined, 'CASCADE']]);
  assert.ok(B.fks.every(f => f.refSchema === undefined));

  // ---- views: the CREATE VIEW header goes (qualified name, column list, WITH options)
  assert.deepStrictEqual(r.schema.views, [{ name: 'v1', sql: 'SELECT id FROM a' }, { name: 'v2', sql: 'select id, name from dbo.a' }, { name: 'v6', sql: 'SELECT 6' }]);

  // ---- every warning, exactly
  assert.deepStrictEqual(r.warnings.slice().sort(), [
    '1 partitioned table(s) are imported as plain tables; their partitioning and 4 partition(s) are not imported.', '1 system-versioned temporal table(s) are imported as plain tables; the versioning and the history table are not imported.',
    '1 CHECK constraint(s) (SQL Server rewrites their text) not imported.', '1 trigger(s) not imported.', '1 sequence(s) not imported.', '2 stored procedure(s)/function(s) not imported.', '3 synonym(s) not imported.',
    'Column a.phone: type Phone (based on nvarchar(20)) is kept by name; its definition is not imported.', 'Column a.ph2: type geo.Zip (based on char(5)) is kept by name; its definition is not imported.',
    'Column a.id: IDENTITY(5,2) seed and increment not imported.', 'Computed column a.calc: imported as a plain column.', 'Table mem is memory-optimized: imported as a plain table.',
    'Index ix_desc on a (descending) is not imported.', 'Index ix_filt on a (filtered) is not imported.', 'Index ix_incl on a (included columns) is not imported.', 'Index cs on a (columnstore) is not imported.', 'Index xml on a (XML) is not imported.',
    'Index sp on a (spatial) is not imported.', 'Index ix_hash on a (hash) is not imported.', 'Index ix_off on a: DISABLED not imported.',
    'Foreign key fk_off on b: DISABLED not imported (the relationship is imported as an enabled, trusted key).', 'Foreign key fk_untrusted on b: NOT TRUSTED not imported (the relationship is imported as an enabled, trusted key).',
    'Foreign key fk_repl on b: NOT FOR REPLICATION not imported (the relationship is imported as an enabled, trusted key).',
    'Foreign key fk_other on b(a6) references other.far, which is not in this schema; skipped. Select both schemas on the first page to keep it.',
    'View v3: its definition is encrypted; skipped.', 'View v4: its definition is not readable (VIEW DEFINITION is needed); skipped.', 'View v5: could not read its definition; skipped.'].sort(), r.warnings.join('\n'));

  // ---- a quiet database has nothing to report: no blanket sentence
  const quiet = await read({ 'HAS_PERMS_BY_NAME': [{ v: 1 }], 'AS mem': [T(1, 'a')], 'FROM sys.columns c': [C(1, 'id', 'int', { nullable: false }), C(1, 's', 'varchar', { len: 5 })], 'AS iid': [X(1, 1, 'PK_a', 'id', { kind: 1, unique: true, pk: true })] });
  assert.deepStrictEqual(quiet.warnings, []); fx.assertNeutralSchema(quiet.schema);
  const none = await read({ 'HAS_PERMS_BY_NAME': [{ v: 1 }] }); assert.deepStrictEqual(none.warnings, ['No tables found in schema "dbo".']);

  // ---- a login without VIEW DEFINITION: said once, because a smaller schema must not look complete
  assert.ok((await read(base({ 'HAS_PERMS_BY_NAME': [{ v: 0 }] }))).warnings.some(w => /^This login has no VIEW DEFINITION permission: .*views may be missing/.test(w)));
  assert.ok(!r.warnings.some(w => /VIEW DEFINITION permission/.test(w)), 'with the permission: no such line');

  // ---- the server's version (read in the same statement as the permission): 2017, 2019 and 2022 (the ones a real server ran) say nothing; 2016, 2014, 2012 and 2025 get ONE note at the top (db.js VERIFIED), the rest of the import is the same
  const VER = 'SQL Server 2017, 2019 and 2022', note = v => `Server SQL Server ${v} was not verified (verified: ${VER}): the import may be incomplete.`;
  for (const ver of ['14.0.3570.2', '15.0.4510.2', '16.0.4325.4']) assert.deepStrictEqual((await read(base({ 'HAS_PERMS_BY_NAME': [{ v: 1, ver }] }))).warnings, r.warnings, ver + ': verified');
  for (const ver of ['13.0.7000.253', '12.0.6024.0', '11.0.7507.2', '17.0.1000.7']) assert.deepStrictEqual((await read(base({ 'HAS_PERMS_BY_NAME': [{ v: 1, ver }] }))).warnings, [note(ver), ...r.warnings], ver + ': one note, at the top, the rest unchanged');
  const both = (await read(base({ 'HAS_PERMS_BY_NAME': [{ v: 0, ver: '12.0.6024.0' }] }))).warnings;
  assert.ok(both[0] === note('12.0.6024.0') && both.some(w => /^This login has no VIEW DEFINITION permission/.test(w)), 'an old server and a login without VIEW DEFINITION: both said, the version first');

  // ---- several schemas in one run: the owner is kept, a key between them is kept with its refSchema, a name is qualified in the notes
  const two = conn({ schemas: ['dbo', 'sales'] }), multi = await read({ 'HAS_PERMS_BY_NAME': [{ v: 1 }],
    'AS mem': [T(1, 'o', { schema: 'dbo' }), T(2, 'o', { schema: 'sales' })], 'FROM sys.columns c': [C(1, 'id', 'int', { nullable: false }), C(2, 'id', 'int', { nullable: false }), C(2, 'oid', 'int', { udt: true, tname: 'Money2', tschema: 'sales', bname: 'int' })],
    'AS refoid': [F(1, 2, 'fk_x', 'oid', 1, 'o', 'id', { refschema: 'dbo', d: 'CASCADE' }), F(2, 2, 'fk_y', 'oid', 55, 'z', 'id', { refschema: 'hr' })],
    'FROM sys.views': [{ name: 'v', schema: 'sales', body: 'CREATE VIEW sales.v AS SELECT 1 AS one', encrypted: 0 }] }, {}, two);
  fx.assertNeutralSchema(multi.schema);
  assert.deepStrictEqual(multi.schema.tables.map(t => [t.schema, t.name]), [['dbo', 'o'], ['sales', 'o']]); assert.deepStrictEqual(multi.schema.tables[1].fks, [{ name: 'fk_x', cols: ['oid'], refTable: 'o', refSchema: 'dbo', refCols: ['id'], onDelete: 'CASCADE' }]);
  assert.deepStrictEqual(multi.schema.views, [{ name: 'v', schema: 'sales', sql: 'SELECT 1 AS one' }]);
  assert.ok(multi.warnings.includes('Foreign key fk_y on sales.o(oid) references hr.z, which is not in the selected schemas; skipped.') && multi.warnings.includes('Column sales.o.oid: type sales.Money2 (based on int) is kept by name; its definition is not imported.'), multi.warnings.join('\n'));
  assert.deepStrictEqual(sent.find(s => /@s0/.test(s.sql)).params, { s0: 'dbo', s1: 'sales' }, 'the schemas travel as parameters');
  assert.ok(sent.filter(s => /@s0/.test(s.sql)).every(s => /@s0, @s1/.test(s.sql)), 'and the text names them as parameters');

  // ---- the schemas of page 1 of the wizard
  install({ 'NOT IN': [{ name: 'dbo' }, { name: 'sales' }] }); try { assert.deepStrictEqual(await db.listSchemasSqlserver(conn()), { schemas: ['dbo', 'sales'], warnings: [] }); } finally { delete require.cache[real]; }
  assert.ok(/'sys'.*'INFORMATION_SCHEMA'.*'guest'.*'db_owner'.*'db_denydatawriter'/.test(sent[0].sql), 'the system schemas and the fixed roles are left out');

  // ---- READ-ONLY: every statement of every run above (and below) is a catalog SELECT; nothing else is ever sent
  // eslint-disable-next-line no-unused-vars -- n counts every statement but nothing checks it yet: a check to add
  const everySql = new Set(); let n = 0;
  const check = () => { for (const s of sent) { fx.assertReadOnlySql(s.sql); everySql.add(s.sql); n++; assert.ok(!/'(dbo|sales)'/.test(s.sql), 'a schema name is never in the text'); } };
  await read(base()); check();
  assert.strictEqual(everySql.size, 10, 'the importer sends ten fixed statements'); install({ 'NOT IN': [] }); await db.listSchemasSqlserver(conn()); check(); delete require.cache[real];
  assert.throws(() => fx.assertReadOnlySql('SELECT 1; DROP TABLE a'), 'the checker itself rejects a second statement'); assert.throws(() => fx.assertReadOnlySql('EXEC sp_who'));

  // ---- errors: rethrown, the connection closed, the password nowhere in them
  const secret = conn().password;
  for (const [what, o] of [['connect', { connectError: Object.assign(new Error(`Login failed for user 'u' (password ${secret})`), { code: 'ELOGIN' }) }], ['a catalog query', { fail: [[/sys\.foreign_keys/, Object.assign(new Error(`Timeout: ${secret}`), { code: 'ETIMEOUT', cause: new Error(secret) })]] }],
    ['the permission check', { fail: [[/HAS_PERMS_BY_NAME/, new Error('The SELECT permission was denied on the object')]] }]]) {
    const err = await read(base(), o).then(() => null, e => e);
    assert.ok(err, what + ': an error reaches the caller'); assert.ok(!String(err.message).includes(secret) && !String(err.stack).includes(secret) && !(err.cause && String(err.cause.message).includes(secret)), `${what}: no password in ${err.message}`);
    assert.ok(state.closed >= (what === 'connect' ? 0 : 1) , what + ': the connection is closed');
  }
  const e1 = await read(base(), { fail: [[/sys\.triggers/, Object.assign(new Error('boom'), { code: 'EREQUEST', number: 229 })]] }).then(() => null, e => e);
  assert.ok(e1 && e1.code === 'EREQUEST' && e1.number === 229 && state.closed === 1, 'the driver error itself is rethrown (code and number kept), and the connection is closed');
  const e2 = await new Promise(res => { install({}, { fail: [[/./, new Error(`x ${secret}`)]] }); db.listSchemasSqlserver(conn()).then(() => res(null), res); }).finally(() => delete require.cache[real]);
  assert.ok(e2 && !e2.message.includes(secret) && state.closed === 1, 'listSchemas: the same');
  // ---- a server that offers no TLS (the answer an active attacker can write into the unauthenticated pre-login): tedious's fixed EENCRYPT text must reach the policy test unchanged, also when the password is a piece of that text
  // (redaction would turn "encryption" into "encry***tion"); the connection then STOPS: no second, plain attempt. Plain happens only with "No encryption" ticked, and its notice is always returned.
  const noTls = n => (n === 1 ? Object.assign(new Error("Server did not negotiate encryption, but the 'encrypt' config option is set to `true`. Set 'encrypt' to `false` to allow unencrypted connections."), { code: 'EENCRYPT' }) : undefined);
  const refused = await read(base(), { connectError: noTls }, conn({ host: 'localhost.', password: 'en' })).then(() => null, e => e);
  assert.ok(refused && refused.message === 'The server localhost. does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)' && state.connects === 1, 'no TLS: the connection stops, no plain retry: ' + (refused && refused.message));
  const PLAIN = { kind: 'sqlserver', host: 'localhost.' }, pcfg = (o = {}) => conn({ host: 'localhost.', plain: true, password: 'en', ...o });
  const plain = await read(base(), {}, pcfg());
  assert.deepStrictEqual([state.connects, plain.warnings[0]], [1, db.plainWarning(PLAIN)], 'No encryption ticked: one plain connection, with the notice');
  const oldPlain = await read(base({ 'HAS_PERMS_BY_NAME': [{ v: 1, ver: '12.0.6024.0' }] }), {}, pcfg());
  assert.deepStrictEqual(oldPlain.warnings.slice(0, 2), [note('12.0.6024.0'), db.plainWarning(PLAIN)], 'an old server on a plain connection: the version note first, then the plain warning');
  assert.ok(!(await read(base(), {}, conn({ host: '127.0.0.1', plain: true }))).warnings.some(w => /not encrypted/.test(w)), 'this computer: no notice');
  // S2: the notice is never lost: the schema list carries it, and an error after (or while) a plain connection carries it in its text
  install({ 'NOT IN': [{ name: 'dbo' }] }); try { assert.deepStrictEqual(await db.listSchemasSqlserver(pcfg()), { schemas: ['dbo'], warnings: [db.plainWarning(PLAIN)] }); } finally { delete require.cache[real]; }
  for (const [what, o, list] of [['wrong password', { connectError: Object.assign(new Error("Login failed for user 'u'."), { code: 'ELOGIN' }) }], ['a catalog query', { fail: [[/sys\.foreign_keys/, Object.assign(new Error('Timeout: request failed to complete'), { code: 'ETIMEOUT' })]] }], ['the schema list', { fail: [[/NOT IN/, new Error('boom')]] }, true]]) {
    const err = await (list ? (install({}, o), db.listSchemasSqlserver(pcfg({ password: 'pw-secret-9' })).finally(() => delete require.cache[real])) : read(base(), o, pcfg({ password: 'pw-secret-9' }))).then(() => null, e => e);
    assert.ok(err && err.message.endsWith(`(${db.plainWarning(PLAIN)})`), `${what}: the error of a plain connection carries the notice: ${err && err.message}`);
  }
  const noNote = await read(base(), { fail: [[/sys\.foreign_keys/, new Error('boom')]] }, conn({ host: '127.0.0.1' })).then(() => null, e => e); assert.strictEqual(noNote.message, 'boom', 'an encrypted or local connection adds nothing');
  // S3: a catalog query returns at most db.LIMITS.rows rows (a mock row stream that would never end is cut after the cap), and a run reads at most db.LIMITS.tables tables
  const keep = { ...db.LIMITS };
  try {
    db.LIMITS.rows = 5; const flood = []; for (let i = 0; i < 6; i++) flood.push(C(1, 'c' + i, 'int'));
    const rowsErr = await read(base({ 'FROM sys.columns c': flood })).then(() => null, e => e);
    assert.ok(rowsErr && /^A catalog query returned more than 5 rows: this import reads at most that many per query\. Select fewer schemas/.test(rowsErr.message) && state.closed === 1, 'rows cap: ' + (rowsErr && rowsErr.message));
    const atCap = await read({ 'HAS_PERMS_BY_NAME': [{ v: 1 }], 'AS mem': [T(1, 'a')], 'FROM sys.columns c': flood.slice(0, 5) }); assert.strictEqual(atCap.schema.tables[0].columns.length, 5, 'a result of exactly the cap is read');
    db.LIMITS.rows = keep.rows; db.LIMITS.tables = 3;
    const tabErr = await read(base()).then(() => null, e => e); // base() holds 4 tables
    assert.ok(tabErr && /^The selected schemas hold more than 3 tables: this import reads at most that many per run\. Select fewer schemas and import in parts\.$/.test(tabErr.message), 'tables cap: ' + (tabErr && tabErr.message));
    assert.ok(sent.some(s => /SELECT TOP \(4\) t\.object_id/.test(s.sql)), 'the table query itself asks for one row more than the cap');
    db.LIMITS.tables = 4; assert.strictEqual((await read(base())).schema.tables.length, 4, 'a database of exactly the cap is read');
  } finally { Object.assign(db.LIMITS, keep); }
  const req = await read(base(), { connectError: () => noTls(1) }, conn({ host: 'localhost.', ssl: true, password: 'en' })).then(() => null, e => e);
  assert.ok(req && /^Server did not negotiate encryption, but the 'encrypt' config option/.test(req.message) && /\(This server offers no TLS: untick "Use TLS"/.test(req.message), 'Use TLS on such a server: the driver text, unmangled, and the way out: ' + (req && req.message));
  // ---- Compare against a database read by this importer: what the real server showed (test/mssql.live.engine.js) is also pinned here without a server
  const CMP = require('../compare.js'), norm = CMP.normDef;
  assert.ok(['getdate()', 'GETDATE()', 'sysdatetime()', 'CURRENT_TIMESTAMP'].every(x => norm(x) === norm('current_timestamp')) && norm('getdate()') !== norm('getutcdate()'), 'the server stores CURRENT_TIMESTAMP as (getdate()): the same default');
  const sch = (cols, views = []) => ({ tables: [{ name: 't', columns: cols, pk: [], uniques: [], fks: [], indexes: [] }], views });
  const mk = (type, def) => [{ name: 'c', type, nullable: true, ai: false, ...(def ? { def } : {}) }];
  const typeUnderDefault = CMP.scriptFor(CMP.diffSchemas(sch(mk('numeric(10,2)', '0')), sch(mk('int', '0')), 'sqlserver').items, 'sqlserver');
  assert.ok(typeUnderDefault.manual.length === 1 && /refuses to change the type of t\.c while it has a DEFAULT constraint \(Msg 5074\)/.test(typeUnderDefault.manual[0]) && !/ALTER COLUMN c int/.test(typeUnderDefault.sql.replace(/--[^\n]*/g, '')), 'no ALTER COLUMN the server refuses');
  assert.ok(/ALTER TABLE t ALTER COLUMN c int NULL;/.test(CMP.scriptFor(CMP.diffSchemas(sch(mk('numeric(10,2)')), sch(mk('int')), 'sqlserver').items, 'sqlserver').sql), 'without a default the type change is written');
  const addView = CMP.scriptFor(CMP.diffSchemas(sch(mk('int')), sch(mk('int'), [{ name: 'v', sql: 'SELECT c FROM t' }]), 'sqlserver').items, 'sqlserver').sql;
  assert.ok(/CREATE VIEW v AS\nSELECT c FROM t;\nGO\nCOMMIT;/.test(addView), 'CREATE VIEW is alone in its batch: COMMIT would become part of the view\n' + addView);
  console.log('db mssql importer tests passed');
})().catch(e => { console.error(e); process.exit(1); });
