// run: node test/infer.test.js — the SQL import's inference options (all off by default; nothing is guessed unless asked)
const assert = require('assert');
const { parseDDL } = require('../ddlparse.js'), R = require('../reverse.js'), INF = require('../infer.js'), m = require('../model.js');
const sql = `CREATE TABLE customer (cust_id int NOT NULL, name varchar(20));
CREATE UNIQUE INDEX ux_customer ON customer (cust_id);
CREATE TABLE cust_order (ord_id int NOT NULL, cust_id int NOT NULL, note text, PRIMARY KEY (ord_id));
CREATE TABLE order_line (ord_id int NOT NULL, line_no int NOT NULL, qty int, PRIMARY KEY (ord_id, line_no));
CREATE TABLE Tag (tag_id int NOT NULL, CUST_ID int, label text, PRIMARY KEY (tag_id));`;
const S = () => parseDDL(sql, 'postgres').schema, T = (s, n) => s.tables.find(t => t.name === n);

// nothing inferred unless asked
assert.deepStrictEqual(R.schemaToModel(S(), 'postgres').model.r, [], 'no relationships without the options');
// primary key: the unique index with the fewest columns
{ const s = S(); assert.strictEqual(INF.inferPrimaryKeys(s), 1); assert.deepStrictEqual(T(s, 'customer').pk, ['cust_id']); assert.strictEqual(T(s, 'customer').indexes.length, 0, 'it is the key now, not listed twice'); assert.strictEqual(T(s, 'customer').columns[0].nullable, false); }
// foreign keys from indexes: the child's key starts with the parent's key (identifying when it is the child's own longer key)
{ const s = S(); INF.inferPrimaryKeys(s); assert.strictEqual(INF.inferFkFromIndexes(s), 1, 'order_line.ord_id -> cust_order, the child key is longer than the parent key'); assert.deepStrictEqual(T(s, 'order_line').fks, [{ cols: ['ord_id'], refTable: 'cust_order', refCols: ['ord_id'] }]);
  const M = R.schemaToModel(s, 'postgres').model; assert.strictEqual(m.validate(M), null); assert.strictEqual(M.r.length, 1); assert.strictEqual(M.r[0].ident, true, 'identifying'); }
// foreign keys from names: a non-key column named like a single-column parent key; case matters unless asked
{ const s = S(); INF.inferPrimaryKeys(s); const n = INF.inferFkFromNames(s, false); assert.deepStrictEqual(T(s, 'cust_order').fks.map(f => f.refTable), ['customer'], 'cust_order.cust_id -> customer'); assert.strictEqual(T(s, 'Tag').fks.length, 0, 'CUST_ID is not cust_id when case matters'); assert.strictEqual(n, 1);
  const s2 = S(); INF.inferPrimaryKeys(s2); assert.strictEqual(INF.inferFkFromNames(s2, true), 2, 'Ignore Case finds Tag.CUST_ID too'); const M = R.schemaToModel(s2, 'postgres').model; assert.strictEqual(m.validate(M), null); assert.ok(M.r.every(r => !r.ident), 'inferred from names: not identifying'); }
// a declared foreign key is never duplicated
{ const s = parseDDL(sql + '\nALTER TABLE cust_order ADD CONSTRAINT fk_o FOREIGN KEY (cust_id) REFERENCES customer(cust_id);', 'postgres').schema; INF.inferPrimaryKeys(s); INF.inferFkFromNames(s, false); assert.strictEqual(T(s, 'cust_order').fks.length, 1); }
// domains: one per column name and datatype; the same name with another datatype is name_2
{ const M = R.schemaToModel(parseDDL('CREATE TABLE a (code varchar(5), id int);\nCREATE TABLE b (code varchar(9), id int);\nCREATE TABLE c (code varchar(5));', 'postgres').schema, 'postgres').model;
  assert.strictEqual(INF.inferDomains(M, m.uid), 3); assert.deepStrictEqual(M.domains.map(d => [d.n, d.t]), [['code', 'VARCHAR(5)'], ['id', 'INTEGER'], ['code_2', 'VARCHAR(9)']]); assert.strictEqual(M.e[0].a[0].dom, M.e[2].a[0].dom, 'the same name and type share a domain'); assert.strictEqual(m.validate(M), null); }
// An import file. No option: no key, no relationship; Infer Foreign Keys from Indexes alone creates nothing; with Infer Primary Keys (from the UNIQUE index) it does;
// Infer Foreign Keys from Names (+ Primary Keys) gives the same relationship; Infer Domains: one domain per distinct column name; COMMENT ON TABLE is the entity Definition; an unnamed CHECK keeps an empty name.
{ const o8 = `CREATE TABLE customer (cust_id integer, cust_name varchar(50) NOT NULL);
CREATE TABLE cust_order (ord_id integer, cust_id integer, total numeric(10,2), status varchar(10), CONSTRAINT ck_total CHECK (total >= 0), CHECK (status IN ('N','S')));
CREATE UNIQUE INDEX ix_customer ON customer(cust_id); CREATE INDEX ix_order_cust ON cust_order(cust_id);
COMMENT ON TABLE customer IS 'A customer'; COMMENT ON COLUMN customer.cust_name IS 'Full name';`, P = () => parseDDL(o8, 'postgres').schema, M0 = s => R.schemaToModel(s, 'postgres').model;
  let M = M0(P()); assert.deepStrictEqual([M.e.length, M.e.reduce((n, e) => n + e.a.length, 0), M.r.length, M.e.some(e => e.a.some(a => a.pk))], [2, 6, 0, false], 'no option: 2 entities, 6 attributes, no relationship, no key');
  assert.deepStrictEqual(M.e.flatMap(e => e.idx || []).map(i => i.n).sort(), ['ix_customer', 'ix_order_cust'], 'the two indexes are keys');
  { const s1 = P(); assert.strictEqual(INF.inferFkFromIndexes(s1), 0, 'Infer Foreign Keys from Indexes alone: nothing'); assert.strictEqual(M0(s1).r.length, 0); }
  { const s1 = P(); INF.inferPrimaryKeys(s1); M = M0(s1); assert.deepStrictEqual(M.e.map(e => e.a.filter(a => a.pk).map(a => a.n)), [['cust_id'], []], 'the unique index becomes customer\'s key; cust_order has none'); assert.strictEqual(M.r.length, 0); }
  { const s1 = P(); INF.inferPrimaryKeys(s1); assert.strictEqual(INF.inferFkFromIndexes(s1), 1); M = M0(s1); assert.deepStrictEqual([M.r.length, M.r[0].ident, M.r[0].opt], [1, false, true], 'one non-identifying optional relationship customer -> cust_order'); assert.ok(M.e[1].a.some(a => a.n === 'cust_id' && a.fk)); assert.strictEqual(m.validate(M), null); }
  { const s1 = P(); INF.inferPrimaryKeys(s1); assert.strictEqual(INF.inferFkFromNames(s1, false), 1); M = M0(s1); assert.deepStrictEqual([M.r.length, M.e[M.r[0].p === M.e[0].id ? 0 : 1].n, M.r[0].ident], [1, 'customer', false], 'the same relationship from the matching column name'); }
  { M = M0(P()); assert.strictEqual(INF.inferDomains(M, m.uid), 5); assert.deepStrictEqual(M.domains.map(d => d.n).sort(), ['cust_id', 'cust_name', 'ord_id', 'status', 'total'], 'one domain per distinct column name (cust_id is in two tables)'); assert.strictEqual(M.r.length, 0); }
  M = M0(P()); assert.strictEqual(M.e[0].d, 'A customer', 'COMMENT ON TABLE is the entity Definition'); assert.strictEqual(M.e[0].a[1].d, 'Full name', 'COMMENT ON COLUMN the attribute Definition');
  assert.deepStrictEqual(M.e[1].ck.map(c => [c.n, c.x]), [['ck_total', 'total >= 0'], ['', "status IN ('N','S')"]], 'an unnamed CHECK keeps an empty name; the text has no CHECK word'); assert.strictEqual(m.validate(M), null);
}
console.log('infer ok');
