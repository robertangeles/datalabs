const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecretFile } = require('../db');

const key = 'ai:openai:oauth', db = 'db:postgres:fake@loopback:5432/test', api = 'ai:openai:apiKey';
const pair = n => ({ access_token: `synthetic-access-${n}`, refresh_token: `synthetic-refresh-${n}`, expires_in: 5 });
const accepted = { signedIn: true }, off = { signedIn: false }, again = { ...off, error: 'Sign in again' };
const auth = async () => ({ code: 'synthetic-code', verifier: 'synthetic-verifier', redirectUri: 'http://127.0.0.1:19879/synthetic-callback' });
const testCipher = (s, prefix = 'v11') => Buffer.concat([Buffer.from(prefix), Buffer.from(s).reverse()]);

async function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'siwc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'secrets.json'), store = createSecretFile(file);
  await Promise.all([store.put(db, () => 'synthetic-db-cipher'), store.put(api, () => 'synthetic-api-cipher')]);
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const safeStorage = {
    isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptStringAsync: async s => testCipher(s),
    decryptStringAsync: async b => ({ result: b.subarray(3).reverse().toString() }),
  };
  const calls = []; let now = 10000;
  const post = async (...args) => { calls.push(args); return pair(calls.length); };
  const { createOfflineSession } = require('../ai-oauth-session');
  const open = (options = {}) => createOfflineSession({ store, safeStorage, post, now: () => now, platform: 'linux', ...options });
  return { file, store, safeStorage, calls, open, read, expire: () => { now += 5000; } };
}

test('secret store removes the exact key in its shared queue and returns the removed value', async t => {
  const { file, store, read } = await setup(t);
  assert.equal((await Promise.all([store.put(key, async () => 'cipher'), store.remove(key), store.put(db, () => 'updated')]))[1], 'cipher');
  assert.equal(createSecretFile(file).get(key), undefined);
  assert.deepEqual(read(), { [db]: 'updated', [api]: 'synthetic-api-cipher' });
});

test('exchange and rotation store one ciphertext pair, report status only, and survive restart', async t => {
  const { file, store, safeStorage, calls, open, read, expire } = await setup(t);
  const session = open();
  assert.deepEqual(await session.signIn(auth), accepted);
  assert.deepEqual(calls[0].slice(0, 2), ['token', { grant_type: 'authorization_code', client_id: 'offline-public-client', code: (await auth()).code, code_verifier: (await auth()).verifier, redirect_uri: (await auth()).redirectUri }]);
  const old = read()[key];
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(await open({ store: createSecretFile(file) }).status(), accepted);
  expire();
  assert.deepEqual(await session.status(), off);
  assert.deepEqual(await session.refresh(), accepted);
  assert.deepEqual(calls[1].slice(0, 2), ['token', { grant_type: 'refresh_token', client_id: 'offline-public-client', refresh_token: pair(1).refresh_token }]);
  assert.deepEqual(JSON.parse((await safeStorage.decryptStringAsync(Buffer.from(store.get(key), 'base64'))).result), { accessToken: pair(2).access_token, refreshToken: pair(2).refresh_token, expiresAt: 20000 });
  assert.equal(JSON.stringify(read()).includes(old), false);
  assert.deepEqual(await session.signOut(), off);
  assert.deepEqual(calls[2].slice(0, 2), ['revoke', { client_id: 'offline-public-client', token: pair(2).refresh_token, token_type_hint: 'refresh_token' }]);
  assert.deepEqual(read(), { [db]: 'synthetic-db-cipher', [api]: 'synthetic-api-cipher' });
});

for (const kind of ['no-keyring', 'basic_text', 'native-fallback']) test(`refuses ${kind} ciphertext`, async t => {
  const { store, safeStorage, calls, open } = await setup(t);
  const session = open();
  if (kind === 'no-keyring') safeStorage.isAsyncEncryptionAvailable = async () => false;
  if (kind === 'basic_text') safeStorage.getSelectedStorageBackend = () => 'basic_text';
  if (kind === 'native-fallback') safeStorage.encryptStringAsync = async s => testCipher(s, 'v10');
  assert.deepEqual(await session.signIn(auth), again);
  assert.equal(store.get(key), undefined);
  if (kind !== 'native-fallback') assert.equal(calls.length, 0);
  await store.put(key, () => testCipher(JSON.stringify({ accessToken: 'fake-a', refreshToken: 'fake-r', expiresAt: 15000 }), 'v10').toString('base64'));
  const restarted = open();
  assert.deepEqual(await restarted.status(), off);
  assert.deepEqual(await restarted.refresh(), again);
  assert.equal(store.get(key), undefined);
});

for (const kind of ['expired refresh', 'invalid provider reply', 'failed replacement write', 'failed revoke', 'failed removal', 'failed deletion and revoke']) test(kind, async t => {
  const { file, store, open, read } = await setup(t);
  assert.deepEqual(await open().signIn(auth), accepted);
  const before = read(), rename = fs.renameSync, retained = kind === 'failed deletion and revoke';
  if (retained) t.mock.method(fs, 'renameSync', (from, to) => {
    if (to === file) throw Object.assign(new Error('unwritable'), { code: 'EIO' });
    return rename(from, to);
  });
  if (kind === 'failed removal') fs.writeFileSync(file, '{');
  const calls = [];
  const session = open({ store: { ...store,
    put: kind === 'failed replacement write' ? async () => { throw Error(pair(1).access_token); } : store.put,
  }, post: async endpoint => {
    calls.push(endpoint);
    if (kind === 'invalid provider reply') return { ...pair(2), expires_in: -1 };
    if (kind === 'failed replacement write') return pair(2);
    throw Error([pair(1).refresh_token, (await auth()).redirectUri, (await auth()).code].join(' '));
  } });
  if (kind === 'failed revoke') assert.deepEqual(await session.signOut(), off);
  else if (kind === 'failed removal' || retained) assert.deepEqual(await session.signOut(), { ...off, error: 'Could not delete sign-in credentials.' });
  else assert.deepEqual(await session.refresh(), again);
  assert.deepEqual(await session.status(), off);
  const fresh = () => open({ store: createSecretFile(file) });
  if (kind === 'failed removal') assert.equal(fs.readFileSync(file, 'utf8'), '{');
  else if (retained) {
    t.mock.restoreAll();
    assert.deepEqual(calls, ['revoke']); assert.deepEqual(read(), before);
    assert.deepEqual(await fresh().status(), off);
    assert.deepEqual(await fresh().refresh(), again);
    assert.deepEqual(await fresh().signIn(auth), accepted); assert.deepEqual(await fresh().status(), accepted);
  } else assert.equal(createSecretFile(file).get(key), undefined);
});

for (const method of ['signIn', 'refresh']) test(`failed ${method} blocks restoration even when deletion fails`, async t => {
  const { file, store, open, read } = await setup(t);
  assert.deepEqual(await open().signIn(auth), accepted);
  const before = read();
  const session = open({ store: { ...store, remove: async () => { throw new Error('unwritable'); } }, post: async () => { throw new Error('refused'); } });
  assert.deepEqual(await session[method](auth), { ...off, error: 'Could not delete sign-in credentials.' });
  assert.deepEqual(read(), before);
  assert.deepEqual(await open({ store: createSecretFile(file) }).status(), off);
});

for (const method of ['signIn', 'refresh']) test(`late ${method} does not resurrect a signed-out session`, async t => {
  const { file, open } = await setup(t);
  if (method === 'refresh') assert.deepEqual(await open().signIn(auth), accepted);
  const release = Promise.withResolvers(), started = Promise.withResolvers();
  const session = open({ post: async endpoint => {
    if (endpoint === 'revoke') return;
    started.resolve();
    return release.promise;
  } });
  const operation = session[method](auth);
  await started.promise;
  assert.deepEqual(await session.signOut(), off);
  release.resolve(pair(2));
  assert.deepEqual(await operation, off);
  assert.equal(createSecretFile(file).get(key), undefined);
});

test('sign-out takes and revokes a rotation already queued for disk', async t => {
  const { file, store, open, calls } = await setup(t);
  assert.deepEqual(await open().signIn(auth), accepted);
  const queued = Promise.withResolvers(), release = Promise.withResolvers();
  const session = open({ store: { ...store, put: (name, produce) => store.put(name, async () => {
    queued.resolve(); await release.promise; return produce();
  }) } });
  const rotated = session.refresh();
  await queued.promise;
  const out = session.signOut();
  release.resolve();
  assert.deepEqual(await rotated, off);
  assert.deepEqual(await out, off);
  assert.equal(calls.at(-1)[1].token, pair(2).refresh_token);
  assert.equal(createSecretFile(file).get(key), undefined);
});
