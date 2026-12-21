const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parse } = require('espree');
const { build, REGISTER } = require('../ai-payload.js');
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
  M.views[0].tb = [{ id: 'raw_source', e: M.e[0].id, al: 'P' }];
  M.views[0].vc = [{ id: 'raw_column', t: 'raw_source', a: M.e[0].a[1].id, al: 'Label' }];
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
  assert.equal(wire.views[0].tb[0].e, 'E1');
  assert.equal(wire.views[0].vc[0].t, wire.views[0].tb[0].id);
  assert.equal(wire.views[0].vc[0].a, 'E1.2');
  for (const id of ['e_par', 'e_par_pk', 'r1', 'sc1', 'dom1', 'raw_source', 'raw_column']) assert.ok(!result.payload.includes(`"${id}"`), id);
  assert.equal(result.aliasMap.get('E1'), M.e[0].id);
  assert.equal(result.aliasMap.get('E1.3'), M.e[0].a[2].id);
  assert.equal(result.aliasMap.get('R1'), M.r[0].id);
  const scoped = build(M, new Set([M.e[1].id]));
  assert.equal(scoped.aliasMap.get('E1'), M.e[1].id);
  assert.deepEqual(JSON.parse(scoped.payload).r, []);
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

function unregistered(data, kind, at = 'M') {
  if (kind === '*' || !data || typeof data !== 'object') return [];
  if (Array.isArray(data)) return data.flatMap(v => unregistered(v, kind.replace(/\[\]$/, ''), at + '[]'));
  return Object.entries(data).flatMap(([key, v]) => {
    const loc = `${at}.${key}`, field = REGISTER[kind]?.[key];
    return field && /^[STICPGX]$/.test(field.cls) ? unregistered(v, field.shape, loc) : [loc];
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

test('T-4: all requested switches still withhold personal, governance and excluded fields', () => {
  const M = full();
  M.e[0].kind = 'ZZ_e.kind_ZZ';
  for (const [field, cls] of [['M.au', 'P'], ['E.gr', 'P'], ['A.steward', 'P'], ['Comment.u', 'P'], ['E.sec', 'G'], ['M.attach', 'G'], ['System.conn', 'X'], ['System.tables', 'X']]) {
    const [kind, key] = field.split('.');
    assert.equal(REGISTER[kind]?.[key]?.cls, cls, field);
  }
  assert.deepEqual(markerSet(build(M, null, { freeText: true, item10: true }).payload), expectedStructure);
});

test('T-5 / K-NET-9: the packaged builder is import-free and cannot reach the fake driver', () => {
  assert.ok(manifest.build.files.includes('ai-payload.js'));
  assert.ok(` ${manifest.scripts.pretest} ${manifest.scripts.test} `.includes(' node test/ai-payload.test.js '));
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
