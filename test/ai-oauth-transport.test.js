const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { authorizeOffline } = require('../ai-oauth-loopback');

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-tls-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-days', '1', '-subj', '/CN=oauth.invalid', '-addext', 'subjectAltName=DNS:oauth.invalid', '-keyout', 'key', '-out', 'cert'], { cwd: dir, stdio: 'ignore' });
  const cert = fs.readFileSync(path.join(dir, 'cert'));
  const seen = [];
  let mode = 200, sink = 0, handshakes = 0, next;
  const server = https.createServer({ key: fs.readFileSync(path.join(dir, 'key')), cert }, (req, res) => {
    if (req.url === '/sink') ++sink;
    let body = '';
    req.setEncoding('utf8').on('data', c => { body += c; }).on('end', () => {
      seen.push({ url: req.url, host: req.headers.host, auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(body)) });
      next?.(); next = undefined;
      if (mode) res.writeHead(mode, { Location: '/sink' }).end(JSON.stringify({ access_token: 'synthetic-a2', refresh_token: 'synthetic-r2', expires_in: 5, error: body }));
    });
  });
  server.on('connection', () => ++handshakes);
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.close(); server.closeAllConnections(); });
  const port = server.address().port, base = `https://oauth.invalid:${port}`;
  const open = (overrides = {}) => require('../ai-oauth-transport').createOfflinePost({ port, ca: cert, ...overrides });
  return { base, open, seen, setMode: v => { mode = v; }, sink: () => sink, handshakes: () => handshakes, observe: () => new Promise(resolve => { next = resolve; }) };
}

const cases = [
  ['token', { grant_type: 'authorization_code', code: 'synthetic-code-canary' }],
  ['token', { grant_type: 'refresh_token', refresh_token: 'synthetic-refresh-canary' }],
  ['revoke', { token: 'synthetic-revoke-canary' }],
];
test('only the allowlisted TLS host receives form bodies; 3xx, untrusted cert and another host never forward them', async t => {
  const f = await fixture(t);
  for (const [endpoint, fields] of cases) {
    await f.open()(endpoint, fields);
    const record = f.seen.at(-1);
    assert.deepEqual(record, { url: `/${endpoint}`, host: new URL(f.base).host, auth: undefined, form: fields });
    const count = f.seen.length, connections = f.handshakes();
    await assert.rejects(f.open({ [`${endpoint}Url`]: f.base.replace('oauth.invalid', 'other.invalid') + '/' + endpoint })(endpoint, fields), { message: 'OAuth request failed.' });
    assert.equal(f.handshakes(), connections);
    await assert.rejects(f.open({ ca: undefined })(endpoint, fields), { message: 'OAuth request failed.' });
    assert.equal(f.seen.length, count);
    for (const status of [301, 302, 303, 307, 308]) {
      f.setMode(status);
      await assert.rejects(f.open()(endpoint, fields), { message: 'OAuth request failed.' });
      assert.equal(f.sink(), 0);
    }
    f.setMode(200);
  }
  assert.equal(f.seen.length, 18);
});

test('sign-out closes the pending callback before its timeout', { timeout: 5000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-abort-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const opened = Promise.withResolvers();
  const session = require('../ai-oauth-session').createOfflineSession({
    store: require('../db').createSecretFile(path.join(dir, 'secrets.json')),
    safeStorage: { isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret' },
    post: async () => assert.fail('No exchange expected'),
  });
  const pending = session.signIn(signal => authorizeOffline({ signal, timeoutMs: 1000, shell: { openExternal: async url => opened.resolve(new URL(url).searchParams.get('redirect_uri')) } }));
  const callback = await opened.promise;
  assert.deepEqual(await session.signOut(), { signedIn: false });
  await assert.rejects(fetch(callback), { name: 'TypeError' });
  assert.deepEqual(await pending, { signedIn: false });
});

test('real loopback PKCE exchange is status-only; refusal, absent revoke and timeout still delete locally', async t => {
  const f = await fixture(t);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oauth-cycle-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'secrets.json'), key = 'ai:openai:oauth';
  const { createSecretFile } = require('../db');
  const { createOfflineSession } = require('../ai-oauth-session');
  const safeStorage = { isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async s => Buffer.concat([Buffer.from('v11'), Buffer.from(s).reverse()]),
    decryptStringAsync: async b => ({ result: b.subarray(3).reverse().toString() }), getSelectedStorageBackend: () => 'gnome_libsecret' };
  let redirect;
  const authorize = signal => authorizeOffline({ signal, shell: { openExternal: async url => {
    const params = new URL(url).searchParams;
    redirect = params.get('redirect_uri');
    const callback = new URL(redirect);
    callback.search = new URLSearchParams({ state: params.get('state'), code: 'synthetic-code-canary' });
    assert.equal((await fetch(callback)).status, 200);
  } } });
  for (const mode of ['reject', 'none', 'timeout']) {
    f.setMode(200);
    const store = createSecretFile(file);
    const post = f.open(mode === 'none' ? { revokeUrl: null } : {});
    const session = createOfflineSession({ store, safeStorage, post });
    assert.deepEqual(await session.signIn(authorize), { signedIn: true });
    assert.deepEqual(f.seen.at(-1).form.redirect_uri, redirect);
    assert.equal(f.seen.at(-1).form.code, 'synthetic-code-canary');
    assert.match(f.seen.at(-1).form.code_verifier, /^[\w-]{43,}$/);
    f.setMode(mode === 'timeout' ? 0 : 400);
    const count = f.seen.length;
    const onWire = mode === 'timeout' ? f.observe() : null;
    const signOut = session.signOut();
    if (onWire) { await onWire; assert.equal(createSecretFile(file).get(key), undefined); }
    assert.deepEqual(await signOut, { signedIn: false });
    assert.equal(createSecretFile(file).get(key), undefined);
    assert.equal(f.seen.length - count, mode === 'none' ? 0 : 1);
  }
});
