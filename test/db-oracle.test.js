// run: node test/db-oracle.test.js — the live Oracle importer (db.introspectOracle / db.listSchemasOracle) against a fake oracledb that answers from catalog rows: what it reads, every note it writes, that every statement is a read-only
// catalog query after SET TRANSACTION READ ONLY, and that an error reaches the caller without the password. (Against a real server: test/oracle.live.engine.js.)
const assert = require('assert');
const db = require('../db.js'), { assertNeutralSchema, assertReadOnlySql } = require('./fixtures');

// The importer opens its own connection through oracledb: the fake takes that module's place for this run. `rows` maps a regex of the SQL to the catalog rows; `fail` maps a regex to the error it raises.
const real = require.resolve('oracledb'), PW = 'Sup3r-Secret-pw';
let calls, closed, conns, getFails, serverVersion = '23.26.0.0.0'; // (what the driver reports of the server after connecting: Oracle Database Free 23.26)
const OBJ = 4002;
const install = (rows, fail = []) => {
  calls = []; closed = 0; conns = []; getFails = [];
  const fake = { thin: true, OUT_FORMAT_OBJECT: OBJ,
    getConnection: async p => {
      const f = getFails.shift(); if (f) throw f;
      const conn = { callTimeout: undefined, module: undefined, oracleServerVersionString: serverVersion,
        execute: async (sql, binds, opts) => {
          assertReadOnlySql(sql); calls.push({ sql, binds, max: opts && opts.maxRows });
          if (calls.length === 1) assert.ok(/^SET TRANSACTION READ ONLY$/.test(sql), 'the first statement of the session: ' + sql);
          else assert.ok(/^\s*SELECT\b/.test(sql), 'only SELECTs after it: ' + sql);
          if (calls.length > 1) assert.strictEqual(opts && opts.outFormat, OBJ, 'rows come back as objects: ' + sql);
          for (const k of Object.keys(binds || {})) assert.ok(new RegExp(`:${k}\\b`).test(sql), `bind ${k} is used by the statement (an unused named bind is ORA-01036): ${sql}`);
          for (const k of sql.match(/:\w+/g) || []) assert.ok(binds && k.slice(1) in binds, `${k} has a value`);
          const f = fail.find(([re]) => re.test(sql)); if (f) throw f[1];
          const hit = Object.entries(rows).find(([re]) => new RegExp(re).test(sql));
          const all = hit ? hit[1] : []; return { rows: opts && opts.maxRows ? all.slice(0, opts.maxRows) : all }; // (the driver stops at maxRows)
        },
        close: async () => { closed++; } };
      conns.push(conn); return conn;
    } };
  require.cache[real] = { id: real, filename: real, loaded: true, exports: fake };
};
const cfgOf = o => db.parseConn({ kind: 'oracle', host: 'localhost', port: 1521, user: 'ertest', password: PW, database: 'FREEPDB1', schema: 'ERTEST', ...o });
const read = async (rows, o = {}, fail, opts) => { install(rows, fail); try { return await db.introspectOracle(cfgOf(o), opts); } finally { delete require.cache[real]; } };

// ---- catalog rows
const T = (n, o = {}, owner = 'ERTEST') => ({ OWNER: owner, TABLE_NAME: n, NESTED: 'NO', TEMPORARY: 'N', IOT_TYPE: null, PARTITIONED: 'NO', SECONDARY: 'N', ...o });
const C = (t, n, type, o = {}, owner = 'ERTEST') => ({ OWNER: owner, TABLE_NAME: t, COLUMN_NAME: n, DATA_TYPE: type, DATA_TYPE_OWNER: null, DATA_LENGTH: 22, DATA_PRECISION: null, DATA_SCALE: null, CHAR_LENGTH: 0, CHAR_USED: null, NULLABLE: 'Y', DATA_DEFAULT: null,
  VIRTUAL_COLUMN: 'NO', HIDDEN_COLUMN: 'NO', USER_GENERATED: 'YES', DEFAULT_ON_NULL: 'NO', ...o });
const K = (t, n, type, o = {}, owner = 'ERTEST') => ({ OWNER: owner, CONSTRAINT_NAME: n, CONSTRAINT_TYPE: type, TABLE_NAME: t, R_OWNER: null, R_CONSTRAINT_NAME: null, R_TABLE: null, DELETE_RULE: null, STATUS: 'ENABLED', DEFERRABLE: 'NOT DEFERRABLE', DEFERRED: 'IMMEDIATE', VALIDATED: 'VALIDATED', INDEX_OWNER: null, INDEX_NAME: null, ...o });
const KC = (n, cols, owner = 'ERTEST') => cols.map((c, i) => ({ OWNER: owner, CONSTRAINT_NAME: n, COLUMN_NAME: c, POSITION: i + 1 }));
const CK = (t, n, x, o = {}, owner = 'ERTEST') => ({ OWNER: owner, CONSTRAINT_NAME: n, TABLE_NAME: t, SEARCH_CONDITION: x, STATUS: 'ENABLED', DEFERRABLE: 'NOT DEFERRABLE', DEFERRED: 'IMMEDIATE', VALIDATED: 'VALIDATED', ...o });
const IX = (t, n, o = {}, owner = 'ERTEST') => ({ OWNER: owner, INDEX_NAME: n, TABLE_OWNER: owner, TABLE_NAME: t, INDEX_TYPE: 'NORMAL', UNIQUENESS: 'NONUNIQUE', VISIBILITY: 'VISIBLE', ...o });
const IC = (n, cols, owner = 'ERTEST', desc = []) => cols.map((c, i) => ({ INDEX_OWNER: owner, INDEX_NAME: n, COLUMN_NAME: c, DESCEND: desc.includes(c) ? 'DESC' : 'ASC' }));

const base = (over = {}) => ({
  'CURRENT_SCHEMA': [{ S: 'ERTEST' }],
  'FROM ALL_MVIEWS': [{ OWNER: 'ERTEST', MVIEW_NAME: 'MV' }],
  'FROM ALL_TABLES': [T('BIN$abc==$0'), T('CHILD'), T('IOT_T', { IOT_TYPE: 'IOT' }), T('MV'), T('NEST', { NESTED: 'YES' }), T('ONNULL'), T('Parent Tab'), T('PART', { PARTITIONED: 'YES' }), T('SEC', { SECONDARY: 'Y' }), T('TMP', { TEMPORARY: 'Y' }), T('TRG_TAB')],
  'FROM ALL_TAB_COMMENTS': [{ OWNER: 'ERTEST', TABLE_NAME: 'Parent Tab', COMMENTS: "Parent it's \\ really" }, { OWNER: 'ERTEST', TABLE_NAME: 'IOT_T', COMMENTS: 'left out with its table' }],
  'FROM ALL_COL_COMMENTS': [{ OWNER: 'ERTEST', TABLE_NAME: 'Parent Tab', COLUMN_NAME: 'Alt Key', COMMENTS: 'the alternate key' }],
  'FROM ALL_TAB_IDENTITY_COLS': [{ OWNER: 'ERTEST', TABLE_NAME: 'Parent Tab', COLUMN_NAME: 'Id', GENERATION_TYPE: 'ALWAYS', SEQUENCE_NAME: 'ISEQ$$_1' }, { OWNER: 'ERTEST', TABLE_NAME: 'CHILD', COLUMN_NAME: 'CID', GENERATION_TYPE: 'BY DEFAULT', SEQUENCE_NAME: 'ISEQ$$_2' },
    { OWNER: 'ERTEST', TABLE_NAME: 'ONNULL', COLUMN_NAME: 'ID', GENERATION_TYPE: 'BY DEFAULT', SEQUENCE_NAME: 'ISEQ$$_3' }],
  'FROM ALL_TAB_COLS': [
    C('Parent Tab', 'Id', 'NUMBER', { DATA_PRECISION: 10, DATA_SCALE: 0, NULLABLE: 'N', DATA_DEFAULT: '"ERTEST"."ISEQ$$_1".nextval ' }), C('Parent Tab', 'Alt Key', 'VARCHAR2', { DATA_LENGTH: 40, CHAR_LENGTH: 10, CHAR_USED: 'C', NULLABLE: 'N' }), C('Parent Tab', 'Sub', 'NUMBER', { DATA_PRECISION: 5, DATA_SCALE: 0 }),
    C('CHILD', 'CID', 'NUMBER', { NULLABLE: 'N', DATA_DEFAULT: '"ERTEST"."ISEQ$$_2".nextval' }), C('CHILD', 'A', 'NUMBER', { DATA_PRECISION: 10, DATA_SCALE: 0 }), C('CHILD', 'B', 'NUMBER', { DATA_PRECISION: 10, DATA_SCALE: 0 }), C('CHILD', 'P2', 'VARCHAR2', { DATA_LENGTH: 10, CHAR_LENGTH: 10, CHAR_USED: 'B' }), C('CHILD', 'P3', 'NUMBER', { DATA_PRECISION: 5, DATA_SCALE: 0 }),
    C('CHILD', 'V1', 'NUMBER', { VIRTUAL_COLUMN: 'YES', DATA_DEFAULT: '"CID"*2' }), C('CHILD', 'D1', 'NUMBER', { DATA_PRECISION: 3, DATA_SCALE: 0, NULLABLE: 'N', DATA_DEFAULT: '5\n' }), C('CHILD', 'TS', 'TIMESTAMP(3) WITH TIME ZONE', { DATA_DEFAULT: 'SYSTIMESTAMP ' }),
    C('CHILD', 'IV', 'INTERVAL DAY(2) TO SECOND(3)'), C('CHILD', 'F', 'FLOAT', { DATA_PRECISION: 63 }), C('CHILD', 'F2', 'FLOAT', { DATA_PRECISION: 126 }), C('CHILD', 'NN', 'NVARCHAR2', { DATA_LENGTH: 40, CHAR_LENGTH: 20, CHAR_USED: 'C' }), C('CHILD', 'R', 'RAW', { DATA_LENGTH: 16 }),
    C('CHILD', 'N2', 'NUMBER', { DATA_SCALE: 2 }), C('CHILD', 'N3', 'NUMBER', { DATA_SCALE: 0 }), C('CHILD', 'S', 'VARCHAR2', { DATA_LENGTH: 30, CHAR_LENGTH: 30, CHAR_USED: 'B', DATA_DEFAULT: "'it''s'" }), C('CHILD', 'SQ', 'NUMBER', { DATA_DEFAULT: '"ERTEST"."SEQ_ONE"."NEXTVAL"' }),
    C('CHILD', 'NL', 'NUMBER', { DATA_DEFAULT: 'NULL ' }), C('CHILD', 'PID', 'NUMBER', { DATA_PRECISION: 10, DATA_SCALE: 0 }), C('CHILD', 'UT', 'T_ADDR', { DATA_TYPE_OWNER: 'ERTEST' }), C('CHILD', 'X', 'XMLTYPE', { DATA_TYPE_OWNER: 'SYS' }),
    C('CHILD', 'SYS_NC00099$', 'NUMBER', { HIDDEN_COLUMN: 'YES', USER_GENERATED: 'NO' }), C('CHILD', 'INV', 'NUMBER', { HIDDEN_COLUMN: 'YES', USER_GENERATED: 'YES' }),
    C('ONNULL', 'ID', 'NUMBER', { NULLABLE: 'N', DEFAULT_ON_NULL: 'YES', DATA_DEFAULT: '"ERTEST"."ISEQ$$_3".nextval' }), C('ONNULL', 'DN', 'NUMBER', { NULLABLE: 'N', DEFAULT_ON_NULL: 'YES', DATA_DEFAULT: '7' }),
    C('TRG_TAB', 'ID', 'NUMBER', { NULLABLE: 'N' }), C('TRG_TAB', 'LABEL', 'VARCHAR2', { DATA_LENGTH: 20, CHAR_LENGTH: 20, CHAR_USED: 'B' }),
    C('IOT_T', 'ID', 'NUMBER'), C('XVIEW', 'COL', 'NUMBER')], // (the last two: a column of a table that is left out, and of a view)
  'FROM ALL_CONS_COLUMNS': [...KC('PK Parent', ['Id']), ...KC('UQ Alt', ['Alt Key']), ...KC('UQ Pair', ['Alt Key', 'Sub']), ...KC('SYS_C1', ['CID']), ...KC('F_CASCADE', ['A']), ...KC('F_SETNULL', ['B']), ...KC('F_COMP', ['P2', 'P3']), ...KC('F_NOACT', ['PID']), ...KC('SYS_C2', ['ID']),
    ...KC('PK_TRG', ['ID']), ...KC('CK_POS', ['D1']), ...KC('F_GONE', ['A']), ...KC('F_OTHER', ['A']), ...KC('UQ_SYS', ['SYS_NC00099$'])],
  'R_CONSTRAINT_NAME': [
    K('Parent Tab', 'PK Parent', 'P', { INDEX_NAME: 'PK Parent' }), K('Parent Tab', 'UQ Alt', 'U', { INDEX_NAME: 'UQ Alt' }), K('Parent Tab', 'UQ Pair', 'U', { INDEX_NAME: 'UQ Pair', DEFERRABLE: 'DEFERRABLE', DEFERRED: 'DEFERRED' }),
    K('CHILD', 'SYS_C1', 'P', { INDEX_NAME: 'SYS_C1' }), K('CHILD', 'F_CASCADE', 'R', { R_OWNER: 'ERTEST', R_CONSTRAINT_NAME: 'PK Parent', R_TABLE: 'Parent Tab', DELETE_RULE: 'CASCADE' }),
    K('CHILD', 'F_SETNULL', 'R', { R_OWNER: 'ERTEST', R_CONSTRAINT_NAME: 'PK Parent', R_TABLE: 'Parent Tab', DELETE_RULE: 'SET NULL' }),
    K('CHILD', 'F_COMP', 'R', { R_OWNER: 'ERTEST', R_CONSTRAINT_NAME: 'UQ Pair', R_TABLE: 'Parent Tab', DELETE_RULE: 'NO ACTION', DEFERRABLE: 'DEFERRABLE', DEFERRED: 'DEFERRED', STATUS: 'DISABLED', VALIDATED: 'NOT VALIDATED' }),
    K('CHILD', 'F_NOACT', 'R', { R_OWNER: 'ERTEST', R_CONSTRAINT_NAME: 'PK Parent', R_TABLE: 'Parent Tab', DELETE_RULE: 'NO ACTION' }), K('CHILD', 'F_GONE', 'R', { R_OWNER: 'ERTEST', R_CONSTRAINT_NAME: 'PK_X', R_TABLE: 'PART', DELETE_RULE: 'NO ACTION' }),
    K('CHILD', 'F_OTHER', 'R', { R_OWNER: 'HR', R_CONSTRAINT_NAME: 'PK_E', R_TABLE: 'EMP', DELETE_RULE: 'NO ACTION' }), K('CHILD', 'UQ_SYS', 'U'),
    K('ONNULL', 'SYS_C2', 'P', { INDEX_NAME: 'SYS_C2' }), K('TRG_TAB', 'PK_TRG', 'P', { INDEX_NAME: 'PK_TRG' }), K('XVIEW', 'PK_XV', 'P'), K('IOT_T', 'PK_IOT', 'P', { INDEX_NAME: 'PK_IOT' })],
  "CONSTRAINT_TYPE = 'C'": [CK('CHILD', 'SYS_C9', '"D1" IS NOT NULL'), CK('CHILD', 'CK_POS', 'd1 > 0 AND  d1 <   1000'), CK('CHILD', 'CK_OFF', "p2 IN ('x','Y')", { STATUS: 'DISABLED', VALIDATED: 'NOT VALIDATED', DEFERRABLE: 'DEFERRABLE', DEFERRED: 'IMMEDIATE' }), CK('CHILD', 'SYS_C10', 'a>0'), CK('XVIEW', 'CK_V', 'col > 0'), CK('CHILD', 'CK_EMPTY', null)],
  'FROM ALL_INDEXES': [
    IX('CHILD', 'IX_AB'), IX('CHILD', 'IX_U', { UNIQUENESS: 'UNIQUE' }), IX('CHILD', 'IX_FN', { INDEX_TYPE: 'FUNCTION-BASED NORMAL' }), IX('CHILD', 'IX_DESC', { INDEX_TYPE: 'FUNCTION-BASED NORMAL' }), IX('CHILD', 'IX_DESC2'), IX('CHILD', 'IX_BM', { INDEX_TYPE: 'BITMAP' }),
    IX('CHILD', 'IX_REV', { INDEX_TYPE: 'NORMAL/REV' }), IX('CHILD', 'IX_INV', { VISIBILITY: 'INVISIBLE' }), IX('CHILD', 'IX_SYSCOL'), IX('CHILD', 'SYS_IL0000012345C00005$$', { INDEX_TYPE: 'LOB' }), IX('CHILD', 'BIN$gone==$0'), IX('IOT_T', 'IX_ON_IOT'), IX('TRG_TAB', 'PK_TRG', { UNIQUENESS: 'UNIQUE' }),
    IX('CHILD', 'SYS_C1', { UNIQUENESS: 'UNIQUE' })],
  'FROM ALL_IND_COLUMNS': [...IC('IX_AB', ['A', 'B']), ...IC('IX_U', ['PID']), ...IC('IX_FN', ['SYS_NC00099$']), ...IC('IX_DESC', ['B']), ...IC('IX_DESC2', ['A'], 'ERTEST', ['A']), ...IC('IX_BM', ['P3']), ...IC('IX_REV', ['P3']), ...IC('IX_INV', ['D1']), ...IC('IX_SYSCOL', ['SYS_NC00007$'])],
  'FROM ALL_IND_EXPRESSIONS': [{ INDEX_OWNER: 'ERTEST', INDEX_NAME: 'IX_FN', COLUMN_EXPRESSION: 'UPPER("P2")' }, { INDEX_OWNER: 'ERTEST', INDEX_NAME: 'IX_DESC', COLUMN_EXPRESSION: '"B"' }],
  'FROM ALL_VIEWS': [{ OWNER: 'ERTEST', VIEW_NAME: 'Odd View', TEXT: 'SELECT "Id", "Alt Key" FROM "Parent Tab" WHERE "Id" > 1\n' }, { OWNER: 'ERTEST', VIEW_NAME: 'V2', TEXT: 'SELECT "Id" FROM "Odd View" JOIN ALLUSERS.OTHER ON 1=1' }, { OWNER: 'ERTEST', VIEW_NAME: 'V_EMPTY', TEXT: null }],
  'FROM ALL_DEPENDENCIES': [{ OWNER: 'ERTEST', NAME: 'Odd View', REFERENCED_OWNER: 'ERTEST', REFERENCED_NAME: 'Parent Tab' }, { OWNER: 'ERTEST', NAME: 'Odd View', REFERENCED_OWNER: 'ERTEST', REFERENCED_NAME: 'Parent Tab' }, { OWNER: 'ERTEST', NAME: 'V2', REFERENCED_OWNER: 'ERTEST', REFERENCED_NAME: 'Odd View' },
    { OWNER: 'ERTEST', NAME: 'V2', REFERENCED_OWNER: 'ALLUSERS', REFERENCED_NAME: 'OTHER' }],
  'FROM ALL_SEQUENCES': [{ SEQUENCE_OWNER: 'ERTEST', SEQUENCE_NAME: 'ISEQ$$_1' }, { SEQUENCE_OWNER: 'ERTEST', SEQUENCE_NAME: 'ISEQ$$_2' }, { SEQUENCE_OWNER: 'ERTEST', SEQUENCE_NAME: 'ISEQ$$_3' }, { SEQUENCE_OWNER: 'ERTEST', SEQUENCE_NAME: 'SEQ_ONE' }],
  'FROM ALL_TRIGGERS': [{ OWNER: 'ERTEST', TRIGGER_NAME: 'TRG_TAB_BI', TRIGGER_TYPE: 'BEFORE EACH ROW', TRIGGERING_EVENT: 'INSERT OR UPDATE ', TABLE_OWNER: 'ERTEST', TABLE_NAME: 'TRG_TAB' }, { OWNER: 'ERTEST', TRIGGER_NAME: 'LOGON_T', TRIGGER_TYPE: 'AFTER EVENT', TRIGGERING_EVENT: 'LOGON ', TABLE_OWNER: null, TABLE_NAME: null }],
  ...over,
});

(async () => {
  // ---- everything at once: names, types, identity, defaults, keys and their actions, comments, views; and every note
  const r = await read(base()), S = r.schema, tab = n => S.tables.find(t => t.name === n), col = (t, n) => tab(t).columns.find(c => c.name === n);
  assertNeutralSchema(S);
  assert.deepStrictEqual(S.tables.map(t => t.name), ['CHILD', 'ONNULL', 'Parent Tab', 'TRG_TAB'], 'ordinary tables only, quoted names exactly as the catalog has them');
  assert.deepStrictEqual(S.has, { names: true, comments: true, checks: true });
  const P = tab('Parent Tab');
  assert.deepStrictEqual(P.columns.map(c => [c.name, c.type, c.nullable, c.ai, c.def, c.comment]), [['Id', 'NUMBER(10,0)', false, true, undefined, undefined], ['Alt Key', 'VARCHAR2(10 CHAR)', false, false, undefined, 'the alternate key'], ['Sub', 'NUMBER(5,0)', true, false, undefined, undefined]], 'identity ALWAYS is ai and its sequence default is not a default; CHAR semantics are written out');
  assert.deepStrictEqual([P.pk, P.pkName, P.uniques, P.comment], [['Id'], 'PK Parent', [{ name: 'UQ Alt', cols: ['Alt Key'] }, { name: 'UQ Pair', cols: ['Alt Key', 'Sub'] }], "Parent it's \\ really"]);
  assert.deepStrictEqual(P.indexes, [], 'the indexes behind the primary and unique keys are not facts of their own');
  const ty = n => col('CHILD', n).type;
  assert.deepStrictEqual(['TS', 'IV', 'F', 'F2', 'NN', 'R', 'N2', 'N3', 'P2', 'S', 'UT', 'X', 'V1'].map(ty), ['TIMESTAMP(3) WITH TIME ZONE', 'INTERVAL DAY(2) TO SECOND(3)', 'FLOAT(63)', 'FLOAT', 'NVARCHAR2(20)', 'RAW(16)', 'NUMBER(*,2)', 'NUMBER(*,0)', 'VARCHAR2(10)', 'VARCHAR2(30)', 'ERTEST.T_ADDR', 'XMLTYPE', 'NUMBER']);
  assert.deepStrictEqual(['D1', 'TS', 'S', 'SQ', 'NL', 'V1', 'CID', 'A'].map(n => col('CHILD', n).def), ['5', 'SYSTIMESTAMP', "'it''s'", '"ERTEST"."SEQ_ONE"."NEXTVAL"', undefined, undefined, undefined, undefined], 'defaults as text, trimmed; DEFAULT NULL is none; a generated or identity column has none');
  assert.deepStrictEqual(tab('CHILD').columns.map(c => c.name).filter(n => /SYS_NC|INV/.test(n)), ['INV'], 'the system column behind a function-based index is not a column; an invisible column is');
  assert.ok(col('CHILD', 'CID').ai === false && col('ONNULL', 'ID').ai === false, 'BY DEFAULT identity is not an identity column here'); assert.strictEqual(col('ONNULL', 'DN').def, '7');
  assert.deepStrictEqual(tab('CHILD').fks.map(f => [f.name, f.cols, f.refTable, f.refCols, f.onDelete, f.onUpdate, f.refSchema]), [
    ['F_CASCADE', ['A'], 'Parent Tab', ['Id'], 'CASCADE', undefined, undefined], ['F_SETNULL', ['B'], 'Parent Tab', ['Id'], 'SET NULL', undefined, undefined], ['F_COMP', ['P2', 'P3'], 'Parent Tab', ['Alt Key', 'Sub'], undefined, undefined, undefined],
    ['F_NOACT', ['PID'], 'Parent Tab', ['Id'], undefined, undefined, undefined]]);
  assert.ok(tab('CHILD').fks.every(f => !('onUpdate' in f)), 'Oracle has no ON UPDATE');
  assert.deepStrictEqual([tab('CHILD').pk, tab('CHILD').checks], [['CID'], [{ name: 'CK_POS', x: 'd1 > 0 AND  d1 <   1000' }, { name: 'CK_OFF', x: "p2 IN ('x','Y')" }, { name: 'SYS_C10', x: 'a>0' }]], 'the system IS NOT NULL checks are the column flags; CHECK text is kept exactly');
  assert.deepStrictEqual(tab('CHILD').indexes, [{ name: 'IX_AB', cols: ['A', 'B'], unique: false }, { name: 'IX_U', cols: ['PID'], unique: true }, { name: 'IX_INV', cols: ['D1'], unique: false }], 'plain indexes only; LOB, recycle-bin, IOT-owned and constraint-backing indexes are not');
  assert.deepStrictEqual(tab('CHILD').unread.filter(u => u.index).map(u => u.index), ['IX_FN', 'IX_DESC', 'IX_DESC2', 'IX_BM', 'IX_REV', 'IX_SYSCOL'], 'an index the importer skips is named, so a script cannot create another of that name');
  assert.deepStrictEqual(tab('TRG_TAB').unread, [{ text: 'trigger TRG_TAB_BI (BEFORE EACH ROW INSERT OR UPDATE)' }]);
  assert.deepStrictEqual(S.views, [{ name: 'Odd View', sql: 'SELECT "Id", "Alt Key" FROM "Parent Tab" WHERE "Id" > 1', deps: ['Parent Tab'] }, { name: 'V2', sql: 'SELECT "Id" FROM "Odd View" JOIN ALLUSERS.OTHER ON 1=1', deps: ['Odd View'] }], 'what a view reads is the dependency catalog (once each, and only what is imported); an unreadable view is skipped');
  assert.deepStrictEqual(r.warnings, [
    '1 recycle-bin table(s) not imported.', '1 materialized view(s) not imported.', '1 nested table(s) not imported.', '1 temporary table(s) not imported.', '1 index-organized table(s) not imported.', '1 partitioned table(s) not imported.', '1 table(s) holding a domain index (Oracle Text and the like) not imported.',
    'Column CHILD.CID: GENERATED BY DEFAULT AS IDENTITY not imported as such (imported as a plain column).', 'Generated column CHILD.V1: imported as a plain column.', 'Invisible column CHILD.INV: imported as a visible column.',
    'Column ONNULL.ID: GENERATED BY DEFAULT ON NULL AS IDENTITY not imported as such (imported as a plain column).', 'Column ONNULL.DN: DEFAULT ON NULL not imported (imported as a plain default).',
    'Unique constraint UQ Pair on Parent Tab: DEFERRABLE INITIALLY DEFERRED not imported.',
    'Foreign key F_COMP on CHILD: DEFERRABLE INITIALLY DEFERRED DISABLE NOVALIDATE not imported (the relationship is imported as an enforced, immediate key).',
    'Foreign key F_GONE on CHILD(A) references ERTEST.PART, which is not imported; skipped.', 'Foreign key F_OTHER on CHILD(A) references HR.EMP, which is not in this schema; skipped. Select both schemas on the first page to keep it.', 'Unique constraint UQ_SYS on CHILD: it uses a column that is not imported; skipped.',
    'CHECK constraint CK_OFF on CHILD: DEFERRABLE DISABLE NOVALIDATE not imported.',
    'Index IX_FN on CHILD (function-based) is not imported.', 'Index IX_DESC on CHILD (descending) is not imported.', 'Index IX_DESC2 on CHILD (descending) is not imported.', 'Index IX_BM on CHILD (bitmap) is not imported.', 'Index IX_REV on CHILD (normal/rev) is not imported.',
    'Index IX_INV on CHILD: INVISIBLE not imported.', 'Index IX_SYSCOL on CHILD (it uses a column that is not imported) is not imported.', 'View V_EMPTY: its text could not be read; skipped.',
    "1 sequence(s) (not an identity column's own; a default that reads one is kept as text) not imported.", '2 trigger(s) (a value a trigger assigns is not a default) not imported.'], r.warnings.join('\n'));

  // ---- the session: SET TRANSACTION READ ONLY first, bound owner, closed, a call timeout and a module name for the DBA
  assert.strictEqual(calls[0].sql, 'SET TRANSACTION READ ONLY'); assert.ok(calls.length > 15 && calls.slice(1).every(c => /\bALL_\w+|DUAL/.test(c.sql)), 'catalog queries only');
  assert.ok(calls.slice(1).every(c => !/CURRENT_SCHEMA/.test(c.sql) ? c.binds.s0 === 'ERTEST' : true) && closed === 1 && conns[0].callTimeout === 30000 && conns[0].module === 'archos-datalabs');
  assert.ok(calls.every(c => !/\b(DATA_DEFAULT|SEARCH_CONDITION|TEXT|COLUMN_EXPRESSION)\b\s*(=|IN|LIKE)|WHERE[^;]*\b(DATA_DEFAULT|SEARCH_CONDITION)\b/.test(c.sql)), 'LONG columns are never used in a WHERE');

  // ---- the schema: from the session when none is given; a name with a different case is a different schema
  let x = await read(base(), { schema: undefined }); assert.ok(calls.some(c => /CURRENT_SCHEMA/.test(c.sql)) && calls.find(c => /FROM ALL_TABLES/.test(c.sql)).binds.s0 === 'ERTEST'); assert.strictEqual(x.schema.tables.length, 4);
  x = await read({}, { schema: 'ertest' }); assert.deepStrictEqual(x.warnings, ['No tables found in schema "ertest" (a login sees only the objects it has privileges on; names are case-sensitive and an unquoted one is stored in upper case).']);
  x = await read({}); assert.deepStrictEqual(x.warnings, ['No tables found in schema "ERTEST" (a login sees only the objects it has privileges on).'], 'no case hint for an upper-case name');

  // ---- several schemas in one run: owners kept, a key between them has refSchema, the same name in two schemas stays apart; a key into a schema that was not selected is named and skipped
  const two = await read({
    'FROM ALL_MVIEWS': [], 'FROM ALL_TABLES': [T('P', {}, 'A'), T('C', {}, 'A'), T('P', {}, 'B'), T('C2', {}, 'B')],
    'FROM ALL_TAB_COLS': [C('P', 'ID', 'NUMBER', { NULLABLE: 'N' }, 'A'), C('C', 'PID', 'NUMBER', {}, 'A'), C('C', 'QID', 'NUMBER', {}, 'A'), C('P', 'ID', 'NUMBER', { NULLABLE: 'N' }, 'B'), C('C2', 'ID', 'NUMBER', {}, 'B'), C('C2', 'AID', 'NUMBER', {}, 'B')],
    'FROM ALL_CONS_COLUMNS': [...KC('PK_A', ['ID'], 'A'), ...KC('PK_B', ['ID'], 'B'), ...KC('FK_AB', ['PID'], 'A'), ...KC('FK_BA', ['AID'], 'B'), ...KC('FK_OUT', ['QID'], 'A')],
    'R_CONSTRAINT_NAME': [K('P', 'PK_A', 'P', {}, 'A'), K('P', 'PK_B', 'P', {}, 'B'), K('C', 'FK_AB', 'R', { R_OWNER: 'B', R_CONSTRAINT_NAME: 'PK_B', R_TABLE: 'P', DELETE_RULE: 'CASCADE' }, 'A'), K('C2', 'FK_BA', 'R', { R_OWNER: 'A', R_CONSTRAINT_NAME: 'PK_A', R_TABLE: 'P' }, 'B'),
      K('C', 'FK_OUT', 'R', { R_OWNER: 'Z', R_CONSTRAINT_NAME: 'PK_Z', R_TABLE: 'ZT' }, 'A')],
    'FROM ALL_VIEWS': [{ OWNER: 'A', VIEW_NAME: 'V', TEXT: 'SELECT * FROM B.P' }], 'FROM ALL_DEPENDENCIES': [{ OWNER: 'A', NAME: 'V', REFERENCED_OWNER: 'B', REFERENCED_NAME: 'P' }],
  }, {}, undefined, { schemas: ['A', 'B'] });
  assertNeutralSchema(two.schema);
  assert.deepStrictEqual(two.schema.tables.map(t => `${t.schema}.${t.name}`), ['A.P', 'A.C', 'B.P', 'B.C2']);
  assert.deepStrictEqual(two.schema.tables.map(t => t.fks.map(f => [f.refSchema, f.refTable, f.onDelete])), [[], [['B', 'P', 'CASCADE']], [], [['A', 'P', undefined]]]);
  assert.deepStrictEqual(two.schema.views, [{ name: 'V', schema: 'A', sql: 'SELECT * FROM B.P', deps: ['B.P'] }]);
  assert.deepStrictEqual(two.warnings, ['Foreign key FK_OUT on A.C(QID) references Z.ZT, which is not in the selected schemas; skipped.']);
  assert.deepStrictEqual([calls[1].binds, calls[1].sql.includes('IN (:s0, :s1)')], [{ s0: 'A', s1: 'B' }, true], 'one query per catalog view for all the schemas');
  x = await read({ ...base(), 'FROM ALL_TABLES': [T('X')] }, { schemas: ['ERTEST', 'HR'] }); assert.strictEqual(x.schema.tables[0].schema, 'ERTEST', 'the schemas of the connection settings are used too');
  x = await read({ 'FROM ALL_TABLES': [T('C')], 'FROM ALL_TAB_COLS': [C('C', 'Q', 'NUMBER')], 'FROM ALL_CONS_COLUMNS': KC('FK', ['Q']), 'R_CONSTRAINT_NAME': [K('C', 'FK', 'R', { R_OWNER: 'HR', R_CONSTRAINT_NAME: 'PK', R_TABLE: 'EMP' })] });
  assert.deepStrictEqual(x.warnings, ['Foreign key FK on C(Q) references HR.EMP, which is not in this schema; skipped. Select both schemas on the first page to keep it.']);

  // ---- a connection without TLS from a remote host (the listener closes the socket in the handshake: an attacker can do that too): the connection STOPS; plain only with "No encryption" ticked, and the notice leads
  const NO_TCPS = () => Object.assign(new Error('NJS-506: connection to host db.example.com port 1521 encountered TLS handshake failure.\nClient network socket disconnected before secure TLS connection was established'), { code: 'NJS-506' });
  install(base({ 'FROM ALL_TABLES': [T('X')] })); const real2 = require.cache[real].exports.getConnection; let strings = [];
  require.cache[real].exports.getConnection = async p => { strings.push(p.connectString); if (/^tcps:/.test(p.connectString)) throw NO_TCPS(); return real2(p); };
  await assert.rejects(db.introspectOracle(cfgOf({ host: 'db.example.com' })), e => e.message === 'The server db.example.com does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)'); assert.deepStrictEqual(strings, ['tcps://db.example.com:1521/FREEPDB1'], 'no plain connect string was ever used');
  strings = []; x = await db.introspectOracle(cfgOf({ host: 'db.example.com', plain: true })); delete require.cache[real];
  assert.deepStrictEqual(strings, ['db.example.com:1521/FREEPDB1']); assert.strictEqual(x.warnings[0], db.plainWarning(cfgOf({ host: 'db.example.com', plain: true })), 'the plain-connection warning leads'); assert.ok(/not encrypted/.test(x.warnings[0]));

  // ---- the server's version (the driver knows it from the connect, no round trip): 23ai (the one that ran) says nothing; 21c, 19c, 12.1, 11g, 10g and a version that is not a number get ONE note at the top (db.js VERIFIED), above the plain-connection warning
  const VER = 'Oracle Database 23ai (Free 23.26)', note = v => `Server Oracle ${v} was not verified (verified: ${VER}): the import may be incomplete.`;
  const withVersion = async (v, o) => { serverVersion = v; try { return (await read(base(), o)).warnings; } finally { serverVersion = '23.26.0.0.0'; } };
  const quietWarnings = await withVersion('23.26.0.0.0');
  for (const v of ['23.26.0.0.0', '23.26.4.0.0', '23.4.0.24.05']) assert.deepStrictEqual(await withVersion(v), quietWarnings, v + ': verified');
  for (const v of ['21.3.0.0.0', '19.0.0.0.0', '12.2.0.1.0', '12.1.0.2.0', '11.2.0.4.0', '12.0.0.0.0', '10.2.0.5.0', 'unknown']) assert.deepStrictEqual(await withVersion(v), [note(v), ...quietWarnings], v + ': one note, at the top, the rest unchanged');
  serverVersion = '11.2.0.4.0'; x = await read(base({ 'FROM ALL_TABLES': [T('X')] }), { host: 'db.example.com', plain: true }); serverVersion = '23.26.0.0.0';
  assert.deepStrictEqual(x.warnings.slice(0, 2), [note('11.2.0.4.0'), db.plainWarning(cfgOf({ host: 'db.example.com', plain: true }))], 'an old server on a plain connection: the version note first, then the plain warning');

  // ---- the schemas a login can choose from (-> {schemas, warnings}: the plain-connection notice is never lost)
  install({ 'FROM ALL_USERS': [{ USERNAME: 'ERTEST' }, { USERNAME: 'HR' }] }); assert.deepStrictEqual(await db.listSchemasOracle(cfgOf({})), { schemas: ['ERTEST', 'HR'], warnings: [] }); delete require.cache[real];
  assert.ok(/^SET TRANSACTION READ ONLY$/.test(calls[0].sql) && /ORACLE_MAINTAINED = 'N'/.test(calls[1].sql) && closed === 1);
  install({ 'FROM ALL_USERS': [{ USERNAME: 'ERTEST' }] }); assert.deepStrictEqual(await db.listSchemasOracle(cfgOf({ host: 'db.example.com', plain: true })), { schemas: ['ERTEST'], warnings: [db.plainWarning(cfgOf({ host: 'db.example.com', plain: true }))] }); delete require.cache[real];
  // an error on a plain connection (a catalog query, the schema list, a wrong password) carries the notice; on a local or encrypted one it adds nothing
  const NOTE = `(${db.plainWarning(cfgOf({ host: 'db.example.com', plain: true }))})`, eq = orac => Object.assign(new Error('ORA-00942: table or view does not exist'), { code: 'ORA-00942' });
  await assert.rejects(read(base(), { host: 'db.example.com', plain: true }, [[/FROM ALL_TAB_COLS/, eq()]]), e => e.message.endsWith(NOTE) && /^ORA-00942/.test(e.message), 'a catalog query');
  install({}, [[/FROM ALL_USERS/, eq()]]); await assert.rejects(db.listSchemasOracle(cfgOf({ host: 'db.example.com', plain: true })), e => e.message.endsWith(NOTE), 'the schema list'); delete require.cache[real];
  install({}); getFails.push(Object.assign(new Error('ORA-01017: invalid credential'), { code: 'ORA-01017' })); await assert.rejects(db.introspectOracle(cfgOf({ host: 'db.example.com', plain: true })), e => /^ORA-01017/.test(e.message) && e.message.endsWith(NOTE), 'a wrong password'); delete require.cache[real];
  await assert.rejects(read(base(), {}, [[/FROM ALL_TAB_COLS/, eq()]]), e => e.message === 'ORA-00942: table or view does not exist', 'a local connection: nothing added');
  // S3: oracledb is asked for maxRows = cap + 1 (its own default is unlimited), a result past the cap is an error naming it, and a run reads at most db.LIMITS.tables tables
  const keep = { ...db.LIMITS };
  try {
    await read(base()); assert.ok(calls.length > 5 && calls.slice(1).every(c => c.max === db.LIMITS.rows + 1), 'every catalog query is asked for at most cap + 1 rows');
    db.LIMITS.rows = 3; const flood = ['A', 'B', 'C', 'D'].map(n => T(n));
    await assert.rejects(read({ 'FROM ALL_TABLES': flood }), e => /^A catalog query returned more than 3 rows: this import reads at most that many per query\. Select fewer schemas/.test(e.message) && closed === 1, 'rows cap'); assert.strictEqual(calls[1].max, 4);
    assert.strictEqual((await read({ 'FROM ALL_TABLES': flood.slice(0, 3) })).schema.tables.length, 3, 'a result of exactly the cap is read');
    db.LIMITS.rows = keep.rows; db.LIMITS.tables = 3;
    await assert.rejects(read({ 'FROM ALL_TABLES': flood }), e => e.message === 'The selected schemas hold more than 3 tables: this import reads at most that many per run. Select fewer schemas and import in parts.', 'tables cap');
    assert.strictEqual((await read({ 'FROM ALL_TABLES': flood.slice(0, 3) })).schema.tables.length, 3, 'a database of exactly the cap is read');
  } finally { Object.assign(db.LIMITS, keep); }

  // ---- errors reach the caller, the connection is closed, and the password is never in one
  const orac = (code, msg) => Object.assign(new Error(msg), { code, errorNum: Number(code.slice(4)) });
  for (const [what, re] of [['the first statement', /^SET TRANSACTION/], ['the table list', /FROM ALL_TABLES/], ['the columns (a privilege problem)', /FROM ALL_TAB_COLS/], ['the constraints', /R_CONSTRAINT_NAME/], ['the views', /FROM ALL_VIEWS/], ['the triggers (the last query)', /FROM ALL_TRIGGERS/]]) {
    const e = orac('ORA-00942', `ORA-00942: table or view does not exist (login ${PW})`);
    await assert.rejects(read(base(), {}, [[re, e]]), err => err === e && !err.message.includes(PW) && !String(err.stack).includes(PW) && /ORA-00942/.test(err.message), `${what}: the error itself, without the password`); assert.strictEqual(closed, 1, `${what}: the connection is closed`);
    if (/SET/.test(re.source)) assert.strictEqual(calls.length, 1, 'nothing runs after a refused SET TRANSACTION READ ONLY');
  }
  install({}); getFails.push(Object.assign(new Error(`ORA-01017: invalid credential for ${PW}`), { code: 'ORA-01017' })); await assert.rejects(db.introspectOracle(cfgOf({})), err => !err.message.includes(PW) && /ORA-01017/.test(err.message)); delete require.cache[real];
  const nested = Object.assign(new Error('outer'), { cause: new Error(`inner ${PW}`) }); await assert.rejects(read(base(), {}, [[/FROM ALL_TAB_COLS/, nested]]), err => !JSON.stringify([err.message, err.cause.message, err.stack]).includes(PW), 'a cause is cleaned too');
  install({}, [[/FROM ALL_USERS/, orac('ORA-01031', `ORA-01031: insufficient privileges ${PW}`)]]); await assert.rejects(db.listSchemasOracle(cfgOf({})), err => /ORA-01031/.test(err.message) && !err.message.includes(PW)); assert.strictEqual(closed, 1); delete require.cache[real];
  console.log('db oracle importer tests passed');
})().catch(e => { console.error(e); process.exit(1); });
