// XML Schema Generation wizard (Exchange > Export File > XML File):
// 1 XML attributes (encoding, standalone, schema level comment), 2 schema attributes and namespaces, 3 options (entity, attribute and datatype), 4 the entities to include, with Preview.
// The schema itself is XSD.generate (xsd.js, pure); this file only gathers the options: every typed value is checked and escaped there.
// Quick Launch (quicklaunch-ui.js): page 1 and the last page; the settings are the options, the objects the entities by name. Not built: the schema body to drag objects into, Datatype Conversion and Name Conversion dictionaries, "Add element refs to parent entity refs",
// "Include Reference Values as Enumerations", global simple types, Generation Order, Export UML Types. The option defaults reproduce the old one-click output.
let xw = null; // {page, o, preview}
const XW_PAGES = ['XML Attributes', 'Schema Attributes', 'Options', 'Objects'];
const xwDefault = () => ({ encoding: 'UTF-8', standalone: '', ckind: 'documentation', ctext: '', ns: [{ prefix: '', uri: '' }, { prefix: '', uri: '' }, { prefix: '', uri: '' }], tns: '', dns: '', ef: 'qualified', af: '',
  docs: true, nillable: false, pk: true, fk: true, comp: 'sequence', defaults: false, minNull: true, len: true, ents: null });
function xwOpen() { xwEnsure(); xwq.reset(); xw = { page: 0, o: xwDefault(), preview: null }; xw.o.ents = new Set(M.e.map(e => e.id)); xwRender(); $('xw').showModal(); }
const xwRadio = (name, val, cur, label) => `<label class="chk"><input type="radio" name="${name}" value="${esc(val)}" ${cur === val ? 'checked' : ''}> ${esc(label)}</label>`;
const xwCheck = (k, label) => `<label class="chk"><input type="checkbox" data-xw="${k}" ${xw.o[k] ? 'checked' : ''}> ${esc(label)}</label>`;
const xwForm = (name, cur) => `<select data-xw="${name}">${[['', 'Not specified'], ['qualified', 'Qualified'], ['unqualified', 'Unqualified']].map(([v, l]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
function xwTake() { // the page on screen -> options
  const b = $('xw').querySelector('.g4-body'), o = xw.o, v = k => b.querySelector(`[data-xw="${k}"]`), g = n => { const i = b.querySelector(`[name="${n}"]:checked`); return i ? i.value : ''; };
  if (xw.page === 0) { o.encoding = v('encoding').value.trim(); o.standalone = g('xw-sa'); o.ckind = g('xw-ck') || 'documentation'; o.ctext = v('ctext').value; }
  else if (xw.page === 1) { o.ns = [...b.querySelectorAll('[data-xwns]')].map(r => ({ prefix: r.querySelector('[data-p]').value.trim(), uri: r.querySelector('[data-u]').value.trim() })); o.tns = v('tns').value.trim(); o.dns = v('dns').value.trim(); o.ef = v('ef').value; o.af = v('af').value; }
  else if (xw.page === 2) { for (const k of ['docs', 'nillable', 'pk', 'fk', 'defaults', 'minNull', 'len']) o[k] = v(k).checked; o.comp = g('xw-comp') || 'sequence'; }
  else o.ents = new Set([...b.querySelectorAll('[data-xwe]')].filter(i => i.checked).map(i => i.dataset.xwe));
}
// ---- Quick Launch: the options as they are (each key is taken only when it has the type of the default), the entities ticked by name (a name this model lacks is dropped silently)
const xwStr = (v, n) => typeof v === 'string' && v.length <= n;
function xwqApply({ settings: s, objects: ob }, withObjects) {
  const d = xwDefault(), o = xw.o;
  for (const k of Object.keys(d)) { if (k === 'ents' || k === 'ns' || !(k in s) || typeof s[k] !== typeof d[k]) continue; if (typeof d[k] === 'string' && !xwStr(s[k], 2000)) continue; o[k] = s[k]; }
  if (Array.isArray(s.ns) && s.ns.length === 3 && s.ns.every(n => n && xwStr(n.prefix, 40) && xwStr(n.uri, 500))) o.ns = s.ns.map(n => ({ prefix: n.prefix, uri: n.uri }));
  if (withObjects && Array.isArray(ob.ents)) { const names = new Set(ob.ents.filter(x => typeof x === 'string')); o.ents = new Set(M.e.filter(e => names.has(e.n)).map(e => e.id)); }
}
function xwqCollect() { xwTake(); const { ents, ...settings } = xw.o; return { settings, objects: { ents: M.e.filter(e => ents.has(e.id)).map(e => e.n) } }; }
const xwq = QLUI.make('xsd', { objects: true, boxLabel: 'Quick Launch', err: m => { const e = $('xw').querySelector('p.chk-error'); if (e) e.textContent = m; }, rerender: () => { const e = $('xw').querySelector('p.chk-error').textContent; xwRender(); $('xw').querySelector('p.chk-error').textContent = e; }, collect: xwqCollect, apply: xwqApply, go: () => { xw.page = 3; } });
function xwRender() {
  const o = xw.o, b = $('xw').querySelector('.g4-body'); $('xw').querySelector('h3').textContent = `XML Schema Generation - Page ${xw.page + 1} of 4: ${XW_PAGES[xw.page]}`;
  if (xw.preview !== null) b.innerHTML = `<p class="hint">Preview of the schema. Close returns to the wizard.</p><textarea readonly rows="22" spellcheck="false" id="xw-prev">${esc(xw.preview)}</textarea>`;
  else if (xw.page === 0) b.innerHTML = `<fieldset><legend>XML Attributes</legend><label>Encoding <input data-xw="encoding" list="xw-enc" value="${esc(o.encoding)}" maxlength="40"><datalist id="xw-enc">${['UTF-8', 'UTF-16', 'ISO-10646-UCS-2', 'ISO-10646-UCS-4', 'ISO-8859-1', 'ISO-2022-JP', 'Shift-JIS', 'EUC-JP'].map(e => `<option value="${e}">`).join('')}</datalist></label>
    <div class="g4-row"><b>Standalone</b>${[['yes', 'Yes'], ['no', 'No'], ['', 'Unspecified']].map(([v, l]) => xwRadio('xw-sa', v, o.standalone, l)).join('')}</div></fieldset>
    <fieldset><legend>Schema Level Comment</legend><div class="g4-row">${[['xml', 'XML Comment'], ['documentation', 'xs:documentation'], ['appinfo', 'xs:appinfo']].map(([v, l]) => xwRadio('xw-ck', v, o.ckind, l)).join('')}</div>
    <textarea data-xw="ctext" rows="4" maxlength="2000" aria-label="Schema level comment" placeholder="Empty: a note saying what generated the schema">${esc(o.ctext)}</textarea></fieldset>${xwq.page1()}`;
  else if (xw.page === 1) b.innerHTML = `<fieldset><legend>Namespaces</legend><table><tr><th>Namespace (prefix)</th><th>Location</th></tr>${o.ns.map(n => `<tr data-xwns="1"><td><input data-p value="${esc(n.prefix)}" maxlength="40" aria-label="Namespace prefix"></td><td><input data-u value="${esc(n.uri)}" maxlength="500" aria-label="Namespace location"></td></tr>`).join('')}</table></fieldset>
    <label>Target Namespace <input data-xw="tns" value="${esc(o.tns)}" maxlength="500"></label><label>Default Namespace <input data-xw="dns" value="${esc(o.dns)}" maxlength="500"></label>
    <div class="g4-row"><label>Element Form Default ${xwForm('ef', o.ef)}</label><label>Attribute Form Default ${xwForm('af', o.af)}</label></div>`;
  else if (xw.page === 2) b.innerHTML = `<fieldset><legend>Entity Options</legend>${xwCheck('docs', 'Include definitions as annotations')}${xwCheck('nillable', 'Include Nillable property in XSD')}${xwCheck('pk', 'Include PK attributes')}${xwCheck('fk', 'Include FK attributes')}
    <div class="g4-row"><b>Group</b>${[['sequence', 'Default to xs:sequence'], ['choice', 'Default to xs:choice'], ['all', 'Default to xs:all']].map(([v, l]) => xwRadio('xw-comp', v, o.comp, l)).join('')}</div></fieldset>
    <fieldset><legend>Attribute Options</legend>${xwCheck('defaults', 'Include attribute defaults')}${xwCheck('minNull', 'Set the minOccurs based on the attribute NULL option')}</fieldset>
    <fieldset><legend>Datatype Options</legend>${xwCheck('len', 'Include Datatype Length')}</fieldset>`;
  else b.innerHTML = `<fieldset><legend>Entities to include in the schema</legend><div class="g4-row"><button type="button" data-xwall="1">Select All</button><button type="button" data-xwall="0">Unselect All</button></div>
    ${M.e.map(e => `<label class="chk"><input type="checkbox" data-xwe="${esc(e.id)}" ${o.ents.has(e.id) ? 'checked' : ''}> ${esc(phys() ? tname(e) : e.n)}</label>`).join('') || '<p class="hint">The model has no entities.</p>'}</fieldset><p>Click Finish to generate the XSD file. You can save these settings as a Quick Launch first.</p>${xwq.last()}`;
  const inPrev = xw.preview !== null;
  $('xw-back').hidden = $('xw-next').hidden = $('xw-prev-btn').hidden = $('xw-finish').hidden = inPrev; $('xw-closeprev').hidden = !inPrev; $('xw-cancel').hidden = inPrev; $('xw-help').hidden = inPrev;
  $('xw-back').disabled = xw.page === 0; $('xw-next').disabled = xw.page === 3;
}
function xwOptions() { // wizard state -> XSD.generate options
  const o = xw.o; return { names: phys() ? 'physical' : 'logical', encoding: o.encoding, standalone: o.standalone, comment: { kind: o.ckind, text: o.ctext }, namespaces: o.ns, targetNamespace: o.tns, defaultNamespace: o.dns, elementFormDefault: o.ef, attributeFormDefault: o.af,
    docs: o.docs, nillable: o.nillable, pk: o.pk, fk: o.fk, compositor: o.comp, defaults: o.defaults, minOccursNull: o.minNull, length: o.len, entities: M.e.filter(e => o.ents.has(e.id)).map(e => e.id) };
}
function xwBuild() { xwTake(); try { return XSD.generate(M, xwOptions()); } catch (e) { $('xw').querySelector('p.chk-error').textContent = e.message; return null; } }
function xwEnsure() {
  if ($('xw')) return;
  const d = g4Dialog('xw', 'XML Schema Generation'); d.querySelector('menu').innerHTML = '<button type="button" id="xw-cancel">Cancel</button><button type="button" id="xw-help">Help</button><button type="button" id="xw-back">Back</button><button type="button" id="xw-next">Next</button><button type="button" id="xw-prev-btn">Preview</button><button type="button" id="xw-finish">Finish</button><button type="button" id="xw-closeprev" hidden>Close</button>';
  d.addEventListener('change', ev => { if (ev.target.dataset.ql) { xwTake(); xwq.handle(ev); } });
  d.addEventListener('click', ev => { if (ev.target.closest('[data-ql]')) { xwTake(); xwq.handle(ev); return; } const t = ev.target; if (t.dataset.xwall) { d.querySelectorAll('[data-xwe]').forEach(i => (i.checked = t.dataset.xwall === '1')); } });
  $('xw-cancel').addEventListener('click', () => d.close()); $('xw-help').addEventListener('click', () => openHelp('reports'));
  $('xw-back').addEventListener('click', () => { xwTake(); xw.page--; d.querySelector('p.chk-error').textContent = ''; xwRender(); });
  $('xw-next').addEventListener('click', () => { xwTake(); xw.page++; d.querySelector('p.chk-error').textContent = ''; xwRender(); });
  $('xw-prev-btn').addEventListener('click', () => { const t = xwBuild(); if (t !== null) { xw.preview = t; xwRender(); } });
  $('xw-closeprev').addEventListener('click', () => { xw.preview = null; xwRender(); });
  $('xw-finish').addEventListener('click', async () => {
    const text = xwBuild(); if (text === null) return;
    const r = await api.exportText({ name: `${(M.name || 'model').replace(/[^\w.-]+/g, '_')}.xsd`, text });
    if (r && r.error) d.querySelector('p.chk-error').textContent = r.error; else if (r) { d.close(); toast(`Saved ${base(r.path)}.`, true); }
  });
}
