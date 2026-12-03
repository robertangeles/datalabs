// run: node test/regressions-5.test.js: earlier fixes (pure parts): a row's own text settings, the entity-name error wording, the import statement order.
const assert = require('assert');
const M = require('../model.js'), P = require('../ddlparse.js'), DG = require('../diagram.js');

// the wording of the last line of the too-long error
assert.ok(M.entNameProblem({ v: 2, e: [], r: [] }, 'x'.repeat(66), 'b').endsWith('To change the limit (0 to 256), use the Logical tab of the General Options dialog.'));

// e.rs (a row's own colour and font), keyed by attribute id
const mk = rs => ({ v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'a', n: 'Alpha', x: 0, y: 0, a: [{ id: 'a1', n: 'Id', t: 'CHAR(10)', pk: true }, { id: 'a2', n: 'Name', t: 'CHAR(10)' }], rs }] });
assert.strictEqual(M.validate(mk({ a2: { c: '#00aa44', f: { s: 20, b: true } } })), null);
for (const bad of [{ a2: { c: 'red' } }, { a2: { f: { s: 3 } } }, { a2: { x: 1 } }, 'x', { a2: 5 }, { a2: { f: { f: 'x";}' } } }]) assert.ok(M.validate(mk(bad)), 'refused: ' + JSON.stringify(bad));
const ctx = { M: mk({ a2: { c: '#00aa44', f: { s: 20 } } }), phys: false, level: 'logical', dg: null, rowIds: true, hiRow: 'a1' };
const svg = DG.standalone({ ...ctx, sel: null, pend: null, multi: null, locks: null, detail: 'all', types: true });
assert.ok(/data-row="a2"[^>]*fill:#00aa44[^>]*font-size:20px/.test(svg), 'the row carries its own colour and font'); assert.ok(!/data-row="a1"[^>]*(00aa44|font-size:20px)/.test(svg)); assert.ok(svg.includes('class="rowhi"'), 'the clicked row is highlighted');
assert.ok(!DG.standalone({ ...ctx, rowIds: false, hiRow: null, sel: null, pend: null, multi: null, locks: null, detail: 'all', types: true }).includes('data-row'), 'no row ids outside the dialog');

// the parser keeps the script's order of tables and CREATE INDEX statements
const o = P.parseDDL('CREATE TABLE t1 (a int, b int);\nCREATE INDEX i1 ON T1 (b);\nCREATE TABLE t2 (c int);\nCREATE INDEX i2 ON t2 (c);', 'postgres').order;
assert.deepStrictEqual(o, [{ table: 't1' }, { index: 'i1', table: 't1' }, { table: 't2' }, { index: 'i2', table: 't2' }]);
// comments on a physical model node live on its entry and are validated like an entity's
const pm = cmt => ({ ...mk(undefined), physical: [{ id: 'p1', n: 'PA', target: 'postgres', cmt }], pm: 'p1' });
assert.strictEqual(M.validate(pm([{ t: 'model note one', u: 'someone', d: '2026-11-19T23:22:31.000Z' }])), null); assert.ok(M.validate(pm('x')), 'bad comments on a model entry are refused'); assert.ok(M.validate(pm([{ t: 5 }])));
console.log('regressions-5 ok');
