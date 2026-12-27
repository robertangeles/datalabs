'use strict';
// node --test approve.test.js : negative fixtures for approve.js. Synthetic images and reviewer, throwaway directories only.
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const { spawnSync } = require('node:child_process');
const gate = require('./gate');
const { encode } = require('./png');
const CONTRACT = require('./contract');
const spec = require('./coverage.json');

const SIZES = CONTRACT.VIEWPORTS;
const env = { os: 'synthetic', arch: 'x64', fonts: 'a'.repeat(64), electron: '0.0.0' };
const cache = {};
const png = (size, red) => cache[`${size}/${red}`] ??= (() => {
  const [w, h] = size.split('x').map(Number), px = Buffer.alloc(w * h * 4);
  px[0] = red; return encode({ w, h, px });
})();
const names = profile => CONTRACT.spec(profile).filter(s => s[profile] === 'required').flatMap(s => s.shots);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ap-'));
const tree = dir => !fs.existsSync(dir) ? 'none' : fs.readdirSync(dir, { recursive: true }).sort()
  .map(f => { const p = path.join(dir, f); return `${f}:${fs.statSync(p).isFile() ? gate.sha(fs.readFileSync(p)) : 'dir'}`; }).join('\n');

// A run produced by the real gate functions from synthetic captures.
function makeRun(profile = 'main', { red = 2, baselines = path.join(tmp(), 'none') } = {}) {
  const spec = CONTRACT.spec(profile);
  const out = tmp();
  const sizes = SIZES.map(size => {
    const cap = path.join(out, 'captures', profile, size);
    fs.mkdirSync(cap, { recursive: true });
    for (const n of names(profile)) fs.writeFileSync(path.join(cap, `${n}.png`), png(size, red));
    return {
      size, coverage: spec.map(s => ({ id: s.id, status: s[profile] === 'required' ? 'PASS' : 'ABSENT' })),
      visual: gate.visual(spec, profile, cap, path.join(baselines, profile, size), env, path.join(out, 'diffs', size)),
    };
  });
  const exit = gate.exitCode(sizes, profile);
  return { out, profile, results: { profile, verdict: gate.VERDICTS[exit], exit, seededDefect: false, environment: env, sizes }, cap: (size, n) => path.join(out, 'captures', profile, size, `${n}.png`) };
}
function approve(run, baselines, { argv, ci = '', raw, preload } = {}) {
  const file = path.join(run.out, `results-${run.profile}.json`);
  fs.writeFileSync(file, raw ?? JSON.stringify(run.results));
  const args = argv ? argv(file, baselines) : ['--reviewer', 'SYNTHETIC', '--results', file, '--baselines', baselines];
  return spawnSync(process.execPath, [...(preload ? ['--require', preload] : []), path.join(__dirname, 'approve.js'), ...args], { env: { ...process.env, CI: ci }, cwd: run.out, encoding: 'utf8' });
}
// A directory that already holds approved baselines at both sizes.
function existing() {
  const dir = path.join(tmp(), 'baselines');
  assert.equal(approve(makeRun('main', { red: 1 }), dir).status, 0);
  return dir;
}
const LIVE = existing();
const BEFORE = tree(LIVE);
const refused = (name, mutate, opts = {}) => test(`refused, existing baselines intact: ${name}`, () => {
  const run = makeRun();
  mutate?.(run);
  const p = approve(run, LIVE, opts);
  assert.equal(p.status, 2, p.stdout + p.stderr);
  assert.match(p.stderr, /refusing to approve/);
  assert.equal(tree(LIVE), BEFORE);
  if (!opts.argv) { const fresh = path.join(tmp(), 'b'); assert.equal(approve(run, fresh, opts).status, 2); assert.equal(tree(fresh), 'none', 'wrote into an empty target'); }
});

for (const profile of CONTRACT.PROFILES) test(`control: clean ${profile} run is approved at both sizes`, () => {
  const dir = path.join(tmp(), 'b'), p = approve(makeRun(profile), dir);
  assert.equal(p.status, 0, p.stderr);
  for (const size of SIZES) assert.equal(fs.readdirSync(path.join(dir, profile, size)).length, names(profile).length);
  assert.deepEqual(fs.readdirSync(path.join(dir, profile)).sort(), [...SIZES, 'APPROVED.json'].sort());
  assert.deepEqual(fs.readdirSync(dir), [profile], 'staging left behind');
  if (profile === 'demo') {
    assert.equal(makeRun(profile, { baselines: dir }).results.exit, 0);
    assert.equal(makeRun(profile, { baselines: dir, red: 3 }).results.exit, 1);
    fs.unlinkSync(path.join(dir, profile, SIZES[0], '11-ask-preview.png'));
    assert.equal(makeRun(profile, { baselines: dir }).results.exit, 1);
  }
});

const flags = (file, base, reviewer) => [...reviewer, '--results', file, '--baselines', base];
for (const [name, argv] of Object.entries({
  'reviewer flag swallows the next flag': (f, b) => flags(f, b, ['--reviewer']),
  'reviewer value is a flag': (f, b) => flags(f, b, ['--reviewer', '--force']),
  'reviewer blank': (f, b) => flags(f, b, ['--reviewer', '  ']),
  'reviewer omitted': (f, b) => flags(f, b, []),
  'reviewer repeated': (f, b) => flags(f, b, ['--reviewer', 'a', '--reviewer', 'b']),
  'reviewer flag last without value': (f, b) => ['--results', f, '--baselines', b, '--reviewer'],
  'unknown argument': (f, b) => [...flags(f, b, ['--reviewer', 'a']), '--yes', 'x'],
})) refused(name, null, { argv });
refused('CI set', null, { ci: 'true' });
refused('results not JSON', null, { raw: '{' });
refused('results JSON null', null, { raw: 'null' });

const set = (k, v) => run => { if (v === undefined) delete run.results[k]; else run.results[k] = v; };
for (const [name, mutate] of Object.entries({
  'seededDefect true': set('seededDefect', true), 'seededDefect absent': set('seededDefect'), 'seededDefect "false"': set('seededDefect', 'false'),
  'environment absent': set('environment'), 'fonts as an array': set('environment', { ...env, fonts: [env.fonts] }),
  'fonts as a number': set('environment', { ...env, fonts: 1 }), 'electron as an array': set('environment', { ...env, electron: ['0.0.0'] }),
  'environment with an extra key': set('environment', { ...env, note: 'x' }), 'environment {}': set('environment', {}), 'environment partial': set('environment', { ...env, fonts: undefined }),
  'exit 1': set('exit', 1), 'exit absent': set('exit'), 'verdict FAIL': set('verdict', 'FAIL'), 'profile escapes the directory': set('profile', '../main'),
})) refused(name, mutate);

for (const i of [0, 1]) {
  const size = SIZES[i];
  const shot = (name, fn) => refused(`${size}: ${name}`, run => fn(run.results.sizes[i].visual.shots[1], run));
  for (const v of ['false', 0, null, true]) refused(`${size}: approved=${JSON.stringify(v)}`, run => { run.results.sizes[i].visual.approved = v; });
  refused(`${size}: scenario FAIL`, run => { run.results.sizes[i].coverage.find(c => c.status === 'PASS').status = 'FAIL'; });
  for (const status of ['MISMATCH', 'BASELINE_TAMPERED', 'INVALID_CAPTURE', 'MATCH']) shot(`shot ${status}`, x => { x.status = status; });
  shot('recorded hash removed', x => { delete x.sha; });
  const file = (name, fn) => shot(name, (x, run) => fn(run.cap(size, x.name)));
  file('capture swapped for another valid PNG', f => fs.writeFileSync(f, png(size, 9)));
  file('capture missing', f => fs.rmSync(f));
  file('capture empty', f => fs.writeFileSync(f, ''));
  file('capture not a PNG', f => fs.writeFileSync(f, 'hello'));
  file('capture truncated', f => fs.writeFileSync(f, png(size, 2).subarray(0, 100)));
  file('capture wrong size', f => fs.writeFileSync(f, png(SIZES[1 - i], 2)));
  file('capture is an empty directory', f => { fs.rmSync(f); fs.mkdirSync(f); });
  file('capture is a non-empty directory', f => { fs.rmSync(f); fs.mkdirSync(f); fs.writeFileSync(path.join(f, 'x'), 'x'); });
  file('capture is a symlink', f => { fs.renameSync(f, `${f}.real`); fs.symlinkSync(`${f}.real`, f); });
  file('undeclared extra capture', f => fs.copyFileSync(f, path.join(path.dirname(f), '99-x.png')));
  // A hand-edited results file cannot launder a bad image: a matching hash does not make it a PNG of the right size.
  for (const [name, bytes] of Object.entries({ empty: Buffer.alloc(0), 'wrong size': png(SIZES[1 - i], 2) }))
    shot(`${name} capture with its hash recorded`, (x, run) => { fs.writeFileSync(run.cap(size, x.name), bytes); x.sha = gate.sha(bytes); });
}

// Failures while writing: injected into the real approve.js process.
const fault = body => { const f = path.join(tmp(), 'fault.js'); fs.writeFileSync(f, `const fs = require('node:fs'); ${body}`); return f; };
const failWrite = match => fault(`const w = fs.writeFileSync; fs.writeFileSync = (p, ...a) => { if (${match}.test(String(p))) throw Object.assign(new Error('injected ENOSPC'), { code: 'ENOSPC' }); return w(p, ...a); };`);
const failRename = n => fault(`const r = fs.renameSync; let c = 0; fs.renameSync = (a, b) => { if (++c === ${n}) throw new Error('injected EIO'); return r(a, b); };`);
for (const [name, preload] of Object.entries({
  'first image at 1280x800': failWrite('/1280x800.01-launch/'), 'first image at 1920x1080': failWrite('/1920x1080.01-launch/'),
  'the approval record': failWrite('/APPROVED.json/'),
  'moving the old set aside': failRename(1), 'moving the new set into place': failRename(2),
})) test(`write failure leaves existing baselines intact: ${name}`, () => {
  const p = approve(makeRun(), LIVE, { preload });
  assert.notEqual(p.status, 0);
  assert.match(p.stderr, /injected/);
  assert.equal(tree(LIVE), BEFORE);
});
test('target profile path that is a file is refused and left alone', () => {
  const dir = tmp(); fs.writeFileSync(path.join(dir, 'main'), 'keep');
  assert.equal(approve(makeRun(), dir).status, 2);
  assert.equal(fs.readFileSync(path.join(dir, 'main'), 'utf8'), 'keep');
});

// ---- one approval set per profile ----
// Gate verdict for a run's captures against a baseline directory (main: 3 is the approved-and-clean code).
const viewport = (run, dir, s) => ({ ...s, visual: gate.visual(spec, run.profile, path.join(run.out, 'captures', run.profile, s.size), path.join(dir, run.profile, s.size), env, path.join(tmp(), s.size)) });
const judge = (run, dir) => gate.exitCode(run.results.sizes.map(s => viewport(run, dir, s)), run.profile);
const approved = run => { const dir = path.join(tmp(), 'b'); const p = approve(run, dir); assert.equal(p.status, 0, p.stderr); return dir; };

test('mixed set: one viewport from each of two approval operations is not green', () => {
  const a = makeRun('main', { red: 10 }), b = makeRun('main', { red: 20 }), dirA = approved(a), dirB = approved(b);
  // captures that match the first viewport of approval A and the second of approval B
  const both = makeRun('main', { red: 10 });
  for (const n of names('main')) fs.copyFileSync(b.cap(SIZES[1], n), both.cap(SIZES[1], n));
  assert.equal(judge(a, dirA), 3, 'control');
  assert.equal(judge(both, dirA), 1, 'control');
  for (const [record, other, size] of [[dirA, dirB, SIZES[1]], [dirB, dirA, SIZES[0]]]) {
    const mixed = path.join(tmp(), 'mixed');
    fs.cpSync(record, mixed, { recursive: true });
    fs.cpSync(path.join(other, 'main', size), path.join(mixed, 'main', size), { recursive: true });
    assert.equal(judge(both, mixed), 1, 'mixed set went green');
  }
});
test('approval replaced between the two viewport comparisons is not green, even with identical pixels', () => {
  const run = makeRun('main', { red: 10 }), dirs = [approved(run), approved(makeRun('main', { red: 10 }))];
  const sizes = run.results.sizes.map((s, i) => viewport(run, dirs[i], s));
  assert.ok(sizes.every(s => s.visual.approved && s.visual.shots.every(x => x.status === 'MATCH')));
  assert.equal(gate.exitCode(sizes, 'main'), 1);
});
test('partial set: a missing record, viewport directory or image is not green', () => {
  const run = makeRun('main', { red: 10 });
  for (const [remove, want] of [['APPROVED.json', 4], [SIZES[0], 1], [SIZES[1], 1], [path.join(SIZES[1], `${names('main')[0]}.png`), 1]]) {
    const dir = approved(run);
    fs.rmSync(path.join(dir, 'main', remove), { recursive: true });
    assert.equal(judge(run, dir), want, remove);
  }
});

// ---- write/rename errors and real SIGKILL ----
test('write or rename error on a first approval publishes nothing', () => {
  for (const preload of [failWrite('/1920x1080.01-launch/'), failWrite('/APPROVED.json/'), failRename(1)]) {
    const dir = path.join(tmp(), 'b'), p = approve(makeRun(), dir, { preload });
    assert.notEqual(p.status, 0);
    assert.deepEqual(fs.readdirSync(dir), []);
  }
});
test('publish and restore both failing leaves no live set (not green) and keeps the old one for recovery', () => {
  const old = makeRun('main', { red: 1 }), dir = approved(old), before = tree(path.join(dir, 'main'));
  const preload = fault("const r = fs.renameSync; let c = 0; fs.renameSync = (a, b) => { if (++c >= 2) throw new Error('injected EIO'); return r(a, b); };");
  assert.notEqual(approve(makeRun('main', { red: 2 }), dir, { preload }).status, 0);
  assert.equal(judge(old, dir), 4);
  const [kept] = fs.readdirSync(dir);
  assert.match(kept, /^\.stage-.*-previous$/);
  fs.renameSync(path.join(dir, kept), path.join(dir, 'main')); // README "Recovery"
  assert.equal(tree(path.join(dir, 'main')), before);
  assert.equal(judge(old, dir), 3);
});
test('cleanup failure after publishing is a warning: the new set is live and whole', () => {
  const dir = approved(makeRun('main', { red: 1 })), next = makeRun('main', { red: 2 });
  const preload = fault("const r = fs.rmSync; fs.rmSync = (p, ...a) => { if (/-previous$/.test(String(p))) throw new Error('injected EIO'); return r(p, ...a); };");
  const p = approve(next, dir, { preload });
  assert.equal(p.status, 0, p.stderr);
  assert.match(p.stderr, /delete the old set by hand/);
  assert.equal(judge(next, dir), 3);
});

// Each point is a SIGKILL of the real approve.js right after that filesystem call.
const killAfter = (call, when) => fault(`const f = fs.${call}; let c = 0; fs.${call} = (...a) => { const r = f(...a); c++; if (${when}) process.kill(process.pid, 'SIGKILL'); return r; };`);
const staged = tail => `new RegExp(${JSON.stringify(`[.]stage-.*${tail}`)}).test(String(a[0]))`;
for (const [name, preload, live] of [
  ['after the first staged image', killAfter('writeFileSync', staged('[.]png$')), 'old'],
  ['after the first staged image of the second viewport', killAfter('writeFileSync', staged('1920x1080')), 'old'],
  ['after the staged approval record', killAfter('writeFileSync', staged('APPROVED[.]json$')), 'old'],
  ['between the two renames', killAfter('renameSync', 'c === 1'), 'none'],
  ['after publishing', killAfter('renameSync', 'c === 2'), 'new'],
]) test(`SIGKILL ${name}: never a partial live set, documented recovery works`, () => {
  const old = makeRun('main', { red: 1 }), next = makeRun('main', { red: 2 }), dir = approved(old), at = path.join(dir, 'main'), before = tree(at);
  const p = approve(next, dir, { preload });
  assert.equal(p.signal, 'SIGKILL', p.stderr);
  assert.equal(p.stdout, '');
  assert.deepEqual([judge(old, dir), judge(next, dir)], { old: [3, 1], none: [4, 4], new: [1, 3] }[live]);
  // README "Recovery": restore -previous only when there is no live profile, then delete the .stage-* leftovers.
  const previous = fs.readdirSync(dir).find(f => /^\.stage-.*-previous$/.test(f));
  if (live === 'none') fs.renameSync(path.join(dir, previous), at);
  for (const f of fs.readdirSync(dir)) if (f.startsWith('.stage-')) fs.rmSync(path.join(dir, f), { recursive: true });
  assert.deepEqual(fs.readdirSync(dir), ['main']);
  if (live !== 'new') assert.equal(tree(at), before);
  assert.equal(judge(live === 'new' ? next : old, dir), 3);
  assert.equal(approve(next, dir).status, 0);
  assert.equal(judge(next, dir), 3);
});

test('intentional rebaseline: the mismatching run is refused; a fresh candidate run replaces both sizes', () => {
  const dir = existing(), before = tree(dir);
  const changed = makeRun('main', { red: 7, baselines: dir });
  assert.equal(changed.results.exit, 1);
  assert.equal(approve(changed, dir).status, 2);
  assert.equal(tree(dir), before);
  const candidate = makeRun('main', { red: 7 });
  assert.equal(candidate.results.exit, 4);
  assert.equal(approve(candidate, dir).status, 0);
  assert.notEqual(tree(dir), before);
  assert.equal(makeRun('main', { red: 7, baselines: dir }).results.exit, 3);
});
