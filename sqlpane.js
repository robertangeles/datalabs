// The live SQL pane (read-only): the script of the selection (its tables and views) or of the whole model, for the model's database, refreshed a moment
// after each change while the pane is shown. The same functions as the Entity Editor's and View Editor's DDL tabs and Build Database Script (ddl.js).
// A model the generator refuses keeps the last good script on show, with the reason. Page only: loads after shell.js.
const SQLP = (() => {
  const box = () => $('sqlp');
  let scope = (() => { try { return localStorage.getItem('er.sqlp.scope') === 'model' ? 'model' : 'sel'; } catch { return 'sel'; } })(); // a damaged value is the default
  let timer = 0, lastKey = '', good = '', note = '';
  const ids = () => [...new Set([...multi, ...(sel ? [sel] : [])])].filter(id => ent(M, id) || viewOf(id));
  function script() {
    const d = tgt();
    if (scope === 'model') return M.e.length || (M.views || []).length ? sql(M, d, M.gen) : '';
    return ids().map(id => (ent(M, id) ? tableDdl(M, id, d, M.gen) || `-- ${ent(M, id).n}: logical only, not created in the database\n` : viewDdl(M, id, d, M.gen) || `-- ${viewOf(id).n}: no columns yet, not generated\n`)).join('\n');
  }
  function render() {
    const b = box(); if (b.hidden || document.body.classList.contains('nodoc')) return;
    const key = JSON.stringify([scope, tgt(), ids(), hi, hist.length, VIEW, M.pm || '']); // the model changes only through commit (hist), so this says whether the script can differ
    if (key === lastKey && !note) return; lastKey = key; // (after a refusal every refresh tries again)
    try { good = script(); note = ''; } catch (e) { note = `The script could not be made (${e.message || e}); the last good one is shown.`; }
    const empty = !good ? (scope === 'model' ? 'The model is empty.' : 'Select a table or view to see its SQL, or choose Whole model.') : '';
    b.querySelector('.sqlp-db').textContent = PLATFORM[tgt()] || tgt();
    b.querySelector('.sqlp-note').textContent = note || empty; b.querySelector('.sqlp-note').hidden = !(note || empty);
    b.querySelector('pre').textContent = good; b.querySelector('[data-sq=copy]').disabled = !good;
  }
  box().innerHTML = `<div class="sqlp-top"><h2 class="insp-t">SQL <span class="sqlp-db hint"></span></h2><div class="sqlp-scope" role="radiogroup" aria-label="Show the SQL of"><label><input type="radio" name="sqlp-scope" value="sel"> Selection</label><label><input type="radio" name="sqlp-scope" value="model"> Whole model</label></div><button type="button" data-sq="copy" title="Copy the script">Copy</button></div><p class="sqlp-note hint" role="status"></p><pre tabindex="0" aria-label="SQL script (read-only)"></pre>`;
  box().querySelector(`input[value=${scope}]`).checked = true;
  box().addEventListener('change', ev => { if (ev.target.name !== 'sqlp-scope') return; scope = ev.target.value; try { localStorage.setItem('er.sqlp.scope', scope); } catch { /* not remembered */ } lastKey = ''; render(); });
  box().addEventListener('click', ev => { // copied through a hidden text field, exactly as made (the clipboard API needs the window to have the focus; this does not)
    if (!ev.target.closest('[data-sq=copy]') || !good) return;
    const back = document.activeElement, t = document.createElement('textarea'); t.value = good; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;left:-9999px;top:0';
    document.body.append(t); t.select(); const ok = document.execCommand('copy'); t.remove(); if (back && back.focus) back.focus();
    toast(ok ? 'SQL copied.' : 'The SQL could not be copied: select it in the pane and press Ctrl+C.', ok);
  });
  function update() { clearTimeout(timer); if (!box().hidden) timer = setTimeout(render, 200); } // a burst of edits makes one script
  return { update, now: () => { lastKey = ''; render(); }, setScope: s => { scope = s === 'model' ? 'model' : 'sel'; const r = box().querySelector(`input[value=${scope}]`); if (r) r.checked = true; lastKey = ''; render(); } };
})();
