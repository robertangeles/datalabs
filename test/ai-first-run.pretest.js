// run: node --test test/ai-first-run.pretest.js: first-run setup against the real main contract, on a synthetic clean profile. No app, no network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createAiFirstRun, AI_RESTARTED } = require('../ai-first-run.js'), { createAiSetup } = require('../ai-setup.js');
const { PROVIDER_TERMS, isProviderSelectable } = require('../ai-providers.js'), OPTS = require('../options-store.js');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), NOW = Date.parse('2026-12-25T00:00:00Z');

const doc = { createElement: tag => ({ tag, style: {}, kids: [], ownerDocument: doc, setAttribute() {}, append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; } }) };
const all = el => [el, ...el.kids.flatMap(all)];

function rig({ answers = [], ai, cards = PROVIDER_TERMS, previous } = {}) {
  const r = { disk: {}, asked: [], calls: [], done: [], root: doc.createElement('div') };
  const main = createAiSetup({ now: () => NOW, read: () => OPTS.clean(r.disk), write: v => { r.disk = v; }, confirm: async d => { r.asked.push(d); return answers.shift() ?? false; } });
  const bridge = ai || { enable: (...a) => { r.calls.push(['enable', ...a]); return main.enable(); }, acceptTerms: (...a) => { r.calls.push(['acceptTerms', ...a]); return main.acceptTerms(...a); } };
  createAiFirstRun(r.root, { ai: bridge, cards, previous, done: id => r.done.push(id) });
  r.text = () => all(r.root).map(e => e.textContent).filter(Boolean).join('\n');
  r.find = name => all(r.root).find(e => e.tag === 'button' && e.textContent === name);
  r.click = name => { assert.ok(!r.find(name).disabled, name); return r.find(name).onclick(); };
  r.pick = id => { const s = all(r.root).find(e => e.tag === 'select'); s.value = id; s.onchange(); };
  return r;
}

test('a clean profile offers Local and Hosted, and choosing or cancelling asks main nothing', () => {
  const r = rig();
  for (const choice of ['Local', 'Hosted']) { r.click(choice); r.click('Cancel'); }
  assert.match(r.text(), /Cancelled\. Nothing was changed/);
  assert.deepEqual([r.calls, r.disk], [[], {}]);
});

test('F10 wording: every card is shown whole, warning first, with sources and date', () => {
  const r = rig();
  r.click('Hosted');
  for (const id of ['anthropic', 'openai', 'google', 'xai', 'meta']) {
    const c = PROVIDER_TERMS[id];
    r.pick(id);
    for (const part of [c.text, c.sourceUrl, c.retentionSourceUrl || '', `Checked ${c.checked}`]) assert.ok(r.text().includes(part), `${id}: ${part}`);
  }
  r.pick('google');
  assert.match(all(r.root).find(e => e.textContent === PROVIDER_TERMS.google.text).textContent, /^Warning: Google may use/);
  const ids = all(r.root).filter(e => e.tag === 'option').map(e => e.value);
  assert.deepEqual(ids, ['anthropic', 'openai', 'google', 'xai', 'meta'], 'unverified routes are not offered');
  r.click('Cancel'); r.click('Local');
  assert.match(r.text(), /may log them or forward them elsewhere/);
});

test('cancelling the main dialog leaves the assistant off and nothing stored', async () => {
  const r = rig({ answers: [false] });
  r.click('Hosted'); await r.click('Continue');
  assert.deepEqual([r.disk, r.done, r.asked.length], [{}, [], 1]);
  assert.match(r.text(), /was not turned on/);
});

test('declined terms are reported as on but not accepted', async () => {
  const r = rig({ answers: [true, false] });
  r.click('Hosted'); await r.click('Continue');
  assert.deepEqual([r.disk['ai.on'], r.disk['ai.terms'], r.done], [true, {}, []]);
  assert.match(r.text(), /is on, but the data terms for Anthropic were not accepted/);
});

test('Local follows main: accepted only once its route is enabled', async () => {
  const r = rig({ answers: [true, true] }), open = isProviderSelectable('local');
  r.click('Local'); await r.click('Continue');
  assert.deepEqual([r.asked.length, Object.keys(r.disk['ai.terms']), r.done], open ? [2, ['local'], ['local']] : [1, [], []]);
  assert.match(r.text(), open ? /terms accepted for the local model/ : /terms for the local model were not accepted/);
});

test('acceptance sends only a provider id and stores only versions and times', async () => {
  const r = rig({ answers: [true, true] });
  r.click('Hosted'); r.pick('google'); await r.click('Continue');
  const ts = new Date(NOW).toISOString();
  assert.deepEqual(r.calls, [['enable'], ['acceptTerms', 'google']]);
  assert.deepEqual(r.disk, { ...OPTS.defaults(), 'ai.on': true, 'ai.disclosure': { version: 1, ts }, 'ai.terms': { google: { version: PROVIDER_TERMS.google.version, ts } } });
  assert.deepEqual(r.done, ['google']);
  assert.ok(!r.text().includes(AI_RESTARTED), 'nothing to restart on a first run');
});

test('restart notice: shown only when an accepted provider replaces another', async () => {
  for (const [previous, answers, shown] of [['openai', [true, true], true], ['anthropic', [true, true], false], ['openai', [true, false], false]]) {
    const r = rig({ previous, answers });
    r.click('Hosted'); await r.click('Continue');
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

test('dormant: no page or main script loads it, and it has no generic write, key field or storage', () => {
  for (const f of ['index.html', 'main.js', 'preload.js', 'options-dialog.js', 'shell.js', 'app.js']) assert.doesNotMatch(src(f), /ai-first-run|createAiFirstRun/, f);
  assert.doesNotMatch(src('ai-first-run.js'), /optionsSet|localStorage|sessionStorage|indexedDB|'input'|password|innerHTML/);
});
