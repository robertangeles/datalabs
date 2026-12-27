// The inspector (a panel on the right: every action for the selection) and the context toolbar (a few of those actions above the selection on the diagram).
// Both read the right-click menus through SH.itemsFor, so they offer exactly what the menus offer and run it the same way (SH.runItem).
// Page only: loads after shell.js. Refreshed on every draw (shellUpdate); each skips its work while hidden.
const INSP = (() => {
  const ids = () => [...new Set([...multi, ...(sel ? [sel] : [])])].filter(Boolean);
  const kindOf = id => (ent(M, id) ? (phys() ? 'table' : 'entity') : relOf(id) ? (phys() ? 'foreign key' : 'relationship') : viewOf(id) ? 'view' : conOf(M, id) ? 'concept' : clusterOf(M, id) ? 'subtype group' : 'object');
  const nameOf = id => { const e = ent(M, id), r = relOf(id), o = e || viewOf(id) || conOf(M, id); return o ? (e && phys() ? tname(e) : o.n) : r ? `${(ent(M, r.p) || { n: '?' }).n} → ${(ent(M, r.c) || { n: '?' }).n}` : ''; };
  const plural = k => (k.endsWith('y') ? k.slice(0, -1) + 'ies' : k + 's');
  const off = it =>!!(it.disabled && it.disabled());
  const $i = () => $('insp'), $b = () => $('ctxbar');

  // ---- inspector
  let shown = []; // the items on show, by row index
  function renderInsp() {
    const box = $i(); if (box.hidden || document.body.classList.contains('nodoc')) return;
    const s = ids(), items = SH.itemsFor(s); shown = items;
    const head = !s.length ? `<p class="insp-h">${esc(M.name || 'Model')} <span class="hint">nothing selected</span></p><p class="hint insp-empty">Select an item on the diagram or in the explorer to see its actions. The model's own actions:</p>`
      : s.length === 1 ? `<p class="insp-h">${esc(nameOf(s[0]) || 'Selection')} <span class="hint">${esc(kindOf(s[0]))}</span></p>`
      : (k => `<p class="insp-h">${s.length} ${k.length === 1 ? esc(plural(k[0])) : 'objects'} <span class="hint">${k.length === 1 ? '' : esc(k.map(plural).join(', ')) + ': '}the actions they share</span></p>`)([...new Set(s.map(kindOf))]);
    const keep = document.activeElement && box.contains(document.activeElement) ? document.activeElement.dataset.label : null; // a re-render keeps the keyboard where it was
    const html = `<h2 class="insp-t">Inspector</h2>${head}<div class="insp-l" role="toolbar" aria-orientation="vertical" aria-label="Actions">${items.map((it, n) => it.sep ? '<hr>' : `<button type="button" class="insp-i" data-i="${n}" data-label="${esc(it.label)}"${off(it) ? ' disabled' : ''}${it.sub ? ' aria-haspopup="true"' : ''}${it.title ? ` title="${esc(it.title)}"` : ''}><span>${esc(it.label)}</span><span class="mkey">${it.sub ? '▸' : esc(it.key || '')}</span></button>`).join('')}</div>`;
    if (html === box._html) return; box.innerHTML = box._html = html; // (a draw that changed nothing here leaves the buttons, their hover and focus alone)
    if (keep) { const b = [...box.querySelectorAll('.insp-i')].find(x => x.dataset.label === keep); if (b) b.focus(); }
  }
  function press(ev, btn, it) { // a submenu opens under its button (a second press closes it); anything else runs
    if (!it || btn.disabled) return;
    if (it.sub) { ev.stopPropagation(); if (btn.getAttribute('aria-expanded') === 'true') return SH.closeAll(); const r = btn.getBoundingClientRect(); SH.contextMenu(it.sub, r.left, r.bottom, btn); return; } // (the click would reach shell.js's "a click elsewhere closes the menus")
    SH.closeAll(); SH.runItem(it);
  }
  $('insp').addEventListener('click', ev => { const b = ev.target.closest('.insp-i'); if (b) press(ev, b, shown[+b.dataset.i]); });
  $('insp').addEventListener('keydown', ev => { // Up/Down move between the actions; Enter and Space press (a button's own behaviour)
    const all = [...$i().querySelectorAll('.insp-i:not(:disabled)')], i = all.indexOf(document.activeElement);
    if (i < 0 || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(ev.key)) return;
    ev.preventDefault(); const j = ev.key === 'Home' ? 0 : ev.key === 'End' ? all.length - 1 : Math.max(0, Math.min(all.length - 1, i + (ev.key === 'ArrowDown' ? 1 : -1))); all[j].focus();
  });

  // ---- context toolbar: picked by label from the same items, so a label the menus change drops out here instead of doing something else
  const pickLbl = (items, re) => items.find(it => !it.sep && re.test(it.label));
  let bar = [];
  function barItems(s) {
    if (s.length > 1) { const all = SH.itemsFor(s); return [['align', 'Align', pickLbl(all, /^Align Entities$/)], ['delete', 'Delete', { label: 'Delete', run: () => CMDS.delete() }]]; }
    const id = s[0], all = SH.itemsFor(s);
    if (ent(M, id)) return [['pencil', 'Edit', pickLbl(all, /^Edit (Entity|Table)…$/)], ['attr', 'Attribute', pickLbl(all, /^Add Attribute$/)],
      ['rel', 'Relate', !concept() && { label: 'Draw a relationship from this entity: click the child', run: () => { SH.relType('nonid'); pend = id; hint(); draw(); } }],
      ['types', 'Color', pickLbl(all, /Color and Font Settings$/)], ['where', 'Usages', pickLbl(all, /^Find Usages…$/)], ['delete', 'Delete', pickLbl(all, /^(Delete|Remove) (Entity|Table)$/)]];
    if (relOf(id)) return [['pencil', 'Edit', pickLbl(all, /^Edit (Relationship|Foreign Key|Subtype Group)…$/)], ['lines', 'Straighten', pickLbl(all, /^Straighten Relationship Line$/)], ['delete', 'Delete', pickLbl(all, /^Delete (Relationship|Foreign Key)$/)]];
    if (viewOf(id)) return [['pencil', 'Edit', pickLbl(all, /^Edit Database View…$/)], ['delete', 'Delete', pickLbl(all, /^Delete Database View$/)]];
    if (conOf(M, id)) return [['entity', 'Logical', pickLbl(all, /^(Show in Logical Model|Create Logical Entity)$/)], ['delete', 'Delete', pickLbl(all, /^Delete$/)]];
    return [];
  }
  const busyNow = () => !!(mode || drag || pan || marquee || bend || resz || amove) || !!document.querySelector('#inl') || document.querySelector('dialog[open]:not(#ai-chat)');
  function placeBar() {
    const b = $b(), s = ids();
    if (!show() || !s.length || busyNow() || document.body.classList.contains('nodoc')) { b.hidden = true; return; }
    const els = s.map(id => cv.querySelector(`[data-e="${CSS.escape(id)}"],[data-r="${CSS.escape(id)}"],[data-v="${CSS.escape(id)}"],[data-c="${CSS.escape(id)}"],[data-cr="${CSS.escape(id)}"],[data-vw="${CSS.escape(id)}"]`)).filter(Boolean);
    if (!els.length) { b.hidden = true; return; } // selected in the explorer but not on this diagram
    bar = barItems(s).filter(x => x[2]);
    if (!bar.length) { b.hidden = true; return; }
    const html = bar.map(([icon, short, it], n) => `<button type="button" data-i="${n}" title="${esc(it.label)}" aria-label="${esc(it.label)}"${off(it) ? ' disabled' : ''}${it.sub ? ' aria-haspopup="true"' : ''}><svg class="ic"><use href="#i-${icon}"/></svg><span>${esc(short)}</span></button>`).join('');
    if (html !== b._html) b.innerHTML = b._html = html;
    b.hidden = false;
    const rs = els.map(e => e.getBoundingClientRect()), box = { l: Math.min(...rs.map(r => r.left)), t: Math.min(...rs.map(r => r.top)), r: Math.max(...rs.map(r => r.right)), b: Math.max(...rs.map(r => r.bottom)) };
    const pane = cv.getBoundingClientRect(), st = $('stage').getBoundingClientRect(), w = b.offsetWidth, h = b.offsetHeight;
    if (box.b < pane.top || box.t > pane.bottom || box.r < pane.left || box.l > pane.right) { b.hidden = true; return; } // scrolled out of sight
    const above = box.t - h - 8, below = box.b + 8, where = above >= pane.top + 4 ? above : below + h <= pane.bottom - 4 ? below : null; // above the selection, else below it, else docked at the top of the diagram
    b.classList.toggle('docked', where === null);
    b.style.top = ((where === null ? pane.top + 6 : where) - st.top) + 'px';
    b.style.left = (Math.max(pane.left + 6, Math.min((box.l + box.r) / 2 - w / 2, pane.right - w - 6)) - st.left) + 'px';
  }
  const show = () => !$('ctxbar').hasAttribute('data-off'); // Arrange > Show > Context Toolbar (shell.js setShow)
  $('ctxbar').addEventListener('click', ev => { const btn = ev.target.closest('button'); if (btn) press(ev, btn, bar[+btn.dataset.i][2]); });
  $('ctxbar').addEventListener('mousedown', ev => ev.stopPropagation()); // a press on the toolbar is not a press on the diagram
  // A drag, a pan or a wheel zoom moves the diagram without a redraw: hidden from the press on the diagram until the release (or until a wheel or resize settles).
  let settle = 0, pressed = false; const later = () => { $b().hidden = true; clearTimeout(settle); settle = setTimeout(placeBar, 180); };
  document.addEventListener('mousedown', ev => { if (ev.target.closest && ev.target.closest('#panes')) { pressed = true; $b().hidden = true; } }, true);
  document.addEventListener('mouseup', () => { if (pressed) { pressed = false; setTimeout(placeBar); } });
  document.addEventListener('wheel', ev => { if (ev.target.closest && ev.target.closest('#panes')) later(); }, { capture: true, passive: true });
  addEventListener('resize', later);

  function update() { renderInsp(); placeBar(); }
  return { update, barItems, itemsShown: () => shown };
})();
