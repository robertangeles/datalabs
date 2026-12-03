// run: node test/fuzz/roundtrip.test.js — round trips over invented, seeded models. ER_FUZZ_SEEDS=N runs N seeds per section instead of the fixed set; ER_FUZZ_FROM=K starts at seed K.
//   model -> .erm text -> load (migrate + validate) -> equal, and syncFks does not change a loaded model
//   model -> repository files -> model -> equal
//   model -> DDL (PostgreSQL, MySQL, SQL Server, Oracle, SQLite) -> our SQL importer -> model -> DDL, equal to the first DDL
//   model -> descriptions CSV (the export macro) -> dictionary import; glossary -> CSV -> glossary import; model.json -> model -> .erm / repository / DDL
const assert = require('assert');
const { canon, diffPath, rng, seeded, stable, clone, lc, commit, MD, DDL, P, runSequence } = require('./fuzzlib.js');
const rv = require('../../reverse.js'), REPO = require('../../repo.js'), DICT = require('../../dict.js'), GLO = require('../../glossary.js'), MACRO = require('../../automation.js'), MEX = require('../../automation-examples.js');
const N = Number(process.env.ER_FUZZ_SEEDS) || 300, FROM = Number(process.env.ER_FUZZ_FROM) || 1;
const t0 = Date.now(), fails = []; const counts = {};
const fail = (section, seed, msg) => { fails.push(`${section} seed ${seed}: ${msg}`); };
const section = (name, fn) => { const t = Date.now(); let ok = 0; for (let seed = FROM; seed < FROM + N; seed++) { try { fn(seed); ok++; } catch (e) { fail(name, seed, e && e.message ? e.message.slice(0, 1800) : String(e)); if (fails.length > 40) break; } } counts[name] = `${ok}/${N} in ${((Date.now() - t) / 1000).toFixed(1)}s`; };
const firstDiff = (a, b) => { const x = a.split('\n'), y = b.split('\n'); for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return `line ${i + 1}:\n  first : ${x[i]}\n  second: ${y[i]}`; return 'no difference'; };

// ---- a model the SQL importer can give back: tables, keys, foreign keys, indexes, defaults, checks, comments ----
const TN = ['customer', 'order_line', 'Sales Order', 'product', 'Invoice', 'account', 'ledger_entry', 'region', 'Item Master', 'shipment'];
const CN = ['code', 'seq_no', 'name', 'amount', 'created', 'note', 'Unit Price', 'status', 'email', 'weight'];
const TY = ['INTEGER', 'BIGINT', 'SMALLINT', 'VARCHAR(30)', 'CHAR(8)', 'NUMERIC(12,2)', 'DATE', 'VARCHAR(120)'];
function sqlModel(r, d) {
  const M = { v: 2, target: d, e: [], r: [], views: [] }, n = r.range(2, 6);
  for (const name of r.shuffle(TN).slice(0, n)) {
    const no = MD.newEntNo(M), e = { id: MD.uid(), n: name, no, x: 0, y: 0, a: [] }; M.e.push(e);
    const keys = r.range(1, 2); for (let i = 0; i < keys; i++) e.a.push({ id: MD.uid(), n: i ? 'id2' : 'id', t: r.pick(['INTEGER', 'BIGINT', 'VARCHAR(20)', 'CHAR(8)']), pk: true });
    for (const c of r.shuffle(CN).slice(0, r.range(0, 5))) { const a = { id: MD.uid(), n: c, t: r.pick(TY), pk: false }; if (r.chance(0.3)) a.nn = true; if (r.chance(0.3)) a.def = /CHAR/.test(a.t) ? "'n/a'" : /INT|NUM/.test(a.t) ? '0' : undefined; if (a.def === undefined) delete a.def; if (r.chance(0.3)) a.d = r.pick(['The value.', "Owner's note", 'Used for 100% of rows']); e.a.push(a); }
    if (r.chance(0.3)) e.d = 'Holds ' + name + ' rows.';
    if (r.chance(0.3)) { e.a.push({ id: MD.uid(), n: 'qty', t: 'INTEGER', pk: false }); e.ck = [{ id: MD.uid(), n: 'ck_' + no, x: 'qty >= 0' }]; }
  }
  for (let i = 0; i < M.e.length; i++) for (let j = i + 1; j < M.e.length; j++) if (r.chance(0.4)) MD.addRel(M, M.e[i].id, M.e[j].id, { ident: r.chance(0.4), opt: r.chance(0.3) }); // parent before child: no ring
  commit(M);
  for (const e of M.e) {
    const free = e.a.filter(a => !a.pk && !a.fk && !/^qty$/.test(a.n));
    if (free.length && r.chance(0.5)) (e.idx = e.idx || []).push({ id: MD.uid(), n: 'ix_' + e.no, cols: r.shuffle(free).slice(0, r.range(1, 2)).map(a => a.id), uq: r.chance(0.3) });
    if (free.length > 1 && r.chance(0.3)) (e.ak = e.ak || []).push({ id: MD.uid(), n: 'ak_' + e.no, cols: [free[free.length - 1].id], ...(r.chance(0.6) ? { uc: true } : {}) });
  }
  for (const e of M.e) { // unique columns and a serial key; a relationship may point at an alternate key
    const free = e.a.filter(a => !a.pk && !a.fk && !/^qty$/.test(a.n) && !(e.idx || []).some(i => i.cols.includes(a.id)) && !(e.ak || []).some(k => k.cols.includes(a.id)));
    if (free.length && r.chance(0.3)) free[0].uq = true;
    const k = e.a.find(a => a.pk && !a.fk && /INT/.test(a.t)); if (k && r.chance(0.3)) { k.ai = true; }
  }
  for (const rel of M.r) { const pe = M.e.find(e => e.id === rel.p), k = (pe.ak || []).find(x => x.cols.length === 1 && x.uc); if (k && !rel.ident && r.chance(0.7)) rel.pkey = k.id; }
  commit(M);
  const bad = MD.validate(M); if (bad) throw new Error('generator made an invalid model: ' + bad);
  return M;
}

// ---- 1. .erm text -> load: what main.js loadModelFile does (parse, migrate, validate) ----
const loadErm = text => { const M = JSON.parse(text); if (M && typeof M === 'object') MD.migratePlatforms(M); const err = MD.validate(M); if (err) throw new Error('refused: ' + err); return M; };
section('erm', seed => {
  const S = runSequence(seed), M = S.M, text = JSON.stringify(M, null, 1), back = loadErm(text);
  assert.strictEqual(stable(back), stable(M), 'loaded model differs from the saved one');
  const sync = X => { const c = clone(X); MD.syncFks(c); MD.syncConcepts(c); return c; }, one = sync(back); // (a model that never had an edit lacks fkv, which the first sync sets)
  assert.strictEqual(stable(sync(one)), stable(one), 'committing twice changes the model (syncFks is not idempotent)');
  if (back.fkv) assert.strictEqual(stable(one), stable(back), 'opening and committing a loaded model changes it');
});
section('repo', seed => {
  const S = runSequence(seed), M = S.M, back = REPO.fromFiles(REPO.toFiles(M)).model;
  assert.strictEqual(MD.validate(back), null, 'repository copy is invalid');
  { const d = diffPath(canon(back), canon(M)); assert.ok(!d, 'repository round trip differs at ' + d); }
});

// ---- 2. model -> DDL -> importer -> model -> DDL ----
const DIALECTS = ['postgres', 'mysql', 'sqlserver', 'oracle', 'sqlite'], G = { comments: true, colComments: true, akIdx: true }; // (akIdx: an alternate key is written as a unique index; without it nothing says the key is unique, and a foreign key to it is not valid SQL)
const norm = S => S.tables.map(t => ({ name: t.name, pk: [...t.pk], cols: t.columns.map(c => [c.name, c.type.toLowerCase().replace(/\s+/g, ''), !c.nullable, c.def || null, c.comment || null]), uq: t.uniques.map(u => u.cols.join()).sort(), fks: t.fks.map(f => `${f.cols}>${f.refTable}(${f.refCols})${f.onDelete || ''}${f.onUpdate || ''}`).sort(), idx: t.indexes.map(i => `${i.unique}:${i.cols}`).sort(), ck: (t.checks || []).map(c => c.x.replace(/\s+/g, '')).sort(), cm: t.comment || null }));
for (const d of DIALECTS) section('sql-' + d, seed => {
  const r0 = rng(seed), M0 = seeded(r0, () => sqlModel(r0, d)), sql1 = DDL.sql(M0, d, G);
  const p1 = P.parseDDL(sql1, d); assert.deepStrictEqual(p1.warnings, [], 'our own DDL parses with warnings: ' + p1.warnings.join(' | '));
  const M1 = rv.schemaToModel(p1.schema, d).model; assert.strictEqual(MD.validate(M1), null, 'imported model is invalid');
  const sql2 = DDL.sql(M1, d, G);
  assert.deepStrictEqual(norm(P.parseDDL(sql2, d).schema), norm(p1.schema), 'the imported schema differs from the exported one');
  if (sql2 !== sql1) throw new Error('DDL after one import differs from the first DDL: ' + firstDiff(sql1, sql2));
  const sql3 = DDL.sql(rv.schemaToModel(P.parseDDL(sql2, d).schema, d).model, d, G); assert.strictEqual(sql3, sql2, 'export is not stable after one import');
});

// ---- 3. descriptions CSV (the export macro) -> dictionary import; glossary CSV -> glossary import ----
const DESCS = ['Plain text', 'Has, a comma', 'Has "quotes" inside', 'Two\nlines', '=SUM(A1)', '+1 first', '-dash first', '@at first', "It's fine", 'Ünïcode text', 'semi;colon'];
section('dict-csv', seed => {
  const r = rng(seed), M = seeded(r, () => sqlModel(r, 'postgres')), want = new Map();
  for (const e of M.e) for (const a of e.a) { if (r.chance(0.6)) a.d = r.pick(DESCS); want.set(a.id, a.d); }
  assert.strictEqual(MD.validate(M), null);
  const ex = MEX.find(m => /Export Definitions/.test(m.name)), out = MACRO.run(MEX.MACRO_HEADER({}, {}) + ex.code, M).out;
  const M2 = clone(M); for (const e of M2.e) for (const a of e.a) delete a.d;
  const p = DICT.plan(M2, out);
  assert.deepStrictEqual(p.unmatched, [], 'unmatched rows: ' + p.unmatched.join(' | '));
  DICT.apply(M2, p.updates);
  for (const e of M2.e) for (const a of e.a) assert.strictEqual(a.d, want.get(a.id), `description of ${e.n}.${a.n}`);
  assert.strictEqual(MD.validate(M2), null);
});
section('glossary-csv', seed => {
  const r = rng(seed), M = { v: 2, e: [], r: [] }, terms = ['Customer Identifier', 'Order Total', 'Net Weight', 'SKU', 'Ship-To Party', 'Tax, Local', 'Café Au Lait', 'Ledger "Entry"']; M.glossary = [];
  for (const t of r.shuffle(terms).slice(0, r.range(1, 7))) GLO.add(M, t, { abbr: r.chance(0.4) ? 'ab' + r.int(99) : undefined, cat: r.chance(0.5) ? 'Finance' : undefined, status: r.pick(['draft', 'approved', 'deprecated']), steward: r.chance(0.4) ? 'Ann' : undefined, syn: r.chance(0.4) ? ['alt one', 'alt two'] : undefined, def: r.chance(0.7) ? r.pick(DESCS) : undefined });
  assert.strictEqual(MD.validate(M), null);
  const text = GLO.csv(M), M2 = { v: 2, e: [], r: [] }, plan = GLO.plan(M2, text); assert.deepStrictEqual(plan.errors, [], 'errors: ' + plan.errors.join(' | ')); GLO.apply(M2, plan);
  const f = g => [g.term, g.abbr || '', g.cat || '', g.status || 'draft', g.steward || '', (g.syn || []).join(';'), g.def || ''];
  assert.deepStrictEqual((M2.glossary || []).map(f), M.glossary.map(f)); assert.strictEqual(MD.validate(M2), null);
});

// ---- identifiers: whatever a name holds, the script writes it as ONE identifier that reads back as the same name (every dialect, every quoting option) ----
const NAME_BITS = ['a', 'B', 'x y', 'select', 'Order', '2nd', 'a"b', 'a`b', 'a]b', 'a[b', "it's", 'Größe', 'café', ' ', 'a-b', 'a/b', 'a;b', 'a--b', 'a/*b*/c', '\\', "a'b;DROP TABLE x", '$x', '#t', 'x'.repeat(130), '%', '(', ')', ',', '=', '@@', ':x', 'null', 'NULL', 'a\u00a0b', '\u202eevil', 'a\ufeffb', '\ud83d\ude00'];
section('identifiers', seed => {
  const r = rng(seed);
  for (const d of DDL.DIALECTS) for (const g of [{}, { quote: true }, { quote: true, quoteMode: 'conflict' }]) for (let i = 0; i < 12; i++) {
    const name = Array.from({ length: r.range(1, 3) }, () => r.pick(NAME_BITS)).join(r.pick(['', '_', ' '])); let q;
    try { q = DDL.quoteName(d, name, g); } catch (e) { throw new Error(`quoteName(${d}, ${JSON.stringify(name)}) threw ${e.message}`); }
    const T = P.tokenize(q, d);
    if (T.length !== 1 || T[0].s !== 0 || T[0].e !== q.length || !['w', 'q'].includes(T[0].k) || T[0].v !== name) throw new Error(`${d} ${JSON.stringify(g)}: ${JSON.stringify(name)} is written as ${JSON.stringify(q)}, which reads back as ${JSON.stringify(T.map(t => t.k + ':' + t.v))}`);
  }
});

// ---- 4. model.json -> model -> .erm / repository / DDL ----
const MJ = require('../../modeljson.js'), EX = require('../../examples.js');
section('model.json', seed => {
  const r = rng(seed), J = EX.retailModel(), doms = J.model.domains;
  for (const dm of doms) { if (r.chance(0.2) && dm.products.length > 1) dm.products.splice(r.int(dm.products.length), 1); for (const p of dm.products) { if (r.chance(0.2) && p.attributes.length > 1) p.attributes.splice(r.int(p.attributes.length), 1); if (r.chance(0.3)) p.description = r.pick(DESCS); } }
  let res; try { res = MJ.fromJson(J); } catch (e) { if (!/\S/.test(e.message)) throw e; return; } // a clear refusal is an answer (a removed product leaves a dangling reference or an empty domain)
  const M = res.model; assert.strictEqual(MD.validate(M), null);
  assert.strictEqual(stable(loadErm(JSON.stringify(M))), stable(M), '.erm round trip');
  { const d = diffPath(canon(REPO.fromFiles(REPO.toFiles(M)).model), canon(M)); assert.ok(!d, 'repository round trip differs at ' + d); }
  const sql1 = DDL.sql(M, M.target, { header: false }), p1 = P.parseDDL(sql1, M.target), M1 = rv.schemaToModel(p1.schema, M.target).model;
  assert.deepStrictEqual(norm(P.parseDDL(DDL.sql(M1, M.target, { header: false }), M.target).schema).map(t => t.name), norm(p1.schema).map(t => t.name), 'tables after an import of the model.json DDL');
});

console.log(Object.entries(counts).map(([k, v]) => `${k} ${v}`).join('\n'));
const byKind = {}; for (const f of fails) { const k = f.split(' seed ')[0]; (byKind[k] = byKind[k] || []).push(f); }
for (const [k, l] of Object.entries(byKind)) { console.log(`FAIL ${k}: ${l.length} failing, first:\n${l.slice(0, 2).join('\n')}`); }
console.log(`round trips: ${fails.length} failures, ${((Date.now() - t0) / 1000).toFixed(1)}s`);
if (fails.length) process.exitCode = 1;
