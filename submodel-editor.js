// Create Submodel and Edit Submodel. A page script loaded after app.js (it shares M, sel, multi, commit ...).
// Create: with objects selected, one small dialog with an empty name, an "Edit Submodel" button (the full editor) and OK (a submodel of the selected objects); with nothing selected the full editor opens at once. Edit: the name, then the tabs
// Edit Submodel (the objects, the four option boxes, Create Submodel at Root), Attributes (a tree: which attributes of the chosen entities it shows; Select All / Deselect All), Definition, Properties (Naming Convention Binding;
// the Glossary Binding needs a glossary server), Custom Property Bindings and Security Information. Submodels nest: one made while another is open sits inside it. OK with nothing chosen makes an empty sub model.
// Place New Objects Near Existing Objects (not kept: ticked per OK, it stacks the objects added in this edit under the existing ones) and Inherit Objects Added to Nested Submodels (kept on the sub model as d.inh) are live.
// Automatically Include Relationships is always on (relationships between the members are always drawn).
// Show all available items unticked lists the chosen objects and those related to them (taken from the View Editor's box of the same name).
const smq = $('smq'), sm = $('sm'); let smMode = 'create', smPar = null, smHa = {}, smTab = 'edit';
const smScope = () => (smPar ? submodelScope(M, smPar) : null); // a nested sub model offers only what its parent holds (anything, when the parent inherits)
const smH = id => { try { const e = ent(M, id), c = { ...ctx(), dg: null }; return e ? DG.H(e, c) : DG.vBox(c, viewOf(id)).h; } catch { return 100; } }; // an object's drawn height, for Place New Objects Near Existing Objects
const smObjects = () => { const in_ = smScope(), all = concept() ? (M.concepts || []).map(c => ({ id: c.id, n: c.n })) : [...M.e.map(e => ({ id: e.id, n: e.n })), ...(M.views || []).map(v => ({ id: v.id, n: '«view» ' + v.n }))]; return in_ ? all.filter(o => in_.has(o.id)) : all; };
const smSelection = () => [...multi, ...(sel && (ent(M, sel) || viewOf(sel)) ? [sel] : [])];
const smName = el => { const v = el.value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; return v; };

// ---- the small Create Submodel dialog
let smX = { ab: [], sv: [] }; const smBp = { sel: null, row: null };
function openSmCreate() {
  if (!smSelection().length) return openSm('create', ''); // nothing selected: the full Create Submodel dialog opens at once
  smPar = dgObj() ? dgObj().id : null; $('smq-err').textContent = ''; $('smq-name').value = ''; smq.showModal(); $('smq-name').focus();
}
$('smq-cancel').addEventListener('click', () => smq.close());
$('smq-edit').addEventListener('click', () => { const n = $('smq-name').value; smq.close(); openSm('create', n); });
$('smq-ok').addEventListener('click', () => {
  const name = smName($('smq-name')), in_ = smScope(), ids = smSelection().filter(i => !in_ || in_.has(i));
  if (!name) return ($('smq-err').textContent = 'Give the sub model a name.');
  const d = createSubmodel(M, name, ids, smPar); curDg = d.id; sel = null; smq.close(); multi.clear(); commit('sm'); panel(); fit();
});
$('smq-name').addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); $('smq-ok').click(); } });

// ---- the Edit Submodel dialog (also the second step of Create)
function smTabShow(t) {
  smTab = t; sm.querySelectorAll('[data-st]').forEach(b => { b.classList.toggle('on', b.dataset.st === t); b.setAttribute('aria-selected', String(b.dataset.st === t)); }); sm.querySelectorAll('[data-sp]').forEach(p => { p.hidden = p.dataset.sp !== t; });
  if (t === 'attrs') smAttrsRender(); else if (t === 'att' || t === 'sec') smBindRender();
}
const smBindRender = () => { $('sm-p-' + smTab).innerHTML = bpHtml(smTab === 'att' ? 'att' : 'secprop', smX, smBp, 'submodel'); };
bpWire('sm', () => (smTab === 'att' || smTab === 'sec' ? { kind: smTab === 'att' ? 'att' : 'secprop', x: smX, st: smBp, cls: 'submodel' } : null), smBindRender);
function openSm(mode, name) {
  smMode = mode; $('sm-err').textContent = ''; $('sm-filter').value = ''; const dg = dgObj();
  smPar = mode === 'edit' ? dg.par || null : dg ? dg.id : null; smHa = {}; if (mode === 'edit') for (const [k, v] of Object.entries(dg.ha || {})) smHa[k] = new Set(v);
  const chosen = new Set(mode === 'edit' ? dg.objs.map(o => o.id) : smSelection());
  smX = mode === 'edit' ? { ab: JSON.parse(JSON.stringify(dg.ab || [])), sv: JSON.parse(JSON.stringify(dg.sv || [])) } : { ab: [], sv: [] }; smBp.sel = smBp.row = null;
  $('sm-nt').innerHTML = `<option value="">&lt;None&gt;</option>${(M.nsts || []).map(t => `<option value="${esc(t.id)}" ${mode === 'edit' && dg.nt === t.id ? 'selected' : ''}>${esc(t.n)}</option>`).join('')}`; $('sm-showall').checked = true; $('sm-near').checked = false; $('sm-inherit').checked = mode === 'edit' && !!dg.inh;
  $('sm-title').textContent = mode === 'edit' ? 'Edit Submodel' : 'Create Submodel'; $('sm-name').value = mode === 'edit' ? dg.n : name || ''; $('sm-desc').value = mode === 'edit' ? dg.d || '' : '';
  $('sm-rootl').hidden = mode === 'edit' || !dg; $('sm-root').checked = false; sm.querySelector('[data-st=attrs]').hidden = concept();
  smListRender(chosen); smTabShow('edit'); smCount(); sm.showModal(); $('sm-name').focus(); $('sm-name').select();
}
// The object list. Show all available items unticked: the chosen objects and the ones related to them (everything while none is chosen).
function smListRender(chosen) {
  const all = smObjects(), rel = new Set(relatedOf(M, [...chosen])), shown = $('sm-showall').checked || !chosen.size ? all : all.filter(o => chosen.has(o.id) || rel.has(o.id));
  $('sm-list').innerHTML = shown.map(o => `<label data-n="${esc(o.n.toLowerCase())}"><input type="checkbox" data-sm="${esc(o.id)}" ${chosen.has(o.id) ? 'checked' : ''}> ${esc(o.n)}</label>`).join('') || '<p class="hint">The model has no entities yet.</p>'; smCount();
}
$('sm-showall').addEventListener('change', () => smListRender(new Set(smChecked())));
const smChecked = () => [...$('sm-list').querySelectorAll('[data-sm]:checked')].map(c => c.dataset.sm);
const smSet = ids => { $('sm-list').querySelectorAll('[data-sm]').forEach(c => { c.checked = ids.has(c.dataset.sm); }); smCount(); };
const smCount = () => { $('sm-count').textContent = `${smChecked().length} of ${$('sm-list').querySelectorAll('[data-sm]').length} chosen`; };
// The Attributes tab: every chosen entity with a tick per attribute (unticked = left out of this sub model).
function smAttrsRender() {
  const es = smChecked().map(i => ent(M, i)).filter(Boolean), hid = e => smHa[e.id] || new Set();
  $('sm-attrs').innerHTML = es.map(e => { const on = e.a.filter(a => !hid(e).has(a.id)).length; return `<div class="chk"><label><input type="checkbox" data-se="${esc(e.id)}" ${on === e.a.length ? 'checked' : ''}> <b>${esc(e.n)}</b></label>${e.a.map(a => `<label class="chk" style="margin-left:18px"><input type="checkbox" data-sa="${esc(e.id)}:${esc(a.id)}" ${hid(e).has(a.id) ? '' : 'checked'}> ${esc(a.n)}</label>`).join('')}</div>`; }).join('') || '<p class="hint">Choose entities on the Edit Submodel tab first.</p>';
  for (const c of $('sm-attrs').querySelectorAll('[data-se]')) { const e = ent(M, c.dataset.se), on = e.a.filter(a => !hid(e).has(a.id)).length; c.indeterminate = on > 0 && on < e.a.length; } // (the entity's box: ticked all, partly, none)
}
const smAttrsSet = on => { for (const e of smChecked().map(i => ent(M, i)).filter(Boolean)) { if (on) delete smHa[e.id]; else smHa[e.id] = new Set(e.a.map(a => a.id)); } smAttrsRender(); };
$('sm-attrs-all').addEventListener('click', () => smAttrsSet(true)); $('sm-attrs-none').addEventListener('click', () => smAttrsSet(false));
$('sm-attrs').addEventListener('change', ev => {
  const t = ev.target;
  if (t.dataset.se) { const e = ent(M, t.dataset.se); if (t.checked) delete smHa[e.id]; else smHa[e.id] = new Set(e.a.map(a => a.id)); return smAttrsRender(); }
  const [e, a] = String(t.dataset.sa || '').split(':'); if (!e || !a) return;
  const s = smHa[e] || (smHa[e] = new Set()); if (t.checked) s.delete(a); else s.add(a); smAttrsRender();
});
$('sm-tabs').addEventListener('click', ev => { const b = ev.target.closest('[data-st]'); if (b) smTabShow(b.dataset.st); });
$('sm-list').addEventListener('change', smCount);
$('sm-filter').addEventListener('input', () => { const q = $('sm-filter').value.trim().toLowerCase(); $('sm-list').querySelectorAll('label[data-n]').forEach(l => { l.hidden = !!q && !l.dataset.n.includes(q); }); });
$('sm-related').addEventListener('click', () => { const in_ = smScope(); smSet(new Set([...smChecked(), ...relatedOf(M, smChecked()).filter(i => !in_ || in_.has(i))])); });
$('sm-parents').addEventListener('click', () => { const c = new Set(smChecked()), in_ = smScope(); smSet(new Set([...c, ...M.r.filter(r => c.has(r.c) && (!in_ || in_.has(r.p))).map(r => r.p)])); });
$('sm-children').addEventListener('click', () => { const c = new Set(smChecked()), in_ = smScope(); smSet(new Set([...c, ...M.r.filter(r => c.has(r.p) && (!in_ || in_.has(r.c))).map(r => r.c)])); });
$('sm-all').addEventListener('click', () => smSet(new Set([...$('sm-list').querySelectorAll('[data-sm]')].map(c => c.dataset.sm))));
$('sm-none').addEventListener('click', () => smSet(new Set()));
$('sm-cancel').addEventListener('click', () => sm.close());
$('sm-ok').addEventListener('click', () => {
  const name = smName($('sm-name')), ids = smChecked(), desc = $('sm-desc').value.trim();
  if (!name) return ($('sm-err').textContent = 'Give the sub model a name.');
  let d;
  if (smMode === 'edit') { d = dgObj(); d.n = name; setSubmodelMembers(M, d.id, ids, { near: $('sm-near').checked, h: smH }); if (sel && !DG.posRef(M, d, ent(M, sel) || viewOf(sel) || { id: '' })) sel = null; }
  else { d = createSubmodel(M, name, ids, $('sm-root').checked ? null : smPar); curDg = d.id; sel = null; }
  if (desc) d.d = desc; else delete d.d;
  if ($('sm-inherit').checked) { d.inh = true; } else delete d.inh;
  if ($('sm-nt').value) d.nt = $('sm-nt').value; else delete d.nt;
  for (const k of ['ab', 'sv']) if (smX[k].length) d[k] = smX[k]; else delete d[k];
  const ha = {}; for (const [e, s] of Object.entries(smHa)) if (ids.includes(e) && s.size) ha[e] = [...s]; // (only for entities that are in)
  if (Object.keys(ha).length) d.ha = ha; else delete d.ha;
  sm.close(); multi.clear(); commit('sm'); panel(); fit();
});
