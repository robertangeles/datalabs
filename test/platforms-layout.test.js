// run: node test/platforms-layout.test.js [--write] — stage 5e: one assertion per fact, against golden scripts (test/golden/layout/*.sql, test/golden/layout-zos/*.sql) that are
// snapshots of our own output; --write regenerates them when the output changes on purpose. The facts:
// Db2 z/OS foreign key names (section 1), CHECK names on PostgreSQL 13-16 / MySQL 8 / Snowflake (2, 3), PostgreSQL inheritance (4), the name options unticked (8), the z/OS modify script (7), Teradata CLOB(1M) (10)
// and the line endings of saved scripts (9).
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), PL = require('../platforms.js'), CMP = require('../compare.js'), PGEN = require('../physical-generate.js'), REPO = require('../repo.js');

const GOLD = path.join(__dirname, 'golden', 'layout'), G12 = path.join(__dirname, 'golden', 'layout-zos'), WRITE = process.argv.includes('--write'), written = new Set();
// --write: the first text a run gives a golden is written (a golden compared both with and without its banner is written with it, by layout() before same())
const snap = (dir, code, text) => { const f = path.join(dir, code + '.sql'); if (WRITE && !written.has(f)) { fs.writeFileSync(f, text); written.add(f); } };
const raw = code => fs.readFileSync(path.join(GOLD, code + '.sql'), 'utf8');
// without the banner (a golden written with one is also compared with a script written without) and the line ends
const norm = s => s.replace(/\r/g, '').replace(/^(?:\/\*\n \* Archos DataLabs[\s\S]*?\n \*\/|-- Archos DataLabs[^\n]*(?:\n-- [^\n]*)*)\n\n/, '');
const E = (id, n, attrs, o) => ({ id, n, x: 0, y: 0, ...(o || {}), a: attrs.map(([an, t, ao], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(ao || {}) })) });
const flat = s => s.replace(/\s+/g, ' '); // (a foreign key on one line, for the regular expressions below)
const dialect = fam => PL.family(fam).dialect;

// ---- the Customer / Orders sample (Sample.model), with the table constraint `tkAmt` of section 2 when tc is set
function sample(fam, ver, tc) {
  const M = { v: 2, target: dialect(fam), platform: fam, version: ver, e: [
    E('cu', 'Customer', [['Id', 'INTEGER', { pk: true, ai: true, seed: 1, inc: 1 }], ['Name', 'VARCHAR(100)', { nn: true }], ['Created', 'TIMESTAMP'], ['Amount', 'DECIMAL(12,2)', { rt: '@var > 0', rn: 'ckAmount' }]]),
    E('or', 'Orders', [['Id', 'INTEGER', { pk: true }], ['Note', 'TEXT']]),
  ], r: [], views: [] };
  m.addRel(M, 'cu', 'or', {}); M.e[1].a.find(a => a.fk).fk.crole = 'CustomerId';
  M.e[0].idx = [{ id: 'i1', n: 'IX_Name', cols: [M.e[0].a[1].id], uq: false, ie: true }];
  if (tc) M.e[0].ck = [{ id: 'k1', n: 'tkAmt', x: 'Amount < 1000000' }];
  return M;
}
const PG = ['postgres', 'PostgreSQL 13.x-16.x'], MY = ['mysql', 'MySQL 8.x'], SN = ['snowflake', 'Snowflake'], MS = ['sqlserver', 'Microsoft SQL Server 2019'], TD = ['teradata', 'Teradata 15.x'], Z13 = ['db2', 'IBM Db2 for z/OS 13.x'];
const run = ([fam, ver], g, tc) => { const M = sample(fam, ver, tc); assert.strictEqual(m.validate(M), null); return ddl.sql(M, dialect(fam), { ieIdx: true, banner: null, ...g }); };
const OFF = { pkName: false, ukName: false, tblConName: false, colConName: false, fkName: false, fkSupply: false }; // the name options unticked (section 8)
const same = (code, text) => { snap(GOLD, code, ddl.scriptFile(text, { target: 'postgres' })); assert.strictEqual(norm(text), norm(raw(code)), `${code}: the golden script`); };

// ---- 1. Db2 z/OS foreign key names (FKN.model: parents A, Tax, Store, Product, Customer, Warehouse, SalesInvoice, CustomerAccountTypes, ShipRegionNorth, ShipRegionSouth, then Store again with the rolename p3b, then Child2)
const PARENTS = [['A', 'p1'], ['Tax', 'p2'], ['Store', 'p3'], ['Product', 'p4'], ['Customer', 'p5'], ['Warehouse', 'p6'], ['SalesInvoice', 'p7'], ['CustomerAccountTypes', 'p8'], ['ShipRegionNorth', 'p9'], ['ShipRegionSouth', 'p10']];
function fkn([fam, ver], child2 = true) {
  const M = { v: 2, target: dialect(fam), platform: fam, version: ver, e: [...PARENTS.map(([n, k]) => E(n, n, [[k, 'INTEGER', { pk: true }]])), E('Child', 'Child', [['c1', 'INTEGER', { pk: true }]]), ...(child2 ? [E('Child2', 'Child2', [['c2', 'INTEGER', { pk: true }]])] : [])], r: [], views: [] };
  for (const [n] of PARENTS) m.addRel(M, n, 'Child', {});
  m.addRel(M, 'Store', 'Child', { resolve: { Storep3: { action: 'role', name: 'p3b' } } });
  const C = M.e.find(e => e.id === 'Child'), [x] = C.a.splice(C.a.findIndex(a => a.n === 'p3b'), 1); C.a.splice(C.a.findIndex(a => a.n === 'p3') + 1, 0, x); // (p3b right after p3)
  if (child2) for (const n of ['Product', 'A', 'Customer']) m.addRel(M, n, 'Child2', {});
  assert.strictEqual(m.validate(M), null); return M;
}
const fkLines = text => [...text.replace(/\r/g, '').matchAll(/FOREIGN KEY (\w+) \((\w+)\)/g)].map(x => x[1] + ' ' + x[2]);
{
  const z = ddl.sql(fkn(Z13), 'db2', { banner: null, ieIdx: true });
  same('ZOS13B_1', z);
  assert.deepStrictEqual(fkLines(z), ['RefA1 p1', 'RefTax2 p2', 'RefStor3 p3', 'RefProd4 p4', 'RefCust5 p5', 'RefWare6 p6', 'RefSale7 p7', 'RefCust8 p8', 'RefShip9 p9', 'RefShi10 p10', 'RefSto11 p3b', 'RefPro12 p4', 'RefA13 p1', 'RefCus14 p5'], 'whole name at most 8 characters: RefStor3, RefShi10, RefA13; the counter is the relationship\'s ordinal in the model');
  assert.deepStrictEqual(fkLines(raw('ZOS13B_1')), fkLines(z), 'the same names as the golden, in script order');
  assert.ok(fkLines(z).every(l => l.split(' ')[0].length <= 8), 'at most 8 characters each');
  assert.notStrictEqual(fkLines(z)[4].split(' ')[0], fkLines(z)[7].split(' ')[0], 'Customer and CustomerAccountTypes collide after the cut (RefCust) and are told apart by the counter alone');
  assert.deepStrictEqual([fkLines(z)[2], fkLines(z)[10]].map(l => l.split(' ')[0]), ['RefStor3', 'RefSto11'], 'the same parent twice: the prefix shrinks when the counter gets two digits');
  assert.ok(/ADD \n {4}FOREIGN KEY RefA1 \(p1\)\n {4}REFERENCES A\(p1\)  ENFORCED\n/.test(z) && !/CONSTRAINT Ref/.test(z), 'z/OS writes ADD FOREIGN KEY <name> (...) with no CONSTRAINT keyword');
  same('ZOS13_1', ddl.sql(fkn(Z13, false), 'db2', { banner: null, ieIdx: true })); // 11 relationships, no Child2
  // the other platforms keep the full name with the same counter
  const pg = ddl.sql(fkn(PG), 'postgres', { banner: null, ieIdx: true }); same('PGFKN_1', pg);
  assert.ok(/ADD CONSTRAINT "RefCustomerAccountTypes8" /.test(pg) && /"RefShipRegionSouth10"/.test(pg) && /"RefCustomer14"/.test(pg), 'PostgreSQL 13-16: no cut');
  // Db2 LUW cuts an automatic name to 18 characters too (RefCustomerAccoun8, Refmodifier_grou23), the number whole
  assert.deepStrictEqual(PL.version('db2', 'IBM Db2 for LUW 11.x-12.x').flags, { fkMax: 18 });
  const luw = ddl.sql(fkn(['db2', 'IBM Db2 for LUW 11.x-12.x']), 'db2', { banner: null, ieIdx: true });
  const luwN = [...luw.matchAll(/ADD CONSTRAINT (\w+)/g)].map(x => x[1]);
  assert.deepStrictEqual(luwN.slice(0, 9), ['RefA1', 'RefTax2', 'RefStore3', 'RefProduct4', 'RefCustomer5', 'RefWarehouse6', 'RefSalesInvoice7', 'RefCustomerAccoun8', 'RefShipRegionNort9'], 'LUW: at most 18 characters, the parent part cut');
  assert.ok(luwN.every(l => l.length <= 18) && luwN[9] === 'RefShipRegionSou10', 'two digits: one parent character fewer (RefShipRegionNort9 is 18, RefShipRegionSou10 too)');
  assert.ok(/ADD CONSTRAINT RefCustomer1 /.test(run(['db2', 'IBM Db2 for LUW 11.x-12.x'])), 'Db2 LUW: ADD CONSTRAINT <full name>');
  // the Generate Physical Model wizard freezes the same names into the new independent model
  const L = fkn(PG), N = JSON.parse(JSON.stringify(L)); delete N.platform; delete N.version; N.target = 'postgres'; for (const r of N.r) delete r.cname;
  const { entry } = PGEN.generate(N, { name: 'Z', platform: 'db2', version: 'IBM Db2 for z/OS 13.x', entities: N.e.map(e => e.id), views: [] });
  assert.deepStrictEqual(entry.owned.rels.map(r => r.cname), ['RefA1', 'RefTax2', 'RefStor3', 'RefProd4', 'RefCust5', 'RefWare6', 'RefSale7', 'RefCust8', 'RefShip9', 'RefShi10', 'RefSto11', 'RefPro12', 'RefA13', 'RefCus14'], 'the wizard on z/OS');
  // a hostile parent name still ends up in a quoted name only
  const H = fkn(Z13, false); H.e[0].n = 'A"; DROP TABLE x; --'; H.e[0].id = 'A'; const hz = ddl.sql(H, 'db2', { banner: null, quote: true });
  assert.ok(!/DROP TABLE x/.test(hz.replace(/"(?:[^"]|"")*"/g, '""')), hz.slice(0, 300));
}

// ---- 1b. three-digit counters (Z13M_1, Z13N_1, Z13P_1: 112 relationships each, the parents' lengths differ per ordinal) and typed names (Z13T_1, PGT_1)
{
  const g12 = code => fs.readFileSync(path.join(G12, code + '.sql'), 'utf8').replace(/\r\n/g, '\n');
  for (const code of ['Z13M_1', 'Z13N_1', 'Z13P_1']) {
    const g = g12(code), fks = [...g.matchAll(/FOREIGN KEY (\w+) \(f(\d+)\)\n\s+REFERENCES (\w+)\(id\)/g)].map(x => ({ name: x[1], n: +x[2], parent: x[3] })).sort((a, b) => a.n - b.n);
    assert.strictEqual(fks.length, 112, code + ': 112 foreign keys'); assert.deepStrictEqual(fks.map(f => f.n), fks.map((f, i) => i + 1));
    const M = { v: 2, target: 'db2', platform: 'db2', version: Z13[1], e: [...[...new Set(fks.map(f => f.parent))].map(n => E(n, n, [['id', 'INTEGER', { pk: true }]])), E('Kid', 'Kid', [['k', 'INTEGER', { pk: true }]])], r: [], views: [] };
    fks.forEach((f, i) => { const r = m.addRel(M, f.parent, 'Kid', { resolve: { [f.parent + 'id']: { action: 'role', name: 'f' + f.n } } }); r.no = i + 1; });
    assert.strictEqual(m.validate(M), null);
    const out = ddl.sql(M, 'db2', { banner: null }); snap(G12, code, out); const mine = [...out.matchAll(/FOREIGN KEY (\w+) \(f(\d+)\)/g)].map(x => x[1] + ' ' + x[2]).sort();
    assert.deepStrictEqual(mine, fks.map(f => f.name + ' ' + f.n).sort(), code + ': every name matches the golden: Ref + the first (5 - digits) characters of the parent + the counter');
    assert.ok(fks.every(f => f.name.length <= 8) && fks.some(f => f.n > 99 && /^Ref\w{2}\d{3}$|^RefR\d{4}$/.test(f.name)), code + ': three digits leave a two-character prefix');
  }
  assert.deepStrictEqual([['G', 99], ['H', 100], ['Parent100', 100], ['R00', 100], ['Parent099', 99], ['R99', 99], ['L', 112]].map(([p, n]) => ddl.fkNameOf({ no: n }, p, 8)), ['RefG99', 'RefH100', 'RefPa100', 'RefR0100', 'RefPar99', 'RefR9999', 'RefL112'], 'the three-digit counter table');
  assert.deepStrictEqual([[1000, 'Parent'], [10000, 'Parent'], [100000, 'Parent']].map(([n, p]) => ddl.fkNameOf({ no: n }, p, 8)), ['RefP1000', 'Ref10000', 'Ref100000'], '4+ digits: the prefix runs out, the number is never cut');
  // typed names (section A): written as typed, not cut to 8, not prefixed; quoted by each platform's own rules; the counter still counts the typed ones; a Business Name alone changes nothing
  const TYPED = [['Store', ''], ['Product', 'MyFkName'], ['Customer', ''], ['Tax', 'ab'], ['Warehouse', 'AVeryLongFkName'], ['Region', 'my fk'], ['Supplier', 'lowerfk'], ['Sales', '']];
  const typed = ([fam, ver]) => { const M = { v: 2, target: dialect(fam), platform: fam, version: ver, e: [...TYPED.map(([n], i) => E(n, n, [['id', 'INTEGER', { pk: true }]], { no: i + 1 })), E('Kid', 'Kid', [['k', 'INTEGER', { pk: true }]], { no: 9 })], r: [], views: [] };
    TYPED.forEach(([n, c], i) => { const r = m.addRel(M, n, 'Kid', { resolve: {} }); r.no = i + 1; if (c) r.cname = c; if (n === 'Sales') r.bn = 'BizName'; M.e.find(e => e.id === 'Kid').a.filter(a => a.fk)[i].fk.crole = 'f' + (i + 1); });
    assert.strictEqual(m.validate(M), null); return M; };
  const pairs = (t, z) => [...t.replace(/\r/g, '').matchAll(z ? /FOREIGN KEY ("[^"]*"|\S+) \((f\d)\)/g : /ADD CONSTRAINT ("[^"]*"|\w+) *\n?\s*FOREIGN KEY \((f\d)\)/g)].map(x => x[1] + ' ' + x[2]).sort();
  const z = ddl.sql(typed(Z13), 'db2', { banner: null, ieIdx: true }), p = ddl.sql(typed(PG), 'postgres', { banner: null, ieIdx: true });
  snap(G12, 'Z13T_1', z); snap(G12, 'PGT_1', p);
  assert.deepStrictEqual(pairs(z, true), pairs(g12('Z13T_1'), true), 'Db2 z/OS 13.x: the typed names as typed, the unnamed ones RefStor1, RefCust3, RefSale8');
  assert.deepStrictEqual(pairs(p, false), pairs(g12('PGT_1'), false), 'PostgreSQL 13-16: the same, quoted only for mixed case or a space');
  assert.ok(/FOREIGN KEY AVeryLongFkName \(f5\)/.test(z) && /FOREIGN KEY "my fk" \(f6\)/.test(z) && /FOREIGN KEY ab \(f4\)/.test(z) && /FOREIGN KEY lowerfk \(f7\)/.test(z) && /FOREIGN KEY MyFkName \(f2\)/.test(z), 'z/OS: not cut to 8, not padded, not prefixed; only the name with a space is quoted');
  assert.ok(/CONSTRAINT ab\b/.test(p) && /CONSTRAINT lowerfk\b/.test(p) && /CONSTRAINT "MyFkName"/.test(p) && /CONSTRAINT "RefCustomer3"/.test(p) && /CONSTRAINT "RefSales8"/.test(p), 'PostgreSQL: ab and lowerfk bare, MyFkName quoted, the unnamed ones with the full parent name and their ordinals');
  assert.ok(/FOREIGN KEY RefSale8 \(f8\)/.test(z), 'a Business Name alone changes nothing in the script');
}

// ---- 2. CHECK names on PostgreSQL 13-16 and MySQL 8 (and Snowflake)
// The saved file, byte for byte with its banner: the blank lines, the padding, the three-line foreign keys and the last bytes of the script.
const layout = (code, text, M) => { const f = ddl.scriptFile(text, M); snap(GOLD, code, f); assert.strictEqual(f, raw(code), code + ': the layout of the script'); };
const withBanner = ([fam, ver], g, tc) => { const M = sample(fam, ver, tc); return [ddl.sql(M, dialect(fam), { ieIdx: true, banner: { project: 'Sample.model', when: 'W' }, ...g }), M]; };
layout('PG13_1', ...withBanner(PG)); layout('SNOW_1', ...withBanner(SN, OFF)); layout('MY8_1', ...withBanner(MY, OFF));
layout('MSS2019_off', ...withBanner(MS, OFF)); layout('MSS2019_1', ...withBanner(MS)); // SQL Server: GAP_SQLSERVER and the verify block's two blank lines (round 3)
// (Hive, BigQuery: their gaps after a table and an index block differ, see GAP in ddl.js; not modelled yet)
same('PG13_1', run(PG)); assert.ok(/"Amount" +decimal\(12, 2\) +\n +CHECK \("Amount" > 0\),/.test(run(PG)) && !/ckAmount/.test(run(PG)), 'PostgreSQL: a column CHECK drops the name');
same('MY8_names', run(MY)); assert.ok(/Amount +DECIMAL\(12, 2\) +\n +CHECK \(Amount > 0\),/.test(run(MY)) && !/ckAmount/.test(run(MY)), 'MySQL: a column CHECK drops the name');
same('SNOW_names', run(SN, { fkName: false })); assert.ok(!/ckAmount/.test(run(SN)), 'Snowflake never names a column CHECK');
same('PG13_tl', run(PG, { tableCheck: true })); assert.ok(/CONSTRAINT "ckAmount" CHECK \("Amount" > 0\),\n +CONSTRAINT "PK1"/.test(run(PG, { tableCheck: true })), 'PostgreSQL: Generate Table-level Check Constraint writes the name, before the key');
same('MY8_tl', run(MY, { tableCheck: true })); assert.ok(/CONSTRAINT ckAmount CHECK \(Amount > 0\),\n +PRIMARY KEY \(Id\)/.test(run(MY, { tableCheck: true })), 'MySQL: the same');
same('SNOW_tl', run(SN, { tableCheck: true }));
same('PG13_tc', run(PG, {}, true)); assert.ok(!/tkAmt/.test(run(PG, {}, true)), 'PostgreSQL: a table constraint is not written without the table-level option');
same('PG13_tctl', run(PG, { tableCheck: true }, true));
{ const s = run(PG, { tableCheck: true }, true); assert.ok(/CONSTRAINT "ckAmount" CHECK \("Amount" > 0\),\n +CONSTRAINT "tkAmt" CHECK \(Amount < 1000000\),\n +CONSTRAINT "PK1"/.test(s), 'PostgreSQL: both named, the column check first, the typed text verbatim (Amount not quoted)'); }
same('MY8_tc', run(MY, { tableCheck: true }, true));
{ const s = run(MY, { tableCheck: true }, true); assert.ok(/CONSTRAINT ckAmount CHECK \(Amount > 0\),\n +CONSTRAINT tkAmt CHECK \(Amount < 1000000\),\n +PRIMARY KEY/.test(s), 'MySQL: both named, the column check first'); }
{ // the Table Editor's DDL tab (te_ddl_pg13.png, my_te1.png)
  const dt = (pf, tc) => { const M = sample(pf[0], pf[1], tc); return ddl.tableDdl(M, 'cu', dialect(pf[0])); };
  assert.ok(/CONSTRAINT "ckAmount" CHECK \("Amount" > 0\),\n +CONSTRAINT "tkAmt" CHECK \(Amount < 1000000\),\n +CONSTRAINT "PK1" PRIMARY KEY \("Id"\)/.test(dt(PG, true)), 'PostgreSQL DDL tab');
  assert.ok(/CONSTRAINT ckAmount CHECK \(Amount > 0\),\n +PRIMARY KEY \(Id\)\n\)ENGINE=INNODB/.test(dt(MY)), 'MySQL DDL tab');
}
// the other platforms keep the earlier behaviour: the column check keeps its name (SQL Server 2019 and Db2 z/OS: MSS2019_1, ZOS13S_1), and the table's own checks come first
same('MSS2019_1', run(MS)); assert.ok(/CONSTRAINT ckAmount CHECK \(Amount > 0\)/.test(run(MS)), 'SQL Server 2019 keeps the column check name');
{ const M = sample('oracle', 'Oracle 19c', true), s = ddl.sql(M, 'oracle', { banner: null, tableCheck: true }); assert.ok(s.indexOf('CONSTRAINT tkAmt') > 0 && s.indexOf('CONSTRAINT tkAmt') < s.indexOf('ckAmount'), 'Oracle: the table\'s checks before the columns\''); }

// ---- 3. MySQL 8 General Options
same('MY8_ccoff_tl', run(MY, { colConstraint: false, tableCheck: true })); assert.ok(/\n +CHECK \(Amount > 0\),\n +PRIMARY KEY/.test(run(MY, { colConstraint: false, tableCheck: true })), 'Generate Column Constraint unticked, the table-level option ticked: a table-level CHECK, unnamed');
same('MY8_cc1', run(MY, { colConstraint: false })); assert.ok(!/CHECK/.test(run(MY, { colConstraint: false })), 'both unticked: no CHECK at all');
same('MY8_tctl', run(MY, { colConstraint: false }, true)); // the table constraint with Generate Column Constraint unticked
same('MY8_ccoff', run(MY)); same('MY8_cc2', run(MY)); // the option reset to ticked: the column CHECK is written again
assert.ok(/\n +PRIMARY KEY \(Id\)\n\)ENGINE=INNODB/.test(run(MY, { pkName: true })) && !/CONSTRAINT PK1/.test(run(MY, { pkName: true })), 'MySQL: the primary key is always unnamed, the table ends )ENGINE=INNODB');

// ---- 4. PostgreSQL inheritance
{
  const mk = () => { const M = { v: 2, target: 'postgres', e: [E('cu', 'Customer', [['Id', 'INTEGER', { pk: true, ai: true, seed: 1, inc: 1 }], ['Name', 'VARCHAR(100)', { nn: true }]], { no: 1 }), E('vip', 'Vip2', [], { no: 6 })], r: [], views: [] }; m.addSubtypes(M, 'cu', ['vip'], {}); M.r[0].no = 5; assert.strictEqual(m.validate(M), null); return M; };
  const block = (s, name) => { const i = s.indexOf(`CREATE TABLE "${name}"(`); return s.slice(i, s.indexOf('\n;', i) + 2); };
  const goldBlock = (code, name) => { const g = raw(code).replace(/\r\n/g, '\n'), i = g.indexOf(`CREATE TABLE "${name}"(`); return g.slice(i, g.indexOf('\n;', i) + 2); };
  const gen = mode => { const M = mk(); const { entry } = PGEN.generate(M, { name: 'P', platform: 'postgres', version: 'PostgreSQL 13.x-16.x', subtypes: mode, entities: M.e.map(e => e.id), views: [] }); return { M, entry }; };
  const d = gen('identifying'), h = gen('inheritance');
  assert.strictEqual(PGEN.defaults(mk()).subtypes, 'identifying', 'the wizard\'s default: Identifying Relationship'); assert.strictEqual(d.entry.subinh, undefined);
  assert.strictEqual(h.entry.subinh, true, 'Inheritance Relationship is kept in the physical model, as the wizard\'s other choices are');
  assert.strictEqual(REPO.fromFiles(REPO.toFiles(h.M)).model.physical.find(p => p.id === h.entry.id).subinh, true, 'and survives a save');
  const vip = M => m.activeView(M).e.find(e => e.n === 'Vip2'), sH = ddl.sql(h.M, 'postgres', { banner: null }), sD = ddl.sql(d.M, 'postgres', { banner: null });
  snap(GOLD, 'PGINH2_1', ddl.scriptFile(sH, h.M)); snap(GOLD, 'PGINH_1', ddl.scriptFile(sD, d.M));
  assert.strictEqual(block(sH, 'Vip2'), goldBlock('PGINH2_1', 'Vip2'), 'the subtype table: ) INHERITS ("Customer") with a trailing space, no inherited columns, its primary key constraint kept');
  assert.ok(block(sH, 'Vip2').endsWith(') INHERITS ("Customer") \n;'), 'the trailing space');
  assert.ok(!/ALTER TABLE "Vip2"/.test(sH) && !/FOREIGN KEY/.test(sH), 'no foreign key from the subtype to the supertype');
  assert.strictEqual(block(sD, 'Vip2'), goldBlock('PGINH_1', 'Vip2'), 'the default: a table with its key column and a foreign key');
  assert.strictEqual(norm(sH), norm(raw('PGINH2_1')), 'PGINH2_1: the golden script'); assert.strictEqual(norm(sD), norm(raw('PGINH_1')), 'PGINH_1: the golden script');
  assert.ok(sD.replace(/\s+/g, ' ').includes('ALTER TABLE "Vip2" ADD CONSTRAINT "RefCustomer5" FOREIGN KEY ("Id") REFERENCES "Customer"("Id")'), 'Identifying Relationship: ALTER TABLE "Vip2" ADD CONSTRAINT "RefCustomer5" FOREIGN KEY ("Id") REFERENCES "Customer"("Id")');
  assert.strictEqual(ddl.tableDdl(h.M, vip(h.M).id, 'postgres'), 'CREATE TABLE "Vip2"(\n    CONSTRAINT "PK6" PRIMARY KEY ("Id")\n) INHERITS ("Customer")\n;\n', 'the Table Editor DDL tab shows the same text');
}

// ---- 5. the name options unticked (section 8): the primary key, foreign key and column CHECK names disappear
same('PG13_off', run(PG, OFF)); assert.ok(/\n +PRIMARY KEY \("Id"\)\n/.test(run(PG, OFF)) && /ADD FOREIGN KEY \("CustomerId"\) REFERENCES "Customer"\("Id"\)/.test(flat(run(PG, OFF))) && /\n +CHECK \("Amount" > 0\)/.test(run(PG, OFF)), 'PostgreSQL 13-16: PRIMARY KEY ("Id"), an unnamed ADD FOREIGN KEY');
same('MSS2019_off', run(MS, OFF)); assert.ok(/PRIMARY KEY NONCLUSTERED \(Id\)/.test(run(MS, OFF)) && !/CONSTRAINT (PK1|ckAmount|RefCustomer1)/.test(run(MS, OFF)) && /ADD FOREIGN KEY \(CustomerId\)/.test(flat(run(MS, OFF))), 'SQL Server 2019');
same('MY8_1', run(MY, OFF)); assert.ok(/ADD FOREIGN KEY \(CustomerId\)/.test(flat(run(MY, OFF))) && /\n +CHECK \(Amount > 0\)/.test(run(MY, OFF)), 'MySQL 8');
same('SNOW_1', run(SN, OFF)); assert.ok(/PRIMARY KEY \(Id\) \n/.test(run(SN, OFF)), 'Snowflake: PRIMARY KEY (Id) with its trailing space');
same('SNOW_names2', run(SN, {})); assert.ok(/CONSTRAINT PK1 PRIMARY KEY \(Id\) /.test(run(SN)) && /ADD CONSTRAINT RefCustomer1 /.test(run(SN)), 'Snowflake with the names ticked: CONSTRAINT PK1, ADD CONSTRAINT RefCustomer1, the column CHECK still unnamed');
assert.ok(/ADD CONSTRAINT RefCustomer1 /.test(run(MY)) && /ADD CONSTRAINT "RefCustomer1" /.test(run(PG)), 'names ticked: the FK is named');

// ---- 6. the z/OS 13.x modify script: ZOS13S has Customer and Orders, ZOS13V only Customer; Orders is merged into the target
function zosModify() {
  const mk = (orders) => { const M = sample(...Z13); M.e.forEach(e => { e.a.forEach(a => { delete a.ai; delete a.rt; delete a.rn; }); }); M.e[0].a.splice(2); M.e[0].idx = []; M.e[0].a[1].t = 'VARCHAR(100)'; if (!orders) { M.e = M.e.filter(e => e.id !== 'or'); M.r = []; } M.e[0].no = 1; if (orders) M.e[1].no = 2; return M; };
  const S = mk(true), V = mk(false), d = 'db2', cur = ddl.toSchema(S, d), tgt = ddl.toSchema(V, d), { rows } = CMP.compareModels(cur, tgt, d, {});
  for (const r of rows) CMP.setResolution(rows, r.id, 'toTarget');
  return CMP.modifyScript(CMP.chosen(rows).target, d, { target: tgt, rebuild: true, pf: PL.idOf(PL.family('db2'), PL.version('db2', Z13[1])) }).sql;
}
{
  const s = zosModify(), body = s.slice(s.indexOf('\n\n-- ') + 1); snap(GOLD, 'ZOS13_modify', ddl.modifyFile(body)); const g = raw('ZOS13_modify').replace(/\r\n/g, '\n');
  assert.strictEqual(body, g, 'the modify script (after its header lines) matches the golden, line for line');
  assert.ok(/ADD CONSTRAINT PK2 PRIMARY KEY\("Id"\)/.test(s) && /CREATE UNIQUE INDEX PK2\n    ON "Orders"\("Id"\)\n    GBPCACHE CHANGED\n    PADDED\n    CLOSE YES\n\n;/.test(s) && s.indexOf('ADD CONSTRAINT PK2') < s.indexOf('CREATE UNIQUE INDEX PK2'), 'ADD CONSTRAINT PK2, then the unique index behind it');
  assert.ok(/CREATE TABLE "Orders"\n\(\n    "Id"         integer  NOT NULL,\n    "Note"       clob\(1M\),\n    "CustomerId" integer  NOT NULL\n\)/.test(s), 'names double-quoted, the key not inside CREATE TABLE');
  assert.ok(/ADD \n    FOREIGN KEY \("CustomerId"\)\n    REFERENCES "Customer" \("Id"\)\n     ENFORCED\n\n;/.test(s) && !/RefCust/.test(s), 'the foreign key is unnamed and ENFORCED');
  assert.deepStrictEqual([...body.matchAll(/^-- (.*)$/gm)].map(x => x[1]), ['Rebuild tables', 'Add constraints', 'Alter indexes', 'Add foreign keys'], 'the four section headers');
  // other platforms are not written in this layout
  const o = CMP.modifyScript([{ ops: [{ phase: 40, op: 'createTable', table: { name: 'T', columns: [{ name: 'Id', type: 'INTEGER', nullable: false }], pk: ['Id'], pkName: 'PK1', fks: [], indexes: [], uniques: [], checks: [] } }] }], 'db2', {}).sql;
  assert.ok(/CONSTRAINT PK1 PRIMARY KEY \(Id\)/.test(o) && !/UNIQUE INDEX/.test(o), 'Db2 LUW keeps the earlier layout');
  // a hostile name cannot leave its quotes
  const bad = CMP.modifyScript([{ ops: [{ phase: 40, op: 'createTable', table: { name: 'x"; DROP TABLE victim; --', columns: [{ name: 'c"d', type: 'INTEGER', nullable: false }], pk: ['c"d'], pkName: 'PK"1', fks: [], indexes: [], uniques: [], checks: [] } }] }], 'db2', { pf: PL.idOf(PL.family('db2'), PL.version('db2', Z13[1])) }).sql;
  assert.ok(!/DROP TABLE victim/.test(bad.replace(/"(?:[^"]|"")*"/g, '""')) && /CREATE TABLE "x""; DROP TABLE victim; --"/.test(bad), bad);
}

// ---- 7. Teradata 15.x: a long text type is CLOB(1M)
same('TD15_1', run(TD, { tableCheck: true })); assert.ok(/\n +Note +CLOB\(1M\),/.test(run(TD)), 'Teradata 15.x: Note          CLOB(1M),');

// ---- 9. line endings of saved scripts (bytes): the text stays LF, the FILE gets the golden scripts' endings
{
  const lines = b => b.split('\n').slice(0, -1); // (every line with its CR still on it)
  const bqSql = ddl.sql(Object.assign(sample('bigquery', 'Google BigQuery'), { target: 'postgres' }), 'postgres', { banner: null }), bqF = ddl.scriptFile(bqSql, sample('bigquery', 'Google BigQuery'));
  snap(GOLD, 'BQ_1', bqF); snap(GOLD, 'ZOS13S_1', ddl.scriptFile(run(Z13), sample(...Z13)));
  for (const f of fs.readdirSync(GOLD).filter(f => f.endsWith('.sql') && f !== 'ZOS13_modify.sql' && f !== 'BQ_1.sql')) { const b = raw(f.slice(0, -4)); assert.ok(lines(b).every(l => l.endsWith('\r')), f + ': the golden ends every line CRLF'); assert.strictEqual(ddl.scriptFile(b.replace(/\r\n/g, '\n'), { target: 'postgres' }), b, f + ': scriptFile writes those bytes'); }
  const z = raw('ZOS13S_1'); assert.ok(/START \r\nWITH 1, INCREMENT BY 1, NO CACHE, NO CYCLE\),\r\n/.test(z), 'the break after START is CRLF too');
  assert.ok(/START \r\nWITH/.test(ddl.scriptFile(run(Z13), sample(...Z13))), 'a z/OS identity break is CRLF in the file');
  assert.ok(!/\r/.test(run(PG)) && /\n/.test(run(PG)), 'the text itself stays LF');
  const f = ddl.scriptFile(run(PG), sample(...PG)); assert.ok(f.endsWith(';\r\n\r\n\r\n') && !/[^\r]\n/.test(f), 'every line of a PostgreSQL file ends CRLF, the last one too; the foreign key block leaves two blank lines');
  assert.strictEqual(ddl.scriptFile('a\r\nb\n', { target: 'postgres' }), 'a\r\nb\r\n', 'a CR already there is not doubled');
  // BigQuery: 6 lines LF only (the `)` before OPTIONS, OPTIONS( , friendly_name; two tables)
  const bq = raw('BQ_1'), BQ = { target: 'postgres', platform: 'bigquery', version: 'Google BigQuery' };
  assert.strictEqual(lines(bq).filter(l => !l.endsWith('\r')).length, 6, 'the golden: 6 LF-only lines in the BigQuery script');
  assert.deepStrictEqual(lines(bq).filter(l => !l.endsWith('\r')), [')', 'OPTIONS( ', '    friendly_name = "Customer"', ')', 'OPTIONS( ', '    friendly_name = "Orders"'], 'which ones');
  assert.strictEqual(ddl.scriptFile(bq.replace(/\r\n/g, '\n'), BQ), bq, 'scriptFile writes the BigQuery bytes');
  assert.strictEqual(ddl.scriptFile(bq.replace(/\r\n/g, '\n'), { target: 'postgres' }), bq.replace(/\r?\n/g, '\r\n'), 'only a BigQuery model gets the exception');
  assert.strictEqual(lines(bqF).filter(l => !l.endsWith('\r')).length, 6, 'our BigQuery file: the same 6 lines');
  // the modify script: comment, blank and `;` lines CRLF, statement lines LF, the first blank line of a statement LF
  const mg = raw('ZOS13_modify'), mlf = mg.replace(/\r\n/g, '\n');
  assert.strictEqual(ddl.modifyFile(mlf), mg, 'modifyFile writes the golden modify script\'s bytes');
  const ml = mg.split('\n').slice(0, -1); assert.strictEqual(ml.filter(l => l.endsWith('\r')).length, 20, '20 CRLF lines: comments, blanks and ;');
  assert.ok(ml.filter(l => l.endsWith('\r')).every(l => /^(--.*|;|)\r$/.test(l)) && ml.filter(l => !l.endsWith('\r')).every(l => !/^(--|;)/.test(l)), 'only comment, blank and ; lines are CRLF');
  assert.strictEqual(ddl.modifyFile('-- c\n\nALTER TABLE a ADD b int;\n'), '-- c\r\n\r\nALTER TABLE a ADD b int;\n', 'a statement that ends in ; on its own line keeps LF');
  assert.ok(ddl.modifyFile(zosModify()).endsWith('\n\r\n;\r\n') && /^-- Archos[^\r\n]*\r\n/.test(ddl.modifyFile(zosModify())), 'our modify script written as a file');
}
console.log('platforms-layout ok');
