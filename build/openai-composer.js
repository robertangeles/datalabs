'use strict';
const { once } = require('node:events');
const { createQaProofVerifier } = require('../ai-qa-admission');
const { launchOffline } = require('./qa-openai-owner');
const model = 'gpt-4.1-mini', provider = 'openai', path = '/v1/chat/completions';
const refusal = { error: { class: 'cancelled', msg: 'QA access refused. Nothing was sent.' } };
let startup, sealed = false;
// Private main startup only; not reachable from renderer, CLI, env or keyring.
function bindStartup({ provider: target = provider, stage, appDigest, issuerKey, execPath, subject, issue, lookup, proof }) {
  if (sealed || startup || typeof subject !== 'string' || !subject ||
      !(target === provider ? typeof issue === 'function' && typeof lookup === 'function' : target === 'openrouter' && typeof proof === 'function')) throw Error('Protected preview startup refused');
  startup = Object.freeze({ target, stage, appDigest, issuerKey, execPath, subject, verify: createQaProofVerifier(issuerKey), issue, lookup, proof });
}
function takeStartup() {
  sealed = true;
  if (!startup) return;
  const { target, subject, verify, issue, lookup, proof, ...owner } = startup;
  startup = undefined;
  if (target === 'openrouter') {
    const ready = Promise.resolve().then(() => require('../ai-openrouter-send').createOpenRouterSend({
      ...owner, subject, proof: async (fields, signal) => { const signed = await proof(fields, signal); return verify(signed)?.subject === subject ? signed : null; },
    })).catch(() => null);
    return { provider: target, model: ready.then(adapter => adapter?.model), binding: async () => (await ready)?.value,
      async send(...args) { return (await ready)?.send(...args) ?? refusal; }, close: async () => (await ready)?.close() };
  }
  return {
    provider, model,
    // Only the opaque existing binding comes into the composer; never a provider key.
    async binding() {
      const value = await lookup('ai:openai');
      return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : null;
    },
    async send(_target, request, _binding, signal) {
      if (request.path !== path || signal?.aborted) return refusal;
      let child;
      const stop = new AbortController();
      const operation = AbortSignal.any([stop.signal, AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]);
      const cancelled = new Promise(resolve => operation.addEventListener('abort', () => resolve(null), { once: true }));
      try {
        child = launchOffline(owner);
        for (const event of ['error', 'disconnect']) child.once(event, () => stop.abort());
        const reply = async message => {
          const next = once(child, 'message', { signal: operation });
          if (!operation.aborted && message) child.send(message, error => { if (error) stop.abort(); });
          return (await next)[0];
        };
        const { challenge } = await reply();
        if (challenge?.appDigest !== owner.appDigest || typeof challenge.instance !== 'string') return refusal;
        const claims = { ...challenge, provider };
        const prove = (purpose, exact) => Promise.race([cancelled, issue({ ...claims, purpose, ...exact }, operation)]);
        const access = await prove('session');
        if (verify(access)?.subject !== subject || !(await reply({ op: 'admit', proof: access })).ok) return refusal;
        const preview = await reply({ op: 'preview', body: request.body });
        if (preview.provider !== provider || preview.path !== path || preview.model !== model ||
            preview.body !== request.body || typeof preview.previewId !== 'string') return refusal;
        const consent = await prove('consent', { previewId: preview.previewId, path, body: preview.body });
        if (!consent || operation.aborted) return refusal;
        const result = await reply({ op: 'execute', proof: consent });
        if (Number.isInteger(result.status) && typeof result.bodyText === 'string') { request.onSent?.(); return result; }
        return { error: { class: 'offline', msg: result.error || 'Private OpenAI relay is unavailable.' } };
      } catch { return { error: { class: 'offline', msg: 'Private OpenAI relay is unavailable.' } }; }
      finally { if (child?.connected) child.disconnect(); }
    },
  };
}
module.exports = { bindStartup, takeStartup };
