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
  const wipe = box => box.querySelectorAll('input[type=password]').forEach(i => { i.value = ''; });
  dlg.onclose = () => wipe(root);
  // MCP Server sits after Options on the ribbon, and so in Ctrl+K, only while the assistant is on.
  const item = { cmd: 'mcp', icon: 'props', label: 'MCP Server', tip: 'Start or stop the local MCP server for this run', big: 1 };
  const settings = SH.RIBBON.find(([id]) => id === 'help')[2].find(([id]) => id === 'help.options')[2];
  const options = $('bar').querySelector('[data-cmd=options]').closest('.rcol'), column = options.cloneNode(true), face = column.querySelector('button');
  face.dataset.cmd = item.cmd; face.title = item.tip; face.ariaLabel = face.querySelector('.lb').textContent = item.label; delete face.dataset.tip0;
  CMDS.mcp = async () => { const r = await api.ai.mcp(); if (r.error) toast(r.error); };
  EMPTY_OK.add('mcp');
  const showMcp = async reply => {
    const on = (await api.optionsGet())['ai.on'];
    settings.splice(1, 1, ...on ? [item] : []);
    if (on) options.after(column); else column.remove();
    SH.update(); return reply;
  };
  showMcp();
  const ai = { ...api.ai, enable: () => api.ai.enable().then(showMcp), turnOff: () => api.ai.turnOff().then(showMcp) };
  const setup = async host => {
    const saved = await api.optionsGet();
    createAiFirstRun(host, { ai, cards: window.AI_CARDS, on: saved['ai.on'], unsaved: saved['ai.unsaved'] });
  };
  // Rebuilt on each opening, so Turn off follows the saved setting.
  const open = async () => {
    closeHelp();
    await setup(root);
    dlg.showModal();
  };
  // Help > Options: AI Assistant is the first page, with the same Local or Hosted setup.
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
  $('help').querySelector('header span').prepend(el('button', { type: 'button', id: 'ai-open', textContent: 'AI Assistant setup', onclick: open }));
})();
