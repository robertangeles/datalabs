// run: node test/compare.test.js — diff / script / merge on models (no database needed).
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), CMP = require('../compare.js');
const { sample, clone, find, att } = require('./fixtures');
const kinds = items => items.map(i => i.kind).sort().join();
const diff = (A, B, d) => CMP.diffSchemas(ddl.toSchema(A, d), ddl.toSchema(B, d), d, { compareViewSql: true }).items;

// ---- normDef: engines spell the same default differently
{
  const n = CMP.normDef, same = (a, b) => assert.strictEqual(n(a), n(b), `${a} == ${b}`), diffr = (a, b) => assert.notStrictEqual(n(a), n(b), `${a} != ${b}`);
  same("'new'::text", "'new'"); same('(0)::numeric', '0'); same('NOW()', 'CURRENT_TIMESTAMP'); same('current_timestamp()', 'CURRENT_TIMESTAMP'); same('((1))', '1'); same(undefined, '');
  same('NOW(6)', 'CURRENT_TIMESTAMP(6)'); same('NOW(0)', 'NOW()');
  diffr("'NOW(6)'", 'NOW(6)'); diffr('NOW(6) + 1', 'NOW(6)');
  same("'x'::character varying", "'x'");
  same('0.00', '0'); same('1.500', '1.5'); same('-2.0', '-2'); diffr('1.5', '15'); diffr('10', '1'); // a DECIMAL(10,2) default 0 is stored as 0.00
  diffr("'A'", "'a'"); diffr('1', '2'); diffr("'a b'", "'a  b'"); diffr('now()', 'null_default');
}

// MySQL DDL adds the column's precision to NOW(); comparing it back must be a no-op.
{
  const schema = def => ({ tables: [{ name: 'Event', columns: [{ name: 'at', type: 'DATETIME(6)', def, nullable: true }], pk: [], uniques: [], indexes: [], fks: [] }], views: [] });
  const changes = (from, to) => CMP.diffSchemas(schema(from), schema(to), 'mysql').items;
  assert.deepStrictEqual(changes('NOW()', 'NOW(6)'), []);
  assert.strictEqual(changes('(NOW(3))', '(NOW(6))').length, 1, 'expression precision changes on the same DATETIME(6) column');
  assert.strictEqual(changes('(( NOW(3) ))', '(CURRENT_TIMESTAMP(6))').length, 1);
  assert.strictEqual(changes('(NOW(3))', 'NOW(6)').length, 1);
  assert.deepStrictEqual(changes('(( NOW(6) ))', '(CURRENT_TIMESTAMP(6))'), []);
  assert.deepStrictEqual(changes('(NOW())', '(NOW(0))'), []);
}

// ---- a schema read from a live MySQL server has no model keys: it cannot tell UNIQUE from a unique index, and it holds an index named as each foreign key (the server makes it, even for MyISAM, which drops the key)
{
  const A = sample(), B = clone(A), S = ddl.toSchema(A, 'mysql'), live = clone(S), D = (x, y) => CMP.diffSchemas(x, y, 'mysql').items.map(i => i.label);
  for (const t of live.tables) { delete t.key; t.indexes = t.indexes.filter(i => !i.unique).concat(t.fks.map(k => ({ name: k.name, cols: k.cols, unique: false }))); }
  live.tables.find(t => t.name === 'Product').uniques.push({ name: 'ix_product_sku', cols: ['Sku'] });
  assert.deepStrictEqual(D(live, S), [], 'the live schema equals the model it was made from'); assert.deepStrictEqual(D(S, live), [], 'and the other way');
  m.detachRel(B, B.r.find(r => r.p === 'cust' && r.c === 'person').id);
  assert.deepStrictEqual(D(live, ddl.toSchema(B, 'mysql')), ['Drop foreign key Person(Customer_Id) → Customer', 'Drop index RefCustomer6 on Person'], 'a key that goes takes its index with it');
  const noFk = clone(live); noFk.tables.forEach(t => { t.fks = []; }); // MyISAM: the indexes are there, the keys are not
  assert.deepStrictEqual(D(noFk, S).every(l => /^Add foreign key/.test(l)), true, 'only the keys are missing');
  assert.strictEqual(D(noFk, S).length, 8, 'and all eight of them (every() alone is true for an empty diff)');
}

// ---- MySQL temporal class conversions require a reviewed migration, including with Rebuild enabled.
{
  const S = type => ({ tables: [{ name: 'Event', columns: [{ name: 'at', type, nullable: true }], pk: [], uniques: [], indexes: [], fks: [] }], views: [] });
  for (const [a, b] of [['TIMESTAMP(3)', 'DATETIME(6)'], ['DATETIME(6)', 'TIMESTAMP(3)']]) {
    const from = S(a), items = CMP.diffSchemas(from, S(b), 'mysql').items;
    for (const r of [CMP.scriptFor(items, 'mysql'), ...[false, true].map(rebuild => CMP.modifyScript(items, 'mysql', { target: from, rebuild }))]) {
      assert.strictEqual(r.manual.length, 1, r.sql);
      assert.match(r.manual[0], /session.*time_zone.*data loss/);
      assert.doesNotMatch(r.sql, /^(ALTER|RENAME|CREATE|INSERT|DROP)\b/m);
    }
  }
  const from = S('DATETIME(3)'), items = CMP.diffSchemas(from, S('DATETIME(6)'), 'mysql').items;
  assert.match(CMP.scriptFor(items, 'mysql').sql, /^ALTER TABLE .* MODIFY COLUMN .*DATETIME\(6\)/m);
}

// MySQL MODIFY (including a definition-only change) restates the whole type even when Datatype is off.
{
  const schema = (type, other, props = {}) => ({ tables: [{ name: 'Event', columns: [{ name: 'at', type, nullable: true, ...props }, { name: 'n', type: other }], pk: [], uniques: [], indexes: [], fks: [] }], views: [], has: { comments: true } });
  const selected = (...ids) => ({ props: new Set(['tbl', 'col', ...ids]) });
  const scripts = (items, from) => [CMP.scriptFor(items, 'mysql'), ...[false, true].map(rebuild => CMP.modifyScript(items, 'mysql', { target: from, rebuild, rand: () => 'abcd1234' }))];
  const cases = [];
  for (const [a, b] of [['TIMESTAMP(3)', 'DATETIME(6)'], ['DATETIME(6)', 'TIMESTAMP(3)']]) {
    const from = schema(a, 'INT');
    for (const [prop, change] of [['col.nullability', { nullable: false }], ['col.definition', { comment: 'updated' }], ['col.default', { def: 'CURRENT_TIMESTAMP' }]]) {
      const items = CMP.diffSchemas(from, schema(b, 'INT', change), 'mysql', selected(prop)).items;
      assert.strictEqual(items.length, 1, prop);
      for (const r of scripts(items, from)) cases.push([`${a} → ${b}: ${prop}`, r]);
      // An unrelated selected change can trigger a rebuild even though this row has no changes.type.
      const withRebuild = CMP.diffSchemas(from, schema(b, 'BIGINT', change), 'mysql', selected(prop, 'col.datatype')).items;
      const other = withRebuild.find(i => i.ops.some(o => o.op === 'alterColumn' && o.to.name === 'n'));
      assert.ok(other, 'selected datatype change on n');
      cases.push([`${a} → ${b}: ${prop} with a selected rebuild`, CMP.modifyScript([...items, other], 'mysql', { target: from, rebuild: true, rand: () => 'abcd1234' })]);
      const clean = CMP.modifyScript([other], 'mysql', { target: from, rebuild: true, rand: () => 'abcd1234' });
      assert.deepStrictEqual(clean.manual, [], clean.sql);
      assert.ok(clean.sql.includes(a) && !clean.sql.includes(b) && /^INSERT INTO Event/m.test(clean.sql), clean.sql);
    }
  }
  const escaped = cases.filter(([, r]) => r.manual.length !== 1 || !/Datatype.*not selected/.test(r.manual[0]) || /^(ALTER|RENAME|CREATE|INSERT|DROP)\b/m.test(r.sql));
  assert.deepStrictEqual(escaped.map(([n]) => n), [], escaped.map(([n, r]) => n + '\n' + r.sql).join('\n'));
}

// ---- MySQL refuses to change a column a foreign key uses (ERROR 1833, 3780) and DROP PRIMARY KEY beside an AUTO_INCREMENT column (1075): the script drops those keys first and adds them back, and joins the key change
{
  const A = sample(), B = clone(A), script = (x, y) => CMP.scriptFor(CMP.diffSchemas(ddl.toSchema(x, 'mysql'), ddl.toSchema(y, 'mysql'), 'mysql').items, 'mysql').sql.split('\n').filter(l => /^(ALTER|DROP)/.test(l));
  delete att(B, 'cust', 'Id').ai; att(B, 'cust', 'Id').t = 'BIGINT'; // the column of two foreign keys changes twice (type, auto-increment): each key is dropped once and added once
  const st = script(A, B), at = re => st.findIndex(l => re.test(l)), drops = st.filter(l => / DROP FOREIGN KEY /.test(l)), adds = st.filter(l => / ADD CONSTRAINT /.test(l));
  assert.deepStrictEqual([drops.length, adds.length], [2, 2], st.join('\n')); assert.ok(at(/DROP FOREIGN/) < at(/MODIFY COLUMN Id /) && at(/MODIFY COLUMN Id /) < at(/MODIFY COLUMN Customer_Id /) && at(/MODIFY COLUMN Customer_Id /) < at(/ADD CONSTRAINT/), st.join('\n'));
  const P = clone(A); att(P, 'prod', 'Sku').t = 'VARCHAR(30)'; assert.deepStrictEqual(script(A, P).filter(l => /FOREIGN/.test(l)), [], 'a column no key uses: no key is touched');
  const K = ats => ({ v: 2, e: [{ id: 't', n: 'T', x: 0, y: 0, a: ats }], r: [], views: [] }), k = (n, o = {}) => ({ id: n, n, t: 'INTEGER', pk: false, ...o });
  assert.deepStrictEqual(script(K([k('a', { pk: true, ai: true }), k('b', { pk: true })]), K([k('a', { ai: true, pk: true }), k('b', { nn: true })])), ['ALTER TABLE T DROP PRIMARY KEY, ADD PRIMARY KEY (a);'], 'one statement, the AUTO_INCREMENT column stays in a key');
  assert.deepStrictEqual(script(K([k('a', { pk: true }), k('b', { pk: true })]), K([k('a', { pk: true }), k('b', { nn: true })])), ['ALTER TABLE T DROP PRIMARY KEY;', 'ALTER TABLE T ADD PRIMARY KEY (a);'], 'no AUTO_INCREMENT: as before');
  const gone = CMP.scriptFor(CMP.diffSchemas(ddl.toSchema(K([k('a', { pk: true, ai: true })]), 'mysql'), ddl.toSchema(K([k('a', { ai: true })]), 'mysql'), 'mysql').items, 'mysql');
  assert.ok(gone.manual.length === 1 && /AUTO_INCREMENT/.test(gone.manual[0]) && !/DROP PRIMARY KEY;/.test(gone.sql), 'no valid script: a MANUAL note, not SQL the server refuses');
  assert.deepStrictEqual(script(K([k('a', { pk: true, ai: true }), k('b')]), K([k('a'), k('b', { pk: true, ai: true })])).slice(-3), ['ALTER TABLE T DROP PRIMARY KEY, ADD PRIMARY KEY (b);', 'ALTER TABLE T MODIFY COLUMN b INT AUTO_INCREMENT;', 'ALTER TABLE T MODIFY COLUMN a INT;'], 'a column becomes AUTO_INCREMENT after its key exists, and the column that left the key allows NULL after it');
}

// ---- MySQL, against a live database (no ids): the AUTO_INCREMENT key column renamed is a rename, never DROP COLUMN + ADD COLUMN ... AUTO_INCREMENT (ERROR 1075, and the data is lost); a column that leaves the key is modified after the key changes;
// ---- an index a foreign key needs is not dropped under it (ERROR 1553); a renamed foreign key that is also dropped and added back is added once. Real servers: test/mysql.engine.js (both generators).
{
  const A = sample(), B = clone(A), strip = S => { const L = clone(S); for (const t of L.tables) { delete t.key; t.columns.forEach(c => delete c.key); } return L; }, both = items => [CMP.scriptFor(items, 'mysql'), CMP.modifyScript(items, 'mysql', { target: strip(ddl.toSchema(A, 'mysql')), pre: false, post: false })];
  att(B, 'cust', 'Id').n = 'CustId';
  const live = strip(ddl.toSchema(A, 'mysql')), r = CMP.diffSchemas(live, ddl.toSchema(B, 'mysql'), 'mysql');
  assert.deepStrictEqual(r.items.map(i => i.kind), ['rename-column'], r.items.map(i => i.label).join('\n'));
  assert.ok(/probable rename/.test(r.items[0].note), r.items[0].note);
  for (const { sql } of both(r.items)) assert.ok(/RENAME COLUMN Id TO CustId;/.test(sql) && !/DROP COLUMN|ADD COLUMN|DROP FOREIGN/.test(sql), sql);
  const T = clone(B); att(T, 'cust', 'CustId').t = 'BIGINT'; // another type: not the same column, so no guess
  assert.ok(CMP.diffSchemas(live, ddl.toSchema(T, 'mysql'), 'mysql').items.some(i => i.kind === 'drop-column'), 'a different type is not a rename');
  const mm = CMP.diffSchemas(ddl.toSchema(A, 'mysql'), ddl.toSchema(B, 'mysql'), 'mysql').items; assert.deepStrictEqual(mm.map(i => i.kind), ['rename-column'], 'two models: matched by id, as before'); assert.ok(!mm[0].note);

  const K = ats => ({ v: 2, e: [{ id: 't', n: 'T', x: 0, y: 0, a: ats }], r: [], views: [] }), k = (n, o = {}) => ({ id: n, n, t: 'INTEGER', pk: false, ...o });
  // not a rename (the pairing needs ONE key column gone, ONE arrived, of the same type, auto-increment flag and place in the key): these stay DROP COLUMN + ADD COLUMN
  for (const [why, x, y] of [['a composite key with two renamed key columns', [k('a', { pk: true }), k('b', { pk: true })], [k('c', { pk: true }), k('d', { pk: true })]],
    ['the same type at another place in the key', [k('a', { pk: true }), k('b', { pk: true })], [k('c', { pk: true }), k('a', { pk: true })]],
    ['auto-increment differs', [k('a', { pk: true, ai: true })], [k('b', { pk: true })]]]) {
    const kinds2 = CMP.diffSchemas(strip(ddl.toSchema(K(x), 'mysql')), ddl.toSchema(K(y), 'mysql'), 'mysql').items.map(i => i.kind);
    assert.ok(kinds2.includes('drop-column') && kinds2.includes('add-column') && !kinds2.includes('rename-column'), `${why}: ${kinds2}`);
  }
  for (const { sql } of both(CMP.diffSchemas(ddl.toSchema(K([k('a', { pk: true, ai: true }), k('b', { nn: true })]), 'mysql'), ddl.toSchema(K([k('a'), k('b', { pk: true })]), 'mysql'), 'mysql').items)) {
    const st = sql.split('\n').filter(l => /^ALTER/.test(l)); assert.deepStrictEqual([st[st.length - 2], st[st.length - 1]], ['ALTER TABLE T DROP PRIMARY KEY, ADD PRIMARY KEY (b);', 'ALTER TABLE T MODIFY COLUMN a INT;'], 'NULL is set once the key no longer holds the column: ' + sql);
  }

  const col = (name, o = {}) => ({ name, type: 'int', nullable: false, ...o }), tbl = (name, columns, o = {}) => ({ name, columns, pk: [], uniques: [], indexes: [], fks: [], ...o });
  const S = (cUniq, fks, pUniq = []) => ({ tables: [tbl('p', [col('id'), col('alt')], { pk: ['id'], uniques: pUniq }), tbl('c', [col('id'), col('k')], { pk: ['id'], uniques: cUniq, fks })], views: [], has: { names: true } });
  const fk = n => ({ name: n, cols: ['k'], refTable: 'p', refCols: ['id'] }), seq = items => CMP.scriptFor(items, 'mysql').sql.split('\n').filter(l => /^ALTER/.test(l));
  assert.deepStrictEqual(seq(CMP.diffSchemas(S([{ name: 'uq_k', cols: ['k'] }], [fk('f_k')]), S([], [fk('f_k')]), 'mysql').items), ['ALTER TABLE c DROP FOREIGN KEY f_k;', 'ALTER TABLE c DROP INDEX uq_k;', 'ALTER TABLE c ADD CONSTRAINT f_k FOREIGN KEY (k) REFERENCES p(id);'], 'the key under a unique key goes first and comes back');
  const withIdx = S([{ name: 'uq_k', cols: ['k'] }], [fk('f_k')]); withIdx.tables[1].indexes = [{ name: 'ix_k', cols: ['k', 'id'], unique: false }];
  const keep = clone(withIdx); keep.tables[1].uniques = []; assert.deepStrictEqual(seq(CMP.diffSchemas(withIdx, keep, 'mysql').items), ['ALTER TABLE c DROP INDEX uq_k;'], 'another index serves the key: dropped as it is');
  // a key to a unique column of another table: the unique key goes while the key stays: no valid script
  const ref = pu => S([], [{ name: 'f_a', cols: ['k'], refTable: 'p', refCols: ['alt'] }], pu);
  const gone = CMP.scriptFor(CMP.diffSchemas(ref([{ name: 'uq_alt', cols: ['alt'] }]), ref([]), 'mysql').items, 'mysql');
  assert.ok(gone.manual.length === 1 && /needs an index/.test(gone.manual[0]) && !/DROP INDEX/.test(gone.sql), gone.sql);
  const both2 = CMP.scriptFor(CMP.diffSchemas(ref([{ name: 'uq_alt', cols: ['alt'] }]), S([], []), 'mysql').items, 'mysql'); assert.deepStrictEqual([both2.manual.length, /DROP FOREIGN KEY f_a;\nALTER TABLE p DROP INDEX uq_alt;/.test(both2.sql.replace(/\n+/g, '\n'))], [0, true], 'the key goes too: dropped first, as before');

  // a foreign key of another table needs the index that is rebuilt, and the target has no key on those columns: the drop is MANUAL, and so is the index that replaces it (written, it is ERROR 1061: the old one is still there; real server: test/mysql.engine.js)
  const IX = cols => { const x = ref([]); x.tables[0].indexes = [{ name: 'ix_alt', cols, unique: false }]; return x; }, rb = CMP.diffSchemas(IX(['alt']), IX(['alt', 'id']), 'mysql').items;
  assert.deepStrictEqual(rb.map(i => i.kind), ['alter-index']);
  for (const r of [CMP.scriptFor(rb, 'mysql'), CMP.modifyScript(rb, 'mysql', { target: IX(['alt']), rebuild: true, pre: false, post: false })]) assert.ok(r.manual.length === 2 && /refuses to drop index ix_alt/.test(r.manual[0]) && /ix_alt of p is not created/.test(r.manual[1]) && !/CREATE INDEX|DROP INDEX/.test(r.sql), r.sql);
  const rt = (x, ty) => { const y = IX(x); y.tables[0].columns.push(col('z', { type: ty })); return y; }, rbt = CMP.diffSchemas(rt(['alt'], 'int'), rt(['alt', 'id'], 'bigint'), 'mysql').items; // the table is rebuilt: it is created again, so the replacement is written (before the keys come back)
  assert.ok(/CREATE INDEX ix_alt ON p\(alt, id\);/.test(CMP.modifyScript(rbt, 'mysql', { target: rt(['alt'], 'int'), rebuild: true, pre: false, post: false, rand: () => 'abcd1234' }).sql), 'a rebuilt table gets its replacement index');

  // a foreign key renamed and also bounced (its referenced column changes type): dropped once, added once under the new name
  const C = clone(A); att(C, 'cust', 'Id').t = 'BIGINT'; const to = ddl.toSchema(C, 'mysql'); to.tables.find(t => t.name === 'Customer Order').fks[0].name = 'RenamedFk';
  const items = CMP.diffSchemas(ddl.toSchema(A, 'mysql'), to, 'mysql', { props: CMP.defaultProps(), cur: 'from' }).items, st = seq(items).filter(l => /RefCustomer1|RenamedFk/.test(l));
  assert.deepStrictEqual(st, ['ALTER TABLE `Customer Order` DROP FOREIGN KEY RefCustomer1;', 'ALTER TABLE `Customer Order` ADD CONSTRAINT RenamedFk FOREIGN KEY (Customer_Id) REFERENCES Customer(Id);'], st.join('\n'));
  // merged into a model, the same items still rename the key (the script absorbs the rename into the key's drop and add; a model has no such pair)
  const MM = clone(A); CMP.applyToModel(MM, items, 'mysql'); assert.ok(MM.r.some(r => r.cname === 'RenamedFk'), 'the merge renames the relationship');
}

// ---- MySQL, a schema read live: what the importer cannot read, indexes dropped together, a key that comes back as it was, the engine and the header (real servers: test/mysql.engine.js, `live`)
{
  const col = (name, o = {}) => ({ name, type: 'int', nullable: false, ...o }), tbl = (name, columns, o = {}) => ({ name, columns, pk: [], uniques: [], indexes: [], fks: [], ...o });
  const both = (items, live) => [CMP.scriptFor(items, 'mysql'), CMP.modifyScript(items, 'mysql', { target: live, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' })];
  const stmts = r => r.sql.split('\n').filter(l => /^(ALTER|DROP|CREATE|RENAME)/.test(l)), D = (a, b, o) => CMP.diffSchemas(a, b, 'mysql', o).items;
  const P = () => tbl('p', [col('id')], { pk: ['id'] }), fkK = o => ({ name: 'f', cols: ['k'], refTable: 'p', refCols: ['id'], ...o });
  const C = o => tbl('c', [col('id'), col('k', { nullable: true })], { pk: ['id'], ...o }), S = (...tables) => ({ tables, views: [], has: { names: true } });

  // an index of the database that the importer skips (descending, prefix, expression, FULLTEXT) is not absent: CREATE INDEX of its name would be refused (ERROR 1061); a table that is rebuilt anyway has lost it, so the index is written there
  const live = S(P(), C({ unread: [{ text: 'index ix (descending)', index: 'ix' }] })), want = S(P(), C({ indexes: [{ name: 'ix', cols: ['k'], unique: false }] })), it = D(live, want);
  assert.deepStrictEqual(it.map(i => i.kind), ['add-index']);
  for (const r of both(it, live)) assert.ok(r.manual.length === 1 && /Index ix of c is not created.*cannot read \(index ix \(descending\)\).*1061/.test(r.manual[0]) && !/CREATE INDEX/.test(r.sql), r.sql);
  const typed = S(P(), C({ unread: live.tables[1].unread })); typed.tables[1].columns[1].type = 'bigint';
  assert.ok(/CREATE INDEX ix ON c\(k\);/.test(CMP.modifyScript(D(typed, want), 'mysql', { target: typed, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' }).sql), 'a rebuilt table is a new table: no old index of that name');
  // a hidden (INVISIBLE / IGNORED) index stays hidden when it is rebuilt, in a script and in a rebuilt table
  const hid = (word, cols) => S(P(), C({ indexes: [{ name: 'ix', cols, unique: false, ...(word ? { hidden: word } : {}) }] }));
  for (const w of ['INVISIBLE', 'IGNORED']) {
    const [a, b] = both(D(hid(w, ['k']), hid(undefined, ['k', 'id'])), hid(w, ['k'])); assert.ok(a.sql.includes(`CREATE INDEX ix ON c(k, id) ${w};`) && b.sql.includes(`CREATE INDEX ix ON c(k, id) ${w};`), a.sql + b.sql);
    const t2 = hid(w, ['k']); t2.tables[1].columns[0].type = 'bigint'; assert.ok(CMP.modifyScript(D(hid(w, ['k']), t2), 'mysql', { target: hid(w, ['k']), rebuild: true, pre: false, post: false, rand: () => 'abcd1234' }).sql.includes(`CREATE INDEX ix ON c(k) ${w};`), 'a rebuilt table keeps the index hidden');
  }
  assert.ok(!/INVISIBLE|IGNORED/.test(both(D(hid(undefined, ['k']), hid(undefined, ['k', 'id'])), hid(undefined, ['k']))[0].sql), 'a visible index is written as before');

  // two redundant indexes under a foreign key are both dropped: neither serves the key any more, so it is dropped first and added back (else the second DROP is ERROR 1553)
  const two = S(P(), C({ fks: [fkK()], uniques: [{ name: 'uq', cols: ['k', 'id'] }], indexes: [{ name: 'ix', cols: ['k'], unique: false }] })), none = S(P(), C({ fks: [fkK()] }));
  for (const r of both(D(two, none), two)) { const s = stmts(r); assert.ok(s[0] === 'ALTER TABLE c DROP FOREIGN KEY f;' && s[s.length - 1] === 'ALTER TABLE c ADD CONSTRAINT f FOREIGN KEY (k) REFERENCES p(id);' && s.length === 4, r.sql); }
  const one = clone(two); one.tables[1].indexes = []; // (only one of the two is dropped: the other still serves the key)
  for (const r of both(D(two, clone(one)), two)) assert.ok(!/FOREIGN KEY/.test(r.sql), r.sql);

  // a key that is dropped and added back around a column change comes back as the database has it: not as the target defines it (an unticked rename, an action the target changed), and with its actions (read as words)
  const live3 = S(P(), C({ fks: [fkK({ name: 'f_old', onDelete: 'CASCADE', onUpdate: 'RESTRICT' })] })), tgt3 = S(tbl('p', [col('id', { type: 'bigint' })], { pk: ['id'] }), C({ fks: [fkK({ name: 'f_new', onDelete: 'SN' })] })); // (the database has int and its actions as words; the target has bigint, another name and action)
  tgt3.tables[1].columns[1].type = 'bigint'; const all = D(live3, tgt3, { props: CMP.defaultProps(), cur: 'from' });
  assert.deepStrictEqual(all.map(i => i.kind).sort(), ['alter-column', 'alter-column', 'rename-constraint']);
  const typeOnly = all.filter(i => i.kind === 'alter-column'), add = r => stmts(r).filter(l => /ADD CONSTRAINT/.test(l));
  for (const r of [CMP.scriptFor(typeOnly, 'mysql')]) assert.deepStrictEqual(add(r), ['ALTER TABLE c ADD CONSTRAINT f_old FOREIGN KEY (k) REFERENCES p(id) ON DELETE CASCADE ON UPDATE RESTRICT;'], r.sql);
  assert.deepStrictEqual(add(CMP.scriptFor(all, 'mysql')), ['ALTER TABLE c ADD CONSTRAINT f_new FOREIGN KEY (k) REFERENCES p(id) ON DELETE CASCADE ON UPDATE RESTRICT;'], 'a ticked rename is applied; the actions stay the database\'s');
  assert.deepStrictEqual(add(CMP.modifyScript(typeOnly, 'mysql', { target: live3, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' })), ['ALTER TABLE c ADD CONSTRAINT f_old FOREIGN KEY (k) REFERENCES p(id) ON DELETE CASCADE ON UPDATE RESTRICT;'], 'the rebuilt tables: the same');
  // a key without a name cannot be dropped: one MANUAL note, and no key is added (it would be a second one beside the one that is still there)
  const un = S(P(), C({ fks: [fkK({ name: undefined })] })), un2 = S(Object.assign(P(), { columns: [col('id', { type: 'bigint' })] }), C({ fks: [fkK({ name: undefined })] })); un2.tables[1].columns[1].type = 'bigint';
  const ur = CMP.scriptFor(D(un, un2), 'mysql'); assert.ok(ur.manual.length === 1 && /name is unknown.*does not add it back/.test(ur.manual[0]) && !/FOREIGN KEY \(k\)/.test(ur.sql.replace(/^--.*$/gm, '')), ur.sql);

  // two rebuilt tables with a key between them: it is dropped and added back once (a second DROP FOREIGN KEY is ERROR 1091, a second ADD a duplicate key)
  const rb = x => S(tbl('p', [col('id'), col('x', { type: x })], { pk: ['id'] }), C({ fks: [fkK({ onDelete: 'CASCADE' })] })), cb = rb('int'), cb2 = rb('bigint'); cb.tables[1].columns.push(col('y')); cb2.tables[1].columns.push(col('y', { type: 'bigint' }));
  const rr = CMP.modifyScript(D(cb, cb2), 'mysql', { target: cb, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' });
  assert.deepStrictEqual([rr.sql.match(/DROP FOREIGN KEY f/g).length, (rr.sql.match(/ADD CONSTRAINT f FOREIGN KEY \(k\) REFERENCES p\(id\) ON DELETE CASCADE;/g) || []).length, rr.manual.length], [1, 1, 0], rr.sql);

  // the primary key is replaced and its AUTO_INCREMENT column dropped: the key goes with the column, so DROP PRIMARY KEY would fail (ERROR 1091)
  const ak = S(tbl('t', [col('a', { ai: true }), col('b')], { pk: ['a'] })), bk = S(tbl('t', [col('b')], { pk: ['b'] }));
  for (const r of both(D(ak, bk), ak)) assert.ok(stmts(r).includes('ALTER TABLE t ADD PRIMARY KEY (b);') && !/DROP PRIMARY KEY/.test(r.sql) && !r.manual.length, r.sql);
  const ak2 = S(tbl('t', [col('a', { ai: true }), col('c'), col('b')], { pk: ['a', 'c'] })), bk2 = S(tbl('t', [col('c'), col('b')], { pk: ['b'] })); // (a key column stays: the key is changed in one statement, as before)
  for (const r of both(D(ak2, bk2), ak2)) assert.ok(stmts(r).includes('ALTER TABLE t DROP PRIMARY KEY, ADD PRIMARY KEY (b);'), r.sql);

  // a foreign key to a table of the database that is not InnoDB is refused (ERROR 1824): MANUAL; a key on a MyISAM table is accepted by the server (and dropped), as before
  const my = (pe, ce) => S(Object.assign(P(), pe), Object.assign(C(), ce)), keyed = S(P(), C({ fks: [fkK()] }));
  for (const r of both(D(my({ engine: 'MyISAM' }, {}), keyed), my({ engine: 'MyISAM' }, {}))) assert.ok(r.manual.length === 1 && /p is a MyISAM table.*InnoDB.*1824/.test(r.manual[0]) && !/FOREIGN KEY \(k\)/.test(r.sql.replace(/^--.*$/gm, '')), r.sql);
  // a key on a MyISAM table: the server accepts the clause and drops it, so it is not written (it was offered forever): ONE note per table names the fix, in both directions the key is not an item, and an InnoDB table gets it
  { const L = my({ engine: 'MyISAM' }, { engine: 'MyISAM' }), it = D(L, keyed); assert.deepStrictEqual(it.map(i => i.label), ['Foreign keys of MyISAM table c cannot be stored (1)']);
    for (const r of both(it, L)) assert.ok(r.manual.length === 1 && /Table c is a MyISAM table.*\(f\).*ALTER TABLE c ENGINE=INNODB/.test(r.manual[0]) && !/ADD CONSTRAINT/.test(r.sql), r.sql);
    assert.deepStrictEqual(D(keyed, L), [], 'the key the MyISAM side lacks is not a difference to drop either'); assert.strictEqual(D(my({ engine: 'MyISAM' }, {}), keyed).length, 1, 'a key to a MyISAM table is the other note');
    assert.deepStrictEqual(D(my({}, {}), keyed).map(i => i.label), ['Add foreign key c(k) → p'], 'converted to InnoDB: the key is offered'); }
  // a rebuilt table keeps its engine, and says what the rebuild loses
  const mi = S(tbl('m', [col('id'), col('x', { nullable: true })], { pk: ['id'], engine: 'MyISAM', unread: [{ text: 'generated column g (its expression)' }, { text: 'index ft (FULLTEXT)', index: 'ft' }] })), mi2 = clone(mi); mi2.tables[0].columns[1].type = 'bigint';
  const mr = CMP.modifyScript(D(mi, mi2), 'mysql', { target: mi, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' });
  assert.ok(/\)ENGINE=MYISAM;/.test(mr.sql) && !/INNODB/.test(mr.sql) && mr.manual.length === 1 && /Table m is rebuilt.*generated column g \(its expression\); index ft \(FULLTEXT\)\. Re-create them by hand/.test(mr.manual[0]), mr.sql);
  assert.ok(/ENGINE=INNODB/.test(CMP.modifyScript(D(S(tbl('m', [col('id'), col('x', { nullable: true })], { pk: ['id'] })), mi2), 'mysql', { target: S(tbl('m', [col('id'), col('x', { nullable: true })], { pk: ['id'] })), rebuild: true, pre: false, post: false, rand: () => 'abcd1234' }).sql), 'an InnoDB table stays InnoDB');

  // a rebuilt table names every trigger and CHECK it loses (the importer keeps them in `unread`), not just the first few
  { const un = ['CHECK constraint ck1: (`x` > 0)', 'index a (prefix)', 'index b (prefix)', 'index c (prefix)', 'index d (prefix)', 'index e (prefix)', 'index f (prefix)', 'trigger trg_last (BEFORE INSERT): SET NEW.x = 1'];
    const m1 = S(tbl('m', [col('id'), col('x', { nullable: true })], { pk: ['id'], unread: un.map(text => ({ text })) })), m2 = clone(m1); m2.tables[0].columns[1].type = 'bigint';
    const r = CMP.modifyScript(D(m1, m2), 'mysql', { target: m1, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' }); assert.ok(r.manual.length === 1 && un.every(t => r.manual[0].includes(t)), r.manual.join('\n')); }
  // a key dropped around a primary key change comes back after the index the target creates on its old column (a server that accepts a key on a non-unique key: ERROR 1822 when it came back first, and the key stayed dropped)
  { const Sx = (fkAnyKey, ...t) => ({ ...S(...t), has: { names: true, ...(fkAnyKey && { fkAnyKey }) } }), kc = () => C({ fks: [fkK()], indexes: [{ name: 'f', cols: ['k'], unique: false }] });
    const pf = () => tbl('p', [col('id'), col('code')], { pk: ['id'] }), pt = (o, pk) => tbl('p', [col('id'), col('code')], { pk, ...o });
    const L = Sx(true, pf(), kc()), T = Sx(true, pt({ indexes: [{ name: 'ix_new', cols: ['id'], unique: false }] }, ['code']), kc());
    for (const r of both(D(L, T), L)) assert.ok(r.sql.indexOf('CREATE INDEX ix_new ON p(id);') > 0 && r.sql.indexOf('CREATE INDEX ix_new ON p(id);') < r.sql.indexOf('ADD CONSTRAINT f FOREIGN KEY'), r.sql);
    // a primary key that gets a column under a key of another table (MySQL 8.4 refuses the key back, ERROR 6125): MANUAL, nothing dropped; a server that takes the key as it is gets the plain script; a model or file is judged by the strict rule
    const L2 = a => Sx(a, pf(), kc()), T2 = a => Sx(a, pt({}, ['id', 'code']), kc());
    for (const strictSide of [false, undefined]) for (const r of both(D(L2(strictSide), T2(strictSide)), L2(strictSide))) assert.ok(r.manual.length === 1 && /primary key of p is not changed.*f.*6125/.test(r.manual[0]) && !/DROP|ADD/.test(r.sql.replace(/^--.*$/gm, '')), r.sql);
    for (const r of both(D(L2(true), T2(true)), L2(true))) assert.ok(r.manual.length === 0 && /DROP PRIMARY KEY/.test(r.sql) && /ADD CONSTRAINT f FOREIGN KEY/.test(r.sql), r.sql);
    // the same, the table being rebuilt (a type change of another column): the key cannot come back on the new table
    const px = (pk, t) => tbl('p', [col('id'), col('code'), col('x', { type: t, nullable: true })], { pk }), R1 = a => Sx(a, px(['id'], 'int'), kc()), R2 = a => Sx(a, px(['id', 'code'], 'bigint'), kc());
    const rb = a => CMP.modifyScript(D(R1(a), R2(a)), 'mysql', { target: R1(a), rebuild: true, pre: false, post: false, rand: () => 'abcd1234' });
    // (as the plain script: the key change is refused by one MANUAL note and the table is rebuilt with its old key, so the foreign key is dropped and comes back: nothing is lost)
    assert.ok(rb(false).manual.length === 1 && /primary key of p is not changed.*f.*6125/.test(rb(false).manual[0]) && /ADD CONSTRAINT f FOREIGN KEY/.test(rb(false).sql) && !/PRIMARY KEY \(id, code\)/.test(rb(false).sql), rb(false).sql);
    assert.ok(rb(true).manual.length === 0 && /ADD CONSTRAINT f FOREIGN KEY/.test(rb(true).sql), rb(true).sql);
    // a type change of the referenced key column together with the key change: the type change bounces the key, which then came back on a key that is not unique on exactly (id) (ERROR 6125; the rebuilt table took the new key): MANUAL in both scripts, the old key stays
    const tc = (pk, ty) => [tbl('p', [col('id', { type: ty }), col('code')], { pk }), tbl('c', [col('id'), col('k', { type: ty, nullable: true })], { pk: ['id'], fks: [fkK()], indexes: [{ name: 'f', cols: ['k'], unique: false }] })];
    { const W1 = Sx(false, ...tc(['id'], 'int')), W2 = Sx(false, ...tc(['id', 'code'], 'bigint')), rs = both(D(W1, W2), W1);
      for (const r of rs) assert.ok(r.manual.length === 1 && /primary key of p is not changed.*f.*6125/.test(r.manual[0]) && !/PRIMARY KEY \(id, code\)|ADD PRIMARY KEY/.test(r.sql) && /ADD CONSTRAINT f FOREIGN KEY/.test(r.sql), r.sql);
      assert.ok(/CREATE TABLE p\([^;]*PRIMARY KEY \(id\)\n/.test(rs[1].sql), rs[1].sql); }
    { const W1 = Sx(true, ...tc(['id'], 'int')), r = both(D(W1, Sx(true, ...tc(['id', 'code'], 'bigint'))), W1)[1]; assert.ok(r.manual.length === 0 && /PRIMARY KEY \(id, code\)/.test(r.sql), 'a server that takes the key as it is: the plain rebuild\n' + r.sql); } }
  // the only column of a table replaced: the new one is added before the old one is dropped (MySQL: ERROR 1090 when a table is left without columns)
  { const O = S(tbl('t1', [col('a')])), N = S(tbl('t1', [col('b', { type: 'varchar(10)' })]));
    for (const r of both(D(O, N), O)) assert.ok(r.sql.indexOf('ADD COLUMN b') > 0 && r.sql.indexOf('ADD COLUMN b') < r.sql.indexOf('DROP COLUMN a'), r.sql); }
  // a rebuilt table (type change) gets its named unique keys back under their names (ADD UNIQUE alone names the index after its first column)
  { const uq = ty => S(tbl('t1', [col('id'), col('x'), col('y', { type: ty, nullable: true })], { pk: ['id'], uniques: [{ name: 'uq_x', cols: ['x'] }, { name: 'uq_xy', cols: ['x', 'y'] }] })), L = uq('int'), r = both(D(L, uq('bigint')), L)[1];
    assert.deepStrictEqual(stmts(r).filter(s => /UNIQUE/.test(s)), ['ALTER TABLE t1 ADD CONSTRAINT uq_x UNIQUE (x);', 'ALTER TABLE t1 ADD CONSTRAINT uq_xy UNIQUE (x, y);'], r.sql); }
  // a rebuilt MyISAM table keeps its engine, and a comment that holds the text of the engine clause is not touched (the first match of that text was replaced)
  { const cm = 'see )ENGINE=INNODB note', my = (ty, o) => S(tbl('m', [col('id'), col('x', { nullable: true, comment: cm }), col('y', { type: ty, nullable: true })], { pk: ['id'], comment: cm, ...o })), L = my('int', { engine: 'MyISAM' }), r = both(D(L, my('bigint')), L)[1];
    assert.ok(/\)ENGINE=MYISAM\nCOMMENT='see \)ENGINE=INNODB note';/.test(r.sql) && r.sql.includes("COMMENT 'see )ENGINE=INNODB note',"), r.sql); }
  // an index named like the key that the target widens (the server may have made it, or a person: they cannot be told apart) is rebuilt with the key around it: CREATE INDEX of the taken name is ERROR 1061
  { const kc = cols => C({ fks: [fkK()], indexes: [{ name: 'f', cols, unique: false }] }), L = S(P(), kc(['k'])), T = S(P(), kc(['k', 'id'])), it2 = D(L, T);
    assert.deepStrictEqual(it2.map(i => i.kind), ['alter-index']);
    for (const r of both(it2, L)) assert.deepStrictEqual(stmts(r), ['ALTER TABLE c DROP FOREIGN KEY f;', 'DROP INDEX f ON c;', 'CREATE INDEX f ON c(k, id);', 'ALTER TABLE c ADD CONSTRAINT f FOREIGN KEY (k) REFERENCES p(id);'], r.sql);
    assert.deepStrictEqual(D(L, S(P(), kc(['k']))), [], "the key's own index, unchanged: nothing"); }

  // the header says, when keys are dropped and added back, that MySQL does not roll DDL back and which keys to run again; no note when there is no such pair
  const hs = both(typeOnly, live3), plain = both(D(S(P(), C()), S(P(), C({ indexes: [{ name: 'ix', cols: ['k'], unique: false }] }))), S(P(), C()));
  for (const r of hs) assert.ok(/^-- MySQL DDL is not transactional: this script drops and adds back the foreign key\(s\) c\.f_old\. If it stops part-way they stay dropped: run .*again\.$/m.test(r.sql), r.sql);
  for (const r of plain) assert.ok(!/not transactional/.test(r.sql), r.sql);
}

// ---- identical models: nothing to do, in every dialect
for (const d of ['postgres', 'mysql', 'sqlite']) {
  const A = sample();
  assert.deepStrictEqual(diff(A, clone(A), d), [], d + ': a model equals itself');
  const s = ddl.toSchema(A, d);
  assert.deepStrictEqual(CMP.diffSchemas(s, clone(s), d).items, [], d + ': a schema equals itself');
}

// ---- each change is found, scripted and merged; after the merge the two sides are identical
const { mutations } = require('./fixtures');
for (const d of ['postgres', 'mysql', 'sqlite']) for (const [name, mutate, want] of mutations) {
  if (d === 'mysql' && /view/.test(name)) continue; // MySQL has no views: a view change is not a change of the MySQL schema
  const A = sample(), B = clone(A); mutate(B);
  assert.strictEqual(m.validate(B), null, `${name}: B is a valid model`);
  const items = diff(A, B, d);
  assert.ok(items.length > 0, `${d}/${name}: a change is detected`);
  if (want.split(',').length === 1 || name.startsWith('add table') || name.startsWith('drop FK') || name.startsWith('add FK')) for (const k of want.split(',')) assert.ok(items.some(i => i.kind === k), `${d}/${name}: expected ${k}, got ${kinds(items)}`);
  const merged = clone(A); const warnings = CMP.applyToModel(merged, items, d);
  assert.strictEqual(m.validate(merged), null, `${d}/${name}: merged model is valid (${m.validate(merged)})`);
  const left = diff(merged, B, d);
  assert.deepStrictEqual(left.map(i => i.label), [], `${d}/${name}: merge converges (warnings: ${warnings})`);
  const { sql } = CMP.scriptFor(items, d);
  assert.ok(sql.includes('-- Archos DataLabs schema update'), 'script has a header');
}

// SQLite stores VARCHAR(20) and VARCHAR(40) as TEXT: that is not a difference there
{ const A = sample(), B = clone(A); att(B, 'prod', 'Sku').t = 'VARCHAR(40)';
  assert.deepStrictEqual(diff(A, B, 'sqlite'), [], 'sqlite: length-only change is invisible'); assert.strictEqual(diff(A, B, 'postgres').length, 1); assert.strictEqual(diff(A, B, 'mysql').length, 1); }

// ---- everything at once, and the reverse direction
for (const d of ['postgres', 'mysql', 'sqlite']) {
  const A = sample(), B = clone(A);
  for (const [name, mutate] of mutations) { if (!/FK on a new|drop FK|primary key|drop table|drop column|rename column/.test(name)) try { mutate(B); } catch (e) { /* conflicting combos are fine to skip */ } }
  if (m.validate(B)) continue;
  const fwd = diff(A, B, d), back = diff(B, A, d);
  for (const [X, Y, items] of [[A, B, fwd], [B, A, back]]) { const merged = clone(X); CMP.applyToModel(merged, items, d); assert.deepStrictEqual(diff(merged, Y, d).map(i => i.label), [], `${d}: combined merge converges`); }
}

// ---- PostgreSQL modify-script statements: a primary key is dropped IF EXISTS ... CASCADE (once), a created table ends WITH (OIDS=false)
{
  const A = sample(), B = clone(A); B.e.push({ id: 'nt', n: 'Newtab', x: 0, y: 0, a: [{ id: 'nta', n: 'Id', t: 'INTEGER', pk: true }] });
  const add = CMP.scriptFor(diff(A, B, 'postgres'), 'postgres').sql; assert.ok(/\nWITH \(\n    OIDS=false\n\);/.test(add) && !/CASCADE CASCADE/.test(add), add);
  assert.ok(!/OIDS/.test(CMP.scriptFor(diff(A, B, 'mysql'), 'mysql').sql), 'only PostgreSQL');
  const O = clone(A); O.e.forEach(e => { e.sc = 'shop'; }); const O2 = clone(O); O2.e.push({ id: 'nt', n: 'Newtab', sc: 'shop', x: 0, y: 0, a: [{ id: 'nta', n: 'Id', t: 'INTEGER', pk: true }] });
  assert.ok(CMP.scriptFor(diff(O, O2, 'postgres'), 'postgres').sql.includes('CREATE TABLE shop."Newtab"('), 'a created table keeps its owner, like the ALTER statements already did');
  const dp = CMP.scriptFor([{ kind: 'drop-pk', label: 'x', ops: [{ op: 'dropPk', phase: 10, table: 'Customer', name: 'PK1', cols: ['Id'] }] }], 'postgres').sql;
  assert.ok(dp.includes('ALTER TABLE "Customer" DROP CONSTRAINT IF EXISTS "PK1" CASCADE;') && !/CASCADE CASCADE/.test(dp), dp);
}

// ---- ordering and safety of the generated script
{
  const A = sample(), B = clone(A);
  m.delAttr(B, att(B, 'cust', 'Active').id); m.detachRel(B, B.r.find(r => r.p === 'cust' && r.c === 'person').id); m.delEntity(B, 'emp'); find(B, 'prod').a.push({ id: 'w', n: 'Weight', t: 'INTEGER', pk: false });
  const items = diff(A, B, 'postgres'), { sql } = CMP.scriptFor(items, 'postgres'), at = s => sql.indexOf(s);
  assert.ok(sql.startsWith('-- Archos DataLabs schema update (postgres)') && sql.includes('\nBEGIN;\n') && sql.trimEnd().endsWith('COMMIT;'), 'wrapped in a transaction on postgres');
  assert.ok(at('ADD COLUMN "Weight"') > at('DROP COLUMN "Active"'), 'drops come before adds');
  assert.ok(items.find(i => i.kind === 'drop-column').destructive && items.find(i => i.kind === 'drop-table').destructive, 'drops are flagged destructive');
  assert.ok(!items.find(i => i.kind === 'add-column').destructive);
  assert.ok(!CMP.scriptFor(items, 'mysql').sql.includes('BEGIN;'), 'mysql commits DDL itself: no transaction wrapper');
  // item selection: only the chosen items are scripted
  const only = items.filter(i => i.kind === 'add-column'), s2 = CMP.scriptFor(only, 'postgres').sql;
  assert.ok(s2.includes('ADD COLUMN "Weight"') && !/DROP/.test(s2));
}

// ---- per-dialect statements
{
  const A = sample(), B = clone(A);
  att(B, 'prod', 'Sku').t = 'VARCHAR(40)'; att(B, 'person', 'Name').nn = true; att(B, 'prod', 'Price').def = '1'; delete att(B, 'cust', 'Id').ai; find(B, 'ord').n = 'Purchase'; att(B, 'prod', 'Sku').n = 'Code';
  const sqlFor = d => CMP.scriptFor(diff(A, B, d), d).sql;
  const pg = sqlFor('postgres'), my = sqlFor('mysql'), lite = sqlFor('sqlite');
  for (const frag of ['ALTER TABLE "Customer Order" RENAME TO "Purchase";', 'ALTER TABLE "Product" RENAME COLUMN "Sku" TO "Code";', 'ALTER TABLE "Product" ALTER COLUMN "Code" TYPE varchar(40) USING "Code"::varchar(40);', // PostgreSQL quotes names with upper-case letters
    'ALTER TABLE "Person" ALTER COLUMN "Name" SET NOT NULL;', 'ALTER TABLE "Product" ALTER COLUMN "Price" SET DEFAULT 1;', 'ALTER TABLE "Customer" ALTER COLUMN "Id" DROP IDENTITY IF EXISTS;']) assert.ok(pg.includes(frag), 'pg missing: ' + frag + '\n' + pg);
  for (const frag of ['RENAME TABLE `Customer Order` TO Purchase;', 'ALTER TABLE Product RENAME COLUMN Sku TO Code;', 'ALTER TABLE Product MODIFY COLUMN Code VARCHAR(40);', 'ALTER TABLE Customer MODIFY COLUMN Id INT NOT NULL;']) assert.ok(my.includes(frag), 'mysql missing: ' + frag + '\n' + my);
  assert.ok(lite.includes('ALTER TABLE "Customer Order" RENAME TO Purchase;') && /-- MANUAL: SQLite cannot alter column/.test(lite) && !/ALTER COLUMN|MODIFY/.test(lite), 'sqlite marks column changes MANUAL instead of emitting invalid SQL\n' + lite);
}

// ---- drop FK / index / unique / pk need constraint names where the engine requires them
{
  const A = sample(), B = clone(A); m.detachRel(B, B.r.find(r => r.p === 'cust' && r.c === 'person').id); find(B, 'prod').idx = [];
  const S = ddl.toSchema(A, 'postgres'), T = ddl.toSchema(B, 'postgres');
  const cust = S.tables.find(t => t.name === 'Person'); cust.fks.forEach(f => { f.name = 'person_cust_fk'; });
  const { sql } = CMP.scriptFor(CMP.diffSchemas(S, T, 'postgres').items, 'postgres');
  assert.ok(sql.includes('ALTER TABLE "Person" DROP CONSTRAINT person_cust_fk;') && sql.includes('DROP INDEX ix_product_sku;'), sql);
  cust.fks.forEach(f => { delete f.name; }); // unknown name => never guess
  assert.ok(/-- MANUAL: Cannot drop the foreign key Person/.test(CMP.scriptFor(CMP.diffSchemas(S, T, 'postgres').items, 'postgres').sql));
  const man = CMP.scriptFor(CMP.diffSchemas(S, T, 'postgres').items, 'postgres').manual; // a one-to-one relationship adds no UNIQUE any more: only the FK name is unknown
  assert.ok(man.length === 1 && /foreign key/.test(man[0]), JSON.stringify(man));
  const my = CMP.scriptFor(CMP.diffSchemas(ddl.toSchema(A, 'mysql'), ddl.toSchema(B, 'mysql'), 'mysql').items, 'mysql').sql;
  assert.ok(my.includes('DROP INDEX ix_product_sku ON Product;'), my);
}

// ---- a table added under SQLite carries its FKs inline: the separate add-fk op must not be emitted twice
{
  const A = sample(), B = clone(A);
  B.e.push({ id: 'rev', n: 'Review', x: 0, y: 0, a: [{ id: 'revpk', n: 'Id', t: 'INTEGER', pk: true }] }); m.addRel(B, 'prod', 'rev');
  const { sql } = CMP.scriptFor(diff(A, B, 'sqlite'), 'sqlite');
  assert.strictEqual((sql.match(/FOREIGN KEY/g) || []).length, 1, sql);
  assert.ok(!/MANUAL/.test(sql));
}

// ---- review round 2: nothing from the OTHER side can break out of a script comment or become live SQL
{
  const evilName = 'x\nDROP TABLE victim; --';
  const S = ddl.toSchema(sample(), 'sqlite'), T = JSON.parse(JSON.stringify(S));
  S.tables.push({ name: evilName, key: undefined, pk: [], uniques: [], fks: [], indexes: [], columns: [{ name: 'c', type: 'INTEGER', nullable: true }] });
  S.tables[0].columns.push({ name: 'a\u2028b', type: 'TEXT', nullable: true }); // not present on the target side => dropped
  assert.ok(/control character/.test(CMP.checkSchema(S)), 'checkSchema flags the hostile names: ' + CMP.checkSchema(S));
  assert.strictEqual(CMP.checkSchema(T), null, 'a clean schema passes');
  // even if a caller skipped checkSchema, scripted comments stay on one line
  T.tables[0].pk = ['id']; const F = JSON.parse(JSON.stringify(T)); F.tables[0].name = 'hostile\nDROP TABLE victim; --'; F.tables[0].pkName = undefined; F.tables[0].pk = ['x'];
  const items = CMP.diffSchemas(F, T, 'sqlite').items, { sql } = CMP.scriptFor(items, 'sqlite');
  const live = sql.split('\n').filter(l => !l.startsWith('--')).join('\n'); // what is left once the one-line comments are set aside
  assert.ok(!live.includes('victim'), 'attacker text never appears as executable SQL (the name is refused: MANUAL note):\n' + sql);
  assert.ok(/-- MANUAL: Refusing to export: a name contains a control character/.test(sql) && sql.split('\n').every(l => !/victim/.test(l) || l.startsWith('--')), 'a hostile name is a MANUAL note on one line, never a statement');
  // a hostile view body from the database is never recreated into a script
  const A = sample(), B = clone(A); att(B, 'prod', 'Price').t = 'INTEGER';
  const fromS = ddl.toSchema(A, 'postgres'); fromS.views[0].sql = 'SELECT price FROM product; DROP TABLE victim';
  const out = CMP.scriptFor(CMP.diffSchemas(fromS, ddl.toSchema(B, 'postgres'), 'postgres').items, 'postgres').sql;
  assert.ok(!/DROP TABLE victim/.test(out) && !/CREATE VIEW/.test(out), 'unsafe view definition skipped:\n' + out);
  assert.ok(/view/i.test(CMP.checkSchema(fromS)), 'and checkSchema reports it');
}
// ---- the business term follows a column that was renamed (a merge must not leave the term behind)
{
  const G = require('../glossary.js'), A = sample(); G.add(A, 'Email Address'); G.setTerm(A, att(A, 'cust', 'Email'), 'email address');
  const mail = att(A, 'cust', 'Email'); assert.strictEqual(mail.gt, 'Email Address'); assert.ok(mail.gi, 'linked by id');
  const merge = (items, M = clone(A)) => { const w = CMP.applyToModel(M, items, 'postgres'); G.sync(M); assert.strictEqual(m.validate(M), null); return { M, w }; };
  // 1. renamed in the model (both sides carry ids): the column is the same object, so its term stays
  { const B = clone(A); att(B, 'cust', 'Email').n = 'Mail'; const { M } = merge(diff(A, B, 'postgres')); const a = find(M, 'cust').a.find(x => x.id === mail.id); assert.strictEqual(a.pn, 'Mail', 'renamed'); assert.deepStrictEqual([a.gt, a.gi], [mail.gt, mail.gi], 'an id-matched rename keeps the term'); }
  // 2. read back from a database (no ids): the column looks dropped and a new one added. Same type beside it: say so, and carry the term when both changes are taken
  const dbOf = rename => { const S = ddl.toSchema(A, 'postgres'); for (const t of S.tables) { delete t.key; for (const c of t.columns) { delete c.key; delete c.tags; if (rename && t.name === 'Customer' && c.name === 'Email') c.name = rename; } } return S; };
  { const items = CMP.diffSchemas(ddl.toSchema(A, 'postgres'), dbOf('contact_email'), 'postgres').items, add = items.find(i => i.kind === 'add-column'), drop = items.find(i => i.kind === 'drop-column');
    assert.ok(add && drop && /looks like a rename of Email/.test(add.note), JSON.stringify(items.map(i => [i.kind, i.note])));
    assert.ok(!/RENAME/.test(CMP.scriptFor(items, 'postgres').sql), 'the script still drops and adds: a rename is never guessed');
    const both = merge(items).M, a = att(both, 'cust', 'contact_email');
    assert.deepStrictEqual([a && a.gt, a && a.gi, att(both, 'cust', 'Email')], ['Email Address', mail.gi, undefined], 'the term moved to the replacing column');
    const only = merge([add]).M; assert.strictEqual(att(only, 'cust', 'contact_email').gt, undefined, 'the old column stays, so nothing is copied');
    const noDrop = merge([drop]).M; assert.strictEqual(att(noDrop, 'cust', 'contact_email'), undefined); }
  // 3. two candidates of the same type: not guessed
  { const S = dbOf('contact_email'), t = S.tables.find(t => t.name === 'Customer'); t.columns.push({ ...t.columns.find(c => c.name === 'contact_email'), name: 'other_email' });
    const items = CMP.diffSchemas(ddl.toSchema(A, 'postgres'), S, 'postgres').items; assert.ok(!items.some(i => i.note), 'an ambiguous pair carries nothing'); }
  // 4. a replacing column that already has its own term keeps it
  { const S = dbOf('contact_email'); S.tables.find(t => t.name === 'Customer').columns.find(c => c.name === 'contact_email').tags = { dbx_business_glossary_term: 'Other' };
    const items = CMP.diffSchemas(ddl.toSchema(A, 'postgres'), S, 'postgres').items; assert.ok(!items.some(i => i.note)); }
}
// ---- a foreign key column's own Allow Nulls (fk.nul) and datatype (fk.ov) survive a compare/merge round trip
{
  const A = sample(), fkA = A.e.flatMap(e => e.a).find(a => a.fk && !a.pk); assert.ok(fkA, 'the sample has a non-key foreign key column');
  fkA.fk.ov = true; fkA.fk.nul = false; fkA.t = 'int'; // edited datatype, NOT NULL stated on the column itself
  const B = clone(A), fkB = B.e.flatMap(e => e.a).find(a => a.id === fkA.id); fkB.fk.nul = true; fkB.t = 'BIGINT';
  const merged = clone(A), items = diff(A, B, 'postgres'); assert.ok(items.some(i => i.kind === 'alter-column'), 'the difference is seen');
  CMP.applyToModel(merged, items, 'postgres');
  const fkM = merged.e.flatMap(e => e.a).find(a => a.id === fkA.id);
  assert.strictEqual(fkM.fk.nul, true, 'the null override follows the target'); assert.strictEqual(fkM.t, 'BIGINT', 'the edited datatype follows the target');
  assert.deepStrictEqual(diff(merged, B, 'postgres').map(i => i.label), [], 'merge converges');
}

// ---- an attribute's Compare Options: a ticked property is ignored; all ticked = Do not compare object
{
  const A = sample(), B = clone(A); att(B, 'cust', 'Email').t = 'VARCHAR(300)'; att(B, 'cust', 'Email').nn = !att(B, 'cust', 'Email').nn;
  const n0 = diff(A, B, 'postgres').filter(i => i.kind === 'alter-column').length; assert.strictEqual(n0, 1, 'a datatype and nullability change is one column change');
  att(B, 'cust', 'Email').cx = { dt: true }; const t1 = diff(A, B, 'postgres').find(i => i.kind === 'alter-column'); assert.ok(t1 && !/type/.test(t1.label) && /NULL/.test(t1.label), "Datatype ticked: only the nullability is reported: " + (t1 && t1.label));
  att(B, 'cust', 'Email').cx = { dt: true, nul: true }; assert.strictEqual(diff(A, B, 'postgres').filter(i => i.kind === 'alter-column').length, 0, 'both ticked: no change');
  att(B, 'cust', 'Email').cx = {}; att(B, 'cust', 'Email').cx = { dt: true, dom: true, nul: true, idn: true, idp: true }; att(B, 'cust', 'Email').n = 'Mail';
  assert.ok(!diff(A, B, 'postgres').some(i => /Email|Mail/.test(i.label) && i.kind !== 'drop-column' && i.kind !== 'add-column'), 'Do not compare object: not even a rename of the column pair is reported');
}

console.log('compare ok');
