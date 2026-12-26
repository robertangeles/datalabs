const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHmac } = require('node:crypto');
const { test } = require('node:test');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { createAudit } = require('../ai-audit');

const salt = Buffer.alloc(32, 7);
const ok = { ok: true }, refused = { ok: false };
const day = 86_400_000, cap = 10_000_000;
const stamp = (days = 0) => new Date(Date.now() - days * day).toISOString();
const filename = 'ai-audit.jsonl';
const setup = t => {
  const userData = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'datalabs-audit-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  return { userData, file: path.join(userData, filename), audit: createAudit({ userData, salt }) };
};
const doc = path.join(os.tmpdir(), 'PRIVATE_DOC_CANARY', 'CUSTOMER_MODEL_NAME_CANARY.adlproj');
const record = (fields = {}) => ({
  v: 1, ts: stamp(), app: '1.3.4', event: 'refused_stale', req: '637aaa26-8dee-46fe-a95d-7a154088d638', doc,
  route: 'api_key', provider: 'anthropic', model: 'catalog/selected-v1:latest', bytes_out: 85, bytes_in: 26,
  sha256_out: 'ae'.repeat(32), n_sent: 3, n_excluded: 1, n_unclassified: 2, n_overridden: 1,
  sw: { text: false, imported_text: false, literals_masked: true }, turns: 2,
  changes: { add: 2, modify: 1, rename: 0, delete: 0 }, reason: 'stale', error: 'auth', http: 401, ms: 8,
  ...fields
});
const storedDoc = key => createHmac('sha256', key).update(doc).digest('hex').slice(0, 16);
const jsonl = file => fs.readFileSync(file, 'utf8');
const lines = bytes => bytes.trimEnd().split('\n').filter(Boolean).map(JSON.parse);
const linux = process.platform === 'linux', windows = process.platform === 'win32';
const stored = { skip: !linux && !windows };

test('writes exactly the 23 DR-27 fields; selected ID, HMAC and owner-only mode', stored, t => {
  const { userData, file, audit } = setup(t), event = record(), otherSalt = Buffer.alloc(32, 8);
  assert.equal(Object.keys(event).length, 23);
  assert.deepEqual(audit.append(event), ok);
  assert.deepEqual(createAudit({ userData, salt: otherSalt }).append(event), ok);
  assert.deepEqual(lines(jsonl(file)), [{ ...event, doc: storedDoc(salt) }, { ...event, doc: storedDoc(otherSalt) }]);
  assert.equal(event.doc, doc);
  if (linux) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!jsonl(file).includes('PRIVATE_DOC_CANARY'));
  assert.ok(!jsonl(file).includes('CUSTOMER_MODEL_NAME_CANARY'));
});

test('normalises invalid model ID strings only; other invalid values do not append', stored, t => {
  const { audit, file } = setup(t);
  for (const model of ['https://host.example/path?SECRET_QUERY_CANARY=yes', 'https://host.example/PATH_CANARY', '/PRIVATE_PATH_CANARY', 'with space', '', 'x'.repeat(65), 'id\n', `fixture/sk-${'a'.repeat(24)}`]) {
    assert.deepEqual(audit.append(record({ model })), ok);
  }
  assert.ok(lines(jsonl(file)).every(row => row.model === 'other'));
  const before = jsonl(file);
  for (const invalid of [{ v: 2 }, { ts: '2026-02-30T00:00:00Z' }, { ts: '2026-01-01' }, { app: 'SECRET_APP_CANARY' },
    { event: 'unknown' }, { req: 'not a uuid' }, { doc: 'relative.adlproj' }, { doc: storedDoc(salt) }, { route: 'http' },
    { provider: 'secret' }, { model: {} }, { bytes_out: -1 }, { bytes_in: 0.5 }, { sha256_out: 'ae' },
    { n_sent: Infinity }, { sw: { ...record().sw, literals_masked: false } }, { sw: { text: false } },
    { changes: { add: 2, modify: 1, rename: 0 } }, { turns: '2' }, { reason: 'freeform' }, { event: 'answer' },
    { error: 'PROVIDER_ERROR_BODY_CANARY' }, { http: 900 }, { ms: Number.MAX_SAFE_INTEGER + 1 }]) {
    assert.deepEqual(audit.append(record(invalid)), refused, JSON.stringify(invalid));
  }
  assert.equal(jsonl(file), before);
  assert.ok(!before.includes('SECRET_QUERY_CANARY'));
});

test('rejects top-level and nested canaries; serializers and getters are not run', stored, t => {
  const { audit, file } = setup(t);
  assert.deepEqual(audit.append(record()), ok);
  const before = jsonl(file);
  for (const field of ['modelName', 'name', 'text', 'question', 'answer', 'errorBody', 'key', 'token', 'url', 'proposal']) {
    assert.deepEqual(audit.append(record({ [field]: `${field}_CANARY` })), refused);
  }
  for (const field of ['sw', 'changes']) {
    assert.deepEqual(audit.append(record({ [field]: { ...record()[field], note: `${field}_CANARY` } })), refused);
  }
  let called = false;
  const bad = record({ toJSON() { called = true; } });
  assert.deepEqual(audit.append(bad), refused);
  delete bad.toJSON;
  assert.deepEqual(audit.append(Object.defineProperty(bad, 'model', { get() { called = true; return 'CANARY'; } })), refused);
  assert.equal(called, false);
  assert.equal(jsonl(file), before);
  assert.ok(!before.includes('CANARY'));
});

test('logs sparse lifecycle metadata; missing metadata or bad factory inputs fail without creating a file', stored, t => {
  const { userData, file, audit } = setup(t), enabled = { v: 1, ts: stamp(), app: '1.3.4-alpha.1+build.7', event: 'enabled' };
  assert.deepEqual(createAudit({ userData, salt: Buffer.alloc(8) }).append(enabled), refused);
  assert.deepEqual(audit.append({ ...enabled, ts: undefined }), refused);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(audit.append(enabled), ok);
  assert.deepEqual(lines(jsonl(file)), [enabled]);
});

test('unsupported storage reports failure and creates nothing', t => {
  t.mock.property(process, 'platform', 'darwin');
  const { userData, audit } = setup(t);
  for (const op of ['append', 'prune', 'clear']) assert.deepEqual(audit[op](record()), refused);
  assert.deepEqual(fs.readdirSync(userData), []);
});

test('failed, short, read-only and permissive writes signal only failure and leave bytes and mode unchanged', stored, t => {
  const { audit, file } = setup(t);
  assert.deepEqual(audit.append(record()), ok);
  const before = jsonl(file), write = fs.writeSync;
  for (const fail of [() => { throw new Error('ENOSPC'); }, (fd, bytes, _, __, at) => write(fd, bytes, 0, 5, at)]) {
    t.mock.method(fs, 'writeSync', fail, { times: 1 });
    assert.deepEqual(audit.append(record()), refused);
    assert.equal(jsonl(file), before);
  }
  for (const mode of linux ? [0o400, 0o644] : [0o400]) { // Windows has only the read-only bit.
    fs.chmodSync(file, mode);
    assert.deepEqual(audit.append(record()), refused);
    assert.deepEqual(audit.prune(), refused);
    assert.deepEqual(audit.clear(), refused);
    assert.equal(fs.statSync(file).mode & 0o777, linux ? mode : 0o444);
    assert.equal(jsonl(file), before);
  }
});

test('all file operations refuse symlinks (including ancestors and dangling links), hard links and nonfiles', stored, t => {
  const { userData, audit, file } = setup(t), sentinel = path.join(userData, 'private');
  fs.writeFileSync(sentinel, 'UNCHANGED\n', { mode: 0o600 });
  const rejectAll = target => {
    assert.deepEqual(target.append(record()), refused);
    assert.deepEqual(target.prune(), refused);
    assert.deepEqual(target.clear(), refused);
  };
  const absent = path.join(userData, 'absent');
  for (const target of [sentinel, absent]) {
    fs.symlinkSync(target, file);
    rejectAll(audit);
    assert.ok(fs.lstatSync(file).isSymbolicLink());
    fs.unlinkSync(file);
  }
  assert.equal(fs.existsSync(absent), false);
  fs.linkSync(sentinel, file);
  rejectAll(audit);
  fs.unlinkSync(file);
  fs.mkdirSync(file);
  rejectAll(audit);
  fs.rmdirSync(file);
  const real = path.join(userData, 'real'), alias = path.join(userData, 'alias');
  fs.mkdirSync(path.join(real, 'nested'), { recursive: true });
  fs.symlinkSync(real, alias, 'junction'); // A plain directory link off Windows.
  for (const dir of [alias, path.join(alias, 'nested')]) rejectAll(createAudit({ userData: dir, salt }));
  assert.deepEqual(fs.readdirSync(real), ['nested']);
  assert.deepEqual(fs.readdirSync(path.join(real, 'nested')), []);
  assert.equal(jsonl(sentinel), 'UNCHANGED\n');
  if (!linux) return;
  fs.chmodSync(userData, 0o777);
  rejectAll(audit);
  assert.equal(fs.existsSync(file), false);
});

test('age-only prune keeps the 90-day boundary and discards invalid or partial records', stored, t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-21T00:00:00Z') });
  const { audit, file } = setup(t);
  for (const days of [91, 90, 0]) assert.deepEqual(audit.append(record({ ts: stamp(days) })), ok);
  const [, atCutoff, fresh] = jsonl(file).trimEnd().split('\n');
  fs.appendFileSync(file, fresh.replace('"v":1', '"v":1,"question":"DISK_CANARY"') + '\n' + 'x'.repeat(132000) + '\n' + fresh.slice(0, -1));
  assert.deepEqual(audit.prune(), ok);
  assert.equal(jsonl(file), `${atCutoff}\n${fresh}\n`);
  if (linux) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

for (const withOld of [false, true]) test(`${withOld ? 'combined' : 'size-only'} prune keeps the newest complete records within 10 MB`, stored, t => {
  const { audit, file } = setup(t), fresh = stamp(1), old = stamp(91);
  const make = (ts, ms) => JSON.stringify(record({ doc: storedDoc(salt), ts, ms })) + '\n';
  const originals = Array.from({ length: 24000 }, (_, i) => make(withOld && i % 3 === 0 ? old : fresh, i));
  fs.writeFileSync(file, originals.join(''), { mode: 0o600 });
  assert.ok(fs.statSync(file).size > cap);
  const keep = originals.filter(line => line.includes(fresh));
  let size = 0, start = keep.length;
  while (start && size + Buffer.byteLength(keep[start - 1]) <= cap) size += Buffer.byteLength(keep[--start]);
  assert.deepEqual(audit.prune(), ok);
  assert.equal(jsonl(file), keep.slice(start).join(''));
  assert.equal(fs.statSync(file).size, size);
  if (linux) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [filename]);
});

test('missing log is a no-op; clear removes all records and permits a fresh append', stored, t => {
  const { audit, file } = setup(t);
  assert.deepEqual(audit.prune(), ok);
  assert.deepEqual(audit.clear(), ok);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(audit.append(record()), ok);
  fs.copyFileSync(file, `${file}.prune`); // Interrupted compaction.
  assert.deepEqual(audit.clear(), ok);
  assert.equal(jsonl(file), '');
  assert.equal(fs.existsSync(`${file}.prune`), false);
  assert.deepEqual(audit.clear(), ok);
  assert.deepEqual(audit.append(record({ req: '11111111-2222-3333-4444-555555555555' })), ok);
  assert.equal(lines(jsonl(file)).length, 1);
});

test('confirmed Clear: cancel keeps rows; Clear leaves none, even after late writes', stored, async t => {
  const { audit, file } = setup(t), sent = record({ event: 'send' });
  delete sent.reason;
  assert.deepEqual(audit.append(sent), ok);
  const before = jsonl(file);
  const answer = response => ({ showMessageBox: async (_, options) => {
    assert.equal(options.cancelId, 0);
    assert.equal(options.defaultId, 0);
    return { response };
  } });
  assert.deepEqual(await audit.confirmClear(answer(0)), { ok: true, cancelled: true });
  assert.deepEqual(await audit.confirmClear({ showMessageBox: async () => { throw new Error('no window'); } }), refused);
  assert.equal(jsonl(file), before);
  assert.deepEqual(await audit.confirmClear(answer(1)), ok);
  assert.equal(jsonl(file), '');
  assert.deepEqual(audit.append(sent), refused); // Unrecorded send: the caller must not send.
  assert.equal(jsonl(file), '');
  assert.deepEqual(audit.append({ ...sent, event: 'answer' }), ok); // Late write: dropped, no warning.
  assert.equal(jsonl(file), '');
  assert.deepEqual(audit.append({ ...sent, req: '11111111-2222-3333-4444-555555555555' }), ok);
  assert.equal(lines(jsonl(file)).length, 1);
});

// Off Windows these emulate it, with the temp folder as the profile.
const asWindows = t => {
  const made = setup(t);
  if (!windows) {
    const home = process.env.HOME;
    process.env.HOME = path.dirname(made.userData);
    t.after(() => { process.env.HOME = home; });
    t.mock.property(process, 'platform', 'win32');
  }
  return { ...made, audit: createAudit({ userData: made.userData, salt }) };
};
const denied = (audit, event = record({ event: 'send', reason: undefined })) => {
  delete event.reason;
  assert.deepEqual(audit.append(event), refused);
};

test('Windows: a profile folder writes and prunes the log', stored, t => {
  const { audit, file } = asWindows(t);
  for (const days of [91, 0]) assert.deepEqual(audit.append(record({ ts: stamp(days) })), ok);
  assert.deepEqual(audit.prune(), ok); // Real Windows refuses the rename unless the handle is released first.
  assert.equal(lines(jsonl(file)).length, 1);
});

test('Windows: outside the profile, the profile itself and UNC paths are refused', stored, t => {
  const { userData, file, audit } = asWindows(t);
  const unc = windows ? `\\\\localhost\\${userData[0]}$${userData.slice(2)}` : `/${userData}`;
  denied(createAudit({ userData: unc, salt }));
  for (const home of [path.join(userData, 'other'), userData]) {
    fs.mkdirSync(home, { recursive: true });
    t.mock.method(os, 'homedir', () => home, { times: 1 });
    denied(audit);
  }
  t.mock.method(fs.realpathSync, 'native', () => '\\\\server\\share\\profile', { times: 1 }); // Redirected folder.
  denied(audit);
  assert.equal(fs.existsSync(file), false);
});

test('Windows: a swapped file or a non-exclusive create writes no row', stored, t => {
  const { audit, file } = asWindows(t);
  assert.deepEqual(audit.append(record()), ok);
  const before = jsonl(file), fstat = fs.fstatSync, lstat = fs.lstatSync;
  for (const key of ['dev', 'ino']) {
    t.mock.method(fs, 'fstatSync', (...args) => {
      const info = fstat(...args);
      info[key] += 1n;
      return info;
    }, { times: 1 });
    denied(audit);
  }
  let missed = false; // The log appears between the check and the create.
  t.mock.method(fs, 'lstatSync', (target, ...args) => {
    if (target !== file || missed) return lstat(target, ...args);
    missed = true;
    throw Object.assign(new Error('gone'), { code: 'ENOENT' });
  });
  denied(audit);
  assert.equal(missed, true);
  assert.equal(jsonl(file), before);
});

test('Windows: two app instances appending at once lose no reported row', stored, async t => {
  const { userData, file } = setup(t), start = Date.now() + 1000;
  const script = `
    const [mod, userData, event, start] = process.argv.slice(1);
    const { createAudit } = require(mod);
    if (process.platform !== 'win32') Object.defineProperty(process, 'platform', { value: 'win32' });
    const audit = createAudit({ userData, salt: Buffer.alloc(32, 7) });
    while (Date.now() < +start);
    let good = 0;
    for (let i = 0; i < 2000; i++) if (audit.append(JSON.parse(event)).ok) good++;
    console.log(good);`;
  const env = windows ? process.env : { ...process.env, HOME: path.dirname(userData) };
  const args = ['-e', script, require.resolve('../ai-audit'), userData, JSON.stringify(record()), String(start)];
  const run = async () => Number((await promisify(execFile)(process.execPath, args, { env })).stdout);
  const [a, b] = await Promise.all([run(), run()]);
  assert.ok(a && b);
  assert.equal(lines(jsonl(file)).length, a + b);
});

test('packaged app includes the audit writer', () => {
  assert.ok(require('../package.json').build.files.includes('ai-audit.js'));
});
