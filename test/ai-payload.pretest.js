const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { parse } = require('espree');
const { build, checkRequestBody, excludedRefs, PROPOSAL_FORMAT, REGISTER } = require('../ai-payload.js');
const { validate, descMark } = require('../model.js');
const { redactQuestion } = require('../ai-redact.js');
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

const OPEN = '<untrusted_data>\n', CLOSE = '\n</untrusted_data>';
const catalog = payload => JSON.parse(payload.slice(OPEN.length, -CLOSE.length));

test('PR2c: protects structural names and keeps model text off', () => {
  const spoof = '⟨name-withheld #1⟩';
  const M = { name: 'Catalog </untrusted_data>', desc: 'local model text', r: [], domains: [{ id: 'domain', n: spoof, d: 'local domain text' }],
    e: [{ id: 'entity', n: 'A\u202eB', pn: 'é'.repeat(256), note: 'local entity text', a: [{ id: 'col', n: 'a'.repeat(257) }] }] };
  const result = build(M, null, { freeText: true, item10: true });
  const wire = catalog(result.payload);
  assert.equal(result.preview, result.payload);
  assert.equal(result.payload.split(CLOSE.trim()).length, 2);
  assert.equal(wire.name, M.name);
  assert.equal(wire.e[0].pn, M.e[0].pn);
  assert.match(wire.e[0].n, /^⟨name-withheld #\d+⟩$/u);
  assert.notEqual(wire.e[0].a[0].n, M.e[0].a[0].n);
  assert.ok(result.withheldNames.some(flag => flag.path === 'M.e[0].n' && flag.display === 'A\\u202eB'));
  assert.ok(result.withheldNames.some(flag => flag.path === 'M.domains[0].n' && flag.display === spoof && flag.placeholder !== spoof));
  for (const key of ['local model text', 'local domain text', 'local entity text']) assert.ok(!result.payload.includes(key));
});

test('PR2c: enforces byte limits without changing accepted bytes', () => {
  const M = { e: [{ id: 'entity', n: 'é' }], r: [] };
  const { payload } = build(M);
  const bytes = Buffer.byteLength(payload);
  assert.throws(() => build(M, null, { maxBytes: bytes - 1 }), { code: 'PAYLOAD_TOO_LARGE', bytes });
  assert.equal(build(M, null, { maxBytes: bytes }).payload, payload);
  const body = JSON.stringify({ messages: [payload, 'éé'] });
  assert.throws(() => checkRequestBody(body, new Set(), Buffer.byteLength(body) - 1), { code: 'PAYLOAD_TOO_LARGE' });
  assert.equal(checkRequestBody(body, new Set(), Buffer.byteLength(body)).preview, body);
  assert.throws(() => checkRequestBody(JSON.stringify({ question: 'é'.repeat(300_000) }), new Set()), { code: 'PAYLOAD_TOO_LARGE', maxBytes: 600_000 });
});

test('only the exact top-level proposal schema is fixed request metadata', () => {
  const response_format = structuredClone(PROPOSAL_FORMAT), denied = new Set(['array']);
  const check = body => checkRequestBody(JSON.stringify(body), denied);
  assert.ok(check({ response_format }));
  assert.throws(() => check({ extra: { response_format } }), { code: 'EXCLUDED_NAME' });
  response_format.json_schema.name = 'custom';
  assert.throws(() => check({ response_format }), { code: 'EXCLUDED_NAME' });
});

test('PR2c: refuses excluded names in structure and final JSON, including escaped catalog text', () => {
  const M = open('classified.model');
  M.e[0].pn = 'A"B';
  const { payload, deniedNames } = build(M);
  const refused = { code: 'EXCLUDED_NAME' };
  const body = content => JSON.stringify({ messages: [{ role: 'user', content: payload }, { role: 'assistant', content }] });
  assert.equal(checkRequestBody(body('ZZ_X_COL_10 and id'), deniedNames).payload, body('ZZ_X_COL_10 and id'));
  for (const unsafe of [body('quoted [zz_x_col_1]'), body('previous A"B'), body(`${OPEN}{"n":"A\\"B"}${CLOSE}`),
    '{"question":"show \\u005aZ_X_COL_1"}', '{"\\u005aZ_X_COL_1":true}']) assert.throws(() => checkRequestBody(unsafe, deniedNames), refused);
  assert.throws(() => checkRequestBody('not JSON', deniedNames), TypeError);
  const arrayBody = '{"messages":["safe"]}';
  assert.equal(checkRequestBody(arrayBody, new Set(['0'])).payload, arrayBody);
  assert.throws(() => checkRequestBody('{"0":"safe"}', new Set(['0'])), refused);
  M.e[4].pn = 'ZZ_X_CONFIDENTIAL';
  assert.throws(() => build(M), refused);
});

test('name guard: invisible characters are withheld from structure', () => {
  for (const [ch, shown] of [['\u00ad', '\\u00ad'], ['\u180e', '\\u180e'], ['\u2061', '\\u2061'], ['\u2064', '\\u2064'], ['\ufe0f', '\\ufe0f'], ['\u{e0041}', '\\u{e0041}']]) {
    const { payload, withheldNames } = build({ e: [{ id: 'entity', n: `Pay${ch}roll` }], r: [] });
    assert.equal(withheldNames[0]?.display, `Pay${shown}roll`);
    assert.ok(!payload.includes(ch) && !payload.includes('roll'), shown);
  }
  assert.equal(catalog(build({ e: [{ id: 'entity', n: 'Año 数据' }], r: [] }).payload).e[0].n, 'Año 数据');
});

test('name guard: final body refuses nested JSON, other Unicode forms, split names and duplicate keys', () => {
  const denied = new Set(['Café_Secret', 'A"B', 'Pay\u200broll']), refused = { code: 'EXCLUDED_NAME' };
  const body = content => JSON.stringify({ messages: [{ role: 'user', content }] });
  const escaped = '{"q":"\\u0043af\\u00e9_Secret"}';
  let deep = 'Café_Secret "';
  for (let i = 0; i < 12; i++) deep = JSON.stringify(deep);
  for (const [why, unsafe] of Object.entries({
    nested: body(escaped), 'nested twice': body(JSON.stringify({ args: escaped })), 'cut off': body(escaped.slice(0, -2)),
    quoted: body(JSON.stringify({ args: JSON.stringify({ q: 'A"B' }) })),
    NFD: body('show Café_Secret'.normalize('NFD')), fullwidth: body('Café_Secret'.replace('S', 'Ｓ')),
    'zero-width': body('Café_\u200bSec\u2061ret'), 'soft hyphen escaped twice': body('{"q":"Caf\\u00e9_Sec\\u00adret"}'),
    'invisible in the excluded name': body('Payroll'), 'duplicate key': '{"q":"\\u0043afé_Secret","q":"safe"}',
    'nested duplicate key': body('{"q":"\\u0043afé_Secret","q":"safe"}'), 'too deep to check': body(deep),
  })) assert.throws(() => checkRequestBody(unsafe, denied), refused, why);
  for (const safe of ['Café_Secrets', 'C:\\temp\\new "quoted" \\d+', '{"q":"caf\\u00e9"}', '', '👩‍💻']) {
    assert.equal(checkRequestBody(body(safe), denied).payload, body(safe));
  }
  // A name made only of invisible characters must not match everything.
  assert.equal(checkRequestBody(body('safe'), new Set(['\u200b'])).payload, body('safe'));
});

test('name guard: excluded view, schema and domain names are denied unless a kept object sends them', () => {
  const M = { e: [{ id: 'x', n: 'Hidden', sc: 'secret_schema', sec: { cls: 'restricted' }, a: [{ id: 'x1', dom: 'd1' }, { id: 'x2', dom: 'd2' }] },
    { id: 'k', n: 'Kept', sc: 'dbo', a: [{ id: 'k1', n: 'email' }] }, { id: 'y', n: 'Other', sc: 'DBO', sec: { cls: 'restricted' } }], r: [],
  views: [{ id: 'v', n: 'SecretView', pn: 'secret_v', sc: 'view_schema', tb: [{ id: 't', e: 'x' }] }],
  domains: [{ id: 'd1', n: 'SecretDomain' }, { id: 'd2', n: 'Email' }], schemas: [{ n: 'Secret_Schema' }] };
  const { deniedNames, payload } = build(M);
  assert.deepEqual([...deniedNames].sort(), ['Hidden', 'Other', 'SecretDomain', 'SecretView', 'Secret_Schema', 'secret_schema', 'secret_v', 'view_schema']);
  for (const name of deniedNames) {
    assert.ok(!payload.includes(name), name);
    assert.throws(() => checkRequestBody(JSON.stringify({ q: `about ${name}` }), deniedNames), { code: 'EXCLUDED_NAME' }, name);
  }
  assert.ok(checkRequestBody(JSON.stringify({ q: 'dbo email', payload }), deniedNames));
  M.e[1].n = 'SecretDomain';
  assert.throws(() => build(M), { code: 'EXCLUDED_NAME' });
});

test('name guard: aliases of withheld view columns are denied unless a kept column or alias sends them', () => {
  const view = (id, e, als) => ({ id, n: `View_${id}`, tb: [{ id: 't', e }], vc: als.map((al, i) => ({ id: `c${i}`, al, t: 't', a: `${e}1` })) });
  const M = { e: [{ id: 'h', n: 'HiddenEntity', sec: { cls: 'restricted' }, a: [{ id: 'h1', n: 'hidden_col' }] },
    { id: 'k', n: 'Kept', a: [{ id: 'k1', n: 'kept_col' }] }], r: [],
  views: [view('hv', 'h', ['exec_bonus', 'KEPT_COL', 'shared_alias']), view('kv', 'k', ['shared_alias'])] };
  const { deniedNames, payload } = build(M);
  assert.deepEqual([...deniedNames].sort(), ['HiddenEntity', 'View_hv', 'exec_bonus', 'hidden_col']);
  assert.equal(catalog(payload).views[0].vc[0].al, 'shared_alias');
  assert.throws(() => checkRequestBody(JSON.stringify({ q: 'explain exec_bonus' }), deniedNames), { code: 'EXCLUDED_NAME' });
  for (const q of ['kept_col', 'shared_alias']) assert.ok(checkRequestBody(JSON.stringify({ q }), deniedNames));
});

test('name guard: long combining-mark runs are refused before normalizing', () => {
  const names = new Set(['Secret']), body = q => JSON.stringify({ q });
  const attack = '\u0301\u0316'.repeat(140_000), escaped = '\\u0301\\u0316'.repeat(40_000);
  const start = performance.now();
  for (const text of [body(`a${attack}`), `{"q":"a${escaped}"}`, body(`a${'\uff9e\u0316\u0301'.repeat(60_000)}`), body(`a${'\u0301\u200b\u0316'.repeat(60_000)}`)]) {
    assert.throws(() => checkRequestBody(text, names), { code: 'COMBINING_MARKS' });
  }
  assert.ok(performance.now() - start < 5_000); // unguarded, the first body alone takes far longer
  assert.ok(checkRequestBody(body(`a${'\u0301'.repeat(30)} ก็ नि`), names));
  assert.throws(() => checkRequestBody(body(`a${'\u0301'.repeat(30)} Secret`), names), { code: 'EXCLUDED_NAME' });
});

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
    const wire = catalog(payload);
    assert.deepEqual(wire.e.map(e => aliasMap.get(e.id)), ['u1', 'u2', 'u3', 'pb']);
    assert.deepEqual(wire.e.slice(0, 3).map(e => e.a.map(a => a.n)), [1, 2, 3].map(i => ['id', 'name', `ZZ_I_COL_${i}`]));
    assert.ok(wire.e.slice(0, 3).every(e => e.a[0].pk === true));
    const inheritedKey = M.e.find(e => e.id === 'pb').a.find(a => a.pk);
    assert.deepEqual([inheritedKey.fk.rel, inheritedKey.fk.ref, [...aliasMap.values()].includes(inheritedKey.id)], ['rd', 'xl_pk', false]);
    assert.deepEqual(wire.e[3].a.map(a => a.n), ['name', 'ZZ_I_COL_4']);
    for (const key of ['r', 'sc', 'views']) assert.deepEqual(wire[key], [], key);
    assert.deepEqual(wire.glossary, [{ term: 'ZZ_I_TERM' }]);
  }
});

test('T-7/7a: unclassified group and one-request override are local metadata', () => {
  const M = open('classified.model'), before = JSON.stringify(M);
  const excludedIds = new Set(['u1', 'xc', 'xr', 'xp', 'xl']);
  const first = build(M, null, { excludedIds, overrideIds: new Set([...excludedIds, 'u2', 'absent']) });
  assert.deepEqual(first.unclassified, { count: 2, entities: M.e.slice(5, 7).map(({ id, n: name }) => ({ id, name })) });
  assert.deepEqual([...first.overridden], ['u1']);
  assert.match(first.payload, /ZZ_I_COL_1/);
  assert.doesNotMatch(first.payload, /ZZ_X_|conf_id/);
  for (const key of ['unclassified', 'overridden']) assert.equal(catalog(first.payload)[key], undefined);
  assert.ok(build(M, null, { excludeLaw: false }).unclassified.entities.some(e => e.id === 'xl'));
  const second = build(M, null, { excludedIds });
  assert.deepEqual(second.unclassified, first.unclassified);
  assert.deepEqual([...second.overridden], []);
  assert.doesNotMatch(second.payload, /ZZ_X_|conf_id|ZZ_I_COL_1/);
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
  M.e.find(e => e.id === 'pb').a.find(a => a.pk).pn = 'law_id'; // distinct name on the inherited key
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
  Object.assign(M.e[0], { lo: true, po: false });
  Object.assign(M.r[0], { lo: true, po: false });
  Object.assign(M.views[0], { lo: false, po: true });
  M.views[0].tb = [{ id: 'raw_source', e: M.e[0].id, al: 'ZZ_source_alias_ZZ' }];
  M.views[0].vc = [{ id: 'raw_column', t: 'raw_source', a: M.e[0].a[1].id, al: 'Label' }];
  assert.equal(validate(M), null);
  const before = JSON.stringify(M), result = build(M, null, registerTestPolicy), wire = catalog(result.payload);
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
  assert.deepEqual(catalog(scoped.payload).r, []);
  assert.deepEqual(catalog(scoped.payload).views, []);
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
  assert.deepEqual(catalog(build({ e: [], r: [] }).payload), { e: [], r: [] });
});

function unregistered(data, kind, at = 'M', requiredClass, register = REGISTER) {
  if (kind === '*' || !data || typeof data !== 'object') return [];
  if (Array.isArray(data)) return data.flatMap(v => unregistered(v, kind.replace(/\[\]$/, ''), at + '[]', requiredClass, register));
  return Object.entries(data).flatMap(([key, v]) => {
    const loc = `${at}.${key}`, field = register[kind]?.[key];
    const valid = field && (requiredClass ? field.cls === requiredClass && field.shape !== '*' : /^[STICPGX]$/.test(field.cls));
    return valid ? unregistered(v, field.shape, loc, requiredClass, register) : [loc];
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
  const M = full(), entity = M.e[0], attr = entity.a[1], domain = M.domains[0];
  for (const obj of [M, entity, attr, M.r[0]]) delete obj.zz_new;
  delete entity.sec.law; // Exercise the eligible domain reference under default exclusions.
  const original = build(M);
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
    udts: [{ id: id('type'), n: id('type_name'), t: 'NUMERIC(17, 4)', df: defaults.id, ru: id('rule') }],
    nsts: [{ id: id('naming'), n: id('naming_name') }],
    atypes: [{ id: id('property_type'), n: id('property_type_name'), use: ['attribute'] }],
    atts: [{ id: id('property'), ty: id('property_type'), n: id('property_name'), vt: 'text' }],
    sectypes: [{ id: id('security_type'), n: id('security_type_name') }],
    secprops: [{ id: id('security'), ty: id('security_type'), n: id('security_name'), vt: 'text' }],
  });
  for (const obj of [entity, attr, domain]) Object.assign(obj, {
    df: defaults.id, ru: id('rule'), rv: id('values'), udt: id('type'), rt: "@var <> 'ZZ_inline_rule_ZZ'",
    frz: true, nt: id('naming'), ab: binding('property'), sv: binding('security'),
  });
  assert.equal(validate(M), null);
  assert.deepEqual(unregistered({ refvals: M.refvals }, 'M', 'M', 'X'), []);
  const checkCoverage = (register = REGISTER) => assert.deepEqual([...new Set(unregistered(M, 'M', 'M', undefined, register))].sort(), []);
  checkCoverage();
  for (const [kind, key, missing] of [
    ['GovernanceBinding', 'v', ['M.domains[].ab[].v', 'M.domains[].sv[].v', 'M.e[].a[].ab[].v', 'M.e[].a[].sv[].v', 'M.e[].ab[].v', 'M.e[].sv[].v']],
    ['DictionaryBinding', 'v', ['M.defaults[].ab[].v', 'M.refvals[].ab[].v']],
    ['DictionaryComment', 't', ['M.defaults[].cmt[].t', 'M.refvals[].cmt[].t']],
    ['DictionaryExpression', 'x', ['M.defaults[].x', 'M.rules[].x']],
  ]) {
    const { [key]: omitted, ...rest } = REGISTER[kind];
    assert.ok(omitted, `${kind}.${key}`);
    assert.throws(() => checkCoverage({ ...REGISTER, [kind]: rest }), { code: 'ERR_ASSERTION', actual: missing, expected: [] });
  }
  for (const freeText of [false, true]) for (const item10 of [false, true]) {
    const { payload, sentText, aliasMap } = build(M, null, { freeText, item10 });
    const wire = catalog(payload), wireDomain = wire.domains.find(d => d.n === domain.n);
    const wireAttr = wire.e.find(e => e.n === entity.n)?.a.find(a => a.n === attr.n);
    assert.ok(wireDomain?.id);
    assert.equal(wireAttr?.dom, wireDomain.id);
    assert.equal(wireAttr.t, attr.t);
    assert.doesNotMatch(payload, /ZZ_dict_|ZZ_default_expr_ZZ|ZZ_rule_expr_ZZ|ZZ_inline_rule_ZZ|NUMERIC\(17, 4\)/);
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
  const original = build(M, null, registerTestPolicy).payload;
  for (const freeText of [false, true]) for (const item10 of [false, true]) {
    const { payload, sentText } = build(M, null, { ...registerTestPolicy, freeText, item10 });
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

test('exclusive domains and case-folded entity/view schemas follow closure', () => {
  const M = { e: [{ id: 'a', n: 'HiddenEntity', sc: 'HIDDEN', sec: { cls: 'restricted' }, a: [{ id: 'x', dom: 'd' }, { id: 'y', dom: 'shared' }] },
    { id: 'b', n: 'B', sc: 'Shared', a: [{ id: 'z', dom: 'shared' }] }], r: [],
    views: [{ id: 'v', sc: 'VIEW', tb: [{ id: 't', e: 'a' }] }, { id: 'w', sc: 'SHARED', tb: [{ id: 'u', e: 'a' }] },
      { id: 'x', sc: 'SHAREDVIEW', tb: [{ id: 't', e: 'a' }] }, { id: 'y', sc: 'SharedView', tb: [{ id: 't', e: 'b' }] }],
    domains: ['d', 'D', 'shared', 'unused'].map(id => ({ id, n: id, t: 'TEXT', nn: true })),
    schemas: ['hidden', 'view', 'shared', 'sharedview', 'unused'].map(n => ({ n })) };
  for (const scope of [null, new Set(['b', 'v', 'w', 'x', 'y'])]) {
    if (scope) delete M.e[0].sec; // scoping alone also withholds exclusive definitions
    const wire = catalog(build(M, scope).payload);
    assert.deepEqual(wire.domains.map(d => d.n), ['D', 'shared', 'unused']);
    assert.equal(wire.e[0].a[0].dom, wire.domains[1].id);
    assert.deepEqual(wire.schemas.map(s => s.n), ['shared', 'sharedview', 'unused']);
  }
  // Schema keys are not trimmed, so this one is kept; its text still spells the denied name.
  M.schemas.push({ n: ' hidden' });
  assert.ok(!excludedRefs(M, new Set(['b'])).withheld.has(M.schemas.at(-1)));
  assert.throws(() => build(M, new Set(['b'])), { code: 'EXCLUDED_NAME' });
});

test('partial complete subtype preserves safe identifying sibling and inherited PK', () => {
  const m = require('../model.js'), M = { v: 2, target: 'postgres', e: ['p', 'a', 'b'].map(id => ({ id, n: `Entity_${id}`, x: 0, y: 0,
    a: id === 'p' ? [{ id: 'pk', n: 'Id', t: 'INTEGER', pk: true }] : [] })), r: [] };
  m.addSubtypes(M, 'p', ['a', 'b'], { type: 'c' }); m.syncFks(M);
  assert.equal(m.validate(M), null);
  const baseline = catalog(build(M).payload);
  assert.equal(baseline.r.length, 2);
  assert.ok(baseline.r.every(r => r.ident));
  assert.ok(baseline.e.every(e => e.a[0].pk));
  assert.equal(baseline.sc[0].type, 'c');
  M.e[1].sec = { cls: 'restricted' };
  const before = JSON.stringify(M), result = build(M), wire = catalog(result.payload);
  assert.deepEqual(wire.e.map(e => result.aliasMap.get(e.id)), ['p', 'b']);
  assert.equal(wire.r.length, 1);
  assert.deepEqual(wire.sc, [{ id: 'S1', p: 'E1', type: 'i', mem: M.sc[0].mem }]);
  assert.equal(wire.r[0].sc, 'S1');
  assert.equal(result.aliasMap.get(wire.r[0].id), M.r[1].id);
  assert.ok(wire.e[1].a[0].pk);
  assert.deepEqual(wire.e[1].a[0].fk, { rel: 'R1', ref: 'E1.1' });
  assert.equal(JSON.stringify(M), before);
});

test('name guard: fixed text we write never triggers, the same word from the user does', () => {
  const { WIRES } = require('../ai-providers.js');
  const words = 'id n role content user model messages system text parts contents assistant stream max_tokens untrusted_data catalog'.split(' ');
  for (const word of words) for (const viaAlias of [false, true]) {
    const M = { e: [{ id: 'o', n: 'Orders', a: [{ id: 'a', n: 'order_no' }] }, { id: 'c', n: 'Customers', a: [{ id: 'b', n: viaAlias ? 'key_col' : word }] }], r: [],
      views: viaAlias ? [{ id: 'v', n: 'hidden_view', tb: [{ id: 't', e: 'c' }], vc: [{ id: 'vc', al: word, t: 't', a: 'b' }] }] : [] };
    const { payload, deniedNames } = build(M, new Set(['o']));
    assert.ok(deniedNames.has(word), word);
    assert.deepEqual(catalog(payload).e.map(e => e.n), ['Orders']);
    for (const [name, wire] of Object.entries(WIRES)) {
      const body = (question, history = [], mode = 'ask') => wire.request(`${payload}\n\n${question}`, history, word, mode).body;
      for (const mode of ['ask', 'propose']) {
        const safe = body('list the orders', [{ question: 'hi', answerText: 'ok' }], mode);
        // Some words are inside our own instruction, which is exempt as a whole.
        assert.equal(checkRequestBody(safe, deniedNames).payload, safe, `${name} ${word}`);
      }
      for (const unsafe of [body(`show ${word}`), body('hi', [{ question: word, answerText: 'ok' }]), body('hi', [{ question: 'ok', answerText: word }])]) {
        assert.throws(() => checkRequestBody(unsafe, deniedNames), { code: 'EXCLUDED_NAME' }, `${name} ${word}`);
      }
    }
  }
});

test('name guard: a catalog block is only exempt in canonical form', () => {
  const refused = { code: 'EXCLUDED_NAME' }, denied = new Set(['n', 'secret']);
  const body = content => JSON.stringify({ messages: [{ role: 'user', content }] });
  for (const json of ['{"n":"secret"}', '{"secret":1}', '{"n":"\\u0073ecret","n":"x"}', '{"n": "x"}']) {
    assert.throws(() => checkRequestBody(body(`${OPEN}${json}${CLOSE}`), denied), refused, json);
  }
});

test('descriptions: off sends none; on sends only ones typed in DataLabs and allowed', () => {
  const typed = (n, d, more) => ({ id: n, n, d, dtyp: descMark(d), a: [], ...more });
  const M = { r: [], e: [
    typed('Payroll', 'salary text', { sec: { cls: 'restricted' } }),
    typed('Customer', 'A buyer', { a: [
      { id: 'c1', n: 'code', d: 'Short code', dtyp: descMark('Short code') },
      { id: 'c2', n: 'imported', d: 'from the database' },
      { id: 'c3', n: 'changed', d: 'new text', dtyp: descMark('old text') },
      { id: 'c4', n: 'leaky', d: 'password=hunter2secret', dtyp: descMark('password=hunter2secret') },
      { id: 'c5', n: 'ref', d: 'Joins to Payroll', dtyp: descMark('Joins to Payroll') }] }),
    typed('Staff', 'staff text')] };
  const staff = new Set(['Staff']);
  for (const off of [undefined, {}, { descriptions: 'yes' }]) assert.doesNotMatch(build(M, null, off).payload, /"d":|A buyer|Short code/);
  const on = build(M, null, { descriptions: true, excludedIds: staff, overrideIds: staff, redact: redactQuestion });
  const [customer, override] = catalog(on.payload).e;
  assert.equal(customer.d, 'A buyer');
  assert.deepEqual(customer.a.map(a => a.d), ['Short code', undefined, undefined, undefined, undefined]);
  assert.equal(override.n, 'Staff');
  assert.equal(override.d, undefined); // DR-7a: an overridden table sends structure only
  assert.doesNotMatch(on.payload, /salary|staff text|hunter2|Joins to|dtyp/);
  assert.deepEqual(on.descriptions, { sent: 2, notTyped: 2, blocked: 'Customer.leaky', omitted: ['Customer.ref'] });
  assert.deepEqual(on.sentText, new Set(['M.e[1].d', 'M.e[1].a[0].d']), 'use original positions, not filtered aliases');
  assert.doesNotMatch(build(M, null, { descriptions: true }).payload, /A buyer/);
});

test('a classified logical table keeps its independent physical copy out of the send', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView } = require('../model.js');
  const table = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}_k`, n: `${n}Id`, t: 'INT', pk: true }, { id: `${id}_v`, n: `${n}Note`, t: 'INT' }] });
  const sent = M => build(aiView(M), null, {}).payload;
  for (const sec of [{ cls: 'restricted' }, { cls: 'confidential' }, { pii: true }, { law: ['Privacy Act'] }]) {
    const M = { name: 'Clinic', target: 'postgres', r: [], e: [table('h', 'HealthRecord'), table('o', 'Room')] };
    materialize(M);
    M.e[0].sec = sec; // marked after the physical model was made independent
    const Y = mountOwned(M), payload = sent(Y);
    assert.doesNotMatch(payload, /HealthRecord/, JSON.stringify(sec));
    assert.match(payload, /Room/);
    assert.equal(validate(structuredClone(aiView(Y))), null, 'MCP can read what the page hands over');
    assert.equal(Y.e[0].sec, undefined, 'the working model is not changed');
  }
  // A mapping moved the columns of a marked table into another one: that table is marked too.
  const M = { name: 'Clinic', target: 'postgres', r: [], e: [table('o', 'Room'), table('h', 'HealthRecord')],
    dn: [{ id: 'm1', kind: 'merge', tabs: ['o', 'h'], base: 'o' }] };
  materialize(M);
  M.e[1].sec = { pii: true };
  assert.doesNotMatch(sent(mountOwned(M)), /HealthRecord|Room/);
  const plain = { r: [], e: [] };
  assert.equal(aiView(plain), plain);
});

test('a marked table\'s key name is not sent once its foreign key column is a plain column', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView, addRel, syncFks, numberObjects } = require('../model.js'), { drop } = require('../attrmove.js');
  const table = (id, n, ...extra) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }, ...extra] });
  const fk = M => M.e[1].a.find(a => a.fk).id, part = n => ({ tn: n, en: n });
  const down = { id: 'm1', n: 'x', kind: 'rolldown', parent: 'h', kids: ['v'] };
  const cases = {
    remap: { dn: M => [{ id: 'm2', n: 'x', kind: 'colmap', col: fk(M), to: 'o' }] },
    'rolldown then split by columns': { data: true, dn: M => [down, { id: 'm3', n: 'y', kind: 'vsplit', t: 'v', parts: [part('PartOne'), part('PartTwo')], cols: [['dx-dv'], [fk(M)]] }] },
    'key-only rolldown': { dn: () => [down] },
    'copy in the independent model': { after: Y => {
      const named = n => Y.e.find(e => e.n === n);
      assert.ok(drop(Y, named('Visit').a.find(a => a.fk).id, named('Room').id, { copy: true, area: 'nonkey', after: null }).id);
    } },
  };
  for (const [name, c] of Object.entries(cases)) for (const before of [true, false]) {
    const why = `${name}, marked ${before ? 'before' : 'after'}`;
    const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord', ...(c.data ? [{ id: 'dx', n: 'DiagnosisCode', t: 'INT' }] : [])), table('v', 'Visit', { id: 'vd', n: 'VisitDate', t: 'DATE' }), table('o', 'Room')] };
    assert.ok(addRel(M, 'h', 'v')); syncFks(M); numberObjects(M);
    if (c.dn) M.dn = c.dn(M);
    if (before) M.e[0].sec = { cls: 'restricted' };
    materialize(M);
    const Y = mountOwned(M); if (c.after) c.after(Y);
    M.e[0].sec = { cls: 'restricted' };
    assert.match(JSON.stringify(Y.e), /"HealthRecordId"/, why);
    const view = aiView(Y), payload = build(view, null, {}).payload;
    assert.doesNotMatch(payload, /HealthRecordId/, why);
    assert.match(payload, /Room/, why);
    if (!c.data) assert.match(payload, /VisitDate/, why);
    assert.equal(validate(structuredClone(view)), null, why);
    assert.doesNotMatch(build(aiView(mountOwned(JSON.parse(JSON.stringify(Y)))), null, {}).payload, /HealthRecordId/, `${why}: after save and reopen`);
    M.e[0].sec = undefined;
    assert.match(build(aiView(Y), null, {}).payload, /HealthRecordId/, `${why}: unmarked columns are sent`);
  }
});

test('columns a mapping copied or a paste duplicated keep the marking of their source', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView, copyEntities, pasteEntities } = require('../model.js'), { drop } = require('../attrmove.js'), { descMark } = require('../model.js');
  const col = (id, n, pk) => ({ id, n, t: 'INT', ...(pk ? { pk: true } : {}) });
  const table = (id, n, ...a) => ({ id, n, x: 0, y: 0, a });
  const model = dn => ({ name: 'Clinic', target: 'postgres', e: [
    table('h', 'HealthRecord', col('h_k', 'HealthId', true), { ...col('h_v', 'Diagnosis'), d: 'Secret clinical note', dtyp: descMark('Secret clinical note') }), table('v', 'Visit', col('v_k', 'VisitId', true)), table('o', 'Room', col('o_k', 'RoomId', true)),
  ], r: [{ id: 'r1', p: 'h', c: 'v', card: '1:N' }], dn });
  const rolldown = { id: 'm1', kind: 'rolldown', parent: 'h', kids: ['v'] }, colmap = { id: 'm2', kind: 'colmap', col: 'h_v', to: 'o' };
  const split = { id: 'm3', kind: 'vsplit', t: 'v', parts: [{ tn: 'VisitA', en: 'VisitA' }, { tn: 'VisitB', en: 'VisitB' }], cols: [['h_v-dv'], []] };
  for (const dn of [[rolldown], [colmap], [rolldown, split], [colmap, { ...split, t: 'o', cols: [['h_v-cm2'], []] }]]) {
    for (const before of [true, false]) {
      const M = model(dn), why = `${dn.map(m => m.kind)} marked ${before ? 'before' : 'after'}`;
      if (before) M.e[0].sec = { cls: 'restricted' };
      materialize(M);
      M.e[0].sec = { cls: 'restricted' };
      const Y = mountOwned(M), view = aiView(Y);
      assert.match(JSON.stringify(Y.e), /Diagnosis/, why);
      let p; try { p = build(view, null, { descriptions: true }).payload; } catch (e) { e.message = why + ' ' + e.message; throw e; }
      assert.doesNotMatch(p, /Diagnosis|Secret clinical/, why);
      assert.equal(validate(structuredClone(view)), null, why);
    }
  }
  // A role-named foreign key of the rolled-down table is re-created under the child, so it is withheld too.
  const R = model([rolldown]);
  R.e[0].a.pop(); // key and foreign key only: no other copied column marks the child
  R.e.push(table('d', 'Doctor', col('d_k', 'DoctorId', true)));
  R.e[0].a.push({ id: 'h_d', n: 'CanaryRole', t: 'INT', fk: { rel: 'r2', ref: 'd_k', role: 'CanaryRole' } });
  R.r.push({ id: 'r2', p: 'd', c: 'h', card: '1:N' });
  materialize(R);
  R.e[0].sec = { cls: 'restricted' };
  const RY = mountOwned(R);
  assert.match(JSON.stringify(RY.e), /CanaryRole/);
  assert.doesNotMatch(build(aiView(RY), null, {}).payload, /CanaryRole/);
  // Rolled up, then rolled down: the re-created column keeps the origin of the column it replaces, not of the parent's first column.
  const U = model([{ id: 'm4', kind: 'rollup', parent: 'o', kids: ['h'] }, { id: 'm5', kind: 'rolldown', parent: 'o', kids: ['v'] }]);
  U.e[0].a.pop();
  U.e.push(table('d', 'Doctor', col('d_k', 'DoctorId', true)));
  U.e[0].a.push({ id: 'h_d', n: 'CanaryRole', t: 'INT', fk: { rel: 'r2', ref: 'd_k', role: 'CanaryRole' } });
  U.r = [{ id: 'r1', p: 'o', c: 'h', card: '1:N' }, { id: 'r2', p: 'd', c: 'h', card: '1:N' }, { id: 'r3', p: 'o', c: 'v', card: '1:N' }];
  materialize(U);
  U.e[0].sec = { cls: 'restricted' };
  const UY = mountOwned(U);
  assert.match(JSON.stringify(UY.e), /CanaryRole/);
  assert.doesNotMatch(build(aiView(UY), null, {}).payload, /CanaryRole/);
  // Pasted table, and a column copied into another table: both made before the marking.
  const M = model([colmap]);
  materialize(M);
  const Y = mountOwned(M), named = n => Y.e.find(e => e.n === n);
  pasteEntities(Y, copyEntities(Y, [named('HealthRecord').id]));
  assert.ok(drop(Y, named('HealthRecord').a[1].id, named('Visit').id, { copy: true, area: 'nonkey', after: null }).id);
  M.e[0].sec = { pii: true };
  assert.doesNotMatch(build(aiView(Y), null, { descriptions: true }).payload, /Diagnosis|HealthRecord|Secret clinical/);
});

test('a model made independent before origins were recorded holds back what it cannot trace', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView, addRel, syncFks, numberObjects } = require('../model.js');
  const table = (id, n, ...extra) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }, ...extra] });
  const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord', { id: 'dx', n: 'DiagnosisCode', t: 'INT' }), table('v', 'Visit'), table('o', 'Room'), table('w', 'Ward')] };
  assert.ok(addRel(M, 'h', 'v')); syncFks(M); numberObjects(M);
  materialize(M);
  // As made by an older build: no marker, a copied column that names no source, a key column turned plain without aiKey.
  delete M.physical[0].aiOrigins;
  const Y = mountOwned(M), named = n => Y.e.find(e => e.n === n);
  named('Room').a.push({ id: 'c1', n: 'DiagnosisCode', t: 'INT', sourceId: null });
  const arrived = named('Visit').a.find(a => a.fk); delete arrived.fk; delete arrived.aiKey; Y.r.length = 0;
  assert.match(build(aiView(Y), null, {}).payload, /DiagnosisCode/, 'nothing marked: sent as before');
  M.e[0].sec = { cls: 'restricted' };
  const r = build(aiView(Y), null, {});
  assert.doesNotMatch(r.payload, /DiagnosisCode|HealthRecord|Room/);
  assert.match(r.payload, /Ward/);
  assert.match(r.payload, /Visit/);
  assert.deepEqual(r.unknown, ['Room']);
  assert.equal(validate(structuredClone(aiView(Y))), null);
});

test('a relationship drawn in an independent model and then dropped keeping its column does not send the marked key name', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView, addRel, syncFks, detachRel, delEntity } = require('../model.js');
  const table = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }] });
  for (const drop of ['relationship', 'parent table']) {
    const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord'), table('o', 'Room')] };
    materialize(M);
    const Y = mountOwned(M), named = n => Y.e.find(e => e.n === n);
    assert.ok(addRel(Y, named('HealthRecord').id, named('Room').id)); syncFks(Y);
    if (drop === 'relationship') detachRel(Y, Y.r[0].id); else delEntity(Y, named('HealthRecord').id, { native: true });
    M.e[0].sec = { cls: 'restricted' };
    assert.match(JSON.stringify(named('Room')), /"HealthRecordId"/, drop);
    const r = build(aiView(Y), null, {});
    assert.doesNotMatch(r.payload, /HealthRecordId/, drop);
    assert.match(r.payload, /Room/, drop);
  }
});

test('a column dragged out of a held table, or a key copied from one, is not sent', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView, addRel, syncFks, delEntity } = require('../model.js'), { drop } = require('../attrmove.js');
  const table = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }] });
  for (const logical of [true, false]) for (const source of ['foreign key', 'own column']) for (const copy of [true, false]) {
    const why = `logical ${logical}, ${source}, copy ${copy}`;
    let M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord'), table('v', 'Visit'), table('o', 'Room')] };
    if (!logical) { materialize(M); M = mountOwned(M); }
    const [held, visit, room] = M.e;
    assert.ok(addRel(M, held.id, visit.id), why); syncFks(M);
    held.aiUnknown = true;
    const col = source === 'own column' ? held.a[0] : visit.a.find(a => a.fk);
    assert.ok(drop(M, col.id, room.id, { copy, area: 'nonkey', after: null }).id, why);
    const sent = () => build(aiView(M), null, {}).payload;
    assert.doesNotMatch(sent(), /HealthRecord/, why);
    delEntity(M, held.id, { native: true });
    assert.equal(validate(structuredClone(aiView(M))), null, why);
    assert.match(JSON.stringify(M.e), /HealthRecordId/, why);
    assert.doesNotMatch(sent(), /HealthRecord/, `${why}, parent deleted`);
    assert.match(sent(), /Room/, why);
  }
});

test('a held key stays held in a grandchild that is copied or detached', () => {
  const { materialize } = require('../ddl.js'), { mountOwned, aiView, addRel, syncFks, delEntity, detachRel, copyEntities, pasteEntities } = require('../model.js');
  const table = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }] });
  for (const logical of [true, false]) for (const orphan of [false, true]) for (const step of ['copy', 'detach']) {
    if (!orphan && step === 'detach') continue; // the held parent is still there
    const why = `logical ${logical}, parent deleted ${orphan}, ${step}`;
    let M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord'), table('w', 'Ward'), table('b', 'Bed')] };
    if (!logical) { materialize(M); M = mountOwned(M); }
    const [held, ward, bed] = M.e;
    for (const [p, c] of [[held, ward], [ward, bed]]) assert.ok(addRel(M, p.id, c.id, { ident: true }), why);
    syncFks(M);
    held.aiUnknown = true;
    if (orphan) delEntity(M, held.id, { native: true });
    if (step === 'detach') detachRel(M, M.r.find(r => r.c === bed.id).id);
    else pasteEntities(M, copyEntities(M, [bed.id]));
    assert.equal(validate(structuredClone(aiView(M))), null, why);
    const sent = build(aiView(M), null, {}).payload;
    assert.doesNotMatch(sent, /HealthRecord/, why);
    assert.match(sent, /Ward/, why);
  }
});
