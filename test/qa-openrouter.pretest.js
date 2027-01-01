'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');
const { generateKeyPairSync, sign } = require('node:crypto');
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process');

if (require.main !== module && path.basename(process.argv[1]) === 'qa-openrouter.js') {
  // Preload the network recorder in the real child without adding a product injection option.
  const fork = cp.fork;
  cp.fork = (file, args, options) => fork(file, args, { ...options,
    execArgv: [...options.execArgv, `--allow-fs-read=${__dirname}`, '--require', __filename] });
} else if (require.main !== module) {
  let calls = 0;
  require('./fake-openrouter-qa')((options, body) => {
    assert.equal(++calls, 1);
    assert.ok(Object.hasOwn(options.agent, 'createConnection'));
    assert.throws(() => options.agent.createConnection(), /Offline QA/);
    assert.equal(options.path, '/api/v1/chat/completions');
    return { bodyText: JSON.stringify({ provider: 'DeepSeek', body }) };
  });
} else test('staged OpenRouter broker requires pinned admission and one exact signed send', { timeout: 10000 }, async t => {
  const { OFFLINE_FILES, measureOfflineApp } = require('../build/qa-openai-owner');
  const stage = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'router-'));
  let child;
  t.after(async () => {
    if (child?.connected) { const exit = once(child, 'exit'); child.disconnect(); await exit; }
    fs.rmSync(stage, { recursive: true });
  });
  fs.mkdirSync(path.join(stage, 'build'));
  for (const file of [...OFFLINE_FILES, 'ai-providers.js', 'ai-payload.js', 'ai-install-broker.js', 'ai-transport.js',
    'build/qa-openrouter.js']) fs.copyFileSync(path.join(__dirname, '..', file), path.join(stage, file));
  const { launch } = require('../build/qa-openrouter');
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const config = { stage, appDigest: measureOfflineApp(stage), issuerKey: publicKey.export({ type: 'spki', format: 'pem' }) };
  assert.throws(() => launch({ ...config, appDigest: '0'.repeat(64) }));
  child = cp.fork(path.join(stage, 'build/qa-openrouter.js'), [], { env: {}, execArgv: ['--require', __filename] });
  child.send(config);
  const [{ challenge }] = await once(child, 'message');
  assert.equal(challenge.appDigest, config.appDigest);
  const provider = 'openrouter', model = 'deepseek/deepseek-v4.1-flash-1214';
  const issue = (fields, key = privateKey) => {
    const payload = JSON.stringify({ ...challenge, subject: 'offline', provider, expiresAt: Date.now() + 15000, ...fields });
    return { payload, signature: sign(null, Buffer.from(payload), key).toString('base64url') };
  };
  const ask = async message => { const reply = once(child, 'message'); child.send(message); return (await reply)[0]; };
  const admit = { purpose: 'session' }, refused = { error: 'QA access refused' };
  assert.deepEqual(await ask({ op: 'admit', proof: null }), refused);
  assert.deepEqual(await ask({ op: 'admit', proof: issue(admit), issuerKey: config.issuerKey }), refused);
  assert.deepEqual(await ask({ op: 'admit', proof: issue(admit, generateKeyPairSync('ed25519').privateKey) }), refused);
  assert.deepEqual(await ask({ op: 'admit', proof: issue({ ...admit, provider: 'openai' }) }), refused);
  assert.deepEqual(await ask({ op: 'admit', proof: issue(admit) }), { ok: true });
  const body = require('../ai-providers').WIRES.openrouter.request('Sales café', [], model, 'ask').body;
  const preview = { op: 'preview', provider, body };
  assert.deepEqual(await ask({ ...preview, provider: 'openai' }), refused);
  assert.deepEqual(await ask({ ...preview, body: '' }), refused);
  const exact = await ask(preview);
  assert.equal(exact.preview, body);
  assert.equal(exact.body, `${body.slice(0, -1)},"provider":{"only":["deepseek"],"allow_fallbacks":false}}`);
  const execute = changes => ask({ op: 'execute', proof: issue({ purpose: 'consent', ...exact, ...changes }) });
  for (const change of [{ subject: 'other' }, { body: exact.body + ' ' }, { preview: body + ' ' }, { provider: 'openai' },
    { slot: 'wrong' }, { model: 'other' }, { instance: 'other' }, { expiresAt: 1 }, { path: '/elsewhere' }])
    assert.deepEqual(await execute(change), refused);
  const request = { op: 'execute', proof: issue({ purpose: 'consent', ...exact }) };
  assert.deepEqual(await ask({ ...request, body: body + ' ' }), refused);
  const { result } = await ask(request);
  assert.equal(result.status, 200);
  assert.equal(JSON.parse(result.bodyText).body, exact.body);
  assert.deepEqual(await ask(request), refused);
  await ask(preview);
  assert.deepEqual(await ask(request), refused);
  assert.deepEqual(await ask({ op: 'revoke' }), { ok: true });
  assert.deepEqual(await ask(preview), refused);
});
