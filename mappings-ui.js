// User-Defined Mappings in the Entity/Table Editor's Where Used tab. A page script loaded after entityeditor.js: it shares M, commit, toast, esc, ee, eeId, eeRender, eeSwitchTo.
// A tree under Where Used (Logical, then each physical model), a pencil on each model row, right-click on it > Edit Mapping..., the dialog text below, a mapped object with a pushpin.
// The pencil rows are Logical and each independent physical model (a derived physical model has the logical model's own entities); the mapping is seen from both of its objects; a mapped row's Delete
// Detailed View is greyed; Attachment Bindings and Apply to All Matches are not built; the dialog saves its own undo step when OK is pressed.
const UDMUI = (() => {
  const T = { where: 'Find Usages', hint: 'Use "Switch To" on an entity or table listed to edit that object, or click Edit to edit the mapping definition and custom property', pin: 'User-defined mapping',
    dlg: 'These mappings are for reference only; merging ignores them.', edit: 'Edit Mapping...', detail: 'Detailed View...', sw: 'Switch To', del: 'Delete', def: 'Definition', note: 'Note', att: 'Custom Property Bindings', all: 'Apply to All Matches', none: 'Nothing is mapped to this object.' };
  const pencil = '<svg class="ic" aria-hidden="true"><use href="#i-pencil"/></svg>';
  // The models of the file as rows: Logical (the file's entities), then each independent physical model (its own tables). A derived physical model on screen names the first one after itself.
  function groups() {
    const R = rootOf(M), onScreenPhys = phys() && !isMounted(M), named = (R.physical || []).find(p => p.id === R.pm);
    const g = [{ key: 'L', label: onScreenPhys ? `${named ? named.n : 'Physical'} (${PLATFORM[tgt()] || tgt()})` : 'Logical', noun: onScreenPhys ? 'Table Name' : 'Entity Name', ents: R.e }];
    for (const p of R.physical || []) if (p.owned) g.push({ key: p.id, label: `${p.n} (${PLATFORM[p.target] || p.target})`, noun: 'Table Name', ents: p.owned.entities || [] });
    return g;
  }
    function html(id) {
    const gs = groups(), mine = of(id), here = gs.find(x => x.ents.some(e => e.id === id)) || gs[0];
    return `<div class="udm"><h4>${esc(T.where)}</h4><p class="hint">${esc(T.hint)}</p><ul class="udm-tree">${gs.map(g => `<li data-udm-group="${esc(g.key)}"><span class="udm-row"><b>${esc(g.label)}</b> <button type="button" class="ghost" data-udm-edit="${esc(g.key)}" aria-label="${esc(T.edit)}: ${esc(g.label)}" title="${esc(T.edit)}">${pencil}</button></span>
      <ul>${mine.filter(m => g.ents.some(e => e.id === m.id)).map(m => { const e = g.ents.find(x => x.id === m.id); return `<li class="udm-row" data-udm-map="${esc(m.id)}"><span class="pin" role="img" aria-label="${esc(T.pin)}" title="${esc(T.pin)}">📌</span> ${esc(g.noun)}: ${esc(e.n)} <button type="button" data-swt="${esc(m.id)}">${esc(T.sw)}</button></li>`; }).join('') || (g === here ? `<li class="hint">${esc(T.none)}</li>` : '')}</ul></li>`).join('')}</ul></div>`;
  }
  const of = id => UDM.of(M, id);
  // ---- Edit Mapping...: tick the objects to map; selecting a ticked one shows its Definition and Note
  document.body.insertAdjacentHTML('beforeend', `<dialog id="udmd" class="wide"><h3 id="udmd-title">${esc(T.edit.replace('...', ''))}</h3><p id="udmd-text"></p><div class="udmd-cols"><div id="udmd-tree" class="cw-treebox"></div><div id="udmd-side"></div></div>
    <p id="udmd-err" class="chk-error" role="alert"></p><menu><button type="button" id="udmd-ok">OK</button><button type="button" id="udmd-cancel">Cancel</button></menu></dialog>`);
  let S = null; // {id, name, group, items: Map(target id -> {d, nt}), sel, tab}
  function open(groupKey) {
    const g = groups().find(x => x.key === groupKey), self = UDM.find(M, eeId); if (!g || !self) return;
    S = { id: eeId, name: self.e.n, g, items: new Map(of(eeId).filter(m => g.ents.some(e => e.id === m.id)).map(m => [m.id, { d: m.d, nt: m.nt }])), sel: null, tab: 'd' };
    render(); $('udmd').showModal();
  }
  function render() {
    const { g, items, sel, tab } = S; $('udmd-err').textContent = '';
    $('udmd-title').textContent = T.edit.replace('...', '');
    $('udmd-text').textContent = `Select the ${g.noun === 'Table Name' ? 'tables' : 'entities'} to map to ${S.name}. ${T.dlg}`;
    $('udmd-tree').innerHTML = `<b>${esc(g.label)}</b><ul>${g.ents.filter(e => e.id !== S.id).map(e => `<li><label class="chk"><input type="checkbox" data-udmd-on="${esc(e.id)}" ${items.has(e.id) ? 'checked' : ''}> </label><button type="button" class="linkish ${sel === e.id ? 'on' : ''}" data-udmd-sel="${esc(e.id)}" ${items.has(e.id) ? '' : 'disabled'}>${esc(e.n)}</button></li>`).join('')}</ul>`;
    const it = sel && items.get(sel);
    $('udmd-side').innerHTML = it ? `<div class="ee-tabs" role="tablist"><button type="button" role="tab" data-udmd-tab="d" class="${tab === 'd' ? 'on' : ''}" aria-selected="${tab === 'd'}">${T.def}</button><button type="button" role="tab" data-udmd-tab="nt" class="${tab === 'nt' ? 'on' : ''}" aria-selected="${tab === 'nt'}">${T.note}</button><button type="button" role="tab" disabled title="Not available yet">${T.att}</button></div>
      <label>${tab === 'd' ? 'Enter definition for the Mapping:' : 'Enter note for the Mapping:'}<textarea data-udmd-text="${tab}" rows="6" maxlength="5000">${esc(it[tab])}</textarea></label><button type="button" disabled title="Not available yet">${T.all}</button>` : '';
  }
  const d = () => $('udmd');
  d().addEventListener('change', ev => { const id = ev.target.dataset.udmdOn; if (!id) return; if (ev.target.checked) { S.items.set(id, { d: '', nt: '' }); S.sel = id; } else { S.items.delete(id); if (S.sel === id) S.sel = null; } render(); });
  d().addEventListener('input', ev => { const k = ev.target.dataset.udmdText; if (k && S.sel) S.items.get(S.sel)[k] = ev.target.value; });
  d().addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; if (b.dataset.udmdSel) { S.sel = b.dataset.udmdSel; render(); } else if (b.dataset.udmdTab) { S.tab = b.dataset.udmdTab; render(); } });
  $('udmd-cancel').addEventListener('click', () => { d().close(); S = null; });
  $('udmd-ok').addEventListener('click', () => {
    const keep = (M.udm || []).filter(x => (x.a === S.id || x.b === S.id)).map(x => ({ id: x.a === S.id ? x.b : x.a, d: x.d || '', nt: x.nt || '' })).filter(m => !S.g.ents.some(e => e.id === m.id)); // the mappings into the other models stay
    const before = JSON.stringify(M.udm), err = UDM.setFor(M, S.id, [...keep, ...[...S.items].map(([id, v]) => ({ id, d: v.d.trim(), nt: v.nt.trim() }))]);
    if (err) { M.udm = before ? JSON.parse(before) : undefined; if (M.udm === undefined) delete M.udm; $('udmd-err').textContent = err; return; }
    d().close(); S = null; commit(); eeRender();
  });
  // ---- the pencil, and the right-click menus (a menu inside the editor: the editor is a modal dialog, which a menu on the page could not cover)
  let menu = null;
  const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };
  function showMenu(x, y, items) {
    closeMenu(); menu = document.createElement('div'); menu.className = 'menu'; menu.setAttribute('role', 'menu');
    menu.innerHTML = items.map((it, i) => `<div class="mi${it.run ? '' : ' off'}" role="menuitem" tabindex="-1" data-i="${i}"><span class="mk"></span><span class="ml">${esc(it.label)}</span><span class="mkey"></span></div>`).join('');
    menu._items = items; ee.appendChild(menu); menu.style.left = x + 'px'; menu.style.top = y + 'px';
  }
  ee.addEventListener('click', ev => {
    const mi = ev.target.closest('.menu .mi'); if (mi && menu && menu.contains(mi)) { const it = menu._items[+mi.dataset.i]; closeMenu(); if (it.run) it.run(); return; }
    closeMenu(); const b = ev.target.closest('[data-udm-edit]'); if (b) open(b.dataset.udmEdit);
  });
  ee.addEventListener('contextmenu', ev => {
    const row = ev.target.closest('.udm .udm-row, .udm [data-udm-group]'); if (!row) return; ev.preventDefault(); const map = row.closest('[data-udm-map]'), grp = row.closest('[data-udm-group]');
    const base = [{ label: T.edit, run: map ? null : () => open(grp.dataset.udmGroup) }, { label: T.detail, run: null }, { label: T.sw, run: map ? () => eeSwitchTo(map.dataset.udmMap) : null }, { label: T.del, run: map ? () => del(map.dataset.udmMap) : null }];
    showMenu(ev.clientX, ev.clientY, base);
  });
  async function del(other) { UDM.remove(M, eeId, other); commit(); eeRender(); }
  return { html, groups };
})();
