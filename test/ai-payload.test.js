const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parse } = require('espree');
const { build, excludedRefs, REGISTER } = require('../ai-payload.js');
const rowdata = require('./fixtures/ai/rowdata.js');
const manifest = require('../package.json');
const fixtureDir = path.join(__dirname, 'fixtures/ai');
const open = name => JSON.parse(fs.readFileSync(path.join(fixtureDir, name), 'utf8'));
const marker = /ZZ_[\w.]+?_ZZ/g;
const full = () => open('full-feature.model');
const registerTestPolicy = { excludeLaw: false }; // keep the law marker in-scope; it still must not serialize
const expectedStructure = 'M.name e.n e.pn a.n a.pn e.ak.n e.idx.n r.vp r.vc domain.n glossary.term glossary.abbr diagram.n v.n v.pn'
  .split(' ').map(k => `ZZ_${k}_ZZ`).sort();
const markerSet = text => [...new Set(text.match(marker))].sort();

test('T-6 / K-NET-8: classified fixture sends no excluded names or reference artifacts', () => {
  const M = open('classified.model');
  const forbidden = /ZZ_X_[A-Z0-9_]+|ZZ_UDM_X_ZZ|conf_id|law_id|u[23]_id|"(?:xc|xr|xp|xl|ra|rb|rc|rd|sc1|sc2|xv|xvt1|xvc1|f1|f2|df1|bdo1|gx)"/i;
  for (const freeText of [false, true]) for (const item10 of [false, true]) {
    const { payload, aliasMap } = build(M, null, { freeText, item10 });
    const bytes = Buffer.from(payload, 'utf8');
    for (const name of [...M.e.slice(0, 4).map(e => e.n), ...[1, 2, 3, 4, 5].map(n => `ZZ_X_COL_${n}`)]) {
      assert.ok(!bytes.includes(Buffer.from(name, 'utf8')), name);
    }
    assert.doesNotMatch(payload, forbidden);
    const wire = JSON.parse(payload);
    assert.deepEqual(wire.e.map(e => aliasMap.get(e.id)), ['u1', 'u2', 'u3', 'pb']);
    for (const e of wire.e) assert.deepEqual(e.a.slice(0, 2).map(a => a.n), ['id', 'name']);
    for (const key of ['r', 'sc', 'views']) assert.deepEqual(wire[key], [], key);
    assert.deepEqual(wire.glossary, [{ term: 'ZZ_I_TERM' }]);
  }
});

test('T-7/7a: unclassified group and one-request override are local metadata', () => {
  const M = open('classified.model'), before = JSON.stringify(M);
  const first = build(M, null, { overrideIds: new Set(['xc', 'u1']) });
  assert.deepEqual(first.unclassified, { count: 3, entities: M.e.slice(4, 7).map(({ id, n: name }) => ({ id, name })) });
  assert.deepEqual([...first.overridden], ['xc']);
  assert.match(first.payload, /ZZ_X_CONFIDENTIAL/);
  assert.match(first.payload, /conf_id/);
  assert.match(first.payload, /ZZ_X_VIEW/);
  assert.equal(JSON.parse(first.payload).unclassified, undefined);
  const law = build(M, null, { overrideIds: new Set(['xl']) });
  assert.deepEqual([...law.overridden], ['xl']);
  assert.deepEqual(law.unclassified, first.unclassified);
  assert.match(law.payload, /ZZ_X_LAW/);
  for (const result of [first, law]) for (const key of ['unclassified', 'overridden']) assert.equal(JSON.parse(result.payload)[key], undefined);
  assert.ok(build(M, null, { excludeLaw: false }).unclassified.entities.some(e => e.id === 'xl'));
  const second = build(M);
  assert.deepEqual(second.unclassified, first.unclassified);
  assert.deepEqual([...second.overridden], []);
  assert.doesNotMatch(second.payload, /ZZ_X_CONFIDENTIAL|conf_id|ZZ_X_VIEW|ZZ_X_LAW/);
  assert.equal(JSON.stringify(M), before);
});

test('DR-6: law default, explicit exclusions and scope do not inherit overrides', () => {
  const M = open('classified.model');
  const refs = excludedRefs(M, new Set(['u1', 'u2', 'xl']), {
    excludeLaw: false, excludedIds: new Set(['u2']), overrideIds: new Set(['pb']),
  });
  assert.deepEqual([...refs.entities], ['xc', 'xr', 'xp', 'u2', 'u3', 'pb']);
  assert.deepEqual([...refs.overridden], []); // scope is a hard boundary
  M.e[3].sec.law = [];
  assert.ok(!excludedRefs(M).entities.has('xl'));
});

test('F20: exclude both entity name slots and only unshared column names (Unicode iu)', () => {
  const M = open('classified.model');
  M.e[0].pn = 'ID'; // entity names still count even if used by an included column
  M.e[0].a[1].pn = 'ſhared';
  M.e[4].a[1].pn = 'SHARED';
  M.e[0].a[2].pn = 'PhysicalSecret';
  M.e[1].a[1].pn = 'PhysicalSecret';
  const { names } = excludedRefs(M);
  for (const name of ['ID', 'ZZ_X_CONFIDENTIAL', 'ZZ_X_COL_1', 'PhysicalSecret', 'conf_id', 'law_id']) assert.ok(names.has(name), name);
  for (const name of ['id', 'name', 'ſhared', 'SHARED', 'ZZ_I_COL_1']) assert.ok(!names.has(name), name);
});

test('R15: closure reaches downstream FKs, views, submodels and non-wire references', () => {
  const M = open('classified.model'), [xc, xr, , xl, u1, u2, u3] = M.e;
  xc.lin = { rules: [{ r: 'exclusiveRule', v: 'ZZ_X_LIN' }] };
  u1.lin = { rules: [{ r: 'sharedRule', v: 'keep' }] };
  xc.lin.rules.push({ r: 'sharedRule', v: 'ZZ_X_SHARED_LIN_BINDING' });
  M.dmrules = [{ id: 'exclusiveRule' }, { id: 'sharedRule' }];
  const via = { id: 'via', n: 'ZZ_X_NEXT_FK', fk: { rel: 'keep', ref: u1.a[0].id, also: [{ rel: 'keep', ref: 'u1_conf_id' }] } };
  M.r.push({ id: 'keep', p: u1.id, c: u2.id });
  u2.a.push(via);
  u2.idx = [{ id: 'idx', n: 'ZZ_X_IDX', cols: [via.id] }];
  const view = (id, name, source, col, key = 'a') => ({ id, n: name, tb: [{ id: 't', e: source }], vc: [{ id: 'col', t: 't', [key]: col }] });
  M.views.unshift(view('next', 'ZZ_X_NEXT_VIEW', 'xv', 'xvc2', 'c'));
  M.views.push(view('viaView', 'ZZ_X_VIA_VIEW', u2.id, via.id), view('safe', 'SafeView', u3.id, 'u3_pk'));
  M.diagrams = [
    { id: 'clean', n: 'Clean', objs: [{ id: u2.id }] },
    { id: 'dirty', n: 'ZZ_X_DIAGRAM', objs: [{ id: xl.id }, { id: u2.id }] },
    { id: 'child', n: 'ZZ_X_CHILD_DIAGRAM', par: 'dirty', objs: [{ id: u2.id }] },
  ];
  const viaFlow = { id: 'viaFlow', tr: [{ in: [{ e: u2.id, a: via.id }] }] };
  M.dflows.push(viaFlow);
  const { withheld } = excludedRefs(M);
  for (const node of [xc.lin, ...xc.lin.rules, M.dmrules[0], ...M.r.slice(0, 4), ...M.sc, via, ...u2.idx,
    ...M.views.slice(0, 3), ...M.views[1].tb, ...M.views[1].vc, ...M.flows, ...M.dflows, ...M.dflows[0].tr,
    ...M.udm, ...M.bdo, ...M.diagrams.slice(1), M.glossary[0]]) assert.ok(withheld.has(node), node.id ?? node.r);
  for (const node of [u1.lin, M.dmrules[1], M.r[4], M.views[3], M.diagrams[0], M.glossary[1]]) assert.ok(!withheld.has(node), node.id);
  const payload = build(M).payload;
  assert.doesNotMatch(payload, /ZZ_X_/);
  assert.match(payload, /SafeView/);
  assert.match(payload, /Clean/);
  const scoped = build(M, new Set([u3.id, 'safe'])).payload;
  assert.match(scoped, /SafeView/);
  assert.doesNotMatch(scoped, /ZZ_X_|Clean/);
  // A glossary term safely shared by an included column survives.
  u3.a[0].gt = 'zz_x_term';
  assert.ok(!excludedRefs(M).withheld.has(M.glossary[0]));
  assert.ok(excludedRefs(M).withheld.has(xr));
});

test('R15: opaque views and dependent routines do not reveal their hidden source', () => {
  const M = open('classified.model');
  const raw = { id: 'raw', n: 'ZZ_X_RAW_VIEW', sql: 'SELECT * FROM ZZ_X_CONFIDENTIAL' };
  const trigger = { id: 'trig', kind: 'trigger', e: 'xc', sql: 'ZZ_X_TRIGGER' };
  const unrelated = { id: 'routine', kind: 'function', sql: 'SELECT 1' };
  const sourceOnly = { id: 'sourceOnly', n: 'ZZ_X_SOURCE_ONLY', tb: [{ id: 'src', e: 'xc' }] };
  M.views.push(raw, sourceOnly);
  M.procs = [trigger, unrelated];
  const { withheld } = excludedRefs(M);
  assert.ok(withheld.has(raw));
  assert.ok(withheld.has(sourceOnly));
  assert.ok(withheld.has(trigger));
  assert.ok(!withheld.has(unrelated));
  assert.doesNotMatch(build(M).payload, /ZZ_X_RAW_VIEW|ZZ_X_SOURCE_ONLY|ZZ_X_TRIGGER/);
});

test('ambiguous entity and column aliases fail closed before filtering', () => {
  for (const alter of [M => { M.e[1].id = M.e[0].id; }, M => { delete M.e[1].id; }, M => { M.e[1].a[0].id = M.e[0].a[0].id; }]) {
    const M = open('classified.model');
    alter(M);
    assert.throws(() => build(M), /missing or duplicate.*id/i);
  }
});

test('T-1: default payload is one string containing exactly the structural markers', () => {
  const M = full();
  M.e[0].sec.law = [];
  const { payload, sentText } = build(M);
  assert.equal(typeof payload, 'string');
  assert.deepEqual(markerSet(payload), expectedStructure);
  assert.deepEqual(sentText, new Set());
});

test('T-1: alias IDs and structural references resolve within each preview', () => {
  const M = full();
  M.sc[0].disc = M.e[0].a[1].id;
  M.views[0].tb = [{ id: 'raw_source', e: M.e[0].id, al: 'P' }];
  M.views[0].vc = [{ id: 'raw_column', t: 'raw_source', a: M.e[0].a[1].id, al: 'Label' }];
  const before = JSON.stringify(M), result = build(M, null, registerTestPolicy), wire = JSON.parse(result.payload);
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
  assert.doesNotMatch(build(M, null, registerTestPolicy).payload, /zz_new|ZZ_(?:nested|non_scalar|inherited)_ZZ/);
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
  assert.deepEqual(markerSet(build(M, null, { ...registerTestPolicy, freeText: true, item10: true }).payload), expectedStructure);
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

test('exclusive domains and case-folded entity/view schemas follow closure', () => {
  const M = { e: [{ id: 'a', n: 'A', sc: 'HIDDEN', sec: { cls: 'restricted' }, a: [{ id: 'x', dom: 'd' }, { id: 'y', dom: 'shared' }] },
    { id: 'b', n: 'B', sc: 'Shared', a: [{ id: 'z', dom: 'shared' }] }], r: [],
    views: [{ id: 'v', sc: 'VIEW', tb: [{ id: 't', e: 'a' }] }, { id: 'w', sc: 'SHARED', tb: [{ id: 'u', e: 'a' }] },
      { id: 'x', sc: 'SHAREDVIEW', tb: [{ id: 't', e: 'a' }] }, { id: 'y', sc: 'SharedView', tb: [{ id: 't', e: 'b' }] }],
    domains: ['d', 'D', 'shared', 'unused'].map(id => ({ id, n: id, t: 'TEXT', nn: true })),
    schemas: ['hidden', 'view', 'shared', 'sharedview', 'unused', ' hidden'].map(n => ({ n })) };
  for (const scope of [null, new Set(['b', 'v', 'w', 'x', 'y'])]) {
    if (scope) delete M.e[0].sec; // scoping alone also withholds exclusive definitions
    const wire = JSON.parse(build(M, scope).payload);
    assert.deepEqual(wire.domains.map(d => d.n), ['D', 'shared', 'unused']);
    assert.equal(wire.e[0].a[0].dom, wire.domains[1].id);
    assert.deepEqual(wire.schemas.map(s => s.n), ['shared', 'sharedview', 'unused', ' hidden']);
  }
});

test('partial complete subtype preserves safe identifying sibling and inherited PK', () => {
  const m = require('../model.js'), M = { v: 2, target: 'postgres', e: ['p', 'a', 'b'].map(id => ({ id, n: id, x: 0, y: 0,
    a: id === 'p' ? [{ id: 'pk', n: 'Id', t: 'INTEGER', pk: true }] : [] })), r: [] };
  m.addSubtypes(M, 'p', ['a', 'b'], { type: 'c' }); m.syncFks(M);
  assert.equal(m.validate(M), null);
  const baseline = JSON.parse(build(M).payload);
  assert.equal(baseline.r.length, 2);
  assert.ok(baseline.r.every(r => r.ident));
  assert.ok(baseline.e.every(e => e.a[0].pk));
  assert.equal(baseline.sc[0].type, 'c');
  M.e[1].sec = { cls: 'restricted' };
  const before = JSON.stringify(M), result = build(M), wire = JSON.parse(result.payload);
  assert.deepEqual(wire.e.map(e => result.aliasMap.get(e.id)), ['p', 'b']);
  assert.equal(wire.r.length, 1);
  assert.deepEqual(wire.sc, [{ id: 'S1', p: 'E1', type: 'i', mem: M.sc[0].mem }]);
  assert.equal(wire.r[0].sc, 'S1');
  assert.equal(result.aliasMap.get(wire.r[0].id), M.r[1].id);
  assert.ok(wire.e[1].a[0].pk);
  assert.deepEqual(wire.e[1].a[0].fk, { rel: 'R1', ref: 'E1.1' });
  assert.equal(JSON.stringify(M), before);
});
