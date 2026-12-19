// MySQL against a real server (test/mysqlcluster.js: MYSQL_HOME names an extracted MySQL Community tarball): the generated DDL, the live reverse engineering (db.introspectMysql), the round trip,
// Compare (script and merge), referential actions and the connection path. Called from test/engines.js with its helpers; run it once per server version.
// The script ends every table ENGINE=INNODB (deliberately not MYISAM); the same script with ENGINE=MYISAM (MYI) accepts FOREIGN KEY clauses and drops them.
const assert = require('assert');
const MY_NO_TYPE = require('../platforms.js').resolve('mysql', 'mysql', 'MySQL 8.x').rejects; // the one list, in platforms/mysql.js (the app's lint warns on exactly these): MySQL 8.x cells that are null in the grid: written as typed, which no MySQL knows
const KEY_ERR = /^This MySQL account uses caching_sha2_password, which needs TLS for a password login: .*the password was NOT sent in clear text\. Tick "Use TLS" \(and "Skip certificate verification" for a self-signed server\), or use an account with mysql_native_password\.$/; // db.js myKeyError (review t_8627bf15 A2)
const MYI = s => s.replace(/ENGINE=INNODB/g, 'ENGINE=MYISAM'); // the app writes InnoDB; MyISAM is what a hand-edited script has
// Everything the importer reads or must report, in one database: odd names, every column kind, keys of every action, what it cannot represent, a second database for a cross-database key.
const ODD = `
CREATE TABLE parent (id INT UNSIGNED ZEROFILL AUTO_INCREMENT PRIMARY KEY, alt VARCHAR(10) NOT NULL, UNIQUE KEY uq_alt (alt)) ENGINE=InnoDB COMMENT='Parent \\\\ it''s';
CREATE TABLE \`Odd Table\` (\`Weird\`\`Name\` INT NOT NULL, \`a b\` VARCHAR(20) NOT NULL DEFAULT 'it''s \\\\ x', st ENUM('a','b','it''s') NOT NULL DEFAULT 'a', flags SET('x','y'), dt DATETIME(3) DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3), j JSON,
  d DECIMAL(8,3) UNSIGNED DEFAULT 1.5, g INT GENERATED ALWAYS AS (\`Weird\`\`Name\` * 2) VIRTUAL, g2 INT AS (\`Weird\`\`Name\` + 1) STORED, ex VARCHAR(40) DEFAULT (UUID()), b BIT(8) DEFAULT b'101', t TEXT, bl BLOB,
  PRIMARY KEY (\`Weird\`\`Name\`, \`a b\`), FULLTEXT KEY ft_t (t), KEY ix_pre (\`a b\`(3)), KEY ix_desc (\`Weird\`\`Name\` DESC), KEY ix_func ((\`Weird\`\`Name\` * 2)), KEY ix_inv (dt) INVISIBLE, CONSTRAINT chk1 CHECK (d > 0)) ENGINE=InnoDB;
CREATE TABLE child (cid INT PRIMARY KEY, a INT UNSIGNED, b INT UNSIGNED NOT NULL, c INT UNSIGNED, d INT UNSIGNED, e INT DEFAULT 0, k VARCHAR(10), p1 INT, p2 VARCHAR(20),
 CONSTRAINT f_a FOREIGN KEY (a) REFERENCES parent(id) ON DELETE CASCADE ON UPDATE RESTRICT, CONSTRAINT f_b FOREIGN KEY (b) REFERENCES parent(id) ON DELETE RESTRICT ON UPDATE CASCADE,
 CONSTRAINT f_c FOREIGN KEY (c) REFERENCES parent(id) ON DELETE SET NULL ON UPDATE NO ACTION, CONSTRAINT f_d FOREIGN KEY (d) REFERENCES parent(id) ON DELETE NO ACTION ON UPDATE SET NULL,
 CONSTRAINT f_k FOREIGN KEY (k) REFERENCES parent(alt), CONSTRAINT f_odd FOREIGN KEY (p1, p2) REFERENCES \`Odd Table\`(\`Weird\`\`Name\`, \`a b\`)) ENGINE=InnoDB;
CREATE TABLE part (d DATE NOT NULL, v INT, PRIMARY KEY (d)) PARTITION BY RANGE COLUMNS (d) (PARTITION p0 VALUES LESS THAN ('2025-01-01'), PARTITION p1 VALUES LESS THAN (MAXVALUE));
CREATE TABLE nopk (x INT, y INT) ENGINE=MyISAM;
CREATE VIEW v1 AS SELECT id, alt FROM parent WHERE id > 1;
CREATE TRIGGER trg BEFORE INSERT ON parent FOR EACH ROW SET NEW.alt = UPPER(NEW.alt);`;
const ODD_X = 'CREATE TABLE xdb (id INT PRIMARY KEY, oid INT, CONSTRAINT f_x FOREIGN KEY (oid) REFERENCES other.o(id)) ENGINE=InnoDB;'; // a key into another database

module.exports = async ({ note, m, ddl, db, rv, CMP, fx, myc, sample, CMT }) => {
  if (!myc.available) return note('mysql', 'UNVERIFIED (set MYSQL_HOME to an extracted MySQL Community Server tarball to run the generated DDL, the live import and Compare against a real server; the unit tests only check the text)');
  const { norm, clone, mutations } = fx, labels = res => res.items.map(i => i.label), my = await myc.start();
  const q = (sql, d = 't') => myc.query(my, sql, d), fresh = () => q('DROP DATABASE IF EXISTS t; CREATE DATABASE t', '');
  const conn = extra => db.parseConn({ kind: 'mysql', host: '127.0.0.1', port: my.port, user: 'root', database: 't', ...extra }), read = extra => db.introspectMysql(conn(extra));
  const target = (grid = true) => { const M = sample(); M.target = 'mysql'; if (grid) Object.assign(M, { platform: 'mysql', version: 'MySQL 8.x' }); return M; };
  const GENS = { scriptFor: items => CMP.scriptFor(items, 'mysql'), modifyScript: (items, live) => CMP.modifyScript(items, 'mysql', { target: live, rebuild: true, pre: false, post: false, rand: () => 'abcd1234' }) }; // scriptFor: the version comparison; modifyScript: what the Compare wizard writes (sections, tables with a changed type rebuilt)
  let ver, tag;
  // Each check runs on its own: one that fails (e.g. the type grid in executes) no longer hides the result of the others, the live reader over TLS (connection)
  // and over plain (plainServer) above all. Nothing is swallowed: every failure is printed here and the section still fails at the end, naming each one.
  // MYSQL_CHECKS=connection,plainServer runs only those (the CI step that reports the live reader by itself).
  const pick = process.env.MYSQL_CHECKS ? process.env.MYSQL_CHECKS.split(',').map(s => s.trim()).filter(Boolean) : null, failed = [];
  const CHECKS = { executes, importsScript, importsEverything, roundTrip, compare, siblings, live, actions, connection }, AFTER = { plainServer };
  const unknown = (pick || []).filter(n => !(n in CHECKS) && !(n in AFTER));
  if (unknown.length) { my.stop(); throw new Error(`MYSQL_CHECKS names no check: ${unknown.join(', ')} (checks: ${[...Object.keys(CHECKS), ...Object.keys(AFTER)].join(', ')})`); } // (nothing ran: never a pass)
  const run = async (n, f) => { if (pick && !pick.includes(n)) return; try { await f(); console.log(`PASS      mysql/${n}`); } catch (e) { failed.push(n); console.log(`FAIL      mysql/${n}\n  ` + String(e.stack || e).split('\n').slice(0, +process.env.LINES || 5).join('\n  ')); } };
  try {
    ver = await q('SELECT VERSION()', ''); tag = 'mysql ' + ver;
    for (const [n, f] of Object.entries(CHECKS)) await run(n, f);
  } finally { my.stop(); }
  for (const [n, f] of Object.entries(AFTER)) await run(n, f);
  if (failed.length) throw new Error(`${failed.length} mysql check(s) FAILED: ${failed.join(', ')} (each one's error is printed above)`);

  // The script executes. Both platform grids: a model that names MySQL 8.x (the full grid) and an old file that names none (the legacy grid, most cells written as typed).
  async function executes() {
    for (const named of [false, true]) {
      const M = target(named); M.r.find(r => r.p === 'emp').opt = true; // the recursive relationship is made optional so a first row can exist
      assert.deepStrictEqual(ddl.lint(M, 'mysql').filter(x => x.level === 'error'), []);
      const sql = ddl.sql(M, 'mysql', CMT), g = named ? 'MySQL 8.x grid' : 'legacy grid';
      assert.ok(!/CREATE VIEW/i.test(sql), 'MySQL 8.x has no views in the app');
      // as the app writes it: InnoDB, every relationship is a real foreign key
      await fresh(); await q(sql);
      assert.strictEqual(await q("SELECT group_concat(DISTINCT engine) FROM information_schema.tables WHERE table_schema='t'"), 'InnoDB');
      assert.strictEqual(await q("SELECT count(*) FROM information_schema.tables WHERE table_schema='t'"), '10', g);
      assert.strictEqual(await q("SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='FOREIGN KEY'"), '8', g);
      await q("INSERT INTO Customer (Email) VALUES ('a@x')"); assert.strictEqual(await q('SELECT Id FROM Customer'), '1', 'auto_increment assigned an id'); await q('INSERT INTO `Customer Order` (Customer_Id) VALUES (1)');
      await assert.rejects(q('INSERT INTO `Customer Order` (Customer_Id) VALUES (99)'), /ERROR 1452/, 'FK enforced');
      await assert.rejects(q('INSERT INTO `Customer Order` (Customer_Id) VALUES (NULL)'), /ERROR 1048/, 'mandatory parent => NOT NULL');
      await assert.rejects(q("INSERT INTO Customer (Email) VALUES ('a@x')"), /ERROR 1062/, 'unique enforced');
      await q('INSERT INTO Employee (`Parent Id`) VALUES (NULL)'); // recursive FK is nullable
      await q('INSERT INTO Party () VALUES ()');
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (7)'), /ERROR 1452/, 'subtype key must exist in supertype');
      await q("INSERT INTO Person (Party_Id, Name) VALUES (1, 'p')");
      await assert.rejects(q('INSERT INTO Person (Party_Id) VALUES (1)'), /ERROR 1062/, 'subtype key is the PK');
      const col = (t, c, f) => q(`SELECT ${f} FROM information_schema.columns WHERE table_schema='t' AND table_name='${t}' AND column_name='${c}'`);
      assert.strictEqual(await col('Customer', 'Email', 'column_type'), 'varchar(120)'); assert.deepStrictEqual([await col('Customer', 'Joined', 'column_type'), await col('Customer', 'Joined', 'column_default')], named ? ['datetime(6)', 'CURRENT_TIMESTAMP(6)'] : ['datetime', 'CURRENT_TIMESTAMP'], g + ': TIMESTAMP is a wall-clock DATETIME (datagov t_f2db2d15); a DATETIME(6) default carries (6), else ERROR 1067 (QA t_cc72ffc6)');
      assert.strictEqual(await col('Product', 'Price', 'column_type'), 'decimal(10,2)');
      assert.strictEqual(await col('Customer', 'Email', 'column_comment'), "Login address (it's unique) \\ really", 'column comment with a quote and a backslash survives');
      assert.strictEqual(await q("SELECT table_comment FROM information_schema.tables WHERE table_schema='t' AND table_name='Customer'"), 'A person who buys things');
      assert.strictEqual(await q("SELECT non_unique FROM information_schema.statistics WHERE table_schema='t' AND index_name='ix_product_sku'"), '0', 'unique index created');
      // the same script as MyISAM: the foreign keys are accepted and dropped by the server
      await fresh(); await q(MYI(sql));
      assert.strictEqual(await q("SELECT group_concat(DISTINCT engine) FROM information_schema.tables WHERE table_schema='t'"), 'MyISAM');
      assert.strictEqual(await q("SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='FOREIGN KEY'"), '0', g);
      await q('INSERT INTO `Customer Order` (Customer_Id) VALUES (99)'); // not enforced
    }
    // every logical type, one column each: the server accepts what the grid maps, and only the unmapped ones are rejected
    const bad = [];
    for (const t of require('../typemap.js').LOGICAL_LIST) {
      const M = { v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true, ai: true }, { id: 'c', n: 'C', t, pk: false }] }], r: [], views: [], target: 'mysql', platform: 'mysql', version: 'MySQL 8.x' };
      await fresh(); try { await q(ddl.sql(M, 'mysql', { header: false })); } catch (e) { bad.push(t); }
    }
    assert.deepStrictEqual(bad, MY_NO_TYPE);
    // a current-time default and ON UPDATE on a fractional DATETIME / TIMESTAMP: the script carries the column's precision, and the server accepts it (ERROR 1067 without it)
    { const at = (id, t, def) => ({ id, n: id, t, pk: false, def });
      const M = { v: 2, e: [{ id: 'e', n: 'T', x: 0, y: 0, a: [{ id: 'k', n: 'Id', t: 'INTEGER', pk: true, ai: true }, at('a', 'TIMESTAMP', 'CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'), at('b', 'DATETIMEOFFSET', 'now()'), at('c', 'TIMESTAMP LOCAL TZ', 'CURRENT_TIMESTAMP')] }], r: [], views: [], target: 'mysql', platform: 'mysql', version: 'MySQL 8.x' };
      await fresh(); await q(ddl.sql(M, 'mysql', { header: false }));
      assert.strictEqual(await q("SELECT group_concat(concat_ws(' ', column_name, column_type, column_default, extra) ORDER BY column_name SEPARATOR ' | ') FROM information_schema.columns WHERE table_schema='t' AND table_name='T' AND column_name<>'Id'"),
        'a datetime(6) CURRENT_TIMESTAMP(6) DEFAULT_GENERATED on update CURRENT_TIMESTAMP(6) | b datetime(6) CURRENT_TIMESTAMP(6) DEFAULT_GENERATED | c timestamp(6) CURRENT_TIMESTAMP(6) DEFAULT_GENERATED'); }
    note(`${tag}: DDL executes in a real server (InnoDB as written; the MyISAM variant loses its keys); FKs, NOT NULL, UNIQUE, auto_increment, types behave`, 'VERIFIED');
  }

  // Reverse engineering the app's own script, as InnoDB (the default) and as MyISAM (a hand-edited script: no key survives, and the import says so).
  async function importsScript() {
    for (const engine of ['INNODB', 'MYISAM']) {
      await fresh(); await q(ddl.sql(target(), 'mysql', CMT).replace(/ENGINE=INNODB/g, 'ENGINE=' + engine));
      const r = await read(), t = n => r.schema.tables.find(x => x.name === n), c = (tn, cn) => t(tn).columns.find(x => x.name === cn);
      assert.deepStrictEqual(r.schema.tables.map(x => x.name).sort(), ['Course', 'Customer', 'Customer Order', 'Employee', 'OrderLine', 'Party', 'Person', 'Product', 'Student', 'Student Course']);
      assert.strictEqual(r.schema.tables.reduce((n, x) => n + x.fks.length, 0), engine === 'INNODB' ? 8 : 0, engine + ': a MyISAM table keeps no foreign key, so none is read');
      assert.deepStrictEqual(r.warnings, engine === 'INNODB' ? [] : ['10 MyISAM table(s) (Course, Customer, Customer Order, Employee, OrderLine, ...): MyISAM stores no foreign keys, so the relationships of these tables are not read.'], engine + ': MyISAM says why no relationship was read');
      assert.deepStrictEqual([t('Customer').pk, t('OrderLine').pk, t('Student Course').pk, t('Person').pk], [['Id'], ['Id', 'Customer Order_Id', 'Product_Id'], ['Student Id', 'Course Id'], ['Party_Id']], 'primary keys, composite ones in order');
      assert.deepStrictEqual([c('Customer', 'Id').ai, c('Customer', 'Id').type, c('Customer', 'Id').nullable], [true, 'int', false], 'auto_increment');
      assert.deepStrictEqual([c('Customer', 'Email').type, c('Customer', 'Email').nullable, c('Customer', 'Email').comment], ['varchar(120)', false, "Login address (it's unique) \\ really"]);
      assert.deepStrictEqual([c('Customer', 'Joined').type, c('Customer', 'Joined').def], ['datetime(6)', 'CURRENT_TIMESTAMP(6)'], 'the MySQL 8.x grid: TIMESTAMP is DATETIME(6), its default carries (6)');
      assert.strictEqual(c('Customer', 'Active').type, 'bit(1)');
      assert.deepStrictEqual([c('Product', 'Price').type, c('Product', 'Price').def, c('Product', 'Price').comment], ['decimal(10,2)', '0.00', 'Unit price'], 'the server stores DEFAULT 0 of a DECIMAL(10,2) as 0.00');
      assert.strictEqual(t('Customer').comment, 'A person who buys things');
      assert.deepStrictEqual(t('Customer').uniques, [{ name: 'Email', cols: ['Email'] }]);
      assert.deepStrictEqual(t('Product').uniques, [{ name: 'ix_product_sku', cols: ['Sku'] }], 'MySQL cannot tell CREATE UNIQUE INDEX from UNIQUE: a unique index is read as a unique key');
      assert.deepStrictEqual(r.schema.views, []);
      if (engine === 'INNODB') {
        assert.deepStrictEqual(t('Customer Order').fks, [{ name: 'RefCustomer1', cols: ['Customer_Id'], refTable: 'Customer', refCols: ['Id'] }]);
        assert.deepStrictEqual(t('Person').fks.map(f => f.name).sort(), ['RefCustomer6', 'RefParty4']);
      }
      assert.deepStrictEqual(t('Customer Order').indexes, [{ name: 'RefCustomer1', cols: ['Customer_Id'], unique: false }], engine + ': the server made an index named as the key (even where it dropped the key); it is read as an index, which Compare ignores');
    }
    note(`${tag}: introspection of the generated script, as InnoDB and as MyISAM (no keys survive; warned) (tables, types, composite keys, keys, unique keys, auto_increment, defaults, comments)`, 'VERIFIED');
  }

  // The odd database: what is imported exactly, what is reported, and that the model written back from it runs on the server.
  async function importsEverything() {
    await fresh(); await q(ODD); await q('DROP DATABASE IF EXISTS other; CREATE DATABASE other; CREATE TABLE other.o (id INT PRIMARY KEY)', ''); await q(ODD_X);
    const r = await read(), t = n => r.schema.tables.find(x => x.name === n), c = (tn, cn) => t(tn).columns.find(x => x.name === cn);
    assert.deepStrictEqual(r.warnings.slice().sort(), [
      '1 CHECK constraint(s) not imported.', '1 MyISAM table(s) (nopk): MyISAM stores no foreign keys, so the relationships of these tables are not read.', '1 view(s) are imported into the model, but a MySQL script has no views: they are not written.', 'Index ix_inv on Odd Table: INVISIBLE not imported.', '1 partitioned table(s) are imported as plain tables; their partitioning and 2 partition(s) are not imported.', '1 trigger(s) not imported.',
      'Column Odd Table.dt: ON UPDATE CURRENT_TIMESTAMP(3) not imported.', 'Foreign key xdb(oid) references database other; skipped.',
      'Generated column Odd Table.g2: imported as a plain column.', 'Generated column Odd Table.g: imported as a plain column.',
      'Index ft_t on Odd Table (FULLTEXT) is not imported.', 'Index ix_desc on Odd Table (descending) is not imported.', 'Index ix_func on Odd Table (expression) is not imported.', 'Index ix_pre on Odd Table (prefix) is not imported.'].sort(), r.warnings.join('\n'));
    assert.deepStrictEqual(t('Odd Table').indexes.map(i => i.name), ['ix_inv'], 'an INVISIBLE index is read as a visible one, and reported');
    assert.deepStrictEqual(t('Odd Table').pk, ['Weird`Name', 'a b'], 'quoted names with a backtick and a space');
    const d = n => c('Odd Table', n);
    assert.deepStrictEqual(['st', 'flags', 'j', 'd', 'b', 'dt', 'ex', 'a b'].map(n => [d(n).type, d(n).def]), [["enum('a','b','it''s')", "'a'"], ["set('x','y')", undefined], ['json', undefined], ['decimal(8,3) unsigned', '1.500'], ['bit(8)', "b'101'"], ['datetime(3)', 'CURRENT_TIMESTAMP(3)'], ['varchar(40)', '(uuid())'], ['varchar(20)', "'it''s \\\\ x'"]]);
    assert.deepStrictEqual([c('parent', 'id').type, c('parent', 'id').ai, c('child', 'a').type], ['int(10) unsigned zerofill', true, 'int unsigned']);
    assert.deepStrictEqual(t('parent').comment, "Parent \\ it's");
    assert.deepStrictEqual(t('child').fks.map(f => [f.name, f.onDelete, f.onUpdate]).sort(), [['f_a', 'CASCADE', 'RESTRICT'], ['f_b', 'RESTRICT', 'CASCADE'], ['f_c', 'SET NULL', undefined], ['f_d', undefined, 'SET NULL'], ['f_k', undefined, undefined], ['f_odd', undefined, undefined]]);
    assert.deepStrictEqual(t('child').fks.find(f => f.name === 'f_odd').refCols, ['Weird`Name', 'a b'], 'a composite key to quoted names');
    assert.deepStrictEqual(r.schema.views.map(v => v.name), ['v1'], 'a view is read (its text is the server\'s, qualified with the database)'); assert.ok(/from `t`\.`parent`/.test(r.schema.views[0].sql), r.schema.views[0].sql);
    // the model: valid, no further warning; the view is in it but MySQL 8.x scripts have no views, so it is never written back (the import said so)
    const { model, warnings } = rv.schemaToModel(r.schema, 'mysql');
    assert.strictEqual(m.validate(model), null); assert.deepStrictEqual(warnings, []); assert.strictEqual(model.views.length, 1);
    const sql = ddl.sql(model, 'mysql', CMT);
    assert.ok(!/v1|VIEW/.test(sql));
    assert.ok(/DEFAULT \(uuid\(\)\)/.test(sql) && /DEFAULT b'101'/.test(sql), 'defaults written as MySQL reads them');
    await fresh(); try { await q(sql); } catch (e) { throw new Error('the script written from the imported model failed: ' + e.message + '\n' + sql); }
    // the model, as a live database and back: what the model keeps is stable
    const again = (await read()).schema;
    assert.deepStrictEqual(again.tables.map(x => x.name).sort(), r.schema.tables.map(x => x.name).sort());
    assert.deepStrictEqual(CMP.diffSchemas(again, ddl.toSchema(model, 'mysql'), 'mysql').items.map(i => i.label), [], 'the live database written from the model equals the model');
    // an expression default needs parentheses: the server rejects it written as it used to be (DEFAULT uuid())
    await assert.rejects(q('CREATE TABLE bad (x VARCHAR(40) DEFAULT uuid())'), /ERROR 1064/);
    note(`${tag}: reverse engineering of an odd database: quoted names, enum/set, unsigned/zerofill, bit/expression/ON UPDATE defaults, every key action, composite keys; generated columns, FULLTEXT/prefix/functional/descending indexes, CHECK, triggers, partitions, a key into another database are reported`, 'VERIFIED');
  }

  // Model -> DDL -> server -> introspect -> model, for the default (InnoDB) script and for its MyISAM variant.
  async function roundTrip() {
    for (const engine of ['INNODB', 'MYISAM']) {
      const M = target(), script = ddl.sql(M, 'mysql', CMT).replace(/ENGINE=INNODB/g, 'ENGINE=' + engine);
      await fresh(); await q(script);
      const first = await read(), { model, warnings } = rv.schemaToModel(first.schema, 'mysql');
      assert.strictEqual(m.validate(model), null); assert.deepStrictEqual(warnings, [], engine);
      assert.strictEqual(model.r.length, engine === 'INNODB' ? M.r.filter(r => r.card !== 'N:M').length : 0, engine + ': relationships in the model that came back');
      await fresh(); await q(ddl.sql(model, 'mysql', CMT).replace(/ENGINE=INNODB/g, 'ENGINE=' + engine));
      assert.deepStrictEqual(norm((await read()).schema), norm(first.schema), engine + ': DB -> model -> DDL -> DB -> introspect is stable');
      // the live database equals the original model and the model that came back, on everything the model keeps (MyISAM: only the relationships are missing from the database)
      const left = labels(CMP.diffSchemas(first.schema, ddl.toSchema(M, 'mysql'), 'mysql')), back = labels(CMP.diffSchemas(first.schema, ddl.toSchema(model, 'mysql'), 'mysql'));
      assert.deepStrictEqual(left.filter(l => !/^Foreign keys of MyISAM table/.test(l)), [], engine + ': the original model\'s tables, columns, types, defaults, keys, unique keys and comments are all there'); assert.strictEqual(left.length, engine === 'INNODB' ? 0 : ddl.toSchema(M, 'mysql').tables.filter(t => t.fks.length).length, engine + ': one note per MyISAM table that has keys in the model');
      assert.deepStrictEqual(back, [], engine + ': and so is everything of the model that came back');
    }
    note(`${tag}: round trip model -> DDL -> MySQL -> introspect -> model, InnoDB and the MyISAM variant (relationships are lost)`, 'VERIFIED');
  }

  // Compare: the generated ALTER script and the model merge converge on the server, InnoDB tables so that foreign keys are real. Renames need ids (a database has none); MySQL 8.x has no views in the app.
  // The script drops the keys of a column it changes (ERROR 1833: MODIFY of a column that a foreign key uses) and writes DROP PRIMARY KEY with ADD PRIMARY KEY (ERROR 1075: an AUTO_INCREMENT column is in the key).
  async function compare() {
    const intro = () => read().then(r => r.schema);
    let n = 0;
    for (const [name, mutate0] of mutations.filter(([n]) => !/rename/.test(n))) {
      const mutate = name === 'add unique' ? B => { fx.att(B, 'cust', 'Joined').uq = true; } : mutate0; // (Sku is unique already through ix_product_sku, which MySQL cannot tell from UNIQUE)
      const A = target(), B = clone(A); mutate(B);
      for (const [gen, write] of Object.entries(GENS)) {
        await fresh(); await q(ddl.sql(A, 'mysql'));
        if (name === 'auto-increment off') await q("INSERT INTO Party () VALUES (); INSERT INTO Customer (Email) VALUES ('a@x'); INSERT INTO `Customer Order` (Customer_Id) VALUES (1); INSERT INTO Person (Party_Id, Customer_Id) VALUES (1, 1)");
        const live = await intro(), items = CMP.diffSchemas(live, ddl.toSchema(B, 'mysql'), 'mysql').items, { sql, manual } = write(items, live);
        assert.deepStrictEqual(manual, [], `${name} (${gen}): nothing manual`);
        if (/view/.test(name)) { assert.deepStrictEqual(items, [], name + ': MySQL 8.x has no views in the app'); break; }
        try { await q(sql); } catch (e) { throw new Error(`${name} (${gen}): the generated script failed: ${e.message}\n${sql}`); }
        assert.deepStrictEqual(labels(CMP.diffSchemas(await intro(), ddl.toSchema(B, 'mysql'), 'mysql')), [], `script direction: ${name} (${gen})\n${sql}`);
        if (name === 'auto-increment off') assert.strictEqual(await q("SELECT concat((SELECT count(*) FROM Customer), (SELECT count(*) FROM `Customer Order`), (SELECT count(*) FROM Person), (SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='FOREIGN KEY'))"), '1118', `${gen}: the rows are still there and so are the keys`);
        if (gen !== 'scriptFor') continue; // (the statements of the version comparison)
        if (name === 'auto-increment off') assert.deepStrictEqual(sql.match(/^ALTER TABLE .*$/gm).map(x => x.replace(/ ON DELETE.*/, '')), [ // the keys of the column go first and come back last
          'ALTER TABLE `Customer Order` DROP FOREIGN KEY RefCustomer1;', 'ALTER TABLE Person DROP FOREIGN KEY RefCustomer6;', 'ALTER TABLE Customer MODIFY COLUMN Id INT NOT NULL;',
          'ALTER TABLE `Customer Order` ADD CONSTRAINT RefCustomer1 FOREIGN KEY (Customer_Id) REFERENCES Customer(Id);', 'ALTER TABLE Person ADD CONSTRAINT RefCustomer6 FOREIGN KEY (Customer_Id) REFERENCES Customer(Id);'], sql);
        if (name === 'primary key change') assert.ok(/^ALTER TABLE OrderLine DROP PRIMARY KEY, ADD PRIMARY KEY \(Id, Product_Id\);$/m.test(sql) && !/^ALTER TABLE OrderLine DROP PRIMARY KEY;$/m.test(sql), sql);
      }
      if (/view/.test(name)) continue;
      await fresh(); await q(ddl.sql(B, 'mysql'));
      const SB = await intro(), A2 = clone(A);
      CMP.applyToModel(A2, CMP.diffSchemas(ddl.toSchema(A2, 'mysql'), SB, 'mysql').items, 'mysql');
      assert.strictEqual(m.validate(A2), null, name + ': merged model valid: ' + m.validate(A2));
      assert.deepStrictEqual(labels(CMP.diffSchemas(ddl.toSchema(A2, 'mysql'), SB, 'mysql')), [], `merge direction: ${name}`);
      n++;
    }
    assert.strictEqual(n, 19);
    // a new table is written ENGINE=INNODB, so its foreign key is real and Compare converges (written MyISAM it was silently dropped, and Compare offered the key forever)
    const A = target(), B = clone(A); mutations.find(x => x[0] === 'add table with FK and index')[1](B);
    await fresh(); await q(ddl.sql(A, 'mysql'));
    const add = CMP.scriptFor(CMP.diffSchemas(await intro(), ddl.toSchema(B, 'mysql'), 'mysql').items, 'mysql').sql; assert.ok(/ENGINE=INNODB/.test(add) && !/MYISAM/.test(add));
    await q(add); assert.deepStrictEqual(labels(CMP.diffSchemas(await intro(), ddl.toSchema(B, 'mysql'), 'mysql')), [], 'the script as generated keeps the new key');
    // a MyISAM database (a hand-edited script) never has its keys: they are not offered one by one (the server accepts ADD FOREIGN KEY and does nothing); ONE note per table says to convert it, the script holds that note and no statement,
    // and once the tables are InnoDB the keys are offered, added, and Compare converges
    await fresh(); await q(MYI(ddl.sql(A, 'mysql')));
    const sch = () => ddl.toSchema(A, 'mysql'), todo = labels(CMP.diffSchemas(await intro(), sch(), 'mysql')), childTables = sch().tables.filter(t => t.fks.length).length;
    assert.strictEqual(todo.length, childTables); assert.ok(todo.every(l => /^Foreign keys of MyISAM table .* cannot be stored/.test(l)), todo.join('\n'));
    for (const gen of ['scriptFor', 'modifyScript']) { const r = GENS[gen](CMP.diffSchemas(await intro(), sch(), 'mysql').items, (await intro())); assert.ok(r.manual.length === childTables && r.manual.every(x => /ALTER TABLE .* ENGINE=INNODB/.test(x)) && !/ADD CONSTRAINT/.test(r.sql), `${gen}\n${r.sql}`); await q(r.sql); }
    assert.deepStrictEqual(labels(CMP.diffSchemas(await intro(), sch(), 'mysql')), todo, 'the script only says what to do: the keys are still missing');
    for (const t of (await q("SELECT group_concat(table_name) FROM information_schema.tables WHERE table_schema='t'")).split(',')) await q(`ALTER TABLE \`${t}\` ENGINE=INNODB`);
    { const k = labels(CMP.diffSchemas(await intro(), sch(), 'mysql')); assert.ok(k.length === 8 && k.every(l => /^Add foreign key/.test(l)), k.join('\n')); }
    await q(CMP.scriptFor(CMP.diffSchemas(await intro(), sch(), 'mysql').items, 'mysql').sql); assert.deepStrictEqual(labels(CMP.diffSchemas(await intro(), sch(), 'mysql')), [], 'converted to InnoDB, the keys are added and Compare converges');
    note(`${tag}: compare — script (both generators) and merge converge on a real server for ${n} kinds of change (InnoDB); a MyISAM database (keys never exist) is pinned`, 'VERIFIED');
  }

  // The same flaw elsewhere in the generator: other changes of a column or key that foreign keys (or AUTO_INCREMENT) hold. A model against a model has ids (renames); a model against the live database has none.
  // Every case runs through both generators: scriptFor (the version comparison) and modifyScript (what the Compare wizard writes, with its sections).
  async function siblings() {
    const intro = () => read().then(r => r.schema), { att, find } = fx, rel = (B, p, c) => B.r.find(r => r.p === p && r.c === c);
    const small = ats => ({ v: 2, e: [{ id: 't', n: 'T', x: 0, y: 0, a: ats }], r: [], views: [], target: 'mysql', platform: 'mysql', version: 'MySQL 8.x' }), k = (n, o = {}) => ({ id: n, n, t: 'INTEGER', pk: false, ...o });
    const apply = async (gen, live, to, opts) => { // the script, run on the database (read as `live`, or the model it was made from); what is left to do against `to` afterwards
      const { sql, manual } = GENS[gen](CMP.diffSchemas(live, to, 'mysql', opts).items, live);
      try { await q(sql); } catch (e) { return { sql, manual, error: e.message.split('\n')[0] }; }
      return { sql, manual, left: labels(CMP.diffSchemas(await intro(), to, 'mysql')) };
    };
    const go = async (name, A, B, models, seed) => { // one generator after the other, each on a fresh database made from A
      const out = {};
      for (const gen of Object.keys(GENS)) { await fresh(); await q(ddl.sql(A, 'mysql')); if (seed) await q(seed); out[gen] = await apply(gen, models ? ddl.toSchema(A, 'mysql') : await intro(), ddl.toSchema(B, 'mysql')); }
      return out;
    };
    const each = (rs, f) => { for (const [gen, r] of Object.entries(rs)) f(r, gen); };
    const base = () => target(), ok = [
      ['change type of a referenced key', B => { att(B, 'cust', 'Id').t = 'BIGINT'; }], ['rename a referenced key column', B => { att(B, 'cust', 'Id').n = 'CustId'; }, true], ['rename a foreign key column', B => { find(B, 'ord').a[1].n = 'Buyer'; }, true],
      ['rename a foreign key column, from the database', B => { find(B, 'ord').a[1].n = 'Buyer'; }], ['foreign key column made mandatory', B => { rel(B, 'cust', 'person').opt = false; }], ['drop a referenced table', B => m.delEntity(B, 'cust')],
      ['drop a relationship and its column', B => m.delRel(B, rel(B, 'cust', 'person').id)], ['identifying relationship made non-identifying', B => m.setIdent(B, rel(B, 'party', 'person').id, false)]];
    for (const [name, mutate, models] of ok) { const A = base(), B = clone(A); mutate(B); each(await go(name, A, B, models), (r, gen) => assert.deepStrictEqual([r.error, r.left, r.manual], [undefined, [], []], `${name} (${gen}): ${r.error}\n${r.sql}`)); }
    each(await go('AI moves', small([k('a', { pk: true, ai: true }), k('b', { nn: true })]), small([k('a', { nn: true }), k('b', { pk: true, ai: true })])), (r, gen) => assert.deepStrictEqual([r.error, r.left], [undefined, []], `a column becomes AUTO_INCREMENT after its key (${gen}): ${r.sql}`));
    each(await go('key without AI', small([k('a', { pk: true, ai: true })]), small([k('a', { ai: true })])), (r, gen) => assert.ok(r.manual.length === 1 && /AUTO_INCREMENT/.test(r.manual[0]) && !/DROP PRIMARY KEY;/.test(r.sql), `MANUAL, not SQL the server refuses (${gen}): ${r.sql}`)); // (the key is dropped by hand, with the column's auto-increment)
    // the AUTO_INCREMENT key column renamed, from the database: a rename needs ids, a database has none; it is DROP COLUMN + ADD COLUMN ... AUTO_INCREMENT (ERROR 1075, and the data is lost) unless Compare sees one key column go and one of the same type and place come
    { const B = base(); att(B, 'cust', 'Id').n = 'CustId'; const rs = await go('AI key renamed, from the database', base(), B, false, "INSERT INTO Customer (Email) VALUES ('a@x'); INSERT INTO `Customer Order` (Customer_Id) VALUES (1)");
      each(rs, (r, gen) => { assert.deepStrictEqual([r.error, r.left, r.manual], [undefined, [], []], `${gen}: ${r.error}\n${r.sql}`); assert.ok(/RENAME COLUMN Id TO CustId/.test(r.sql) && !/DROP COLUMN|ADD COLUMN/.test(r.sql), r.sql); });
      assert.strictEqual(await q('SELECT concat(CustId, (SELECT count(*) FROM information_schema.table_constraints WHERE table_schema=\'t\' AND constraint_type=\'FOREIGN KEY\')) FROM Customer'), '18', 'the row and the key are still there'); }
    // not a rename (the guess needs ONE key column gone and ONE arrived, of the same type, auto-increment flag and place in the key): DROP COLUMN + ADD COLUMN, and the script still runs and converges
    for (const [why, x, y] of [['composite key, both key columns renamed', [k('a', { pk: true }), k('b', { pk: true }), k('n')], [k('c', { pk: true }), k('d', { pk: true }), k('n')]],
      ['same type at another place in the key', [k('a', { pk: true }), k('b', { pk: true }), k('n')], [k('c', { pk: true }), k('a', { pk: true }), k('n')]],
      ['auto-increment differs', [k('a', { pk: true, ai: true }), k('c', { pk: true }), k('n')], [k('b', { pk: true }), k('c', { pk: true }), k('n')]]]) {
      each(await go(why, small(x), small(y), false), (r, gen) => { assert.deepStrictEqual([r.error, r.left], [undefined, []], `${why} (${gen}): ${r.error}\n${r.sql}`); assert.ok(!/RENAME COLUMN/.test(r.sql) && (gen !== 'scriptFor' || (/DROP COLUMN/.test(r.sql) && /ADD COLUMN/.test(r.sql))), `${why} (${gen}): ${r.sql}`); }); // (modifyScript rebuilds a table that gets a column in the middle: no DROP COLUMN there)
    }
    // an AUTO_INCREMENT column leaves the key and allows NULL: MODIFY ... NULL does nothing while the column is in the key, so it is repeated once the key has changed
    each(await go('column leaves the key and allows NULL', small([k('a', { pk: true, ai: true }), k('b', { nn: true })]), small([k('a'), k('b', { pk: true })])), (r, gen) => assert.deepStrictEqual([r.error, r.left, r.manual], [undefined, [], []], `${gen}: ${r.error}\n${r.sql}`));
    assert.strictEqual(await q("SELECT is_nullable FROM information_schema.columns WHERE table_schema='t' AND table_name='T' AND column_name='a'"), 'YES');
    await keys(intro, apply, GENS);
    note(`${tag}: compare siblings — changed type, renames, mandatory/dropped keys, dropped tables, key moves, AUTO_INCREMENT moves and renames, a key that leaves the primary key, a unique key or index under a foreign key, a renamed key that is also bounced: scriptFor and modifyScript converge on a real server`, 'VERIFIED');
  }

  // A unique key or index that a foreign key needs (ERROR 1553 on DROP INDEX), and a foreign key renamed in the same script as one that is dropped and added back.
  async function keys(intro, apply, GENS) {
    // MySQL 8.4 and later accept a foreign key only on a primary or unique key (ERROR 6125), so the key that is lost is a key of the child table, or the referenced unique key goes with its foreign key
    const CH = x => `CREATE TABLE p (id INT PRIMARY KEY) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k INT${x}, CONSTRAINT f_k FOREIGN KEY (k) REFERENCES p(id)) ENGINE=INNODB`;
    const PA = (x, fk) => `CREATE TABLE p (id INT PRIMARY KEY, alt VARCHAR(10) NOT NULL${x}) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k VARCHAR(10)${fk}) ENGINE=INNODB`, FK = ', CONSTRAINT f_k FOREIGN KEY (k) REFERENCES p(alt)';
    const build = async sql => { await fresh(); await q(sql); return intro(); };
    const fkCount = () => q("SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='FOREIGN KEY'");
    // [name, the database, the target, edit of the target's schema, is the key dropped and added back, foreign keys left]
    const scenarios = [
      ['unique key on the key column dropped (ERROR 1553)', CH(', UNIQUE KEY uq_k (k)'), CH(''), null, true, '1'],
      ['index on the key column dropped (ERROR 1553)', CH(', KEY ix_k (k)'), CH(''), null, true, '1'],
      ['unique key dropped, another index serves the key', CH(', UNIQUE KEY uq_k (k), KEY ix_k (k, id)'), CH(', KEY ix_k (k, id)'), null, false, '1'],
      ['index rebuilt under a foreign key that is not orphaned: the key is bounced around the drop and create', CH(', KEY ix_k (k)'), CH(', KEY ix_k (k, id)'), null, true, '1'],
      ['referenced unique key dropped together with its foreign key', PA(', UNIQUE KEY uq_alt (alt)', FK), PA('', ''), null, false, '0'],
      ['referenced unique key dropped, its foreign key stays: no valid script', PA(', UNIQUE KEY uq_alt (alt)', FK), PA(', UNIQUE KEY uq_alt (alt)', FK), t => { t.tables.find(x => x.name === 'p').uniques = []; }, false, '1'],
    ];
    for (const [name, from, to, edit, bounced, fks] of scenarios) for (const gen of Object.keys(GENS)) {
      const T = await build(to); if (edit) edit(T);
      await build(from); const live = await intro(), r = await apply(gen, live, T);
      if (edit) { assert.ok(r.manual.length === 1 && /needs an index/.test(r.manual[0]) && !/DROP INDEX uq_alt/.test(r.sql), `${name} (${gen}): a MANUAL note: ${r.sql}`); assert.strictEqual(await fkCount(), fks); continue; }
      assert.deepStrictEqual([r.error, r.left, r.manual], [undefined, [], []], `${name} (${gen}): ${r.error}\n${r.sql}`); assert.strictEqual(await fkCount(), fks, `${name} (${gen}): foreign keys`);
      if (fks === '1') assert.strictEqual(/DROP FOREIGN KEY/.test(r.sql), bounced, `${name} (${gen}): the key is touched only when it must be\n${r.sql}`);
    }
    // a foreign key renamed AND dropped/added back (the column it references changes type) in one script: it comes back once, under its new name
    for (const gen of Object.keys(GENS)) {
      const A = target(), B = clone(A); fx.att(B, 'cust', 'Id').t = 'BIGINT'; const to = ddl.toSchema(B, 'mysql'); to.tables.find(t => t.name === 'Customer Order').fks[0].name = 'RenamedFk';
      await fresh(); await q(ddl.sql(A, 'mysql')); const live = await intro(), r = await apply(gen, live, to, { props: CMP.defaultProps(), cur: 'from' });
      assert.deepStrictEqual([r.error, r.left, r.manual], [undefined, [], []], `renamed foreign key (${gen}): ${r.error}\n${r.sql}`);
      assert.strictEqual(await q("SELECT group_concat(constraint_name) FROM information_schema.table_constraints WHERE table_schema='t' AND table_name='Customer Order' AND constraint_type='FOREIGN KEY'"), 'RenamedFk', gen);
      assert.strictEqual((r.sql.match(/ADD CONSTRAINT RenamedFk/g) || []).length, 1, `${gen}: added once\n${r.sql}`);
    }
    // an index that a foreign key of ANOTHER table needs is rebuilt (same name, new columns) and the target has no key on those columns: MySQL refuses the drop, so the script says MANUAL for it and must not CREATE the index of the same name either (ERROR 1061, Duplicate key name: the old one is still there)
    // (a foreign key on a non-unique index: MySQL 8.0 accepts it; 8.4 and later only with restrict_fk_on_non_standard_key=OFF, which is switched back afterwards)
    const MK = (ix, z = 'INT') => `CREATE TABLE p (id INT PRIMARY KEY, alt VARCHAR(10) NOT NULL, z ${z}, KEY ix_alt (${ix})) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k VARCHAR(10), CONSTRAINT f_k FOREIGN KEY (k) REFERENCES p(alt)) ENGINE=INNODB`;
    const cols = () => q("SELECT group_concat(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema='t' AND table_name='p' AND index_name='ix_alt'");
    await q('SET GLOBAL restrict_fk_on_non_standard_key=OFF', '').catch(() => {});
    try {
      for (const gen of Object.keys(GENS)) {
        const T = await build(MK('alt, id')); await build(MK('alt')); const live = await intro(), r = await apply(gen, live, T);
        assert.ok(r.error === undefined && r.manual.length === 2 && /refuses to drop index ix_alt/.test(r.manual[0]) && /ix_alt of p is not created/.test(r.manual[1]) && !/CREATE INDEX|DROP INDEX/.test(r.sql), `orphaned index (${gen}): ${r.error}\n${r.sql}`);
        assert.deepStrictEqual([await cols(), await fkCount()], ['alt', '1'], `orphaned index (${gen}): the script applies up to the manual step; nothing is half done`);
      }
      // the same, in a table that is rebuilt anyway (a type change): the new table is created again, so the index of the target is written, before the key comes back
      const T = await build(MK('alt, id', 'BIGINT')); await build(MK('alt')); const live = await intro(), r = await apply('modifyScript', live, T);
      assert.ok(r.error === undefined && /CREATE INDEX ix_alt ON p\(alt, id\);/.test(r.sql), `orphaned index, rebuilt table: ${r.error}\n${r.sql}`); assert.deepStrictEqual([await cols(), await fkCount()], ['alt,id', '1']);
    } finally { await q('SET GLOBAL restrict_fk_on_non_standard_key=ON', '').catch(() => {}); }
  }

  // A database as the importer reads it (no ids; what it cannot read is `unread`), compared against a hand-written target: each case is run through both generators on a fresh database.
  async function live() {
    const intro = () => read().then(r => r.schema), col = (name, o = {}) => ({ name, type: 'int', nullable: false, ...o }), tbl = (name, columns, o = {}) => ({ name, columns, pk: [], uniques: [], indexes: [], fks: [], ...o });
    const S = (...tables) => ({ tables, views: [], has: { names: true, comments: true, checks: false } }), P = (type = 'int') => tbl('p', [col('id', { type })], { pk: ['id'] }), fk = (o = {}) => ({ name: 'f', cols: ['k'], refTable: 'p', refCols: ['id'], ...o });
    const C = (o = {}, kt = 'int') => tbl('c', [col('id'), col('k', { type: kt, nullable: true })], { pk: ['id'], ...o });
    const fks = () => q("SELECT group_concat(concat(constraint_name, ':', delete_rule, '/', update_rule) ORDER BY constraint_name) FROM information_schema.referential_constraints WHERE constraint_schema='t'");
    // one case: the database made by `sql`, the target schema (and the items to run: all by default); per generator { sql, manual, error, left }
    const go = async (sql, to, { pick, edit, opts, gens = Object.keys(GENS), check } = {}) => {
      const out = {};
      for (const gen of gens) {
        await fresh(); await q(sql); const live = await intro(); if (edit) edit(live);
        const all = CMP.diffSchemas(live, to, 'mysql', opts).items, items = pick ? all.filter(pick) : all, { sql: script, manual } = GENS[gen](items, live); let error;
        try { await q(script); } catch (e) { error = e.message.split('\n')[0]; }
        out[gen] = { sql: script, manual, error, left: error ? undefined : labels({ items: CMP.diffSchemas(await intro(), to, 'mysql', opts).items }), kinds: all.map(i => i.kind) };
        if (check) await check(out[gen], gen);
      }
      return out;
    };
    const okRun = (r, gen, what) => assert.ok(r.error === undefined, `${what} (${gen}): ${r.error}\n${r.sql}`);

    // 1. an index the importer cannot read (descending, prefix, expression, FULLTEXT) while the target defines one of that name: CREATE INDEX was ERROR 1061 (duplicate key name); now a MANUAL note, and the index stays
    const unreadOnes = [['descending', 'a INT', 'KEY ix (a DESC)', 'int'], ['prefix', 'a VARCHAR(20)', 'KEY ix (a(5))', 'varchar(20)'], ['FULLTEXT', 'a VARCHAR(20)', 'FULLTEXT KEY ix (a)', 'varchar(20)'], ['expression', 'a INT', 'KEY ix ((a * 2))', 'int']];
    for (const [why, c, key, ty] of unreadOnes) {
      const to = S(tbl('p', [col('id'), col('a', { type: ty, nullable: true })], { pk: ['id'], indexes: [{ name: 'ix', cols: ['a'], unique: false }] }));
      for (const [gen, r] of Object.entries(await go(`CREATE TABLE p (id INT PRIMARY KEY, ${c}, ${key}) ENGINE=INNODB`, to))) {
        okRun(r, gen, `${why} index`); assert.ok(r.manual.length === 1 && /Index ix of p is not created.*1061/.test(r.manual[0]) && !/CREATE INDEX/.test(r.sql), `${why} (${gen}): ${r.sql}`);
        assert.strictEqual(await q("SELECT count(*) FROM information_schema.statistics WHERE table_schema='t' AND index_name='ix'"), '1', `${why} (${gen}): the index of the database is still there`);
      }
    }
    // the same table rebuilt (a type change): the old index is gone with the old table, so the target's index is written; the note says what else the rebuild does not carry over
    { const to = S(tbl('p', [col('id'), col('a', { type: 'bigint', nullable: true })], { pk: ['id'], indexes: [{ name: 'ix', cols: ['a'], unique: false }] }));
      const r = (await go('CREATE TABLE p (id INT PRIMARY KEY, a INT, KEY ix (a DESC)) ENGINE=INNODB', to, { gens: ['modifyScript'] })).modifyScript; okRun(r, 'modifyScript', 'rebuilt table');
      assert.ok(/CREATE INDEX ix ON p\(a\);/.test(r.sql) && r.manual.length === 1 && /Table p is rebuilt.*index ix \(descending\)/.test(r.manual[0]), r.sql); }

    // 2. an INVISIBLE index that is rebuilt (its columns change) stays invisible
    for (const gen of Object.keys(GENS)) {
      const to = S(tbl('p', [col('id'), col('a', { nullable: true }), col('b', { nullable: true })], { pk: ['id'], indexes: [{ name: 'iv', cols: ['a', 'b'], unique: false }] }));
      const r = (await go('CREATE TABLE p (id INT PRIMARY KEY, a INT, b INT, KEY iv (a) INVISIBLE) ENGINE=INNODB', to, { gens: [gen] }))[gen]; okRun(r, gen, 'invisible index');
      assert.deepStrictEqual([await q("SELECT group_concat(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema='t' AND index_name='iv'"), await q("SELECT group_concat(DISTINCT is_visible) FROM information_schema.statistics WHERE table_schema='t' AND index_name='iv'")], ['a,b', 'NO'], `${gen}: the rebuilt index is still INVISIBLE\n${r.sql}`);
    }

    // 3. two redundant indexes under a foreign key, both dropped: each looked like the other's stand-in, no key was bounced, the second DROP was ERROR 1553
    { const to = S(P(), C({ fks: [fk()] }, 'int')); to.tables[1].columns.push(col('b', { nullable: true }));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE p (id INT PRIMARY KEY) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k INT, b INT, UNIQUE KEY uq (k, b), KEY ix (k), CONSTRAINT f FOREIGN KEY (k) REFERENCES p(id)) ENGINE=INNODB', to))) {
        okRun(r, gen, 'two indexes dropped'); assert.deepStrictEqual([r.left, r.manual], [[], []], `${gen}: ${r.sql}`); assert.ok(/DROP FOREIGN KEY f;/.test(r.sql) && /ADD CONSTRAINT f FOREIGN KEY/.test(r.sql), `${gen}: the key is bounced\n${r.sql}`);
        assert.strictEqual(await q("SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='FOREIGN KEY'"), '1', gen); } }

    // 4. a key dropped and added back around a column change comes back as the database has it: an unticked rename, an action the target changed are not applied; a ticked rename is
    { const to = S(P('bigint'), C({ fks: [fk({ name: 'f_new', onDelete: 'SN' })] }, 'bigint')), opts = { props: CMP.defaultProps(), cur: 'from' }, db0 = 'CREATE TABLE p (id INT PRIMARY KEY) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k INT, CONSTRAINT f_old FOREIGN KEY (k) REFERENCES p(id) ON DELETE CASCADE ON UPDATE RESTRICT) ENGINE=INNODB';
      for (const [gen, r] of Object.entries(await go(db0, to, { pick: i => i.kind === 'alter-column', opts }))) { okRun(r, gen, 'unticked rename'); assert.strictEqual(await fks(), 'f_old:CASCADE/RESTRICT', `${gen}: the key is back as it was (name, ON DELETE and ON UPDATE, as the server stores them)\n${r.sql}`); assert.ok(/ON UPDATE RESTRICT/.test(r.sql.replace(/\n+/g, ' ')), `${gen}: the script writes ON UPDATE`); }
      for (const [gen, r] of Object.entries(await go(db0, to, { opts }))) { okRun(r, gen, 'ticked rename'); assert.strictEqual(await fks(), 'f_new:CASCADE/RESTRICT', `${gen}: renamed, and still CASCADE / RESTRICT\n${r.sql}`); assert.ok(/not transactional/.test(r.sql), 'the header says the keys are dropped and added back'); } }
    // a key whose name the comparison does not have (read from a file): it cannot be dropped, so it is not added back either: one key remains, not two. (MODIFY of a VARCHAR that both ends of a key share is accepted by the server even with the key in place.)
    { const to = S(tbl('p', [col('id', { type: 'varchar(20)' })], { pk: ['id'] }), tbl('c', [col('id'), col('k', { type: 'varchar(20)', nullable: true })], { pk: ['id'], fks: [fk({ name: undefined })], indexes: [{ name: 'k', cols: ['k'], unique: false }] })); // (the index the server made for the key is named k: with the key's name blanked below it reads as an index of its own)
      const r = (await go('CREATE TABLE p (id VARCHAR(10) PRIMARY KEY) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k VARCHAR(10), FOREIGN KEY (k) REFERENCES p(id)) ENGINE=INNODB', to, { gens: ['scriptFor'], edit: l => { l.tables.find(t => t.name === 'c').fks[0].name = undefined; } })).scriptFor;
      okRun(r, 'scriptFor', 'unnamed key'); assert.ok(r.manual.length === 1 && /does not add it back/.test(r.manual[0]), r.sql); assert.strictEqual(await q("SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='FOREIGN KEY'"), '1', 'the key is not duplicated'); }

    // 5. two tables that are both rebuilt, with a key between them: dropped and added back once (a second DROP FOREIGN KEY is ERROR 1091, a second ADD a duplicate)
    { const to = S(tbl('p', [col('id'), col('x', { type: 'bigint', nullable: true })], { pk: ['id'] }), tbl('c', [col('id'), col('k', { nullable: true }), col('y', { type: 'bigint', nullable: true })], { pk: ['id'], fks: [fk({ onDelete: 'C' })] }));
      const r = (await go('CREATE TABLE p (id INT PRIMARY KEY, x INT) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, k INT, y INT, CONSTRAINT f FOREIGN KEY (k) REFERENCES p(id) ON DELETE CASCADE) ENGINE=INNODB', to, { gens: ['modifyScript'] })).modifyScript;
      okRun(r, 'modifyScript', 'two rebuilt tables'); assert.deepStrictEqual([r.left, await fks()], [[], 'f:CASCADE/NO ACTION'], r.sql); }

    // 6. the primary key is replaced by another column and the AUTO_INCREMENT column dropped: the key goes with the column, DROP PRIMARY KEY was ERROR 1091
    { const to = S(tbl('t', [col('b'), col('n', { nullable: true })], { pk: ['b'] }));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE t (a INT AUTO_INCREMENT PRIMARY KEY, b INT NOT NULL, n INT) ENGINE=INNODB', to))) { okRun(r, gen, 'key replaced'); assert.deepStrictEqual([r.left, r.manual], [[], []], `${gen}: ${r.sql}`); assert.ok(!/DROP PRIMARY KEY/.test(r.sql), r.sql); } }

    // 7. MyISAM: a foreign key to a MyISAM table is refused by the server (ERROR 1824, "Failed to open the referenced table"): MANUAL; a table that is rebuilt stays MyISAM and the note lists what the rebuild loses
    { const to = S(P(), C({ fks: [fk()] }));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE p (id INT PRIMARY KEY) ENGINE=MyISAM; CREATE TABLE c (id INT PRIMARY KEY, k INT) ENGINE=INNODB', to))) { okRun(r, gen, 'key to MyISAM'); assert.ok(r.manual.length === 1 && /p is a MyISAM table.*1824/.test(r.manual[0]) && !/ADD CONSTRAINT/.test(r.sql), `${gen}: ${r.sql}`); } }
    { const to = S(tbl('m', [col('id'), col('x', { type: 'bigint', nullable: true }), col('g', { nullable: true }), col('ts', { type: 'timestamp', nullable: true, def: 'CURRENT_TIMESTAMP' }), col('s', { type: 'varchar(20)', nullable: true }), col('t', { type: 'text', nullable: true })], { pk: ['id'] }));
      const r = (await go("CREATE TABLE m (id INT PRIMARY KEY, x INT, g INT AS (x * 2) VIRTUAL, ts TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP, s VARCHAR(20) CHARACTER SET latin1, t TEXT, KEY ix_p (s(5)), FULLTEXT KEY ft (t)) ENGINE=MyISAM", to, { gens: ['modifyScript'] })).modifyScript;
      okRun(r, 'modifyScript', 'rebuilt MyISAM table'); assert.strictEqual(await q("SELECT engine FROM information_schema.tables WHERE table_schema='t' AND table_name='m'"), 'MyISAM', 'still MyISAM');
      assert.ok(r.manual.length === 1 && ['generated column g', 'ON UPDATE CURRENT_TIMESTAMP of column ts', 'collation latin1_swedish_ci of column s', 'index ix_p (prefix)', 'index ft (FULLTEXT)'].every(x => r.manual[0].includes(x)), r.manual.join('\n')); }
    // 8. a rebuilt table loses its triggers and CHECK constraints (they go with the old table when it is dropped, and the live schema has no CHECKs to write): the note names each, with its definition
    { const to = S(tbl('p', [col('id'), col('v', { type: 'bigint', nullable: true })], { pk: ['id'] }));
      const r = (await go('CREATE TABLE p (id INT PRIMARY KEY, v INT, CONSTRAINT ck_v CHECK (v > 0)) ENGINE=INNODB; CREATE TRIGGER trg_p BEFORE INSERT ON p FOR EACH ROW SET NEW.v = IFNULL(NEW.v, 1)', to, { gens: ['modifyScript'] })).modifyScript;
      okRun(r, 'modifyScript', 'rebuilt table with a trigger and a CHECK'); assert.ok(r.manual.length === 1 && /CHECK constraint ck_v: .*v.* > 0/.test(r.manual[0]) && /trigger trg_p \(BEFORE INSERT\): SET NEW\.v = IFNULL\(NEW\.v, 1\)/.test(r.manual[0]), r.manual.join('\n'));
      assert.strictEqual(await q("SELECT (SELECT count(*) FROM information_schema.triggers WHERE trigger_schema='t') + (SELECT count(*) FROM information_schema.table_constraints WHERE table_schema='t' AND constraint_type='CHECK')"), '0', 'what the note says is gone is gone'); }

    // 9. a key bounced around a primary key change comes back after the index it needs (the target's new index on the old key column): it came back first, ERROR 1822, and stayed dropped (8.4 and later need restrict_fk_on_non_standard_key=OFF for a key on a non-unique index)
    await q('SET GLOBAL restrict_fk_on_non_standard_key=OFF', '').catch(() => {});
    try {
      const to = S(tbl('p', [col('id'), col('code')], { pk: ['code'], indexes: [{ name: 'ix_new', cols: ['id'], unique: false }] }), tbl('c', [col('cid'), col('pid', { nullable: true })], { pk: ['cid'], fks: [fk({ name: 'fk1', cols: ['pid'] })], indexes: [{ name: 'fk1', cols: ['pid'], unique: false }] }));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE p (id INT NOT NULL, code INT NOT NULL, PRIMARY KEY (id), UNIQUE KEY uq_code (code)) ENGINE=INNODB; CREATE TABLE c (cid INT PRIMARY KEY, pid INT, CONSTRAINT fk1 FOREIGN KEY (pid) REFERENCES p(id)) ENGINE=INNODB', to))) {
        okRun(r, gen, 'key re-added after the index it needs'); assert.deepStrictEqual([r.left, r.manual, await fks()], [[], [], 'fk1:NO ACTION/NO ACTION'], `${gen}\n${r.sql}`);
        assert.ok(r.sql.indexOf('CREATE INDEX ix_new') < r.sql.indexOf('ADD CONSTRAINT fk1'), `${gen}: the index comes first\n${r.sql}`); }
    } finally { await q('SET GLOBAL restrict_fk_on_non_standard_key=ON', '').catch(() => {}); }

    // 10. a primary key that gets a column while a key of another table references its first column: the new key is not unique on exactly those columns, MySQL 8.4 refuses the key back (ERROR 6125) after it was dropped: MANUAL, the key and the primary key stay
    const strict = await q('SELECT @@restrict_fk_on_non_standard_key', '').then(x => x === '1', () => false); // (8.0 has no such variable and takes the key back as it is; so does 8.4 with it OFF, which the importer reports as `has.fkAnyKey`)
    { const to = S(tbl('p', [col('id'), col('code')], { pk: ['id', 'code'] }), tbl('c', [col('cid'), col('pid', { nullable: true })], { pk: ['cid'], fks: [fk({ name: 'fk1', cols: ['pid'] })], indexes: [{ name: 'fk1', cols: ['pid'], unique: false }] }));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE p (id INT NOT NULL, code INT NOT NULL, PRIMARY KEY (id)) ENGINE=INNODB; CREATE TABLE c (cid INT PRIMARY KEY, pid INT, CONSTRAINT fk1 FOREIGN KEY (pid) REFERENCES p(id)) ENGINE=INNODB', to))) {
        okRun(r, gen, 'primary key change under a key'); const pk = await q("SELECT group_concat(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema='t' AND table_name='p' AND index_name='PRIMARY'");
        if (strict) assert.ok(r.manual.length === 1 && /primary key of p is not changed.*fk1.*6125/.test(r.manual[0]) && !/DROP|ADD/.test(r.sql.replace(/--[^\n]*/g, '')) && pk === 'id', `${gen}: nothing changed\n${r.sql}`);
        else assert.ok(r.manual.length === 0 && /ADD CONSTRAINT fk1/.test(r.sql) && pk === 'id,code', `${gen}: a server that accepts the key as it is gets the plain script\n${r.sql}`); // (8.0: no such variable)
        assert.strictEqual(await fks(), 'fk1:NO ACTION/NO ACTION', gen); } }
    // the same primary key change in a table that is rebuilt anyway (a type change of another column): the key cannot come back on the new table either: MANUAL, no failing statement
    { const to = S(tbl('p', [col('id'), col('code'), col('x', { type: 'bigint', nullable: true })], { pk: ['id', 'code'] }), tbl('c', [col('cid'), col('pid', { nullable: true })], { pk: ['cid'], fks: [fk({ name: 'fk1', cols: ['pid'] })], indexes: [{ name: 'fk1', cols: ['pid'], unique: false }] }));
      const r = (await go('CREATE TABLE p (id INT NOT NULL, code INT NOT NULL, x INT, PRIMARY KEY (id)) ENGINE=INNODB; CREATE TABLE c (cid INT PRIMARY KEY, pid INT, CONSTRAINT fk1 FOREIGN KEY (pid) REFERENCES p(id)) ENGINE=INNODB', to, { gens: ['modifyScript'] })).modifyScript;
      okRun(r, 'modifyScript', 'rebuilt table, key to the old primary key'); assert.ok(strict ? r.manual.length === 1 && /primary key of p is not changed.*fk1.*6125/.test(r.manual[0]) && await fks() === 'fk1:NO ACTION/NO ACTION' : r.manual.length === 0 && await fks() === 'fk1:NO ACTION/NO ACTION', `${r.manual.join('\n')}\n${r.sql}`); } // (strict: the table is rebuilt with its old key, as the plain script leaves it: the foreign key is not lost)

    // 11. an index named like the key (made by the server for it, or by a person: the two cannot be told apart) that the target widens: the pair is rebuilt with the key around it; CREATE INDEX of the taken name was ERROR 1061 when a person made it, and the key stayed dropped
    { const to = S(tbl('p', [col('id', { type: 'bigint' })], { pk: ['id'] }), tbl('c', [col('cid'), col('pid', { type: 'bigint', nullable: true })], { pk: ['cid'], fks: [fk({ name: 'fk1', cols: ['pid'] })], indexes: [{ name: 'fk1', cols: ['pid', 'cid'], unique: false }] }));
      for (const [made, ix] of [['by the server', ''], ['by a person', 'KEY fk1 (pid), ']]) for (const [gen, r] of Object.entries(await go(`CREATE TABLE p (id INT PRIMARY KEY) ENGINE=INNODB; CREATE TABLE c (cid INT PRIMARY KEY, pid INT, ${ix}CONSTRAINT fk1 FOREIGN KEY (pid) REFERENCES p(id)) ENGINE=INNODB`, to))) {
        okRun(r, gen, `widened index of the key's name, made ${made}`); assert.deepStrictEqual([r.left, r.manual, await fks()], [[], [], 'fk1:NO ACTION/NO ACTION'], `${gen} (${made})\n${r.sql}`);
        assert.strictEqual(await q("SELECT group_concat(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema='t' AND table_name='c' AND index_name='fk1'"), 'pid,cid', `${gen} (${made}): the index is widened`); } }
    // 12. a type change of the referenced key column together with the key widening: the type change bounces the key, which came back on the rebuilt table's new key (not unique on exactly (id)): ERROR 6125 on 8.4 and later; now MANUAL, the old key stays, nothing is lost
    { const to = S(tbl('p', [col('id', { type: 'bigint' }), col('code')], { pk: ['id', 'code'] }), tbl('c', [col('cid'), col('pid', { type: 'bigint', nullable: true })], { pk: ['cid'], fks: [fk({ name: 'fk1', cols: ['pid'] })], indexes: [{ name: 'fk1', cols: ['pid'], unique: false }] }));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE p (id INT NOT NULL, code INT NOT NULL, PRIMARY KEY (id)) ENGINE=INNODB; CREATE TABLE c (cid INT PRIMARY KEY, pid INT, CONSTRAINT fk1 FOREIGN KEY (pid) REFERENCES p(id)) ENGINE=INNODB', to))) {
        okRun(r, gen, 'type change and primary key change under a key');
        assert.deepStrictEqual([await fks(), await q("SELECT group_concat(column_type ORDER BY table_name, column_name) FROM information_schema.columns WHERE table_schema='t' AND column_name IN ('id', 'pid')")], ['fk1:NO ACTION/NO ACTION', 'bigint,bigint'], `${gen}\n${r.sql}`);
        const pk = await q("SELECT group_concat(column_name ORDER BY seq_in_index) FROM information_schema.statistics WHERE table_schema='t' AND table_name='p' AND index_name='PRIMARY'");
        if (strict) assert.ok(r.manual.length === 1 && /primary key of p is not changed.*fk1.*6125/.test(r.manual[0]) && pk === 'id', `${gen}\n${r.sql}`); else assert.ok(r.manual.length === 0 && pk === 'id,code', `${gen}\n${r.sql}`); } }
    // 13. the only column of a table replaced: DROP COLUMN of the old one first was ERROR 1090 in the version script
    { const to = S(tbl('t1', [col('b', { type: 'varchar(10)' })]));
      for (const [gen, r] of Object.entries(await go('CREATE TABLE t1 (a INT NOT NULL) ENGINE=INNODB', to))) { okRun(r, gen, 'the only column replaced'); assert.deepStrictEqual([r.left, r.manual, await q("SELECT group_concat(column_name) FROM information_schema.columns WHERE table_schema='t' AND table_name='t1'")], [[], [], 'b'], `${gen}\n${r.sql}`); } }
    // 14. a rebuilt table keeps the names of its unique keys (ADD UNIQUE alone named them after their first column: uq_x became x)
    { const to = S(tbl('t1', [col('id'), col('x'), col('y', { type: 'bigint', nullable: true })], { pk: ['id'], uniques: [{ name: 'uq_x', cols: ['x'] }, { name: 'uq_xy', cols: ['x', 'y'] }] }));
      const r = (await go('CREATE TABLE t1 (id INT PRIMARY KEY, x INT NOT NULL, y INT, UNIQUE KEY uq_x (x), UNIQUE KEY uq_xy (x, y)) ENGINE=INNODB', to, { gens: ['modifyScript'] })).modifyScript;
      okRun(r, 'modifyScript', 'rebuilt table with named unique keys'); assert.deepStrictEqual([r.left, r.manual, await q("SELECT group_concat(DISTINCT index_name ORDER BY index_name) FROM information_schema.statistics WHERE table_schema='t' AND table_name='t1'")], [[], [], 'PRIMARY,uq_x,uq_xy'], r.sql); }
    // 15. a rebuilt MyISAM table whose comments hold the text of the engine clause: still MyISAM, the comments as they were (the first match of the text, inside a column comment, was replaced and the table became InnoDB)
    { const c = 'see )ENGINE=INNODB note', to = S(tbl('m', [col('id'), col('x', { nullable: true, comment: c }), col('y', { type: 'bigint', nullable: true })], { pk: ['id'], comment: c }));
      const r = (await go(`CREATE TABLE m (id INT PRIMARY KEY, x INT COMMENT '${c}', y INT) ENGINE=MyISAM COMMENT='${c}'`, to, { gens: ['modifyScript'] })).modifyScript;
      okRun(r, 'modifyScript', 'rebuilt MyISAM table with engine text in its comments');
      assert.deepStrictEqual([await q("SELECT concat(engine, '|', table_comment) FROM information_schema.tables WHERE table_schema='t' AND table_name='m'"), await q("SELECT column_comment FROM information_schema.columns WHERE table_schema='t' AND table_name='m' AND column_name='x'")], [`MyISAM|${c}`, c], r.sql); }
    note(`${tag}: compare of a live database — unreadable and hidden indexes, redundant indexes dropped together, keys added back as they were (once), a replaced AUTO_INCREMENT key, MyISAM tables, triggers and CHECKs of a rebuilt table, key order and exact-key guard around a primary key change, a widened key index: both generators on a real server`, 'VERIFIED');
  }

  // Referential actions: what the app writes for each action, what the server stores and does.
  async function actions() {
    const raw = {};
    for (const a of ['CASCADE', 'SET NULL', 'RESTRICT', 'NO ACTION', 'SET DEFAULT']) for (const on of ['DELETE', 'UPDATE']) {
      await fresh(); await q(`CREATE TABLE p (id INT PRIMARY KEY) ENGINE=INNODB; CREATE TABLE c (id INT PRIMARY KEY, pid INT NULL DEFAULT 7, FOREIGN KEY (pid) REFERENCES p(id) ON ${on} ${a}) ENGINE=INNODB`);
      const rule = await q("SELECT concat(delete_rule, '/', update_rule) FROM information_schema.referential_constraints WHERE constraint_schema='t'");
      await q('INSERT INTO p VALUES (1), (7); INSERT INTO c VALUES (1, 1)');
      let did; try { await q(on === 'DELETE' ? 'DELETE FROM p WHERE id=1' : 'UPDATE p SET id=5 WHERE id=1'); did = await q("SELECT coalesce((SELECT concat(id, ':', coalesce(pid, 'NULL')) FROM c), 'row gone')"); } catch (e) { did = /ERROR 1451/.test(e.message) ? 'refused (1451)' : e.message; }
      raw[`${on} ${a}`] = `${rule} -> ${did}`;
    }
    assert.deepStrictEqual(raw, { // the server accepts all five clauses; SET DEFAULT is stored but InnoDB then acts as NO ACTION (it refuses, as for RESTRICT)
      'DELETE CASCADE': 'CASCADE/NO ACTION -> row gone', 'UPDATE CASCADE': 'NO ACTION/CASCADE -> 1:5', 'DELETE SET NULL': 'SET NULL/NO ACTION -> 1:NULL', 'UPDATE SET NULL': 'NO ACTION/SET NULL -> 1:NULL',
      'DELETE RESTRICT': 'RESTRICT/NO ACTION -> refused (1451)', 'UPDATE RESTRICT': 'NO ACTION/RESTRICT -> refused (1451)', 'DELETE NO ACTION': 'NO ACTION/NO ACTION -> refused (1451)', 'UPDATE NO ACTION': 'NO ACTION/NO ACTION -> refused (1451)',
      'DELETE SET DEFAULT': 'SET DEFAULT/NO ACTION -> refused (1451)', 'UPDATE SET DEFAULT': 'NO ACTION/SET DEFAULT -> refused (1451)' }, ver + ': server behaviour of each action');
    // the app: every action of the model (R C SN SD, and none), on delete and on update
    const wants = { R: ['RESTRICT', ' RESTRICT'], C: ['CASCADE', ' CASCADE'], SN: ['SET NULL', ' SET NULL'], SD: [undefined, ''], none: [undefined, ''] }; // SET DEFAULT is not written for MySQL (RI_ACTIONS): no clause, so NO ACTION
    for (const [act, [word, text]] of Object.entries(wants)) for (const on of ['d', 'u']) {
      const M = { v: 2, e: ['p', 'c'].map(id => ({ id, n: id, x: 0, y: 0, a: [{ id: id + 'k', n: 'Id', t: 'INTEGER', pk: true }] })), r: [], views: [], target: 'mysql', platform: 'mysql', version: 'MySQL 8.x' };
      m.addRel(M, 'p', 'c'); M.r[0].opt = true; if (act !== 'none') M.r[0].trg = { p: { [on]: act } };
      assert.strictEqual(m.validate(M), null);
      const sql = ddl.sql(M, 'mysql'), clause = ddl.riClause('mysql', ddl.toSchema(M, 'mysql').tables.find(t => t.name === 'c').fks[0]);
      assert.strictEqual(clause, text ? ` ON ${on === 'd' ? 'DELETE' : 'UPDATE'}${text}` : '', `${act}/${on}: what the script says`);
      await fresh(); await q(sql);
      const fk = (await read()).schema.tables.find(t => t.name === 'c').fks[0];
      assert.deepStrictEqual([fk.onDelete, fk.onUpdate], on === 'd' ? [word, undefined] : [undefined, word], `${act}/${on}: what the server stored, as it is read back`);
    }
    note(`${tag}: referential actions — the server accepts all five (SET DEFAULT is stored but acts as NO ACTION); the app writes RESTRICT, CASCADE, SET NULL and no clause for SET DEFAULT, and reads each back`, 'VERIFIED');
  }

  // The connection path: loopback is not encrypted by choice; a login that requires TLS refuses it and works with "Use TLS"; the password never reaches an error message.
  async function connection() {
    await fresh(); await q("CREATE USER 'pwuser'@'%' IDENTIFIED BY 'secret1'; CREATE USER 'tlsuser'@'%' IDENTIFIED BY 'secret2' REQUIRE SSL; GRANT SELECT ON t.* TO 'pwuser'@'%'; GRANT SELECT ON t.* TO 'tlsuser'@'%'", '');
    await q('CREATE TABLE x (id INT PRIMARY KEY)');
    await q("CREATE USER 'nopw'@'%'; GRANT SELECT ON t.* TO 'nopw'@'%'", '');
    // review t_8627bf15 A5 (iii): a password login on caching_sha2_password over plain TCP needs the server's RSA key; mysql2 refuses to fetch it unencrypted (PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED) and so do we:
    // the key error with what works, no retry. FLUSH PRIVILEGES empties the server's caching_sha2 cache first: after one TLS login the account would pass plain by fast auth (QA t_cc72ffc6).
    await q('FLUSH PRIVILEGES', '');
    await assert.rejects(read({ user: 'pwuser', password: 'secret1' }), e => e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' && KEY_ERR.test(e.message) && !/allowPublicKeyRetrieval|serverPublicKey/.test(e.message), 'plain local TCP, caching_sha2 password login: the key error');
    // (iv) an account without a password needs no key: plain local TCP works, no warning on this computer (an explicit choice)
    const ok = await read({ user: 'nopw' }); assert.deepStrictEqual([ok.warnings, ok.schema.tables.length], [[], 1], 'plain local TCP: no warning on this computer (an explicit choice)');
    const wrong = await read({ user: 'pwuser', password: 'pwuser', ssl: true, sslInsecure: true }).then(() => null, e => e); // the password equals the user name, which the server's message repeats (over TLS: plain stops at the key)
    assert.ok(wrong && wrong.code === 'ER_ACCESS_DENIED_ERROR' && /pwuser/.test(wrong.message), wrong && wrong.message);
    assert.ok(!/pwuser/.test(db.scrub(wrong, 'pwuser')) && /\*\*\*/.test(db.scrub(wrong, 'pwuser')), db.scrub(wrong, 'pwuser'));
    await assert.rejects(read({ user: 'tlsuser', password: 'secret2' }), e => e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' && KEY_ERR.test(e.message), 'the login that requires TLS, over plain TCP: stopped at the key request (cold cache), before the server refuses it for REQUIRE SSL');
    await assert.rejects(read({ user: 'tlsuser', password: 'secret2', ssl: true }), e => /self.signed|CERT|UNABLE_TO/i.test(`${e.code} ${e.message}`), 'TLS verifies the certificate: the auto-generated one is refused');
    assert.strictEqual((await read({ user: 'tlsuser', password: 'secret2', ssl: true, sslInsecure: true })).schema.tables.length, 1, 'TLS with verification skipped (self-signed dev server)');
    // a host that is not this computer: TLS first, verified; a certificate problem is an error with the way out, never a reason to go plain
    const named = await read({ host: 'localhost.', user: 'pwuser', password: 'secret1' }).then(() => null, e => e);
    assert.ok(named && /Tick "Use TLS" and "Skip certificate verification"/.test(named.message), named && named.message);
    note(`${tag}: connection — plain local TCP (a caching_sha2 password login stopped at the key request with what works; no password: works), TLS required/verified/skipped, certificate error with its hint, wrong password scrubbed from the message`, 'VERIFIED');
  }

  // A server that has no TLS at all: a host that is not this computer is refused unless No encryption is ticked, and then the import says so, in db.js words.
  async function plainServer() {
    const s = await myc.start(['--tls-version=']);
    try {
      await myc.query(s, 'CREATE DATABASE t', '');
      const cfg = o => db.parseConn({ kind: 'mysql', host: 'localhost.', port: s.port, user: 'root', database: 't', ...o });
      await assert.rejects(db.introspectMysql(cfg({})), e => e.message === 'The server localhost. does not offer TLS: tick "No encryption" to connect without it. (The password and the schema would cross the network in plain text.)', 'nothing ticked: the connection stops (no silent plain retry)');
      const r = await db.introspectMysql(cfg({ plain: true }));
      assert.deepStrictEqual(r.warnings, [db.plainWarning({ host: 'localhost.' })]);
      assert.strictEqual(r.warnings[0], 'The connection to localhost. was not encrypted (No encryption is ticked): the password and the schema crossed the network in plain text.');
      // a password on this caching_sha2 account (root has none, so any password is wrong) needs a full login, which mysql2 refuses before anything is sent (review t_8627bf15 A3, A5 vi): the key error, never
      // ER_ACCESS_DENIED (the driver stops at the key request, before the server checks the password), and no plain notice (nothing crossed the network)
      await assert.rejects(db.introspectMysql(cfg({ plain: true, password: 'wrong' })), e => e.code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED' && KEY_ERR.test(e.message) && !/allowPublicKeyRetrieval|serverPublicKey/.test(e.message) && !e.message.includes(db.plainWarning({ host: 'localhost.' })), 'a wrong password over a plain connection: the key error, no notice');
      // any other error of a plain connection still carries the notice
      await assert.rejects(db.introspectMysql(cfg({ plain: true, database: 'nope' })), e => e.code === 'ER_BAD_DB_ERROR' && e.message.endsWith(`(${db.plainWarning({ host: 'localhost.' })})`), 'another error over a plain connection carries the notice');
      note(`${tag}: connection — a server without TLS: the connection stops with the refusal; with No encryption ticked, plain with the notice, exactly (also on an error); a password login refused for key retrieval, without the notice`, 'VERIFIED');
    } finally { s.stop(); }
  }
};
module.exports.ODD = ODD; module.exports.ODD_X = ODD_X; // (test/e2e/live-sqlserver-oracle.js drives the wizards on the same database)
