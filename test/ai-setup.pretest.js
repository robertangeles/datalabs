// run: node --test test/ai-setup.pretest.js: main-owned AI consent (C1), generic-write denial, dormant preload contract.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const { createAiSetup, DISCLOSURE } = require('../ai-setup.js'), OPTS = require('../options-store.js'), { PROVIDER_TERMS } = require('../ai-providers.js');
const src = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8'), NOW = Date.parse('2026-12-25T00:00:00Z'), TS = new Date(NOW).toISOString();

function rig({ answer = true, during, fail, table, now = () => NOW } = {}) {
  const r = { disk: {}, asked: [], writes: 0 };
  r.api = createAiSetup({
    now, ...(table && { table }), read: () => OPTS.clean(r.disk),
    write: next => { if (fail) throw new Error('disk'); r.writes++; r.disk = next; },
    confirm: async d => { r.asked.push(d); during?.(r); if (answer instanceof Error) throw answer; return answer; },
  });
  return r;
}
const enabled = { 'ai.on': true, 'ai.disclosure': { version: OPTS.disclosureVersion, ts: TS } };

test('enable asks with main-owned text and stores only version and time', async () => {
  const r = rig();
  assert.deepEqual(await r.api.enable({ version: 99 }), { ok: true });
  assert.equal(r.asked[0].detail, DISCLOSURE);
  assert.match(DISCLOSURE, /Tables you have not classified are sent\. Classify or exclude anything sensitive first\./);
  assert.deepEqual(OPTS.aiPart(OPTS.clean(r.disk)), { ...enabled, 'ai.terms': {}, 'ai.localPort': 0, 'ai.localModel': '' });
});

test('cancel, dialog failure, truthy non-true answer and failed save write nothing', async () => {
  for (const o of [{ answer: false }, { answer: new Error('x') }, { answer: 'yes' }, { fail: true }]) {
    const r = rig(o);
    assert.ok((await r.api.enable()).error);
    assert.equal(r.writes, 0);
  }
});

test('only one consent dialog is open at a time, and closing it frees the next', async () => {
  const r = rig();
  r.disk = { ...enabled, 'ai.on': false };
  const [first, ...rest] = await Promise.all([r.api.enable(), r.api.enable(), r.api.enable()]);
  assert.deepEqual(first, { ok: true });
  assert.ok(rest.every(x => x.error));
  assert.equal(r.asked.length, 1);
  const both = await Promise.all([r.api.acceptTerms('openai'), r.api.acceptTerms('anthropic')]);
  assert.ok(both[1].error);
  assert.equal(r.asked.length, 2);
  assert.deepEqual(await r.api.acceptTerms('anthropic'), { ok: true });
});

test('terms: once per provider and version; a new version asks again', async () => {
  const table = { ...PROVIDER_TERMS }, r = rig({ table });
  r.disk = enabled;
  await r.api.acceptTerms('anthropic'); await r.api.acceptTerms('anthropic');
  assert.equal(r.asked.length, 1);
  assert.ok(r.asked[0].detail.startsWith(PROVIDER_TERMS.anthropic.text));
  assert.deepEqual(r.disk['ai.terms'], { anthropic: { version: 2, ts: TS } });
  table.anthropic = { ...table.anthropic, version: 3 };
  await r.api.acceptTerms('anthropic');
  assert.equal(r.asked.length, 2);
  assert.equal(r.disk['ai.terms'].anthropic.version, 3);
});

test('terms: every accept dialog fits a 400 px high screen (1280x800 at 2x)', async () => {
  const r = rig({ now: () => Date.parse('2026-12-26T00:00:00Z') });
  r.disk = enabled;
  for (const p of ['anthropic', 'openai', 'google', 'xai', 'openrouter', 'local']) await r.api.acceptTerms(p);
  assert.equal(r.asked.length, 6);
  for (const { message, detail } of r.asked) {
    // Measured on Linux: at least 62 characters and 19 px a line, plus 99 px for the title and buttons.
    const lines = detail.split('\n').flatMap(p => p.split(' ').reduce((out, w) => (out.at(-1) + ' ' + w).length > 62 ? [...out, w] : [...out.slice(0, -1), (out.at(-1) + ' ' + w).trim()], ['']));
    assert.ok(99 + 19 * lines.length <= 400, `${message} ${lines.length} lines`);
  }
});

test('terms: off, stale, disabled or unknown routes are refused without a dialog', async () => {
  const off = rig();
  assert.ok((await off.api.acceptTerms('openai')).error);
  const stale = rig({ now: () => Date.parse('2027-06-01') }), r = rig();
  stale.disk = r.disk = enabled;
  assert.ok((await stale.api.acceptTerms('openai')).error);
  for (const p of ['openai-siwc', 'xai-oauth', 'meta', 'meta-muse-code', 'google-paid', '__proto__', undefined]) assert.ok((await r.api.acceptTerms(p)).error, String(p));
  assert.equal(off.asked.length + stale.asked.length + r.asked.length, 0);
});

test('terms: the enabled local route asks once with its own text', async () => {
  const r = rig();
  r.disk = enabled;
  await r.api.acceptTerms('local'); await r.api.acceptTerms('local');
  assert.equal(r.asked.length, 1);
  assert.ok(r.asked[0].detail.startsWith(PROVIDER_TERMS.local.text));
  assert.deepEqual(r.disk['ai.terms'], { local: { version: 2, ts: TS } });
});

test('terms: feature state and version are rechecked at commit', async () => {
  const table = { ...PROVIDER_TERMS };
  for (const during of [r => { r.disk = {}; }, () => { table.openai = { ...table.openai, version: 9 }; }]) {
    const r = rig({ during, table });
    r.disk = enabled;
    assert.ok((await r.api.acceptTerms('openai')).error);
    assert.equal(r.writes, 0);
  }
});

test('stored consent: only {version, ts} is kept, and a stale disclosure loads as off', () => {
  const bad = { version: 1, ts: TS, text: 'x' };
  assert.equal(OPTS.clean({ ...enabled, 'ai.disclosure': bad })['ai.on'], false);
  assert.equal(OPTS.clean({ ...enabled, 'ai.disclosure': { version: OPTS.disclosureVersion + 1, ts: TS } })['ai.on'], false);
  assert.deepEqual(OPTS.clean({ 'ai.terms': { openai: bad } })['ai.terms'], {});
});

test('generic options:set keeps the stored ai subtree', async () => {
  const body = src('main.js').match(/'options:set': async v => \{[\s\S]*?\n  \},/)[0];
  let written;
  const set = vm.runInNewContext(`({ ${body} })`, { OPTS, options: () => OPTS.defaults(), dataFile: f => f, writeAtomic: (_, t) => { written = JSON.parse(t); } })['options:set'];
  await set({ ...OPTS.defaults(), ...enabled, 'ai.terms': { openai: { version: 1, ts: TS } } });
  assert.deepEqual(OPTS.aiPart(written), OPTS.aiPart(OPTS.defaults()));
});

test('preload forwards no attestation, and main wires ai for installed Linux and Windows or a source preview, with MCP in the preview only', () => {
  let api; const sent = [];
  vm.runInNewContext(src('preload.js'), { require: () => ({ contextBridge: { exposeInMainWorld: (_, a) => { api = a; } }, ipcRenderer: { invoke: (...a) => sent.push(a), on() {} } }) });
  api.ai.enable({ version: 1 }); api.ai.acceptTerms('openai', { version: 1 }); api.ai.turnOff({ version: 1 });
  assert.deepEqual(sent, [['ai:enable'], ['ai:acceptTerms', 'openai'], ['ai:turnOff']]);
  const gate = src('main.js').match(/const preview = [\s\S]*?closeAiDoc = ai\.closeDoc;\r?\n  \}/)[0];
  const wired = (isPackaged, platform, env) => {
    let got = 'none';
    const scope = { app: { isPackaged, getPath() {} }, process: { platform, env: { ARCHOS_AI_PREVIEW: env } }, handlers: {}, closeAiDoc: null, openDocs: 0, dialog: 0, safeStorage: 0, win: 0, options: 0, writeAtomic: 0, dataFile: 0, getSecret: 0, setSecret: 0, secretFile: 0,
      require: () => ({ createAiHandlers: o => { got = o.mcp ? 'ai+mcp' : 'ai'; return {}; } }) };
    vm.runInNewContext(gate, scope);
    return got;
  };
  for (const env of [undefined, '1']) {
    assert.equal(wired(true, 'linux', env), 'ai'); assert.equal(wired(true, 'win32', env), 'ai');
    assert.equal(wired(true, 'darwin', env), 'none');
  }
  assert.equal(wired(false, 'linux', '1'), 'ai+mcp'); assert.equal(wired(false, 'linux', undefined), 'none');
});
