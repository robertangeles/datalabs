// Per-document assistant sessions: compose the preview, keep in-memory history, one send at a time.
// Main only; ai-main.js wires it for the preview launch. Closing the app forgets every conversation.
const { createHash, randomUUID } = require('node:crypto');
const { build, checkRequestBody } = require('./ai-payload.js');
const { TARGETS, WIRES, profileBlocked } = require('./ai-providers.js');
const { redactQuestion } = require('./ai-redact.js');
const { propose, numberedBuild, selectedItems, wholeUpdate, NOT_JSON, KEY_LOST, KEPT, FK_RENAME, NO_KEY, NO_COLUMNS, REVERSED, UNSELECTED, BUILD_CONFLICT, MISSING_FIELD, RENAME_CHOICE, TEXT_CHOICE, TEXT_MISMATCH } = require('./ai-worker.js');
const { HAS_DESCRIPTION } = require('./ai-invariant.js');
const { forbiddenField } = require('./ai-proposal.js');

const AUDIT_WARNING = 'The AI log could not be updated.';
const MASK_WARNING = 'Something in your question looked like a key or password, so it was masked.';
const REFUSED = 'The proposed change was refused. Your model has not changed.';
const WHY = {
  [KEY_LOST]: 'The change was refused: it changes the primary key of an existing table, so the old key could repeat. Your model has not changed. Make that change yourself and keep the old key unique.',
  [KEPT]: 'The change was refused: it deletes a column, but the fix also offered to keep it and make it optional. Your model has not changed. Ask for that, or delete the column yourself.',
  [NO_KEY]: 'The change was refused: it links from a table that has no primary key, so no link column would be made. Your model has not changed. Ask again and say the new table needs a key.',
  [NO_COLUMNS]: 'The change was refused: it adds a table with no columns. Your model has not changed. Ask again and name the columns.',
  [REVERSED]: 'The change was refused: it moves a column into a new child table, so existing rows would lose their link to it. Your model has not changed. Ask again and say the new table is the parent, or has a date column if it keeps history.',
  [FK_RENAME]: 'The change was refused: it renames a foreign key column, which the assistant cannot do. Your model has not changed. Rename it yourself.',
  [HAS_DESCRIPTION]: 'The assistant cannot delete something that has a description. Your model has not changed. Delete it yourself.',
  [NOT_JSON]: 'The reply was not usable as a change. Your model has not changed. Ask again.',
  [UNSELECTED]: 'The reply changed more than you selected, so it was not opened for review. Your model has not changed. Ask again.',
  [BUILD_CONFLICT]: 'You selected a table you also asked to leave out. Your model has not changed. Use the latest advice labels or name the tables to build.',
};
// Only fixed templates and the worker's bounded names reach the page, never internal paths or IDs.
function why(message) {
  if (WHY[message]) return WHY[message];
  if (message.startsWith(`${UNSELECTED}\t`)) return `The reply also tried to change ${message.split('\t')[1]}, which you did not select, so nothing was opened for review. Your model has not changed. Name the tables and columns to change.`;
  if (message.startsWith(`${MISSING_FIELD}\t`)) return `The reply is missing ${message.split('\t')[1]}, so nothing was opened for review. Your model has not changed. Ask again with that field.`;
  const [kind, table, columnName] = message.split('\t');
  if (kind === TEXT_CHOICE || kind === TEXT_MISMATCH) {
    if (!table || !columnName) return 'Nothing was opened for review. Your model has not changed. Ask again and say which table and text field should be required or optional.';
    const ask = `Send your whole request again with “Require ${columnName} TEXT NOT NULL on ${table}.” or “Use ${columnName} TEXT nullable on ${table}.” Remove anything else in it that says or asks whether ${columnName} is required or optional.`;
    return kind === TEXT_CHOICE
      ? `Should ${table}.${columnName} be required or optional? Nothing was opened for review. Your model has not changed. ${ask}`
      : `The reply did not match your required or optional choice for ${table}.${columnName}, so nothing was opened for review. Your model has not changed. ${ask}`;
  }
  const choice = new RegExp(`^${RENAME_CHOICE} (C[1-9]\\d{0,5})(?:\\t([^\\t]+)\\t([^\\t]+))?$`).exec(message);
  if (choice) {
    const [, label, column, name] = choice;
    const example = column ? `, for example: Rename ${column} to ${name}.` : '.';
    return `${label} offers more than one name, so nothing was opened for review. Your model has not changed. Say which name to use${example}`;
  }
  const unmatched = /^Unmatched recommendation (C[1-9]\d{0,5})$/.exec(message)?.[1];
  if (unmatched) return `Could not match ${unmatched} to the advice, so nothing was opened for review. Your model has not changed. Say which table or column to change, and how.`;
  const field = forbiddenField(/^Invalid proposal op \d+: unexpected field: (\w+)$/.exec(message)?.[1]);
  if (field) return `The proposed change was refused: ${field} is not allowed. Your model has not changed.`;
  if (/^Proposal cannot change .*\/d$/.test(message)) return 'The assistant tried to replace a description that was not sent to it. Your model has not changed. Ask again.';
  if (/^Invalid proposal op \d+: link description not allowed$/.test(message)) return 'The assistant tried to put a description on a link, which is not allowed. Your model has not changed. Ask again.';
  return REFUSED;
}
const STALE = 'This proposal can no longer be used. Ask again.';
const hash = model => createHash('sha256').update(JSON.stringify(model) ?? '').digest('hex');
const adviceJSON = text => /^\s*(?:```(?:json)?\s*)?(?:\{|\[\s*\{)/i.test(text) ||
  /(?:\{|,(?=\s*["']))\s*["']?(?:recommendations|operations|op|apply|requires|proposal|omitted|clarify)\b["']?\s*(?::|$)/i
    .test(text.replace(/\\u([\da-f]{4})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))));
const SHOWN = new Set(['EXCLUDED_NAME', 'PAYLOAD_TOO_LARGE', 'COMBINING_MARKS']); // safe, fixed-format messages
// No model text or SQL literal is in the payload, except descriptions the user switched on (text is then true).
const SW = { text: false, imported_text: false, literals_masked: true };

// docPath(docId) is main's own absolute path for the document, or undefined when it was never saved.
// Main still confirms nonordinary hosted disclosures and one-time exceptions.
function createAiSessions({ admission, audit, app, docPath = () => undefined, confirmSend = async () => false, noKey = async () => false }) {
  const sessions = new Map();
  let asking = false; // one dialog at a time, across documents
  async function confirmed(turn) {
    if (asking) return false;
    asking = true;
    try { return await confirmSend({ provider: turn.provider, model: turn.modelName, proposing: turn.proposing, ...turn.shown }) === true; } catch { return false; } finally { asking = false; }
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
  function dropReason(s, provider, sentIds, scope, descriptions) {
    if (!s.history.length) return;
    if (s.provider !== provider) return 'provider_changed';
    const gone = [...s.sentIds].filter(id => !sentIds.has(id));
    // A deleted object counts as excluded: its name is still in the old turns.
    if (gone.length) return !descriptions && gone.every(id => id.startsWith('d:')) ? 'switch_off' : gone.some(id => /^[EV]:/.test(id) && scope && !scope.has(id.slice(2))) ? 'selection_narrowed' : 'excluded_changed';
  }
  const log = async row => { try { return (await audit.append({ v: 1, ts: new Date().toISOString(), app, ...row }))?.ok === true; } catch { return false; } };
  // Checks the reply off the main thread and keeps the result until one claim. Never asks the provider again.
  async function review(s, { previewId, provider, modelName, job, lines, modelHash, live, who = { provider, model: modelName } }, text, signal) {
    let result;
    try { result = await propose({ ...job, text, lines, allowNotes: !!provider }, signal); } catch (e) { return { error: signal.aborted ? 'Cancelled.' : why(e.message) }; }
    return stageReview(s, { previewId, who, job, modelHash, live }, result, signal);
  }
  async function stageReview(s, { previewId, who, job, modelHash, live }, result, signal) {
    if (signal.aborted) return { error: 'Cancelled.' };
    const { model, groups, counts, clarify, omitted, assistantNote } = result;
    if (result.trace && !model) return { trace: result.trace };
    const notes = { ...(omitted && { omitted }), ...(assistantNote && { assistantNote }) };
    if (clarify) return { clarify, ...(result.renameConfirmation && { renameConfirmation: result.renameConfirmation }) };
    if (!model || (!result.trace && (omitted || assistantNote) && !groups.some(g => g.rows.length))) return notes;
    const proposalId = randomUUID();
    s.proposal = { proposalId, previewId, who, modelHash, model, live, job };
    const logged = await log({ event: 'proposal', req: previewId, ...who,
      changes: { add: counts.Additions, modify: counts.Changes + counts.Descriptions, rename: counts.Renames, delete: counts.Deletions } });
    return signal.aborted ? { error: 'Cancelled.' } : { proposalId, groups, counts, ...(result.trace && { trace: result.trace }),
      ...notes, ...(!logged && { warning: AUDIT_WARNING }) };
  }
  function cancel(docId) {
    admission.invalidate(docId);
    const s = sessions.get(docId);
    if (s) { s.pending = s.proposal = s.unacknowledged = s.rename = null; s.inflight?.abort(); }
  }

  return {
    // Only these fields are read. In particular overrideIds and excludeLaw are never taken from the request.
    async preview(docId, { personality = '', model, scope = null, excludedIds, provider, modelName, mode, namespace, question: typed, descriptions: share, shareOnce, readLive, catalogValid, spec, retry, composer, reviewFix }) {
      const s = session(docId);
      if (s.inflight) return { error: 'busy' };
      const rename = s.rename;
      s.pending = s.proposal = s.unacknowledged = s.rename = null;
      admission.invalidate(docId);
      try {
        if (typeof typed !== 'string' || !typed.trim()) return { error: 'Type a question first.' };
        const question = redactQuestion(typed); // only the masked text reaches the preview, the sent bytes and the history
        const wire = Object.hasOwn(TARGETS, provider) && !profileBlocked(provider) && WIRES[TARGETS[provider].wire];
        if (!wire) return { error: 'Choose a provider first.' };
        const proposing = mode === 'propose';
        if (proposing && namespace !== 'logical') return { error: 'Changes can be proposed only for the logical model.' };
        if (shareOnce !== undefined && (mode !== 'ask' || typeof shareOnce !== 'string' || !excludedIds?.has(shareOnce) || !readLive)) return { error: 'Choose an eligible excluded table to ask about once.' };
        if (spec !== undefined) {
          if (provider !== 'local' || !proposing || shareOnce || scope || share) return { error: 'Attachments require the local model and logical view.' };
          const { text, thread, id } = spec;
          if (typeof id !== 'string' || !id || typeof text !== 'string' || !text.trim() || Buffer.byteLength(text) > 32768 || !text.isWellFormed()
            || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text) || !Array.isArray(thread) || JSON.stringify(thread).length > 65536)
            return { error: 'Invalid document or conversation too long. Attach a readable UTF-8 file up to 32 KB to start again.' };
          if (redactQuestion(text) !== text) return { error: 'Not sent. Remove credential-like text from the document first.' };
        }
        let expectedState;
        if (readLive) {
          const flight = s.inflight = new AbortController();
          try {
            const live = await readLive();
            if (!live) return { error: 'The model changed. Send it again.' };
            ({ model, expectedState } = live);
            namespace = live.namespace ?? namespace;
          }
          finally { s.inflight = null; }
          if (flight.signal.aborted) return { error: 'Cancelled.' };
        }
        const yes = /^yes(?:,?\s+please)?[.!]?$/i.test(typed.trim()), no = /^no(?:,?\s+thanks)?[.!]?$/i.test(typed.trim());
        if (composer && !spec && (rename && /^\s*(?:yes|no)\b/i.test(typed) || proposing && (yes || no))) {
          const same = rename && expectedState && namespace === 'logical' && rename.before === expectedState && rename.turn.provider === provider &&
            rename.turn.modelName === modelName && rename.turn.modelHash === hash(model) && !scope && !share && !shareOnce;
          const previewId = randomUUID();
          const local = same && yes ? rename : { clarify: !same ? 'That rename is no longer pending. No changes were made.'
            : no ? 'Rename cancelled. No changes were made.' : `Rename cancelled. No changes were made. Type “Apply ${rename.candidate.item}” to see the question again.`,
            ...(same && !no && { retryRename: true }) };
          s.pending = { previewId, direct: true, expectedState, local };
          return { previewId, direct: true, localReply: true };
        }
        // The selection is applied first; the size limit then measures only what would be sent.
        const { payload, emptyCatalog, deniedNames, sentIds, disclosures, counts, aliasMap, sentText, unclassified, descriptions, unknown, overridden, mentionsExcluded } = build(model, scope, {
          excludedIds, descriptions: share === true, redact: redactQuestion, typedQuestion: typed, ...(shareOnce && { overrideIds: new Set([shareOnce]) }),
        });
        if (descriptions.blocked !== undefined) return { error: `Not sent. Remove credential-like text from the description of ${descriptions.blocked} and send it again.` };
        if (composer && mentionsExcluded && !shareOnce) return { error: 'Not sent. Your question names an excluded object. Remove the name and send again.' };
        if (shareOnce && !overridden.has(shareOnce)) return { error: 'This table cannot be included for this request.' };
        const exception = shareOnce && model.e.find(e => e.id === shareOnce).n;
        const reason = !spec && dropReason(s, provider, sentIds, scope, share === true);
        const logged = reason ? dropHistory(s, reason) : true;
        const modelOmitted = provider !== 'local' && mode === 'ask' && emptyCatalog;
        // Document turns never enter ordinary history, including on a later hosted send.
        const lines = spec?.text.split(/\r\n?|\n/);
        const input = spec ? JSON.stringify({ document: lines.map((line, i) => [i + 1, line]), previous: JSON.parse(redactQuestion(JSON.stringify(spec.thread))), request: question }) : question;
        // Keep the grounding advice and any acknowledged clarification for this unchanged model.
        const numbered = proposing && !spec && !!numberedBuild(model, question);
        const prior = s.history.at(-1);
        const design = numbered && prior?.design?.hash === hash(model) ? prior.design : undefined;
        const history = spec ? [] : numbered ? [...s.history.slice(-1), ...(design ? [design] : [])] : s.history;
        const genericApply = /^(?:(?:can|could|would|will)\s+y\s*o\s*u(?:\s+|(?=please\b)))?(?:please[, ]+)?(?:build\s+the model|(?:add|apply|create|do|make|implement|build)\s+(?:it|this|that|them|those|all|(?:all\s+)?(?:this|that|those|the|your|the suggested|your suggested) (?:changes?|recomm?endations?|suggestions?)|what you suggested|the changes? you suggested))(?:\s+(?:for me|to (?:the|my) model|please))*[.?!\s]*$/i.test(question.trim());
        const advice = proposing && !spec ? s.history.at(-1) : undefined;
        const referencesAdvice = /\b(?:as per|according to|based on|following|using|to reflect)\s+(?:the|your|those)\s+(?:changes|recomm?endations|suggestions)\b/i;
        const wholeAdvice = genericApply || wholeUpdate(question);
        const plan = advice?.recommendations && (wholeAdvice || referencesAdvice.test(question) || selectedItems(question) || /^(?:please\s+)?(?:apply|implement)\b/i.test(question));
        const recommend = mode === 'ask' && namespace === 'logical' && !shareOnce && !emptyCatalog;
        const context = (plan || recommend) && hash([expectedState ?? model, [...aliasMap], [...sentText], modelName]);
        if (plan && advice.recommendations.context !== context) return { error: STALE };
        const request = wire.request(`${modelOmitted ? '' : `${payload}\n\n`}${personality ? `Model Personality:\n\n${personality}\n\n` : ''}${input}`, history, modelName, mode, question, modelOmitted ? undefined : model.target, !!spec, plan ? 'select' : recommend ? 'recommend' : undefined);
        const { payload: body, bytes, estimatedTokens } = checkRequestBody(request.body, deniedNames);
        const doc = docPath(docId);
        const { previewId, localEndpoint, error } = admission.preview(docId, { provider, model: modelName, path: request.path, body, catalogValid, parse: (status, bodyText, key) => wire.parse(status, bodyText, key, mode),
          meta: { ...(doc && { doc }), ...counts, turns: spec ? spec.thread.length : history.length, sw: { ...SW, text: !!spec || descriptions.sent > 0 } } });
        if (!previewId) return { error };
        if (spec && !/^127\.0\.0\.1:\d+$/.test(localEndpoint)) { admission.invalidate(docId); return { error: 'Attachments require a local server on this computer.' }; }
        const alternatives = proposing && !spec && (genericApply || referencesAdvice.test(question)) && s.history.some(({ answerText }) =>
          /\b(?:alternatives?|choose one)\b/i.test(answerText) || (answerText.match(/\boption\s+[a-z\d]+[.:]/gi)?.length ?? 0) > 1);
        const validation = { namespace, baseModel: model, aliasMap, sentText, scope, switches: { excludedIds }, question };
        s.pending = { previewId, provider, sentIds, question, modelName, expectedState, lines,
          shown: { personality: personality.length, bytes, objects: counts.n_sent, modelOmitted, descriptions: descriptions.sent, turns: history.length, ...(localEndpoint && { localEndpoint }), ...(shareOnce && { exception }) },
          ...(recommend && { adviceJob: validation, context }),
          ...(proposing && { modelHash: hash(model), numbered, job: { ...validation, wholeAdvice, ...(plan && { plan: advice.recommendations.plan }), firstSpec: spec?.thread.length === 0, alternatives, latestAdvice: advice?.answerText, clarifiedAdvice: design?.answerText, earlierQuestion: design?.question ?? advice?.question } }) };
        // One-step send: only the destination and the model objects the user last sent, never more.
        const approval = JSON.stringify([provider, modelName, localEndpoint ?? '', share === true, [...excludedIds ?? []].sort(), personality, spec && hash([spec.id, spec.text])]);
        const pending = Object.assign(s.pending, { approval, proposing, disclosures, blank: emptyCatalog });
        if (proposing && !spec && typeof reviewFix === 'string' && reviewFix.length <= 4000) pending.job.reviewFix = reviewFix;
        if (request.proposalEnvelope) s.pending.job.proposalEnvelope = true;
        if (spec && proposing) {
          for (const text of [...spec.thread.map(t => t?.user), question]) {
            const choice = typeof text === 'string' && /^\s*use (R\d+)(?:\s*[.!]|\s*$)/i.exec(text);
            if (choice) s.pending.job.chosenRule = choice[1].toUpperCase();
          }
        }
        const ok = await logged;
        const warning = [mentionsExcluded && 'Your question mentions a name used by an excluded object. Check the preview before sending.',
          question !== typed && MASK_WARNING, !ok && AUDIT_WARNING].filter(Boolean).join(' ');
        const firstLocal = provider === 'local' && mode === 'ask' && !s.approved && !s.history.length && !personality && !share && !s.dropped && !shareOnce && !warning
          && emptyCatalog && !counts.n_sent && !unknown.length && !unclassified.count;
        const approved = (provider === 'local' || modelOmitted || counts.n_sent > 0) && s.approved?.key === approval && (spec || !s.dropped) && !shareOnce && !warning
          && (!s.approved.blank || emptyCatalog)
          && (!proposing || s.approved.proposing || (provider === 'local' && counts.n_sent > 0 && !share && !personality))
          && sentIds.isSubsetOf(s.approved.ids) && disclosures.isSubsetOf(s.approved.disclosures);
        const ordinary = !scope && !spec;
        const direct = !!composer && !shareOnce && share !== true &&
          (ordinary || provider === 'local' && !!approved && !retry);
        pending.direct = direct;
        return { previewId, direct, approved, firstLocal, modelOmitted, objects: counts.n_sent, body, bytes, ...(personality && { personality }), estimatedTokens, unclassified: unclassified.entities.map(e => e.name), ...(shareOnce && { exception }), ...(localEndpoint && { localEndpoint }), ...(unknown.length && { unknown }), ...(share === true && { descriptions }), ...(!spec && s.dropped && { historyDropped: s.dropped }), ...(warning && { warning }) };
      } catch (e) { return { error: SHOWN.has(e?.code) ? e.message : 'The request could not be prepared.' }; }
    },
    async send(docId, previewId, editorState, movedSince, progress, intent) {
      const s = sessions.get(docId);
      if (s?.inflight) return { error: 'busy' };
      const turn = s?.pending;
      if (!turn || turn.previewId !== previewId || intent && (intent === 'direct') !== turn.direct) return { error: 'Not sent. Send it again.' };
      if (intent === null) return { error: 'Not sent. Use Send in the Assistant.' };
      s.pending = null;
      const flight = s.inflight = new AbortController();
      try {
        const before = await editorState?.();
        if (turn.local) {
          if (flight.signal.aborted || before === null || turn.expectedState !== before) return { error: STALE };
          const { local } = turn;
          if (local.clarify) return local;
          const { previewId: original, job, modelHash, provider, modelName } = local.turn;
          return await stageReview(s, { previewId: original, job, modelHash, who: { provider, model: modelName } }, local.candidate, flight.signal);
        }
        if (await noKey(turn.provider)) return { error: 'Not sent. No API key is saved for this provider. Save one in AI Assistant setup.' };
        if ((Object.hasOwn(turn.shown, 'exception') || turn.provider !== 'local' && !turn.direct) && !await confirmed(turn)) return { error: 'Not sent. Nothing left this computer.' };
        if (turn.expectedState && turn.expectedState !== await editorState?.()) return { error: 'The model changed. Send it again.' };
        if (flight.signal.aborted) return { error: 'Cancelled.' }; // cancelled, closed or turned off while asking
        s.approved = { key: turn.approval, blank: turn.provider === 'local' && turn.blank && !turn.proposing, ids: turn.sentIds, disclosures: turn.disclosures, proposing: turn.proposing || (s.approved?.key === turn.approval && s.approved.proposing) };
        // Keep the SSE parser active, but display only prose before a possible plan or fence.
        const partial = turn.adviceJob && progress ? text => {
          const prefix = text.split(/[[{]|```/, 1)[0];
          if (prefix.trim()) progress(prefix);
        } : progress;
        const reply = await admission.send(docId, previewId, flight.signal, turn.provider === 'local' && !turn.job ? partial : undefined,
          turn.expectedState && (async () => turn.expectedState === await editorState?.()));
        const structured = turn.adviceJob && typeof reply.answer === 'string' && adviceJSON(reply.answer);
        const stale = !flight.signal.aborted && typeof reply.answer === 'string' && editorState && (before === null || before !== await editorState());
        if (flight.signal.aborted) return { error: 'Cancelled.' }; // a late answer is not shown or remembered
        if (stale) {
          if (!structured && !turn.job && before && await movedSince?.(before) && !flight.signal.aborted) return { ...reply, moved: true }; // display only, never history
          return { error: 'The model changed. Send it again.' };
        }
        // A proposal is not remembered as a turn: its aliases belong to this preview only.
        if (turn.job && typeof reply.answer === 'string') {
          const { renameConfirmation, ...reviewed } = await review(s, turn, reply.answer, flight.signal);
          if (renameConfirmation && turn.expectedState && !flight.signal.aborted) {
            s.unacknowledged = { previewId, before, rename: { turn, before, candidate: renameConfirmation } };
            return { ...reviewed, renameConfirmation: true };
          }
          const prior = s.history.at(-1);
          if (prior && turn.numbered && reviewed.clarify && turn.question.length <= 4000 && !flight.signal.aborted) {
            s.unacknowledged = { previewId, before, design: { hash: turn.modelHash, question: turn.question, answerText: reviewed.clarify } };
            return { ...reviewed, numberedClarification: true };
          }
          if (prior && reviewed.proposalId) delete prior.design;
          if (turn.lines && reviewed.error && !flight.signal.aborted) return { ...reviewed, specReplyRejected: true };
          return reply.warning && !reviewed.error ? { ...reviewed, warning: reply.warning } : reviewed;
        }
        if (typeof reply.answer === 'string') {
          let recommendations;
          if (structured) {
            let result;
            try { result = await propose({ ...turn.adviceJob, recommend: true, allowNotes: true, text: reply.answer }, flight.signal); } catch { /* never display unvalidated operations */ }
            if (flight.signal.aborted) return { error: 'Cancelled.' };
            if (editorState && before !== await editorState()) return { error: 'The model changed. Send it again.' };
            if (flight.signal.aborted) return { error: 'Cancelled.' };
            const plan = result?.plan ?? [];
            const labels = plan.flatMap(({ operations }, i) => operations ? [`C${i + 1}`] : []);
            reply.answer = !result ? 'Improvement suggestions are unavailable. DataLabs could not read this reply.'
              : labels.length ? result.answer : `No suggested change can be applied.\n${result.answer}`;
            reply.advice = 'Your model has not changed. ' + (labels.length ? `To open Review, type “apply ${labels.join(', ')}”.`
              : 'For checks that do not use the assistant, open Review My Model.');
            recommendations = { context: turn.context, plan };
          }
          s.unacknowledged = { previewId, before, answerText: reply.answer, question: turn.question, provider: turn.provider, sentIds: turn.sentIds, recommendations };
        }
        return reply;
      } finally {
        if (turn.lines) admission.invalidate(docId);
        s.inflight = null;
      }
    },
    // A reply can finish in main and still be discarded before the renderer sees it.
    async acknowledge(docId, previewId, editorState) {
      const s = sessions.get(docId), pending = s?.unacknowledged;
      if (!pending || pending.previewId !== previewId) return { ok: false };
      const current = await editorState?.();
      if (s.unacknowledged !== pending) return { ok: false }; // cancel, close, off, or a new preview won the race
      s.unacknowledged = null;
      if (current === null || current !== pending.before) return { ok: false };
      if (pending.rename) { s.rename = pending.rename; return { ok: true }; }
      if (pending.design) { s.history.at(-1).design = pending.design; return { ok: true }; }
      const { question, answerText, provider, sentIds, recommendations } = pending;
      s.history.push({ question, answerText, recommendations });
      s.provider = provider;
      // Earlier turns stay in the history, so keep everything any of them sent.
      s.sentIds = s.history.length > 1 ? s.sentIds.union(sentIds) : sentIds;
      s.dropped = undefined;
      return { ok: true };
    },
    // An MCP client's operations, checked like a provider's reply. base is the page's exact snap() string, and claim gets the same string.
    // live() turns false once the user stops allowing proposals. Returns the review, or nothing; the reason never leaves main.
    async offer(docId, { base, opsText, live }, signal) {
      const s = session(docId);
      if (s.inflight || s.pending) return;
      const flight = s.inflight = new AbortController(); // cancel, close and Turn off stop it like a send
      try {
        const baseModel = JSON.parse(base), { aliasMap, sentText } = build(baseModel);
        const job = { namespace: 'logical', baseModel, aliasMap, sentText, scope: null, switches: {} };
        const r = await review(s, { previewId: randomUUID(), who: { route: 'mcp' }, job, modelHash: hash(base), live }, opsText, AbortSignal.any([signal, flight.signal]));
        if (r.proposalId && live() && r.groups.some(g => g.rows.length)) return r;
        s.proposal = null;
      } catch { /* for example, the model is too large to share */ } finally { s.inflight = null; }
    },
    // model is the document's model now. One claim uses the proposal up, whether or not it still fits.
    async claim(docId, { proposalId, model }) {
      const s = sessions.get(docId), p = s?.proposal;
      if (!p || p.proposalId !== proposalId) return { error: STALE };
      s.proposal = null;
      if ((!p.live || p.live()) && hash(model) === p.modelHash) {
        const ok = await log({ event: 'accepted', req: p.previewId, ...p.who });
        // What the user just accepted, by name, in the review does not need a second check.
        if (s.approved && p.who.provider) {
          const accepted = build(p.model, p.job.scope, p.job.switches);
          s.approved.ids = accepted.sentIds;
          s.approved.disclosures = accepted.disclosures;
        }
        return { model: p.model, ...(!ok && { warning: AUDIT_WARNING }) };
      }
      const logged = await log({ event: 'refused_stale', req: p.previewId, ...p.who, reason: 'stale' });
      return { error: 'The model changed after this proposal was made. Ask again.', ...(!logged && { warning: AUDIT_WARNING }) };
    },
    // Rejecting uses the proposal up too, so it is logged once. No model content goes in the row.
    async reject(docId, { proposalId }) {
      const s = sessions.get(docId), p = s?.proposal;
      if (!p || p.proposalId !== proposalId) return { error: STALE };
      s.proposal = null;
      const ok = await log({ event: 'rejected', req: p.previewId, ...p.who });
      return { ok: true, ...(!ok && { warning: AUDIT_WARNING }) };
    },
    cancel,
    // The saved Model Personality changed: every session drops what it prepared and its history in one synchronous pass.
    async restart() {
      const had = [];
      for (const [docId, s] of sessions) { cancel(docId); if (s.history.length) had.push(s.history.length); s.history = []; s.dropped = undefined; }
      await Promise.all(had.map(turns => log({ event: 'history_dropped', reason: 'personality_changed', turns })));
    },
    // The document closed: forget it. A late answer finds no session to write to.
    close(docId) { cancel(docId); sessions.delete(docId); },
    // The assistant was switched off: stop every send and forget every conversation.
    async off() {
      for (const [docId, s] of sessions) { cancel(docId); s.approved = null; }
      const logged = await Promise.all([...sessions.values()].map(s => dropHistory(s, 'switch_off')));
      return logged.every(Boolean) ? { ok: true } : { ok: true, warning: AUDIT_WARNING };
    },
  };
}

module.exports = { createAiSessions };
