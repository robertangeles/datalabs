// AI Assistant chat: Enter sends; a new destination or new content shows the check card first. Like ai-ui.js, injected in an unpackaged preview launch only.
/* global openAiReviewDialog -- ai-review-dialog.js, injected just before this file */
let openAiChat, closeAiChat; // set below, used by model-review.js and ai-ui.js
(() => {
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });
  const inline = text => text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__)/).map((s, i) => i % 2
    ? s.startsWith('`') ? el('code', { textContent: s.slice(1, -1) }) : el('strong', {}, ...inline(s.slice(2, -2))) : s);
  // shortcut: render basic answer markup only; unsupported Markdown stays literal.
  function formatAnswer(text, source) {
    const blocks = [];
    let list, kind, code;
    for (const line of text.split(/\r?\n/)) {
      if (/^\s*```/.test(line)) {
        list = null; kind = '';
        if (code) { blocks.push(el('pre', { textContent: code.join('\n') })); code = null; }
        else code = [];
        continue;
      }
      if (code) { code.push(line); continue; }
      const item = /^\s*(?:([-+*])|\d+[.)])\s+(.+)$/.exec(line);
      if (item) {
        const tag = item[1] ? 'ul' : 'ol';
        if (kind !== tag) { list = el(tag, {}); blocks.push(list); kind = tag; }
        list.append(el('li', {}, ...inline(item[2])));
        continue;
      }
      list = null; kind = '';
      const heading = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
      if (line.trim()) blocks.push(el(heading ? 'h4' : 'p', {}, ...inline(heading ? heading[1] : line)));
    }
    if (code) blocks.push(el('pre', { textContent: code.join('\n') }));
    return el('article', { className: 'ai-answer' },
      el('header', {}, el('b', { textContent: 'Assistant:' }), ' ', el('small', { textContent: source })), ...blocks);
  }
  // shortcut: recognize clear English requests locally; ask rather than guessing at the rest.
  function inferIntent(text) {
    const typed = text.trim().replace(/^please[, ]+\s*/i, '');
    const polite = /^(?:can|could|would|will) you\s+(?:please\s+)?(.+?)\s*\??$/is.exec(typed);
    const words = polite ? polite[1] : typed;
    // A constraint can qualify a concrete edit without turning it into a feasibility question.
    const [edit, constraint] = words.split(/\s+without\s+/i, 2);
    if (polite && /\b(?:if|whether|possible|safely)\b/i.test(edit)) return 'ask';
    if (/^(?:add|create|rename|remove|delete|drop|move|split|merge|replace|change|convert|update|propose)\s+\p{L}/iu.test(edit)) {
      if (polite && constraint && /^\S+\s+(?:a|an)\s+(?:(?:primary|foreign)\s+)?(?:model|table|column|key|relationship|entity|attribute)$/i.test(edit)) return 'ask';
      if (words.endsWith('?') || /\bor\b|^\S+\s+(?:it|this|that|something|(?:one|any) of)\b|\b(?:to|with)\s+(?:something|anything)\b/i.test(edit)
        || /^\S+\s+(?:(?:the|a|an)\s+)?(?:model|table|column|key|relationship|entity|attribute)(?:\s+please)?[.!\s]*$/i.test(edit)) return '';
      if (/^rename\b/i.test(edit) && !/^rename\s+.+\s+to\s+\S/i.test(edit)) return '';
      if (/^(?:change|update|convert|replace)\b/i.test(edit) && !/\b(?:to|with|by|from)\s+\p{L}/iu.test(edit)) return '';
      return 'propose';
    }
    return /^(?:(?:what|why|how|which|where|when|who|is|are|do|does|did|should|can|could|would|will|explain|describe|list|show|review|compare|summari[sz]e|tell|suggest|recommend)\s+\p{L}|make sense of\s+\p{L})/iu.test(words) ? 'ask' : '';
  }
  const FOLLOW_UP = 'Make the change you suggested.';
  // "Can you add that for me?" means the last suggestion, but only when there is one to point at.
  const meansSuggestion = text => /^(?:(?:can|could|would|will) you\s+)?(?:please\s+)?(?:add|apply|create|make|do)\s+(?:that|those|it|them|this|(?:that|those|the suggested|your suggested) changes?|what you suggested|the changes? you suggested)(?:\s+(?:for me|to (?:the|my) model|please))*[\s.?!]*$/i.test(text.trim());
  let asking = null; // what the previewed request says; the box keeps the draft when a button wrote the message
  const chats = new WeakMap(), drafts = new WeakMap(); // per open document, for this run only
  let doc, base = null, starter = '', previewId = '', step = 0, answered = null, handed = null; // handed: a panel's unsent question and the draft it covered. answered: who else gets the next answer. step: a reply from an earlier step (closed, cancelled) is ignored
  let guideDone, deferred, starterMode, localDefault = '', acceptedTerms = {};

  const notice = el('p', { role: 'status' }), said = el('p', { role: 'status' }), turns = el('div', {});
  const provider = el('select', { ariaLabel: 'Provider' }), model = el('input', { ariaLabel: 'Model name', placeholder: 'Model name' });
  const hosted = el('select', { ariaLabel: 'Model' }), search = el('input', { type: 'search', ariaLabel: 'Search models', placeholder: 'Search models' });
  const catalogStatus = el('p', { role: 'status' }), fixCatalog = button('Try again');
  const picker = el('div', { className: 'ai-model-picker' }, provider, model, search, hosted, catalogStatus, fixCatalog);
  const keys = new Map(), lastModel = new Map();
  let catalogId, modelStep = 0;
  const cloud = () => !!provider.value && provider.value !== 'local';
  const modelName = () => (cloud() ? hosted : model).value.trim();
  const options = (control, label, list) => control.replaceChildren(el('option', { value: '', textContent: label }), ...list);
  const labelProvider = id => `${AI_HOSTED[id] || 'the local model'}${keys.get(id)?.configured === false && !keys.get(id).unavailable && !keys.get(id).cloudUnavailable ? ' (no key)' : ''}`;
  function modelChanged() { ask.disabled = !provider.value || (cloud() && !hosted.value); drawLine(); }
  async function refreshModels() {
    const id = provider.value, mine = ++modelStep;
    catalogId = undefined; search.value = ''; search.hidden = fixCatalog.hidden = true;
    model.hidden = id !== 'local'; hosted.hidden = !cloud(); hosted.disabled = true;
    options(hosted, 'Choose a model', []);
    catalogStatus.textContent = ''; modelChanged();
    void call(() => api.ai.hostedModels(null));
    if (!cloud()) return;
    const name = AI_HOSTED[id];
    catalogStatus.textContent = `Getting models from ${name}…`;
    const key = await call(() => api.ai.status(id));
    if (mine !== modelStep) return;
    keys.set(id, key); provider.selectedOptions[0].textContent = labelProvider(id);
    const missing = key.configured === false && !key.unavailable && !key.cloudUnavailable;
    const r = key.configured ? await call(() => api.ai.hostedModels(id)) : { error: missing ? 'missing' : key.cloudUnavailable ? 'offline' : 'storage' };
    if (mine !== modelStep) return;
    if (!r.models?.length) {
      catalogStatus.textContent = ({ missing: `No ${name} key saved.`, storage: 'Could not check the saved key. Unlock your keyring.',
        auth: `${name} refused the saved key.`, offline: `Could not reach ${name}. Check your connection.`, dns: `Could not reach ${name}. Check your connection.` })[r.error]
        || (r.models ? `${name} listed no models that DataLabs can use.` : `${name} did not return its model list.`);
      fixCatalog.hidden = false; fixCatalog.textContent = missing ? 'Add key' : r.error === 'auth' ? 'Replace key' : 'Try again';
      return;
    }
    catalogId = r.catalogId; const catalogModels = r.models;
    options(hosted, 'Choose a model', catalogModels.map(m => el('option', { value: m.id, textContent: m.name })));
    hosted.value = catalogModels.find(m => m.id === lastModel.get(id))?.id || (catalogModels.length === 1 ? catalogModels[0].id : '');
    hosted.disabled = !stop.hidden; search.hidden = catalogModels.length <= 20;
    catalogStatus.textContent = `Models listed by ${name}. Not tested until you send.`;
    modelChanged();
  }
  fixCatalog.onclick = e => { if (e.isTrusted) fixCatalog.textContent === 'Try again' ? void refreshModels() : window.openAiKeySetup(provider.value); };
  search.oninput = () => {
    const text = search.value.trim().toLowerCase();
    for (const option of hosted.options) option.hidden = !!option.value && !`${option.text} ${option.value}`.toLowerCase().includes(text);
  };
  hosted.onchange = modelChanged;
  model.oninput = () => drawLine();
  provider.onchange = () => { review.hidden = true; void refreshModels(); };
  api.ai.onKeyChanged(id => {
    keys.delete(id); lastModel.delete(id);
    if (doc && provider.value === id) { if (!stop.hidden) cancel(); void refreshModels(); }
  });
  const question = el('textarea', { ariaLabel: 'Question', placeholder: 'Ask about the model or describe a change', rows: 2 });
  question.style.cssText = 'field-sizing:content;max-height:9.5em;resize:none';
  const body = el('pre', { tabIndex: 0, ariaLabel: 'Exact request' }), size = el('p', {}), destination = el('p', { id: 'ai-chat-destination' }), intent = el('p', {});
  const unsorted = el('p', { id: 'ai-unclassified' }), held = el('p', { id: 'ai-held' }), described = el('p', { id: 'ai-descriptions' });
  const exception = el('p', {});
  const heading = el('h4', {}), summary = el('summary', { textContent: 'Details' });
  const personal = el('pre', {}), personalNote = el('p', { textContent: 'Model Personality, sent before your question:' });
  const editPersonal = button('Edit Model Personality', () => window.editAiPersonality?.());
  personal.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;user-select:text';
  const details = el('details', {}, summary, size, personalNote, personal, editPersonal, body);
  const review = el('div', {}, heading, destination, intent, exception, held, unsorted, described, details);
  review.style.overflowWrap = 'anywhere';
  // Off by default, kept per open model: a replaced model is a new M.e, so it starts off again.
  const shared = new WeakSet(), share = el('input', { type: 'checkbox', onchange: () => { shared[share.checked ? 'add' : 'delete'](M.e); } });
  const shareRow = el('label', { className: 'chk' }, share, ' Send table and column descriptions typed in DataLabs');
  const table = el('select', { ariaLabel: 'Table sharing' });
  let excluded = new Set();
  const exclude = button('Exclude table', async e => {
    if (!e.isTrusted || !table.value) return;
    const mine = ++step, target = doc;
    show('busy');
    const r = await call(() => api.ai.exclusions(target.id, table.value));
    if (mine !== step || target !== curDoc) return;
    if (!r.ids) return show('idle', r.error);
    refreshTables(r.ids);
    show('idle', 'Table excluded from Assistant requests until you close this model.');
  });
  const once = button('Preview with this table once', e => { if (e.isTrusted) void preview(table.value); });
  const sharing = el('details', {}, el('summary', { textContent: 'Table sharing' }), table, exclude, once);
  function tableButtons() {
    exclude.hidden = !table.value || excluded.has(table.value);
    once.hidden = !excluded.has(table.value);
  }
  table.onchange = tableButtons;
  function refreshTables(ids) {
    const value = table.value;
    excluded = new Set(ids);
    const eligible = aiView(M).e.filter(e => !e.aiUnknown && !aiMarked(e.sec));
    table.replaceChildren(el('option', { value: '', textContent: 'Choose a table' }), ...eligible.map(e =>
      el('option', { value: e.id, textContent: `${e.n}${excluded.has(e.id) ? ' (excluded)' : ''}` })));
    table.value = eligible.some(e => e.id === value) ? value : '';
    sharing.hidden = !eligible.length;
    tableButtons();
  }
  // A double click must not confirm the card that its first click opened.
  const ask = button('Send', e => e.isTrusted && submit()), sendIt = button('Send', e => e.isTrusted && e.detail < 2 && send()), stop = button('Cancel', e => e.detail < 2 && cancel()); // a double click on Send lands here
  const submit = () => !ask.hidden && !ask.disabled && preview(undefined, undefined, undefined, true);
  question.onkeydown = e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !e.isTrusted) return;
    e.preventDefault();
    if (!e.repeat) submit();
  };
  // Under the box: where Enter sends, and what the last request held.
  const where = el('span', {}), wasSent = button('What was sent', () => {
    const receipt = lastSent.get(doc);
    if (!receipt || receipt.provider !== provider.value || !sendIt.hidden && !sendIt.disabled) return;
    review.hidden = !review.hidden;
    if (!review.hidden) { renderCard(receipt, 'Request summary'); review.scrollIntoView({ block: 'nearest' }); }
  });
  const line = el('p', { id: 'ai-chat-line' }, where, ' ', wasSent);
  line.style.cssText = 'margin:4px 0 0;font-size:12px';
  wasSent.style.cssText = 'font-size:12px;padding:0;border:0;background:none;text-decoration:underline';
  const settings = el('div', {}); // what only matters before sending: out of the way while a request is up
  const lastSent = new WeakMap(), sending = new Map();
  window.forgetAiReceipts = target => {
    lastSent.delete(target);
    for (const [id, receipt] of sending) if (receipt.doc === target) sending.delete(id);
  };
  // Broker cancellation drains for up to one second. Allow late IPC without holding failed previews indefinitely.
  function expireReceipt(id) { setTimeout(() => sending.delete(id), 2000); }
  function recordSent(id) {
    const receipt = sending.get(id);
    if (!receipt) return;
    sending.delete(id);
    if (lastSent.get(receipt.doc)?.order > receipt.order) return;
    lastSent.set(receipt.doc, receipt);
    if (stream?.id === id) stream.awaitingApproval = false;
    if (doc === receipt.doc) { if (!previewId || previewId === id) review.hidden = true; drawLine(); }
    if (stream?.id === id && !stream.partial) said.textContent = stream.waiting;
  }
  api.ai.onSent(recordSent);
  const justAnswer = button('Just answer', e => { if (e.isTrusted && !clarify.hidden) void preview(undefined, 'ask', undefined, true); });
  justAnswer.setAttribute('aria-describedby', 'ai-intent-question');
  const clarify = el('article', { hidden: true },
    el('header', {}, el('b', { textContent: 'Assistant:' })),
    el('p', { id: 'ai-intent-question', textContent: 'Do you want an answer, or a change to your model? Name the change, for example “Rename Sales Order to Order”.' }),
    justAnswer, ' ', button('Suggest changes', e => {
      if (!e.isTrusted || clarify.hidden) return;
      show('idle', 'Name the change you want to make, including which table or column to change.');
      question.focus();
    }));
  ask.className = sendIt.className = 'primary'; sendIt.setAttribute('aria-describedby', destination.id);
  const reopen = Object.assign(button('AI Assistant', () => open()), { id: 'ai-chat-reopen' });
  const collapse = Object.assign(button('»', () => { dlg.close(); reopen.focus(); }), { ariaLabel: 'Collapse' });
  body.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;padding:0 4px 4px 0';

  // The message shows in the thread at once and leaves the box; anything that ends without an answer puts it back.
  let pending = null; // { node, text, fromBox }
  function post(text, fromBox) {
    const retry = fromBox && retries.get(doc)?.text === text;
    pending = { node: retry ? retries.get(doc).node : youSaid(text), text, fromBox, retry };
    if (!retry) chats.get(doc).append(pending.node);
    if (fromBox) question.value = '';
    pending.node.scrollIntoView({ block: 'start' });
  }
  const keep = () => { const p = pending; pending = null; return p; };
  function restore(p = keep()) {
    if (!p) return;
    if (!p.retry) p.node.remove();
    if (p.fromBox && !question.value) question.value = p.text;
  }
  function drawLine() {
    const to = !provider.value ? '' : provider.value === 'local' ? 'On this computer' : `External · ${AI_HOSTED[provider.value]}`;
    const sent = doc && lastSent.get(doc), awaitingApproval = stream?.awaitingApproval;
    const receipt = !awaitingApproval && sent?.provider === provider.value ? sent : null;
    const hint = !awaitingApproval && !receipt && provider.value === 'local' ? 'you check the first request before it goes' : '';
    where.textContent = to && [modelName(), to, receipt?.r.objects > 0 ? `sent ${receipt.text}` : hint].filter(Boolean).join(' · ');
    wasSent.hidden = !receipt;
  }
  // idle: edit and send. review: the form is locked, so what the card shows is what Send sends. busy: waiting for main.
  function show(state, message = '') {
    clarify.hidden = true;
    if (state === 'idle') { asking = null; restore(); }
    ask.textContent = retries.get(doc)?.text === question.value ? 'Try again' : 'Send';
    for (const c of [provider, model, search, fixCatalog, share, table, exclude, once, ...turns.querySelectorAll('button')]) c.disabled = state !== 'idle';
    hosted.disabled = state !== 'idle' || !catalogId;
    question.readOnly = state !== 'idle'; // not disabled: focus stays, so a second Enter lands here and does nothing
    ask.hidden = state !== 'idle'; modelChanged();
    picker.hidden = state === 'busy' && !!stream;
    review.hidden = state !== 'review';
    // Keep Send in place while waiting so a second click cannot land on Stop or Help.
    sendIt.hidden = state === 'idle'; sendIt.disabled = state !== 'review';
    settings.hidden = state !== 'idle'; line.hidden = state === 'review'; // the card says it
    stop.hidden = state === 'idle'; stop.textContent = state === 'busy' ? 'Stop' : 'Cancel';
    drawLine();
    reopen.textContent = `AI Assistant${state === 'busy' ? ' · waiting' : state === 'review' || deferred ? ' · review' : ''}`;
    said.textContent = message;
  }
  const call = async run => { try { return await run() || {}; } catch { return { error: 'The request failed.' }; } };

  // direct: the user pressed Enter or Send, so an already approved destination and content goes straight out.
  async function preview(shareOnce, clarifiedMode, written, direct) {
    const mine = ++step, chosen = modelName();
    if (!chosen || cloud() && !catalogId) return show('idle', cloud() ? 'Choose a model first.' : 'Type the model name first.');
    const text = written ?? question.value;
    if (!text.trim()) return show('idle', 'Type a question first.');
    const followUp = written !== undefined || chats.get(doc).querySelector('.ai-act') && meansSuggestion(text); // no button: nothing to point at
    const requestMode = clarifiedMode || (followUp && 'propose') || (text === handed?.text && handed.mode) ||
      (starter && text.startsWith(starter) && starterMode) || inferIntent(text);
    if (!requestMode) {
      show('idle');
      clarify.hidden = false;
      justAnswer.focus();
      return;
    }
    const change = requestMode === 'propose';
    if (shareOnce && change) return show('idle', 'Only read-only questions can include a table for one request.');
    if (change && !OPTS.cur['undo.max']) return show('idle', 'Turn Undo on in Options first.');
    const id = provider.value, version = window.AI_CARDS[id]?.version;
    previewId = '';
    post(text, written === undefined);
    show('busy', 'Preparing the request…');
    question.focus();
    if (version !== undefined && acceptedTerms[id]?.version !== version) {
      const consent = await call(() => api.ai.acceptTerms(id));
      if (mine !== step) return;
      if (!consent.ok) return show('idle', consent.error);
      acceptedTerms[id] = { version };
    }
    base = change ? snap() : null; // the model the proposal is made against
    const r = await call(() => api.ai.preview({ docId: doc.id, model: change ? JSON.parse(base) : aiView(M), provider: id, modelName: chosen, mode: requestMode,
      ...(cloud() && { catalogId }), ...(change && { namespace: VIEW }), question: text, descriptions: share.checked, ...(shareOnce && { shareOnce }) }));
    if (mine !== step) return;
    if (!r.previewId) { show('idle', r.error); if (r.error?.startsWith('Model list changed')) void refreshModels(); return; }
    notice.textContent = r.historyDropped ? AI_RESTARTED : '';
    if (r.historyDropped) {
      retries.delete(doc);
      pending.retry = false;
      chats.get(doc).replaceChildren();
      chats.get(doc).append(pending.node);
      // "That" would now point at nothing.
      if (followUp) { void call(() => api.ai.cancel(doc.id)); return show('idle', 'The earlier suggestion can no longer be sent. Ask again.'); }
    }
    previewId = r.previewId;
    const n = r.unclassified.length;
    const to = `To: ${chosen}, ${id === 'local' ? 'on this computer' : `${AI_HOSTED[id]} (external service)`}${r.personality ? ' · Model Personality' : ''}`;
    asking = { doc, r, change, to, text: `${r.objects} ${r.objects === 1 ? 'object' : 'objects'}${n ? `, ${n} unclassified ${n === 1 ? 'table' : 'tables'}` : ''}${r.personality ? ', Model Personality' : ''}`, provider: id };
    // A plain hosted question has nothing to check in the panel: main's dialog is the one approval.
    const plain = id !== 'local' && !change && r.modelOmitted && !r.warning && !n && !r.unknown && !r.exception && !r.historyDropped && !r.descriptions && !r.personality;
    if (direct && (r.approved || plain) && !pending.retry) return send();
    renderCard(asking, 'Check before sending');
    show('review', r.warning);
    body.scrollTop = 0;
    pending.node.scrollIntoView({ block: 'start' });
    review.scrollIntoView({ block: 'nearest' });
    if (dlg.contains(document.activeElement)) summary.focus({ preventScroll: true }); // a second Enter opens Details, never Send
  }

  function renderCard({ r, change, to }, title) {
    const n = r.unclassified.length;
    destination.textContent = to;
    personal.textContent = r.personality ?? ''; personal.hidden = personalNote.hidden = editPersonal.hidden = !r.personality;
    intent.textContent = change ? 'You are asking for changes. You review them before anything changes.' : 'You are asking a question. Your model will not change.';
    heading.textContent = title;
    details.open = false;
    size.textContent = `${r.localEndpoint ? `${r.localEndpoint} · ` : ''}${r.bytes} bytes, about ${r.estimatedTokens} tokens.`;
    exception.hidden = !r.exception;
    exception.textContent = r.exception ? `Included for this request only: ${r.exception} (structure only).` : '';
    body.textContent = r.body;
    unsorted.hidden = !n;
    unsorted.textContent = `Included without classification (${n} ${n === 1 ? 'table' : 'tables'}): ${r.unclassified.join(', ')}`;
    held.hidden = !r.unknown;
    if (r.unknown) held.textContent = `${r.unknown.length} ${r.unknown.length === 1 ? 'table is' : 'tables are'} held back, not sent: a table is classified and DataLabs cannot tell where some columns here came from: ${r.unknown.join(', ')}`;
    const ds = r.descriptions;
    described.hidden = !ds;
    if (ds) described.textContent = [`Descriptions included: ${ds.sent}, including those of unclassified tables.`,
      ds.notTyped && `${ds.notTyped} not sent: not typed in DataLabs (edit one to send it).`,
      ds.omitted.length && `${ds.omitted.length} not sent: excluded name in ${ds.omitted.join(', ')}.`].filter(Boolean).join(' ');
  }

  const retries = new WeakMap();
  let stream;
  const replySource = () => `AI-generated, unverified · ${provider.selectedOptions[0].textContent} · ${modelName()}`;
  function interrupt(partial, label) {
    const marker = el('b', { textContent: label });
    partial.append(marker);
    stop.textContent = 'Cancel';
    const posted = keep();
    if (posted.fromBox) { question.value = posted.text; retries.set(doc, posted); }
    show('idle', (label === 'Cut off' ? 'The reply was cut off. ' : '') + 'This partial reply won’t be sent as history.');
    if (dlg.open) { question.focus(); marker.scrollIntoView({ block: 'nearest' }); }
  }
  api.ai.onPartial((docId, id, text) => {
    if (!stream || stream.doc !== doc || doc !== curDoc || doc.id !== docId || stream.id !== id || stream.step !== step || !text.trim()) return;
    const { partial } = stream;
    const pane = turns.parentElement, follow = !partial || pane.scrollHeight - pane.scrollTop - pane.clientHeight < 24;
    const article = formatAnswer(text, replySource());
    if (partial) partial.replaceWith(article);
    else {
      review.hidden = true;
      chats.get(doc).append(article);
      stop.textContent = 'Stop';
      said.textContent = 'Replying…';
    }
    stream.partial = article;
    if (follow) pane.scrollTop = pane.scrollHeight;
  });

  async function send() {
    if (!previewId || !pending) return;
    const mine = ++step, id = previewId;
    const sentDoc = doc, sentView = VIEW, sentRevision = editorRevision, sentModel = snap();
    const chosen = modelName(), waiting = `Waiting for ${chosen}…`, awaitingApproval = asking.provider !== 'local' || !!asking.r.exception;
    const active = stream = { doc: sentDoc, id, step: mine, partial: null, waiting, awaitingApproval };
    const current = () => mine === step && doc === sentDoc && curDoc === sentDoc;
    const unchanged = () => curDoc === sentDoc && VIEW === sentView && editorRevision === sentRevision && snap() === sentModel;
    const stale = () => { void call(() => api.ai.cancel(sentDoc.id)); show('idle', 'The model changed. Send it again.'); };
    const source = replySource();
    // Main can still require confirmation or refuse the request before transmission.
    sending.set(id, { ...asking, order: mine });
    // Main's dialog comes first for hosted sends and one-time exceptions; onSent says the request has left.
    show('busy', awaitingApproval ? 'Waiting for your approval. Nothing has been sent.' : waiting);
    question.focus();
    const r = await call(() => api.ai.send(sentDoc.id, id));
    if (typeof r.answer === 'string' || r.proposalId) {
      if (current() && cloud()) lastModel.set(provider.value, chosen);
      recordSent(id); // reply IPC can beat the sent notification
    }
    else if (sending.has(id)) expireReceipt(id);
    if (stream !== active || !current()) return;
    const { partial } = active;
    stream = null;
    stop.textContent = 'Cancel';
    previewId = '';
    if (partial && typeof r.answer !== 'string') return interrupt(partial, 'Cut off');
    const moved = typeof r.answer === 'string' && aiMovedSince([sentDoc.id, sentView, sentRevision]);
    if ((r.proposalId || typeof r.answer === 'string' && !moved) && !unchanged()) {
      if (partial) interrupt(partial, 'Cut off');
      return stale();
    }
    if (r.proposalId) {
      const posted = keep();
      if (dlg.open) { pending = posted; return propose(r); }
      deferred = () => unchanged() ? propose(r) : stale();
      show('idle', 'A proposal is ready to review.');
      pending = posted; // still unanswered: closing before the review puts the message back
      return;
    }
    if (typeof r.answer !== 'string') return show('idle', [r.error, r.warning].filter(Boolean).join(' '));
    const { node: you } = keep(), reply = formatAnswer(r.answer, source);
    const pane = turns.parentElement, follow = !!partial && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 24;
    chats.get(doc).querySelector('.ai-act')?.remove(); // only the latest suggestion can be acted on
    if (!moved) reply.append(Object.assign(button('Turn into model changes', e => { if (e.isTrusted) void preview(undefined, undefined, FOLLOW_UP, true); }), { className: 'ai-act', disabled: true }));
    if (partial) partial.replaceWith(reply);
    else chats.get(doc).append(reply);
    retries.delete(doc);
    if (moved) chats.get(doc).append(el('p', { textContent: 'The model changed after you asked.' }));
    if (!moved) await call(() => api.ai.acknowledge(sentDoc.id, id));
    else if (!r.moved) await call(() => api.ai.cancel(sentDoc.id)); // a drag after main replied must not retain its pending turn
    if (!current()) return;
    const focused = dlg.contains(document.activeElement);
    show('idle', r.warning);
    if (!dlg.open) reopen.textContent = 'AI Assistant · reply ready';
    if (answered) {
      const to = answered;
      const deliver = () => { closeChat(); to(r.answer, source); };
      if (dlg.open) return deliver();
      deferred = deliver;
    }
    if (follow) pane.scrollTop = pane.scrollHeight;
    if (!partial) you.scrollIntoView({ block: 'start' });
    if (focused) question.focus();
  }
  const youSaid = text => el('p', {}, el('b', { textContent: 'You: ' }), text);

  // The review is the only way in: Accept claims main's copy once, and installs it only over the unchanged model.
  function propose({ proposalId, groups, warning }) {
    const posted = keep();
    const focused = dlg.contains(document.activeElement);
    show('idle', warning);
    if (focused) question.focus();
    if (!groups.some(g => g.rows.length)) { restore(posted); return show('idle', 'The assistant proposed no changes. Treat that fix as advice only.'); }
    // The request and what became of it stay readable in the conversation.
    const outcome = el('p', { textContent: 'Proposed changes: waiting for your review.' }), chat = chats.get(doc);
    chat.append(outcome);
    posted.node.scrollIntoView({ block: 'start' });
    const before = base;
    openReview({ target: doc, before, model: () => JSON.parse(before), proposalId, groups, provider: provider.selectedOptions[0].textContent },
      (text, ok) => {
        // The status line says why; the conversation keeps the short record.
        outcome.textContent = `Proposed changes: ${ok ? 'applied' : text.startsWith('Rejected') ? 'rejected' : 'not applied'}.`;
        if (ok) chat.querySelector('.ai-act')?.remove(); // applied: do not offer the same change again
        if (!dlg.open) return toast(text);
        show('idle', text);
      });
  }
  const applied = 'Changes applied. One Undo restores the model.';
  window.clearAiUndoHint = () => {
    if (said.textContent.startsWith(applied)) said.textContent = said.textContent.slice(applied.length).trimStart();
  };
  // say(text, ok) reports the outcome; model() is what main compares with the model it checked.
  function openReview({ target, before, model, proposalId, groups, provider }, say) {
    const fresh = () => curDoc === target && VIEW === 'logical' && snap() === before;
    openAiReviewDialog(document.body, { groups, provider }, {
      onReject: async () => {
        const said = 'Rejected. Your model has not changed.';
        say(said);
        if (dlg.open && doc === target && curDoc === target) question.focus();
        const r = await call(() => api.ai.reject(target.id, proposalId));
        if (r.warning) say(`${said} ${r.warning}`);
      },
      onAccept: async () => {
        const r = await call(() => api.ai.claim(target.id, proposalId, fresh() ? model() : null));
        if (!r.model || !fresh()) return say(r.error || 'The model changed after this proposal was made. Ask again.');
        applyModel(r.model, { reviewed: true });
        say([applied, r.warning].filter(Boolean).join(' '), true);
      },
    });
  }

  // An MCP client's proposal gets the same review. The client is never told the outcome.
  api.ai.onMcpProposal(p => {
    if (!p) return toast("An AI client's proposal was not shown: it did not pass the checks, or another window was open. Nothing changed.");
    if (curDoc.id !== p.docId || VIEW !== 'logical' || snap() !== p.base || document.querySelector('dialog[open]:not(#mcp-shared)')) {
      toast("An AI client's proposal was discarded because you were working. Nothing changed.");
      return call(() => api.ai.reject(p.docId, p.proposalId));
    }
    openReview({ target: curDoc, before: p.base, model: () => p.base, proposalId: p.proposalId, groups: p.groups, provider: 'MCP client' }, toast);
  });

  function cancel() {
    const sent = previewId && sendIt.disabled && !sendIt.hidden;
    const partial = stream?.partial;
    stream = null;
    step++; previewId = '';
    call(() => api.ai.cancel(doc.id));
    if (partial) return interrupt(partial, 'Stopped');
    show('idle', sent ? 'Stopped. The request may already have reached the provider.' : 'Cancelled. Nothing was sent.');
    question.focus();
  }

  function closeChat(restoreGuide = true) {
    dlg.close();
    if (!stop.hidden || deferred) cancel(); else step++;
    deferred = null;
    if (handed && question.value === handed.text) question.value = handed.draft;
    answered = handed = null;
    const done = guideDone; guideDone = null; if (restoreGuide) done?.();
  }
  const dlg = el('dialog', { id: 'ai-chat', ariaLabel: 'AI Assistant', onkeydown: ev => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); collapse.click(); }
  } },
    el('header', {}, el('h3', { textContent: 'AI Assistant' }), Object.assign(button('?', () => openDialogHelp('ai-chat')), { ariaLabel: 'Help' }), collapse), picker,
    el('div', { className: 'ai-chat-content', role: 'region', tabIndex: 0, ariaLabel: 'Assistant conversation' }, notice, turns, review), said, clarify,
    el('footer', {}, question, line, settings, el('menu', {}, ask, sendIt, stop)));
  settings.append(shareRow, sharing);
  $('main').append(dlg, reopen); reopen.setAttribute('aria-controls', dlg.id);
  document.head.append(el('link', { rel: 'stylesheet', href: 'ai-review-dialog.css' }));

  // Other panels fill in the question; the user still sends it here.
  openAiChat = async (text, mode, to) => { if (await open() && stop.hidden) { handed = { text, draft: question.value, mode }; question.value = text; answered = to; } };

  // Turn off closes the chat. The question stays in it; true says there is one, so the user can be told.
  closeAiChat = () => {
    const here = doc === curDoc;
    closeChat(); // first: it puts an unanswered message and the covered draft back in the box
    modelStep++; catalogId = undefined; catalogStatus.textContent = ''; keys.clear(); lastModel.clear();
    return !!(here ? question.value : drafts.get(curDoc)?.[0])?.trim();
  };

  // Which characters are Guide me's starter (s) and which the user's (u), kept per edit: comparing texts cannot tell equal words apart.
  let seen = '', own = '', from = 0;
  question.onbeforeinput = () => { from = question.selectionStart; if (question.value !== seen) { seen = question.value; own = 'u'.repeat(seen.length); } };
  question.oninput = () => {
    retries.delete(doc); ask.textContent = 'Send';
    clarify.hidden = true;
    const now = question.value, end = now.length - question.selectionEnd, at = Math.min(from, question.selectionEnd), tail = seen.length - end;
    const same = at <= tail && now.slice(0, at) === seen.slice(0, at) && now.slice(now.length - end) === seen.slice(tail); // else unclear, such as an undo: all the user's
    own = same ? own.slice(0, at) + 'u'.repeat(now.length - end - at) + own.slice(tail) : 'u'.repeat(now.length);
    seen = now;
  };
  // The user's words without the starter. All of the text when part of the starter is gone: the user rewrote it.
  const typedText = () => (question.value !== seen || own.split('s').length - 1 !== starter.length ? question.value
    : seen.replace(/[^]/g, (c, i) => (own[i] === 's' ? '\0' : c)).replace(/^\0+|\0+$/g, '').replace(/(\s?)\0+/g, (_, space) => space || ' '));

  // The saved Model Personality changed (main already dropped every preview and history): retire ours, keep the thread and the question.
  window.aiPersonalityChanged = () => {
    step++; previewId = ''; deferred = stream = null;
    stop.textContent = 'Cancel';
    for (const d of docs) if (chats.get(d)?.children.length) chats.get(d).append(el('p', { textContent: 'Model Personality changed. The next question starts fresh; earlier messages are not sent.' }));
    if (doc) show('idle');
  };
  window.hasAiChat = () => chats.has(curDoc);
  window.leaveAiChat = (replace = false) => {
    closeChat(false);
    if (replace) { chats.delete(curDoc); drafts.delete(curDoc); window.forgetAiReceipts(curDoc); }
    else if (doc === curDoc) drafts.set(doc, [question.value, starterMode, starter, seen, own]);
    doc = undefined;
    turns.replaceChildren();
    reopen.textContent = 'AI Assistant';
  };

  function showChat() {
    dlg.show();
    (stop.hidden ? (!provider.value ? provider : provider.value === 'local' && !model.value ? model : question) : sendIt.disabled ? question : summary).focus();
  }

  // start: Guide me's { mode, question, done }. It fills the form and never sends; done runs when the chat closes.
  async function open(start, preferred) {
    if (!docs.includes(curDoc)) return;
    const target = curDoc, mine = step;
    const [saved, holds] = await Promise.all([api.optionsGet(), call(() => api.ai.exclusions(target.id))]);
    if (target !== curDoc || mine !== step || (!saved['ai.on'] && (saved['ai.disclosure'] || saved['ai.unsaved']))) return;
    document.documentElement.toggleAttribute('data-ai-on', !!saved['ai.on']);
    const was = provider.value;
    closeHelp();
    if (deferred) { const resume = deferred; deferred = null; showChat(); resume(); return; }
    const replacePreview = doc === target && !sendIt.disabled && preferred && preferred !== was && saved['ai.terms']?.[preferred];
    if (doc === target && !stop.hidden && !replacePreview) { showChat(); return; } // keep a send or an unmodified preview in place
    if (doc !== target) {
      [question.value, starterMode, starter, seen, own] = drafts.get(target) || ['', '', '', '', ''];
      notice.textContent = table.value = ''; sharing.open = false; doc = target;
    }
    refreshTables(holds.ids || []);
    if (start) { // swap Guide me's last starter text for the new one, and keep what the user typed
      if (handed && question.value === handed.text) question.value = handed.draft;
      answered = handed = null;
      const typed = typedText();
      starterMode = start.mode; starter = start.question; question.value = starter + typed;
      seen = question.value; own = 's'.repeat(starter.length) + 'u'.repeat(seen.length - starter.length);
    }
    if (!chats.has(doc)) chats.set(doc, el('div', {}));
    turns.replaceChildren(chats.get(doc));
    share.checked = shared.has(M.e);
    acceptedTerms = { ...(saved['ai.on'] && saved['ai.terms']) };
    const ids = ['local', ...Object.keys(AI_HOSTED)].filter(id => acceptedTerms[id]);
    for (const id of ids) if (id !== 'local' && !keys.has(id)) keys.set(id, await call(() => api.ai.status(id)));
    if (target !== curDoc || mine !== step) return;
    const configured = ids.filter(id => keys.get(id)?.configured);
    options(provider, ids.length ? 'Choose a provider' : 'No provider set up', ids.map(value => el('option', { value, textContent: labelProvider(value) })));
    provider.value = acceptedTerms[preferred || was] ? preferred || was : configured.length === 1 ? configured[0]
      : !configured.length && ids.includes('local') && (saved['ai.localPort'] || ids.length === 1) ? 'local' : '';
    const nextLocal = saved['ai.localModel'] || '';
    if (localDefault !== nextLocal) model.value = nextLocal;
    localDefault = nextLocal;
    if (replacePreview) cancel();
    else show('idle', ids.length ? '' : 'Set up a provider first: Help, then AI Assistant setup.');
    if (provider.value !== was || !cloud() || !catalogId && !catalogStatus.textContent) void refreshModels();
    showChat();
    if (start) { guideDone = start.done; question.focus(); }
    return true;
  }
  CMDS.askAssistant = open;
  $('ai-open').after(Object.assign(button('Ask AI Assistant', () => open()), { id: 'ai-ask' }));
})();
