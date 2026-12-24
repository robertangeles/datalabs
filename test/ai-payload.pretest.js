const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parse } = require('espree');
const { build, REGISTER } = require('../ai-payload.js');
const { validate } = require('../model.js');
const rowdata = require('./fixtures/ai/rowdata.js');
const manifest = require('../package.json');
const fixtureDir = path.join(__dirname, 'fixtures/ai');
const open = name => JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8'));
const marker = /ZZ_[\w.]+?_ZZ/g;
const full = () => open('full-feature.model');
const expectedStructure = 'M.name e.n e.pn a.n a.pn e.ak.n e.idx.n r.vp r.vc domain.n glossary.term glossary.abbr diagram.n v.n v.pn'
  .split(' ').map(k => `ZZ_${k}_ZZ`).sort();
const markerSet = text => [...new Set(text.match(marker))].sort();

test('T-1: default payload is one string containing exactly the structural markers', () => {
  const { payload, sentText } = build(full());
  assert.equal(typeof payload, 'string');
  assert.deepEqual(markerSet(payload), expectedStructure);
  assert.deepEqual(sentText, new Set());
});

test('T-1: alias IDs and structural references resolve within each preview', () => {
  const M = full();
  M.sc[0].disc = M.e[0].a[1].id;
  Object.assign(M.e[0], { lo: true, po: false });
  Object.assign(M.r[0], { lo: true, po: false });
  Object.assign(M.views[0], { lo: false, po: true });
  M.views[0].tb = [{ id: 'raw_source', e: M.e[0].id, al: 'ZZ_source_alias_ZZ' }];
  M.views[0].vc = [{ id: 'raw_column', t: 'raw_source', a: M.e[0].a[1].id, al: 'Label' }];
  assert.equal(validate(M), null);
  const before = JSON.stringify(M), result = build(M), wire = JSON.parse(result.payload);
  assert.deepEqual(wire.e[0].a.map(a => a.id), ['E1.1', 'E1.2', 'E1.3']);
  assert.deepEqual(wire.e[0].a[0], { id: 'E1.1', n: 'id', t: 'INTEGER', pk: true, nn: true });
  assert.deepEqual(wire.e[1].a[1].fk, { rel: 'R1', ref: 'E1.1' });
  assert.deepEqual(wire.e[0].ak[0].cols, ['E1.2']);
  assert.deepEqual(wire.e[0].idx[0].cols, ['E1.2']);
  assert.equal(wire.e[0].a[1].dom, wire.domains[0].id);
  assert.deepEqual([wire.r[0].id, wire.r[0].p, wire.r[0].c], ['R1', 'E1', 'E2']);
  assert.equal(wire.r[1].sc, wire.sc[0].id);
  assert.equal(wire.sc[0].disc, 'E1.2');
  assert.deepEqual(wire.views[0].tb, [{ id: 'V1.T1', e: 'E1' }]);
  assert.deepEqual(wire.views[0].vc, [{ id: 'V1.1', al: 'Label', t: 'V1.T1', a: 'E1.2' }]);
  assert.deepEqual([wire.e[0].lo, wire.e[0].po], [true, false]);
  for (const obj of [wire.r[0], wire.views[0]]) for (const key of ['lo', 'po']) assert.ok(!Object.hasOwn(obj, key));
  for (const id of ['e_par', 'e_par_pk', 'r1', 'sc1', 'dom1', 'raw_source', 'raw_column']) assert.ok(!result.payload.includes(`"${id}"`), id);
  assert.equal(result.aliasMap.get('E1'), M.e[0].id);
  assert.equal(result.aliasMap.get('E1.3'), M.e[0].a[2].id);
  assert.equal(result.aliasMap.get('R1'), M.r[0].id);
  const scoped = build(M, new Set([M.e[1].id]));
  assert.equal(scoped.aliasMap.get('E1'), M.e[1].id);
  assert.deepEqual(JSON.parse(scoped.payload).r, []);
  assert.deepEqual(JSON.parse(scoped.payload).views, []);
  assert.equal(result.aliasMap.get('E1'), M.e[0].id);
  assert.equal(JSON.stringify(M), before);
});

test('T-2: unknown keys, inherited fields and objects in scalar slots are not copied', () => {
  const M = full();
  M.e[0].a[1].pt.zz_new = 'ZZ_nested_ZZ';
  M.e[0].a[1].t = { rows: 'ZZ_non_scalar_ZZ' };
  Object.setPrototypeOf(M.e[1], { pn: 'ZZ_inherited_ZZ' });
  assert.doesNotMatch(build(M).payload, /zz_new|ZZ_(?:nested|non_scalar|inherited)_ZZ/);
});

test('missing model structure or an unrecognised scope fails closed', () => {
  assert.throws(() => build(null), TypeError);
  assert.throws(() => build({ e: [] }), TypeError);
  assert.throws(() => build(full(), { has: () => true }), TypeError);
  assert.deepEqual(JSON.parse(build({ e: [], r: [] }).payload), { e: [], r: [] });
});

function unregistered(data, kind, at = 'M', requiredClass) {
  if (kind === '*' || !data || typeof data !== 'object') return [];
  if (Array.isArray(data)) return data.flatMap(v => unregistered(v, kind.replace(/\[\]$/, ''), at + '[]', requiredClass));
  return Object.entries(data).flatMap(([key, v]) => {
    const loc = `${at}.${key}`, field = REGISTER[kind]?.[key];
    const valid = field && (requiredClass ? field.cls === requiredClass && field.shape !== '*' : /^[STICPGX]$/.test(field.cls));
    return valid ? unregistered(v, field.shape, loc, requiredClass) : [loc];
  });
}

test('T-3: model files and shared model factories have no unregistered fields', () => {
  const models = fs.readdirSync(__dirname, { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && /\.(model|erm|json)$/.test(f.name))
    .map(f => [f.name, JSON.parse(fs.readFileSync(path.join(f.parentPath, f.name), 'utf8'))])
    .filter(([, M]) => Array.isArray(M?.e) && Array.isArray(M?.r));
  assert.ok(models.some(([name]) => name === 'full-feature.model'));
  for (const { name, M } of require('./physical-corpus.js').seeded()) models.push([name, M]); // includes sample and imported retail example
  models.push(['rowdata', rowdata.model()], ['bigModel', require('./bigmodel.js').bigModel()]);
  for (const [name, M] of models) {
    const missing = new Set(unregistered(M, 'M'));
    if (name === 'full-feature.model') for (const loc of ['M.zz_new', 'M.e[].zz_new', 'M.e[].a[].zz_new', 'M.r[].zz_new']) {
      assert.ok(missing.delete(loc), `${loc} must stay unknown`);
    }
    assert.deepEqual([...missing].sort(), [], name);
  }
});

test('T-3: populated dictionary declarations and bindings are registered but do not change the payload', () => {
  const M = full(), original = build(M);
  const id = key => `ZZ_dict_${key}_ZZ`;
  const binding = key => [{ id: id(key), v: id(`${key}_value`) }];
  const comments = key => [{ t: id(`${key}_comment`), u: id(`${key}_author`), d: '2042-01-02' }, id(`${key}_legacy`)];
  const defaults = { id: id('default'), n: id('default_name'), x: "'ZZ_default_expr_ZZ'", d: id('description'),
    ab: binding('property'), cmt: comments('default') };
  Object.assign(M, {
    defaults: [defaults], rules: [{ id: id('rule'), n: id('rule_name'), x: "@var <> 'ZZ_rule_expr_ZZ'" }],
    refvals: [
      { id: id('values'), n: id('values_name'), k: 'list', not: true, items: [{ v: id('allowed'), d: id('item_description') }],
        d: id('list_description'), ab: binding('property'), cmt: comments('list') },
      { id: id('range'), n: id('range_name'), k: 'range', min: '10', max: '20' },
    ],
    udts: [{ id: id('type'), n: id('type_name'), t: 'INTEGER', df: defaults.id, ru: id('rule') }],
    nsts: [{ id: id('naming'), n: id('naming_name') }],
    atypes: [{ id: id('property_type'), n: id('property_type_name'), use: ['attribute'] }],
    atts: [{ id: id('property'), ty: id('property_type'), n: id('property_name'), vt: 'text' }],
    sectypes: [{ id: id('security_type'), n: id('security_type_name') }],
    secprops: [{ id: id('security'), ty: id('security_type'), n: id('security_name'), vt: 'text' }],
  });
  for (const obj of [M.e[0], M.e[0].a[1], M.domains[0]]) Object.assign(obj, {
    df: defaults.id, ru: id('rule'), rv: id('values'), udt: id('type'), rt: "@var <> 'ZZ_inline_rule_ZZ'",
    frz: true, nt: id('naming'), ab: binding('property'), sv: binding('security'),
  });
  assert.equal(validate(M), null);
  assert.deepEqual(unregistered({ refvals: M.refvals }, 'M', 'M', 'X'), []);
  const unknown = ['M.zz_new', 'M.e[].zz_new', 'M.e[].a[].zz_new', 'M.r[].zz_new'];
  assert.deepEqual([...new Set(unregistered(M, 'M'))].sort(), unknown.sort());
  for (const freeText of [false, true]) for (const item10 of [false, true]) {
    const { payload, sentText, aliasMap } = build(M, null, { freeText, item10 });
    assert.equal(payload, original.payload);
    assert.deepEqual(sentText, new Set());
    assert.deepEqual(aliasMap, original.aliasMap);
  }
});

test('register classifies text, controls and view references by path', () => {
  const expect = (kind, cls, keys) => {
    for (const key of keys.split(' ')) assert.equal(REGISTER[kind]?.[key]?.cls, cls, `${kind}.${key}`);
  };
  const children = (kind, key) => REGISTER[kind][key].shape.replace(/\[\]$/, '');
  for (const [kind, keys] of Object.entries({ M: 'desc udm bdo', E: 'bn note', R: 'd', S: 'd note',
    D: 'd', V: 'note', Glossary: 'def syn cat', Usage: 'd nt', Business: 'd' })) expect(kind, 'I', keys);
  assert.ok(!Object.values(REGISTER).some(kind => Object.values(kind).some(field => field.cls === 'T')));
  for (const kind of ['E', 'A', 'D']) {
    expect(kind, 'X', 'df ru rv udt rt');
    expect(kind, 'G', 'frz nt ab sv');
    for (const key of ['ab', 'sv']) expect(children(kind, key), 'G', 'id v');
  }
  expect('M', 'X', 'defaults udts');
  const defaults = children('M', 'defaults');
  expect(defaults, 'X', 'id n x d ab cmt');
  expect(children(defaults, 'ab'), 'X', 'id v');
  expect(children(defaults, 'cmt'), 'X', 't u d');
  expect(children('M', 'udts'), 'X', 'df ru');
  expect('E', 'S', 'lo po');
  for (const kind of ['R', 'V']) expect(kind, 'X', 'lo po');
  expect('Source', 'X', 'al');
  expect('ViewColumn', 'S', 'al');
});

test('T-4: all requested switches still withhold personal, governance and excluded fields', () => {
  const M = full();
  M.e[0].kind = 'ZZ_e.kind_ZZ';
  for (const [field, cls] of [['M.au', 'P'], ['E.gr', 'P'], ['A.steward', 'P'], ['Comment.u', 'P'], ['E.sec', 'G'], ['M.attach', 'G'], ['System.conn', 'X'], ['System.tables', 'X']]) {
    const [kind, key] = field.split('.');
    assert.equal(REGISTER[kind]?.[key]?.cls, cls, field);
  }
  const original = build(M).payload;
  for (const freeText of [false, true]) for (const item10 of [false, true]) {
    const { payload, sentText } = build(M, null, { freeText, item10 });
    assert.equal(payload, original);
    assert.deepEqual(markerSet(payload), expectedStructure);
    assert.deepEqual(sentText, new Set());
  }
});

test('T-5 / K-NET-9: the packaged builder is import-free and cannot reach the fake driver', () => {
  assert.ok(manifest.build.files.includes('ai-payload.js'));
  assert.equal(manifest.scripts.pretest, 'node --test "test/*.pretest.js"');
  assert.ok(path.matchesGlob(`test/${path.basename(__filename)}`, 'test/*.pretest.js'));
  const ast = parse(fs.readFileSync(require.resolve('../ai-payload.js'), 'utf8'), { ecmaVersion: 'latest', sourceType: 'commonjs' });
  function visit(node) {
    if (!node?.type) return;
    assert.notEqual(node.type, 'ImportExpression');
    if (node.type === 'Identifier') assert.doesNotMatch(node.name, /^(require|process|fetch|XMLHttpRequest|WebSocket|eval|Function|globalThis)$/);
    if (typeof node.value === 'string') assert.doesNotMatch(node.value, /^db:/);
    for (const v of Object.values(node)) if (Array.isArray(v)) v.forEach(visit); else visit(v);
  }
  visit(ast);
  const spy = rowdata.createRowDataDriver(), M = rowdata.model();
  M.rows = rowdata.ROWS;
  M.e[0].rows = rowdata.ROWS;
  for (const freeText of [true, false]) for (const item10 of [true, false]) {
    assert.doesNotMatch(build(M, null, { freeText, item10 }).payload, /ROW_ZZ_/);
  }
  assert.equal(spy.calls.length, 0);
});
