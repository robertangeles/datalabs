// run: node test/ddl-layout.test.js — the layout of the Generate Database script: table order, the foreign key section, the header and the blank lines.
// Names are invented. The byte-exact comparison is in test/platforms-layout.test.js (layout) and test/golden.
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js');
const E = (id, n, sc, attrs) => ({ id, n, sc, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(o || {}) })) });
// Created in this order: Zebra (owner b), apple (owner z), Mango (owner a), Kiwi (owner b). Relationships: 1 Zebra->Mango, 2 apple->Mango, 3 Zebra->apple.
const model = (uc, c = x => x) => { // uc: capitalised names (PostgreSQL quotes them, so only Oracle and the like are asked for them)
  const N = n => (uc ? n[0].toUpperCase() + n.slice(1) : n), id = uc ? 'Id' : 'id';
  const M = { v: 2, e: [E('ze', N('zebra'), 'b_owner', [[id, 'INTEGER', { pk: true }]]), E('ap', 'apple', 'z_owner', [[id, 'INTEGER', { pk: true }]]), E('ma', N('mango'), 'a_owner', [[id, 'INTEGER', { pk: true }]]), E('ki', N('kiwi'), 'b_owner', [[id, 'INTEGER', { pk: true }]])], r: [], views: [] };
  m.addRel(M, 'ze', 'ma', {}); m.addRel(M, 'ap', 'ma', {}); m.addRel(M, 'ze', 'ap', {});
  M.e[2].a.filter(a => a.fk).forEach((a, i) => { a.fk.crole = ['zebra_id', 'apple_id'][i] || a.n; });
  assert.strictEqual(m.validate(M), null); return M;
};
const banner = { project: 'Zoo', when: 'W' }, order = (s, re) => [...s.matchAll(re)].map(x => x[1]);
const pg = ddl.sql(model(), 'postgres', { banner });

// the banner: one comment line per fact, one blank line before the first object's comment line, the statement right under it
assert.ok(pg.startsWith('-- Archos DataLabs\n-- Model:    Zoo\n-- Platform: PostgreSQL 13.x-16.x\n-- Created:  W\n\n-- Table: apple\nCREATE TABLE apple('), pg.slice(0, 260));
assert.ok(ddl.sql(model(), 'sqlserver', { banner }).startsWith('/*\n * Archos DataLabs\n * Model:    Zoo\n * Platform: Microsoft SQL Server 2022\n * Created:  W\n */\n\n/* Table: apple */\nCREATE TABLE apple('), 'block comments: the same lines inside one block comment');
assert.ok(ddl.sql(model(), 'postgres', { banner: { project: 'Zoo', company: 'Acme', author: 'Ann', when: 'W', version: '9.9' } }).startsWith('-- Archos DataLabs 9.9\n-- Model:    Zoo\n-- Platform: PostgreSQL 13.x-16.x\n-- Created:  W\n-- Company:  Acme\n-- Author:   Ann\n\n'), 'the version, then Model, Platform, Created, Company, Author');
assert.ok(ddl.sql(model(), 'postgres', { banner: { project: '' } }).startsWith('-- Archos DataLabs\n-- Model:    Untitled\n-- Platform: PostgreSQL 13.x-16.x\n\n'), 'no version, no date: those lines left out; no name: Untitled');

// CREATE TABLE blocks by the name the script writes (case-insensitive), not by owner; with Generate Owner on, by the owner-qualified name
assert.deepStrictEqual(order(pg, /^CREATE TABLE (\w+)\(/gm), ['apple', 'kiwi', 'mango', 'zebra'], 'by table name, not by owner (b_owner, z_owner, a_owner, b_owner)');
assert.deepStrictEqual(order(ddl.sql(model(), 'postgres', { banner, owner: true }), /^CREATE TABLE ([\w.]+)\(/gm), ['a_owner.mango', 'b_owner.kiwi', 'b_owner.zebra', 'z_owner.apple'], 'Generate Owner: the written name is owner.table');
assert.deepStrictEqual(order(ddl.sql(model(true), 'oracle', { banner }), /^CREATE TABLE (\w+)\(/gm), ['apple', 'Kiwi', 'Mango', 'Zebra'], 'case-insensitive, and the same on the other platforms');
assert.deepStrictEqual(order(ddl.sql(model(), 'postgres', { banner, ri: 'create', riOrder: 'alphabetical' }), /^CREATE TABLE (\w+)\(/gm), ['apple', 'kiwi', 'mango', 'zebra'], 'FKs inside CREATE TABLE, alphabetical');

// the FK section: one comment line per child table (alphabetical; a table without a foreign key has none), the three-line form, constraint number order, two blank lines after each block
const fk = pg.slice(pg.indexOf('-- Table: apple\nALTER'));
assert.strictEqual(fk, `-- Table: apple\nALTER TABLE apple ADD CONSTRAINT "Refzebra3" \n    FOREIGN KEY (zebra_id)\n    REFERENCES zebra(id)\n;\n\n\n` +
  `-- Table: mango\nALTER TABLE mango ADD CONSTRAINT "Refzebra1" \n    FOREIGN KEY (zebra_id)\n    REFERENCES zebra(id)\n;\n\nALTER TABLE mango ADD CONSTRAINT "Refapple2" \n    FOREIGN KEY (apple_id)\n    REFERENCES apple(id)\n;\n\n\n`, fk);
assert.ok(!pg.includes('-- Table: kiwi\nALTER') && !pg.includes('-- Table: zebra\nALTER'), 'no comment line for a table that has no foreign key');
assert.ok(pg.endsWith(';\n\n\n'), 'the script ends with the last foreign key block and two blank lines');
assert.ok(pg.includes(';\n\n\n\n-- Table: kiwi\nCREATE TABLE'), 'CREATE TABLE blocks: three blank lines between them');
// the same three lines on the other platforms (trailing space after the name or after ADD, SQL Server too); SQLite keeps its keys inside CREATE TABLE
for (const d of ['oracle', 'mysql', 'db2', 'sqlserver']) assert.ok(new RegExp('ALTER TABLE apple ADD CONSTRAINT \\S+ \\n    FOREIGN KEY \\(zebra_id\\)\\n    REFERENCES zebra\\(id\\)\\n(;|go)\\n').test(ddl.sql(model(), d, { banner })), d);
assert.ok(/ALTER TABLE apple ADD \n    FOREIGN KEY \(zebra_id\)\n    REFERENCES zebra\(id\)\n;/.test(ddl.sql(model(), 'postgres', { banner, fkName: false })), 'no constraint name: `ADD ` with its trailing space');
assert.ok(!/ALTER TABLE/.test(ddl.sql(model(), 'sqlite', { banner })), 'SQLite: the keys are inside CREATE TABLE');
assert.ok(/ADD CONSTRAINT Refzebra3 \n    FOREIGN KEY \(zebra_id\)\n    REFERENCES [\w.]*zebra\n;/.test(ddl.sql(model(), 'databricks', { banner })), 'Databricks: three lines, no column list after REFERENCES');
// an index block is followed by no blank line, a foreign key block by two
const ix = model(); ix.e[0].idx = [{ id: 'i1', n: 'ix_a', cols: [ix.e[0].a[0].id], uq: false, ie: true }];
assert.ok(ddl.sql(ix, 'postgres', { banner, ieIdx: true }).includes('CREATE INDEX ix_a ON zebra(id)\n;\n-- Table: apple\n'), 'an index block: no blank line after it');
console.log('ddl-layout ok');
