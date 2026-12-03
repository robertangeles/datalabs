// Export RDF (Turtle) dialog (Exchange > Export File > Export RDF (Turtle)). The file itself is RDF.turtle (rdf.js, pure).
// The dialog: Base IRI, Save to file (default _<local time yyyyMMddTHHmm>.ttl in a folder of its own, with a folder button), the option Include SKOS terms; Export, Cancel, Help; a message box
// "RDF Turtle file saved to:" + path, or "RDF export failed:" + the reason. The folder is under the documents folder or the project's exports folder,
// the SKOS option's hint says it needs no login here and exports no real glossary terms, and only the logical model is exported.
const RDF_TEXT = {
  title: 'Export RDF (Turtle)', intro: 'Export the logical model as an RDF / OWL / SHACL ontology in Turtle (.ttl) format.', output: 'Output', base: 'Base IRI:', file: 'Save to file:', folder: 'Choose the file…',
  options: 'Options', skos: 'Include SKOS terms', skosHint: 'Adds a glossary concept scheme and marks every entity and attribute as having no linked glossary term. Glossary terms themselves are not exported.',
  ok: 'Export', cancel: 'Cancel', help: 'Help', saved: 'RDF Turtle file saved to:', failed: 'RDF export failed:', logicalOnly: 'Export RDF (Turtle) exports the logical model: switch to the logical level first.',
};
const rdfStamp = d => { const p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}`; }; // local time, yyyyMMddTHHmm
async function rdfOpen() {
  if (concept() || phys()) return toast(RDF_TEXT.logicalOnly);
  const d = g4Dialog('rdf', RDF_TEXT.title), r = await api.rdfDir(), dir = r && r.dir ? r.dir : '', sep = dir.includes('\\') ? '\\' : '/';
  d.classList.remove('wide'); d.querySelector('menu').innerHTML = `<button type="button" id="rdf-ok">${RDF_TEXT.ok}</button><button type="button" id="rdf-cancel">${RDF_TEXT.cancel}</button><button type="button" id="rdf-help">${RDF_TEXT.help}</button>`;
  d.querySelector('.g4-body').innerHTML = `<p>${esc(RDF_TEXT.intro)}</p><fieldset><legend>${RDF_TEXT.output}</legend><label>${RDF_TEXT.base} <input id="rdf-base" value="${esc(RDF.DEFAULT_BASE)}" maxlength="2000" autocomplete="off"></label>
    <label>${RDF_TEXT.file} <span class="g4-row"><input id="rdf-file" value="${esc(dir + (dir ? sep : '') + '_' + rdfStamp(new Date()) + '.ttl')}" maxlength="4000" autocomplete="off" style="flex:1"><button type="button" id="rdf-pick" title="${RDF_TEXT.folder}" aria-label="${RDF_TEXT.folder}">…</button></span></label></fieldset>
    <fieldset><legend>${RDF_TEXT.options}</legend><label class="chk"><input type="checkbox" id="rdf-skos"> ${RDF_TEXT.skos}</label><p class="hint">${esc(RDF_TEXT.skosHint)}</p></fieldset>`;
  if (!d.dataset.wired) { // (the buttons are drawn again each time: one listener on the dialog)
    d.dataset.wired = '1';
    d.addEventListener('click', async ev => {
      const id = ev.target.id;
      if (id === 'rdf-cancel') d.close(); else if (id === 'rdf-help') openHelp('reports');
      else if (id === 'rdf-pick') { const p = await api.rdfPick({ path: $('rdf-file').value }); if (p && p.path) $('rdf-file').value = p.path; }
      else if (id === 'rdf-ok') {
        const err = d.querySelector('p.chk-error'); err.textContent = '';
        let text; try { text = RDF.turtle(M, { base: $('rdf-base').value.trim(), skos: $('rdf-skos').checked }); } catch (e) { err.textContent = e.message; return; }
        const w = await api.rdfWrite({ path: $('rdf-file').value.trim(), text });
        if (w && w.canceled) return;
        if (w && w.error) await api.info({ message: `${RDF_TEXT.failed}\n${w.error}`, error: true });
        else if (w) { d.close(); await api.info({ message: `${RDF_TEXT.saved}\n${w.path}` }); }
      }
    });
  }
  d.showModal(); $('rdf-file').focus();
}
