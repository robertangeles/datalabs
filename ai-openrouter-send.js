'use strict';
const { on } = require('node:events');
const { launch } = require('./build/qa-openrouter');
const { host, path } = require('./ai-providers').TARGETS.openrouter;
const provider = 'openrouter', model = 'deepseek/deepseek-v4.1-flash-1214';
const refused = { error: { class: 'refused', msg: 'HTTPS request refused' } };

// Private startup only. Never select an issuer, stage or provider from renderer input.
async function createOpenRouterSend({ stage, appDigest, issuerKey, proof, subject, execPath = process.execPath }) {
  if (typeof subject !== 'string' || !subject || typeof proof !== 'function') throw Error('QA access refused');
  const verify = require('./ai-qa-admission').createQaProofVerifier(issuerKey);
  const child = launch({ stage, appDigest, issuerKey }, { execPath });
  const lifetime = new AbortController(), { signal } = lifetime;
  const close = () => { if (!signal.aborted) { lifetime.abort(); child.kill(); } };
  child.on('error', close).once('exit', close).once('disconnect', close);
  const timeout = setTimeout(close, 30000);
  timeout.unref();
  const replies = on(child, 'message', { signal });
  const next = async () => (await replies.next()).value[0];
  const ask = async message => { signal.throwIfAborted(); child.send(message); return next(); };
  let busy = false;
  try {
    const { challenge } = await next();
    if (challenge.appDigest !== appDigest) throw Error('QA stage refused');
    const cancelled = new Promise(resolve => signal.addEventListener('abort', () => resolve(null), { once: true }));
    const issue = (purpose, fields) => Promise.race([cancelled, proof({ ...challenge, provider, purpose, ...fields }, signal)]);
    const access = await issue('session');
    if (verify(access)?.subject !== subject) throw Error('QA access refused');
    const { value } = await ask({ op: 'admit', proof: access });
    if (!/^[a-f0-9]{64}$/.test(value)) throw Error('QA access refused');
    async function send(target, request, binding, abort) {
      if (busy || signal.aborted || abort?.aborted || target !== provider || request?.path !== path || !request.body ||
          binding?.provider !== provider || binding.host !== host || binding.value !== value) return refused;
      busy = true;
      const deadline = setTimeout(close, 30000);
      abort?.addEventListener('abort', close, { once: true });
      try {
        const exact = await ask({ op: 'preview', provider, body: request.body });
        if (exact.op !== 'send' || exact.provider !== provider || exact.slot !== value || exact.model !== model ||
            exact.path !== path || exact.preview !== request.body || exact.body !== request.body) return refused;
        const consent = await issue('consent', exact);
        if (!consent) return refused;
        let reply = await ask({ op: 'execute', proof: consent });
        if (reply.sent) { request.onSent?.(); reply = await next(); }
        return !signal.aborted && reply.result?.status === 200 ? reply.result : refused;
      } catch { close(); return refused; }
      finally { clearTimeout(deadline); busy = false; abort?.removeEventListener('abort', close); }
    }
    return Object.freeze({ provider, model, value, send, close });
  } catch { close(); throw Error('QA access refused'); }
  finally { clearTimeout(timeout); }
}
module.exports = { createOpenRouterSend };
