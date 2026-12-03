// run: node test/platforms-relflags.test.js [--write] — one assertion per fact. The scripts are compared byte for byte with their goldens (test/golden/relflags/*.sql: snapshots of our own output;
// --write regenerates them when the output changes on purpose):
// the relationship flags the editor stored and the script ignored (SQL Server NOCHECK / Not For Replication, Oracle Disable / Deferrable / Initially Deferred / NoValidate), the Compare and Merge
// rows and modify scripts for them, Generate Physical Model leaving every flag off, and Physical Only on tables (DDL unchanged, absent from the physical-vs-logical object lists).
// Not asserted: SQL Server before 2017, RI via CREATE TABLE, the FK name unticked, Oracle Deferrable / Initially Deferred alone, an Oracle FK created by Compare.
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), PL = require('../platforms.js'), CMP = require('../compare.js'), PGEN = require('../physical-generate.js'), REPO = require('../repo.js');
const { clone } = require('./fixtures');

const raw = code => fs.readFileSync(path.join(__dirname, 'golden', 'relflags', code + '.sql'), 'utf8');
const same = (code, text, msg = `${code}: the golden script`) => { if (process.argv.includes('--write')) fs.writeFileSync(path.join(__dirname, 'golden', 'relflags', code + '.sql'), text); assert.strictEqual(text, raw(code), msg); };
const E = (id, n, attrs, o) => ({ id, n, x: 0, y: 0, ...(o || {}), a: attrs.map(([an, t, ao], i) => ({ id: id + an.replace(/\W/g, '') + (i ? '_' + i : ''), n: an, t, ...(ao || {}) })) });
const dialect = fam => PL.family(fam).dialect;
const MS = ['sqlserver', 'Microsoft SQL Server 2019'], OR = ['oracle', 'Oracle 19c'];
// the Customer / Orders model (S1.model): one Non-Identifying Mandatory relationship, flags as given
function sample([fam, ver], flags = {}) {
  const M = { v: 2, target: dialect(fam), platform: fam, version: ver, e: [
    E('cu', 'Customer', [['Id', 'INTEGER', { pk: true, ai: true, seed: 1, inc: 1 }], ['Name', 'VARCHAR(100)', { nn: true }], ['Created', 'TIMESTAMP'], ['Amount', 'DECIMAL(12,2)', { rt: '@var > 0', rn: 'ckAmount' }]]),
    E('or', 'Orders', [['Id', 'INTEGER', { pk: true }], ['Note', 'TEXT']]),
  ], r: [], views: [] };
  const r = m.addRel(M, 'cu', 'or', {}); M.e[1].a.find(a => a.fk).fk.crole = 'CustomerId'; Object.assign(r, flags);
  assert.strictEqual(m.validate(M), null); return M;
}
const gen = (M, g) => ddl.sql(M, M.target, { banner: null, ...g });
const fkPart = t => t.slice(t.indexOf('ALTER TABLE')).replace(/\r/g, ''); // the foreign key statements, exact

// ---- 1. SQL Server (item 1): NOCHECK, Not For Replication, both; the same text on 2017, 2019 and 2022
{
  same('SS19_base', gen(sample(MS)));
  same('SS19_nocheck', gen(sample(MS, { nck: true }))); same('SS19_nfr', gen(sample(MS, { nfr: true }))); same('SS19_both', gen(sample(MS, { nck: true, nfr: true })));
  for (const [v, code] of [['Microsoft SQL Server 2017', 'SS17_both'], ['Microsoft SQL Server 2022', 'SS22_both']]) same(code, gen(sample(['sqlserver', v], { nck: true, nfr: true })));
  const nck = fkPart(gen(sample(MS, { nck: true }))), nfr = fkPart(gen(sample(MS, { nfr: true }))), both = fkPart(gen(sample(MS, { nck: true, nfr: true }))), none = fkPart(gen(sample(MS)));
  assert.ok(/^ALTER TABLE Orders WITH NOCHECK ADD CONSTRAINT RefCustomer1\s*\n/.test(nck), 'WITH NOCHECK goes between the table name and ADD: ' + JSON.stringify(nck));
  assert.ok(/\n {4}REFERENCES Customer\(Id\)\ngo\n\nALTER TABLE Orders NOCHECK CONSTRAINT RefCustomer1\ngo\n\n\n$/.test(nck), 'the NOCHECK CONSTRAINT batch follows the FK batch and ends the script: ' + JSON.stringify(nck));
  assert.ok(/\n {4}REFERENCES Customer\(Id\) {2}NOT FOR REPLICATION\ngo\n\n\n$/.test(nfr), 'NOT FOR REPLICATION follows REFERENCES parent(col) after TWO spaces, on the same line');
  assert.ok(!/NOCHECK/.test(nfr), 'Not For Replication does not create the second batch');
  assert.ok(/WITH NOCHECK ADD/.test(both) && /Customer\(Id\) {2}NOT FOR REPLICATION\ngo\n\nALTER TABLE Orders NOCHECK CONSTRAINT RefCustomer1\ngo\n\n\n$/.test(both), 'both together: both appear');
  assert.ok(!/NOCHECK|NOT FOR/.test(none), 'neither flag: neither is written');
  // the FK is written with flags only when the platform is SQL Server
  for (const [fam, ver] of [['postgres', 'PostgreSQL 13.x-16.x'], ['mysql', 'MySQL 8.x'], ['db2', 'IBM Db2 for LUW 11.x-12.x']]) {
    const f = { nck: true, nfr: true, dis: true, dfr: true, idf: true, nvl: true }, a = gen(sample([fam, ver], f)), b = gen(sample([fam, ver]));
    assert.strictEqual(a, b, `${fam}: a stored flag changes nothing (the platform has no such control)`);
  }
  assert.ok(!/NOT FOR REPLICATION|NOCHECK/.test(gen(sample(OR, { nck: true, nfr: true }))), 'Oracle ignores the SQL Server flags a model may still hold');
  assert.ok(!/DISABLE|NOVALIDATE|DEFERRABLE/.test(gen(sample(MS, { dis: true, dfr: true, nvl: true }))), 'SQL Server ignores the Oracle flags a model may still hold');
}

// ---- 2. Oracle 19c (item 1): Disable, NoValidate, both (= Disable alone), Deferrable first; the FK third line only
{
  same('ORA19_base', gen(sample(OR)));
  const line = flags => (fkPart(gen(sample(OR, flags))).match(/REFERENCES Customer\(Id\)([^\n]*)/) || [])[1];
  assert.strictEqual(line({}), '', 'no flag: nothing after REFERENCES');
  assert.strictEqual(line({ dis: true }), '  DISABLE NOVALIDATE', 'Disable alone already writes DISABLE NOVALIDATE');
  assert.strictEqual(line({ nvl: true }), '   NOVALIDATE', 'NoValidate alone: THREE spaces');
  assert.strictEqual(line({ dis: true, nvl: true }), line({ dis: true }), 'Disable + NoValidate = Disable alone');
  assert.strictEqual(line({ dfr: true, dis: true, nvl: true }), '  DEFERRABLE DISABLE NOVALIDATE', 'DEFERRABLE comes before them');
  same('ORA19_A', gen(sample(OR, { dis: true }))); same('ORA19_B', gen(sample(OR, { nvl: true }))); same('ORA19_AB', gen(sample(OR, { dis: true, nvl: true }))); same('ORA19_def_dis_nov', gen(sample(OR, { dfr: true, dis: true, nvl: true })));
  assert.ok(!/NOCHECK/.test(gen(sample(OR, { dis: true, nvl: true, dfr: true }))), 'no ALTER TABLE ... NOCHECK second statement on Oracle');
  assert.strictEqual(line({ dfr: true, idf: true }), '  DEFERRABLE INITIALLY DEFERRED', 'Initially Deferred follows Deferrable');
  assert.strictEqual(line({ idf: true }), '', 'Initially Deferred needs Deferrable');
}

// ---- 3. hostile text: a relationship name with SQL in it stays inside the quotes of the NOCHECK batch, and the flags are booleans only
{
  const M = sample(MS, { nck: true }); M.r[0].cname = 'x"; DROP TABLE Customer; --';
  assert.strictEqual(m.validate(M), null);
  const out = gen(M, { quote: true }); assert.ok(/NOCHECK CONSTRAINT /.test(out), out);
  assert.ok(!/DROP TABLE Customer/.test(out.replace(/"(?:[^"]|"")*"/g, '""').replace(/\[(?:[^\]]|\]\])*\]/g, '[]')), 'the name is quoted in both statements: ' + fkPart(out));
  for (const k of ['nck', 'nfr', 'dis', 'dfr', 'idf', 'nvl', 'po', 'dng']) { const X = sample(MS); X.r[0][k] = '1; DROP TABLE x'; assert.ok(/bad relationship/.test(m.validate(X)), k + ' is a boolean only'); }
  const H = sample(MS); H.e[1].po = 'yes'; assert.ok(/po is not true\/false/.test(m.validate(H)), 'the table flag po is a boolean only');
}

// ---- 4. Generate Physical Model leaves every flag off (item 1.2): nothing is carried from the logical relationship
{
  const L = sample(MS, { nck: true, nfr: true, po: true, dng: true, dis: true, dfr: true, idf: true, nvl: true }); L.e[1].po = true;
  const { entry } = PGEN.generate(clone(L), { name: 'P1', platform: 'sqlserver', version: 'Microsoft SQL Server 2019' });
  assert.ok(entry.owned.rels.length === 1 && entry.owned.rels.every(r => !['nck', 'nfr', 'po', 'dng', 'dis', 'dfr', 'idf', 'nvl'].some(k => r[k])), 'every flag of the generated foreign key is off');
  assert.ok(entry.owned.entities.every(e => !e.po), 'no generated table is Physical Only');
  assert.ok(L.r[0].nck && L.e[1].po, 'the logical side is untouched');
}

// ---- 5. Physical Only on tables (item 2): the model accepts it, files keep it, the DDL ignores it
{
  const M = sample(MS), base = gen(M); M.e[1].po = true; assert.strictEqual(m.validate(M), null, 'the model accepts a table flag po');
  assert.strictEqual(gen(M), base, 'Build Database Script output unchanged: the Physical Only table is still generated');
  const P = sample(MS, { nck: true, nfr: true }); P.e[1].po = true; same('SS19_po_orders', gen(P)); // Orders Physical Only, both flags set
  const T = sample(MS); T.e.push(E('pt', 'PhysTbl', [['pc1', 'CHAR(10)']], { po: true })); assert.strictEqual(m.validate(T), null); same('SS19_po2', gen(T));
  const { model, warnings } = REPO.fromFiles(REPO.toFiles(P)); assert.deepStrictEqual(warnings, []);
  assert.strictEqual(model.e.find(e => e.id === 'or').po, true, 'a saved model keeps po on a table'); assert.deepStrictEqual(['nck', 'nfr'].map(k => model.r[0][k]), [true, true], 'and the relationship flags'); assert.strictEqual(m.validate(model), null);
  const Q = sample(OR, { dis: true, dfr: true, idf: true, nvl: true }), B = REPO.fromFiles(REPO.toFiles(Q)).model; assert.deepStrictEqual(['dis', 'dfr', 'idf', 'nvl'].map(k => B.r[0][k]), [true, true, true, true], 'the Oracle flags survive a save and load');
  const old = sample(MS); assert.ok(old.e.every(e => e.po === undefined) && gen(old) === base, 'an old model (no flag) writes the same script as before');
}

// ---- 6. Compare and Merge (item 1.5, 1.6) between two SQL Server physical models: option tree, rows, scripts
const walk = (nodes, f) => nodes.forEach(n => { f(n); if (n.kids) walk(n.kids, f); });
const node = (label, parent) => { let r; walk(parent || CMP.CMP_PROPS, n => { if (n.label === label && !r) r = n; }); return r; };
const ID = (label, parentLabel) => node(label, parentLabel && node(parentLabel).kids).id;
{
  const rel = node('Relationships');
  assert.deepStrictEqual(rel.kids.map(k => k.label), ['Relationship Name', 'Relationship Business Name', 'Cardinality', 'Do Not Generate', 'Phrases', 'Triggers', 'Definition', 'Notes', 'Custom Properties', 'Physical Only', 'NoCheck', 'Not For Replication'], 'the Relationships options of cmpopt_rel.png, in order');
  const on = CMP.defaultProps(), flag = l => rel.kids.find(k => k.label === l);
  assert.ok(on.has(flag('NoCheck').id) && on.has(flag('Not For Replication').id) && on.has(flag('Physical Only').id), 'NoCheck, Not For Replication and Physical Only are ticked by default');
  assert.ok(!flag('Do Not Generate').id && !on.has(null), 'Relationships > Do Not Generate stays an unticked option this app has no data for');
  const po = node('Physical Only', node('Tables').kids.filter(k => k.label === 'Physical Only')); assert.ok(po && po.kids.map(k => k.label).join() === 'Do Not Generate', 'Tables > Physical Only has the child Do Not Generate');
  assert.ok(on.has(po.id) && !on.has(po.kids[0].id), 'Tables > Physical Only is ticked, its child Do Not Generate is not');
  for (const parent of ['Tables', 'Indexes', 'Views']) assert.ok(JSON.stringify(node(parent)).includes('"label":"Physical Only"'), parent + ' has a Physical Only option');
  assert.ok(JSON.stringify(node('Columns')).includes('"label":"Physical Only"'), 'Columns has a Physical Only option');
  // against the logical model there is none of them (item 2.3)
  const none = CMP.withoutFlags(CMP.CMP_PROPS); let found = []; walk(none, n => { if (['Physical Only', 'NoCheck', 'Not For Replication'].includes(n.label)) found.push(n.label); }); assert.deepStrictEqual(found, [], 'no Physical Only / NoCheck / Not For Replication option against the logical model');
  assert.ok(![...CMP.propsWithoutFlags(on)].some(i => /^(tbl\.po|tbl\.dng|rel\.po|rel\.nck|rel\.nfr)$/.test(i)), 'and none of them is compared');
}
const schemaOf = M => CMP.addModelFacts(M, ddl.physicalSchema(M, null, 'sqlserver'));
const compare = (cur, tgt, props = CMP.defaultProps()) => CMP.compareModels(schemaOf(cur), schemaOf(tgt), 'sqlserver', { props, compareViewSql: true });
const pick = (rows, tgtTarget) => { for (const r of rows) { const l = CMP.resolutions(r); r.res = l.includes(tgtTarget ? 'toTarget' : 'toCurrent') ? (tgtTarget ? 'toTarget' : 'toCurrent') : 'ignore'; } return CMP.chosen(rows); };
{
  const withFlags = sample(MS, { nck: true, nfr: true }), without = sample(MS); // both flags, and neither
  const r = compare(without, withFlags).rows.filter(x => /^F\|/.test(x.id)), fl = r.map(x => x.cur + ' | ' + x.tgt).sort();
  assert.deepStrictEqual(fl, ['NoCheck: No | NoCheck: Yes', 'Not For Replication: No | Not For Replication: Yes'], 'result rows `NoCheck: No/Yes` and `Not For Replication: No/Yes` (current without, target with)');
  assert.ok(r.every(x => x.side === 'both' && x.res === 'ignore'), 'both sides have the foreign key; Ignore until resolved');
  // unticking the options leaves the rows out
  const props = CMP.defaultProps(); props.delete('rel.nck'); props.delete('rel.nfr'); assert.deepStrictEqual(compare(without, withFlags, props).rows, [], 'NoCheck and Not For Replication unticked: no difference');
  // a flag-only difference gives a 0-byte modify script in both directions, and Merge into Target / Current updates the model
  for (const [a, b, label] of [[without, withFlags, 'SS19B vs SS19'], [withFlags, without, 'SS19 vs SS19B']]) {
    const rows = compare(a, b).rows, { target, current } = pick(rows, true), script = CMP.modifyScript(target, 'sqlserver', {}).sql;
    assert.strictEqual(script, raw('cmp_ss19b_to_ss19_modify'), label + ': the modify script is 0 bytes (cmp_ss19*_modify.sql)'); assert.strictEqual(raw('cmp_ss19_to_ss19b_modify'), '');
    const T = clone(b); const w = CMP.applyToModel(T, target, 'sqlserver'); assert.deepStrictEqual(w, [], label + ': no warnings');
    assert.deepStrictEqual([T.r[0].nck, T.r[0].nfr], [a.r[0].nck, a.r[0].nfr], label + ': Merge into Target updates the target model'); assert.strictEqual(m.validate(T), null);
    assert.strictEqual(compare(a, T).rows.length, 0, label + ': compare again, no difference'); assert.ok(current.length === 0);
    const C = clone(a), { current: cur2 } = pick(compare(a, b).rows, false); CMP.applyToModel(C, cur2, 'sqlserver'); assert.deepStrictEqual([C.r[0].nck, C.r[0].nfr], [b.r[0].nck, b.r[0].nfr], label + ': Merge into Current updates the current model');
  }
  // the physical-only table flag is a row of its own (Tables > Physical Only), merged into the model
  const A = sample(MS), B = sample(MS); B.e[1].po = true;
  const pr = compare(A, B).rows.filter(x => /Pr\|/.test(x.id) && /Physical Only/.test(x.cur)); assert.strictEqual(pr.length, 1, 'the table flag Physical Only is compared'); assert.deepStrictEqual([pr[0].cur, pr[0].tgt], ['Physical Only: No', 'Physical Only: Yes']);
  const T = clone(B); CMP.applyToModel(T, pick(compare(A, B).rows, true).target, 'sqlserver'); assert.ok(!T.e[1].po, 'Merge into Target writes the flag to the target table');
}
{
  // a foreign key CREATED by the merge (the target has no CustomerId and no relationship): WITH NOCHECK, never NOT FOR REPLICATION, no NOCHECK CONSTRAINT batch (cmp_fk_create_modify.sql)
  const cur = sample(MS, { nck: true, nfr: true }), tgt = sample(MS); m.delRel(tgt, tgt.r[0].id); // (deleting the relationship takes its foreign key column with it)
  assert.ok(!tgt.e[1].a.some(a => a.fk || a.n === 'CustomerId'), 'the target has no CustomerId column');
  const rows = compare(cur, tgt).rows, fk = rows.find(x => x.kind === 'add-fk'); assert.ok(fk, 'the foreign key is a row: ' + rows.map(x => x.id));
  const { target } = pick(rows, true), sql = CMP.modifyScript(target, 'sqlserver', {}).sql;
  assert.ok(/\n {4}WITH NOCHECK\n {4}ADD \n {4}FOREIGN KEY \(CustomerId\)\n {4}REFERENCES [^\n]*Customer[^\n]* \(Id\);/.test(sql.replace(/[[\]"]/g, '')), 'the FK is written in the WITH NOCHECK form: ' + sql);
  assert.ok(!/NOT FOR REPLICATION/.test(sql), 'never NOT FOR REPLICATION'); assert.ok(!/NOCHECK CONSTRAINT/.test(sql), 'no trailing NOCHECK CONSTRAINT batch');
  same('cmp_fk_create_modify', sql, 'the modify script that creates the foreign key');
  const T = clone(tgt); CMP.applyToModel(T, target, 'sqlserver'); const made = T.r.find(r => r.p === 'cu' && r.c === 'or'); assert.ok(made && made.nck && made.nfr, 'merging the created foreign key into a model keeps its flags'); assert.strictEqual(m.validate(T), null);
  // an FK created without NOCHECK keeps the ordinary form, and still never writes NOT FOR REPLICATION
  const c2 = sample(MS, { nfr: true }), sql2 = CMP.modifyScript(pick(compare(c2, tgt).rows, true).target, 'sqlserver', {}).sql; assert.ok(/FOREIGN KEY/.test(sql2) && !/NOT FOR REPLICATION|WITH NOCHECK/.test(sql2), 'Not For Replication alone: nothing extra written');
}

// ---- 7. Physical Only tables in a physical-vs-logical comparison (item 2.3): not offered, the logical entity shows as missing
{
  const M = sample(MS); M.e[1].po = true; M.e.push(E('pt', 'PhysTbl', [['pc1', 'CHAR(10)']], { po: true }));
  const mine = CMP.addModelFacts(M, ddl.physicalSchema(M, null, 'sqlserver')), kept = CMP.withoutPhysicalOnly(mine);
  assert.deepStrictEqual(mine.tables.map(t => t.name).sort(), ['Customer', 'Orders', 'PhysTbl'], 'both are physical tables'); assert.deepStrictEqual(kept.tables.map(t => t.name), ['Customer'], 'the Physical Only tables Orders and PhysTbl are not offered');
  assert.ok(kept.tables.length < mine.tables.length && kept.views === mine.views, 'nothing else is removed');
  const L = sample(MS), logical = CMP.addLogicalFacts(L, ddl.physicalSchema(L, null, 'sqlserver')); assert.deepStrictEqual(logical.tables.map(t => t.name).sort(), ['Customer', 'Orders'], 'the logical side offers every entity');
  const rows = CMP.compareModels(kept, logical, 'sqlserver', { props: CMP.propsWithoutFlags(CMP.defaultProps()), compareViewSql: true }).rows;
  const orders = rows.find(r => r.kind === 'drop-table' || r.kind === 'add-table'); assert.ok(orders && /Orders/.test(orders.cur + orders.tgt) && orders.side === 'tgt', 'the logical entity shows as missing on the physical side: ' + rows.map(r => r.id + ':' + r.side));
  assert.ok(!rows.some(r => /phystbl/i.test(r.id)), 'no row for the physical-only table itself');
  assert.ok(!rows.some(r => /Physical Only|NoCheck|Not For Replication/.test(r.cur + r.tgt)), 'no flag rows in this direction');
}
console.log('platforms-relflags ok');
