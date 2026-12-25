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
    preview(docId, { provider, model, path, body }) {
      const previewId = randomUUID();
      reviewed.set(docId, { previewId, provider, model, path, body });
      return { previewId, body };
    },
    invalidate: docId => { reviewed.delete(docId); },
    async send(docId, previewId, signal) {
      const entry = reviewed.get(docId);
      if (!entry || entry.previewId !== previewId) return refused();
      reviewed.delete(docId); // consumed before the first await
      const { provider, model, path, body } = entry;
      // A newer preview or an abort during an await cancels this one.
      const stale = () => reviewed.has(docId) || signal?.aborted;
      try {
        const key = await binding(provider);
        if (!key || stale() || body.includes(key.value) || body.includes(JSON.stringify(key.value).slice(1, -1))) return refused();
        const row = event => ({ v: 1, ts: new Date().toISOString(), app, event, req: previewId, provider, model });
        const sent = { ...row('send'), route: 'api_key', bytes_out: Buffer.byteLength(body),
          sha256_out: createHash('sha256').update(body).digest('hex') };
        if ((await audit.append(sent))?.ok !== true) return { error: 'Not sent. The AI log cannot be written.' };
        // Consent or the key may have changed while the log was written.
        const current = await binding(provider);
        if (current?.value !== key.value || stale()) return refused();
        const reply = await send(provider, { path, body }, current, signal);
        const bodyText = reply.bodyText === undefined ? undefined : redact(reply.bodyText, current.value);
        let logged = false;
        try { logged = (await audit.append(row(reply.error ? 'error' : 'answer')))?.ok === true; } catch { /* warn below */ }
        return {
          ...(reply.error ? { error: redact(reply.error.msg, current.value) } : { status: reply.status, bodyText }),
          ...(!logged && { warning: AUDIT_WARNING }),
        };
      } catch { return { error: 'The AI request failed.' }; }
    },
  };
}

module.exports = { createAiAdmission };
