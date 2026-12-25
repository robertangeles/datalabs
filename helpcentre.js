// Help normally docks alongside the model. From Options it opens on top of the modal without dismissing the form.
const hc = $('help'), hcDialog = $('hc-dialog'); let hcView = 'home', hcId = null, hcQ = '';
const hcInline = t => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
const hcDone = () => { try { return JSON.parse(localStorage.getItem('er.help.done') || '{}'); } catch { return {}; } };
const hcSave = d => { try { localStorage.setItem('er.help.done', JSON.stringify(d)); } catch { /* private window: ticks just are not remembered */ } };
const hcRow = a => `<li><button type="button" class="hc-row" data-hc="${esc(a.id)}"><span class="hc-t">${esc(a.title)}</span><span class="hc-lv">${esc(a.level)}</span><span class="hc-s">${esc(a.summary)}</span></button></li>`;
function hcBlock(b, a) {
  const [k, v] = b;
  if (k === 'p') return `<p>${hcInline(v)}</p>`; if (k === 'h') return `<h4>${hcInline(v)}</h4>`;
  if (k === 'list') return `<ul>${v.map(x => `<li>${hcInline(x)}</li>`).join('')}</ul>`;
  if (k === 'tip') return `<p class="hc-tip"><b>Tip.</b> ${hcInline(v)}</p>`; if (k === 'warn') return `<p class="hc-warn"><b>Careful.</b> ${hcInline(v)}</p>`;
  if (k === 'steps') { const done = hcDone()[a.id] || []; return `<ol class="hc-steps">${v.map((x, i) => `<li class="${done.includes(i) ? 'done' : ''}"><label><input type="checkbox" data-hs="${i}" ${done.includes(i) ? 'checked' : ''}><span>${hcInline(x)}</span></label></li>`).join('')}</ol>`; }
  return '';
}
function hcRender() {
  const body = $('hc-body'); $('hc-back').hidden = hcView === 'home' && !hcQ;
  if (hcView === 'article') {
    const a = HELP.byId[hcId];
    body.innerHTML = `<h3>${esc(a.title)}</h3><p class="hc-meta"><span class="hc-lv">${esc(a.level)}</span> ${esc(a.summary)}</p>${a.body.map(b => hcBlock(b, a)).join('')}`
      + (a.try && !hcDialog.open ? `<p class="hc-try">${a.try.map(t => `<button type="button" data-try="${esc(t.cmd)}">${esc(t.label)}</button>`).join(' ')}</p>` : '')
      + (a.tutorial ? `<p><button type="button" data-hreset="${esc(a.id)}">Clear the ticks</button></p>` : '')
      + (a.see ? `<h4>Related</h4><ul class="hc-see">${a.see.filter(i => HELP.byId[i]).map(i => `<li><a href="#" data-hc="${esc(i)}">${esc(HELP.byId[i].title)}</a></li>`).join('')}</ul>` : '');
  } else if (hcQ.trim()) {
    const r = HELP.search(hcQ); body.innerHTML = r.length ? `<ul class="hc-list">${r.map(hcRow).join('')}</ul>` : `<p class="hint">Nothing matches "${esc(hcQ)}". Try a simpler word, such as key, relationship, SQL or save.</p>`;
  } else {
    const first = HELP.byId['first-model'], done = (hcDone()['first-model'] || []).length, total = first.body.find(b => b[0] === 'steps')[1].length;
    body.innerHTML = `<div class="hc-start"><b>New to data modelling?</b><p>${esc(first.summary)} About 15 minutes.</p><p><button type="button" class="primary" data-hc="first-model">${done ? `Continue: ${done} of ${total} steps done` : 'Start: ' + esc(first.title)}</button></p></div>`
      + HELP.CATS.map(([c, t]) => `<h4>${esc(t)}</h4><ul class="hc-list">${HELP.A.filter(a => a.cat === c).map(hcRow).join('')}</ul>`).join('');
  }
  body.scrollTop = 0;
}
function openHelp(id) {
  hc.hidden = false; hcQ = ''; $('hc-q').value = ''; if (id && HELP.byId[id]) { hcView = 'article'; hcId = id; } else { hcView = 'home'; hcId = null; }
  hcRender(); (id ? $('hc-body') : $('hc-q')).focus();
}
function openDialogHelp(id) {
  hcDialog.append(hc); hc.hidden = false; hcDialog.showModal(); openHelp(id);
}
function closeHelp() {
  hc.hidden = true;
  if (hcDialog.open) { hcDialog.close(); hcDialog.before(hc); }
}
CMDS.help = () => (hc.hidden || hcView !== 'home' ? openHelp() : closeHelp());
CMDS.helpArticle = id => openHelp(id);
CMDS.helpFirst = () => openHelp('first-model');
CMDS.editEntity = () => (sel && ent(M, sel) ? openEe(sel) : toast('Select an entity first.'));
$('hc-close').addEventListener('click', closeHelp);
$('hc-back').addEventListener('click', () => openHelp());
$('hc-q').addEventListener('input', () => { hcQ = $('hc-q').value; hcView = 'home'; hcRender(); });
hcDialog.addEventListener('cancel', ev => { ev.preventDefault(); closeHelp(); });
hc.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); closeHelp(); } });
hc.addEventListener('click', ev => {
  const t = ev.target, a = t.closest('[data-hc]'), tr = t.closest('[data-try]'), rs = t.closest('[data-hreset]');
  if (a) { ev.preventDefault(); openHelp(a.dataset.hc); }
  else if (tr && CMDS[tr.dataset.try]) CMDS[tr.dataset.try]();
  else if (rs) { const d = hcDone(); delete d[rs.dataset.hreset]; hcSave(d); hcRender(); }
});
hc.addEventListener('change', ev => { const t = ev.target; if (t.dataset.hs !== undefined) { const d = hcDone(), s = new Set(d[hcId] || []); t.checked ? s.add(+t.dataset.hs) : s.delete(+t.dataset.hs); d[hcId] = [...s]; hcSave(d); t.closest('li').classList.toggle('done', t.checked); } });
