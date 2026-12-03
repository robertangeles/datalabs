// The Quick Launch boxes of the wizards. A page script after app.js: it shares M, commit, toast, api, esc, $. One shared component; each wizard says how to collect and apply its own settings.
// Page 1 has "Use saved Quick Launch settings." (unticked: a combo of the settings kept in the diagram; ticked: a settings FILE), Use Settings, Go! (applies and jumps to the end), Settings Only / Settings and Objects;
// the last page has Save As ... (a name dialog in the diagram mode: nothing is written until the model is saved; a file dialog in the file mode), and Rename / Delete (diagram mode only).
// The labels' wording where a wizard's differ, the name dialog's layout, a path field with Load File... for the file mode; names are kept upper-cased (typing ddl1 lists DDL1).
const QLUI = (() => {
  const T = { box: 'Wizard Quick Launch', use: 'Use saved Quick Launch settings.', sel: 'Select Settings', none: 'None', useBtn: 'Use Settings', go: 'Go!', load: 'Load File...', file: 'Settings file', modeS: 'Settings Only', modeO: 'Settings and Objects',
    opts: 'Wizard Quick Launch Options', save: 'Save As ...', saveQ: 'Save these settings as a Quick Launch?', ren: 'Rename', del: 'Delete', pick: 'Rename or delete the selected Quick Launch.', nameTitle: 'Quick Launch Setting', nameText: 'Name for these Quick Launch settings:',
    renText: 'New name for the Quick Launch settings:', noFile: 'Load a Quick Launch file first.', noSel: 'Select the saved settings first.', saved: n => `The Quick Launch settings were saved as ${n}. They are kept in this model and written when it is saved.`, wrote: p => `Saved the Quick Launch file ${p}.` };
  document.body.insertAdjacentHTML('beforeend', `<dialog id="qln"><form method="dialog"><h3 id="qln-title"></h3><p id="qln-text"></p><label>Name <input id="qln-name" list="qln-list" maxlength="60" autocomplete="off"></label><datalist id="qln-list"></datalist>
    <p id="qln-err" class="chk-error" role="alert"></p><menu><button type="button" id="qln-ok">OK</button><button type="button" id="qln-cancel">Cancel</button></menu></form></dialog>
    <dialog id="qlm"><form method="dialog"><h3 id="qlm-title">Quick Launch</h3><p id="qlm-text"></p><menu><button type="button" id="qlm-ok">OK</button></menu></form></dialog>`);
  const base = p => String(p).split(/[\\/]/).pop();
  // The name dialog: an editable combo (the saved names are offered). -> the name typed, or null.
  function ask(title, text, value, names) {
    return new Promise(res => {
      const d = $('qln'); $('qln-title').textContent = title; $('qln-text').textContent = text; $('qln-name').value = value || ''; $('qln-err').textContent = '';
      $('qln-list').innerHTML = names.map(n => `<option value="${esc(n)}">`).join('');
      const done = v => { $('qln-ok').onclick = $('qln-cancel').onclick = null; d.onclose = null; if (d.open) d.close(); res(v); };
      $('qln-ok').onclick = () => { const v = $('qln-name').value.trim(); if (!QL.NAME.test(v)) { $('qln-err').textContent = 'A name is letters, digits, spaces and . _ - ( ), up to 60 characters.'; return; } done(v); };
      $('qln-cancel').onclick = () => done(null); d.onclose = () => done(null); d.showModal(); $('qln-name').focus();
    });
  }
  // A modal message with OK (the missing target model of a Quick Launch file).
  function alertBox(text) {
    return new Promise(res => { const d = $('qlm'); $('qlm-text').textContent = text; const done = () => { $('qlm-ok').onclick = null; d.onclose = null; if (d.open) d.close(); res(); }; $('qlm-ok').onclick = done; d.onclose = done; d.showModal(); });
  }
  // o: {model() (default: the model; a dialog that edits a copy says so), commit() (default: commit), objects: Settings and Objects is the default, useLabel, rerender(), err(text), collect() -> {settings, objects}, apply({settings, objects}, withObjects) -> an error text, or nothing (it may be async), go() jumps to the page the product jumps to}
  function make(wiz, o) {
    const st = { file: false, sel: '', objects: !!o.objects, path: '', loaded: null }, err = m => { if (o.err) o.err(m || ''); else if (m) toast(m); };
    const mdl = () => (o.model ? o.model() : M), names = () => QL.names(mdl().ql, wiz), spec = QL.WIZ[wiz];
    const radios = () => `<div class="rrow"><label class="chk"><input type="radio" name="ql-${wiz}" data-ql="mode" value="0" ${st.objects ? '' : 'checked'}> ${T.modeS}</label><label class="chk"><input type="radio" name="ql-${wiz}" data-ql="mode" value="1" ${st.objects ? 'checked' : ''}> ${T.modeO}</label></div>`;
    const useBox = () => `<label class="chk"><input type="checkbox" data-ql="use" ${st.file ? 'checked' : ''}> ${o.useLabel || T.use}</label>`;
    const page1 = () => `<fieldset class="ql"><legend>${o.boxLabel || T.box}</legend>${useBox()}${st.file
      ? `<div class="rrow"><input data-ql="path" readonly value="${esc(st.path)}" placeholder="${T.none}" aria-label="${T.file}"> <button type="button" data-ql="load">${T.load}</button> <button type="button" data-ql="use-btn" ${st.loaded ? '' : 'disabled'}>${T.useBtn}</button> <button type="button" data-ql="go" ${st.loaded ? '' : 'disabled'}>${T.go}</button></div>`
      : `<div class="rrow"><label>${o.selLabel || T.sel} <select data-ql="sel" aria-label="${o.selLabel || T.sel}"><option value="">${T.none}</option>${names().map(n => `<option ${n === st.sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label> <button type="button" data-ql="use-btn" ${st.sel ? '' : 'disabled'}>${T.useBtn}</button> <button type="button" data-ql="go" ${st.sel ? '' : 'disabled'}>${T.go}</button></div>`}${radios()}</fieldset>`;
    const last = () => `<fieldset class="ql"><legend>${T.opts}</legend>${useBox()}<div class="rrow">${T.saveQ} <button type="button" data-ql="save">${T.save}</button></div>${st.file ? ''
      : `<div class="rrow"><label>${T.pick} <select data-ql="sel" aria-label="${T.pick}"><option value="">${T.none}</option>${names().map(n => `<option ${n === st.sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label> <button type="button" data-ql="rename" ${st.sel ? '' : 'disabled'}>${T.ren}</button> <button type="button" data-ql="delete" ${st.sel ? '' : 'disabled'}>${T.del}</button></div>`}</fieldset>`;
    const setQl = v => { const X = mdl(); if (v === undefined) delete X.ql; else X.ql = v; (o.commit || commit)(); };
    async function handle(ev) { // click / change of any [data-ql] control; true when it was one
      const t = ev.target.closest && ev.target.closest('[data-ql]'); if (!t || (ev.type === 'click') !== (t.tagName === 'BUTTON')) return !!t && ev.type !== 'input';
      const k = t.dataset.ql; err('');
      try {
        if (k === 'use') { st.file = t.checked; err(''); } else if (k === 'sel') st.sel = t.value; else if (k === 'mode') st.objects = t.value === '1';
        else if (k === 'load') {
          const r = await api.qlOpen({ ext: spec.ext }); if (!r) return true; if (r.error) { err(r.error); return true; }
          const p = QL.parse(r.text, wiz); if (p.error) { st.loaded = null; st.path = ''; err(p.error); } else { st.loaded = p; st.path = r.path; }
        } else if (k === 'use-btn' || k === 'go') {
          const e = st.file ? st.loaded : (QL.entry(mdl().ql, wiz, st.sel) ? { settings: QL.entry(mdl().ql, wiz, st.sel).s, objects: QL.entry(mdl().ql, wiz, st.sel).o } : null);
          if (!e) { err(st.file ? T.noFile : T.noSel); return true; }
          const m = await o.apply({ settings: e.settings, objects: e.objects }, st.objects); if (m) { o.rerender(); err(m); return true; }
          if (k === 'go') o.go();
        } else if (k === 'save') {
          const { settings, objects } = o.collect();
          if (st.file) { const r = await api.qlSave({ ext: spec.ext, name: st.sel || wiz, text: QL.text(wiz, settings, objects) }); if (r && r.error) err(r.error); else if (r) toast(T.wrote(base(r.path)), true); return true; }
          const n = await ask(T.nameTitle, T.nameText, st.sel, names()); if (n === null) return true;
          setQl(QL.put(mdl().ql, wiz, n, settings, objects)); st.sel = QL.norm(n); toast(T.saved(st.sel), true);
        } else if (k === 'rename' && st.sel) {
          const n = await ask(T.nameTitle, T.renText, st.sel, names()); if (n === null) return true; setQl(QL.rename(mdl().ql, wiz, st.sel, n)); st.sel = QL.norm(n);
        } else if (k === 'delete' && st.sel) { setQl(QL.remove(mdl().ql, wiz, st.sel)); st.sel = ''; }
      } catch (e) { err(e.message); }
      o.rerender(); return true;
    }
    return { st, page1, last, handle, reset: () => { st.file = false; st.sel = ''; st.path = ''; st.loaded = null; st.objects = !!o.objects; } };
  }
  return { make, alert: alertBox, ask, T };
})();
