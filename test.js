// run: node test.js   (pure model; the UI is covered by test/e2e.js)
const assert = require('assert');
const m = require('./model.js');
const ddl = require('./ddl.js');
const rvParse = (sql, d) => { const rv = require('./reverse.js'), P = require('./ddlparse.js'); const M = rv.schemaToModel(P.parseDDL(sql, d).schema, d).model; return M; };
const ent = (n, id, extra = []) => ({ id, n, x: 0, y: 0, a: [{ id: id + 'pk', n: 'id', t: 'INTEGER', pk: true }, ...extra] });
const fresh = (...es) => ({ e: es, r: [] });
const has = (s, frag) => assert.ok(s.includes(frag), `missing: ${frag}\n--- in ---\n${s}`);
const hasRx = (s, re) => assert.ok(re.test(s), `missing: ${re}\n--- in ---\n${s}`); // columns are aligned in the script, so a column line is matched with a pattern
const lacks = (s, frag) => assert.ok(!s.includes(frag), `unexpected: ${frag}\n--- in ---\n${s}`);

// --- basics (round 0) ---
{
  const M = fresh(ent('customer', 'c'), ent('order', 'o'));
  assert.strictEqual(m.addRel(M, 'x', 'o'), null, 'unknown entity');
  const r = m.addRel(M, 'c', 'o');
  const fk = M.e[1].a[1];
  assert.strictEqual(fk.n, 'customer_id');
  M.e[0].a[0].t = 'BIGINT';
  assert.strictEqual(m.type(M, fk), 'BIGINT', 'FK type follows parent');
  m.setIdent(M, r.id, true);
  assert.ok(fk.pk, 'identifying makes FK part of PK');
  const out = ddl.sql(M);
  has(out, 'CONSTRAINT "PK2" PRIMARY KEY (id, customer_id)'); // PostgreSQL quotes a name only when it needs it (upper-case letters)
  has(out, 'ALTER TABLE order ADD CONSTRAINT "Refcustomer1" \n    FOREIGN KEY (customer_id)\n    REFERENCES customer(id)\n;'); // reserved words are NOT quoted by default
  m.delAttr(M, 'cpk');
  assert.strictEqual(M.e[1].a.length, 1, 'deleting a referenced PK drops its FK columns');
  m.delEntity(M, 'c');
  assert.strictEqual(M.r.length, 0);
}

// --- optionality: mandatory parent => NOT NULL FK, optional => nullable ---
{
  const M = fresh(ent('a', 'a'), ent('b', 'b'), ent('c', 'c'));
  m.addRel(M, 'a', 'b'); m.addRel(M, 'a', 'c', { opt: true });
  const out = ddl.sql(M);
  has(out, 'a_id    integer    NOT NULL'); // in b (columns are aligned: the unquoted name + 4, type + 4)
  assert.strictEqual((out.match(/a_id +integer +NOT NULL/g) || []).length, 1, 'only the mandatory child is NOT NULL');
}

// --- One-to-One is cardinality "Zero or One (Z)" and implies NO UNIQUE (databases cannot enforce cardinality); a subtype's key is the inherited key ---
{
  const M = fresh(ent('user', 'u'), ent('profile', 'p'));
  const one = m.addRel(M, 'u', 'p', { card: '1:1' });
  assert.ok(one.card === '1:N' && one.cd === 'zo' && m.relIsOneToOne(one) && m.relCard(one) === 'zo', 'a 1:1 is a non-identifying relationship with cardinality Z');
  lacks(ddl.sql(M), 'UNIQUE'); // a one-to-one relationship is a plain FK: nothing enforces uniqueness
  const S = fresh(ent('party', 'x'), ent('person', 'y'));
  const r = m.addRel(S, 'x', 'y', { card: '1:1', ident: true, sub: 'x' });
  assert.ok(r.sc && r.sub === undefined && m.clusterOf(S, r.sc).mem === 'x' && m.clusterOf(S, r.sc).type === 'c', 'a subtype is a member of a cluster, not a flag on the relationship');
  const out = ddl.sql(S);
  has(out, 'CONSTRAINT "PK2" PRIMARY KEY (party_id)'); // the subtype's key is the inherited key
  lacks(out, 'UNIQUE (');
  assert.strictEqual(S.e[1].a[0].pk, false, "the subtype's own default id stops being a PK");
}

// --- self reference: you must type a role name for each key; the FK column is named exactly that, and is optional ---
{
  const M = fresh(ent('emp', 'e'));
  assert.strictEqual(m.addRel(M, 'e', 'e'), null, 'a recursive relationship needs a role name');
  assert.deepStrictEqual(m.fkPlan(M, 'e', 'e').map(x => x.kind), ['recursive']);
  const r = m.addRel(M, 'e', 'e', { opt: true, resolve: { epk: { action: 'role', name: 'Manager Id' } } });
  assert.ok(r && r.opt, 'an optional recursive relationship');
  const mand = fresh(ent('emp', 'e')); assert.strictEqual(m.addRel(mand, 'e', 'e', { resolve: { epk: { action: 'role', name: 'Boss' } } }).opt, false, 'a recursive relationship is NOT forced optional');
  assert.strictEqual(M.e[0].a[1].n, 'Manager Id'); assert.strictEqual(M.e[0].a[1].fk.role, 'Manager Id');
  const out = ddl.sql(M);
  has(out, 'ALTER TABLE emp ADD CONSTRAINT "Refemp1" \n    FOREIGN KEY ("Manager Id")\n    REFERENCES emp(id)\n;');
  assert.ok(!/"Manager Id" +integer +NOT NULL/.test(out));
  const ns = m.addRel(M, 'e', 'e', { card: 'N:M' }); assert.ok(ns && ns.card === 'N:M' && ns.opt && ns.copt, 'a recursive non-specific relationship is allowed'); m.delRel(M, ns.id);
}

// --- a second relationship over the same key: they are unified (one column serves both) unless a role name is given (and only when the names clash: the second relationship of a pair whose first has a rolename gets a column of its own at once) ---
{
  const kid = () => ({ ...ent('doc', 'd'), a: [{ id: 'dpk', n: 'doc_no', t: 'INTEGER', pk: true }] }); // (a child key of its own name: the propagated 'id' clashes with no native attribute)
  const M = fresh(ent('person', 'p'), kid());
  const r1 = m.addRel(M, 'p', 'd'), r2 = m.addRel(M, 'p', 'd');
  assert.deepStrictEqual(M.e[1].a.map(a => a.n), ['doc_no', 'id'], 'unified: no second column (the new column would be named like the first one)');
  assert.deepStrictEqual(m.fkLinks(M.e[1].a[1]).map(l => l.rel), [r1.id, r2.id]);
  m.delRel(M, r1.id); assert.strictEqual(M.e[1].a.length, 2, 'the column still serves the other relationship');
  assert.strictEqual(M.e[1].a[1].fk.rel, r2.id, 'the other link became primary');
  m.delRel(M, r2.id); assert.strictEqual(M.e[1].a.length, 1, 'and goes with the last one');
  const N = fresh(ent('person', 'p'), kid());
  m.addRel(N, 'p', 'd'); m.addRel(N, 'p', 'd', { resolve: { ppk: { action: 'role', name: 'Reviewer Id' } } });
  assert.deepStrictEqual(N.e[1].a.map(a => a.n), ['doc_no', 'id', 'Reviewer Id'], 'a role name gives a distinct column');
}

// --- a key added to the parent later reaches its children; removing it takes the copies away; renames follow ---
{
  const M = fresh(ent('cust', 'c'), ent('ord', 'o'));
  m.addRel(M, 'c', 'o');
  M.e[0].a.push({ id: 'code', n: 'Customer Code', t: 'CHAR(10)', pk: true });
  assert.deepStrictEqual(m.syncFks(M), []);
  assert.deepStrictEqual(M.e[1].a.map(a => a.n), ['id', 'cust_id', 'Customer Code'], 'new key column propagated under its own name');
  const idBefore = M.e[1].a[2].id; M.e[0].a[1].n = 'Customer Number'; m.syncFks(M);
  assert.strictEqual(M.e[1].a[2].n, 'Customer Number'); assert.strictEqual(M.e[1].a[2].id, idBefore, 'same column, renamed');
  M.e[0].a[1].pk = false; m.syncFks(M); assert.deepStrictEqual(M.e[1].a.map(a => a.n), ['id', 'cust_id'], 'no longer a key: the copy goes');
  const before = JSON.stringify(M); m.syncFks(M); assert.strictEqual(JSON.stringify(M), before, 'idempotent');
}

// --- N:M: sql() auto-creates the junction; resolveNM() makes it real; the source model is untouched ---
{
  const M = fresh(ent('student', 's'), ent('course', 'c'));
  const r = m.addRel(M, 's', 'c', { card: 'N:M' });
  assert.strictEqual(M.e[1].a.length, 1, 'N:M adds no FK columns');
  const out = ddl.sql(M);
  has(out, 'CREATE TABLE "student course"('); // "<Parent> <Child>"
  has(out, 'CONSTRAINT "PK3" PRIMARY KEY ("student id", "course id")');
  assert.strictEqual(M.e.length, 2, 'sql() must not mutate the model');
  const j = m.resolveNM(M, r.id);
  assert.strictEqual(M.e.length, 3);
  assert.strictEqual(M.r.length, 2);
  assert.ok(M.r.every(x => x.ident && x.c === j.id));
  assert.strictEqual(m.validate(M), null);
  assert.strictEqual(ddl.sql(M), out, 'resolved model emits the same DDL as the auto-resolved one');
}

// --- N:M with a name clash / missing PK ---
{
  const M = fresh(ent('a', 'a'), ent('b', 'b'));
  const r = m.addRel(M, 'a', 'b', { card: 'N:M' });
  assert.strictEqual(m.resolveNM(M, r.id).n, 'a b', 'the junction is named "<Parent> <Child>" (one space)');
  const r3 = m.addRel(M, 'a', 'b', { card: 'N:M' }); assert.strictEqual(m.resolveNM(M, r3.id).n, 'a b 2', 'the junction name avoids existing entities');
  const N = fresh(ent('a', 'a'), ent('b', 'b'));
  N.e[0].a[0].pk = false; N.e[1].a[0].pk = false;
  const kl = m.addRel(N, 'a', 'b', { card: 'N:M' }); assert.ok(kl, 'a non-specific relationship between key-less entities is allowed');
  const kj = m.resolveNM(N, kl.id); assert.ok(kj && kj.a.length === 0 && N.r.filter(x => x.c === kj.id).length === 2, 'its junction has NO columns and both relationships');
}

// --- unique / not null / indexes ---
{
  const M = fresh(ent('u', 'u', [{ id: 'e1', n: 'email', t: 'TEXT', pk: false, nn: true, uq: true }, { id: 'e2', n: 'nick', t: 'TEXT', pk: false }]));
  M.e[0].idx = [{ id: 'i1', n: 'ix_nick', cols: ['e2', 'e1'], uq: false }, { id: 'i2', n: 'ux_email', cols: ['e1'], uq: true }, { id: 'i3', n: 'empty', cols: [], uq: false }];
  const out = ddl.sql(M);
  has(out, 'UNIQUE (email)'); lacks(out, 'NOT NULL UNIQUE'); // a unique column is an unnamed table-level constraint, never inline
  has(out, 'nick     text,');
  hasRx(out, /email +text +NOT NULL,/); assert.ok(!/nick +text +NOT NULL/.test(out));
  has(out, 'CREATE INDEX ix_nick ON u(nick, email)\n;');
  has(out, 'CREATE UNIQUE INDEX ux_email ON u(email)\n;');
  lacks(out, '"empty"');
  assert.strictEqual(m.validate(M), null);
  m.delAttr(M, 'e1');
  assert.deepStrictEqual(M.e[0].idx.map(i => i.id), ['i1'], 'deleting a column trims indexes and drops empty ones');
  assert.deepStrictEqual(M.e[0].idx[0].cols, ['e2']);
}

// --- delete cascades ---
{
  const M = fresh(ent('a', 'a'), ent('b', 'b'), ent('c', 'c'));
  const r1 = m.addRel(M, 'a', 'b', { ident: true }); m.addRel(M, 'b', 'c');
  m.delRel(M, r1.id);
  assert.strictEqual(M.e[1].a.length, 1);
  assert.deepStrictEqual(M.e[2].a.map(a => a.n), ['id', 'b_id'], 'grandchild keeps b_id but loses b_a_id (it pointed at the removed column)');
  assert.strictEqual(m.validate(M), null, 'no dangling refs after delete');
}

// --- setSub ---
{
  const M = fresh(ent('p', 'p'), ent('q', 'q'));
  const r = m.addRel(M, 'p', 'q', { opt: true });
  m.setSub(M, r.id, 'i');
  assert.ok(m.clusterOf(M, r.sc).mem === 'i' && r.card === '1:1' && r.ident && !r.opt && M.e[1].a[1].pk);
  // a PK column that another table references stays a PK
  const K = fresh(ent('p', 'p'), ent('q', 'q'), ent('z', 'z'));
  m.addRel(K, 'q', 'z');
  assert.strictEqual(m.setSub(K, m.addRel(K, 'p', 'q').id, 'x'), 0, 'referenced PK not demoted');
  m.setSub(M, r.id, null);
  assert.ok(!r.sc && r.ident, 'clearing keeps the 1:1 identifying relationship');
}

// --- validate ---
{
  const good = () => ({ e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'a1', n: 'id' }] }], r: [] });
  assert.strictEqual(m.validate(good()), null);
  const bad = good(); bad.e[0].id = 'x" onclick="1';
  assert.ok(m.validate(bad), 'hostile id rejected');
  const dang = good(); dang.r.push({ id: 'r', p: 'a', c: 'nope' });
  assert.ok(m.validate(dang), 'dangling relationship rejected');
  assert.ok(m.validate({}) && m.validate(null) && m.validate([]), 'non-models rejected');
  const bi = good(); bi.e[0].idx = [{ id: 'i', n: 'x', cols: ['nope'] }];
  assert.ok(m.validate(bi), 'index on unknown column rejected');
  const bc = good(); bc.r.push({ id: 'r', p: 'a', c: 'a', card: '9:9' });
  assert.ok(m.validate(bc), 'unknown cardinality rejected');
}
console.log('model ok');

// ================= physical layer =================
assert.strictEqual(ddl.physName('Customer Order'), 'Customer Order');
assert.strictEqual(ddl.physName('CustomerOrder'), 'CustomerOrder');
assert.strictEqual(ddl.physName('order_line'), 'order_line');
assert.strictEqual(ddl.physName('  2nd place! '), '2nd place!');
assert.strictEqual(ddl.physName('  '), 'unnamed');

// logical -> physical types per dialect; unknown types pass through verbatim
const ty = (t, d) => ddl.mapType(t, d);
assert.deepStrictEqual(['postgres', 'mysql', 'sqlite'].map(d => ty('VARCHAR(40)', d)), ['varchar(40)', 'VARCHAR(40)', 'TEXT']);
assert.deepStrictEqual(['postgres', 'mysql', 'sqlite'].map(d => ty('varchar', d)), ['varchar(18)', 'VARCHAR(18)', 'TEXT'], 'an unsized text type gets the mapping default length 18');
assert.deepStrictEqual(['postgres', 'mysql', 'sqlite'].map(d => ty('TIMESTAMP', d)), ['timestamp(6)', 'DATETIME', 'TEXT'], 'an old file (no platform): MySQL TIMESTAMP is a wall clock, DATETIME (t_f2db2d15 D3)');
assert.deepStrictEqual(['postgres', 'mysql', 'sqlite'].map(d => ty('NUMERIC(10,2)', d)), ['numeric(10, 2)', 'DECIMAL(10, 2)', 'NUMERIC']);
assert.deepStrictEqual(['postgres', 'mysql', 'sqlite'].map(d => ty('bool', d)), ['boolean', 'BIT(1)', 'INTEGER'], 'an old logical name (bool) is the logical BIT');
assert.strictEqual(ty('ltree', 'postgres'), 'ltree', 'unknown passes through');
assert.strictEqual(ty('ARRAY', 'mysql'), 'ARRAY', 'a type the platform has no mapping for is written as the logical name'); assert.strictEqual(ty('RANGEDATE', 'oracle'), 'RANGEDATE');
assert.strictEqual(ty('', 'mysql'), '');

// names, overrides and auto-increment per dialect
{
  const M = fresh({ id: 'c', n: 'Customer Order', pn: undefined, x: 0, y: 0, a: [
    { id: 'c1', n: 'Order Id', t: 'INTEGER', pk: true, ai: true },
    { id: 'c2', n: 'placed at', t: 'TIMESTAMP', pk: false, pt: { postgres: 'TIMESTAMPTZ' } },
    { id: 'c3', n: 'note', pn: 'NOTE_TXT', t: 'VARCHAR(10)', pk: false }] });
  const pg = ddl.sql(M, 'postgres'), my = ddl.sql(M, 'mysql'), lite = ddl.sql(M, 'sqlite');
  has(pg, 'CREATE TABLE "Customer Order"('); hasRx(pg, /"Order Id" +integer GENERATED ALWAYS AS IDENTITY \(START WITH 1 INCREMENT BY 1\),/); // PostgreSQL identity: ALWAYS, START WITH / INCREMENT BY, no NOT NULL hasRx(pg, /"placed at" +TIMESTAMPTZ/); hasRx(pg, /"NOTE_TXT" +varchar\(10\)/);
  has(my, 'CREATE TABLE `Customer Order`('); hasRx(my, /`Order Id` +INT AUTO_INCREMENT,/); hasRx(my, /`placed at` +DATETIME,/); lacks(my, 'TIMESTAMPTZ'); // MySQL: an identity column is written without NOT NULL
  hasRx(lite, /"Order Id" +INTEGER +PRIMARY KEY AUTOINCREMENT/); lacks(lite, 'PRIMARY KEY ("Order Id")'); hasRx(lite, /NOTE_TXT +TEXT/);
  assert.strictEqual(ddl.sql(M), pg, 'default target is postgres');
  M.target = 'mysql';
  assert.strictEqual(ddl.sql(M), my, 'M.target selects the dialect');
}

// FKs: ALTER TABLE for postgres/mysql, inline for sqlite (SQLite cannot ALTER ADD FOREIGN KEY)
{
  const M = fresh(ent('customer', 'c'), ent('order', 'o'));
  m.addRel(M, 'c', 'o');
  has(ddl.sql(M, 'postgres'), 'ALTER TABLE order ADD CONSTRAINT "Refcustomer1" \n    FOREIGN KEY (customer_id)\n    REFERENCES customer(id)\n;');
  has(ddl.sql(M, 'mysql'), 'ALTER TABLE order ADD CONSTRAINT Refcustomer1 \n    FOREIGN KEY (customer_id)\n    REFERENCES customer(id)\n;');
  const lite = ddl.sql(M, 'sqlite');
  lacks(lite, 'ALTER TABLE'); has(lite, 'CONSTRAINT Refcustomer1 FOREIGN KEY (customer_id)\n    REFERENCES customer(id)');
}

// views are exported after tables; empty SQL is skipped; trailing semicolons are normalised
{
  const M = fresh(ent('t', 't'));
  M.views = [{ id: 'v1', n: 'Big Things', sql: 'SELECT id FROM t;\n', x: 0, y: 0 }, { id: 'v2', n: 'empty', sql: '  ', x: 0, y: 0 }];
  const out = ddl.sql(M, 'postgres');
  has(out, 'CREATE VIEW "Big Things"   AS\nSELECT id FROM t\n;'); lacks(out, 'empty');
  assert.ok(out.indexOf('CREATE TABLE') < out.indexOf('CREATE VIEW'));
  assert.strictEqual(m.validate(M), null);
  M.views[0].sql = 5; assert.ok(m.validate(M), 'non-string view sql rejected');
}

// lint
{
  const L = (M, d) => ddl.lint(M, d).map(x => x.level + ':' + x.msg);
  const a = fresh(ent('Customer Order', 'a'), ent(' Customer Order ', 'b'));
  assert.ok(L(a).some(x => /error:Two entities map to table "Customer Order"/.test(x)), 'physical name collision');
  const noPk = fresh(ent('x', 'x')); noPk.e[0].a[0].pk = false;
  assert.ok(L(noPk).some(x => /warn:x has no primary key/.test(x)));
  const long = fresh(ent('x'.repeat(70), 'l'));
  assert.ok(L(long, 'postgres').some(x => /longer than 63/.test(x)) && L(long, 'sqlite').length === 0);
  const my = fresh(ent('t', 't', [{ id: 'u', n: 'doc', t: 'TEXT', pk: false, uq: true }]));
  assert.ok(L(my, 'mysql').some(x => /MySQL cannot index TEXT/.test(x)) && !L(my, 'postgres').some(x => /MySQL/.test(x)));
  const ai = fresh(ent('t', 't')); ai.e[0].a[0].t = 'VARCHAR(5)'; ai.e[0].a[0].ai = true;
  assert.ok(L(ai).some(x => /identity column must be an integer or decimal/.test(x)));
  assert.deepStrictEqual(L(fresh(ent('ok', 'k'))), []);
  const ix = fresh(ent('thing', 't')); ix.e[0].idx = [{ id: 'i', n: 'thing', cols: ['tpk'], uq: false }];
  assert.ok(L(ix, 'postgres').some(x => /same name as a table/.test(x)));
  // an index on the columns of a key the constraint already indexes: Oracle refuses (ORA-01408), Db2 accepts with SQL0605W; the script stays as written, and the others say nothing
  const dup = (uqAttr, idxCols, ak) => { const M = fresh(ent('Product', 'p', [{ id: 'psku', n: 'Sku', t: 'VARCHAR(20)', pk: false, ...(uqAttr ? { uq: true } : {}) }, { id: 'pq', n: 'Qty', t: 'INTEGER', pk: false }])); M.e[0].idx = [{ id: 'i', n: 'ix_sku', cols: idxCols, uq: false }]; if (ak) M.e[0].ak = [{ id: 'k', n: 'ak_sku', cols: ak, uc: true }]; return M; };
  const D = (M, d) => ddl.lint(M, d).filter(x => /same columns/.test(x.msg));
  for (const [what, M, kind, cols] of [['a unique attribute', dup(true, ['psku']), 'unique key', 'Sku'], ['a primary key', dup(false, ['ppk']), 'primary key', 'id'], ['an alternate key kept as UNIQUE', dup(false, ['psku', 'pq'], ['psku', 'pq']), 'unique key', 'Sku, Qty']]) {
    assert.deepStrictEqual(D(M, 'oracle').map(x => [x.level, x.refused, x.msg]), [['error', true, `Product: index ix_sku is on the same columns (${cols}) as the ${kind}; the server refuses it: ORA-01408; the statement fails.`]], 'oracle, ' + what);
    assert.deepStrictEqual(D(M, 'db2').map(x => [x.level, x.refused, x.msg]), [['warn', undefined, `Product: index ix_sku is on the same columns (${cols}) as the ${kind}; the server accepts it with SQL0605W and builds one index.`]], 'db2, ' + what);
    for (const d of ['postgres', 'mysql', 'sqlserver']) assert.deepStrictEqual(D(M, d), [], d + ' accepts it, no message');
    assert.ok(/CREATE INDEX ix_sku/i.test(ddl.sql(M, 'oracle')), 'the script is not changed: ' + what);
  }
  assert.deepStrictEqual([...D(dup(false, ['psku']), 'oracle'), ...D(dup(false, ['psku']), 'db2'), ...D(dup(true, ['psku', 'pq']), 'oracle'), ...D(dup(false, ['pq', 'psku'], ['psku', 'pq']), 'db2'), ...D(dup(false, ['pq', 'psku'], ['psku', 'pq']), 'oracle')], [], 'no same-column key (a different list, or the same columns in another order) stays silent');
}

// descriptions become database comments: COMMENT ON for postgres, inline for mysql, nothing for sqlite (which has no syntax for it)
{
  const M = fresh({ id: 'c', n: 'Customer', d: "It's a person \\ thing", x: 0, y: 0, a: [{ id: 'c1', n: 'Id', t: 'INTEGER', pk: true, d: 'Surrogate key' }, { id: 'c2', n: 'Note', t: 'TEXT', pk: false, d: 'multi\nline' }] });
  const G = { comments: true, colComments: true }; // comments are off by default
  lacks(ddl.sql(M, 'postgres'), 'COMMENT ON');
  const pg = ddl.sql(M, 'postgres', G), my = ddl.sql(M, 'mysql', G), lite = ddl.sql(M, 'sqlite', G);
  has(pg, `COMMENT ON TABLE "Customer" IS 'It''s a person \\ thing'\n;`); has(pg, `COMMENT ON COLUMN "Customer"."Id" IS 'Surrogate key'\n;`); has(pg, "COMMENT ON COLUMN \"Customer\".\"Note\" IS 'multi\nline'\n;");
  hasRx(my, /Id +INT +NOT NULL +COMMENT 'Surrogate key'/); has(my, `)ENGINE=INNODB\nCOMMENT='It''s a person \\\\ thing'\n;`); // mysql: backslash is an escape inside literals
  lacks(lite, 'COMMENT'); lacks(lite, 'Surrogate');
  assert.strictEqual(m.validate(M), null);
  M.e[0].d = 'x\u0000y'; has(ddl.sql(M, 'postgres', G), "IS 'xy'\n;"); // NUL is dropped, never emitted
}

// domains: the column's type, NOT NULL and default come from the domain
{
  const M = fresh(ent('t', 't', [{ id: 'e1', n: 'email', t: 'TEXT', pk: false, dom: 'dm1' }, { id: 'e2', n: 'other', t: 'TEXT', pk: false, dom: 'dm1', def: "'own'" }]));
  M.domains = [{ id: 'dm1', n: 'Email', t: 'VARCHAR(120)', nn: true, def: "'a@b'", pt: { mysql: 'VARCHAR(190)' } }];
  assert.strictEqual(m.validate(M), null);
  const pg = ddl.sql(M, 'postgres'), my = ddl.sql(M, 'mysql');
  hasRx(pg, /email +varchar\(120\) +DEFAULT 'a@b' NOT NULL/); hasRx(pg, /other +varchar\(120\) +DEFAULT 'own' NOT NULL/); hasRx(my, /email +VARCHAR\(190\)/); // the column's own default wins
  assert.strictEqual(m.type(M, M.e[0].a[1]), 'VARCHAR(120)');
  // an FK column follows its parent's domain
  const P = fresh({ id: 'p', n: 'p', x: 0, y: 0, a: [{ id: 'pk', n: 'id', t: 'TEXT', pk: true, dom: 'dm1' }] }, ent('c', 'c')); P.domains = M.domains; m.addRel(P, 'p', 'c');
  hasRx(ddl.sql(P, 'postgres'), /p_id +varchar\(120\) +NOT NULL/);
  // deleting a domain keeps every column as it was
  const before = ddl.sql(M, 'postgres'); m.delDomain(M, 'dm1');
  assert.strictEqual(ddl.sql(M, 'postgres'), before, 'domain deletion preserves the DDL'); assert.ok(M.e[0].a.every(a => !a.dom) && M.domains.length === 0);
  // validate: dangling domain / unsafe domain SQL
  const bad = fresh(ent('t', 't', [{ id: 'z', n: 'z', t: 'TEXT', pk: false, dom: 'nope' }])); assert.ok(m.validate(bad));
  const evil = fresh(ent('t', 't')); evil.domains = [{ id: 'd', n: 'D', t: 'INT; DROP TABLE x' }]; assert.ok(/unsafe SQL/.test(m.validate(evil))); assert.throws(() => ddl.sql(evil, 'postgres'), /Refusing/);
}

// diagrams and the rest of the documentation fields are validated, and deleting objects cleans up after itself
{
  const M = fresh(ent('a', 'a'), ent('b', 'b')); M.views = [{ id: 'v', n: 'V', sql: 'SELECT 1', x: 0, y: 0 }];
  M.diagrams = [{ id: 'g1', n: 'Sales', objs: [{ id: 'a', x: 1, y: 2 }, { id: 'v', x: 3, y: 4 }] }]; M.glossary = [{ id: 't1', term: 'Customer', abbr: 'cust' }]; M.naming = { style: 'snake', requireTerms: true }; M.name = 'Shop';
  assert.strictEqual(m.validate(M), null);
  for (const poke of [X => { X.diagrams[0].objs.push({ id: 'ghost', x: 0, y: 0 }); }, X => { X.diagrams[0].objs[0].x = 'x'; }, X => { X.diagrams.push({ id: 'g1', n: 'dup', objs: [] }); }, X => { X.naming = { style: 'weird' }; },
    X => { X.glossary[0].term = 5; }, X => { X.e[0].d = 5; }, X => { X.domains = [{ id: 'q', n: 'n', t: 5 }]; }]) { const X = JSON.parse(JSON.stringify(M)); poke(X); assert.ok(m.validate(X), 'rejected: ' + poke.toString().slice(0, 60)); }
  m.delEntity(M, 'a'); assert.deepStrictEqual(M.diagrams[0].objs.map(o => o.id), ['v'], 'entity leaves its diagrams'); m.delView(M, 'v'); assert.deepStrictEqual(M.diagrams[0].objs, []);
  // an N:M junction appears wherever both parents are shown
  const N = fresh(ent('s', 's'), ent('k', 'k')); N.diagrams = [{ id: 'g', n: 'G', objs: [{ id: 's', x: 0, y: 0 }, { id: 'k', x: 200, y: 0 }] }, { id: 'h', n: 'H', objs: [{ id: 's', x: 0, y: 0 }] }];
  const nm = m.addRel(N, 's', 'k', { card: 'N:M' }); const j = m.resolveNM(N, nm.id);
  assert.ok(N.diagrams[0].objs.some(o => o.id === j.id) && !N.diagrams[1].objs.some(o => o.id === j.id));
}
console.log('ddl ok');

// ================= raw-SQL safety (types, defaults, view bodies) =================
{
  const ok = s => assert.strictEqual(m.fragmentProblem(s), null, 'should be ok: ' + s);
  const bad = (s, re) => assert.ok(re.test(m.fragmentProblem(s) || ''), `should be rejected (${re}): ${s} -> ${m.fragmentProblem(s)}`);
  ['INTEGER', 'VARCHAR(10)', "enum('a','b')", 'now()', "'a;b'::text", "'it''s'", 'numeric(10,2)', "nextval('s'::regclass)", '"odd;name"'].forEach(ok);
  bad('INT; DROP TABLE x', /second statement/); bad('INT -- c', /comment/); bad('INT /* c */', /comment/);
  bad("'unterminated", /unterminated/); bad('(1', /unbalanced/); bad('1)', /unbalanced/);
  // backslash is literal (PostgreSQL): the string ends at the second quote, so the ';' is a real statement separator
  bad("'a\\'; DROP TABLE x; --'", /differently|second statement/);
  // differentials between engines (each of these is read as one harmless literal by one engine and as a real statement by another)
  for (const evil of ["'a\\'' ; DROP TABLE x; -- '", "$$'$$; DROP TABLE x; --'", "$tag$x$tag$", "x # '\n; DROP TABLE t; # '", "E'a\\'' ; DROP TABLE x; -- '", '"a\\"" ; DROP TABLE x; -- "'])
    assert.ok(m.fragmentProblem(evil), 'rejected: ' + JSON.stringify(evil));
  // review round 2: PostgreSQL tags may contain digits; PostgreSQL nests block comments (MySQL does not)
  for (const evil of ["$a1$ ' $a1$; DROP TABLE x; --'", "$_9x$ ' $_9x$", "$é1$x$é1$"]) assert.ok(m.fragmentProblem(evil), 'rejected: ' + evil);
  // Oracle / SQL Server / Db2 readings (Round 7): each of these is one harmless literal or name to one engine and a real statement to another
  for (const evil of ["[a'] ; DROP TABLE x; --'", "x[a'] ; DROP TABLE x; --'", "q'!'!' ; DROP TABLE y; --'", "nq'~'~' ; DROP TABLE y; --'", "Q'!'!' ; DROP TABLE y; -- '", "q'[']' ; DROP TABLE y; --'", "q'<'>' ; DROP TABLE y; --'",
    "1\nGO\nDROP TABLE x", "1\n  go 5\nDROP TABLE x", "1\r\n/\r\nDROP TABLE x", "1\n\\! rm -rf x", "[unterminated", "q'#unterminated"]) assert.ok(m.fragmentProblem(evil), 'rejected: ' + JSON.stringify(evil));
  for (const fine of ["ARRAY[1,2,3]", "'{}'::int[]", "a[1]", "arr['a;b']", "x['it''s']", "q'[x]'", "nq'{a;b}'", "'GO'", "x / y", "SELECT 1\nWHERE a\n/ b > 1", "SELECT 'go'", "equal'x'"]) assert.strictEqual(m.fragmentProblem(fine), null, 'still fine: ' + fine);
  assert.strictEqual(m.fragmentProblem("q'#a#' || q'[b;c]'"), null, 'a real q-string may contain a semicolon');
  // review of Round 7: a separator line may carry a comment; a bare \r ends a -- comment in PostgreSQL; q-quote delimiters are code points; digits may precede q'
  for (const evil of ["SELECT 1\nGO -- c\nDROP TABLE t", "SELECT 1\nGO /* c */\nDROP TABLE t", "SELECT 1\n/ -- c\nDROP TABLE t", "SELECT 1 -- x\r; DROP TABLE t",
    "q'\u{1F600} '\u{1F600}' ; DROP TABLE x; -- \ud83d'", "1q'!'!' ; DROP TABLE y; --'", "1nq'!'!' ; DROP TABLE y; --'", "q'\u{1F600}x\u{1F600}' ; DROP TABLE x; --'"])
    assert.ok(m.viewProblem(evil), 'view rejected: ' + JSON.stringify(evil));
  assert.strictEqual(m.viewProblem("SELECT 1 /* GO */ + 2\n/* / */"), null, 'a block comment line is not a separator');
  assert.strictEqual(m.fragmentProblem("q'\u{1F600}a;b\u{1F600}'"), null, 'a real q-string with an emoji delimiter is fine');
  // client commands: sqlcmd lines, SQL*Plus blank/dot lines (the reviewer's second pass)
  for (const evil of ["SELECT 1\n:r /etc/passwd\nSELECT 2", "SELECT 1\n:setvar x y", "SELECT 1\n  :!!calc", "SELECT 1\n!!calc", "SELECT 1\n:connect host"]) assert.ok(m.viewProblem(evil) && m.fragmentProblem(evil), 'rejected: ' + JSON.stringify(evil));
  // client commands that run programs, touch files, switch user or change the terminator (SQL*Plus, mysql, sqlcmd, db2 clp)
  for (const evil of ['SELECT 1\nhost rm -rf x', 'SELECT 1\nHOST', 'SELECT 1\n  spool /tmp/x', 'SELECT 1\n@file.sql', 'SELECT 1\n@@file.sql', 'SELECT 1\n!ls', 'SELECT 1\nsystem ls', 'SELECT 1\nsource /tmp/x.sql',
    'SELECT 1\nconnect sys', 'SELECT 1\nuse other', 'SELECT 1\ndelimiter //', 'SELECT 1\r@file', 'SELECT 1\rhost x', 'SELECT 1\n\n\t edit', 'SELECT 1\nexit', 'SELECT 1\ntee /tmp/x', 'SELECT 1\npager less'])
    assert.ok(m.viewProblem(evil) && m.fragmentProblem(evil), 'rejected: ' + JSON.stringify(evil));
  for (const fine of ['SELECT source,\n  start_date, hostname, host_id FROM t', 'SELECT 1 FROM host', 'SELECT a\nFROM sources\nWHERE x = 1 -- host is a word here', "SELECT 'a host'", 'SELECT used,\n  editor, system_id FROM t'])
    assert.strictEqual(m.viewProblem(fine), null, 'allowed: ' + JSON.stringify(fine));
  // in a description (free text) such a line is joined to the one before it, in every dialect
  assert.strictEqual(m.joinClientLines('Source system\nhost rm x\n\n\n  @file\n!ls\nstart'), 'Source system host rm x     @file !ls start');
  for (const d of ddl.DIALECTS) {
    const sql = ddl.sql({ v: 2, target: d, e: [{ id: 'a', n: 'T', x: 0, y: 0, d: 'a\nhost rm\n\nsource x\n@y', a: [{ id: 'b', n: 'id', t: 'INTEGER', pk: true, d: 'start\nspool /tmp/z' }] }], r: [], views: [] }, d);
    assert.ok(!/^[ \t]*(host|source|spool|start|@|!)/im.test(sql), d + ': no line of the script starts with a client command:\n' + sql);
  }
  for (const evil of ["1\n\nDROP TABLE t", "1\r\n \r\nDROP TABLE t", "1\n.\nDROP TABLE t", "'a'\n  .  \n"]) assert.ok(m.fragmentProblem(evil), 'default rejected: ' + JSON.stringify(evil));
  assert.ok(m.viewProblem("SELECT 1\n.\nFROM dual"), 'a lone-dot line is refused in a view'); assert.strictEqual(m.viewProblem("SELECT 1\n\nFROM dual"), null, 'blank lines in a view are allowed (Oracle export removes them)');
  assert.strictEqual(m.fragmentProblem("CASE WHEN a::int > 1 THEN 1\n  ELSE 2 END"), null, ':: casts are not client commands'); assert.strictEqual(m.fragmentProblem("a ::int"), null);
  { const E = { v: 2, e: [{ id: 'a', n: 'A', x: 0, y: 0, d: 'one\n\n  \ntwo\n.\nthree', a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }], r: [], views: [] };
    assert.ok(/only a dot/.test(m.validate(E)), 'a line with only a dot is refused like GO and /');
    E.e[0].d = 'one\n\n  \ntwo.\n... three\n.five';
    assert.strictEqual(m.validate(E), null, 'paragraphs and dots inside lines are fine in a description');
    assert.strictEqual(ddl.sql(E, 'oracle', { comments: true }).match(/COMMENT ON TABLE A IS '([^;]*)'\n;/)[1], 'one\ntwo.\n... three\n.five', 'Oracle text has no blank line');
    assert.ok(ddl.sql(E, 'postgres', { comments: true }).includes("'one\n\n  \ntwo.\n... three\n.five'"), 'other engines keep the text as written'); }
  // descriptions land inside string literals: a separator line in one is refused at the boundary and by the generator
  for (const d of ["x\nGO\nDROP TABLE victim;\n--", "c\n/\nDROP TABLE victim;\n--", "x\r\n  go 3 -- hi\r\nDROP TABLE t"]) {
    const E = { v: 2, e: [{ id: 'a', n: 'A', x: 0, y: 0, d, a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }], r: [], views: [] }, C = JSON.parse(JSON.stringify(E));
    assert.ok(/GO or \//.test(m.validate(E)), 'entity description rejected: ' + JSON.stringify(d));
    C.e[0].d = 'ok'; C.e[0].a[0].d = d; assert.ok(/GO or \//.test(m.validate(C)), 'column description rejected');
    for (const t of ddl.DIALECTS.filter(t => t !== 'sqlite')) assert.throws(() => ddl.sql(E, t, { comments: true, colComments: true }), /GO or \//, t + ': the generator refuses even if validate is bypassed (SQLite writes no comments)');
  }
  { const E = { v: 2, e: [{ id: 'a', n: 'A', x: 0, y: 0, d: 'Lets users\ngo on.\nA / B', a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }], r: [], views: [] };
    assert.strictEqual(m.validate(E), null, 'ordinary multi-line text, even containing the words, is fine'); assert.doesNotThrow(() => ddl.sql(E, 'sqlserver')); }
  // views: Oracle bodies lose blank lines (SQL*Plus would end the statement there); a trailing -- comment cannot swallow the ';'
  { const V = { v: 2, e: [], r: [], views: [{ id: 'v', n: 'V', sql: 'SELECT 1\n\n  \nFROM dual -- end', x: 0, y: 0 }] };
    assert.strictEqual(ddl.sql(V, 'oracle', { header: false }), 'CREATE VIEW V AS\nSELECT 1\nFROM dual -- end\n;\n', 'the delimiter is on its own line, so the comment cannot swallow it'); assert.strictEqual(ddl.sql(V, 'postgres', { header: false }), 'CREATE VIEW "V"   AS\nSELECT 1\n\n  \nFROM dual -- end\n;\n'); }
  const v = s => m.viewProblem(s);
  for (const evil of ["SELECT 1 /* /* */ ; DROP TABLE x; --'", "SELECT 1 /* a /* b */ c */", "SELECT $x1$ ' $x1$; DROP TABLE x; --'"]) assert.ok(v(evil), 'view rejected: ' + evil);
  assert.strictEqual(v('SELECT 1 /* plain */ + 2'), null);
  // review round 3: an inner opener can SHARE its '*' with the first closer, so the comment looks closed early to a scanner that does not nest
  for (const evil of ["SELECT 1 /* /*/ ' */ */ ; DROP TABLE x; --'", "SELECT 1 /*/*/ */ ; DROP TABLE x", "SELECT 1 /* a /*/ b */ c */"]) assert.ok(v(evil), 'view rejected: ' + evil);
  for (const fine of ['SELECT 1 /**/', 'SELECT 1 /***/', 'SELECT 1 /* a * b / c */', 'SELECT 1 /* x */ /* y */', 'SELECT 1 /* a */ + /* b */ 2']) assert.strictEqual(v(fine), null, 'still fine: ' + fine);
  for (const evil of ["SELECT 1--1; DROP TABLE t", "SELECT 1 /*! ; DROP TABLE t */", "SELECT 1 /*M! ; DROP TABLE t */", "SELECT 1 # '\n; DROP TABLE t; # '", "SELECT 'a\\'' ; DROP TABLE x; -- '", "SELECT $$'$$; DROP TABLE x; --'"])
    assert.ok(v(evil), 'view rejected: ' + JSON.stringify(evil));
  assert.strictEqual(v("SELECT 1 -- note\n"), null); assert.strictEqual(v("SELECT '\\d+'"), null, 'regex-style backslashes that both engines read the same are fine');
  assert.strictEqual(v('SELECT 1;'), null); assert.strictEqual(v('  -- note\nSELECT 1'), null); assert.strictEqual(v('(SELECT 1)'), null);
  assert.strictEqual(v("SELECT ';'"), null); assert.strictEqual(v('WITH a AS (SELECT 1) SELECT * FROM a'), null); assert.strictEqual(v('   '), null, 'empty is skipped, not an error');
  assert.ok(/second statement/.test(v('SELECT 1; DROP TABLE x'))); assert.ok(/must start/.test(v('DROP TABLE x'))); assert.ok(/must start/.test(v('DELETE FROM t')));

  const mk = () => ({ e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }], r: [], views: [] });
  for (const [label, poke] of [
    ['type', M => { M.e[0].a[0].t = 'INT); DROP TABLE a; --'; }],
    ['pt override', M => { M.e[0].a[0].pt = { postgres: 'INT; DROP TABLE a' }; }],
    ['default', M => { M.e[0].a[0].def = "1; DELETE FROM a"; }],
    ['view', M => { M.views = [{ id: 'v', n: 'V', sql: 'SELECT 1; DROP TABLE a', x: 0, y: 0 }]; }],
  ]) {
    const M = mk(); poke(M);
    assert.ok(/unsafe SQL/.test(m.validate(M)), label + ' rejected by validate');
    assert.throws(() => ddl.sql(M, 'postgres'), /Refusing to export/, label + ' refused by sql() even if validate was bypassed');
    assert.ok(ddl.lint(M).some(x => x.level === 'error' && /Unsafe SQL/.test(x.msg)), label + ' flagged by lint');
  }
  const D = mk(); D.e[0].a[0].def = "'a;b'::text";
  assert.strictEqual(m.validate(D), null, 'a ; inside a string literal is fine');
  assert.ok(ddl.sql(D, 'postgres').includes("DEFAULT 'a;b'::text"));
}

// names may not contain control characters (they end up in SQL comments and labels)
{
  const base = () => ({ e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'a1', n: 'id' }] }], r: [], views: [] });
  for (const poke of [M => { M.e[0].n = 'x\nDROP TABLE y; --'; }, M => { M.e[0].a[0].n = 'a\u2028b'; }, M => { M.e[0].pn = 'p\rq'; }, M => { M.e[0].a[0].pn = 'n\u0000'; },
    M => { M.views.push({ id: 'v', n: 'v\n', sql: 'SELECT 1', x: 0, y: 0 }); }, M => { M.name = 'm\n'; }]) {
    const M = base(); poke(M); assert.ok(m.validate(M), 'control character rejected: ' + JSON.stringify(poke.toString().slice(0, 50)));
  }
  const ok = base(); ok.e[0].n = 'Café – "quoted" name'; ok.e[0].d = 'Multi-line\ndescriptions are fine'; assert.strictEqual(m.validate(ok), null);
}

// --- generated constraint names (PK1, RefCustomer31): stable numbers, written as modelled, quoted only when needed ---
{
  const mk = () => { const M = fresh(ent('Customer', 'c'), ent('Order', 'o'), ent('Order Line', 'l')); m.addRel(M, 'c', 'o'); m.addRel(M, 'o', 'l', { ident: true }); m.syncFks(M); return M; };
  const M = mk(), pks = x => ddl.toSchema(x, 'postgres').tables.map(t => [t.name, t.pkName]), fks = x => ddl.toSchema(x, 'postgres').tables.flatMap(t => t.fks.map(f => f.name));
  assert.deepStrictEqual(pks(M), [['Customer', 'PK1'], ['Order', 'PK2'], ['Order Line', 'PK3']]);
  assert.deepStrictEqual(fks(M), ['RefCustomer1', 'RefOrder2']);
  M.e.reverse(); assert.deepStrictEqual(pks(M).sort((x, y) => x[0].localeCompare(y[0])), [['Customer', 'PK1'], ['Order', 'PK2'], ['Order Line', 'PK3']], 'reordering the entities does not renumber them');
  M.e.push(ent('Alpha', 'a')); m.syncFks(M); assert.strictEqual(M.e.find(e => e.id === 'a').no, 4, 'a new entity takes the next number; nothing else moves');
  const sql = ddl.sql(M, 'postgres'); has(sql, 'CREATE TABLE "Customer"('); has(sql, 'CREATE TABLE "Order"('); has(sql, 'CREATE TABLE "Order Line"('); has(sql, 'ALTER TABLE "Order" ADD CONSTRAINT "RefCustomer1" \n    FOREIGN KEY ("Customer_id")');
  const dup = mk(); dup.e[2].no = 2; dup.e[1].no = 2; m.syncFks(dup); assert.strictEqual(new Set(dup.e.map(e => e.no)).size, 3, 'two entities with the same number (a merge) are renumbered');
  const P = mk(); const clip = m.copyEntities(P, ['c']); const made = m.pasteEntities(P, clip); assert.ok(P.e.find(e => e.id === made[0]).no === undefined, 'a pasted entity gets a fresh number at the next sync'); m.syncFks(P); assert.strictEqual(new Set(P.e.map(e => e.no)).size, P.e.length);
  const R = rvParse('CREATE TABLE a (id INT, CONSTRAINT PK7 PRIMARY KEY (id));\nCREATE TABLE "My Child" (id INT, a_id INT, CONSTRAINT PK9 PRIMARY KEY (id));\nALTER TABLE "My Child" ADD CONSTRAINT Refa4 FOREIGN KEY (a_id) REFERENCES a (id);', 'postgres');
  assert.deepStrictEqual(R.e.map(e => e.no), [7, 9], 'a script keeps its constraint numbers'); assert.strictEqual(R.r[0].no, 4);
  has(ddl.sql(R, 'postgres'), 'CONSTRAINT "PK9" PRIMARY KEY (id)'); has(ddl.sql(R, 'postgres'), 'ADD CONSTRAINT "Refa4" \n    FOREIGN KEY (a_id)');
}
// --- names that differ only in case collide (the database folds unquoted names); keywords and spaces are quoted, plain names are not ---
{
  const M = fresh(ent('Customer', 'c'), ent('customer', 'c2')); const l = ddl.lint(M, 'oracle');
  assert.ok(l.some(x => /Two entities map to table/.test(x.msg)), 'case-only collision on Oracle'); assert.ok(ddl.lint(M, 'postgres').some(x => /Two entities map to table/.test(x.msg)), 'and on Postgres');
  assert.deepStrictEqual(['Customer', 'Order', 'Customer Order', '2nd', 'select', 'a.b'].map(n => ddl.quoteId('postgres', n)), ['"Customer"', '"Order"', '"Customer Order"', '"2nd"', 'select', 'a.b'], 'PostgreSQL: quoted for upper case, spaces or a leading digit; a reserved word is not quoted by default');
  assert.deepStrictEqual(['select', 'plain'].map(n => ddl.quoteId('postgres', n, { quote: true, quoteMode: 'conflict' })), ['"select"', 'plain'], 'Enclose Names That Conflict: reserved words too'); assert.strictEqual(ddl.quoteId('oracle', 'Customer', { quote: true }), '"Customer"', 'Enclose All Names');
  assert.strictEqual(ddl.quoteId('mysql', 'Order Line'), '`Order Line`'); assert.strictEqual(ddl.quoteId('sqlserver', 'Order Line'), '[Order Line]'); assert.strictEqual(ddl.quoteId('oracle', 'Customer'), 'Customer', 'not upper-cased');
}
// --- identifying relationships are always mandatory ---
{
  const M = fresh(ent('p', 'p'), ent('c', 'c')); const r = m.addRel(M, 'p', 'c', { ident: true, opt: true }); assert.strictEqual(r.opt, false, 'identifying + optional becomes mandatory');
  const N = fresh(ent('p', 'p'), ent('c', 'c')); const r2 = m.addRel(N, 'p', 'c', { opt: true }); assert.strictEqual(r2.opt, true); m.setIdent(N, r2.id, true); assert.strictEqual(r2.opt, false, 'making a relationship identifying makes it mandatory');
}
console.log('safety ok');
