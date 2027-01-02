// AI Assistant chat: Enter sends; a new destination or new content shows the check card first. Like ai-ui.js, injected in an unpackaged preview launch only.
/* global openAiReviewDialog -- ai-review-dialog.js, injected just before this file */
let openAiChat, closeAiChat; // set below, used by model-review.js and ai-ui.js
(() => {
  const el = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const button = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });
  const inline = text => text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__)/).map((s, i) => i % 2
    ? s.startsWith('`') ? el('code', { textContent: s.slice(1, -1) }) : el('strong', {}, ...inline(s.slice(2, -2))) : s);
  const answerArticle = (blocks, source, noReview) => el('article', { className: 'ai-answer' },
    el('header', {}, el('b', { textContent: 'Assistant' }), el('small', { textContent: ` · ${source}` })),
    ...(noReview ? [el('p', { className: 'ai-no-review', textContent: 'DataLabs: this reply did not open Review or change your model.' })] : []), ...blocks);
  const omissionLines = text => (text?.split('\n') ?? []).map(line => el('p', { textContent: `Not included: ${line}` }));
  // shortcut: render basic answer markup only; unsupported Markdown stays literal.
  function formatAnswer(text, source, asked = '', adviceFooter) {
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
    if (adviceFooter) blocks.push(el('p', { className: 'ai-no-review', textContent: adviceFooter }));
    return answerArticle(blocks, source, !adviceFooter && /\bC[1-9]\d*\b/i.test(`${asked}\n${text}`));
  }
  // shortcut: recognize clear English requests locally; ask rather than guessing at the rest.
  function inferIntent(text) {
    const typed = text.trim().replace(/^please[, ]+\s*/i, '');
    const polite = /^(?:can|could|would|will) you\s+(?:please\s+)?(.+?)\s*\??$/is.exec(typed);
    const words = polite ? polite[1] : typed;
    // A constraint can qualify a concrete edit without turning it into a feasibility question.
    const [edit, constraint] = words.split(/\s+without\s+/i, 2);
    if (polite && /\b(?:if|whether|possible|safely)\b/i.test(edit)) return 'ask';
    if (/^(?:build|implement|apply)\s+\p{L}/iu.test(edit) && !words.endsWith('?') && !/\bor\b/i.test(edit)) return 'propose';
    if (/^(?:add|create|rename|remove|delete|drop|move|split|merge|replace|change|convert|update|propose)\s+\p{L}/iu.test(edit)) {
      if (polite && constraint && /^\S+\s+(?:a|an)\s+(?:(?:primary|foreign)\s+)?(?:model|table|column|key|relationship|entity|attribute)$/i.test(edit)) return 'ask';
      if (words.endsWith('?') || /\bor\b|^\S+\s+(?:it|this|that|something|(?:one|any) of)\b|\b(?:to|with)\s+(?:something|anything)\b/i.test(edit)
        || /^\S+\s+(?:(?:the|a|an)\s+)?(?:model|table|column|key|relationship|entity|attribute)(?:\s+please)?[.!\s]*$/i.test(edit)) return 'ask';
      if (/^rename\b/i.test(edit) && !/^rename\s+.+\s+to\s+\S/i.test(edit)) return 'ask';
      if (/^(?:change|update|convert|replace)\b/i.test(edit) && !/\b(?:to|with|by|from)\s+\p{L}/iu.test(edit)) return 'ask';
      return 'propose';
    }
    const setDescription = /^set\s+(?:the\s+)?(.+?)\s+description\s+to\s+["“']?[^\s"“'.]/i.exec(words)?.[1];
    if (setDescription && !typed.endsWith('?') && !/\bor\b|^(?:it|this|that|something|(?:one|any) of)\b|^(?:a |an )?(?:table|entity|column|attribute)$/i.test(setDescription)) return 'propose';
    return 'ask';
  }
  // shortcut: recognize English references to the last reply; do not infer a target from older turns.
  const adviceCommand = text => text.trim().replace(/^(?:can|could|would|will)\s+y\s*o\s*u(?:\s+|(?=please\b))/i, '').replace(/^please[, ]+/i, '');
  const meansSuggestion = text => /^(?:add|apply|create|make|do|implement)\s+(?:that|those|it|them|this|(?:this|that|those|the|your|the suggested|your suggested) (?:changes?|recomm?endations?|suggestions?)|what you suggested|the changes? you suggested)(?:\s+(?:for me|to (?:the|my) model|please))*[\s.?!]*$/i.test(text) ||
    /^(?:change|revise|update|modify|edit)\s+(?:the|my|this)\s+(?:model|schema)\s+(?:as per|according to|based on|following|using|to reflect)\s+(?:the|your|those)\s+(?:changes|recomm?endations|suggestions)[\s.?!]*$/i.test(text);
  // A request to apply a range, option or named subset still refers to the latest advice.
  const modelReference = text => /^(?:please\s+)?build\s+(?:it|the model)(?:\s+please)?[.?!\s]*$/i.test(text.trim());
  const appliesAdvice = text => /^(?:change of plan\s*[:.!]\s*(?:[^\s.!?][^.!?\r\n]*[.!]\s+)*?)?(?:(?:can|could|would|will) you\s+)?(?:please[, ]+)?(?:apply|implement|build)\s+(?:only\s+)?(?:[a-z]?\d+\b|all\b|(?:the\s+)?option\b|the\s+(?:first|second|third|last|chosen|preferred)\b|the\s+(?:descriptions?|renames?|recommendations?|changes?|suggestions?)\b)/i.test(text.trim());
  const numberedAfterSentence = text => /^(?:[^.!?"“”`\r\n]+\.\s+){1,3}?(?:apply|implement|build)\s+(?:only\s+)?C\d+\b/i.test(text);
  // shortcut: check explicit qualified references and inline column lists; the provider handles other prose.
  function conflictingKeys(answer) {
    const text = answer.replace(/[`*]/g, ''), targets = new Map(), lists = new Map();
    for (const [, table, column, to] of text.matchAll(/\b(\w+)\.(\w+)\s+(?:\w+(?:\(\d+(?:,\d+)?\))?[ \t]+)?(?:nullable\s+)?(?:references?|refers? to|points? to)\s+(\w+\.\w+)\b/gi)) {
      const source = `${table}.${column}`.toLowerCase(), earlier = targets.get(source);
      if (earlier && earlier.toLowerCase() !== to.toLowerCase()) return [earlier, to];
      targets.set(source, to);
      const key = table.toLowerCase();
      if (!lists.has(key)) {
        const list = new RegExp(`\\b${table}[ \\t]*(?:\\([^\\n)]*\\)[ \\t]*)?:([^.;\\n]+)`, 'i').exec(text)?.[1];
        lists.set(key, list?.split(',').map(field => /^\s*(\w+)\s+\w/.exec(field)?.[1]).filter(Boolean) ?? []);
      }
      const names = lists.get(key);
      const near = names.find(name => name.toLowerCase().endsWith(`_${column.toLowerCase()}`));
      if (near && !names.some(name => name.toLowerCase() === column.toLowerCase())) return [`${table}.${near}`, `${table}.${column}`];
    }
  }
  let asking = null; // what the previewed request says
  const chats = new WeakMap(), drafts = new WeakMap(), advice = new WeakMap(); // per open document, for this run only
  let doc, base = null, starter = '', previewId = '', step = 0, answered = null, handed = null; // handed: a panel's unsent question and the draft it covered. answered: who else gets the next answer. step: a reply from an earlier step (closed, cancelled) is ignored
  let guideDone, deferred, starterMode, localDefault = '', acceptedTerms = {};

  const notice = el('p', { role: 'status' }), said = el('p', { role: 'status' }), turns = el('div', {});
  const provider = el('select', { id: 'ai-compose-provider', ariaLabel: 'Provider' }), model = el('input', { id: 'ai-compose-local', ariaLabel: 'Model name', placeholder: 'Model name' });
  const hosted = el('select', { id: 'ai-compose-hosted', ariaLabel: 'Model' }), search = el('input', { type: 'search', ariaLabel: 'Search models', placeholder: 'Search models' });
  const catalogStatus = el('p', { role: 'status' }), fixCatalog = button('Try again');
  provider.hidden = true; hosted.size = 8;
  const providers = el('div', {}), fullName = el('p', {}), apply = button('Use model', () => choose());
  const localPanel = el('div', {}, model, apply), cloudPanel = el('div', {}, search, hosted, fullName);
  const picker = el('div', { className: 'ai-model-picker', hidden: true }, providers, localPanel, cloudPanel);
  const modelLink = button('', () => toggle(modelLink)), providerLink = button('', () => toggle(providerLink));
  const dot = el('span', { ariaHidden: 'true' }), fileNote = el('p', {});
  let active, previous;
  function dismiss(focus = true) {
    if (!active) return;
    const link = active;
    if (link === modelLink) (cloud() ? hosted : model).value = previous;
    active = null; picker.hidden = true; link.ariaExpanded = 'false';
    if (focus) link.focus();
  }
  function choose() {
    if (cloud() && (!hosted.value || hosted.selectedOptions[0].hidden)) return;
    previous = (cloud() ? hosted : model).value;
    if (cloud()) lastModel.set(provider.value, previous);
    dismiss(); modelChanged();
  }
  function toggle(link) {
    if (active === link) return dismiss();
    dismiss(false);
    active = link; link.ariaExpanded = 'true'; picker.hidden = false;
    providers.hidden = link !== providerLink;
    localPanel.hidden = link !== modelLink || cloud();
    cloudPanel.hidden = link !== modelLink || !cloud();
    if (link === providerLink) {
      providers.replaceChildren(el('strong', { textContent: 'Provider' }));
      for (const option of provider.options) {
        if (!option.value) continue;
        const item = button(option.value === 'local' ? 'Local' : option.text, () => {
          dismiss();
          if (!option.selected) { provider.value = option.value; provider.onchange(); }
        });
        item.value = option.value;
        if (option.selected) { item.ariaCurrent = 'true'; item.append(' ✓'); }
        providers.append(item);
      }
      (providers.querySelector('[aria-current]') || providers.querySelector('button')).focus();
    } else {
      previous = (cloud() ? hosted : model).value;
      search.value = ''; search.oninput();
      (cloud() ? search.hidden ? hosted : search : model).focus();
    }
  }
  picker.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); }
    if (e.key === 'ArrowDown' && e.target === search) { e.preventDefault(); hosted.focus(); }
    if (e.key === 'Enter' && [model, hosted].includes(e.target)) { e.preventDefault(); choose(); }
  };
  picker.addEventListener('focusout', e => { if (!picker.contains(e.relatedTarget)) dismiss(false); });
  // Keep focus inside until click toggles the same link, rather than reopening it on blur.
  for (const link of [providerLink, modelLink]) link.onmousedown = e => { if (active === link) e.preventDefault(); };
  providers.onkeydown = e => {
    if (e.key === 'ArrowDown') e.target.nextElementSibling?.focus();
    if (e.key === 'ArrowUp') e.target.previousElementSibling?.focus();
  };
  const keys = new Map(), lastModel = new Map();
  let catalogId, modelStep = 0;
  const cloud = () => !!provider.value && provider.value !== 'local';
  const termsChanged = id => window.AI_CARDS[id] && acceptedTerms[id]?.version !== window.AI_CARDS[id].version;
  const modelName = () => (cloud() ? hosted : model).value.trim();
  const options = (control, label, list) => control.replaceChildren(el('option', { value: '', textContent: label }), ...list);
  const labelProvider = id => `${AI_HOSTED[id] || 'the local model'}${keys.get(id)?.configured === false && !keys.get(id).unavailable && !keys.get(id).cloudUnavailable ? ' (no key)' : ''}`;
  let spec, ordinary, filename, reading = false;
  const prompt = 'Build a detailed model from this document.';
  const file = el('input', { type: 'file', accept: '.txt,.md', hidden: true });
  const attach = Object.assign(button('Attach', e => { if (e.isTrusted) file.click(); }), { ariaLabel: 'Attach a text or Markdown file' });
  const remove = button('×', () => { detach(); show('idle'); question.focus(); });
  const label = el('span', {}), chip = el('div', { hidden: true }, label, remove);
  const documentText = el('pre', {}), details = el('details', { hidden: true }, el('summary', { textContent: 'Show document text' }), documentText);
  documentText.style.cssText = 'white-space:pre-wrap;user-select:text';
  const info = el('small', {}), technical = el('details', { hidden: true }, el('summary', { textContent: 'Details' }), info);
  function detach() {
    file.value = ''; reading = false;
    if (!spec) return;
    spec = filename = undefined; chip.hidden = details.hidden = technical.hidden = true;
    label.title = label.textContent = documentText.textContent = remove.ariaLabel = destination.textContent = fileNote.textContent = '';
    technical.remove(); info.textContent = said.textContent = '';
    chats.set(doc, ordinary.chat); turns.replaceChildren(ordinary.chat);
    [question.value, starterMode, starter, seen, own] = ordinary.draft; ordinary = null;
    retries.delete(doc); advice.delete(doc);
  }
  file.onchange = async () => {
    const f = file.files[0], target = doc, mine = step;
    file.value = '';
    if (!f || !target || attach.disabled || attach.hidden) return;
    const name = f.name.replace(/[\p{Cc}\p{Cf}]/gu, ''), short = name.length > 28 ? `${name.slice(0, 14)}…${name.slice(-12)}` : name;
    if (!/\.(txt|md)$/i.test(f.name)) return show('idle', 'Only .txt and .md files can be attached. Export the document as text and try again.');
    if (f.size > 32768) return show('idle', `${short} is larger than 32 KB. Attach a smaller file.`);
    reading = true; show('idle', `Reading ${short}…`);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(await f.arrayBuffer()); } catch { /* unreadable */ }
    if (target !== doc || mine !== step || !reading) return;
    reading = false;
    if (text === undefined || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(text)) return show('idle', `Couldn’t read ${short}. Save it as UTF-8 text and attach it again.`);
    if (!text.trim()) return show('idle', `${short} is empty.`);
    spec = { text, id: crypto.randomUUID(), thread: [] };
    filename = short;
    ordinary = { chat: chats.get(doc), draft: [question.value === handed?.text ? handed.draft : question.value, starterMode, starter, seen, own] };
    chats.set(doc, el('div', {}, el('p', { textContent: 'New conversation for this file. Removing the file clears it and brings back your earlier chat.' })));
    details.before(technical);
    turns.replaceChildren(chats.get(doc));
    retries.delete(doc); advice.delete(doc); answered = handed = null;
    label.title = name; label.textContent = `${short} · ${Math.ceil(f.size / 1024)} KB`;
    remove.ariaLabel = `Remove ${name}`; chip.hidden = false;
    if (!question.value.trim()) question.value = prompt;
    show('idle'); question.focus();
  };
  function modelChanged() {
    attach.disabled = reading || provider.value !== 'local';
    attach.hidden = !!spec || ask.hidden;
    ask.disabled = reading || !provider.value || (cloud() && (!!spec || !hosted.value)); drawLine();
  }
  async function refreshModels() {
    dismiss(false);
    const id = provider.value, mine = ++modelStep;
    catalogId = undefined; search.value = ''; search.hidden = fixCatalog.hidden = true;
    fixCatalog.disabled = provider.disabled;
    model.hidden = id !== 'local'; hosted.hidden = !cloud(); hosted.disabled = true;
    options(hosted, 'Choose a model', []);
    catalogStatus.textContent = ''; modelChanged();
    void call(() => api.ai.hostedModels(null));
    if (!cloud()) return;
    const name = AI_HOSTED[id];
    if (termsChanged(id)) {
      catalogStatus.textContent = `${name}’s data terms changed.`;
      fixCatalog.textContent = 'Review terms'; fixCatalog.hidden = false;
      drawLine(); return;
    }
    catalogStatus.textContent = `Getting models from ${name}…`; drawLine();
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
      drawLine(); return;
    }
    catalogId = r.catalogId; const catalogModels = r.models;
    options(hosted, 'Choose a model', catalogModels.map(m => el('option', { value: m.id, textContent: m.name })));
    hosted.value = catalogModels.find(m => m.id === lastModel.get(id))?.id || (!lastModel.has(id) && catalogModels.length === 1 ? catalogModels[0].id : '');
    hosted.disabled = !stop.hidden; search.hidden = catalogModels.length <= 20;
    catalogStatus.textContent = '';
    modelChanged();
  }
  fixCatalog.onclick = async e => {
    if (!e.isTrusted) return;
    const id = provider.value;
    if (!termsChanged(id)) return fixCatalog.textContent === 'Try again' ? refreshModels() : window.openAiKeySetup(id);
    const mine = modelStep, turn = step, { version } = window.AI_CARDS[id];
    fixCatalog.disabled = true; said.textContent = '';
    const consent = await call(() => api.ai.acceptTerms(id));
    if (mine !== modelStep || turn !== step) return;
    fixCatalog.disabled = false;
    if (!consent.ok) {
      if (consent.error !== 'Not confirmed.') said.textContent = consent.error;
      return;
    }
    acceptedTerms[id] = { version };
    return refreshModels();
  };
  search.oninput = () => {
    const text = search.value.trim().toLowerCase();
    for (const option of hosted.options) option.hidden = !option.value || !`${option.text} ${option.value}`.toLowerCase().includes(text);
    if (hosted.selectedOptions[0]?.hidden) hosted.selectedIndex = -1;
    hosted.oninput();
  };
  hosted.oninput = () => { fullName.textContent = hosted.selectedOptions[0]?.text || ''; };
  hosted.onclick = e => { if (e.target.tagName === 'OPTION') choose(); };
  provider.onchange = () => { review.hidden = true; said.textContent = ''; void refreshModels(); };
  api.ai.onKeyChanged(id => {
    keys.delete(id); lastModel.delete(id);
    if (doc && provider.value === id) { if (!stop.hidden) cancel(); void refreshModels(); }
  });
  const question = el('textarea', { id: 'ai-compose-question', ariaLabel: 'Question', placeholder: 'Ask about your project', rows: 5 });
  const destination = el('p', { id: 'ai-chat-destination' });
  const unsorted = el('p', { id: 'ai-unclassified' }), held = el('p', { id: 'ai-held' }), described = el('p', { id: 'ai-descriptions' });
  const exception = el('p', {});
  const heading = el('h4', { tabIndex: -1 });
  const personal = el('pre', {}), personalNote = el('p', { textContent: 'Includes Model Personality' });
  const editPersonal = button('Edit Model Personality', () => window.editAiPersonality?.());
  personal.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;user-select:text';
  const review = el('div', {}, heading, destination, exception, held, unsorted, described, personalNote, personal, editPersonal, details);
  review.style.overflowWrap = 'anywhere';
  // A double click must not confirm the card that its first click opened.
  const ask = button('Send', e => e.isTrusted && submit()), sendIt = button('Send', e => e.isTrusted && e.detail < 2 && send()), stop = button('Cancel', e => e.detail < 2 && cancel()); // a double click on Send lands here
  ask.id = 'ai-compose-send'; sendIt.id = 'ai-compose-confirm';
  const submit = () => {
    if (ask.hidden || ask.disabled) return;
    const token = api.ai.beginSend(doc.id, JSON.stringify([doc.id, VIEW, editorRevision, snap()]));
    if (token) return preview(token);
  };
  question.onkeydown = e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || !e.isTrusted) return;
    e.preventDefault();
    if (!e.repeat) submit();
  };
  const line = el('div', { id: 'ai-chat-line' }, el('span', {}, modelLink, dot), providerLink);
  api.ai.onSent(id => { if (stream && stream.id === id && !stream.partial) said.textContent = stream.waiting; });
  ask.className = sendIt.className = 'primary'; sendIt.setAttribute('aria-describedby', destination.id);
  ask.setAttribute('aria-describedby', line.id);
  const reopen = Object.assign(button('AI Assistant', () => open()), { id: 'ai-chat-reopen' });
  const collapse = Object.assign(button('»', () => { dlg.close(); reopen.focus(); }), { ariaLabel: 'Collapse' });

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
    if (!p.retry && retries.get(doc) !== p) p.node.remove();
    if (p.fromBox && !question.value) question.value = p.text;
  }
  function drawLine() {
    const setup = provider.options.length > 1;
    modelLink.hidden = !setup;
    modelLink.textContent = (provider.value && modelName()) || (cloud() && !catalogId && fixCatalog.hidden ? 'Getting models…' : 'Choose a model');
    dot.textContent = setup ? ' · ' : '';
    providerLink.textContent = provider.value === 'local' ? 'Local' : provider.selectedOptions[0]?.text || 'Choose a provider';
    providerLink.disabled = provider.disabled || !setup;
    modelLink.disabled = provider.disabled || !provider.value || (cloud() && !catalogId);
    for (const [link, name] of [[modelLink, 'Model'], [providerLink, 'Provider']]) {
      link.ariaLabel = link.disabled ? link.textContent : `${name}: ${link.textContent}. Change`;
      link.ariaExpanded = String(active === link);
    }
    attach.title = cloud() ? 'Attach works with the local model only.' : 'UTF-8 text or Markdown · up to 32 KB';
    fileNote.textContent = !spec ? '' : cloud() ? 'The document stays on this computer. Choose the local model or remove the file.' : `with ${filename}`;
  }
  // idle: edit and send. review: the form is locked, so what the card shows is what Send sends. busy: waiting for main.
  function show(state, message = '') {
    dismiss(false);
    if (state === 'idle') { asking = null; restore(); }
    ask.textContent = retries.get(doc)?.text === question.value ? 'Try again' : 'Send';
    for (const c of [provider, model, search, fixCatalog, ...turns.querySelectorAll('button')]) c.disabled = state !== 'idle';
    remove.disabled = state !== 'idle';
    hosted.disabled = state !== 'idle' || !catalogId;
    question.readOnly = state !== 'idle'; // not disabled: focus stays, so a second Enter lands here and does nothing
    ask.hidden = state !== 'idle'; modelChanged();
    review.hidden = state !== 'review';
    // Keep Send in place while waiting so a second click cannot land on Stop or Help.
    sendIt.hidden = state === 'idle'; sendIt.disabled = state !== 'review';
    line.hidden = state === 'review'; // the card says it
    stop.hidden = state === 'idle'; stop.textContent = state === 'busy' ? 'Stop' : 'Cancel';
    drawLine();
    reopen.textContent = `AI Assistant${state === 'busy' ? ' · waiting' : state === 'review' || deferred ? ' · review' : ''}`;
    said.textContent = message;
  }
  const call = async run => { try { return await run() || {}; } catch { return { error: 'The request failed.' }; } };

  async function preview(token) {
    const mine = ++step, chosen = modelName();
    if (!chosen || cloud() && !catalogId) return show('idle', cloud() ? 'Choose a model first.' : 'Type the model name first.');
    const text = question.value;
    if (!text.trim()) return show('idle', 'Type a question first.');
    const whole = !spec && (meansSuggestion(adviceCommand(text)) || modelReference(text)), followUp = whole || !spec && (appliesAdvice(text) || numberedAfterSentence(text)), last = advice.get(doc);
    if (followUp && (!last || last.view !== VIEW || last.revision !== editorRevision)) {
      if (modelReference(text) && !last) return show('idle', 'What should the model cover?');
      return show('idle', last ? 'The model changed since that suggestion. Ask for fresh advice or describe the change.' : 'Which recommendation should I apply? Describe the change or ask for advice first.');
    }
    if (whole && last.conflict) {
      const [a, b] = last.conflict;
      return show('idle', `The recommendation names both ${a} and ${b}. Which should I use? Describe the intended change.`);
    }
    const renameReply = last?.renameConfirmation && /^\s*(?:yes|no)\b/i.test(text);
    const requestMode = ((spec || followUp || renameReply) && 'propose') || (text === handed?.text && handed.mode) ||
      (starter && text.startsWith(starter) && starterMode) ||
      (last && /^\s*(?:please\s+)?(?:drop|remove|skip)\s+C\d+\b/i.test(text) ? 'ask' : inferIntent(text));
    const change = requestMode === 'propose';
    if (change && !OPTS.cur['undo.max']) return show('idle', 'Turn Undo on in Options first.');
    const id = provider.value, catalog = catalogId, version = window.AI_CARDS[id]?.version;
    previewId = '';
    post(text, true);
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
      ...(text === handed?.text && editorRevision === handed.revision && { reviewFix: handed.fix }),
      ...(id !== 'local' && { catalogId: catalog }), ...(change && { namespace: VIEW }), question: text, spec, retry: pending.retry, descriptions: false }, token));
    if (mine !== step) return;
    if (!r.previewId) { show('idle', r.error); if (r.error?.startsWith('Model list changed')) void refreshModels(); return; }
    notice.textContent = r.historyDropped ? AI_RESTARTED : '';
    if (r.historyDropped) {
      retries.delete(doc);
      advice.delete(doc);
      pending.retry = false;
      chats.get(doc).replaceChildren();
      chats.get(doc).append(pending.node);
      // "That" would now point at nothing.
      if (followUp) { void call(() => api.ai.cancel(doc.id)); return show('idle', 'The earlier suggestion can no longer be sent. Ask again.'); }
    }
    previewId = r.previewId;
    const to = `To: ${chosen}, ${id === 'local' ? 'on this computer' : `${AI_HOSTED[id]} (external service)`}`;
    asking = { r, ...(followUp && { advice: last }) };
    if (r.direct) return send();
    renderCard(r, to);
    show('review', r.warning);
    pending.node.scrollIntoView({ block: 'start' });
    review.scrollIntoView({ block: 'nearest' });
    if (dlg.contains(document.activeElement)) heading.focus({ preventScroll: true }); // a second Enter never confirms
  }

  function renderCard(r, to) {
    const n = r.unclassified.length;
    details.hidden = !spec; details.open = !!spec; documentText.textContent = spec?.text ?? '';
    technical.hidden = !spec; technical.open = false;
    info.textContent = spec ? `${r.localEndpoint} · ${r.objects} model objects` : '';
    destination.style.whiteSpace = 'pre-line';
    destination.textContent = spec ? `${to}\n${label.textContent} · ${spec.text.split(/\r\n?|\n/).length} lines\nThe local server may log or forward requests.` : to;
    personal.textContent = r.personality ?? ''; personal.hidden = personalNote.hidden = editPersonal.hidden = !r.personality;
    heading.textContent = 'Check before sending';
    exception.hidden = !r.exception;
    exception.textContent = r.exception ? `Included for this request only: ${r.exception} (structure only).` : '';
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
    const article = formatAnswer(text, modelName());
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
    if (asking.advice && (asking.advice.view !== VIEW || asking.advice.revision !== editorRevision)) {
      void call(() => api.ai.cancel(doc.id)); previewId = '';
      return show('idle', 'The model changed since that suggestion. Ask for fresh advice or describe the change.');
    }
    const mine = ++step, id = previewId;
    const sentDoc = doc, sentView = VIEW, sentRevision = editorRevision, sentModel = snap();
    const chosen = modelName(), waiting = asking.r.localReply ? 'Checking your reply…' : spec ? `Analysing ${filename}…` : `Waiting for ${chosen}…`;
    const active = stream = { doc: sentDoc, id, step: mine, partial: null, waiting };
    const current = () => mine === step && doc === sentDoc && curDoc === sentDoc;
    const unchanged = () => curDoc === sentDoc && VIEW === sentView && editorRevision === sentRevision && snap() === sentModel;
    const stale = () => { void call(() => api.ai.cancel(sentDoc.id)); show('idle', 'The model changed. Send it again.'); };
    const source = `AI-generated, unverified · ${provider.selectedOptions[0].textContent} · ${chosen}`;
    const response = call(() => api.ai.send(sentDoc.id, id)); // consume the gesture before disabling the confirmation button
    // Main can still require confirmation or refuse the request before transmission.
    show('busy', asking.r.exception || cloud() && !asking.r.direct ? 'Waiting for your approval. Nothing has been sent.' : waiting);
    question.focus();
    let r = await response;
    if ((typeof r.answer === 'string' || r.proposalId) && current() && cloud()) lastModel.set(provider.value, chosen);
    if (stream !== active || !current()) return;
    const heldBack = asking.r.unknown && `Not sent: ${asking.r.unknown.join(', ')}. DataLabs could not confirm where some columns came from.`;
    if (asking.r.direct && !r.error) r = { ...r, warning: [heldBack, asking.r.warning, r.warning].filter(Boolean).join(' ') };
    const { partial } = active;
    stream = null;
    stop.textContent = 'Cancel';
    previewId = '';
    if (partial && typeof r.answer !== 'string') return interrupt(partial, 'Cut off');
    const moved = typeof r.answer === 'string' && aiMovedSince([sentDoc.id, sentView, sentRevision]);
    if ((r.trace || r.proposalId || r.clarify || r.omitted || r.assistantNote || typeof r.answer === 'string' && !moved) && !unchanged()) {
      if (partial) interrupt(partial, 'Cut off');
      return stale();
    }
    if (spec && r.trace) {
      retries.delete(doc);
      // Keep conversation context, not UI-only trace fields that are invalid in a reply.
      const { why, gaps, question } = r.trace;
      const advice = [...why.map(w => w.reason), ...gaps.map(g => `Not added: ${g.reason}`), question].filter(Boolean).join('\n');
      spec.thread.push({ user: pending.text, advice });
      const reason = openAiReviewDialog.reasons(r.trace, spec.text);
      chats.get(doc).append(reason);
      if (!r.proposalId) { keep(); show('idle', r.warning); reason.scrollIntoView({ block: r.trace.question ? 'end' : 'start' }); return; }
    }
    if (r.proposalId) {
      const posted = keep();
      if (dlg.open) { pending = posted; return propose(r); }
      deferred = () => unchanged() ? propose(r) : stale();
      show('idle', 'A proposal is ready to review.');
      pending = posted; // still unanswered: closing before the review puts the message back
      return;
    }
    if (r.clarify || r.omitted || r.assistantNote) {
      const posted = keep(); retries.delete(doc);
      if (r.omitted) restore(posted);
      const notes = r.assistantNote ? [el('p', { className: 'ai-note', textContent: `Assistant's note: ${r.assistantNote}` })] : [];
      notes.push(...omissionLines(r.omitted));
      const reply = r.clarify ? formatAnswer(r.clarify, chosen, posted.text) : answerArticle(notes, chosen, true);
      chats.get(doc).append(reply);
      if (r.numberedClarification || r.renameConfirmation) {
        const ack = await call(() => api.ai.acknowledge(sentDoc.id, id));
        if (!current()) return;
        if (!ack.ok || !unchanged()) advice.delete(doc);
        else if (r.renameConfirmation) advice.set(doc, { view: sentView, revision: sentRevision, renameConfirmation: true });
      } else if (r.retryRename) advice.set(doc, { view: sentView, revision: sentRevision });
      else advice.delete(doc);
      show('idle', r.warning);
      if (dlg.open) { reply.scrollIntoView({ block: 'nearest' }); question.focus({ preventScroll: true }); }
      return;
    }
    if (spec && r.error && pending) {
      // A refused reply does not erase a sent clarification. Never retain the invalid reply.
      if (r.specReplyRejected && unchanged() && spec.thread.length && !pending.retry) {
        spec.thread.push({ user: pending.text, outcome: 'No proposal was applied.' });
      }
      retries.set(doc, pending);
    }
    if (typeof r.answer !== 'string') return show('idle', [r.error, r.warning].filter(Boolean).join(' '));
    const { node: you, text: asked } = keep(), reply = formatAnswer(r.answer, chosen, asked, r.advice);
    const pane = turns.parentElement, follow = !!partial && pane.scrollHeight - pane.scrollTop - pane.clientHeight < 24;
    advice.delete(doc); // only the latest acknowledged reply can be acted on
    if (partial) partial.replaceWith(reply);
    else chats.get(doc).append(reply);
    retries.delete(doc);
    if (moved) chats.get(doc).append(el('p', { textContent: 'The model changed after you asked.' }));
    if (!moved) {
      const ack = await call(() => api.ai.acknowledge(sentDoc.id, id));
      if (ack.ok && current() && unchanged() && r.answer.length <= 32_768) {
        // A conflict in one numbered recommendation must not block independent edits.
        const items = r.answer.match(/^\s*(?:[-+*]\s+)?\*{0,2}C\d+\b/gim);
        const heldBack = /^\s*(?:forget|discard|abandon|rule out)\b|\b(?:do not|don't|don’t)\s+(?:add|apply|build|create|implement|make (?:any|the) changes?)\b/i.test(asked);
        if (!heldBack) advice.set(doc, { view: sentView, revision: sentRevision, conflict: (!items || items.length === 1) && conflictingKeys(r.answer) });
      }
    } else if (!r.moved) await call(() => api.ai.cancel(sentDoc.id)); // a drag after main replied must not retain its pending turn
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
  function propose({ proposalId, groups, warning, omitted, assistantNote, trace }) {
    const posted = keep();
    const focused = dlg.contains(document.activeElement);
    show('idle', warning);
    if (focused) question.focus();
    if (!groups.some(g => g.rows.length)) { restore(posted); return show('idle', [assistantNote, omitted].filter(Boolean).join(' ') || 'The assistant proposed no changes. Treat that fix as advice only.'); }
    // The request and what became of it stay readable in the conversation.
    const outcome = el('p', { textContent: 'Proposed changes: waiting for your review.' }), chat = chats.get(doc);
    chat.append(outcome, ...omissionLines(omitted));
    if (assistantNote) chat.append(el('p', { className: 'ai-note', textContent: `Assistant's note: ${assistantNote}` }));
    posted.node.scrollIntoView({ block: 'start' });
    const before = base;
    openReview({ target: doc, before, model: () => JSON.parse(before), proposalId, groups, omitted, assistantNote, trace, provider: provider.selectedOptions[0].textContent },
      (text, ok) => {
        // The status line says why; the conversation keeps the short record.
        outcome.textContent = `Proposed changes: ${ok ? 'applied' : text.startsWith('Rejected') ? 'rejected' : 'not applied'}.`;
        if (trace && spec && chats.get(doc) === chat) spec.thread.at(-1).outcome = outcome.textContent;
        if (ok || text.startsWith('Rejected')) advice.delete(doc);
        if (!dlg.open) return toast(text);
        show('idle', text);
        outcome.scrollIntoView({ block: 'nearest' }); // the status line just took height from the thread
      });
  }
  const applied = 'Changes applied. One Undo restores the model.';
  window.clearAiUndoHint = () => {
    if (said.textContent.startsWith(applied)) said.textContent = said.textContent.slice(applied.length).trimStart();
  };
  // say(text, ok) reports the outcome; model() is what main compares with the model it checked.
  function openReview({ target, before, model, proposalId, groups, provider, omitted, assistantNote, trace }, say) {
    const fresh = () => curDoc === target && VIEW === 'logical' && snap() === before;
    openAiReviewDialog(document.body, { groups, provider, omitted, assistantNote, trace, sourceText: spec?.text }, {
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
    if (spec && sent && pending) retries.set(doc, pending);
    show('idle', sent ? 'Stopped. The request may already have reached the provider.' : 'Cancelled. Nothing was sent.');
    question.focus();
  }

  function closeChat(restoreGuide = true) {
    dlg.close();
    if (!stop.hidden || deferred) cancel(); else step++;
    deferred = null; detach();
    if (handed && question.value === handed.text) question.value = handed.draft;
    answered = handed = null;
    const done = guideDone; guideDone = null; if (restoreGuide) done?.();
  }
  const dlg = el('dialog', { id: 'ai-chat', ariaLabel: 'AI Assistant', onkeydown: ev => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); collapse.click(); }
  } },
    el('header', {}, el('h3', { textContent: 'AI Assistant' }), Object.assign(button('?', () => openDialogHelp('ai-chat')), { ariaLabel: 'Help' }), collapse),
    el('div', { className: 'ai-chat-content', role: 'region', tabIndex: 0, ariaLabel: 'Assistant conversation' }, notice, turns, review), said,
    el('footer', {}, chip, question, provider, picker, line, fileNote, catalogStatus, fixCatalog, el('menu', {}, file, attach, ask, sendIt, stop)));
  $('main').append(dlg, reopen); reopen.setAttribute('aria-controls', dlg.id);
  document.head.append(el('link', { rel: 'stylesheet', href: 'ai-review-dialog.css' }));

  // Other panels fill in the question; the user still sends it here.
  openAiChat = async (text, mode, to, fix) => { if (await open() && stop.hidden) { detach(); show('idle'); handed = { text, draft: question.value, mode, fix, revision: editorRevision }; question.value = text; answered = to; } };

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
    stream?.partial?.append(el('b', { textContent: 'Stopped' }));
    step++; previewId = ''; deferred = stream = null;
    stop.textContent = 'Cancel';
    for (const d of docs) {
      advice.delete(d);
      if (chats.get(d)?.children.length) chats.get(d).append(el('p', { textContent: 'Model Personality changed. The next question starts fresh; earlier messages are not sent.' }));
    }
    if (spec) detach();
    if (doc) show('idle');
  };
  window.hasAiChat = () => chats.has(curDoc);
  window.leaveAiChat = (replace = false) => {
    if (advice.get(doc)?.renameConfirmation) void call(() => api.ai.cancel(doc.id));
    closeChat(false);
    if (replace) { chats.delete(curDoc); drafts.delete(curDoc); advice.delete(curDoc); }
    else if (doc === curDoc) drafts.set(doc, [question.value, starterMode, starter, seen, own]);
    doc = undefined;
    turns.replaceChildren();
    reopen.textContent = 'AI Assistant';
  };

  function showChat() {
    dlg.show();
    (stop.hidden ? (!provider.value && !providerLink.disabled ? providerLink : provider.value === 'local' && !model.value ? modelLink : question) : sendIt.disabled ? question : heading).focus();
  }

  // start: Guide me's { mode, question, done }. It fills the form and never sends; done runs when the chat closes.
  async function open(start, preferred) {
    if (!docs.includes(curDoc)) return;
    const target = curDoc, mine = step;
    const saved = await api.optionsGet();
    if (target !== curDoc || mine !== step || (!saved['ai.on'] && (saved['ai.disclosure'] || saved['ai.unsaved']))) return;
    document.documentElement.toggleAttribute('data-ai-on', !!saved['ai.on']);
    const was = provider.value;
    closeHelp();
    if (deferred) { const resume = deferred; deferred = null; showChat(); resume(); return; }
    const replacePreview = doc === target && !sendIt.disabled && preferred && preferred !== was && saved['ai.terms']?.[preferred];
    if (doc === target && !stop.hidden && !replacePreview) { showChat(); return; } // keep a send or an unmodified preview in place
    if (doc !== target) {
      [question.value, starterMode, starter, seen, own] = drafts.get(target) || ['', '', '', '', ''];
      notice.textContent = ''; doc = target;
    }
    if (start) { // swap Guide me's last starter text for the new one, and keep what the user typed
      detach();
      if (handed && question.value === handed.text) question.value = handed.draft;
      answered = handed = null;
      const typed = typedText();
      starterMode = start.mode; starter = start.question; question.value = starter + typed;
      seen = question.value; own = 's'.repeat(starter.length) + 'u'.repeat(seen.length - starter.length);
    }
    if (!chats.has(doc)) chats.set(doc, el('div', {}));
    turns.replaceChildren(chats.get(doc));
    const priorTerms = acceptedTerms[was]?.version;
    acceptedTerms = { ...(saved['ai.on'] && saved['ai.terms']) };
    const ids = ['local', ...Object.keys(AI_HOSTED)].filter(id => acceptedTerms[id]);
    for (const id of ids) if (id !== 'local' && !keys.has(id)) keys.set(id, await call(() => api.ai.status(id)));
    if (target !== curDoc || mine !== step) return;
    const configured = ids.filter(id => keys.get(id)?.configured);
    options(provider, ids.length ? 'Choose a provider' : 'No provider set up', ids.map(value => el('option', { value, textContent: labelProvider(value) })));
    provider.value = acceptedTerms[preferred || was] ? preferred || was : saved['ai.retired'] ? '' : configured.length === 1 ? configured[0]
      : !configured.length && ids.includes('local') && (saved['ai.localPort'] || ids.length === 1) ? 'local' : '';
    const nextLocal = saved['ai.localModel'] || '';
    if (localDefault !== nextLocal) model.value = nextLocal;
    localDefault = nextLocal;
    if (replacePreview) cancel();
    else if (saved['ai.retired'] && !provider.value) show('idle', ids.length
      ? 'Your earlier provider is no longer available. Choose a provider.'
      : 'Your earlier provider is no longer available. Set one up: Help, then AI Assistant setup.');
    else show('idle', ids.length ? '' : 'Set up a provider first: Help, then AI Assistant setup.');
    if (provider.value !== was || !cloud() || acceptedTerms[was]?.version !== priorTerms || !catalogId && !catalogStatus.textContent) void refreshModels();
    showChat();
    if (start) { guideDone = start.done; question.focus(); }
    return true;
  }
  CMDS.askAssistant = open;
  $('ai-open').after(Object.assign(button('Ask AI Assistant', () => open()), { id: 'ai-ask' }));
})();
