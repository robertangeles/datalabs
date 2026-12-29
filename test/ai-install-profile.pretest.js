// run: node --test test/ai-install-profile.pretest.js: the single-install profile hides and refuses OpenRouter; ordinary preview is unchanged. No network.
const nodeTest = require('node:test'), assert = require('node:assert/strict');
const { createAiFirstRun } = require('../ai-first-run.js'), { createAiSetup } = require('../ai-setup.js');
const { createAiCredentials } = require('../ai-credentials.js'), { createAiSessions } = require('../ai-sessions.js');
const P = require('../ai-providers.js'), OPTS = require('../options-store.js');
const test = (name, fn) => nodeTest(name, { skip: process.platform !== 'linux' }, fn);

const NOW = Date.parse('2026-12-26T00:00:00Z');
const doc = { createElement: tag => ({ tag, style: {}, kids: [], get firstChild() { return this.kids[0]; }, ownerDocument: doc, setAttribute() {}, append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } }) };
const all = el => [el, ...el.kids.flatMap(all)];
const profile = async (on, run, openRouter = false) => {
  const flags = { ARCHOS_AI_SINGLE_INSTALL: on, ARCHOS_AI_SINGLE_OPENROUTER: openRouter };
  const was = Object.fromEntries(Object.keys(flags).map(flag => [flag, process.env[flag]]));
  for (const [flag, enabled] of Object.entries(flags)) {
    if (enabled) process.env[flag] = '1'; else delete process.env[flag];
  }
  try { return await run(); } finally {
    for (const [flag, value] of Object.entries(was)) {
      if (value === undefined) delete process.env[flag]; else process.env[flag] = value;
    }
  }
};
const pickerIds = () => { // the real first-run picker, fed the cards main puts on the page
  const root = doc.createElement('div');
  createAiFirstRun(root, { ai: {}, cards: P.pageCards(P.PROVIDER_TERMS), on: true });
  return all(root).filter(e => e.tag === 'button' && e.textContent.startsWith('Open')).map(e => e.textContent.toLowerCase());
};
const consent = id => ({ 'ai.on': true, 'ai.disclosure': { version: OPTS.disclosureVersion }, 'ai.terms': { [id]: { version: P.PROVIDER_TERMS[id].version } } });

test('profile: OpenRouter leaves the picker and options; ordinary preview keeps it', async () => {
  assert.deepEqual(await profile(true, pickerIds), ['openai']);
  assert.deepEqual(await profile(false, pickerIds), ['openai', 'openrouter']);
  const terms = { openrouter: { version: 1 }, openai: { version: 1 } };
  assert.deepEqual(Object.keys((await profile(true, () => P.pageOptions({ 'ai.terms': terms })))['ai.terms']), ['openai']);
  assert.deepEqual(Object.keys((await profile(false, () => P.pageOptions({ 'ai.terms': terms })))['ai.terms']), ['openrouter', 'openai']);
});

test('private Linux preview: picker offers OpenRouter without allowing inactive routes', async () => {
  await profile(true, () => {
    assert.deepEqual(pickerIds(), ['openai', 'openrouter']);
    assert.equal(P.isProviderSelectable('openrouter'), true);
    assert.equal(P.isProviderSelectable('local'), true);
    assert.equal(P.isProviderSelectable('openai', 'openai-siwc'), false);
    assert.equal(P.isProviderSelectable('xai', 'xai-oauth'), false);
    assert.equal(P.isProviderSelectable('meta'), false);
    for (const provider of ['anthropic', 'google', 'xai', 'meta']) assert.equal(P.pageCards(P.PROVIDER_TERMS)[provider], undefined);
  }, true);
});

test('profile: main refuses OpenRouter terms, credentials and preview', async () => {
  await profile(true, async () => {
    assert.equal(P.isProviderSelectable('openrouter'), false);
    let confirmed = 0;
    const setup = createAiSetup({ now: () => NOW, read: () => OPTS.clean({ 'ai.on': true, 'ai.disclosure': { version: OPTS.disclosureVersion } }), write() {}, confirm: async () => ++confirmed });
    assert.ok((await setup.acceptTerms('openrouter')).error);
    assert.equal(confirmed, 0);
    const touched = [], keep = () => { touched.push(1); return { ok: true }; };
    const ai = createAiCredentials({ read: () => consent('openrouter'), now: () => NOW, keyring: async () => true, getSecret: keep, setSecret: keep, revokeSecret: keep });
    for (const [name, arg] of [['ai:status', { provider: 'openrouter' }], ['ai:setKey', { provider: 'openrouter', key: 'fixture42' }], ['ai:revokeKey', { provider: 'openrouter' }]]) {
      assert.ok((await ai.handlers[name](arg)).error, name);
    }
    assert.equal(await ai.binding('openrouter'), null);
    assert.deepEqual(touched, []);
    const sessions = createAiSessions({ confirmSend: async () => assert.fail('no dialog'), noKey: async () => false, admission: { invalidate() {} }, audit: {}, app: 't', docPath: () => undefined });
    assert.ok((await sessions.preview('d', { model: {}, provider: 'openrouter', modelName: 'a/b', mode: 'ask', question: 'q' })).error);
  });
});
