// One-use admission of reviewed send bytes. Main only and dormant: nothing registers it.
const { randomUUID, createHash } = require('node:crypto');
const { redact } = require('./ai-redact.js');

const AUDIT_WARNING = 'The answer arrived, but the AI log could not be updated.';

// binding(provider) is ai-credentials' guard: null unless ai.on, current terms and a keyring key.
// audit is the ai-audit writer; send is ai-transport's send. app is the version for audit rows.
function createAiAdmission({ binding, audit, send, app }) {
  const reviewed = new Map(); // docId -> the only admissible preview
  const refused = () => ({ error: 'Not sent. Preview the request again.' });

  return {
    // The caller has already run the payload checks on body; these exact bytes are what may leave.
    // meta: extra send-row fields. parse: the provider's reply parser, run here because only here is the key known.
    preview(docId, { provider, model, path, body, meta, parse }) {
      const previewId = randomUUID();
      reviewed.set(docId, { previewId, provider, model, path, body, meta, parse });
      return { previewId, body };
    },
    invalidate: docId => { reviewed.delete(docId); },
    async send(docId, previewId, signal) {
      const entry = reviewed.get(docId);
      if (!entry || entry.used || entry.previewId !== previewId) return refused();
      entry.used = true; // consumed before the first await
      const { provider, model, path, body, meta, parse } = entry;
      // A newer preview, invalidate or abort during an await cancels this one.
      const stale = () => reviewed.get(docId) !== entry || signal?.aborted;
      try {
        const key = await binding(provider);
        if (!key || stale() || body.includes(key.value) || body.includes(JSON.stringify(key.value).slice(1, -1))) return refused();
        const row = (event, extra) => ({ v: 1, ts: new Date().toISOString(), app, event, req: previewId, provider, model, ...extra });
        const sent = row('send', { ...meta, route: 'api_key', bytes_out: Buffer.byteLength(body),
          sha256_out: createHash('sha256').update(body).digest('hex') });
        if ((await audit.append(sent))?.ok !== true) return { error: 'Not sent. The AI log cannot be written.' };
        // Consent or the key may have changed while the log was written.
        const current = await binding(provider).catch(() => null);
        if (current?.value !== key.value || stale()) {
          await audit.append(row('cancelled', { error: 'cancelled' })); // nothing left the machine
          return refused();
        }
        // A throwing transport still closes the send row.
        const reply = await send(provider, { path, body }, current, signal)
          .catch(() => ({ error: { class: 'server', msg: 'The AI request failed.' } }));
        const bodyText = reply.bodyText === undefined ? undefined : redact(reply.bodyText, current.value);
        const parsed = reply.error || !parse ? {} : parse(reply.status, reply.bodyText, current.value);
        const { status } = reply, failed = !!(reply.error || parsed.error) || status >= 400;
        const extra = reply.error ? { error: reply.error.class } : {
          http: status, bytes_in: Buffer.byteLength(reply.bodyText),
          ...(failed && { error: parsed.error ? parsed.error.class : status === 401 || status === 403 ? 'auth' : status === 429 ? 'rate' : 'server' }),
        };
        let logged = false;
        try { logged = (await audit.append(row(failed ? 'error' : 'answer', extra)))?.ok === true; } catch { /* warn below */ }
        return {
          ...(reply.error || parsed.error ? { error: redact((reply.error || parsed.error).msg, current.value) }
            : parse ? { answer: parsed.text } : { status, bodyText }),
          ...(!logged && { warning: AUDIT_WARNING }),
        };
      } catch { return { error: 'The AI request failed.' }; }
    },
  };
}

module.exports = { createAiAdmission };
