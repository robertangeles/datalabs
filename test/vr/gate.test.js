'use strict';
// node --test gate.test.js : proves the verdict cannot go green on missing, stale, tampered or unapproved evidence.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const gate = require('./gate');
const { encode, compare } = require('./png');

const img = red => encode({ w: 2, h: 2, px: Buffer.from([red, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255]) });
const spec = [{ id: 'a', main: 'required', shots: ['01-a'] }, { id: 'b', main: 'absent', shots: ['02-b'] }];
const contract = { PROFILES: ['main'], VIEWPORTS: ['s'], SCENARIOS: [{ id: 'a', shots: ['01-a'], gated: false }, { id: 'b', shots: ['02-b'], gated: true }] };
const env = { os: 'x', arch: 'x64', electron: '0', fonts: 'f'.repeat(64) };
const good = { a: { status: 'PASS' }, b: { status: 'ABSENT' } };

function setup({ baseline = 10, capture = 10 } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
  const cap = path.join(root, 'out', 'captures', 'main', 's'), base = path.join(root, 'base', 'main', 's');
  fs.mkdirSync(cap, { recursive: true }); fs.mkdirSync(base, { recursive: true });
  if (capture !== null) fs.writeFileSync(path.join(cap, '01-a.png'), img(capture));
  if (baseline !== null) fs.writeFileSync(path.join(base, '01-a.png'), img(baseline));
  return { root, cap, base };
}
const record = base => ({ profile: 'main', reviewer: 'r', environment: env, sizes: { s: { files: { '01-a': gate.sha(fs.readFileSync(path.join(base, '01-a.png'))) } } } });
const approve = (base, extra = {}) => fs.writeFileSync(path.join(base, '..', 'APPROVED.json'), JSON.stringify({ ...record(base), ...extra }));
const code = (d, ran = good, e = env) => gate.exitCode([{ size: 's', coverage: gate.coverage(spec, 'main', ran), visual: gate.visual(spec, 'main', d.cap, d.base, e, path.join(d.root, 'diff'), contract) }], 'main', spec, contract);

test('png: identical is zero, one channel off by one is one pixel with a diff', () => {
  assert.equal(compare(img(10), img(10)).pixels, 0);
  const r = compare(img(10), img(11)); assert.equal(r.pixels, 1); assert.ok(r.diff);
});
test('unapproved is never a pass', () => assert.equal(code(setup()), 4));
test('approved with a declared gap is partial, not pass', () => { const d = setup(); approve(d.base); assert.equal(code(d), 3); });
test('mismatch fails and writes a diff', () => { const d = setup({ capture: 11 }); assert.equal(code(d), 1); assert.ok(fs.existsSync(path.join(d.root, 'diff', '01-a.png'))); });
test('missing capture fails', () => assert.equal(code(setup({ capture: null })), 1));
test('approved set missing a baseline file fails', () => { const d = setup(); approve(d.base); fs.renameSync(path.join(d.base, '01-a.png'), path.join(d.base, 'gone')); assert.equal(code(d), 1); });
test('baseline changed after approval fails', () => { const d = setup(); approve(d.base); fs.writeFileSync(path.join(d.base, '01-a.png'), img(11)); assert.equal(code(d), 1); });
test('different render environment fails an approved set', () => { const d = setup(); approve(d.base); assert.equal(code(d, good, { ...env, os: 'y' }), 1); });
test('undeclared capture fails', () => { const d = setup(); fs.writeFileSync(path.join(d.cap, '99-new.png'), img(1)); assert.equal(code(d), 1); });
test('scenario that never ran fails', () => assert.equal(code(setup(), { a: { status: 'PASS' } }), 1));
test('required scenario reported absent fails', () => assert.equal(code(setup(), { a: { status: 'ABSENT' }, b: { status: 'ABSENT' } }), 1));
test('feature appearing where declared absent fails (stale map)', () => assert.equal(code(setup(), { a: { status: 'PASS' }, b: { status: 'PASS' } }), 1));
test('scenario with no map entry for the profile fails', () => assert.equal(gate.coverage([{ id: 'z' }], 'main', { z: { status: 'PASS' } })[0].status, 'FAIL'));
test('no results at all fails', () => assert.equal(gate.exitCode([], 'main'), 1));
test('run.js never writes baselines', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, 'run.js'), 'utf8'), /(write|copy)\w*Sync\([^\n]*BASELINES/);
});

// ---- the real pinned contract: a complete synthetic run, then one thing wrong at a time ----
const CONTRACT = require('./contract');
const realSpec = require('./coverage.json');
function complete(profile, { approved = false } = {}) {
  const realSpec = CONTRACT.spec(profile);
  return CONTRACT.VIEWPORTS.map(size => ({
    size,
    coverage: realSpec.map(s => ({ id: s.id, status: s[profile] === 'required' ? 'PASS' : 'ABSENT' })),
    visual: { approved, approvalSet: approved ? 'a'.repeat(64) : null, environmentMatches: true, shots: realSpec.filter(s => s[profile] === 'required').flatMap(s => s.shots).map(name => ({ name, status: approved ? 'MATCH' : 'NO_BASELINE' })) },
  }));
}
const change = (profile, fn) => { const s = complete(profile); fn(s); return s; };
const broken = {
  'no viewports': () => [],
  'viewport omitted': p => complete(p).slice(0, 1),
  'viewport duplicated instead of the other': p => [complete(p)[0], complete(p)[0]],
  'viewport duplicated as a third': p => [...complete(p), complete(p)[0]],
  'unknown viewport': p => change(p, s => { s[0].size = '800x600'; }),
  'shotless scenario missing': p => change(p, s => { s[0].coverage = s[0].coverage.filter(c => c.id !== 'no-errors-no-network'); }),
  'extra scenario': p => change(p, s => { s[0].coverage.push({ id: 'zz', status: 'PASS' }); }),
  'duplicate scenario': p => change(p, s => { s[1].coverage.push({ ...s[1].coverage[0] }); }),
  'scenario SKIPPED': p => change(p, s => { s[1].coverage.at(-1).status = 'SKIPPED'; }),
  'scenario FAIL': p => change(p, s => { s[1].coverage.at(-1).status = 'FAIL'; }),
  'required scenario ABSENT': p => change(p, s => { s[0].coverage[0].status = 'ABSENT'; }),
  'shot missing': p => change(p, s => { s[0].visual.shots.pop(); }),
  'shot duplicated': p => change(p, s => { s[0].visual.shots.push({ ...s[0].visual.shots[0] }); }),
  'shot SKIPPED': p => change(p, s => { s[0].visual.shots[0].status = 'SKIPPED'; }),
  'shot NOT_CAPTURED': p => change(p, s => { s[0].visual.shots[0].status = 'NOT_CAPTURED'; }),
  'no coverage list': p => change(p, s => { delete s[0].coverage; }),
  'no visual results': p => change(p, s => { delete s[1].visual; }),
};
for (const profile of CONTRACT.PROFILES) {
  test(`${profile}: complete run is exit 4 unapproved, ${profile === 'main' ? 3 : 0} approved`, () => {
    assert.deepEqual(gate.contractErrors(complete(profile), profile), []);
    assert.equal(gate.exitCode(complete(profile), profile), 4);
    assert.equal(gate.exitCode(complete(profile, { approved: true }), profile), profile === 'main' ? 3 : 0);
  });
  for (const [name, make] of Object.entries(broken)) {
    test(`${profile}: ${name} fails`, () => assert.equal(gate.exitCode(make(profile), profile), 1));
  }
}
for (const row of realSpec) {
  test(`scenario ${row.id} dropped from coverage.json and from the results fails`, () => {
    const spec2 = realSpec.filter(s => s !== row);
    const sizes = change('preview', s => s.forEach(z => {
      z.coverage = z.coverage.filter(c => c.id !== row.id); z.visual.shots = z.visual.shots.filter(x => !row.shots.includes(x.name));
    }));
    assert.equal(gate.exitCode(sizes, 'preview', spec2), 1);
  });
}
test('coverage map with an extra, duplicate or wrongly absent row fails', () => {
  for (const bad of [[...realSpec, { id: 'zz', main: 'required', preview: 'required', shots: [] }], [...realSpec, realSpec[0]],
    realSpec.map(s => (s.id === 'no-errors-no-network' ? { ...s, preview: 'absent' } : s))]) {
    assert.equal(gate.exitCode(complete('preview'), 'preview', bad), 1);
  }
});
test('a scenario that ran but is not mapped fails', () => assert.equal(gate.coverage(spec, 'main', { ...good, zz: { status: 'PASS' } }).at(-1).status, 'FAIL'));

// ---- bad evidence on disk and in results (approve.js fixtures are in approve.test.js) ----
const png = (w, h) => encode({ w, h, px: Buffer.alloc(w * h * 4) });
const badFiles = {
  'an empty file': f => fs.writeFileSync(f, ''),
  'not a PNG': f => fs.writeFileSync(f, 'hello'),
  'a truncated PNG': f => fs.writeFileSync(f, png(2, 2).subarray(0, 40)),
  'a corrupted PNG': f => { const b = Buffer.from(png(2, 2)); b[45] ^= 1; fs.writeFileSync(f, b); },
  'a PNG with trailing data': f => fs.writeFileSync(f, Buffer.concat([png(2, 2), Buffer.from('x')])),
  'an empty directory': f => fs.mkdirSync(f),
  'a non-empty directory': f => { fs.mkdirSync(f); fs.writeFileSync(path.join(f, 'x'), 'x'); },
  'a symlink': f => { fs.writeFileSync(`${f}.real`, png(2, 2)); fs.symlinkSync(`${f}.real`, f); },
};
for (const [name, make] of Object.entries(badFiles)) {
  for (const where of ['cap', 'base']) {
    test(`${where === 'cap' ? 'capture' : 'baseline'} that is ${name} fails`, () => {
      const d = setup(), f = path.join(d[where], '01-a.png');
      fs.rmSync(f); make(f);
      assert.equal(code(d), 1);
    });
  }
}
test('capture of the wrong size for its viewport fails', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gs-')), cap = path.join(root, '1280x800');
  fs.mkdirSync(cap); fs.writeFileSync(path.join(cap, '01-a.png'), png(2, 2));
  assert.equal(gate.visual(spec, 'main', cap, path.join(root, 'none'), env, root, contract).shots[0].status, 'INVALID_CAPTURE');
});
for (const [name, text] of Object.entries({ 'not JSON': '{', null: 'null', 'without files': '{"reviewer":"r"}', 'with a numeric reviewer': '{"reviewer":1,"files":{}}', 'with a blank reviewer': '{"reviewer":" ","files":{}}' })) {
  test(`approval manifest ${name} fails`, () => { const d = setup(); fs.writeFileSync(path.join(d.base, '..', 'APPROVED.json'), text); assert.equal(code(d), 1); });
}
// ---- one approval set per profile (mixed, partial, legacy and malformed records) ----
for (const [name, fn] of Object.entries({
  'two different approval sets': s => { s[1].visual.approvalSet = 'b'.repeat(64); },
  'no approval set recorded': s => s.forEach(z => { delete z.visual.approvalSet; }),
  'approval set is not a string': s => s.forEach(z => { z.visual.approvalSet = ['a'.repeat(64)]; }),
  'only the first viewport approved': s => { s[1].visual.approved = false; },
  'only the second viewport approved': s => { s[0].visual.approved = false; },
})) {
  test(`approval: ${name} fails`, () => {
    const sizes = complete('preview', { approved: true });
    fn(sizes);
    assert.equal(gate.exitCode(sizes, 'preview'), 1);
  });
}
for (const [name, extra] of Object.entries({
  'for another profile': { profile: 'preview' },
  'with an extra viewport': { sizes: { s: { files: {} }, t: { files: {} } } },
  'with no viewports': { sizes: {} },
  'with a shot left out': { sizes: { s: { files: {} } } },
  'with a non-string hash': { sizes: { s: { files: { '01-a': ['a'.repeat(64)] } } } },
  'with an array fonts fingerprint': { environment: { ...env, fonts: [env.fonts] } },
})) test(`approval record ${name} fails`, () => { const d = setup(); approve(d.base, extra); assert.equal(code(d), 1); });
test('a per-viewport APPROVED.json fails, with or without a profile record', () => {
  const d = setup(); fs.writeFileSync(path.join(d.base, 'APPROVED.json'), JSON.stringify(record(d.base))); assert.equal(code(d), 1);
  approve(d.base); assert.equal(code(d), 1);
});
for (const [name, fonts] of Object.entries({ array: ['a'.repeat(64)], 'nested array': [['a'.repeat(64)]], object: { a: 1 }, number: 1, null: null, 'upper case': 'A'.repeat(64), 'trailing newline': `${'a'.repeat(64)}\n` })) {
  test(`environment.fonts as ${name} is rejected`, () => assert.notDeepEqual(gate.environmentErrors({ ...env, fonts }), []));
}
for (const k of ['os', 'arch', 'electron']) test(`environment.${k} as an array is rejected`, () => assert.notDeepEqual(gate.environmentErrors({ ...env, [k]: [env[k]] }), []));
test('environment with an extra key is rejected; a full one passes', () => {
  assert.notDeepEqual(gate.environmentErrors({ ...env, note: 'x' }), []);
  assert.deepEqual(gate.environmentErrors(env), []);
});
test('machine-readable gaps name every required limitation and every non-baselined scenario', () => {
  const gaps = require('./not-automated.json');
  for (const g of gaps) assert.ok(g.id && g.gap, JSON.stringify(g));
  const by = Object.fromEntries(gaps.map(g => [g.id, g]));
  for (const id of ['exclusions-panel-vs-ipc', 'f1-disclosure-not-asserted', 'ai-proposal-after-undo', 'non-baselined-states']) assert.ok(by[id], `missing gap ${id}`);
  assert.deepEqual([...by['non-baselined-states'].scenarios].sort(), CONTRACT.SCENARIOS.filter(s => !s.shots.length).map(s => s.id).sort());
});

for (const field of ['approved', 'environmentMatches']) {
  for (const value of ['false', 'true', 1, 0, null, undefined]) {
    test(`${field}=${JSON.stringify(value) ?? 'missing'} is not a boolean: fails`, () => {
      for (const i of [0, 1]) {
        const sizes = complete('preview', { approved: true });
        sizes[i].visual[field] = value;
        assert.equal(gate.exitCode(sizes, 'preview'), 1);
      }
    });
  }
}
