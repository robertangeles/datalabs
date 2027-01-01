const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path');
test('private OpenRouter Send binds consent to the measured broker and cancels pending approval', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'send-'));
  t.after(() => fs.rmSync(root, { recursive: true, maxRetries: 5 }));
  const config = require('../build/qa-openrouter').stageOpenRouter(path.join(root, 'app'));
  const { createOpenRouterSend } = require(path.join(config.stage, 'ai-openrouter-send'));
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const controller = new AbortController();
  const proof = async fields => {
    if (fields.purpose === 'consent') controller.abort();
    const payload = JSON.stringify({ ...fields, subject: 'offline', expiresAt: Date.now() + 15000 });
    return { payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') };
  };
  const options = { ...config, issuerKey: publicKey.export({ type: 'spki', format: 'pem' }), proof };
  await assert.rejects(createOpenRouterSend({ ...options, subject: 'other' }), /QA access refused/);
  const adapter = await createOpenRouterSend({ ...options, subject: 'offline' });
  t.after(adapter.close);
  const { provider, model, value, send } = adapter, binding = { provider, host: 'openrouter.ai', value };
  const request = require('../ai-providers').WIRES.openrouter.request('Sales', [], model, 'ask');
  const attempt = (target, body, key) => send(target, { ...request, body }, { ...binding, value: key }, controller.signal);
  for (const args of [['openai', request.body, value], [provider, '', value], [provider, request.body, 'different']])
    assert.ok((await attempt(...args)).error);
  assert.equal(controller.signal.aborted, false);
  assert.ok((await attempt(provider, request.body, value)).error);
  assert.equal(controller.signal.aborted, true);
});
