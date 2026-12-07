// run: node test/fuzz/hostile.test.js — hostile and mutated inputs to every file-format boundary: .erm text, SQL import, CSV imports (descriptions, glossary), the macro host.
// Each case must end in an answer (a model, a plan, a schema) or in a thrown Error with a message that names the problem; never an internal TypeError / RangeError, never a hang,
// never a changed Object.prototype, and a model that was accepted must survive everything done to a model next (commit, DDL, repository files).
// The cases run in a worker thread watched from here: a case that does not finish within ER_FUZZ_BUDGET_MS (default 30000) is reported by name and the worker restarted after it.
// ER_FUZZ_SEEDS=N: N seeds per kind of case (default 150); ER_FUZZ_FROM=K starts at seed K; ER_FUZZ_ONLY=text runs the cases whose name contains the text.
const { Worker, isMainThread, workerData, parentPort } = require('worker_threads');
const N = Number(process.env.ER_FUZZ_SEEDS) || 150, FROM = Number(process.env.ER_FUZZ_FROM) || 1, BUDGET = Number(process.env.ER_FUZZ_BUDGET_MS) || 30000, SLOW = Number(process.env.ER_FUZZ_SLOW_MS) || 10000, ONLY = process.env.ER_FUZZ_ONLY || '';

function buildCases() {
  const F = require('./fuzzlib.js'), { rng, seeded, clone, commit, MD, DDL, P, runSequence } = F;
  const rv = require('../../reverse.js'), REPO = require('../../repo.js'), DICT = require('../../dict.js'), GLO = require('../../glossary.js'), MACRO = require('../../automation.js'), DDO = require('../../dictionary.js'), MJ = require('../../modeljson.js'), EX = require('../../examples.js');
  const cases = [], add = (name, run) => { if (!ONLY || name.includes(ONLY)) cases.push({ name, run }); };
  const bad = (m) => { throw new Error(m); };
  // a refusal is a thrown Error with a message; TypeError / RangeError / ReferenceError mean the input reached code that did not expect it
  const clean = (e, what) => { if (!(e instanceof Error) || !e.message || /^(TypeError|RangeError|ReferenceError)$/.test(e.name)) bad(`${what}: unclean failure: ${e && e.name}: ${e && String(e.message).slice(0, 200)}${e && e.stack ? ' @ ' + String(e.stack).split('\n').slice(1, 4).map(x => x.trim().replace(/.*\//, '')).join(' < ') : ''}`); };

  // ---- .erm text: main.js loadModelFile = parse, migratePlatforms, validate; then what the page does with a model ----
  const loadErm = text => { const M = JSON.parse(text); const notes = M && typeof M === 'object' ? MD.migratePlatforms(M) : []; const err = MD.validate(M); void notes; return err ? { err } : { M }; };
  const afterAccept = (M, what) => {
    try { const c = clone(M); commit(c); if (MD.validate(c)) bad(what + ': a commit made an accepted model invalid: ' + MD.validate(c)); } catch (e) { if (e.message.startsWith(what)) throw e; bad(`${what}: committing an accepted model threw ${e.name}: ${e.message.slice(0, 200)}`); }
    for (const d of ['postgres', 'mysql', 'oracle', 'sqlserver', 'sqlite']) { try { const c = clone(M); c.target = c.target || 'postgres'; DDL.sql(M.target === d || !M.target ? M : { ...M, target: d, platform: undefined, version: undefined, mapping: undefined }, d); } catch (e) { bad(`${what}: DDL (${d}) of an accepted model threw ${e.name}: ${e.message.slice(0, 200)} @ ${String(e.stack).split('\n')[1]}`); } }
    try { REPO.fromFiles(REPO.toFiles(M)); } catch (e) { bad(`${what}: repository files of an accepted model: ${e.name}: ${e.message.slice(0, 200)}`); }
  };
  const tryErm = (text, what) => { let r; try { r = loadErm(text); } catch (e) { return clean(e, what); } if (r.err !== undefined && typeof r.err !== 'string') bad(what + ': validate returned ' + typeof r.err); if (r.M) afterAccept(r.M, what); };
  const walk = (o, f, path = []) => { if (o && typeof o === 'object') for (const k of Object.keys(o)) { f(o, k, path); walk(o[k], f, path.concat(k)); } };
  // eslint-disable-next-line no-loss-of-precision -- 2^53 + 1 on purpose: a number JSON cannot keep exactly
  const REPL = [null, 0, -1, 1.5, 'x', '', [], {}, true, false, [null], { a: 1 }, 'a'.repeat(300), ['a'], '\u0000', '__proto__', 9007199254740993, 1e300];
  for (let seed = FROM; seed < FROM + N; seed++) {
    const R = k => rng(seed * 31 + k), M = runSequence(seed).M, text = JSON.stringify(M), len = text.length;
    add(`erm truncate ${seed}`, () => { const r = R(30); return tryErm(text.slice(0, r.int(len)), 'erm truncate'); });
    add(`erm flip ${seed}`, () => { const r = R(31); const b = Buffer.from(text, 'utf8'); for (let i = 0, k = r.range(1, 8); i < k; i++) b[r.int(b.length)] = r.int(256); tryErm(b.toString('utf8'), 'erm flip'); });
    add(`erm duplicate keys ${seed}`, () => { const r = R(32); const t = text.replace(/"(id|n|e|r|a|fk|t|pk|target|seq)":/g, m => (r.chance(0.15) ? `${m}${r.pick(['null', '1', '[]', '{}', '"dup"'])},${m}` : m)); tryErm(t, 'erm duplicate keys'); });
    add(`erm prototype keys ${seed}`, () => { const r = R(33);
      const evil = r.pick(['"__proto__":{"polluted":"yes"}', '"constructor":{"prototype":{"polluted":"yes"}}', '"__proto__":{"toString":1}', '"constructor":"x"', '"prototype":{"polluted":"yes"}', '"__proto__":[]']);
      let n = 0; const t = text.replace(/\{/g, m => (r.chance(0.08) && n++ < 6 ? `{${evil},` : m)); tryErm(n ? t : `{${evil},${text.slice(1)}`, 'erm prototype keys');
    });
    add(`erm wrong types ${seed}`, () => { const r = R(37); const c = JSON.parse(text), nodes = []; walk(c, (o, k) => nodes.push([o, k])); for (let i = 0, k = r.range(1, 3); i < k && nodes.length; i++) { const [o, key] = r.pick(nodes); o[key] = clone({ v: r.pick(REPL) }).v; } tryErm(JSON.stringify(c), 'erm wrong types'); });
    add(`erm wrong types deep ${seed}`, () => { const r = R(38); const c = JSON.parse(text), nodes = []; walk(c, (o, k, p) => { if (p.length >= 1) nodes.push([o, k]); }); const delKeys = r.range(1, 4); for (let i = 0; i < delKeys && nodes.length; i++) { const [o, key] = r.pick(nodes); if (r.chance(0.5)) delete o[key]; else o[key] = r.pick(REPL); } tryErm(JSON.stringify(c), 'erm wrong types deep'); });
  }
  // huge ones: a handful, fixed
  const base = () => JSON.parse(JSON.stringify(F.runSequence(11).M));
  add('erm huge entity list', () => { const M = base(); M.e = Array.from({ length: 20000 }, (_, i) => ({ id: 'e' + i, n: 'T' + i, x: 0, y: 0, a: [{ id: 'a' + i, n: 'c', t: 'INTEGER', pk: true }] })); M.r = []; delete M.sc; delete M.diagrams; delete M.concepts; delete M.views; delete M.domains; tryErm(JSON.stringify(M), 'huge entity list'); });
  add('erm huge attribute list', () => { const M = { v: 2, target: 'postgres', e: [{ id: 'e1', n: 'T', x: 0, y: 0, a: Array.from({ length: 50000 }, (_, i) => ({ id: 'a' + i, n: 'c' + i, t: 'INTEGER', pk: i === 0 })) }], r: [] }; tryErm(JSON.stringify(M), 'huge attribute list'); });
  add('erm huge relationship list', () => { const M = { v: 2, target: 'postgres', e: [0, 1].map(i => ({ id: 'e' + i, n: 'T' + i, x: 0, y: 0, a: [{ id: 'k' + i, n: 'id', t: 'INTEGER', pk: true }] })), r: Array.from({ length: 3000 }, (_, i) => ({ id: 'r' + i, p: 'e0', c: 'e1', ident: false, card: '1:N', opt: true })) }; tryErm(JSON.stringify(M), 'huge relationship list'); });
  for (const field of ['n', 'd', 'def', 'pn', 'note']) add(`erm huge string ${field}`, () => { const M = base(); const e = M.e[0] || (M.e[0] = { id: 'e1', n: 'T', x: 0, y: 0, a: [] }); if (field === 'def') { if (!e.a.length) e.a.push({ id: 'aa1', n: 'c', t: 'INTEGER', pk: false }); e.a[0].def = '1'.repeat(3e6); } else e[field] = 'x'.repeat(3e6); tryErm(JSON.stringify(M), 'huge string ' + field); });
  add('erm huge string with newlines and GO', () => { const M = base(); const e = M.e[0] || (M.e[0] = { id: 'e1', n: 'T', x: 0, y: 0, a: [] }); e.d = ('line\n'.repeat(1e6)) + 'GO'; tryErm(JSON.stringify(M), 'huge string newlines'); });
  add('erm deeply nested json', () => { tryErm('['.repeat(200000) + ']'.repeat(200000), 'nested array'); tryErm('{"e":' + '{"a":'.repeat(100000) + '1' + '}'.repeat(100000) + ',"r":[]}', 'nested object'); });
  add('erm top-level values', () => { for (const t of ['null', '[]', '0', '"x"', 'true', '{}', '', ' ', '\u0000', '{"e":[],"r":[]}', '{"e":null,"r":[]}', '{"e":[],"r":[],"target":"__proto__"}', '{"e":[],"r":[],"platform":"constructor","version":"x"}', '{"e":[],"r":[],"physical":"x"}', '{"e":[],"r":[],"seq":{"__proto__":1}}']) tryErm(t, 'top-level ' + JSON.stringify(t).slice(0, 30)); });

  // ---- SQL import ----
  const DIAL = DDL.DIALECTS, RT = require('fs').readFileSync(__dirname + '/roundtrip.test.js', 'utf8'); void RT;
  const sqlFor = (seed, d) => { if (isMainThread) return ''; const rr = rng(seed); const M = seeded(rr, () => { const M0 = { v: 2, target: d, e: [], r: [], views: [] }; for (let i = 0; i < rr.range(2, 5); i++) { const e = { id: MD.uid(), n: rr.pick(['customer', 'Sales Order', 'item']) + i, no: MD.newEntNo(M0), x: 0, y: 0, a: [{ id: MD.uid(), n: 'id', t: 'INTEGER', pk: true }, { id: MD.uid(), n: 'name', t: 'VARCHAR(30)', pk: false, nn: true, def: "'x'", d: "it's" }] }; M0.e.push(e); if (i) MD.addRel(M0, M0.e[i - 1].id, e.id, { ident: rr.chance(0.5) }); } commit(M0); M0.e[0].idx = [{ id: MD.uid(), n: 'ix', cols: [M0.e[0].a[1].id], uq: false }]; M0.e[0].ck = [{ id: MD.uid(), n: 'ck1', x: 'id > 0' }]; return M0; }); return DDL.sql(M, d, { comments: true, colComments: true }); };
  const trySql = (text, d, what) => {
    globalThis.__lastInput = { text, d };
    let p; try { p = P.parseDDL(text, d); } catch (e) { return clean(e, what + ' (' + d + ')'); }
    if (!p || !p.schema || !Array.isArray(p.schema.tables) || !Array.isArray(p.warnings)) bad(what + ': parseDDL returned no schema');
    let m; try { m = rv.schemaToModel(p.schema, d); } catch (e) { return clean(e, what + ' schemaToModel (' + d + ')'); }
    const v = MD.validate(m.model); if (v) bad(`${what} (${d}): the importer built a model its own validator refuses: ${v}`);
    afterAccept(m.model, what + ' (' + d + ') imported');
  };
  for (let seed = FROM; seed < FROM + N; seed++) {
    const R = k => rng(seed * 17 + k), d = DIAL[seed % DIAL.length], sql = sqlFor(seed, d), len = sql.length;
    add(`sql truncate ${seed}`, () => { const r = R(62); return trySql(sql.slice(0, r.int(len)), d, 'sql truncate'); });
    add(`sql flip ${seed}`, () => { const r = R(63); const b = Buffer.from(sql, 'utf8'); for (let i = 0, k = r.range(1, 10); i < k; i++) b[r.int(b.length)] = r.int(256); trySql(b.toString('utf8'), d, 'sql flip'); });
    add(`sql null bytes ${seed}`, () => { const r = R(64); let t = sql; for (let i = 0, k = r.range(1, 6); i < k; i++) { const at = r.int(t.length); t = t.slice(0, at) + '\u0000' + t.slice(at); } trySql(t, d, 'sql null bytes'); });
    add(`sql unterminated ${seed}`, () => { const r = R(65); const at = r.int(len), q = r.pick(["'", '"', '`', '/*', '--', '[', '$$', '(', "'abc\\", '-- ', "E'", "N'"]); trySql(sql.slice(0, at) + q + sql.slice(at + (r.chance(0.5) ? 0 : r.int(40))), d, 'sql unterminated ' + q); });
    add(`sql shuffle ${seed}`, () => { const r = R(66); return trySql(r.shuffle(sql.split(/(?<=;)\s*/)).join('\n').split(' ').filter(() => r.chance(0.97)).join(' '), d, 'sql shuffle'); });
  }
  for (const d of process.env.ER_FUZZ_SEEDS ? DIAL : ['postgres', 'sqlserver', 'oracle']) { // (the fixed set: the three tokenizers that differ most; ER_FUZZ_SEEDS: all eight)
    const nest = n => '('.repeat(n) + '1' + ')'.repeat(n);
    add(`sql deeply nested parentheses ${d}`, () => { for (const n of [100, 5000, 100000, 1000000]) { trySql(`CREATE TABLE t (a int CHECK (${nest(n)}), b int DEFAULT ${nest(n)});`, d, 'nested check ' + n); trySql(`CREATE TABLE t (a ${'('.repeat(n)}`, d, 'nested open ' + n); trySql(`CREATE VIEW v AS SELECT ${nest(n)} FROM t;`, d, 'nested view ' + n); } });
    add(`sql enormous identifiers ${d}`, () => { for (const n of [10000, 1000000, 5000000]) { const id = 'a'.repeat(n); trySql(`CREATE TABLE ${id} (${id} int PRIMARY KEY, b int REFERENCES ${id}(${id}));`, d, 'identifier ' + n); trySql(`CREATE TABLE "${id}" ("${id}" int); CREATE INDEX "${id}" ON "${id}"("${id}");`, d, 'quoted identifier ' + n); } });
    add(`sql enormous statement ${d}`, () => { trySql('CREATE TABLE t (' + Array.from({ length: 20000 }, (_, i) => `c${i} int`).join(', ') + ');', d, 'many columns'); trySql(Array.from({ length: 8000 }, (_, i) => `CREATE TABLE t${i} (id int PRIMARY KEY);`).join('\n'), d, 'many tables'); trySql("CREATE TABLE t (a varchar(10) DEFAULT '" + "x'' ".repeat(500000) + "');", d, 'long string'); });
    add(`sql special inputs ${d}`, () => { for (const t of ['', ';', ';;;;', '\u0000', 'CREATE', 'CREATE TABLE', 'CREATE TABLE (', 'CREATE TABLE t', 'CREATE TABLE t (', 'CREATE TABLE t ()', 'CREATE TABLE t (a', "CREATE TABLE t (a int DEFAULT '", 'CREATE TABLE t (a int) /*', 'CREATE TABLE "', 'CREATE TABLE __proto__ (constructor int, __proto__ int, prototype int PRIMARY KEY, toString int REFERENCES __proto__(constructor));', 'CREATE TABLE constructor (hasOwnProperty int); ALTER TABLE constructor ADD FOREIGN KEY (hasOwnProperty) REFERENCES __proto__ (x);', 'ALTER TABLE x ADD', 'CREATE INDEX i ON', 'CREATE VIEW', 'CREATE VIEW v AS', '/*!40101 SET', '﻿CREATE TABLE t (a int);', 'CREATE TABLE t (a int);\r\n'.repeat(10), 'COMMENT ON TABLE', "COMMENT ON COLUMN t.a IS '", 'CREATE TABLE t (a int, PRIMARY KEY (', 'CREATE TABLE t (a int, FOREIGN KEY (a) REFERENCES', 'CREATE TABLE t (a int REFERENCES', 'CREATE TABLE t (a int CHECK', 'CREATE TABLE t (a int CONSTRAINT', 'CREATE TABLE t (CONSTRAINT)', 'CREATE TABLE a.b.c.d.e (x int)', 'CREATE TABLE t (a int); CREATE TABLE u (b int);']) trySql(t, d, 'special ' + JSON.stringify(t).slice(0, 40)); });
  }
  add('sql importer does not pollute from names', () => { for (const d of DIAL) trySql('CREATE TABLE "__proto__" ("__proto__" int, "constructor" int, "polluted" int PRIMARY KEY); CREATE INDEX "__proto__" ON "__proto__"("constructor");', d, 'sql proto names'); });

  // ---- CSV imports ----
  const csvModel = seed => { const rr = rng(seed); const M = { v: 2, target: 'postgres', e: [], r: [], glossary: [] }; for (const n of ['Customer', 'order', '__proto__', 'constructor', 'toString']) M.e.push({ id: MD.uid(), n, x: 0, y: 0, a: [{ id: MD.uid(), n: 'id', t: 'INTEGER', pk: true }, { id: MD.uid(), n: '__proto__', t: 'TEXT', pk: false }] }); void rr; return M; };
  const tryCsv = (M0, text, what) => {
    for (const [name, plan, apply] of [['dictionary', DICT.plan, (M, p) => DICT.apply(M, p.updates)], ['glossary', GLO.plan, (M, p) => GLO.apply(M, p)]]) {
      const M = clone(M0); let p; try { p = plan(M, text); } catch (e) { clean(e, `${what} ${name} plan`); continue; }
      if (!p || typeof p !== 'object') bad(`${what} ${name}: no plan`);
      try { apply(M, p); } catch (e) { clean(e, `${what} ${name} apply`); continue; }
      const v = MD.validate(M); if (v) bad(`${what} ${name}: applying the plan made the model invalid: ${v}`);
    }
    try { DICT.parseCsv(text); } catch (e) { clean(e, what + ' parseCsv'); }
  };
  const CSVS = (r) => {
    const head = 'Table,Column,Description', rows = Array.from({ length: r.range(1, 20) }, () => [r.pick(['Customer', 'order', '__proto__', 'constructor', 'toString', 'nope', '', '"q"']), r.pick(['id', '__proto__', '', 'x', 'name']), r.pick(['plain', '=1+1', '"quoted"', 'a,b', 'line\nbreak', '\u0000', '', 'x'.repeat(5000), ' ', 'GO', '/', ':x', '!!x', '.']) ]);
    return [head, ...rows.map(x => x.map(c => '"' + c.replace(/"/g, r.chance(0.8) ? '""' : '"') + '"').join(r.pick([',', ',', ';', '\t'])))].join(r.pick(['\n', '\r\n', '\r']));
  };
  for (let seed = FROM; seed < FROM + N; seed++) {
    const R = k => rng(seed * 13 + k), M0 = csvModel(seed), csv = CSVS(R(0)), len = csv.length;
    add(`csv mutate ${seed}`, () => { const r = R(4); const b = Buffer.from(csv, 'utf8'); for (let i = 0, k = r.range(0, 6); i < k; i++) b[r.int(b.length)] = r.int(256); tryCsv(M0, b.toString('utf8'), 'csv mutate'); });
    add(`csv truncate ${seed}`, () => { const r = R(5); return tryCsv(M0, csv.slice(0, r.int(len)), 'csv truncate'); });
    add(`glossary csv ${seed}`, () => { const r = R(6); return tryCsv(M0, ['Term,Abbreviation,Category,Status,Steward,Synonyms,Definition', ...Array.from({ length: r.range(1, 10) }, () => [r.pick(['Customer', '__proto__', 'constructor', '', 'a'.repeat(400), '=cmd', 'Dup', 'Dup']), r.pick(['', 'ab', '__proto__']), '', r.pick(['draft', 'approved', 'bogus', '']), '', r.pick(['a;b', ';;;', 'x'.repeat(2000)]), r.pick(['d', '\u0000', 'GO'])].map(c => '"' + c + '"').join(','))].join('\n'), 'glossary csv'); });
  }
  add('csv huge inputs', () => {
    const M0 = csvModel(1);
    tryCsv(M0, 'Table,Column,Description\n' + 'Customer,id,x\n'.repeat(150000), 'csv 150000 rows');
    tryCsv(M0, 'Table,Column,Description\n"' + 'x'.repeat(8e6) + '",id,x', 'csv 8MB field');
    tryCsv(M0, 'Table,Column,Description\nCustomer,id,"' + 'x'.repeat(4e6) + '"', 'csv 4MB description');
    tryCsv(M0, 'Table,Column,Description\n"unterminated,id,x\n' + 'more\n'.repeat(100000), 'csv unterminated quote');
    tryCsv(M0, ','.repeat(1e6) + '\n' + ','.repeat(1e6), 'csv a million columns');
    tryCsv(M0, 'Table,Description\n' + 'Customer,"' + '""'.repeat(2e6) + '"', 'csv doubled quotes');
    tryCsv(M0, '﻿Table;Column;Description\r\nCustomer;id;ok\r', 'csv bom');
    for (const t of ['', '\n', ',', '"', 'Table', 'Table,Description', 'Description,Table', 'Table,Column,Description\n', '\u0000', '__proto__,__proto__,__proto__\n__proto__,__proto__,__proto__']) tryCsv(M0, t, 'csv ' + JSON.stringify(t).slice(0, 30));
  });
  add('dictionary import from hostile source model', () => {
    for (let seed = FROM; seed < FROM + 40; seed++) {
      const r = rng(seed), S = { v: 2, target: 'postgres', e: [], r: [], domains: [{ id: 'd1', n: 'D', an: 'D', cn: 'D', t: 'CHAR(10)' }], defaults: [{ id: 'f1', n: 'F', x: '0' }] }, nodes = []; walk(S, (o, k) => nodes.push([o, k]));
      for (let i = 0; i < r.range(1, 3); i++) { const [o, k] = r.pick(nodes); o[k] = r.pick(REPL); }
      const text = JSON.stringify(S).replace(/\{/, r.chance(0.5) ? '{"__proto__":{"polluted":"yes"},' : '{'); let src; try { src = JSON.parse(text); } catch { continue; }
      if (MD.validate(src)) continue; // the page only offers a file that is a valid model
      const M = { v: 2, target: 'postgres', e: [], r: [] }; for (const mode of ['rename', 'update', 'skip']) { try { DDO.importFrom(M, clone(src), mode); } catch (e) { clean(e, 'dictionary import ' + mode); } const v = MD.validate(M); if (v) bad('dictionary import ' + mode + ' made the model invalid: ' + v); }
    }
  });

  // ---- model.json import ----
  for (let seed = FROM; seed < FROM + Math.ceil(N / 2); seed++) add(`model.json mutate ${seed}`, () => {
    const r = rng(seed * 5 + 9), J = EX.retailModel(), nodes = []; walk(J, (o, k) => nodes.push([o, k]));
    for (let i = 0, k = r.range(1, 4); i < k; i++) { const [o, key] = r.pick(nodes); if (r.chance(0.3)) delete o[key]; else o[key] = r.pick(REPL); }
    let text = JSON.stringify(J); if (r.chance(0.3)) text = text.replace(/\{/g, m => (r.chance(0.1) ? '{"__proto__":{"polluted":"yes"},' : m));
    let res; try { res = MJ.fromJson(JSON.parse(text)); } catch (e) { return clean(e, 'model.json'); }
    const v = MD.validate(res.model); if (v) bad('model.json import returned a model its validator refuses: ' + v); afterAccept(res.model, 'model.json import');
  });

  // ---- macro host inputs: code, the model it gets, the answers of its dialog, and what it asks of the page ----
  add('macro host inputs', () => {
    const M = clone(F.runSequence(5).M);
    for (const code of [undefined, null, 5, {}, [], 'x'.repeat(100001)]) { try { MACRO.run(code, M); bad('macro: accepted code ' + typeof code); } catch (e) { clean(e, 'macro code ' + typeof code); } }
    for (const model of [undefined, null, 5, 'x', [], {}, { e: 5 }, { e: [null], r: [] }]) { try { const o = MACRO.run('print(1)', model); if (o.model !== undefined && MD.validate(o.model) === undefined) bad('validate returned undefined'); } catch (e) { clean(e, 'macro model ' + JSON.stringify(model)); } }
    for (const code of ['throw null', 'throw undefined', 'throw {}', 'throw "x"', 'throw 5', 'throw new Error("")', 'throw Object.create(null)', 'function f(){f()} f()', 'model.e.push(null)', 'model.e = 5', 'model.r = {}', 'delete model.e', 'model.__proto__.polluted = 1; delete Object.prototype.polluted', 'model.e.push({id: "x"})', 'tools.addRel(null, 1, 2)', 'tools.addRel(model, "no", "such")', 'tools.delEntity(model, {})', 'tools.entNameProblem(model)', 'tools.addEntity(model, null); tools.addEntity(model, undefined)', 'tools.addAttribute(model, "nope", {})', 'output({})', 'output(null)', 'output(Symbol())', 'print(Symbol())', 'print(1n)', 'print(function(){})', 'view(null); view(5); view({zoom: 1e999, disp: {__proto__: {x: 1}}, select: 5})', 'return {then(){}}', 'new Array(1e9)', 'JSON.parse("{")', 'model.e.push(model)', 'const a = {}; a.a = a; model.e.push(a)']) {
      let o; try { o = MACRO.run(code, M); } catch (e) { continue; } // (whatever the script throws, even null, automation-host.js turns into the text of an error)
      try { const v = MD.validate(o.model); if (v !== null && typeof v !== 'string') bad('validate returned ' + typeof v); MACRO.TOOLS && JSON.stringify(o.log); } catch (e) { clean(e, 'macro result of ' + code.slice(0, 40)); }
    }
    // the answers of the dialog are data: they must not be able to become code
    const header = require('../../automation-examples.js').MACRO_HEADER, evil = ['"});globalThis.pwned=1;//', '`${globalThis.pwned=1}`', '</script>', '  ', '\\', "'", '*/ globalThis.pwned=1; /*', '__proto__'];
    for (const s of evil) { const o = MACRO.run(header({ x: s, y: [s], z: { k: s } }, { level: s, selection: { entities: [s] } }) + 'print(inputs.x === ' + JSON.stringify(s) + ', context.level === ' + JSON.stringify(s) + ')', M); if (o.log[0] !== 'true true' || globalThis.pwned) bad('a dialog answer ran as code or changed: ' + JSON.stringify(s)); }
    // eslint-disable-next-line no-loss-of-precision -- 1e999 on purpose: a zoom that is Infinity
    for (const v of [null, undefined, 5, 'x', [], { zoom: 'x' }, { zoom: 1e999 }, { zoom: 100, disp: { __proto__: { polluted: 1 }, constructor: 1, valueof: 2, 'a b': 3, abc: 'x'.repeat(100) }, select: [{}, 'a b', 'ok'] }, JSON.parse('{"disp":{"__proto__":{"polluted":1}}}'), { select: Array(1e6).fill('a') }]) { const c = MD.cleanMacroView(v); if (!c || typeof c !== 'object' || Object.getPrototypeOf(c) !== Object.prototype) bad('cleanMacroView gave ' + typeof c); if (c.disp && Object.getPrototypeOf(c.disp) !== Object.prototype) bad('cleanMacroView disp prototype'); if (c.select && c.select.length > 5000) bad('cleanMacroView select too long'); }
    delete globalThis.pwned;
  });
  return cases;
}

const PROTOS = () => [Object.prototype, Array.prototype, Function.prototype, String.prototype, Number.prototype].map(p => Object.getOwnPropertyNames(p).sort().join()).join('|');

if (isMainThread) {
  const t0 = Date.now(), shared = new Int32Array(new SharedArrayBuffer(8)); let total = 0, from = 0, failures = [], hangs = 0, cases;
  (async () => {
    cases = buildCasesInMain();
    total = cases.length;
    while (from < total) {
      const res = await new Promise(resolve => {
        shared[0] = from; shared[1] = from; let last = -1, since = Date.now(), done = false;
        const w = new Worker(__filename, { workerData: { from, shared: shared.buffer }, resourceLimits: { maxOldGenerationSizeMb: 4096 } });
        const finish = r => { if (!done) { done = true; clearInterval(timer); resolve(r); } };
        const timer = setInterval(() => { const cur = Atomics.load(shared, 0), tick = cur + ':' + Atomics.load(shared, 1); if (tick !== last) { last = tick; since = Date.now(); } else if (Date.now() - since > BUDGET) { w.terminate(); finish({ hung: cur }); } }, 200);
        w.on('message', m => { if (m.fail) failures.push(m.fail); if (m.slow) console.log('slow: ' + m.slow); });
        w.on('error', e => finish({ crashed: Atomics.load(shared, 0), msg: String(e && e.stack || e).slice(0, 600) }));
        w.on('exit', code => finish({ exit: code }));
      });
      if (res.hung !== undefined) { hangs++; failures.push(`HANG (more than ${BUDGET}ms): ${cases[res.hung].name}`); from = res.hung + 1; }
      else if (res.crashed !== undefined) { failures.push(`WORKER CRASHED in ${cases[res.crashed].name}: ${res.msg}`); from = res.crashed + 1; }
      else from = total;
    }
    for (const f of failures.slice(0, 30)) console.log('FAIL ' + f);
    if (failures.length > 30) console.log(`... and ${failures.length - 30} more`);
    const kinds = {}; for (const f of failures) { const k = f.replace(/^(FAIL )?/, '').split(/ (seed )?\d+:/)[0].replace(/ \d+$/, ''); kinds[k] = (kinds[k] || 0) + 1; }
    console.log(`hostile inputs: ${total} cases, ${failures.length} failed (${hangs} hung), ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    if (failures.length) { console.log('by kind: ' + JSON.stringify(kinds)); process.exitCode = 1; }
  })();
  function buildCasesInMain() { return buildCases().map(c => ({ name: c.name })); }
} else {
  const shared = new Int32Array(workerData.shared), cases = buildCases(), base = PROTOS();
  for (let i = workerData.from; i < cases.length; i++) {
    Atomics.store(shared, 0, i);
    const t = Date.now(); let msg = null;
    try { cases[i].run(); } catch (e) { msg = `${cases[i].name}: ${e && e.message ? e.message.slice(0, 700) : e}`; }
    if (!msg && Date.now() - t > SLOW) { // a busy CI machine can stall one run: slow only counts when the case is slow twice
      const first = Date.now() - t; Atomics.add(shared, 1, 1); const t2 = Date.now();
      try { cases[i].run(); } catch (e) { msg = `${cases[i].name}: ${e && e.message ? e.message.slice(0, 700) : e}`; }
      if (!msg && Date.now() - t2 > SLOW) msg = `${cases[i].name}: too slow (${first}ms, then ${Date.now() - t2}ms)`;
    }
    if (PROTOS() !== base || ({}).polluted !== undefined || [].polluted !== undefined) { msg = (msg ? msg + ' | ' : cases[i].name + ': ') + 'Object.prototype was changed'; if (Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')) delete Object.prototype.polluted; }
    if (process.env.ER_FUZZ_TIMES && Date.now() - t > 700) parentPort.postMessage({ slow: `${cases[i].name} ${Date.now() - t}ms` });
    if (msg && process.env.ER_FUZZ_SAVE && globalThis.__lastInput) require('fs').writeFileSync(process.env.ER_FUZZ_SAVE + '/' + cases[i].name.replace(/\W+/g, '_') + '.json', JSON.stringify(globalThis.__lastInput));
    if (msg) parentPort.postMessage({ fail: msg });
  }
}
