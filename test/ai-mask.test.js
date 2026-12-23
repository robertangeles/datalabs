const assert = require('node:assert/strict');
const { test } = require('node:test');
const { maskCode } = require('../ai-mask');

function masked(text, dialect, expected, hidden) {
  const result = maskCode(text, dialect);
  assert.equal(result, expected);
  for (const marker of hidden) assert.ok(!result.includes(marker));
}

test('masks CHECK and DEFAULT even for short enum literals', () => {
  masked("CHECK (status IN ('A','B') /*check-marker*/ AND id >= -1.25e+3) DEFAULT /*default-marker*/ 'A'",
    'postgres', "CHECK (status IN ('<lit1>','<lit2>') /*<cmt1>*/ AND id >= -1.25e+3) DEFAULT /*<cmt2>*/ '<lit3>'",
    ["'A'", "'B'", 'check-marker', 'default-marker']);
});

test('routine literals and comments leave no synthetic markers', () => {
  masked("SELECT 'synthetic.person@example.test', 'hunter2-synthetic'; -- note ZZ\r\nSELECT 42; -- eof-marker",
    'postgres', "SELECT '<lit1>', '<lit2>'; /*<cmt1>*/\r\nSELECT 42; /*<cmt2>*/",
    ['synthetic.person@example.test', 'hunter2-synthetic', 'note ZZ', 'eof-marker']);
});

test('copies quoted identifiers and handles doubled single quotes', () => {
  masked(`SELECT "Email--'""Name", 'secret''part', '', 0.42 FROM item_01`, 'postgres',
    `SELECT "Email--'""Name", '<lit1>', '<lit2>', 0.42 FROM item_01`, ['secret', 'part']);
});

test('refuses unfinished tokens with a generic error', () => {
  const message = { message: 'Cannot safely mask SQL text' };
  for (const text of ["SELECT 'private-marker", 'SELECT "private-marker', 'SELECT 1 /*private-marker']) {
    assert.throws(() => maskCode(text, 'postgres'), message);
  }
  assert.throws(() => maskCode('SELECT 1', 'not-sql'), message);
  assert.throws(() => maskCode(null, 'postgres'), message);
});

const dialectCases = [
  ['postgres', String.raw`SELECT name$part$tail, $1, $tag9$pg-marker ' -- /* $tag9$, $$plain-marker$$, E'escape\'marker', U&'unicode-marker'; /* outer-marker /* inner-marker */ tail-marker */`,
    'SELECT name$part$tail, $1, \'<lit1>\', \'<lit2>\', \'<lit3>\', \'<lit4>\'; /*<cmt1>*/',
    ['pg-marker', 'plain-marker', 'escape', 'unicode-marker', 'outer-marker', 'inner-marker', 'tail-marker']],
  ['mysql', "SELECT `A#B``--'`, 9--1, _utf8mb4'charset-marker', X'CAFE' #hash-marker\n-- line-marker\n/*! comment-marker */",
    "SELECT `A#B``--'`, 9--1, '<lit1>', '<lit2>' /*<cmt1>*/\n/*<cmt2>*/\n/*<cmt3>*/",
    ['charset-marker', 'CAFE', 'hash-marker', 'line-marker', 'comment-marker']],
  ['sqlserver', "SELECT [A]]--'], #staging, 0x123, n'unicode-marker' /* outer-marker /* inner-marker */ tail-marker */",
    "SELECT [A]]--'], #staging, 0x123, '<lit1>' /*<cmt1>*/",
    ['unicode-marker', 'outer-marker', 'inner-marker', 'tail-marker']],
  ['oracle', "SELECT t#v, Q'[first-marker' /*]', nq'{second-marker}', q'(third-marker)', q'<fourth-marker>', q'!fifth-marker!', N'nchar-marker' FROM dual",
    "SELECT t#v, '<lit1>', '<lit2>', '<lit3>', '<lit4>', '<lit5>', '<lit6>' FROM dual",
    ['first-marker', 'second-marker', 'third-marker', 'fourth-marker', 'fifth-marker', 'nchar-marker']],
  ['db2', `VALUES "Item--'", GX'CAFE', G'graphic-marker', 2.0 /* outer-marker /* inner-marker */ tail-marker */`,
    `VALUES "Item--'", '<lit1>', '<lit2>', 2.0 /*<cmt1>*/`,
    ['CAFE', 'graphic-marker', 'outer-marker', 'inner-marker', 'tail-marker']],
  ['sqlite', "SELECT [a--'], `b/*'`, x'CAFE', 1e-2 /* block-marker */",
    "SELECT [a--'], `b/*'`, '<lit1>', 1e-2 /*<cmt1>*/", ['CAFE', 'block-marker']],
  ['databricks', "SELECT `a``b#'`, r'raw-marker\\', 'escaped\\'marker'; AS $$ yaml-marker ' $$ /* outer-marker /* inner-marker */ tail-marker */",
    "SELECT `a``b#'`, '<lit1>', '<lit2>'; AS '<lit3>' /*<cmt1>*/",
    ['raw-marker', 'escaped', 'yaml-marker', 'outer-marker', 'inner-marker', 'tail-marker']],
  ['snowflake', String.raw`SELECT "Item--'", amount$usd, $$dollar-marker ' /*$$, 'escaped\'marker', 12.50 -- line-marker`,
    `SELECT "Item--'", amount$usd, '<lit1>', '<lit2>', 12.50 /*<cmt1>*/`, ['dollar-marker', 'escaped', 'line-marker']],
];

for (const [dialect, text, expected, hidden] of dialectCases) {
  test(`${dialect} masks dialect-specific tokens and preserves SQL structure`, () => masked(text, dialect, expected, hidden));
}

test('Snowflake masks slash comments before interpreting their quotes', () => {
  masked('SELECT 1 // note-marker\n', 'snowflake', 'SELECT 1 /*<cmt1>*/\n', ['note-marker']);
  masked("SELECT 1 // it's\n, 'secret-marker', x // y's\n", 'snowflake',
    "SELECT 1 /*<cmt1>*/\n, '<lit1>', x /*<cmt2>*/\n", ["it's", 'secret-marker', "y's"]);
  masked("// '\nSELECT 'secret-marker' // '", 'snowflake', "/*<cmt1>*/\nSELECT '<lit1>' /*<cmt2>*/", ['secret-marker']);
});

test('requires an unambiguous SQL token boundary', () => {
  const samples = [
    ['postgres', "SELECT $tag$missing-end"], ['postgres', "SELECT E'bad\\'end"],
    ['oracle', "SELECT q'[wrong-delimiter)' FROM dual"], ['mysql', 'SELECT `missing-end'],
    ...['\u00a0', '\u3000'].map(space => ['oracle', `SELECT${space}q'[a' secret-marker 'b]' FROM dual`]),
    ['sqlserver', 'SELECT [missing-end'], ['snowflake', 'SELECT $$missing-end'],
    ['mysql', 'SELECT /* outer /* inner */ unfinished'], ['sqlserver', 'SELECT /* outer /* inner */ unfinished'],
    ['sqlite', 'SELECT /* outer /* ambiguous nesting */'], ['mysql', 'SELECT #comment\rnext-line-marker'],
    ['mysql', `SELECT "mode-dependent"`], ['sqlite', `SELECT "schema-dependent"`],
    ['sqlserver', `SELECT "mode-dependent"`], ['databricks', `SELECT "mode-dependent"`],
    ['postgres', String.raw`SELECT 'mode\'dependent'`], ['mysql', String.raw`SELECT 'mode\'dependent'`],
    ['postgres', 'SELECT 1\0marker'], ['db2', 'SELECT 1 */'], ['oracle', 'SELECT $$unsupported-marker$$'],
  ];
  for (const [dialect, text] of samples) {
    assert.throws(() => maskCode(text, dialect), { message: 'Cannot safely mask SQL text' }, `${dialect}: ${text}`);
  }
});

test('Databricks masks every line of a continued comment', () => {
  masked("SELECT 1 -- first-marker\\\r\nsecond-marker\\\nthird-marker\nSELECT 'fourth-marker'", 'databricks',
    "SELECT 1 /*<cmt1>*/\nSELECT '<lit1>'", ['first-marker', 'second-marker', 'third-marker', 'fourth-marker']);
});

test('Databricks optimizer hints do not bypass masking', () => {
  masked("SELECT /*+ HINT('hint-marker') */ 1", 'databricks', 'SELECT /*<cmt1>*/ 1', ['hint-marker']);
  assert.throws(() => maskCode("SELECT /*+ HINT('first */ hint-marker", 'databricks'),
    { message: 'Cannot safely mask SQL text' });
});

test('MySQL masks executable comments without guessing at their closing boundary', () => {
  masked("/*!50100 SET @v = 'directive-marker' */ SELECT `name`", 'mysql',
    '/*<cmt1>*/ SELECT `name`', ['directive-marker']);
  assert.throws(() => maskCode("/*!50100 SET @v = 'first */ middle-marker", 'mysql'),
    { message: 'Cannot safely mask SQL text' });
  assert.throws(() => maskCode('/*!50100 SELECT 1 # first */ middle-marker\n', 'mysql'),
    { message: 'Cannot safely mask SQL text' });
});

test('resets counters on every call and leaves non-quoted values byte-for-byte', () => {
  const sql = '  SELECT col_012, -1.25e+3, 0.0, NULL, TRUE, CURRENT_TIMESTAMP $1;\n';
  assert.equal(maskCode(sql, 'postgres'), sql);
  assert.equal(maskCode('', 'postgres'), '');
  assert.equal(maskCode("/*marker*/'marker'", 'postgres'), "/*<cmt1>*/'<lit1>'");
  assert.equal(maskCode("'other-marker'/*other-marker*/", 'postgres'), "'<lit1>'/*<cmt1>*/");
});


const refusal = { message: 'Cannot safely mask SQL text' };
const refuses = (dialect, samples) => {
  for (const sql of samples) assert.throws(() => maskCode(sql, dialect), refusal, `${dialect}: ${sql}`);
};

test('never renames a single-quoted identifier', () => {
  refuses('sqlite', ["CREATE TABLE 'widget' (id INTEGER)", "CREATE TABLE t ('col' TEXT)", "SELECT * FROM 'widget'",
    "SELECT 'widget'.id FROM widget", "SELECT 1 WHERE a = 'widget'.id", "INSERT INTO t ('col') VALUES (1)",
    "SELECT * FROM a, 'widget'", "UPDATE t SET 'col' = 1", "SELECT 1 WHERE a IN 'widget'"]);
  refuses('mysql', ["SELECT 1 AS 'alias'", "SELECT id 'alias' FROM t", "SELECT 1 'alias'", "SELECT /*! 1 */ 'alias'"]);
  refuses('sqlserver', ["SELECT 'alias' = col FROM t", "SELECT a, 'alias' = b", "SELECT 1 AS N'alias'", "SELECT a 'alias'"]);
  refuses('databricks', ["SELECT 1 AS 'alias'", "SELECT id 'alias' FROM t"]);
});

test('refuses SQLite CTE and view name lists even when the name looks like a function', () => {
  refuses('sqlite', [
    "WITH replace('zz') AS (SELECT 1) SELECT * FROM replace",
    "WITH RECURSIVE concat('zz') AS (SELECT 1) SELECT * FROM concat",
    "WITH x AS (SELECT 1), coalesce('zz') AS (SELECT 2) SELECT * FROM coalesce",
    "WITH replace('zz') AS MATERIALIZED (SELECT 1) SELECT * FROM replace",
    "WITH concat('zz') AS NOT MATERIALIZED (SELECT 1) SELECT * FROM concat",
    "SELECT * FROM (WITH x AS (SELECT 1), replace(/*gap*/ a, 'zz') AS (SELECT 1, 2) SELECT * FROM replace)",
    "CREATE VIEW datetime('zz') AS SELECT 1",
    "CREATE TEMP VIEW coalesce(a, 'zz') AS SELECT 1, 2",
  ]);
});

test('still masks SQLite calls in expression positions', () => {
  const sql = "WITH c AS (SELECT 1 AS a) SELECT a, coalesce(a,'x') AS materialized FROM c WHERE coalesce(a,'x') = 1;" +
    " CREATE TABLE t (a TEXT DEFAULT (coalesce(NULL,'x')) CHECK (coalesce(a,'x') <> ''))";
  let n = 0;
  assert.equal(maskCode(sql, 'sqlite'), sql.replace(/'x'|''/g, () => `'<lit${++n}>'`));
});

test('MySQL treats only known charset introducers as literal prefixes', () => {
  refuses('mysql', ["SELECT _widget'alias'", "SELECT abc_utf8'alias'", "SELECT N 'alias'"]);
  assert.equal(maskCode("SELECT _latin1'marker'", 'mysql'), "SELECT '<lit1>'");
});

test('SQLite LIKE in a declared type does not prove a literal', () => {
  refuses('sqlite', ["CREATE TABLE sample (v LIKE 'demo_type')"]);
});

test('masks CHECK, DEFAULT and predicate literals in all eight dialects', () => {
  const sql = "CREATE TABLE w (id INT DEFAULT 7, s TEXT DEFAULT 'm1' CHECK (s IN ('m2','m3') AND s <> 'm4' AND s LIKE 'm0'));" +
    " INSERT INTO w VALUES (1,'m5'),(2,'m6'); SELECT coalesce(s,'m7'), 'm8' FROM w WHERE s LIKE 'A'";
  let n = 0;
  const expected = sql.replace(/'m\d'|'A'/g, () => `'<lit${++n}>'`);
  for (const dialect of ['postgres', 'mysql', 'sqlserver', 'oracle', 'db2', 'sqlite', 'databricks', 'snowflake']) {
    assert.equal(maskCode(sql, dialect), expected, dialect);
  }
});

test('nested queries and keyword-named columns do not prove a value', () => {
  refuses('sqlite', ["SELECT 1 WHERE a IN (SELECT b FROM t, 'widget')", "SELECT coalesce((SELECT b FROM t, 'widget'), 1)"]);
  refuses('mysql', ["CREATE VIEW v AS SELECT comment 'alias' FROM t", "CREATE VIEW v AS SELECT 1 + comment 'alias' FROM t"]);
  assert.equal(maskCode("CREATE TABLE t (id INT COMMENT 'm')", 'mysql'), "CREATE TABLE t (id INT COMMENT '<lit1>')");
});
