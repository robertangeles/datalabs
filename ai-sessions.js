// Per-document assistant sessions: compose the preview, keep in-memory history, one send at a time.
// Main only; ai-main.js wires it for the preview launch. Closing the app forgets every conversation.
const { build, checkRequestBody } = require('./ai-payload.js');
const { TARGETS, WIRES } = require('./ai-providers.js');
const { redactQuestion } = require('./ai-redact.js');

const AUDIT_WARNING = 'The AI log could not be updated.';
const MASK_WARNING = 'Something in your question looked like a key or password, so it was masked.';
const SHOWN = new Set(['EXCLUDED_NAME', 'PAYLOAD_TOO_LARGE', 'COMBINING_MARKS']); // safe, fixed-format messages
// Structure only: no model text or SQL literal is in the payload.
const SW = { text: false, imported_text: false, literals_masked: true };

// docPath(docId) is main's own absolute path for the document, or undefined when it was never saved.
// confirmSend asks the user, in a dialog main owns, before anything goes to a hosted provider. Without it no hosted send happens.
function createAiSessions({ admission, audit, app, docPath = () => undefined, confirmSend = async () => false }) {
  const sessions = new Map();
  let asking = false; // one dialog at a time, across documents
  async function confirmed(turn) {
    if (asking) return false;
    asking = true;
    try { return await confirmSend({ provider: turn.provider, ...turn.shown }) === true; } catch { return false; } finally { asking = false; }
  }
  const session = docId => {
    if (!sessions.has(docId)) sessions.set(docId, { history: [] });
    return sessions.get(docId);
  };

  // DR-15: when what may be sent changes, earlier turns go before the next preview, with one audit row.
  // The history is gone before the first await, so a failed log cannot bring it back.
  async function dropHistory(s, reason) {
    if (!s.history.length) return true;
    s.history = [];
    s.dropped = reason;
    try { return (await audit.append({ v: 1, ts: new Date().toISOString(), app, event: 'history_dropped', reason }))?.ok === true; } catch { return false; }
  }
  function dropReason(s, provider, sentIds, scope) {
    if (!s.history.length) return;
    if (s.provider !== provider) return 'provider_changed';
    const gone = [...s.sentIds].filter(id => !sentIds.has(id));
    // A deleted object counts as excluded: its name is still in the old turns.
    if (gone.length) return gone.some(id => /^[EV]:/.test(id) && scope && !scope.has(id.slice(2))) ? 'selection_narrowed' : 'excluded_changed';
  }
  function cancel(docId) {
    admission.invalidate(docId);
    const s = sessions.get(docId);
    if (s) { s.pending = null; s.inflight?.abort(); }
  }

  return {
    // Only these fields are read. In particular overrideIds and excludeLaw are never taken from the request.
    async preview(docId, { model, scope = null, excludedIds, provider, modelName, mode, question: typed }) {
      const s = session(docId);
      if (s.inflight) return { error: 'busy' };
      s.pending = null;
      admission.invalidate(docId);
      try {
        if (typeof typed !== 'string' || !typed.trim()) return { error: 'Type a question first.' };
        const question = redactQuestion(typed); // only the masked text reaches the preview, the sent bytes and the history
        const wire = Object.hasOwn(TARGETS, provider) && WIRES[TARGETS[provider].wire];
        if (!wire) return { error: 'Choose a provider first.' };
        // The selection is applied first; the size limit then measures only what would be sent.
        const { payload, deniedNames, sentIds, counts } = build(model, scope, { excludedIds });
        const reason = dropReason(s, provider, sentIds, scope);
        const logged = reason ? dropHistory(s, reason) : true;
        const request = wire.request(`${payload}\n\n${question}`, s.history, modelName, mode);
        const { payload: body, bytes, estimatedTokens } = checkRequestBody(request.body, deniedNames);
        const doc = docPath(docId);
        const { previewId } = admission.preview(docId, { provider, model: modelName, path: request.path, body, parse: wire.parse,
          meta: { ...(doc && { doc }), ...counts, turns: s.history.length, sw: SW } });
        s.pending = { previewId, provider, sentIds, question, shown: { bytes, objects: counts.n_sent, turns: s.history.length } };
        const ok = await logged;
        const warning = [question !== typed && MASK_WARNING, !ok && AUDIT_WARNING].filter(Boolean).join(' ');
        return { previewId, body, bytes, estimatedTokens, ...(s.dropped && { historyDropped: s.dropped }), ...(warning && { warning }) };
      } catch (e) { return { error: SHOWN.has(e?.code) ? e.message : 'The request could not be prepared.' }; }
    },
    async send(docId, previewId) {
      const s = sessions.get(docId);
      if (s?.inflight) return { error: 'busy' };
      const turn = s?.pending;
      if (!turn || turn.previewId !== previewId) return { error: 'Not sent. Preview the request again.' };
      s.pending = null;
      const flight = s.inflight = new AbortController();
      try {
        // The page can call preview and send by itself, so a hosted send also needs the user's click in main.
        if (turn.provider !== 'local' && !await confirmed(turn)) return { error: 'Not sent. Nothing left this computer.' };
        if (flight.signal.aborted) return { error: 'Cancelled.' }; // cancelled, closed or turned off while asking
        const reply = await admission.send(docId, previewId, flight.signal);
        if (flight.signal.aborted) return { error: 'Cancelled.' }; // a late answer is not shown or remembered
        if (typeof reply.answer === 'string') {
          s.history.push({ question: turn.question, answerText: reply.answer });
          s.provider = turn.provider;
          // Earlier turns stay in the history, so keep everything any of them sent.
          s.sentIds = s.history.length > 1 ? s.sentIds.union(turn.sentIds) : turn.sentIds;
          s.dropped = undefined;
        }
        return reply;
      } finally { s.inflight = null; }
    },
    cancel,
    // The document closed: forget it. A late answer finds no session to write to.
    close(docId) { cancel(docId); sessions.delete(docId); },
    // The assistant was switched off: stop every send and forget every conversation.
    async off() {
      for (const docId of sessions.keys()) cancel(docId);
      const logged = await Promise.all([...sessions.values()].map(s => dropHistory(s, 'switch_off')));
      return logged.every(Boolean) ? { ok: true } : { ok: true, warning: AUDIT_WARNING };
    },
  };
}

module.exports = { createAiSessions };
