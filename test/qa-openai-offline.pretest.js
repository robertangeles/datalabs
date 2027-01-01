const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { generateKeyPairSync, sign } = require('node:crypto');
const { once } = require('node:events');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

async function stop(child, requestStop) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  requestStop(child);
  await exited;
}

// Independent synthetic issuer. Its ephemeral private key never leaves this process.
if (process.argv[2] === '--issuer') {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  process.send(publicKey.export({ type: 'spki', format: 'pem' }));
  process.on('message', claims => {
    const payload = JSON.stringify(claims);
    process.send({ payload, signature: sign(null, Buffer.from(payload), privateKey).toString('base64url') });
  });
} else test('staged OpenAI process admits only pinned QA and consumes exact offline approval', { timeout: 8000 }, async t => {
  const { launchOffline, measureOfflineApp, OFFLINE_FILES } = require('../build/qa-openai-owner');
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'datalabs-qa-stage-'));
  let issuer, child;
  t.after(async () => {
    // Windows locks the stage while the worker uses it as its working directory.
    await Promise.all([
      stop(issuer, proc => proc.kill()),
      stop(child, proc => { if (proc.connected) proc.disconnect(); }),
    ]);
    fs.rmSync(stage, { recursive: true });
  });
  for (const file of OFFLINE_FILES ?? []) {
    const target = path.join(stage, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', file), target);
  }
  assert.equal(typeof launchOffline, 'function', 'missing product owner handoff');
  const appDigest = measureOfflineApp(stage);
  issuer = fork(__filename, ['--issuer'], { env: {}, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const [issuerKey] = await once(issuer, 'message');
  const issue = async claims => {
    const receipt = once(issuer, 'message');
    issuer.send(claims);
    return (await receipt)[0];
  };
  assert.throws(() => launchOffline({ stage, appDigest, issuerKey: '' }), /refused/);
  assert.throws(() => launchOffline({ stage, appDigest: '0'.repeat(64), issuerKey }), /refused/);
  const drift = path.join(stage, 'unreviewed-file');
  fs.writeFileSync(drift, 'synthetic');
  assert.throws(() => launchOffline({ stage, appDigest, issuerKey }), /refused/);
  fs.unlinkSync(drift);
  child = fork(path.join(stage, 'build/qa-openai-owner.js'), [], {
    env: {}, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  const challengeReply = once(child, 'message');
  child.send({ stage, appDigest, issuerKey });
  const [{ challenge }] = await challengeReply;
  assert.equal(challenge.appDigest, appDigest);
  const request = async message => {
    const receipt = once(child, 'message');
    child.send(message);
    return (await receipt)[0];
  };
  const claims = { ...challenge, purpose: 'session', expiresAt: Date.now() + 15_000, provider: 'openai', subject: 'synthetic-qa' };
  const refused = { error: 'QA access refused' };
  assert.deepEqual(await request({ op: 'preview' }), refused);
  for (const changes of [{ appDigest: '0'.repeat(64) }, { instance: 'wrong-app-instance' }, { provider: 'openrouter' }, { expiresAt: 1 }]) {
    assert.deepEqual(await request({ op: 'admit', proof: await issue({ ...claims, ...changes }) }), refused);
  }
  const proof = await issue(claims);
  assert.deepEqual(await request({ op: 'admit', proof: { ...proof, signature: 'A'.repeat(86) } }), refused);
  assert.deepEqual(await request({ op: 'admit', proof }), { ok: true });
  const body = '{"model":"gpt-4.1-mini","messages":[{"role":"user","content":"Synthetic Sales question"}]}';
  const preview = await request({ op: 'preview', body });
  assert.equal(preview.body, body);
  const consent = await issue({ ...claims, purpose: 'consent', previewId: preview.previewId, path: '/v1/chat/completions', body });
  const other = await issue({ ...claims, purpose: 'consent', previewId: preview.previewId, path: '/v1/chat/completions', body: body + ' ' });
  assert.deepEqual(await request({ op: 'execute', proof: await issue({ ...claims, purpose: 'consent', previewId: preview.previewId, path: '/v1/models', body }) }), refused);
  assert.deepEqual(await request({ op: 'execute', proof: other }), refused);
  assert.deepEqual(await request({ op: 'execute', proof: consent }), { status: 200, bodyText: '{"choices":[{"message":{"content":"Offline simulation; nothing sent."}}]}' });
  assert.deepEqual(await request({ op: 'execute', proof: consent }), refused);
  assert.deepEqual(await request({ op: 'revoke' }), { ok: true });
  assert.deepEqual(await request({ op: 'preview', body }), refused);
  assert.deepEqual(await request({ op: 'admit', proof }), refused);
});
