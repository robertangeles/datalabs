'use strict';
const { createAiAdmission } = require('../ai-admission');
const { createQaAdmission, createQaProofVerifier } = require('../ai-qa-admission');
const { existsSync, readFileSync } = require('node:fs');
const { sendOfflineOpenAi } = require('../ai-transport');
const provider = 'openai', model = 'gpt-4.1-mini', path = '/v1/chat/completions';
const refused = { error: 'QA access refused' };

function start({ appDigest, issuerKey }) {
  const ca = process.platform === 'linux' && existsSync('openai-relay.pem') ? readFileSync('openai-relay.pem') : undefined;
  const verify = createQaProofVerifier(issuerKey);
  const admission = createQaAdmission({ appDigest, verify: proof => {
    const claims = verify(proof);
    return claims?.purpose === 'session' ? claims : null;
  } });
  let session, subject, pending;
  const send = createAiAdmission({ app: 'offline-qa',
    binding: async () => ({ provider, host: 'api.openai.com', value: 'offline-only-no-provider-key' }), audit: { append: async () => ({ ok: true }) },
    send: async (_provider, request, binding, signal) => {
      session.assertActive(provider);
      return sendOfflineOpenAi(request, binding, signal, ca);
    } });
  process.on('message', async message => {
    const respond = reply => { if (process.connected) process.send(reply); };
    try {
      const { op, proof, body } = message ?? {};
      if (op === 'admit') {
        session = await admission.open(provider, proof);
        subject = verify(proof).subject;
        return respond({ ok: true });
      }
      session.assertActive(provider);
      if (op === 'revoke') {
        session.revoke(); pending = undefined; send.invalidate('qa');
        return respond({ ok: true });
      }
      if (op === 'preview' && typeof body === 'string' && body.length <= 64 * 1024 && body.isWellFormed()) {
        const request = JSON.parse(body);
        if (request?.model !== model || !Array.isArray(request.messages)) return respond(refused);
        pending = send.preview('qa', { provider, model, path, body });
        return respond({ ...pending, provider, model, path, offline: true });
      }
      if (op !== 'execute' || !pending) return respond(refused);
      const claims = verify(proof);
      if (claims?.purpose !== 'consent' || claims.subject !== subject || claims.provider !== provider || claims.path !== path ||
          claims.appDigest !== appDigest || claims.instance !== admission.challenge.instance || claims.previewId !== pending.previewId ||
          claims.body !== pending.body || !Number.isSafeInteger(claims.expiresAt) || claims.expiresAt <= Date.now() ||
          claims.expiresAt - Date.now() > 120_000) return respond(refused);
      const { previewId } = pending;
      pending = undefined;
      const signal = AbortSignal.any([session.signal, AbortSignal.timeout(Math.max(0, claims.expiresAt - Date.now()))]);
      return respond(await send.send('qa', previewId, signal, undefined, () => claims.expiresAt > Date.now()));
    } catch { respond(refused); }
  });
  process.send({ challenge: admission.challenge });
}

if (require.main === module) {
  if (!process.send || process.argv.length !== 2 || !process.permission || process.permission.has('fs.write') ||
      process.permission.has('child')) process.exit(2);
  process.on('disconnect', () => process.exit(1));
  const timeout = setTimeout(() => process.exit(2), 2000);
  process.once('message', config => {
    clearTimeout(timeout);
    try { start(config); } catch { process.exit(2); }
  });
}
