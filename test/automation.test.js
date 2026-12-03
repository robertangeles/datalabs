// run: node test/automation.test.js — macro runner and the built-in examples. (Isolation is a property of WHERE macros run: test/e2e.js covers the sandbox.)
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), ddl = require('../ddl.js'), MACRO = require('../automation.js'), EXAMPLES = require('../automation-examples.js');
const { sample, clone, find, att } = require('./fixtures');
const ex = name => EXAMPLES.find(e => e.name.startsWith(name)).code;

// ---- the runner: works on a COPY, returns the log and the output, reports what the macro throws
{
  const M = sample(), before = JSON.stringify(M);
  const r = MACRO.run("model.e[0].n = 'Changed'; print('a', 1, { b: 2 }); output('text'); print(tools.physName('Customer Order'))", M);
  assert.strictEqual(JSON.stringify(M), before, 'the input model is untouched');
  assert.strictEqual(r.model.e[0].n, 'Changed'); assert.deepStrictEqual(r.log, ['a 1 {"b":2}', 'Customer Order']); assert.strictEqual(r.out, 'text');
  assert.throws(() => MACRO.run("throw new Error('nope')", M), /nope/); assert.throws(() => MACRO.run('this is not javascript', M), SyntaxError);
  assert.throws(() => MACRO.run('x = 1', M), ReferenceError, 'strict mode: no accidental globals');
  assert.throws(() => MACRO.run('x'.repeat(MACRO.LIMITS.code + 1), M), /longer than/); assert.throws(() => MACRO.run(5, M), /longer than/);
  assert.throws(() => MACRO.run("tools.addEntity = () => 1", M), TypeError, 'the toolbox is frozen');
  // log and output are bounded
  const big = MACRO.run("for (let i = 0; i < 5000; i++) print('x'.repeat(5000)); output('y'.repeat(6e6));", M);
  assert.strictEqual(big.log.length, MACRO.LIMITS.logLines); assert.ok(big.log.every(l => l.length <= MACRO.LIMITS.logLine)); assert.strictEqual(big.out.length, MACRO.LIMITS.out);
  // print never throws on odd values
  assert.doesNotThrow(() => { const c = {}; c.c = c; MACRO.run('const c = {}; c.c = c; print(c, undefined, null, Symbol.iterator.description)', M); });
}

// ---- toolbox
{
  const M = { v: 2, target: 'postgres', e: [], r: [], views: [] };
  const r = MACRO.run(`
    const a = tools.addEntity(model, 'Customer'), b = tools.addEntity(model, 'Order');
    tools.addAttribute(model, b.id, { n: 'Total', t: 'NUMERIC(10,2)', nn: true });
    tools.addRel(model, a.id, b.id);
    const c = tools.addEntity(model, 'NoKey', { key: false });
    print(model.e.length, model.r.length, b.a.map(x => x.n).join());
  `, M);
  assert.deepStrictEqual(r.log, ['3 1 id,Total,Customer_id'], 'the foreign-key column is named from the parent entity name');
  assert.strictEqual(m.validate(r.model), null, 'what the toolbox builds is a valid model');
  assert.ok(ddl.sql(r.model, 'postgres').includes('REFERENCES "Customer"(id)'));
  assert.throws(() => MACRO.run("tools.addAttribute(model, 'nope', { n: 'x', t: 'INTEGER' })", M), /no entity/);
}

// ---- the built-in examples do what they say, on a model with everything in it, and leave a valid model
{
  const A = sample(), run = (name, M = A) => MACRO.run(ex(name), M);
  let r = run('Add created_at');
  assert.strictEqual(r.log[0], `Added ${2 * A.e.length} column(s).`); assert.strictEqual(m.validate(r.model), null);
  assert.ok(r.model.e.every(e => e.a.some(a => a.n === 'created_at' && a.t === 'TIMESTAMP' && a.nn && a.def === 'CURRENT_TIMESTAMP')));
  assert.strictEqual(MACRO.run(ex('Add created_at'), r.model).log[0], 'Added 0 column(s).', 'running it twice adds nothing');
  assert.ok(/created_at +TIMESTAMP\(6\) +DEFAULT CURRENT_TIMESTAMP NOT NULL/.test(ddl.sql(r.model, 'oracle')));

  const ALLT = EXAMPLES.MACRO_HEADER({ tables: 'All tables' }, { level: 'logical', selection: { entities: [] } }); // the Table Selection dialog: All Tables
  r = MACRO.run(ALLT + ex('Index Foreign Keys of Chosen Tables'), A); assert.strictEqual(m.validate(r.model), null);
  const fks = A.e.flatMap(e => e.a.filter(a => a.fk && !(e.a.filter(x => x.pk).length === 1 && e.a.find(x => x.pk) === a)).map(a => e.n + '.' + a.n));
  assert.ok(fks.length > 3 && !A.e.some(e => (e.idx || []).some(i => i.cols.some(c => A.e.some(x => x.a.some(a => a.id === c && a.fk))))), 'the sample has FK columns and no FK index yet');
  assert.strictEqual(r.log[0], `Created ${fks.length} index(es).`);
  assert.ok(r.model.e.flatMap(e => e.idx || []).every(i => i.cols.length && /^ix_/.test(i.n)));
  assert.strictEqual(MACRO.run(ALLT + ex('Index Foreign Keys of Chosen Tables'), r.model).log[0], 'Created 0 index(es).', 'idempotent');
  assert.ok(MACRO.run(EXAMPLES.MACRO_HEADER({ tables: 'Selected tables' }, { level: 'logical', selection: { entities: [] } }) + ex('Index Foreign Keys of Chosen Tables'), A).log[0].startsWith('Select the tables'), 'Selected Tables with nothing selected does nothing');

  const B = clone(A); find(B, 'cust').a.forEach(a => { a.pk = false; }); r = run('Report: entities', B);
  assert.ok(r.log.includes('No primary key: Customer') && r.log.some(l => /^No description: Product$/.test(l)) && r.log.at(-1) === `${B.e.length} entities checked.`);
  assert.deepStrictEqual(r.model, B, 'a report changes nothing');

  r = run('Export Definitions and Notes'); const rows = r.out.trimEnd().split('\n');
  assert.strictEqual(rows[0], '"Table","Column","Type","Key","Nullable","Description","Note"'); assert.strictEqual(rows.length - 1, A.e.reduce((n, e) => n + e.a.length, 0));
  assert.ok(rows.some(l => l.startsWith('"Customer","Email","VARCHAR(120)","","no","')) , 'a NOT NULL column reads "no"');
  // a description that starts like a formula is defanged, and quotes are doubled
  const F = clone(A); att(F, 'cust', 'Email').d = '=HYPERLINK("http://x","y")'; att(F, 'cust', 'Active').d = 'say "hi"';
  const csv = run('Export Definitions and Notes', F).out; assert.ok(csv.includes(`"'=HYPERLINK(""http://x"",""y"")"`) && csv.includes('"say ""hi"""'), csv);

  // Prefix All Entity Names (prompts "Text to put before each name:", renames the logical entities, or the physical tables): the prefix is typed, not hard-coded
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex('Prefix All Entity Names')), [{ key: 'prefix', label: 'Text to put before each name:' }]);
  const withInputs = (name, vals, ctx, M0 = A) => MACRO.run(EXAMPLES.MACRO_HEADER(vals, ctx) + ex(name), M0);
  r = withInputs('Prefix All Entity Names', { prefix: 'X_' }, { level: 'logical', selection: { entities: [] } });
  assert.strictEqual(m.validate(r.model), null); assert.ok(r.model.e.every((e, i) => e.n === 'X_' + A.e[i].n), 'logical: every entity name gets the prefix');
  assert.ok(r.model.e.every((e, i) => ddl.tname(e) === ddl.tname(A.e[i]) || !A.e[i].pn), 'physical names are untouched on a logical model');
  r = withInputs('Prefix All Entity Names', { prefix: 'app_' }, { level: 'physical', selection: { entities: [] } });
  assert.strictEqual(m.validate(r.model), null); assert.ok(r.model.e.every(e => ddl.tname(e).startsWith('app_')) && ddl.tname(r.model.e[1]) === 'app_Customer Order' && r.model.e.every((e, i) => e.n === A.e[i].n), 'physical: table names');
  assert.strictEqual(withInputs('Prefix All Entity Names', { prefix: '' }, undefined).model.e[0].n, A.e[0].n, 'an empty prefix changes nothing');
  r = withInputs('Prefix Selected Entity Names', { prefix: 'S_' }, { level: 'logical', selection: { entities: ['cust'] } });
  assert.deepStrictEqual(r.model.e.filter((e, i) => e.n !== A.e[i].n).map(e => e.id), ['cust'], 'only the selected entity');
  assert.ok(MACRO.run(EXAMPLES.MACRO_HEADER({}, { level: 'logical', selection: { entities: [] } }) + ex('Prefix Selected Entity Names'), A).log[0].startsWith('Select the entities'));
  // Change Name Case acts ONLY on selected objects; Index All Foreign Keys names idx_<column>; Add Starter Domains makes 19 domains
  const cnc = (vals, ids, M0 = A) => withInputs('Change Name Case', { entity: true, table: false, columns: false, attributes: true, mode: 'UPPER CASE', ...vals }, { level: 'logical', selection: { entities: ids } }, M0);
  r = cnc({}, []); assert.deepStrictEqual([r.model, r.log], [A, []], 'nothing selected: nothing changes, no message');
  r = cnc({}, ['cust']); assert.strictEqual(r.model.e[0].n, A.e[0].n.toUpperCase()); assert.ok(r.model.e[0].a.every((a, i) => a.n === A.e[0].a[i].n.toUpperCase())); assert.deepStrictEqual(r.model.e.slice(1), A.e.slice(1), 'unselected entities untouched'); assert.strictEqual(m.validate(r.model), null);
  r = cnc({ entity: false, attributes: false, table: true, columns: true, mode: 'lower case' }, ['cust']); assert.ok(r.model.e[0].n === A.e[0].n && ddl.tname(r.model.e[0]) === ddl.tname(A.e[0]).toLowerCase() && r.model.e[0].a.every((a, i) => ddl.cname(a) === ddl.cname(A.e[0].a[i]).toLowerCase()), 'physical names only');
  assert.strictEqual(cnc({ mode: 'Title Case', attributes: false }, ['cust'], (() => { const X = clone(A); X.e[0].n = 'cust id'; return X; })()).model.e[0].n, 'Cust Id');
  assert.strictEqual(cnc({ mode: 'Title Case', attributes: false }, ['cust'], (() => { const X = clone(A); X.e[0].n = 'OrdC'; return X; })()).model.e[0].n, 'OrdC', 'already capitalised names are unchanged');
  { const X = clone(A); X.e.forEach(e => e.idx = []); r = MACRO.run(ex('Index All Foreign Keys'), X); const ix = r.model.e.flatMap(e => e.idx), fkc = X.e.flatMap(e => e.a.filter(a => a.fk));
    assert.strictEqual(ix.length, fkc.length, 'one per foreign key column'); assert.ok(ix.every(i => /^idx_/.test(i.n) && !i.uq && i.cols.length === 1)); assert.strictEqual(new Set(ix.map(i => i.n)).size, ix.length, 'names are unique'); assert.strictEqual(m.validate(r.model), null);
    const same = ix.filter(i => i.n.startsWith('idx_' + ddl.cname(fkc[0]))); assert.strictEqual(same[0].n, 'idx_' + ddl.cname(fkc[0]), 'the first keeps the plain name'); if (same.length > 1) assert.strictEqual(same[1].n, 'idx_' + ddl.cname(fkc[0]) + '_1', 'the 2nd gets _1'); }
  r = run('Add Starter Domains'); assert.strictEqual(r.model.domains.length - (A.domains || []).length, 19); const idd = r.model.domains.find(d => d.n === 'Identifier'); assert.deepStrictEqual([idd.t, idd.nn, idd.idn], ['BIGINT', true, { seed: 1, inc: 1 }]); assert.strictEqual(m.validate(r.model), null);
  assert.deepStrictEqual(r.model.domains.map(d => d.n).sort(), ['Amount', 'CalendarDate', 'Code', 'CountryCode', 'CurrencyCode', 'Description', 'DisplayOrder', 'EmailAddress', 'EventTimestamp', 'Flag', 'FullName', 'Identifier', 'Percentage', 'PhoneNumber', 'PostalCode', 'Quantity', 'Rate', 'ShortName', 'WebAddress'].concat((A.domains || []).map(d => d.n)).sort(), 'the 19 names');
  assert.strictEqual(MACRO.run(ex('Add Starter Domains'), r.model).log[0], 'Created 0 domain(s).', 'idempotent');
  // the dialog declarations: check boxes and radio buttons
  // the check boxes sit in a group captioned Convert, so the first prompt is that caption (a group has no key)
  assert.deepStrictEqual(EXAMPLES.MACRO_PROMPTS(ex('Change Name Case')).map(p => [p.key, p.type || 'text']), [[undefined, 'group'], ['entity', 'check'], ['table', 'check'], ['columns', 'check'], ['attributes', 'check'], ['mode', 'choice']]);
  // the examples sit in their folders, and every folder named exists
  assert.ok(EXAMPLES.every(e => EXAMPLES.MACRO_FOLDERS.includes(e.folder))); assert.ok(EXAMPLES.some(e => e.folder === 'Naming and Structure' && e.name === 'Index Foreign Keys of Chosen Tables'));
  for (const d of ddl.DIALECTS) assert.doesNotThrow(() => ddl.sql(r.model, d), d);
}


// ---- Rename Primary Keys and Rename Foreign Keys and the Convert caption
{
  const run = (name, inputs, M) => MACRO.run(EXAMPLES.MACRO_HEADER(inputs, { level: 'logical', selection: { entities: [] } }) + ex(name), M);
  const M = sample(), keyed = M.e.filter(e => e.a.some(a => a.pk));
  const pk = run('Rename Primary Keys', { mode: 'PK_ and the table name' }, M);
  assert.deepStrictEqual(pk.model.e.filter(e => e.a.some(a => a.pk)).map(e => e.pkn), keyed.map(e => 'PK_' + ddl.tname(e)), 'Default: PK_<table name>');
  assert.ok(m.validate(pk.model) === null && ddl.sql(pk.model, 'postgres').includes('PK_Customer'), 'valid, and the name reaches the DDL');
  const fk = run('Rename Foreign Keys', { order: 'Parent, then child', prefix: 'fk', sep: '_' }, M), rel = fk.model.r.find(r => r.p === 'cust' && r.c === 'ord');
  assert.strictEqual(rel.cname, 'fkCustomer_' + ddl.tname(M.e.find(e => e.id === 'ord')), 'Prefix + Parent + Separator + Child');
  assert.ok(m.validate(fk.model) === null);
  const hostile = run('Rename Foreign Keys', { order: 'Child', prefix: "x'; DROP TABLE t;--", max: '12' }, M).model; assert.ok(hostile.r.every(r => !r.cname || r.cname.length <= 12), 'Max characters');
  for (const d of ddl.DIALECTS) assert.doesNotThrow(() => ddl.sql(m.validate(hostile) === null ? hostile : fk.model, d), d);
  assert.strictEqual(EXAMPLES.MACRO_PROMPTS('// @group Convert\n// @check a = A\n// @group <b>x</b>').filter(p => p.type === 'group').length, 2, 'a group caption is a prompt entry');
}

// ---- the page never loads the runner (its CSP forbids eval) and the main process never evaluates macro code itself
{
  const root = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(root, f), 'utf8');
  assert.ok(!/automation\.js/.test(read('index.html')), 'index.html does not load automation.js'); assert.ok(/automation-examples\.js/.test(read('index.html')), 'index.html loads the example data');
  assert.ok(!/require\(['"]\.\/automation\.js['"]\)/.test(read('main.js')), 'main.js never requires the runner: automation scripts run only in the sandbox window');
  assert.ok(/automation\.js/.test(read('automation-host.html')) && /'unsafe-eval'/.test(read('automation-host.html')) && !/'unsafe-eval'/.test(read('index.html')), "only the automation script host may eval");
  assert.ok(!/connect-src|img-src|style-src/.test(read('automation-host.html').match(/Content-Security-Policy"\s+content="([^"]*)"/)[1]), 'the host CSP leaves everything else at default-src none');
}
require('./automation-layout.test.js'); // the nine layout automation scripts
console.log('automation script ok');
