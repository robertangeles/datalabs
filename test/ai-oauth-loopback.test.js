const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createServer, get } = require('node:http');
const { networkInterfaces } = require('node:os');
const test = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { authorizeOffline } = require('../ai-oauth-loopback');

// Capture the browser handoff. The fake provider and callback traffic stay on loopback.
function start(options) {
  const { promise: opened, resolve: open } = Promise.withResolvers();
  const grant = authorizeOffline({ shell: { openExternal: open }, timeoutMs: 2000, ...options });
  grant.catch(() => {}); // A negative case can settle before its HTTP response arrives.
  return { grant, opened: Promise.race([opened.then(value => new URL(value)), grant]) };
}

function callback(authorize, params = {}) {
  const url = new URL(authorize.searchParams.get('redirect_uri'));
  assert.equal(url.protocol, 'http:');
  assert.equal(url.hostname, '127.0.0.1');
  url.search = new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'fake-code', ...params });
  return url;
}

function statusAt(url, options = {}) {
  return new Promise((resolve, reject) => get(url, { agent: false, ...options }, res => {
    res.resume();
    resolve(res.statusCode);
  }).on('error', reject));
}

const fake = createServer((req, res) => {
  const authorize = new URL(req.url, 'https://oauth.invalid');
  if (authorize.pathname !== '/authorize' || authorize.searchParams.get('code_challenge_method') !== 'S256') {
    return res.writeHead(400).end();
  }
  res.writeHead(302, { Location: callback(authorize).href }).end();
});
test.before(() => new Promise((resolve, reject) => {
  fake.once('error', reject).listen(0, '127.0.0.1', resolve);
}));
test.after(() => new Promise(resolve => fake.close(resolve)));

async function fakeRedirect(authorize) {
  const response = await fetch(`http://127.0.0.1:${fake.address().port}${authorize.pathname}${authorize.search}`, { redirect: 'manual' });
  assert.equal(response.status, 302);
  return new URL(response.headers.get('location'));
}

async function complete() {
  const { opened, grant } = start();
  const authorize = await opened;
  const redirect = await fakeRedirect(authorize);
  const response = await fetch(redirect);
  assert.equal(response.status, 200);
  assert.ok(!(await response.text()).includes('fake-code'));
  return { authorize, redirect, grant: await grant };
}

test('hands a fixed HTTPS authorize URL to the system browser with fresh PKCE S256 material', async () => {
  const first = await complete();
  const second = await complete();
  const { authorize, redirect, grant } = first;
  assert.equal(authorize.origin + authorize.pathname, 'https://oauth.invalid/authorize');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('client_id'), 'offline-public-client');
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(authorize.searchParams.has('client_secret'), false);
  assert.match(grant.verifier, /^[A-Za-z0-9_-]{43,128}$/);
  assert.equal(authorize.searchParams.get('code_challenge'), createHash('sha256').update(grant.verifier).digest('base64url'));
  assert.equal(redirect.hostname, '127.0.0.1');
  assert.ok(Number(redirect.port) > 0);
  assert.match(redirect.pathname, /^\/[A-Za-z0-9_-]{22,}$/);
  assert.match(authorize.searchParams.get('state'), /^[A-Za-z0-9_-]{22,}$/);
  assert.ok(Buffer.from(authorize.searchParams.get('state'), 'base64url').length >= 16);
  assert.equal(grant.code, 'fake-code');
  assert.equal(grant.redirectUri, `${redirect.origin}${redirect.pathname}`);
  assert.notEqual(grant.verifier, second.grant.verifier);
  assert.notEqual(redirect.pathname, second.redirect.pathname);
  assert.notEqual(authorize.searchParams.get('state'), second.authorize.searchParams.get('state'));
});

for (const [name, params] of [
  ['wrong state', { state: 'X'.repeat(22) }],
  ['short state', { state: 'wrong' }],
  ['provider denial', { code: '', error: 'synthetic denial' }],
  ['provider error with a non-empty code', { code: 'fake-code', error: 'synthetic denial' }],
]) {
  test(`${name} closes the listener without handing off a code`, async () => {
    const { opened, grant } = start();
    const authorize = await opened;
    const redirect = await fakeRedirect(authorize);
    for (const [key, value] of Object.entries(params)) redirect.searchParams.set(key, value);
    const response = await fetch(redirect);
    assert.equal(response.status, 400);
    assert.equal(await response.text(), 'Sign-in callback refused.');
    await assert.rejects(grant, /callback refused/);
    await assert.rejects(statusAt(callback(authorize)), { code: 'ECONNREFUSED' });
  });
}

test('duplicate state or code is not an unambiguous grant', async () => {
  for (const key of ['state', 'code']) {
    const { opened, grant } = start();
    const redirect = callback(await opened);
    redirect.searchParams.append(key, redirect.searchParams.get(key));
    assert.equal((await fetch(redirect)).status, 400);
    await assert.rejects(grant, /callback refused/);
  }
});

test('the listener refuses a second callback, even with a different code', async () => {
  const { authorize, redirect } = await complete();
  await assert.rejects(statusAt(redirect), { code: 'ECONNREFUSED' });
  await assert.rejects(statusAt(callback(authorize, { code: 'different-code' })), { code: 'ECONNREFUSED' });
});

test('a replay on a fresh listener with stale state cannot hand off a code', async () => {
  const first = await complete();
  const { opened, grant } = start();
  const redirect = callback(await opened, { state: first.redirect.searchParams.get('state'), code: first.grant.code });
  assert.equal((await fetch(redirect)).status, 400);
  await assert.rejects(grant, /callback refused/);
});

test('the fake provider consumes a code once; replay cannot store a second synthetic token', async () => {
  const first = await complete();
  const fresh = await complete();
  const issued = new Map([[first.grant.code, first.authorize.searchParams.get('code_challenge')]]);
  const stored = [];
  const exchange = ({ code, verifier }) => {
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    if (issued.get(code) !== challenge) throw new Error('invalid_grant');
    issued.delete(code);
    stored.push('synthetic-token');
  };
  assert.throws(() => exchange(fresh.grant), /invalid_grant/);
  assert.deepEqual(stored, []);
  exchange(first.grant);
  assert.throws(() => exchange(first.grant), /invalid_grant/);
  assert.deepEqual(stored, ['synthetic-token']);
});

test('wrong path or method is refused without consuming the callback', async () => {
  const { opened, grant } = start();
  const redirect = callback(await opened);
  assert.equal((await fetch(new URL('/unexpected', redirect))).status, 404);
  assert.equal((await fetch(redirect, { method: 'POST' })).status, 405);
  assert.equal((await fetch(redirect)).status, 200);
  assert.equal((await grant).code, 'fake-code');
});

test('a non-loopback peer cannot submit a valid callback', {
  skip: process.platform === 'win32' && 'Windows CI returns EADDRNOTAVAIL when connecting to loopback from a non-loopback address.',
}, async t => {
  const source = Object.values(networkInterfaces()).flat().find(ip => ip.family === 'IPv4' && !ip.address.startsWith('127.'));
  if (!source) return t.skip('No non-loopback IPv4 address available for binding.');
  const { opened, grant } = start();
  const authorize = await opened;
  const status = await statusAt(callback(authorize, { code: 'outside-loopback' }), {
    localAddress: source.address, headers: { 'X-Forwarded-For': '127.0.0.1' },
  });
  assert.equal(status, 403);
  assert.equal((await fetch(callback(authorize))).status, 200);
  assert.equal((await grant).code, 'fake-code');
});

test('the deadline closes the listener and refuses a late callback', async () => {
  const { opened, grant } = start({ timeoutMs: 100 });
  const redirect = callback(await opened);
  await assert.rejects(grant, /callback timed out/);
  await assert.rejects(statusAt(redirect), { code: 'ECONNREFUSED' });
});

test('the listener refuses a callback past deadline even if the timer has not run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { opened, grant } = start({ timeoutMs: 50 });
  const redirect = callback(await opened);
  await delay(65);
  assert.equal((await fetch(redirect)).status, 410);
  await assert.rejects(grant, /callback timed out/);
});

test('the default deadline is 120 seconds and an override cannot extend it', { timeout: 5000 }, async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const timeoutMs of [undefined, 240_000]) {
    const { opened, grant } = start({ timeoutMs });
    const redirect = callback(await opened);
    t.mock.timers.tick(119_999);
    assert.equal(await statusAt(new URL('/not-the-callback', redirect)), 404);
    t.mock.timers.tick(1);
    await assert.rejects(grant, /callback timed out/);
    await assert.rejects(statusAt(redirect), { code: 'ECONNREFUSED' });
  }
});

test('a failed system-browser launch closes the listener without exposing its URL in the error', async () => {
  let redirect;
  const grant = authorizeOffline({ shell: { async openExternal(value) {
    redirect = callback(new URL(value));
    throw new Error(value);
  } } });
  await assert.rejects(grant, { message: 'Could not open system browser.' });
  await assert.rejects(statusAt(redirect), { code: 'ECONNREFUSED' });
});
