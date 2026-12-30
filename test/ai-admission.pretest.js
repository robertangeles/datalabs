// run: node --test test/ai-admission.pretest.js: one-use reviewed bytes, synthetic key, no network.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createAiAdmission } = require('../ai-admission.js'), { createAudit } = require('../ai-audit.js');

const KEY = 'k'.repeat(16), BODY = '{"q":"hello"}';
const REQ = { provider: 'openai', model: 'synthetic-model', path: '/v1/responses', body: BODY };

function rig({ keys = [KEY, KEY], appends = [], reply = { status: 200, bodyText: `echo ${KEY}` }, during, lookup } = {}) {
  const r = { dials: [], rows: [] };
  r.api = createAiAdmission({
    app: '1.0.0',
    binding: async () => { const value = keys.shift(); lookup?.(keys.length); return value ? { value } : null; },
    audit: { append: async row => { r.rows.push(row); during?.(r); return { ok: appends.shift() ?? true }; } },
    send: async (provider, wire) => { r.dials.push(wire.body); if (reply instanceof Error) throw reply; return reply; },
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
    [{ during: r => r.api.invalidate('doc') }, r => r.api.send('doc', r.id)],
  ]) {
    const r = rig(opts);
    assert.ok((await run(r)).error);
    assert.deepEqual(r.dials, []);
    // A committed send row must be closed: nothing left the machine.
    if (r.rows.length && opts.appends === undefined) {
      assert.deepEqual(r.rows.map(x => [x.event, x.error]), [['send', undefined], ['cancelled', 'cancelled']]);
    }
  }
});

test('an abort during the log write closes the send row as cancelled', async () => {
  const abort = new AbortController();
  const r = rig({ during: () => abort.abort() });
  assert.ok((await r.api.send('doc', r.id, abort.signal)).error);
  assert.deepEqual(r.dials, []);
  assert.deepEqual(r.rows.map(x => x.event), ['send', 'cancelled']);
});

test('a document changed during the final credential lookup is not sent', async () => {
  let changed = false;
  const r = rig({ lookup: remaining => { changed = remaining === 0; } });
  assert.ok((await r.api.send('doc', r.id, undefined, undefined, async () => !changed)).error);
  assert.deepEqual(r.dials, []);
  assert.deepEqual(r.rows.map(x => x.event), ['send', 'cancelled']);
});

test('HTTP and transport failures are logged as errors, not answers', async () => {
  for (const [reply, error, http] of [
    [{ status: 401, bodyText: '{}' }, 'auth', 401],
    [{ status: 403, bodyText: '{}' }, 'auth', 403],
    [{ status: 429, bodyText: '{}' }, 'rate', 429],
    [{ status: 500, bodyText: '{}' }, 'server', 500],
    [{ error: { class: 'timeout', msg: 'timed out' } }, 'timeout', undefined],
    [new Error('boom'), 'server', undefined],
  ]) {
    const r = rig({ reply });
    await r.api.send('doc', r.id);
    const last = r.rows[1];
    assert.deepEqual([last.event, last.error, last.http], ['error', error, http]);
  }
  const ok = rig();
  await ok.api.send('doc', ok.id);
  assert.deepEqual([ok.rows[1].http, ok.rows[1].bytes_in, ok.rows[1].error], [200, `echo ${KEY}`.length, undefined]);
});

test('Local progress masks complete credentials and holds unfinished candidates before IPC', async () => {
  const server = { host: '127.0.0.1', port: 8080 }, seen = [];
  const secret = 'sk-' + 'synthetic'.repeat(3);
  const api = createAiAdmission({
    localServer: () => server, binding: async () => server, audit: { append: async () => ({ ok: true }) },
    send: async (_, { partial }) => {
      for (const value of [secret, "PASSWORD 'synthetic phrase'", 'token is synthetic123', 'http://user:synthetic@host',
        'password:\nsynthetic123', "IDENTIFIED BY\n'synthetic phrase'", 'ghp_' + 'synthetic'.repeat(3)]) {
        for (let i = 1; i <= value.length; i++) partial('Readable text ' + value.slice(0, i));
      }
      partial(`Readable text ${secret} done`);
      return { error: { class: 'server', msg: 'cut off' } };
    },
  });
  const { previewId } = api.preview('doc', { ...REQ, provider: 'local' });
  await api.send('doc', previewId, new AbortController().signal, text => seen.push(text));
  assert.equal(seen.at(-1), 'Readable text [redacted] done');
  assert.ok(seen.every(text => text.startsWith('Readable text') && !text.includes('syn')));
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

test('the real audit writer accepts both rows on Linux and Windows and blocks the dial elsewhere', async () => {
  const userData = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'adm-'));
  let dials = 0;
  const api = createAiAdmission({
    app: '1.0.0', binding: async () => ({ value: KEY }), audit: createAudit({ userData, salt: Buffer.alloc(32) }),
    send: async () => { dials++; return { status: dials > 1 ? 429 : 200, bodyText: '{}' }; },
  });
  const out = await api.send('doc', api.preview('doc', REQ).previewId);
  const supported = ['linux', 'win32'].includes(process.platform);
  if (supported) assert.equal((await api.send('doc', api.preview('doc', REQ).previewId)).warning, undefined);
  assert.equal(dials, supported ? 2 : 0);
  if (supported) assert.equal(out.warning, undefined);
  fs.rmSync(userData, { recursive: true, force: true });
});
