'use strict';
const { randomUUID } = require('node:crypto');
const { createQaAdmission, createQaProofVerifier } = require('../ai-qa-admission');
const provider = 'openrouter', path = require('../ai-providers').TARGETS.openrouter.path;
const refused = { error: 'QA access refused' };

// Trusted app only: independently pinned issuer and immutable stage, never request parameters.
function launch({ stage, appDigest, issuerKey }, composer = false) {
  createQaProofVerifier(issuerKey);
  const root = require('node:fs').realpathSync(stage);
  if (require('./qa-openai-owner').measureOfflineApp(root) !== appDigest) throw Error('QA stage refused');
  const child = require('node:child_process').fork(require('node:path').join(root, 'ai-install-broker.js'), [], {
    cwd: root, env: {}, execPath: composer ? composer.execPath : process.execPath,
    execArgv: ['--permission', `--allow-fs-read=${root}`], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  child.send({ appDigest, issuerKey, composer: !!composer });
  return child;
}

function start({ appDigest, issuerKey, composer }, createBroker) {
  const verify = createQaProofVerifier(issuerKey);
  const admission = createQaAdmission({ appDigest, verify: proof => {
    const claims = verify(proof);
    return claims?.purpose === 'session' ? claims : null;
  } });
  // No keyring, real credential or live authority exists in this disconnected process.
  const value = randomUUID();
  let session, subject, pending, approval;
  const broker = createBroker({ offlineRouter: true, qaOpenRouter: {
    lookup() { session.assertActive(provider); return value; },
    approve(request, permit) {
      const exact = approval;
      approval = undefined;
      session.assertActive(provider);
      return exact && Date.now() < exact.expiresAt && Object.keys(request).every(k => request[k] === exact[k]) ? permit : false;
    },
  } });
  async function handle(message) {
    const { op, proof, body, provider: target } = message;
    const fields = { admit: ['proof'], preview: ['body', 'provider'], execute: ['proof'], revoke: [] };
    if (typeof op !== 'string' || !Object.hasOwn(fields, op) || Object.keys(message).length !== fields[op].length + 1 ||
        !fields[op].every(key => Object.hasOwn(message, key))) return refused;
    if (op === 'admit') {
      session = await admission.open(provider, proof);
      subject = verify(proof).subject;
      if (composer) return broker.isolated({ op: 'get', provider }, session.signal);
      return { ok: true };
    }
    session.assertActive(provider);
    if (op === 'revoke') { session.revoke(); pending = undefined; return { ok: true }; }
    if (op === 'preview') {
      pending = undefined;
      if (target !== provider || typeof body !== 'string' || body.length > 65536 || !body.isWellFormed()) return refused;
      const { value: slot } = await broker.isolated({ op: 'get', provider }, session.signal);
      const exact = await broker.preview({ op: 'send', provider, path, body, key: slot }, session.signal);
      if (exact.op !== 'send') return refused;
      pending = { previewId: randomUUID(), ...exact };
      return pending;
    }
    if (op !== 'execute' || !pending) return refused;
    const claims = verify(proof);
    if (claims?.purpose !== 'consent' || claims.subject !== subject || claims.appDigest !== appDigest ||
        claims.instance !== admission.challenge.instance || !Number.isSafeInteger(claims.expiresAt) ||
        claims.expiresAt <= Date.now() || claims.expiresAt > Date.now() + 30000 ||
        !Object.keys(pending).every(key => claims[key] === pending[key])) return refused;
    const exact = pending;
    pending = undefined;
    approval = claims;
    const sent = composer ? () => { if (process.connected) process.send({ sent: true }); } : undefined;
    return broker.isolated({ op: 'send', provider, path, body: exact.preview, key: exact.slot }, session.signal, sent);
  }
  process.on('message', message => handle(message).catch(() => refused).then(reply => { if (process.connected) process.send(reply); }));
  process.send({ challenge: admission.challenge });
}
// Separate owner bootstrap. Only this first private message supplies trust, never a send.
if (require.main === module) {
  if (!process.send || process.argv.length !== 2) process.exit(2);
  let child;
  process.on('disconnect', () => { if (child) child.kill(); else process.exit(1); });
  const timeout = setTimeout(() => process.exit(2), 2000);
  process.once('message', config => {
    clearTimeout(timeout);
    try { child = launch(config); } catch { process.exit(2); }
    child.on('error', () => process.exit(2));
    child.on('exit', () => process.exit(1));
    child.on('message', reply => { if (process.connected) process.send(reply); });
    process.on('message', request => { if (child.connected) child.send(request); });
  });
}
// Private offline worker tree only. The trusted launcher separately pins the result before use.
function stageOpenRouter(stage) {
  const fs = require('node:fs'), paths = require('node:path');
  const { OFFLINE_FILES, measureOfflineApp } = require('./qa-openai-owner');
  fs.mkdirSync(stage, { mode: 0o700 });
  fs.mkdirSync(paths.join(stage, 'build'));
  for (const file of [...OFFLINE_FILES, 'ai-install-broker.js', 'ai-openrouter-send.js', 'build/qa-openrouter.js'])
    fs.copyFileSync(paths.join(__dirname, '..', file), paths.join(stage, file));
  return { stage, appDigest: measureOfflineApp(stage) };
}
module.exports = { launch, start, stageOpenRouter };
