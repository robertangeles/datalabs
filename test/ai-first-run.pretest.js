// run: node --test test/ai-first-run.pretest.js: first-run setup against the real main contract, on a synthetic clean profile. No app, no network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createAiFirstRun, AI_RESTARTED } = require('../ai-first-run.js'), { createAiSetup } = require('../ai-setup.js');
const { createAiAdmission } = require('../ai-admission.js'), { createAiSessions } = require('../ai-sessions.js');
const { PROVIDER_TERMS, isProviderSelectable } = require('../ai-providers.js'), OPTS = require('../options-store.js');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), NOW = Date.parse('2026-12-25T00:00:00Z');

const doc = { createElement: tag => ({ tag, style: {}, kids: [], get firstChild() { return this.kids[0]; }, get children() { return this.kids; }, ownerDocument: doc, focus() { doc.activeElement = this; }, setAttribute() {}, append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } }) };
const all = el => [el, ...el.kids.flatMap(all)];

function rig({ answers = [], ai, cards = PROVIDER_TERMS, previous, on, off = async () => ({ ok: true }), fail } = {}) {
  const r = { disk: {}, asked: [], calls: [], done: [], root: doc.createElement('div') };
  const main = createAiSetup({ now: () => NOW, read: () => OPTS.clean(r.disk), off, write: v => { if (r.fail) throw new Error('disk'); r.disk = v; }, confirm: async d => { r.asked.push(d); return answers.shift() ?? false; } });
  const bridge = ai || { enable: (...a) => { r.calls.push(['enable', ...a]); return main.enable(); }, acceptTerms: (...a) => { r.calls.push(['acceptTerms', ...a]); return main.acceptTerms(...a); }, turnOff: () => main.turnOff() };
  r.fail = fail;
  createAiFirstRun(r.root, { ai: bridge, cards, previous, on, done: id => r.done.push(id) });
  r.text = () => all(r.root).map(e => e.textContent).filter(Boolean).join('\n');
  r.find = name => all(r.root).find(e => e.tag === 'button' && e.textContent === name);
  r.click = name => { assert.ok(!r.find(name).disabled, name); return r.find(name).onclick(); };
  r.pick = id => { const s = all(r.root).find(e => e.tag === 'select'); s.value = id; s.onchange(); };
  return r;
}

test('a clean profile offers Local and Cloud, and choosing or cancelling asks main nothing', () => {
  const r = rig();
  for (const choice of ['Local', 'Cloud']) { r.click(choice); r.click('Cancel'); }
  assert.match(r.text(), /Cancelled\. Nothing was changed/);
  assert.deepEqual([r.calls, r.disk], [[], {}]);
});

test('F10 wording: every card is shown whole, warning first, with sources and date', () => {
  const r = rig();
  r.click('Cloud');
  for (const id of ['anthropic', 'openai', 'google', 'xai', 'openrouter']) {
    const c = PROVIDER_TERMS[id];
    r.pick(id);
    for (const part of [c.text, c.sourceUrl, c.retentionSourceUrl || '', c.logsSourceUrl || '', `Checked ${c.checked}`]) assert.ok(r.text().includes(part), `${id}: ${part}`);
  }
  r.pick('google');
  assert.match(all(r.root).find(e => e.textContent === PROVIDER_TERMS.google.text).textContent, /^Warning: Google may use/);
  const ids = all(r.root).filter(e => e.tag === 'option').map(e => e.value);
  assert.deepEqual(ids, ['anthropic', 'openai', 'google', 'xai', 'openrouter'], 'unverified routes and Meta are not offered');
  r.click('Cancel'); r.click('Local');
  assert.match(r.text(), /may log them or forward them elsewhere/);
});

test('cancelling the main dialog leaves the assistant off and nothing stored', async () => {
  const r = rig({ answers: [false] });
  r.click('Cloud'); await r.click('Continue');
  assert.deepEqual([r.disk, r.done, r.asked.length], [{}, [], 1]);
  assert.match(r.text(), /was not turned on/);
});

test('declined terms are reported as on but not accepted', async () => {
  const r = rig({ answers: [true, false] });
  r.click('Cloud'); await r.click('Continue');
  assert.deepEqual([r.disk['ai.on'], r.disk['ai.terms'], r.done], [true, {}, []]);
  assert.match(r.text(), /is on, but the data terms for Anthropic were not accepted/);
});

test('declined terms, then Turn off: off on disk, no confirmation, and a later send makes no network call', async () => {
  const dials = [], audit = { append: async () => ({ ok: true }) };
  let r;
  const admission = createAiAdmission({ app: '1.0.0', audit, binding: async provider => r.disk['ai.on'] ? { provider, host: 'api.openai.com', value: 'synthetic' } : null,
    send: async () => { dials.push(1); return { status: 200, bodyText: '{}' }; } });
  const sessions = createAiSessions({ admission, audit, app: '1.0.0' });
  r = rig({ answers: [true, false], off: sessions.off });
  r.click('Cloud'); await r.click('Continue');
  const before = await sessions.preview('doc', { model: { name: 'Shop', e: [], r: [] }, provider: 'openai', modelName: 'synthetic-model', mode: 'ask', question: 'Hi' });
  assert.ok(before.previewId, before.error);
  await r.click('Turn off');
  assert.equal(r.disk['ai.on'], false);
  assert.ok(r.disk['ai.disclosure'], 'saved acknowledgement is kept');
  assert.equal(r.asked.length, 2, 'turning off asks nothing');
  assert.ok((await sessions.send('doc', before.previewId)).error);
  assert.deepEqual(dials, []);
  assert.match(r.text(), /AI Assistant is off\./);
  assert.equal(r.find('Turn off'), undefined);
});

test('Turn off is offered when saved on, and after acceptance', async () => {
  assert.ok(rig({ on: true }).find('Turn off'));
  const r = rig({ answers: [true, true] });
  assert.equal(r.find('Turn off'), undefined);
  r.click('Cloud'); await r.click('Continue');
  await r.click('Turn off');
  assert.equal(r.disk['ai.on'], false);
});

test('a failed save reports an error, still stops sends, and Turn off stays available', async () => {
  let stopped = 0;
  const r = rig({ answers: [true, false], off: async () => { stopped++; return { ok: true }; } });
  r.click('Cloud'); await r.click('Continue');
  r.fail = true;
  await r.click('Turn off');
  assert.deepEqual([r.disk['ai.on'], stopped], [true, 1]);
  assert.match(r.text(), /could not be saved/);
  assert.doesNotMatch(r.text(), /is off\./);
  assert.ok(!r.find('Turn off').disabled);
  r.click('Cloud'); r.click('Cancel');
  assert.ok(r.find('Turn off'), 'still offered after looking again');
});

test('Local follows main: accepted only once its route is enabled', async () => {
  const r = rig({ answers: [true, true] }), open = isProviderSelectable('local');
  r.click('Local'); await r.click('Continue');
  assert.deepEqual([r.asked.length, Object.keys(r.disk['ai.terms']), r.done], open ? [2, ['local'], ['local']] : [1, [], []]);
  assert.match(r.text(), open ? /terms accepted for the local model/ : /terms for the local model were not accepted/);
});

test('acceptance sends only a provider id and stores only versions and times', async () => {
  const r = rig({ answers: [true, true] });
  r.click('Cloud'); r.pick('google'); await r.click('Continue');
  const ts = new Date(NOW).toISOString();
  assert.deepEqual(r.calls, [['enable'], ['acceptTerms', 'google']]);
  assert.deepEqual(r.disk, { ...OPTS.defaults(), 'ai.on': true, 'ai.disclosure': { version: OPTS.disclosureVersion, ts }, 'ai.terms': { google: { version: PROVIDER_TERMS.google.version, ts } } });
  assert.deepEqual(r.done, ['google']);
  assert.ok(!r.text().includes(AI_RESTARTED), 'nothing to restart on a first run');
});

test('restart notice: shown only when an accepted provider replaces another', async () => {
  for (const [previous, answers, shown] of [['openai', [true, true], true], ['anthropic', [true, true], false], ['openai', [true, false], false]]) {
    const r = rig({ previous, answers });
    r.click('Cloud'); await r.click('Continue');
    assert.equal(r.text().includes(AI_RESTARTED), shown, `${previous} ${answers}`);
  }
});

test('missing handlers, malformed replies and a missing card fail closed; controls lock while main asks', async () => {
  for (const enable of [async () => { throw new Error('No handler /secret/path'); }, async () => undefined, async () => ({ ok: 'yes' })]) {
    const r = rig({ ai: { enable, acceptTerms: () => assert.fail('must not be reached') } });
    r.click('Local');
    const next = r.find('Continue'), cancel = r.find('Cancel'), wait = r.click('Continue');
    assert.ok(next.disabled && cancel.disabled);
    await wait;
    assert.match(r.text(), /was not turned on/);
    assert.doesNotMatch(r.text(), /secret/);
  }
  const r = rig({ cards: {} });
  r.click('Local');
  assert.ok(r.find('Continue').disabled);
});

test('dormant: no page or main script loads it, and it has no generic write or storage', () => {
  for (const f of ['index.html', 'main.js', 'preload.js', 'options-dialog.js', 'shell.js', 'app.js']) assert.doesNotMatch(src(f), /ai-first-run|createAiFirstRun/, f);
  assert.doesNotMatch(src('ai-first-run.js'), /optionsSet|localStorage|sessionStorage|indexedDB|innerHTML/);
});

test('Cloud credential entry is locked until a successful availability check', async () => {
  for (const [reply, expected, enabled] of [
    [{ configured: false, unavailable: true }, /^Secure storage is unavailable\. Unlock your OS keyring and reopen Options, or press Back and choose Local\. Connection not tested\.$/m, false],
    [{ configured: false, cloudUnavailable: true }, /^Cloud is unavailable in this session\. Check your network, then close and reopen DataLabs, or press Back and choose Local\. Connection not tested\.$/m, false],
    [{ error: 'AI key operation failed' }, /Could not check/, false],
    [{ configured: false }, /No saved API key/, true],
  ]) {
    let finish, writes = 0;
    const r = rig({ ai: { enable: async () => ({ ok: true }), acceptTerms: async () => ({ ok: true }),
      status: () => new Promise(resolve => { finish = resolve; }), setKey: () => { writes++; } } });
    r.click('Cloud'); r.pick('openrouter'); await r.click('Continue');
    const key = all(r.root).find(el => el.type === 'password'), save = r.find('Save key');
    assert.ok(key.disabled && save.disabled, 'disabled before the asynchronous check completes');
    finish(reply); await new Promise(setImmediate);
    assert.match(r.text(), expected);
    assert.match(r.text(), /Connection not tested/);
    assert.equal(key.disabled, !enabled);
    assert.equal(save.disabled, key.disabled);
    if (!enabled) {
      await save.onclick(); key.onkeydown({ key: 'Enter', preventDefault() {} });
      assert.equal(writes, 0);
    }
  }
});

test('a saved Cloud key is offered for replacement, not called connected', async () => {
  const r = rig({ ai: { enable: async () => ({ ok: true }), acceptTerms: async () => ({ ok: true }), status: async () => ({ configured: true }) } });
  r.click('Cloud'); r.pick('openrouter'); await r.click('Continue');
  await new Promise(setImmediate);
  assert.ok(!r.find('Replace key').disabled);
  assert.equal(all(r.root).find(el => el.type === 'password').placeholder, 'New key (replaces the saved key)');
  assert.doesNotMatch(r.text(), /\bConnected\b/);
  assert.match(r.text(), /^API key saved\. Connection not tested\.$/m);
});

test('the Cloud chooser starts on the provider in use', () => {
  const picked = using => {
    const root = doc.createElement('div');
    createAiFirstRun(root, { ai: {}, cards: PROVIDER_TERMS, on: true, using });
    all(root).find(e => e.tag === 'button' && e.textContent === 'Cloud').onclick();
    return all(root).find(e => e.tag === 'select').value;
  };
  assert.deepEqual(['openai', 'xai', 'local', ''].map(picked), ['openai', 'xai', 'anthropic', 'anthropic']);
});
