const test = require('node:test');
const assert = require('node:assert');
const { createAiCredentials } = require('../ai-credentials.js');
const { TARGETS, PROVIDER_TERMS, isProviderSelectable } = require('../ai-providers.js');
const OPTS = require('../options-store.js');

const PROVIDER = Object.keys(TARGETS).find(p => p !== 'local' && isProviderSelectable(p));
const OTHER = Object.keys(TARGETS).find(p => p !== 'local' && p !== PROVIDER);
const KEY = 'sk-fake-0123456789WXYZ';
const NOW = Date.parse(PROVIDER_TERMS[PROVIDER].checked);
const consent = () => ({
  'ai.on': true, 'ai.disclosure': { version: OPTS.disclosureVersion },
  'ai.terms': { [PROVIDER]: { version: PROVIDER_TERMS[PROVIDER].version } },
});

function fake({ options = consent(), ring = true, secrets = {}, onGet = () => {}, ...rest } = {}) {
  const calls = [], state = { options };
  const ai = createAiCredentials({
    read: () => state.options, now: () => NOW,
    keyring: async () => { calls.push('keyring'); return ring; },
    getSecret: async name => { calls.push(`get ${name}`); onGet(state); return secrets[name] ?? null; },
    setSecret: async (name, value) => { calls.push(`set ${name}`); secrets[name] = value; return { ok: true }; },
    revokeSecret: async name => { calls.push(`revoke ${name}`); delete secrets[name]; return { ok: true }; },
    ...rest,
  });
  return { ai, calls, secrets, h: ai.handlers };
}

test('off: no keyring call of any kind', async () => {
  const { ai, calls, h } = fake({ options: { ...consent(), 'ai.on': false } });
  for (const name of Object.keys(h)) assert.deepStrictEqual(await h[name]({ provider: PROVIDER, key: KEY }), { error: 'off' });
  assert.strictEqual(await ai.binding(PROVIDER), null);
  assert.deepStrictEqual(calls, []);
});

test('set, status, bind and revoke use only the provider slot and never return the key', async () => {
  const { ai, calls, h } = fake();
  assert.deepStrictEqual(await h['ai:setKey']({ provider: PROVIDER, key: KEY }), { ok: true });
  assert.deepStrictEqual(await h['ai:status']({ provider: PROVIDER }), { configured: true, lastFour: 'WXYZ' });
  assert.deepStrictEqual(await ai.binding(PROVIDER), { provider: PROVIDER, host: TARGETS[PROVIDER].host, value: KEY });
  assert.deepStrictEqual(await h['ai:revokeKey']({ provider: PROVIDER }), { ok: true });
  assert.strictEqual(await ai.binding(PROVIDER), null);
  assert.ok(calls.every(c => c === 'keyring' || c.endsWith(` ai:${PROVIDER}`)), calls.join());
  assert.deepStrictEqual(Object.keys(h), ['ai:status', 'ai:setKey', 'ai:revokeKey']);
});

test('OpenRouter Options status does not reveal any part of a saved key', async () => {
  const { h } = fake({ secrets: { 'ai:openrouter': 'synthetic-fixture-42' } });
  assert.deepStrictEqual(await h['ai:status']({ provider: 'openrouter' }), { configured: true });
});

test('binding does not fall back to another slot, or read without terms', async () => {
  const secrets = { [`ai:${OTHER}`]: KEY, [`db:${PROVIDER}`]: KEY };
  assert.strictEqual(await fake({ secrets }).ai.binding(PROVIDER), null);
  for (const options of [{ ...consent(), 'ai.terms': {} }, { ...consent(), 'ai.disclosure': null }]) {
    const { ai, calls } = fake({ options, secrets: { [`ai:${PROVIDER}`]: KEY } });
    assert.strictEqual(await ai.binding(PROVIDER), null);
    assert.deepStrictEqual(calls, []);
  }
});

test('consent withdrawn during the keyring read gives nothing', async () => {
  const off = state => { state.options = { ...state.options, 'ai.on': false }; };
  const secrets = { [`ai:${PROVIDER}`]: KEY };
  assert.strictEqual(await fake({ secrets, onGet: off }).ai.binding(PROVIDER), null);
  assert.deepStrictEqual(await fake({ secrets, onGet: off }).h['ai:status']({ provider: PROVIDER }), { error: 'off' });
});

test('no keyring or a failing one is a safe unavailable state', async () => {
  const { ai, calls, h } = fake({ ring: false });
  assert.deepStrictEqual(await h['ai:status']({ provider: PROVIDER }), { configured: false, unavailable: true });
  assert.deepStrictEqual(await h['ai:setKey']({ provider: PROVIDER, key: KEY }), { error: 'API key not saved: no OS keyring available' });
  assert.strictEqual(await ai.binding(PROVIDER), null);
  assert.ok(calls.every(c => c === 'keyring'));
  const broken = fake({ getSecret: async () => { throw new Error(KEY); } });
  assert.deepStrictEqual(await broken.h['ai:status']({ provider: PROVIDER }), { error: 'AI key operation failed' });
  assert.strictEqual(await broken.ai.binding(PROVIDER), null);
});

test('a loopback-only launch cannot configure or use a hosted key', async () => {
  const provider = 'openrouter';
  const { ai, calls, h } = fake({ cloudAvailable: () => false, options: {
    ...consent(), 'ai.terms': { [provider]: { version: PROVIDER_TERMS[provider].version } },
  }, secrets: { [`ai:${provider}`]: KEY } });
  assert.deepStrictEqual(await h['ai:status']({ provider }), { configured: false, cloudUnavailable: true });
  assert.match((await h['ai:setKey']({ provider, key: KEY })).error, /Cloud is unavailable/);
  assert.strictEqual(await ai.binding(provider), null);
  assert.deepStrictEqual(calls, []);
});

test('bad renderer arguments reach no keyring', async () => {
  const { calls, h } = fake();
  const bad = [undefined, null, 'x', {}, { provider: 'local' }, { provider: `db:${PROVIDER}` }, { provider: 'constructor' },
    { provider: PROVIDER, host: 'evil.test' }, Object.create({ provider: PROVIDER }), { get provider() { return PROVIDER; } }];
  for (const v of bad) assert.deepStrictEqual(await h['ai:status'](v), { error: 'Invalid AI request' });
  for (const key of ['short', 'x'.repeat(513), 'line\nbreak-key', 7]) assert.deepStrictEqual(await h['ai:setKey']({ provider: PROVIDER, key }), { error: 'Invalid AI request' });
  assert.deepStrictEqual(calls, []);
});

test('retired providers cannot read, change or bind a saved key, even with saved terms', async () => {
  for (const provider of ['anthropic', 'google', 'xai', 'meta']) {
    const options = { ...consent(), 'ai.terms': { [provider]: { version: 1 } } };
    const { ai, calls, h } = fake({ options, secrets: { [`ai:${provider}`]: KEY } });
    for (const op of ['ai:status', 'ai:revokeKey', 'ai:setKey']) {
      assert.deepStrictEqual(await h[op](op === 'ai:setKey' ? { provider, key: KEY } : { provider }), { error: 'Invalid AI request' });
    }
    assert.strictEqual(await ai.binding(provider), null);
    assert.deepStrictEqual(calls, []);
  }
});
