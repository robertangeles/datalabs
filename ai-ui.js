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
  // These two sit after Options on the ribbon, and so in Ctrl+K, only while the assistant is on.
  const items = [{ cmd: 'mcp', icon: 'props', label: 'MCP Server', tip: 'Start or stop the local MCP server for this run', big: 1 },
    { cmd: 'mcpShared', icon: 'props', label: 'Shared with your AI client', tip: 'See exactly what DataLabs returned to the connected AI client', big: 1 }];
  const settings = SH.RIBBON.find(([id]) => id === 'help')[2].find(([id]) => id === 'help.options')[2];
  const options = $('bar').querySelector('[data-cmd=options]').closest('.rcol');
  const columns = items.map(item => {
    const column = options.cloneNode(true), face = column.querySelector('button');
    face.dataset.cmd = item.cmd; face.title = item.tip; face.ariaLabel = face.querySelector('.lb').textContent = item.label; delete face.dataset.tip0;
    return column;
  });
  CMDS.mcp = async () => { const r = await api.ai.mcp(); if (r.error) toast(r.error); };
  EMPTY_OK.add('mcp');
  // Shared with your AI client: main's own copy of each result this connection received, as text.
  const shared = el('dialog', { id: 'mcp-shared', className: 'wide', ariaLabel: 'Shared with your AI client' });
  const state = el('p', { role: 'status' }), list = el('div'), foot = el('menu', {});
  const allow = el('button', { type: 'button', onclick: async () => { const r = await api.ai.mcpPropose(); if (r.error) state.textContent = r.error; } });
  foot.append(allow, el('button', { type: 'button', textContent: 'Close', onclick: () => shared.close() }));
  shared.append(el('h3', { textContent: 'Shared with your AI client' }), el('p', { textContent: 'This shows the last five results DataLabs returned on this connection. It does not show what your client sends onward. It clears when the client disconnects.' }), state, list, foot);
  document.body.append(shared);
  let asked = 0;
  const paint = async () => {
    const mine = ++asked;
    if (!shared.open) return;
    const { running, connected, results, proposals } = await api.ai.mcpShared();
    if (mine !== asked || !shared.open) return;
    state.textContent = !running ? 'The MCP server is off.' : !connected ? 'Waiting for a client.' : results.length ? `Connected. Results shown: ${results.length}.` : 'Connected. Nothing shared yet.';
    allow.hidden = !running; allow.textContent = proposals ? 'Stop change proposals' : 'Allow change proposals…';
    // Keep entries already on screen, so focus and scrolling survive a new result.
    const old = new Map([...list.children].map(n => [n.dataset.seq, n]));
    const next = results.map(({ seq, tool, bytes, body }) => {
      if (old.has(String(seq))) return old.get(String(seq));
      const entry = el('section'), title = `${tool}: ${bytes} bytes`, text = el('pre', { textContent: body, tabIndex: 0, ariaLabel: title });
      text.style.cssText = 'max-height:24vh;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;direction:ltr;unicode-bidi:isolate';
      entry.dataset.seq = seq; entry.append(el('strong', { textContent: title }), text);
      return entry;
    });
    for (const n of old.values()) if (!next.includes(n)) n.remove();
    next.forEach((n, i) => { if (list.children[i] !== n) list.insertBefore(n, list.children[i] ?? null); });
  };
  shared.onclose = () => { asked++; list.replaceChildren(); };
  api.ai.onMcpChanged(paint);
  CMDS.mcpShared = () => { if (!shared.open) shared.showModal(); return paint(); };
  EMPTY_OK.add('mcpShared');
  document.documentElement.setAttribute('data-ai-chat-off', ''); // wait for the saved preference before showing chat entry points
  const showAiControls = async reply => {
    const saved = await api.optionsGet(), on = saved['ai.on'];
    document.documentElement.toggleAttribute('data-ai-on', !!on);
    // Keep first-run discovery; a previously enabled Assistant that is now off leaves only setup.
    document.documentElement.toggleAttribute('data-ai-chat-off', !on && !!(saved['ai.disclosure'] || saved['ai.unsaved']));
    settings.splice(0, settings.length, ...settings.filter(i => !items.includes(i)));
    if (on) { settings.splice(1, 0, ...items); options.after(...columns); } else { columns.forEach(c => c.remove()); shared.close(); }
    SH.update(); return reply;
  };
  showAiControls();
  const ai = { ...api.ai, enable: () => api.ai.enable().then(showAiControls), turnOff: () => api.ai.turnOff().then(reply => {
    if (closeAiChat() && reply.ok) reply.warning = [reply.warning, 'Your unsent question stays in the chat for this open model.'].filter(Boolean).join(' ');
    return showAiControls(reply);
  }) };
  const setup = async host => {
    const saved = await api.optionsGet();
    // The chat's provider, or before the chat has one, the first accepted: the one the chat will start on.
    const using = $('ai-chat')?.querySelector('[aria-label=Provider]').value || Object.keys(AI_HOSTED).find(id => saved['ai.terms']?.[id]);
    createAiFirstRun(host, { ai, using, cards: window.AI_CARDS, localModel: saved['ai.localModel'], on: saved['ai.on'], unsaved: saved['ai.unsaved'],
      useLocal: async () => {
        const dialog = host.closest('dialog');
        if (dialog.id === 'opt') { if (!await optOk()) return; }
        else dialog.close();
        void CMDS.askAssistant(undefined, 'local');
      } });
  };
  // Rebuilt on each opening, so Turn off follows the saved setting.
  const open = async () => {
    closeHelp();
    if ($('opt')?.open && optPage === 'ai') return; // Options already shows this setup: never stack a second one on it
    await setup(root);
    dlg.showModal();
  };
  PAGES.unshift({ id: 'ai', title: 'AI Assistant', groups: [] });
  optPage = 'ai';
  const render = optRender;
  optRender = () => {
    render();
    if (optPage !== 'ai') return;
    const host = el('div', {});
    host.style.width = '100%';
    $('opt').querySelector('#opt-page').replaceChildren(host);
    setup(host);
    $('opt').onclose = () => wipe(host);
  };
  $('hc-actions').append(el('button', { type: 'button', id: 'ai-open', textContent: 'AI Assistant setup', onclick: open }));
})();
