// AI Assistant in the page. index.html never names this file: ai-main.js injects it in an unpackaged preview launch only.
(() => {
  HELP.CATS.push(['ai', 'AI Assistant']);
  for (const a of AI_HELP) { HELP.A.push(a); HELP.byId[a.id] = a; }
  const el = (tag, props) => Object.assign(document.createElement(tag), props);
  const dlg = el('dialog', { id: 'ai-dlg', ariaLabel: 'AI Assistant setup' }), root = el('div'), menu = el('menu', {});
  menu.append(el('button', { type: 'button', textContent: 'Help', onclick: () => openDialogHelp('ai-setup') }),
    el('button', { type: 'button', textContent: 'Close', onclick: () => dlg.close() }));
  dlg.append(el('h3', { textContent: 'AI Assistant' }), root, menu);
  document.body.append(dlg);
  // A key typed but not saved must not stay in the page once its window closes.
  const wipe = box => {
    if (box.querySelector('[aria-label="Local port"]')) void api.ai.cancelLocalCheck();
    box.querySelectorAll('input[type=password]').forEach(i => { i.value = ''; });
  };
  dlg.onclose = () => wipe(root);
  // MCP Server and Shared with your AI client live in Options > AI Assistant. Ctrl+K keeps them, only while the assistant is on.
  const items = [{ cmd: 'mcp', label: 'MCP Server', where: 'Help > Options', tip: 'Start or stop the local MCP server for this run' },
    { cmd: 'mcpShared', label: 'Shared with your AI client', where: 'Help > Options', tip: 'See exactly what DataLabs returned to the connected AI client' }];
  CMDS.mcp = async () => { const r = await api.ai.mcp(); if (r.error) toast(r.error); };
  EMPTY_OK.add('mcp');
  // Shared with your AI client: main's own copy of each result this connection received, as text.
  // One panel, shown in its own dialog (Ctrl+K, where proposals are reviewed) or in Options > AI Assistant.
  const shared = el('dialog', { id: 'mcp-shared', className: 'wide', ariaLabel: 'Shared with your AI client' });
  const panel = el('div'), state = el('p', { role: 'status' }), list = el('div'), foot = el('menu', {}), acts = el('p');
  const allow = el('button', { type: 'button', hidden: true, onclick: async () => { const r = await api.ai.mcpPropose(); if (r.error) state.textContent = r.error; } });
  const underOptions = el('p', { className: 'hint', hidden: true, textContent: 'Proposals are not shown while Options is open. Close Options to receive them.' });
  acts.append(allow);
  panel.append(el('p', { textContent: 'This shows the last five results DataLabs returned on this connection. It does not show what your client sends onward. It clears when the client disconnects.' }), state, list, acts, underOptions);
  foot.append(el('button', { type: 'button', textContent: 'Close', onclick: () => shared.close() }));
  shared.append(el('h3', { textContent: 'Shared with your AI client' }), panel, foot);
  document.body.append(shared);
  const TOOLS = { get_model_summary: 'Model summary', list_entities: 'Entity list', get_entity_structure: 'Entity structure', get_relationships: 'Relationships', lint_report: 'Model checks', propose_changes: 'Proposed changes' };
  let asked = 0;
  const paint = async () => {
    const mine = ++asked;
    if (!shared.open && !(panel.isConnected && $('opt')?.open)) return;
    const { running, connected, results, proposals } = await api.ai.mcpShared();
    if (mine !== asked) return;
    state.textContent = !running ? 'The MCP server is off.' : !connected ? 'Waiting for a client.' : results.length ? `Connected. Results shown: ${results.length}.` : 'Connected. Nothing shared yet.';
    allow.hidden = !running; allow.textContent = proposals ? 'Stop change proposals' : 'Allow change proposals…';
    underOptions.hidden = !running || shared.open;
    // Keep entries already on screen, so focus and scrolling survive a new result.
    const old = new Map([...list.children].map(n => [n.dataset.seq, n]));
    const next = results.map(({ seq, tool, bytes, body }) => {
      if (old.has(String(seq))) return old.get(String(seq));
      const name = TOOLS[tool] || tool, entry = el('section'), more = el('details'), text = el('pre', { textContent: body, tabIndex: 0, ariaLabel: name });
      text.style.cssText = 'max-height:24vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;direction:ltr;unicode-bidi:isolate';
      more.append(el('summary', { textContent: 'Details' }), el('p', { className: 'hint', textContent: `${tool}: ${bytes} bytes, exactly as returned` }), text);
      entry.dataset.seq = seq; entry.append(el('strong', { textContent: name }), more);
      return entry;
    });
    for (const n of old.values()) if (!next.includes(n)) n.remove();
    next.forEach((n, i) => { if (list.children[i] !== n) list.insertBefore(n, list.children[i] ?? null); });
  };
  const forget = () => { asked++; list.replaceChildren(); };
  shared.onclose = forget;
  api.ai.onMcpChanged(paint);
  CMDS.mcpShared = () => { foot.before(panel); if (!shared.open) shared.showModal(); return paint(); };
  EMPTY_OK.add('mcpShared');

  // ---- Options > AI Assistant: sub-tabs. Showing one only reads status; every change still asks in main's own dialog.
  const TABS = ['Assistant', 'MCP Server', 'Shared with your AI client', 'Model Personality'];
  const bar = el('div', { className: 'ee-tabs', role: 'tablist', ariaLabel: 'AI Assistant settings' }), body = el('div', { role: 'tabpanel' });
  const assistant = el('div'), server = el('div'), sharing = el('div'), personal = el('div'), views = [assistant, server, sharing, personal];
  const serverState = el('strong', { role: 'status' }), serverReads = el('p'), serverNote = el('p', { className: 'hint' }), serverError = el('p', { className: 'err', role: 'alert' });
  const linux = navigator.platform.startsWith('Linux');
  const serverButton = el('button', { type: 'button', onclick: async () => {
    serverError.textContent = '';
    const r = await api.ai.mcp();
    await paintTab();
    serverError.textContent = r.error || '';
  } });
  const serverOn = el('div'), serverOff = el('div'), sharingOn = el('div'), sharingOff = el('div');
  const needsAssistant = () => [el('p', { textContent: 'Turn on the AI Assistant first.' }), el('button', { type: 'button', textContent: 'Go to Assistant', onclick: () => select(0, true) })];
  serverOn.append(serverState, serverReads, serverNote, serverError, serverButton); serverOff.append(...needsAssistant());
  server.append(serverOn, serverOff); sharingOff.append(...needsAssistant()); sharing.append(sharingOn, sharingOff);
  // Model Personality: main stores and checks the text. Only the saved text is ever sent; this box is a draft.
  const MAX = 2000, FAILED = 'Could not save. Your last saved version is still in use.';
  const pBox = el('textarea', { ariaLabel: 'Model Personality', rows: 8, disabled: true, placeholder: 'Example: Keep answers short. Use singular entity names. Explain trade-offs.' });
  const pCount = el('small'), pStatus = el('p', { role: 'status' }), pOn = el('div'), pOff = el('div', { hidden: true }), pBar = el('div');
  const pButton = (textContent, onclick) => el('button', { type: 'button', textContent, onclick });
  const pSave = pButton('Save', () => pStore(pBox.value, 'Saved.')), pUndo = pButton('Undo save', () => pStore(pUndoTo, 'Save undone.'));
  const pDiscard = pButton('Discard changes', () => { pBox.value = pSaved ?? ''; pRestored = false; pMsg = ''; paintP(); pBox.focus(); });
  const pRestore = pButton('Restore default', () => { pBox.value = ''; pRestored = true; pMsg = 'Default restored in the box. Save to apply.'; pError = false; paintP(); });
  pBar.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;align-items:center'; pBox.style.cssText = 'width:100%;box-sizing:border-box';
  pBar.append(pSave, pDiscard, pRestore, pUndo);
  pOn.append(el('p', { textContent: 'Model Personality' }), el('p', { className: 'hint', textContent: 'Tell the assistant how you work: tone, detail and naming habits. It applies to all your documents. It cannot change what is shared, or skip your approval or Undo.' }),
    pBox, pCount, pStatus, pBar, el('p', { className: 'hint', textContent: 'Saved on this computer. Sent with each question to the model you chose. Do not include passwords or keys.' }));
  pOff.append(...needsAssistant()); personal.append(pOn, pOff);
  let pSaved = '', pReady = false, pBusy = false, pRestored = false, pUndoTo = null, pMsg = '', pAsked = 0; // pSaved null: the stored text is unreadable
  let pError = false;
  const pDirty = () => pReady && (pBox.value !== (pSaved ?? '') || (pSaved === null && pRestored));
  const paintP = () => {
    const n = pBox.value.length, over = n > MAX, dirty = pDirty();
    pCount.textContent = `${n} / ${MAX}`; pCount.classList.toggle('err', over);
    pBox.disabled = !pReady || pBusy; pSave.disabled = pBusy || !dirty || over; pDiscard.disabled = pBusy || !dirty; pUndo.hidden = pUndoTo === null || dirty;
    pUndo.disabled = pBusy; pRestore.disabled = pBusy || !pReady;
    pStatus.textContent = !pReady ? 'Loading…' : pMsg || (over ? 'Keep it to 2000 characters or fewer.' : '')
      || (pSaved === null ? 'Your saved Model Personality could not be read. It is not being sent.' : pSaved === '' ? 'Not set. Nothing extra is sent.' : '');
    pStatus.classList.toggle('err', pReady && (pMsg ? pError : over || pSaved === null));
  };
  pBox.oninput = () => { pMsg = ''; paintP(); };
  const pStore = async (text, msg) => {
    if (pBusy) return;
    const control = document.activeElement;
    pBusy = true; paintP(); const mine = pAsked;
    try {
      const r = await api.ai.setPersonality(text).catch(() => ({ error: FAILED }));
      if (mine !== pAsked) { if (typeof r.text === 'string') window.aiPersonalityChanged?.(); return; }
      if (typeof r.text !== 'string') { pMsg = r.error === 'off' ? FAILED : r.error; pError = true; return; }
      const changed = r.text !== pSaved;
      pUndoTo = msg === 'Saved.' ? pSaved : null; pSaved = pBox.value = r.text; pRestored = false; pMsg = msg; // shown from main's reread, not the box
      pError = false;
      if (changed) window.aiPersonalityChanged?.();
    } finally {
      if (mine === pAsked) {
        pBusy = false; paintP();
        if (document.activeElement === document.body || document.activeElement === control) pBox.focus();
      }
    }
  };
  const pLoad = async () => {
    if (pReady) return;
    const mine = ++pAsked, r = await api.ai.personality().catch(() => ({ error: 'unreadable' }));
    if (mine !== pAsked || pReady || r.error === 'off') return;
    pSaved = r.text ?? null; pBox.value = r.text ?? ''; pReady = true; paintP();
  };
  const pReset = () => { pAsked++; pReady = pBusy = pRestored = false; pSaved = ''; pUndoTo = null; pMsg = ''; pBox.value = ''; paintP(); };
  // OK, here and in Use local model, may not drop an unsaved draft.
  window.aiDraftBlocks = () => {
    if (!pDirty() && !pBusy) return false;
    pMsg = 'Save or discard your changes first.'; pError = true;
    if (optPage !== 'ai') { optPage = 'ai'; optRender(); }
    select(3, true); paintP(); return true;
  };
  window.editAiPersonality = () => { aiTab = 3; optPage = 'ai'; CMDS.options(); };
  paintP();
  let aiTab = 0, tabAsked = 0;
  const paintTab = async () => {
    const mine = ++tabAsked;
    const on = !!(await api.optionsGet())['ai.on'], { running } = await api.ai.mcpShared();
    if (mine !== tabAsked) return;
    if (running) serverError.textContent = ''; // a start that failed earlier is no longer true
    serverOn.hidden = sharingOn.hidden = pOn.hidden = !on; serverOff.hidden = sharingOff.hidden = pOff.hidden = on;
    if (on) void pLoad();
    serverState.textContent = running ? 'On for this run' : 'Off';
    serverReads.textContent = !linux ? 'The MCP server is available on Linux only.' : running ? 'An approved client can read the open model, without excluded objects.' : 'No AI client can read your model.';
    serverNote.textContent = `${running ? '' : 'The server is local and stays on only for this run. An approved client can read the open model, without excluded objects. '}Once your AI client has this, DataLabs cannot control where it goes.`;
    serverButton.textContent = running ? 'Stop MCP server…' : 'Start MCP server…';
    serverButton.disabled = !linux;
  };
  const select = (i, focus) => {
    aiTab = i;
    [...bar.children].forEach((b, n) => { b.classList.toggle('on', n === i); b.ariaSelected = String(n === i); b.tabIndex = n === i ? 0 : -1; });
    views.forEach((v, n) => { v.hidden = n !== i; });
    body.ariaLabel = TABS[i];
    if (focus) bar.children[i].focus();
    void paintTab(); if (i === 2) void paint();
  };
  bar.append(...TABS.map((t, i) => el('button', { type: 'button', role: 'tab', textContent: t, onclick: () => select(i) })));
  bar.onkeydown = e => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (step) { e.preventDefault(); select((aiTab + step + TABS.length) % TABS.length, true); }
  };
  body.append(...views);
  api.ai.onMcpChanged(paintTab);
  document.documentElement.setAttribute('data-ai-chat-off', ''); // wait for the saved preference before showing chat entry points
  const showAiControls = async reply => {
    const saved = await api.optionsGet(), on = saved['ai.on'];
    document.documentElement.toggleAttribute('data-ai-on', !!on);
    // Keep first-run discovery; a previously enabled Assistant that is now off leaves only setup.
    document.documentElement.toggleAttribute('data-ai-chat-off', !on && !!(saved['ai.disclosure'] || saved['ai.unsaved']));
    SH.EXTRA.splice(0, SH.EXTRA.length, ...(on ? items : []));
    if (!on) shared.close();
    void paintTab(); if (!on) forget(); else void paint();
    SH.update(); return reply;
  };
  showAiControls();
  const ai = { ...api.ai, enable: () => api.ai.enable().then(showAiControls), turnOff: () => api.ai.turnOff().then(reply => {
    if (closeAiChat() && reply.ok) reply.warning = [reply.warning, 'Your unsent question stays in the chat for this open model.'].filter(Boolean).join(' ');
    return showAiControls(reply);
  }) };
  const setup = async (host, manage) => {
    const saved = await api.optionsGet();
    // The chat's provider, or before the chat has one, the first accepted: the one the chat will start on.
    const using = $('ai-chat')?.querySelector('[aria-label=Provider]').value || Object.keys(AI_HOSTED).find(id => saved['ai.terms']?.[id]);
    createAiFirstRun(host, { ai, using, manage: saved['ai.terms']?.[manage] ? manage : undefined, cards: window.AI_CARDS, localModel: saved['ai.localModel'], on: saved['ai.on'], unsaved: saved['ai.unsaved'],
      useLocal: async () => {
        const dialog = host.closest('dialog');
        if (dialog.id === 'opt') { if (!await optOk()) return; }
        else dialog.close();
        void CMDS.askAssistant(undefined, 'local');
      } });
  };
  // Rebuilt on each opening, so Turn off follows the saved setting.
  const open = async manage => {
    closeHelp();
    if ($('opt')?.open && optPage === 'ai') return; // Options already shows this setup: never stack a second one on it
    await setup(root, typeof manage === 'string' ? manage : undefined);
    dlg.showModal();
  };
  window.openAiKeySetup = open;
  PAGES.unshift({ id: 'ai', title: 'AI Assistant', groups: [] });
  optPage = 'ai';
  const render = optRender;
  optRender = () => {
    render();
    if (optPage !== 'ai') return;
    const host = el('div', {});
    const page = el('div');
    page.style.width = '100%';
    page.append(bar, body);
    assistant.replaceChildren(host); sharingOn.replaceChildren(panel);
    $('opt').querySelector('#opt-page').replaceChildren(page);
    setup(host);
    select(aiTab);
    $('opt').onclose = () => { wipe(host); forget(); aiTab = 0; serverError.textContent = ''; pReset(); };
  };
  $('hc-actions').append(el('button', { type: 'button', id: 'ai-open', textContent: 'AI Assistant setup', onclick: open }));
})();
