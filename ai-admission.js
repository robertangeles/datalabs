// One-use admission of reviewed send bytes. Main only; ai-main.js wires it for the preview launch.
const { randomUUID, createHash } = require('node:crypto');
const { redact, redactPartial, redactQuestion } = require('./ai-redact.js');

const AUDIT_WARNING = 'The answer arrived, but the AI log could not be updated.';
const sameEndpoint = (a, b) => !!a && !!b && a.host === b.host && a.port === b.port;

// binding(provider) is ai-credentials' guard: null unless ai.on, current terms and a keyring key (Local: server settings, no key).
// audit is the ai-audit writer; send is ai-transport's send. app is the version for audit rows.
function createAiAdmission({ binding, localServer, audit, send, app, onSent }) {
  const reviewed = new Map(); // docId -> the only admissible preview
  const refused = () => ({ error: 'Not sent. Send it again.' });

  return {
    // The caller has already run the payload checks on body; these exact bytes are what may leave.
    // meta: extra send-row fields. parse: the provider's reply parser, run here because only here is the key known.
    preview(docId, { provider, model, path, body, meta, parse, catalogValid }) {
      const local = provider === 'local';
      const server = local && localServer?.();
      if (local && !server?.port) return { error: 'Connect a local model before sending. Open Help → AI Assistant setup → Local → Continue. Select a model and choose Use this model. For manual setup, open Advanced, enter the server’s port, and choose Save port.' };
      const endpoint = server ? { host: server.host, port: server.port } : null;
      const previewId = randomUUID();
      reviewed.set(docId, { previewId, provider, model, path, body, meta, parse, endpoint, catalogValid });
      return { previewId, body, ...(endpoint && { localEndpoint: `${endpoint.host}:${endpoint.port}` }) };
    },
    invalidate: docId => { reviewed.delete(docId); },
    async send(docId, previewId, signal, progress, stillCurrent) {
      const entry = reviewed.get(docId);
      if (!entry || entry.used || entry.previewId !== previewId) return refused();
      entry.used = true; // consumed before the first await
      const { provider, model, path, body, meta, parse, endpoint, catalogValid } = entry;
      // A newer preview, invalidate or abort during an await cancels this one.
      const stale = () => reviewed.get(docId) !== entry || signal?.aborted;
      const local = provider === 'local';
      try {
        const key = await binding(provider);
        if (!key || stale() || (local && !sameEndpoint(key, endpoint))) return refused();
        if (catalogValid && !catalogValid(key)) return refused();
        if (!local && (!key.value || body.includes(key.value) || body.includes(JSON.stringify(key.value).slice(1, -1)))) return refused();
        const row = (event, extra) => ({ v: 1, ts: new Date().toISOString(), app, event, req: previewId, provider, model, ...extra });
        const sent = row('send', { ...meta, route: local ? 'local' : 'api_key', bytes_out: Buffer.byteLength(body),
          sha256_out: createHash('sha256').update(body).digest('hex') });
        if ((await audit.append(sent))?.ok !== true) return { error: 'Not sent. The AI log cannot be written.' };
        // Consent, the key or the local server may have changed while the log was written.
        const current = await binding(provider).catch(() => null);
        const sameDocument = !stillCurrent || await stillCurrent();
        const same = local ? sameEndpoint(current, endpoint) && sameEndpoint(localServer(), endpoint) : current?.value === key.value;
        if (!sameDocument || !same || stale() || (catalogValid && !catalogValid(current))) {
          await audit.append(row('cancelled', { error: 'cancelled' })); // nothing left the machine
          return refused();
        }
        // A throwing transport still closes the send row.
        const partial = local && progress && (text => { if (!stale()) progress(redactPartial(text)); });
        const reply = await send(provider, { path, body, ...(partial && { partial }), ...(onSent && { onSent: () => onSent(previewId) }) }, local ? undefined : current, signal, local ? current : undefined)
          .catch(() => ({ error: { class: 'server', msg: 'The AI request failed.' } }));
        const bodyText = reply.bodyText === undefined ? undefined : redact(reply.bodyText, current.value);
        const parsed = reply.error || !parse ? {} : parse(reply.status, reply.bodyText, current.value);
        const { status } = reply, failed = !!(reply.error || parsed.error) || status >= 400;
        const extra = reply.error ? { error: reply.error.class } : {
          http: status, bytes_in: reply.streamBytes ?? Buffer.byteLength(reply.bodyText),
          ...(failed && { error: parsed.error ? parsed.error.class : status === 401 || status === 403 ? 'auth' : status === 429 ? 'rate' : 'server' }),
        };
        let logged = false;
        try { logged = (await audit.append(row(failed ? 'error' : 'answer', extra)))?.ok === true; } catch { /* warn below */ }
        return {
          ...(reply.error || parsed.error ? { error: redact((reply.error || parsed.error).msg, current.value) }
            : parse ? { answer: partial ? redactQuestion(parsed.text) : parsed.text } : { status, bodyText }),
          ...(!logged && { warning: AUDIT_WARNING }),
        };
      } catch { return { error: 'The AI request failed.' }; }
    },
  };
}

module.exports = { createAiAdmission };
