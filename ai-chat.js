// AI Assistant chat: ask, read the exact request, then Send or Cancel. Like ai-ui.js, injected in an unpackaged preview launch only.
/* global openAiReviewDialog -- ai-review-dialog.js, injected just before this file */
let openAiChat, closeAiChat; // set below, used by model-review.js and ai-ui.js
(() => {
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });
  const chats = new WeakMap(); // document -> its answered turns, for this run only
  let doc, base = null, starter = '', previewId = '', step = 0, answered = null, handed = null; // handed: a panel's unsent question and the draft it covered. answered: who else gets the next answer. step: a reply from an earlier step (closed, cancelled) is ignored

  const notice = el('p', { role: 'status' }), said = el('p', { role: 'status' }), turns = el('div', {});
  const provider = el('select', { ariaLabel: 'Provider' }), model = el('input', { ariaLabel: 'Model name', placeholder: 'Model name' });
  const mode = el('select', { ariaLabel: 'Mode' }, el('option', { value: 'ask', textContent: 'Ask' }), el('option', { value: 'propose', textContent: 'Change model' }));
  const question = el('textarea', { ariaLabel: 'Question', placeholder: 'Ask about the open model', rows: 3 });
  const body = el('pre', { tabIndex: 0, ariaLabel: 'Exact request' }), size = el('p', {}), unsorted = el('p', { id: 'ai-unclassified' }), held = el('p', { id: 'ai-held' }), described = el('p', { id: 'ai-descriptions' }), review = el('div', {}, size, held, unsorted, described, body);
  // Off by default, kept per open model: a replaced model is a new M.e, so it starts off again.
  const shared = new WeakSet(), share = el('input', { type: 'checkbox', onchange: () => { shared[share.checked ? 'add' : 'delete'](M.e); } });
  const shareRow = el('label', { className: 'chk' }, share, ' Send table and column descriptions typed in DataLabs');
  const ask = button('Preview', preview), sendIt = button('Send', send), stop = button('Cancel', cancel);
  question.style.cssText = 'width:100%;box-sizing:border-box;margin-top:6px';
  body.style.cssText = turns.style.cssText = 'max-height:28vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text';
  unsorted.style.cssText = 'max-height:10vh;overflow:auto;overflow-wrap:anywhere;user-select:text';

  // idle: edit and preview. review: the form is locked, so what is shown is what Send sends. busy: waiting for main.
  function show(state, message = '') {
    for (const c of [provider, model, mode, question, share]) c.disabled = state !== 'idle';
    ask.hidden = state !== 'idle'; ask.disabled = !provider.value;
    review.hidden = !previewId;
    sendIt.hidden = state !== 'review'; stop.hidden = state === 'idle';
    said.textContent = message;
  }
  const call = async run => { try { return await run() || {}; } catch { return { error: 'The request failed.' }; } };

  async function preview() {
    const mine = ++step, modelName = model.value.trim();
    if (!modelName) return show('idle', 'Type the model name first.');
    const change = mode.value === 'propose';
    if (change && !OPTS.cur['undo.max']) return show('idle', 'Turn Undo on in Options first.');
    show('busy', 'Preparing the preview…');
    base = change ? snap() : null; // the model the proposal is made against
    const r = await call(() => api.ai.preview({ docId: doc.id, model: change ? JSON.parse(base) : aiView(M), provider: provider.value, modelName, mode: mode.value,
      ...(change && { namespace: VIEW }), question: question.value, descriptions: share.checked }));
    if (mine !== step) return;
    if (!r.previewId) return show('idle', r.error);
    previewId = r.previewId;
    notice.textContent = r.historyDropped ? AI_RESTARTED : '';
    size.textContent = `Exactly this goes to ${provider.selectedOptions[0].textContent}: ${r.bytes} bytes, about ${r.estimatedTokens} tokens. Nothing is sent until you choose Send.`;
    body.textContent = r.body;
    const n = r.unclassified.length;
    unsorted.hidden = !n;
    unsorted.textContent = `${n} ${n === 1 ? 'table has' : 'tables have'} no classification and will be sent: ${r.unclassified.join(', ')}`;
    held.hidden = !r.unknown;
    if (r.unknown) held.textContent = `${r.unknown.length} ${r.unknown.length === 1 ? 'table is' : 'tables are'} held back, not sent: a table is classified and DataLabs cannot tell where some columns here came from: ${r.unknown.join(', ')}`;
    const ds = r.descriptions;
    described.hidden = !ds;
    if (ds) described.textContent = [`Descriptions sent: ${ds.sent}, including those of unclassified tables.`,
      ds.notTyped && `${ds.notTyped} not sent: not typed in DataLabs (edit one to send it).`,
      ds.omitted.length && `${ds.omitted.length} not sent: excluded name or credential-like text in ${ds.omitted.join(', ')}.`].filter(Boolean).join(' ');
    show('review', r.warning);
    body.scrollTop = 0; body.focus(); // not Send: a second Enter must not send
  }

  async function send() {
    const mine = ++step, id = previewId, asked = question.value;
    const source = `AI-generated, unverified · ${provider.selectedOptions[0].textContent} · ${model.value.trim()}`;
    show('busy', 'Sent. Waiting for the answer…');
    stop.focus();
    const r = await call(() => api.ai.send(doc.id, id));
    if (mine !== step) return;
    previewId = '';
    if (r.proposalId) return propose(r);
    if (typeof r.answer !== 'string') return show('idle', [r.error, r.warning].filter(Boolean).join(' '));
    chats.get(doc).append(el('p', {}, el('b', { textContent: 'You: ' }), asked), el('p', {}, el('b', { textContent: 'Assistant: ' }), r.answer), el('p', {}, el('small', { textContent: source })));
    question.value = '';
    show('idle', r.warning);
    if (answered) { const to = answered; answered = null; dlg.close(); return to(r.answer, source); }
    turns.scrollTop = turns.scrollHeight; question.focus();
  }

  // The review is the only way in: Accept claims main's copy once, and installs it only over the unchanged model.
  function propose({ proposalId, groups, warning }) {
    show('idle', warning);
    if (!groups.some(g => g.rows.length)) return show('idle', 'The assistant proposed no changes. Treat that fix as advice only.');
    const before = base;
    openReview({ target: doc, before, model: () => JSON.parse(before), proposalId, groups, provider: provider.selectedOptions[0].textContent },
      (text, ok) => { if (ok) question.value = ''; show('idle', text); });
  }
  // say(text, ok) reports the outcome; model() is what main compares with the model it checked.
  function openReview({ target, before, model, proposalId, groups, provider }, say) {
    const fresh = () => curDoc === target && VIEW === 'logical' && snap() === before;
    openAiReviewDialog(document.body, { groups, provider }, {
      onReject: async () => {
        const said = 'Rejected. Your model has not changed.';
        say(said);
        const r = await call(() => api.ai.reject(target.id, proposalId));
        if (r.warning) say(`${said} ${r.warning}`);
      },
      onAccept: async () => {
        const r = await call(() => api.ai.claim(target.id, proposalId, fresh() ? model() : null));
        if (!r.model || !fresh()) return say(r.error || 'The model changed after this proposal was made. Ask again.');
        applyModel(r.model, { reviewed: true });
        say(['Changes applied. One Undo restores the model.', r.warning].filter(Boolean).join(' '), true);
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
    const sent = previewId && sendIt.hidden;
    step++; previewId = '';
    call(() => api.ai.cancel(doc.id));
    show('idle', sent ? 'Cancelled. The request may already have reached the provider.' : 'Cancelled. Nothing was sent.');
    question.focus();
  }

  const dlg = el('dialog', { id: 'ai-chat', className: 'wide', ariaLabel: 'AI Assistant', onclose: () => {
    if (!stop.hidden) cancel();
    if (handed && question.value === handed.text) question.value = handed.draft; // not sent or edited: the user's draft comes back
    answered = handed = null;
  } },
    el('h3', { textContent: 'AI Assistant' }), notice, turns, provider, model, mode, question, shareRow, review, said,
    el('menu', {}, button('Help', () => openDialogHelp('ai-chat')), ask, sendIt, stop, button('Close', () => dlg.close())));
  document.body.append(dlg);
  document.head.append(el('link', { rel: 'stylesheet', href: 'ai-review-dialog.css' }));

  // Other panels fill in the question; the user still previews and sends it here.
  openAiChat = async (text, how, to) => { await open(); if (stop.hidden) { handed = { text, draft: question.value }; question.value = text; mode.value = how; answered = to; } };

  // Turn off closes the chat. The question stays in it; true says there is one, so the user can be told.
  closeAiChat = () => { const kept = handed && question.value === handed.text ? handed.draft : question.value; dlg.close(); return !!kept.trim(); };

  // Which characters are Guide me's starter (s) and which the user's (u), kept per edit: comparing texts cannot tell equal words apart.
  let seen = '', own = '', from = 0;
  question.onbeforeinput = () => { from = question.selectionStart; if (question.value !== seen) { seen = question.value; own = 'u'.repeat(seen.length); } };
  question.oninput = () => {
    const now = question.value, end = now.length - question.selectionEnd, at = Math.min(from, question.selectionEnd), tail = seen.length - end;
    const same = at <= tail && now.slice(0, at) === seen.slice(0, at) && now.slice(now.length - end) === seen.slice(tail); // else unclear, such as an undo: all the user's
    own = same ? own.slice(0, at) + 'u'.repeat(now.length - end - at) + own.slice(tail) : 'u'.repeat(now.length);
    seen = now;
  };
  // The user's words without the starter. All of the text when part of the starter is gone: the user rewrote it.
  const typedText = () => (question.value !== seen || own.split('s').length - 1 !== starter.length ? question.value
    : seen.replace(/[^]/g, (c, i) => (own[i] === 's' ? '\0' : c)).replace(/^\0+|\0+$/g, '').replace(/(\s?)\0+/g, (_, space) => space || ' '));

  // start: Guide me's { mode, question, done }. It fills the form and never sends; done runs when the chat closes.
  async function open(start) {
    const saved = await api.optionsGet(), terms = saved['ai.on'] ? saved['ai.terms'] || {} : {}, was = provider.value;
    closeHelp();
    if (dlg.open && !stop.hidden) return; // back from the chat's own Help: keep the review or the request in flight
    if (doc !== curDoc) { question.value = notice.textContent = ''; doc = curDoc; }
    if (start) { // swap Guide me's last starter text for the new one, and keep what the user typed
      const typed = typedText();
      mode.value = start.mode; starter = start.question; question.value = starter + typed;
      seen = question.value; own = 's'.repeat(starter.length) + 'u'.repeat(seen.length - starter.length);
    }
    if (!chats.has(doc)) chats.set(doc, el('div', {}));
    turns.replaceChildren(chats.get(doc));
    share.checked = shared.has(M.e);
    provider.replaceChildren(...Object.entries({ local: 'the local model', ...AI_HOSTED }).filter(([id]) => terms[id]).map(([value, textContent]) => el('option', { value, textContent })));
    if (terms[was]) provider.value = was;
    show('idle', provider.value ? '' : 'Set up a provider first: Help, then AI Assistant setup.');
    dlg.showModal();
    if (start) { dlg.addEventListener('close', start.done, { once: true }); question.focus(); }
  }
  CMDS.askAssistant = open;
  $('ai-open').after(Object.assign(button('Ask AI Assistant', () => open()), { id: 'ai-ask' }));
})();
