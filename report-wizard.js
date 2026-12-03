// Generate Reports wizard: four pages: 1 Generate HTML or RTF file, 2 Select Objects (Diagram | Data Lineage | Data Dictionary | Security),
// 3 the HTML or RTF options, 4 Project Information (+ Quick Launch). A page script loaded after app.js: it shares M, ctx, DG, RP, api, esc, toast, commit, multi, sel ...
// The progress window (Report Generation:) has Save to File.., Print... and Close!.
// The report itself is built by report.js (pure); this file only gathers the options, draws the diagram images, and hands the files to the main process.
// Page 2: with nothing selected on the diagram every box on every tab is UNticked. GIF images come from report.js's own small encoder.
// The faster-version box is ticked-able and stored but has no effect (the site already has one page per object and no scripts). Not built:
// the Procedures / Functions / Triggers tabs and Users / Roles (not modelled), the right-click select/deselect menu of the trees.
// Folder questions: Next on page 1 asks "... already exists. Overwrite it?" for an existing folder; Finish asks "This folder does not exist. Create it?" for a missing one. Yes / No, No is the default.
const RW_TABS = [['diagram', 'Diagram'], ['lineage', 'Data Lineage'], ['dict', 'Data Dictionary'], ['security', 'Security']];
let rw = null; // {page, tab, o: options, log}
const rwRoot = () => rootOf(M); // the file's model: the wizard documents the logical model and the active physical model (an independent one: its own tables), whichever level is on screen
const rwObjects = () => RP.objectTree(rwRoot());
const rwKeys = nodes => nodes.flatMap(n => [n.key, ...(n.kids ? rwKeys(n.kids) : [])]);
const rwLeaves = nodes => nodes.flatMap(n => (n.kids ? rwLeaves(n.kids) : [n.key]));

function rwOpen(pre) {
  const o = RP.reportDefaults(M, pre); // what is selected on the diagram is ticked; nothing selected: nothing ticked
  if (phys()) o.objs = o.objs.map(k => k.replace(/^e:/, 'pt:')); o.info.modified = o.info.created = RP.mdy(); if (!M.name && cur) o.info.project = base(cur); // (the diagram is called the file name until it is named)
  rw = { page: 1, tab: 'diagram', o, log: null, qname: '' };
  api.reportDir().then(r => { if (r && r.dir && !rw.o.dir) { rw.o.dir = r.dir; if (rw.page === 1) rwRender(); } });
  rwRender(); $('rw').showModal();
}
// ---- trees
const rwObjTree = nodes => `<ul class="rw-tree">${nodes.map(n => `<li><label class="chk"><input type="checkbox" data-rwo="${esc(n.key)}" ${n.kids ? (rwLeaves([n]).length && rwLeaves([n]).every(k => rw.o.objs.includes(k)) ? 'checked' : '') : rw.o.objs.includes(n.key) ? 'checked' : ''}> ${esc(n.label)}</label>${n.kids ? rwObjTree(n.kids) : ''}</li>`).join('')}</ul>`;
const rwSyncParents = root => root.querySelectorAll('li').forEach(li => { const me = li.querySelector(':scope > label > input'), kids = [...li.querySelectorAll(':scope > ul input')]; if (me && kids.length) { const leaf = kids.filter(k => !k.closest('li').querySelector(':scope > ul')); me.checked = leaf.every(k => k.checked); me.indeterminate = !me.checked && leaf.some(k => k.checked); } });
const rwPropTree = nodes => `<ul class="rw-tree">${nodes.map(n => (typeof n[1] === 'string'
  ? `<li><label class="chk"><input type="checkbox" data-rwp="${esc(n[0])}" ${rw.o.props.includes(n[0]) ? 'checked' : ''}> ${esc(n[1])}</label></li>`
  : `<li><label class="chk"><input type="checkbox" data-rwg="1"> <b>${esc(n[0])}</b></label>${rwPropTree(n[1])}</li>`)).join('')}</ul>`;
function rwTake() { // what page 2 shows -> options (the other tabs' choices stay)
  const body = $('rw-body'), tab = rw.tab;
  if (rw.page === 2) {
    const mine = new Set(rwKeys(rwObjects()[tab])), myp = new Set(RP.PROPS[tab].flatMap(function f(n) { return typeof n[1] === 'string' ? [n[0]] : n[1].flatMap(f); }));
    rw.o.objs = [...rw.o.objs.filter(k => !mine.has(k)), ...[...body.querySelectorAll('[data-rwo]')].filter(i => i.checked).map(i => i.dataset.rwo)];
    rw.o.props = [...rw.o.props.filter(k => !myp.has(k)), ...[...body.querySelectorAll('[data-rwp]')].filter(i => i.checked).map(i => i.dataset.rwp)];
  } else if (rw.page === 1) {
    const g = n => body.querySelector(`[name=${n}]:checked`);
    rw.o.format = g('rw-fmt').value; rw.o.dir = $('rw-dir').value.trim(); rw.o.open = g('rw-open').value === 'yes'; if ($('rw-enh')) rw.o.enhanced = $('rw-enh').checked; if ($('rw-fname')) rw.o.rtfName = $('rw-fname').value.trim();
  } else if (rw.page === 3) {
    const v = k => body.querySelector(`[data-rwi=${k}]`);
    if (rw.o.format === 'html') {
      rw.o.images = { type: v('type').value, zoom: +v('zoom').value, quality: +v('quality').value, subs: [...body.querySelectorAll('[data-rws]')].filter(i => i.checked).map(i => i.dataset.rws) };
      rw.o.title = v('title').value; rw.o.desc = v('desc').value;
      rw.o.links = [...body.querySelectorAll('[data-rwl]')].map(r => ({ text: r.querySelector('[data-lt]').value, url: r.querySelector('[data-lu]').value })).filter(l => l.text || l.url);
      rw.o.fmt = { def: body.querySelector('[name=rw-fdef]:checked').value, note: body.querySelector('[name=rw-fnote]:checked').value };
      rw.o.ownerInTree = v('owner').checked;
    } else {
      const g = n => body.querySelector(`[name=${n}]:checked`).value;
      Object.assign(rw.o, { titlePage: v('tp').checked, toc: v('toc').checked, pageNums: v('pn').checked, orient: g('rw-ot'), imgOrient: g('rw-oi'), imgTitles: v('it').checked,
        breaks: [...body.querySelectorAll('[data-rwb]')].filter(i => i.checked).map(i => i.dataset.rwb), rtfSubs: [...body.querySelectorAll('[data-rws]')].filter(i => i.checked).map(i => i.dataset.rws) });
    }
  } else if (rw.page === 4) { const i = rw.o.info; for (const k of ['project', 'author', 'company', 'copyright', 'version']) i[k] = body.querySelector(`[data-rwf=${k}]`).value; rw.qname = body.querySelector('[data-rwf=qname]').value.trim(); }
}
// The Submodel Image Options tree: Model > Logical > Main Model (+ our sub models), then the physical model > Main Model; every box unticked by default. key: main | pmain | a sub model id.
const rwSubTree = (attr, picked) => { const box = (k, l) => `<li><label class="chk"><input type="checkbox" ${attr}="${esc(k)}" ${picked.includes(k) ? 'checked' : ''}> ${esc(l)}</label></li>`;
  return `<ul class="rw-tree"><li><b>Model</b><ul class="rw-tree"><li>Logical<ul class="rw-tree">${box('main', 'Main Model')}${(rwRoot().diagrams || []).map(d => box(d.id, d.n)).join('')}</ul></li><li>${esc(RP.physName(M))}<ul class="rw-tree">${box('pmain', 'Main Model')}</ul></li></ul></li></ul>
    <p><button type="button" data-rwsub="1">Select All</button> <button type="button" data-rwsub="0">${rw.o.format === 'html' ? 'Unselect All' : 'Deselect All'}</button></p>`; };
const rwRadio = (name, val, list) => list.map(([v, l]) => `<label class="chk"><input type="radio" name="${name}" value="${v}" ${v === val ? 'checked' : ''}> ${esc(l)}</label>`).join('');
const rwQuick = () => Object.keys(M.rpo || {});
function rwRender() {
  const b = $('rw-body'), o = rw.o, html = o.format === 'html'; $('rw-err').textContent = '';
  $('rw-back').hidden = rw.page === 1 || !!rw.log; $('rw-next').hidden = rw.page === 4 || !!rw.log; $('rw-finish').hidden = !!rw.log; $('rw-cancel').hidden = !!rw.log; $('rw-close').hidden = !rw.log; $('rw-save').hidden = $('rw-print').hidden = !rw.log; $('rw-help').hidden = !!rw.log;
  $('rw-title').textContent = rw.log ? 'Report Generation:' : `Generate Reports: page ${rw.page} of 4`;
  if (rw.log) { b.innerHTML = `<h4>Report Generation:</h4><pre id="rw-log" class="ddl">${esc(rw.log.join('\n'))}</pre>`; return; }
  if (rw.page === 1) {
    b.innerHTML = `<h4>Generate HTML or RTF file</h4><fieldset><legend>Select report type</legend>${rwRadio('rw-fmt', o.format, [['html', 'HTML report'], ['rtf', 'RTF report']])}</fieldset>
      <fieldset><legend>Report Directory</legend><label>Select directory for report <input id="rw-dir" value="${esc(o.dir)}" maxlength="1000"></label><button type="button" id="rw-pick">…</button>${o.format === 'rtf' ? `<label>File Name: <input id="rw-fname" data-rwi="fname" value="${esc(o.rtfName || 'Report.RTF')}" maxlength="100"></label>` : ''}</fieldset>
      <fieldset><legend>Wizard Quick Launch</legend><label class="chk"><input type="checkbox" id="rw-ql" ${rw.ql ? 'checked' : ''}> Use saved Quick Launch settings.</label>
        <label>Select Settings File <select id="rw-qsel" ${rw.ql ? '' : 'disabled'}><option value="">None</option>${rwQuick().map(n => `<option ${n === rw.qsel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
        <button type="button" id="rw-quse" ${rw.ql ? '' : 'disabled'}>Use Settings</button> <button type="button" id="rw-qgo" ${rw.ql ? '' : 'disabled'}>Go!</button>
        ${rwRadio('rw-qmode', rw.qmode || 'settings', [['settings', 'Settings Only'], ['both', 'Settings and Objects']])}</fieldset>
      <fieldset><legend>Open the report when it is ready?</legend>${rwRadio('rw-open', o.open ? 'yes' : 'no', [['yes', 'Yes'], ['no', 'No']])}</fieldset>
      ${o.format === 'html' ? `<fieldset><legend>For large models, a faster HTML report can be used.</legend><label class="chk"><input type="checkbox" id="rw-enh" ${o.enhanced ? 'checked' : ''}> Use the faster version.</label></fieldset>` : ''}
      <p class="hint">Archos DataLabs also writes a single-file HTML report and a PDF: Tools &gt; Data Dictionary.</p>`;
  } else if (rw.page === 2) {
    const t = rw.tab;
    b.innerHTML = `<p>Select the objects to include in the report.</p><div class="ee-tabs" role="tablist">${RW_TABS.map(([k, l]) => `<button type="button" role="tab" data-rwtab="${k}" aria-selected="${k === t}" class="${k === t ? 'on' : ''}">${l}</button>`).join('')}</div>
      <div class="rw-cols"><div><div><button type="button" data-rwall="o1">Select All</button> <button type="button" data-rwall="o0">Unselect All</button></div>${rwObjTree(rwObjects()[t])}</div>
      <div><div><button type="button" data-rwall="p1">Select All</button> <button type="button" data-rwall="p0">Unselect All</button></div>${rwPropTree(RP.PROPS[t])}${t === 'security' ? '<p class="hint">Users, roles and schemas have no report pages here yet; the entity security and permissions of this model do.</p>' : ''}</div></div>`; rwSyncParents(b);
  } else if (rw.page === 3 && html) {
    b.innerHTML = `<h4>Select HTML generation options</h4><fieldset><legend>Submodel Image Options</legend><p>The report includes an image of each selected submodel. Select a submodel in the tree to set its own zoom and quality.</p>
        ${rwSubTree('data-rws', o.images.subs)}
        <label>Image Type: <select data-rwi="type">${['gif', 'jpg', 'png'].map(t => `<option value="${t}" ${o.images.type === t ? 'selected' : ''}>${t.toUpperCase()}</option>`).join('')}</select></label>
        <label>Zoom: <input type="range" data-rwi="zoom" min="10" max="400" value="${o.images.zoom}"> ${o.images.zoom}%</label><label>Quality: <input type="range" data-rwi="quality" min="1" max="100" value="${o.images.quality}"> ${o.images.quality}%</label></fieldset>
      <fieldset><legend>Logo and Link Options</legend><label>Image file <input type="file" id="rw-logo" accept="image/png,image/jpeg,image/gif"></label>${o.logo ? `<span class="hint">${esc(o.logo.name)}</span>` : ''}
        <div id="rw-links">${o.links.map((l, i) => `<div data-rwl="${i}" class="rw-link"><input data-lt placeholder="Link text" maxlength="100" value="${esc(l.text)}"><input data-lu placeholder="https://…" maxlength="500" value="${esc(l.url)}"></div>`).join('')}</div><button type="button" id="rw-newlink">New Link</button>
        <label>Report Title <input data-rwi="title" maxlength="200" value="${esc(o.title)}"></label><label>Description <textarea data-rwi="desc" rows="2" maxlength="2000">${esc(o.desc)}</textarea></label></fieldset>
      <fieldset><legend>Report Formatting</legend><b>Object Definition</b>${rwRadio('rw-fdef', o.fmt.def, [['preserve', 'Preserve formatting'], ['wrap', 'Wrap text']])}<b>Object Note Formatting:</b>${rwRadio('rw-fnote', o.fmt.note, [['preserve', 'Preserve formatting'], ['wrap', 'Wrap text']])}</fieldset>
      <fieldset><legend>Explorer Tree:</legend><label class="chk"><input type="checkbox" data-rwi="owner" ${o.ownerInTree ? 'checked' : ''}> Include owner in tree.</label></fieldset>`;
  } else if (rw.page === 3) {
    const ck = (k, l, on) => `<label class="chk"><input type="checkbox" data-rwi="${k}" ${on ? 'checked' : ''}> ${l}</label>`, ro = (n, v) => rwRadio(n, v, [['portrait', 'Portrait'], ['landscape', 'Landscape']]);
    b.innerHTML = `<h4>RTF Report Options</h4><fieldset><legend>Creation Options</legend>${ck('tp', 'Create Title Page', o.titlePage)}${ck('toc', 'Create Table of Contents', o.toc)}${ck('pn', 'Include Page Numbers in Body', o.pageNums)}</fieldset>
      <fieldset><legend>Report Orientation</legend><p>Report Text: ${ro('rw-ot', o.orient)}</p><p>Images: ${ro('rw-oi', o.imgOrient)}</p></fieldset>
      <fieldset><legend>Page Break Options</legend><p>Select where to insert page breaks.</p><p><button type="button" data-rwbrk="1">Select All</button> <button type="button" data-rwbrk="0">Deselect All</button></p>${RP.SECTIONS.map(([k, l]) => `<label class="chk"><input type="checkbox" data-rwb="${k}" ${o.breaks.includes(k) ? 'checked' : ''}> ${esc(l)}</label>`).join('')}</fieldset>
      <fieldset><legend>Submodel Image Options</legend><p>Select the submodels to include as images.</p>${rwSubTree('data-rws', o.rtfSubs)}<p>Clear the box below to give each image more room on its page.</p>${ck('it', 'Include Image Page Titles', o.imgTitles)}</fieldset>`;
  } else {
    const i = o.info, f = (k, l, ro) => `<label>${l} <input data-rwf="${k}" value="${esc(i[k] || '')}" maxlength="200" ${ro ? 'readonly' : ''}></label>`, today = RP.mdy();
    b.innerHTML = `<h4>Project details for the report.</h4><fieldset><legend>Project Information</legend>${f('project', 'Project:')}${f('author', 'Author:')}${f('company', 'Company:')}${f('copyright', 'Copyright:')}${f('version', 'Version:')}
      <label>Modified: <input value="${today}" readonly></label><label>Created: <input value="${today}" readonly></label></fieldset>
      <h4>Save Quick Launch Settings</h4><fieldset><legend>Wizard Quick Launch Options</legend><label class="chk"><input type="checkbox" id="rw-ql4" ${rw.ql ? 'checked' : ''}> Use saved Quick Launch settings.</label><p>Save these settings as a Quick Launch?</p><label>Name <input data-rwf="qname" value="${esc(rw.qname)}" maxlength="80"></label>
        <button type="button" id="rw-qsave">Save As ...</button><p>Rename or delete the selected Quick Launch.</p> <select id="rw-qsel4"><option value="">None</option>${rwQuick().map(n => `<option>${esc(n)}</option>`).join('')}</select> <button type="button" id="rw-qren">Rename</button> <button type="button" id="rw-qdel">Delete</button></fieldset>`;
  }
}
// ---- Quick Launch: named option sets saved with the model
const rwStore = () => ({ format: rw.o.format, open: rw.o.open, enhanced: rw.o.enhanced, props: rw.o.props, objs: rw.o.objs, info: rw.o.info, titlePage: rw.o.titlePage, breaks: rw.o.breaks, images: rw.o.images, links: rw.o.links, title: rw.o.title, desc: rw.o.desc, fmt: rw.o.fmt, ownerInTree: rw.o.ownerInTree, toc: rw.o.toc, pageNums: rw.o.pageNums, orient: rw.o.orient, imgOrient: rw.o.imgOrient, rtfSubs: rw.o.rtfSubs, imgTitles: rw.o.imgTitles, rtfName: rw.o.rtfName });
function rwUse(name, withObjs) {
  const s = (M.rpo || {})[name]; if (!s) return false; const d = RP.reportDefaults(M), keep = rw.o.objs, dir = rw.o.dir;
  rw.o = { ...d, ...JSON.parse(JSON.stringify(s)), dir, objs: withObjs ? s.objs : keep, logo: null };
  rw.o.info = { ...rw.o.info, modified: RP.mdy(), created: RP.mdy() }; // (the settings carry the day they were saved)
  if (!['html', 'rtf'].includes(rw.o.format)) rw.o.format = 'html'; return true;
}
function rwQuickSave(del, ren) {
  const name = rw.qname, sel4 = $('rw-qsel4').value, rpo = { ...(M.rpo || {}) };
  if (del || ren) { if (!sel4) return ($('rw-err').textContent = 'Choose a saved setting first.'); if (del) delete rpo[sel4]; else { if (!name) return ($('rw-err').textContent = 'Type the new name first.'); rpo[name] = rpo[sel4]; delete rpo[sel4]; } }
  else { if (!name) return ($('rw-err').textContent = 'Type a name first.'); rpo[name] = rwStore(); }
  if (Object.keys(rpo).length > 50) return ($('rw-err').textContent = 'At most 50 saved settings.');
  if (Object.keys(rpo).length) M.rpo = rpo; else delete M.rpo; commit('rpo'); rwRender();
}
// ---- generate
function rwRaster(svg, o, type = o.images.type) { // an <svg> -> GIF, JPG or PNG bytes (base64), at the chosen zoom and quality
  const vb = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg); if (!vb) return Promise.reject(new Error('The diagram could not be measured.'));
  const w = Math.ceil(+vb[1] * o.images.zoom / 100 * 2), h = Math.ceil(+vb[2] * o.images.zoom / 100 * 2); if (w * h > 120e6 || (type === 'gif' && (w > 65535 || h > 65535))) return Promise.reject(new Error('A diagram is too large for an image at this zoom.'));
  const img = new Image();
  return new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('A diagram could not be drawn as an image.')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg.replace('<svg ', `<svg width="${w}" height="${h}" `).replace(/ width="[\d.]+" height="[\d.]+" style/, ' style')); })
    .then(() => { const cv = document.createElement('canvas'); cv.width = w; cv.height = h; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(img, 0, 0, w, h);
      if (type === 'gif') { const gif = RP.encodeGif(w, h, g.getImageData(0, 0, w, h).data); let bin = ''; for (let i = 0; i < gif.length; i += 8192) bin += String.fromCharCode(...gif.subarray(i, i + 8192)); return btoa(bin); }
      return cv.toDataURL(type === 'png' ? 'image/png' : 'image/jpeg', o.images.quality / 100).split(',')[1]; });
}
const rwSvg = key => { const ph = key === 'pmain' ? true : key === 'main' ? false : phys(), MM = ph ? activeView(rwRoot()) : rwRoot(), dg = key === 'main' || key === 'pmain' ? null : (MM.diagrams || []).find(d => d.id === key); return key !== 'main' && key !== 'pmain' && !dg ? null : DG.standalone({ M: MM, dg, phys: ph, target: tgt(), lines: M.lines, notation: M.notation }); }; // (the physical diagrams draw the physical model: an independent one has its own tables)
const rtfFile = o => (/^[\w][\w.-]{0,95}\.rtf$/i.test(o.rtfName || '') ? o.rtfName : 'Report.RTF'); // File Name: (default Report.RTF)
// Yes / No dialogs: resolves true on Yes, false on No or Esc.
let rwAnswer = null;
const rwYesNo = d => new Promise(done => { rwAnswer = v => { rwAnswer = null; d.close(); done(v); }; d.addEventListener('close', () => rwAnswer && rwAnswer(false), { once: true }); d.showModal(); });
// The folder questions. `rw.sure` remembers a folder already confirmed as overwritable on page 1, so Finish does not ask again. -> true to go on
const rwAbs = d => /^(\/|[A-Za-z]:[\\/]|\\\\)/.test(d);
async function rwDirOk(dir, atFinish) {
  const s = await api.reportWrite({ dir, probe: true }); if (!s || s.error) return true; // (the write reports a problem with the folder itself)
  if (!s.exists) return !atFinish || rwYesNo($('rw-create'));
  if (rw.sure === dir) return true;
  $('rw-overwrite-dir').textContent = dir; if (!(await rwYesNo($('rw-overwrite')))) return false; rw.sure = dir; return true;
}
async function rwGenerate() {
  rwTake(); const o = rw.o; $('rw-err').textContent = '';
  if (!o.dir || !rwAbs(o.dir)) { rw.page = 1; rwRender(); return ($('rw-err').textContent = 'Type or choose a full directory path for the report.'); }
  if (!(await rwDirOk(o.dir, true))) return;
  let files, log = ['Gathering data for selected objects...', 'Loading diagram data ...', o.info.project, `Report type: ${o.format.toUpperCase()}`, `Directory: ${o.dir}`];
  try {
    if (o.format === 'rtf') {
      const rtfImages = {}; for (const key of o.rtfSubs) { const svg = rwSvg(key); if (svg) { rtfImages[key] = await rwRaster(svg, o, 'png'); log.push('Image: ' + key); } }
      files = [{ path: rtfFile(o), text: RP.buildRtf(rwRoot(), { ...o, rtfImages }) }];
    }
    else {
      const imageFiles = [], bin = [];
      for (const id of o.images.subs) {
        const svg = rwSvg(id); if (!svg) continue; const dg = (rwRoot().diagrams || []).find(d => d.id === id);
        const name = `${id === 'main' ? 'Diagram_main' : id === 'pmain' ? 'Diagram_physical' : 'Submodel_' + id.replace(/[^\w-]/g, '_')}.${o.images.type}`;
        bin.push({ path: 'Images/' + name, b64: await rwRaster(svg, o) }); imageFiles.push({ id, name, label: dg ? dg.n : id === 'pmain' ? RP.physName(M) : M.name || 'Main Model' }); log.push('Image: ' + name);
      }
      if (o.logo) bin.push({ path: 'Images/' + o.logo.name, b64: o.logo.b64 });
      files = [...RP.buildSite(rwRoot(), { ...o, imageFiles }), ...bin];
    }
  } catch (e) { return ($('rw-err').textContent = e.message); }
  const r = await api.reportWrite({ dir: o.dir, files, overwrite: true, open: o.open ? (o.format === 'rtf' ? files[0].path : 'index.htm') : '' }); // the folder questions were asked above
  if (r && r.error) return ($('rw-err').textContent = r.error);
  log.push(...[`Wrote ${r.count} file(s).`, o.open ? 'Opened the report.' : 'Done.']); rw.log = log; rwRender(); toast(`Report written to ${o.dir}`, true);
}
document.body.insertAdjacentHTML('beforeend', '<dialog id="rw-create"><h3>Generate Reports</h3><p>This folder does not exist. Create it?</p><menu><button type="button" id="rw-create-yes" autofocus>Yes</button><button type="button" id="rw-create-no">No</button></menu></dialog>');
$('rw-yes').addEventListener('click', () => rwAnswer && rwAnswer(true));
$('rw-no').addEventListener('click', () => rwAnswer && rwAnswer(false));
$('rw-create-yes').addEventListener('click', () => rwAnswer && rwAnswer(true));
$('rw-create-no').addEventListener('click', () => rwAnswer && rwAnswer(false));
$('rw-cancel').addEventListener('click', () => $('rw').close());
$('rw-close').addEventListener('click', () => $('rw').close());
// the progress window's Save to File.. (a text file in a folder you pick) and Print... (the log, through the system print dialog)
$('rw-save').addEventListener('click', async () => { const r = await api.reportPickDir(); if (!r || !r.dir) return; const w = await api.reportWrite({ dir: r.dir, files: [{ path: 'Report_Log.txt', text: rw.log.join('\n') + '\n' }], overwrite: true, open: '' }); toast(w && w.error ? w.error : `Log saved to ${r.dir}`, !(w && w.error)); });
function printText(text) { const pre = document.createElement('pre'); pre.id = 'printsheet'; pre.textContent = text; document.body.append(pre); document.body.classList.add('printing'); try { window.print(); } finally { document.body.classList.remove('printing'); pre.remove(); } } // a log, through the system print dialog (also the SQL Generation window)
$('rw-print').addEventListener('click', () => printText(rw.log.join('\n')));
$('rw-help').addEventListener('click', () => CMDS.helpArticle('reports'));
$('rw-back').addEventListener('click', () => { rwTake(); rw.page--; rwRender(); });
$('rw-next').addEventListener('click', async () => { rwTake(); if (rw.page === 1 && rwAbs(rw.o.dir) && !(await rwDirOk(rw.o.dir, false))) return; rw.page++; rwRender(); });
$('rw-finish').addEventListener('click', () => rwGenerate());
$('rw-body').addEventListener('click', async ev => {
  const t = ev.target, b = $('rw-body');
  if (t.dataset.rwtab) { rwTake(); rw.tab = t.dataset.rwtab; rwRender(); return; }
  if (t.dataset.rwall) { b.querySelectorAll(t.dataset.rwall[0] === 'o' ? '[data-rwo]' : '[data-rwp],[data-rwg]').forEach(i => { i.checked = t.dataset.rwall[1] === '1'; i.indeterminate = false; }); return; }
  if (t.dataset.rwsub) { b.querySelectorAll('[data-rws]').forEach(i => (i.checked = t.dataset.rwsub === '1')); return; }
  if (t.dataset.rwbrk) { b.querySelectorAll('[data-rwb]').forEach(i => (i.checked = t.dataset.rwbrk === '1')); return; }
  if (t.id === 'rw-pick') { const r = await api.reportPickDir(); if (r && r.dir) $('rw-dir').value = r.dir; return; }
  if (t.id === 'rw-newlink') { rwTake(); rw.o.links.push({ text: '', url: '' }); rwRender(); return; }
  if (t.id === 'rw-ql' || t.id === 'rw-ql4') { rw.ql = t.checked; rwTake(); rwRender(); return; } // (one box on pages 1 and 4)
  if (t.id === 'rw-quse' || t.id === 'rw-qgo') { rw.qsel = $('rw-qsel').value; rw.qmode = b.querySelector('[name=rw-qmode]:checked').value; rwTake(); if (!rwUse(rw.qsel, rw.qmode === 'both')) return ($('rw-err').textContent = 'Choose a settings file first.'); if (t.id === 'rw-qgo') return rwGenerate(); rwRender(); return; }
  if (t.id === 'rw-qsave') { rwTake(); return rwQuickSave(); } if (t.id === 'rw-qren') { rwTake(); return rwQuickSave(false, true); } if (t.id === 'rw-qdel') { rwTake(); return rwQuickSave(true); }
  if (t.dataset.rwg) t.closest('li').querySelectorAll('[data-rwp]').forEach(i => (i.checked = t.checked)); // a group box ticks what is under it
  if (t.dataset.rwo) { t.indeterminate = false; t.closest('li').querySelectorAll('[data-rwo]').forEach(i => { i.checked = t.checked; i.indeterminate = false; }); rwSyncParents(b); }
});
$('rw-body').addEventListener('input', ev => { const t = ev.target; if (t.dataset.rwi === 'zoom' || t.dataset.rwi === 'quality') t.nextSibling.textContent = ` ${t.value}%`; });
$('rw-body').addEventListener('change', ev => { if (ev.target.name === 'rw-fmt') { rwTake(); rwRender(); return; } // File Name: is for RTF only
  // the logo: read as base64 here, written by the main process into Images/
  const t = ev.target; if (t.id !== 'rw-logo' || !t.files[0]) return;
  const f = t.files[0], ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }[f.type]; if (!ext || f.size > 1e6) { t.value = ''; return ($('rw-err').textContent = 'The logo must be a PNG, JPG or GIF up to 1 MB.'); }
  const rd = new FileReader(); rd.onload = () => { rw.o.logo = { name: 'logo.' + ext, b64: String(rd.result).split(',')[1] }; rwTake(); rwRender(); }; rd.readAsDataURL(f);
});
CMDS.reports = () => { const pre = [...new Set([...multi, ...(sel && ent(M, sel) ? [sel] : [])])].filter(id => ent(M, id)); rwOpen(pre); };
