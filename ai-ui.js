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
  // Close and Escape: a key typed but not saved must not stay in the page.
  dlg.onclose = () => root.querySelectorAll('input[type=password]').forEach(i => { i.value = ''; });
  // Rebuilt on each opening, so Turn off follows the saved setting.
  const open = async () => {
    closeHelp();
    const saved = await api.optionsGet();
    createAiFirstRun(root, { ai: api.ai, cards: window.AI_CARDS, on: saved['ai.on'], unsaved: saved['ai.unsaved'] });
    dlg.showModal();
  };
  $('help').querySelector('header span').prepend(el('button', { type: 'button', id: 'ai-open', textContent: 'AI Assistant setup', onclick: open }));
})();
