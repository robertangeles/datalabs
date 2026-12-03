// run: node test/options.test.js: the user-level Options (options-store.js): defaults, hostile / hand-edited input, new-model defaults.
const assert = require('assert');
const O = require('../options-store.js'), M = require('../model.js');

const D = O.defaults();
assert.strictEqual(D['undo.max'], 16); assert.strictEqual(D['lg.entLen'], 65); assert.strictEqual(D['lg.case'], 'preserve'); assert.strictEqual(D['lg.notation'], 'ie'); assert.strictEqual(D['nh.ent'], 'partial'); assert.strictEqual(D['nh.attr'], 'none');
assert.strictEqual(D['app.autoSave'], false); assert.strictEqual(D['app.maximize'], true); assert.strictEqual(D['app.fullPath'], false); assert.strictEqual(D['dg.partialWarn'], true); assert.strictEqual(D['dir.useLast'], true); assert.strictEqual(D['dp.lines'], 'orthogonal');
assert.deepStrictEqual(O.invalid(D), []); assert.deepStrictEqual(O.clean(D), D);
assert.deepStrictEqual([D['dd.drag'], D['dd.migrate']], ['w', true], 'Data Dictionary: Display warning message, migrate ticked'); assert.ok(O.invalid({ ...D, 'dd.drag': 'x' }).includes('dd.drag'));
assert.deepStrictEqual([D['dd.show'], D['dd.fmt'], D['dd.defn']], [false, 'no', 'x'], 'name not shown, <object_name>.<dictionary_name> when ticked, per-attribute Definition Updating');
assert.ok(O.invalid({ ...D, 'dd.fmt': 'x' }).includes('dd.fmt') && O.invalid({ ...D, 'dd.defn': 'y' }).includes('dd.defn') && O.invalid({ ...D, 'dd.show': 1 }).includes('dd.show'));
// a new model with the defaults is the model this app always made
assert.deepStrictEqual(O.blank(D), { v: 2, target: 'postgres', lines: 'orthogonal', e: [], r: [], views: [] });
assert.deepStrictEqual(O.newAttr(D), { t: 'CHAR(10)' }); assert.strictEqual(O.relTrg(D), undefined);

// hostile and hand-edited input: every bad key falls back on its own, nothing else is lost
for (const raw of [null, undefined, 'x', 7, [], [1, 2], true]) assert.deepStrictEqual(O.clean(raw), D, 'not an object: ' + JSON.stringify(raw));
const evil = JSON.parse('{"__proto__":{"undo.max":3},"constructor":{"prototype":{"x":1}},"undo.max":"99","lg.entLen":-1,"lg.case":"SHOUT","app.autoSaveMin":0,"dir.models":"relative/dir","dir.scripts":"/ok/dir\\u0000x","dir.reports":"C:\\\\Reports","lg.prefix":"a\\nb","ph.target":"oracle; DROP","nh.ent":"partial","lg.width":1.5,"undo.dnmap":"false","lg.dtype":"NOPE"}');
const c = O.clean(evil);
assert.strictEqual(c['undo.max'], 16); assert.strictEqual(c['lg.entLen'], 65); assert.strictEqual(c['lg.case'], 'preserve'); assert.strictEqual(c['app.autoSaveMin'], 5); assert.strictEqual(c['dir.models'], ''); assert.strictEqual(c['dir.scripts'], '');
assert.strictEqual(c['dir.reports'], 'C:\\Reports', 'a Windows path is a path'); assert.strictEqual(c['lg.prefix'], ''); assert.strictEqual(c['ph.target'], 'postgres'); assert.strictEqual(c['lg.width'], 10); assert.strictEqual(c['undo.dnmap'], true); assert.strictEqual(c['lg.dtype'], 'CHAR');
assert.ok(!('x' in c) && !({}).x && Object.keys(c).length === O.KEYS.length, 'no unknown key, no prototype pollution');
assert.ok(O.invalid(evil).includes('undo.max') && O.invalid(evil).includes('lg.dtype'));
assert.ok(O.invalid({ ...D, extra: 1 }).includes('extra'), 'an unknown key is refused');
for (const [k, bad] of [['undo.max', 65], ['undo.max', -1], ['undo.max', NaN], ['undo.max', Infinity], ['undo.max', 1e21], ['undo.max', '5'], ['undo.max', null], ['dir.models', 'rel/x'], ['dir.models', '../x'], ['dir.models', 'file:///etc'], ['dir.models', '/a/' + 'b'.repeat(1100)], ['dir.models', '/a\u2028b'], ['lg.prefix', 'x'.repeat(129)], ['lg.entLen', 257]])
  assert.ok(O.invalid({ ...D, [k]: bad }).includes(k), `${k}=${String(bad).slice(0, 20)} is refused`);
for (const [k, ok] of [['undo.max', 0], ['undo.max', 64], ['lg.entLen', 0], ['lg.entLen', 256], ['dir.models', '/a/b'], ['dir.models', 'D:/x'], ['dir.models', '\\\\server\\share'], ['dir.models', '']]) assert.deepStrictEqual(O.invalid({ ...D, [k]: ok }), [], `${k}=${ok}`);

// the messages of the Undo box; other numbers get their own
assert.deepStrictEqual(O.intProblem('undo.max', '99'), { icon: 'error', msg: 'The number cannot be over 64' });
assert.deepStrictEqual(O.intProblem('undo.max', '169'), { icon: 'error', msg: 'The number cannot be over 64' });
assert.deepStrictEqual(O.intProblem('undo.max', ''), { icon: 'warning', msg: 'Enter a whole number.' });
for (const t of ['abc', '-1', '1.5', '1e1', ' ', '0x10', '+3', '١٢']) assert.strictEqual(O.intProblem('undo.max', t).msg, 'Enter a whole number.', t);
assert.strictEqual(O.intProblem('undo.max', '99999999999999999999999').icon, 'error');
for (const t of ['0', '16', '64', ' 20 ']) assert.strictEqual(O.intProblem('undo.max', t), null, t);
assert.ok(/whole number from 0 to 256/.test(O.intProblem('lg.entLen', 'x').msg)); assert.strictEqual(O.intProblem('app.autoSaveMin', '0').icon, 'error');

// new-model defaults reach the model and the model stays valid
const set = { ...D, 'lg.entLen': 80, 'lg.case': 'upper', 'lg.prefix': 'Rl', 'lg.fkNote': 'none', 'lg.notation': 'idef1x', 'nh.ent': 'complete', 'nh.unify': true, 'nh.childNst': false, 'ph.target': 'snowflake', 'dp.lines': 'straight', 'obj.rules': false, 'obj.udts': false };
const b = O.blank(set);
assert.deepStrictEqual(b.opt, { entNameLen: 80, caseShift: 'upper', rolePrefix: 'Rl', fkSync: 'none' }); assert.strictEqual(b.notation, 'idef1x'); assert.deepStrictEqual(b.nameHandling, { ent: 'complete', unify: true, childNst: false });
assert.strictEqual(b.target, 'snowflake'); assert.strictEqual(b.lines, 'straight'); assert.deepStrictEqual(b.gen, { rules: false, udts: false }); assert.strictEqual(M.validate(b), null);
assert.strictEqual(M.entNameMax(b), 80);
// every enum value of every option makes a valid model
for (const t of M.TARGETS) assert.strictEqual(M.validate(O.blank({ ...D, 'ph.target': t })), null, t);
for (const n of ['idef1x', 'martin', 'filtered', 'ie']) assert.strictEqual(M.validate(O.blank({ ...D, 'lg.notation': n })), null, n);
for (const k of ['nh.ent', 'nh.attr', 'nh.pent', 'nh.pattr']) for (const v of ['complete', 'partial', 'none']) assert.strictEqual(M.validate(O.blank({ ...D, [k]: v })), null, k + v);
// default datatype
assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'VARCHAR', 'lg.width': 255, 'lg.null': 'no' }), { t: 'VARCHAR(255)', nn: true });
assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'DECIMAL', 'lg.width': 12, 'lg.scale': 2 }), { t: 'DECIMAL(12,2)' }); assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'DATE', 'lg.width': 12 }), { t: 'DATE' });
// trigger defaults of a new relationship validate
const t = O.relTrg({ ...D, 'sc.pd': 'C', 'sc.pu': 'R', 'sc.ci': 'R' }); assert.deepStrictEqual(t, { p: { u: 'R', d: 'C' }, c: { i: 'R' } });
const m = { v: 2, e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'ak', n: 'Id', t: 'INTEGER', pk: true }] }, { id: 'b', n: 'B', x: 0, y: 0, a: [] }], r: [] }; const r = M.addRel(m, 'a', 'b', {}); r.trg = t; assert.strictEqual(M.validate(m), null);
// Model Options > Default Datatype: the model's own type over the user's; a hand-edited bad value is refused by validate
assert.deepStrictEqual(O.modelAttr({}, D), O.newAttr(D)); assert.deepStrictEqual(O.modelAttr({ opt: { dtype: 'VARCHAR', dwidth: 40, dnull: 'no' } }, D), { t: 'VARCHAR(40)', nn: true });
assert.deepStrictEqual(O.modelAttr({ opt: { dnull: 'yes' } }, { ...D, 'lg.null': 'no' }), { t: 'CHAR(10)' }, 'the model can allow nulls where the user default forbids them');
for (const bad of [{ dtype: 'NOPE' }, { dwidth: 0 }, { dscale: 1.5 }, { dnull: 'maybe' }, { pkSeq: 'x' }, { noContain: false }]) assert.ok(M.validate({ v: 2, e: [], r: [], opt: bad }), 'refused: ' + JSON.stringify(bad));
for (const good of [{ dtype: 'DECIMAL', dwidth: 12, dscale: 2, dnull: 'no', pkSeq: 'man', noContain: true }]) assert.strictEqual(M.validate({ v: 2, e: [], r: [], opt: good }), null);
// the Width, Scale and Null rules for all 66 datatypes (Options > Logical > Default Datatype)
assert.deepStrictEqual(O.SIZED, ['BINARY', 'CHAR', 'DECIMAL', 'DECIMALN', 'MLSLABEL', 'MONEY', 'NCHAR', 'NUMERIC', 'NUMERICN', 'NVARCHAR', 'ROWID', 'VARBINARY', 'VARCHAR', 'VECTOR']);
assert.deepStrictEqual(O.SCALED, ['DATETIMEOFFSET', 'DECIMAL', 'DECIMALN', 'MONEY', 'NUMERIC', 'NUMERICN']); assert.deepStrictEqual(O.NULL_OFF, ['BIT', 'COUNTER', 'SERIAL']);
assert.deepStrictEqual(['TIMESTAMP/DATE', 'uniqueid', 'SERIAL', 'NOPE'].map(t => O.clean({ 'lg.dtype': t })['lg.dtype']), ['TIMESTAMP', 'UUID', 'SERIAL', 'CHAR'], 'a Default Datatype saved under an earlier name takes the new one; an unknown one the default');
assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'MONEY', 'lg.width': 19, 'lg.scale': 4 }), { t: 'MONEY(19,4)' }); assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'VECTOR', 'lg.width': 3 }), { t: 'VECTOR(3)' });
assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'DATETIMEOFFSET', 'lg.width': 9, 'lg.scale': 3 }), { t: 'DATETIMEOFFSET(3)' }, 'a scale-only type takes no width'); assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'DATETIMEOFFSET' }), { t: 'DATETIMEOFFSET' });
assert.deepStrictEqual(O.newAttr({ ...D, 'lg.dtype': 'COUNTER', 'lg.null': 'yes' }), { t: 'COUNTER', nn: true }, 'COUNTER forces Null = No');
console.log('options ok');
