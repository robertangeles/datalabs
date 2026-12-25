// run: node --test test/ai-admission.pretest.js: one-use reviewed bytes, synthetic key, no network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createAiAdmission } = require('../ai-admission.js'), { createAudit } = require('../ai-audit.js');

const KEY = 'synthetic-key-123', BODY = '{"q":"hello"}';
const REQ = { provider: 'openai', model: 'synthetic-model', path: '/v1/responses', body: BODY };

function rig({ keys = [KEY, KEY], appends = [], reply = { status: 200, bodyText: `echo ${KEY}` }, during } = {}) {
  const r = { dials: [], rows: [] };
  r.api = createAiAdmission({
    app: '1.0.0',
    binding: async () => { const value = keys.shift(); return value ? { value } : null; },
    audit: { append: async row => { r.rows.push(row); during?.(r); return { ok: appends.shift() ?? true }; } },
    send: async (provider, wire) => { r.dials.push(wire.body); return reply; },
  });
  r.id = r.api.preview('doc', REQ).previewId;
  return r;
}

test('the reviewed bytes leave once, after the send row, and the key is redacted', async () => {
  const r = rig();
  const out = await r.api.send('doc', r.id);
  assert.deepEqual(r.dials, [BODY]);
  assert.deepEqual(r.rows.map(x => x.event), ['send', 'answer']);
  assert.ok(!out.bodyText.includes(KEY) && !out.warning);
  assert.ok((await r.api.send('doc', r.id)).error);
  assert.equal(r.dials.length, 1);
});

test('wrong id, wrong doc, invalidated, off or failed audit all dial nothing', async () => {
  for (const [opts, run] of [
    [{}, r => r.api.send('doc', 'made-up')],
    [{}, r => r.api.send('other', r.id)],
    [{}, r => { r.api.invalidate('doc'); return r.api.send('doc', r.id); }],
    [{ keys: [null] }, r => r.api.send('doc', r.id)],
    [{ keys: [KEY, null] }, r => r.api.send('doc', r.id)], // consent withdrawn during the log write
    [{ keys: [KEY, 'another-key-456'] }, r => r.api.send('doc', r.id)],
    [{ appends: [false] }, r => r.api.send('doc', r.id)],
    [{ during: r => r.api.preview('doc', REQ) }, r => r.api.send('doc', r.id)],
  ]) {
    const r = rig(opts);
    assert.ok((await run(r)).error);
    assert.deepEqual(r.dials, []);
  }
});

test('a body holding the key is refused', async () => {
  const r = rig();
  const { previewId } = r.api.preview('doc', { ...REQ, body: `{"q":"${KEY}"}` });
  assert.ok((await r.api.send('doc', previewId)).error);
  assert.deepEqual(r.dials, []);
});

test('a log failure after the answer returns it redacted with a warning', async () => {
  const r = rig({ appends: [true, false] });
  const out = await r.api.send('doc', r.id);
  assert.ok(out.bodyText && !out.bodyText.includes(KEY));
  assert.match(out.warning, /log could not be updated/);
});

test('the real audit writer accepts both rows on Linux and blocks the dial elsewhere', async () => {
  const userData = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'adm-'));
  let dials = 0;
  const api = createAiAdmission({
    app: '1.0.0', binding: async () => ({ value: KEY }), audit: createAudit({ userData, salt: Buffer.alloc(32) }),
    send: async () => { dials++; return { status: 200, bodyText: '{}' }; },
  });
  const out = await api.send('doc', api.preview('doc', REQ).previewId);
  assert.equal(dials, process.platform === 'linux' ? 1 : 0);
  if (process.platform === 'linux') assert.equal(out.warning, undefined);
  fs.rmSync(userData, { recursive: true, force: true });
});
