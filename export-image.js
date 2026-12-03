// Export Image dialog (Exchange > Export Image, Exchange > Export > Diagram Image): Type, File, Image Quality 0-100
// (90), Image Content (Visible Window Only, Selected Objects Only), Size (Current Zoom Level, Actual Size, Fit in Window, Custom with Width, Height, Preserve Aspect Ratio); OK, Cancel, Help.
// Types: GIF, JPEG (default), PNG, Windows Bitmap (Enhanced Metafile is not built), and SVG (vector, kept from before). GIF is report.js's encoder, BMP is imagecodec.js, PNG and JPEG are the canvas.
// What each Size choice measures (here: Actual Size = 1:1, Current Zoom = the on-screen scale, Fit = as large as fits the window), Image Quality applies to JPEG only,
// the file is chosen in the save dialog after OK (the page never supplies a path), Selected Objects Only applies to entities and views at the logical and physical levels.
// Not built, by decision: Enhanced Metafile (*.emf), a Windows-only format that cannot be checked here; SVG is the vector type.
const EI_TYPES = [['gif', 'GIF Image (*.gif)'], ['jpg', 'JPEG Image (*.jpg)'], ['png', 'PNG Image (*.png)'], ['bmp', 'Windows Bitmap (*.bmp)'], ['svg', 'SVG Drawing (*.svg)']]; // alphabetical (JPEG is the default, still); no Enhanced Metafile (decided)
const EI_MAX_B64 = 85e6; // the main process refuses more than 90 MB of text
let ei = null; // {type, quality, visible, selected, mode, w, h, aspect}
const eiIds = () => (concept() ? [] : [...new Set([...multi, ...(sel ? [sel] : [])])].filter(id => ent(M, id) || viewOf(id)));
function eiOpen(type) {
  eiEnsure(); const c = ctx(), b = DG.bounds(c); if (!b) return toast('The diagram is empty.');
  ei = { type: type || 'jpg', quality: 90, visible: false, selected: false, mode: 'actual', w: Math.round(b.x1 - b.x0 + 48), h: Math.round(b.y1 - b.y0 + 48), aspect: true, ids: eiIds() };
  eiRender(); $('ei').showModal();
}
const eiName = () => `${(M.name || (cur ? base(cur).replace(/\.[^.]+$/, '') : '') || 'Untitled').replace(/[^\w.-]+/g, '_')}.${ei.type}`; // the model's name is the default (m1.jpg for m1.model); an unsaved model is Untitled everywhere
function eiRender() {
  const e = ei, jpg = e.type === 'jpg', cu = e.mode === 'custom';
  $('ei').querySelector('.g4-body').innerHTML = `<fieldset><legend>Image</legend><label>Type <select data-ei="type">${EI_TYPES.map(([v, l]) => `<option value="${v}" ${e.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label>File <input readonly value="${esc(eiName())}" aria-label="File" title="You choose the folder when you click OK"></label>
    <div class="g4-row"><label>Image Quality (0-100) <input type="number" min="0" max="100" data-ei="quality" value="${e.quality}" style="width:5em" ${jpg ? '' : 'disabled'}></label><input type="range" min="0" max="100" data-ei="qr" value="${e.quality}" aria-label="Image quality" ${jpg ? '' : 'disabled'}></div></fieldset>
    <fieldset><legend>Image Content</legend><div class="g4-row"><label><input type="checkbox" data-ei="visible" ${e.visible ? 'checked' : ''}> Visible Window Only</label>
    <label><input type="checkbox" data-ei="selected" ${e.selected && e.ids.length ? 'checked' : ''} ${e.ids.length ? '' : 'disabled'}> Selected Objects Only</label></div></fieldset>
    <fieldset><legend>Size</legend><div class="g4-row"><div>${[['zoom', 'Current Zoom Level'], ['actual', 'Actual Size'], ['fit', 'Fit in Window'], ['custom', 'Custom']].map(([v, l]) => `<label class="chk"><input type="radio" name="ei-mode" value="${v}" ${e.mode === v ? 'checked' : ''}> ${l}</label>`).join('')}</div>
    <div><label class="chk"><input type="checkbox" data-ei="aspect" ${e.aspect ? 'checked' : ''} ${cu ? '' : 'disabled'}> Preserve Aspect Ratio</label>
    <label>Width <input type="number" min="1" data-ei="w" value="${e.w}" ${cu ? '' : 'disabled'}></label><label>Height <input type="number" min="1" data-ei="h" value="${e.h}" ${cu ? '' : 'disabled'}></label></div></div></fieldset>`;
}
// The diagram (or what the choices select) as an <svg> of the given size: viewBox = the part of the diagram shown.
function eiSvg() {
  let c = { ...ctx(), sel: null, pend: null, locks: null };
  if (ei.selected && ei.ids.length) { const ids = new Set(ei.ids); c = { ...c, M: { ...c.M, e: c.M.e.filter(e => ids.has(e.id)), r: c.M.r.filter(r => ids.has(r.p) && ids.has(r.c)), views: (c.M.views || []).filter(v => ids.has(v.id)) } }; }
  const b = DG.bounds(c); if (!b) throw new Error('There is nothing to export.');
  const pad = 24, r = ei.visible ? { x: -V.tx / V.s, y: -V.ty / V.s, w: cv.clientWidth / V.s, h: cv.clientHeight / V.s } : { x: b.x0 - pad, y: b.y0 - pad, w: b.x1 - b.x0 + 2 * pad, h: b.y1 - b.y0 + 2 * pad };
  const z = IMG.size(r, ei.mode, { z: V.s, W: cv.clientWidth, H: cv.clientHeight, w: ei.w, h: ei.h, aspect: ei.aspect });
  return { size: z, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${r.x} ${r.y} ${r.w} ${r.h}" width="${z.w}" height="${z.h}"><style>${DG.SVG_CSS}${DG.fontCss(c.M.fonts)}</style>${DG.DEFS}${DG.render(c)}</svg>` };
}
async function eiRun() {
  const { size: z, svg } = eiSvg(), t = ei.type;
  if (t === 'svg') return { kind: 'svg', data: svg };
  if (z.w * z.h > 120e6 || (t === 'gif' && (z.w > 65535 || z.h > 65535))) throw new Error('The picture is too large for this image type. Choose a smaller size or SVG.');
  if (t === 'bmp' && ((z.w * 3 + 3) & ~3) * z.h * 4 / 3 > EI_MAX_B64) throw new Error('The picture is too large for a bitmap file. Choose a smaller size.');
  const img = new Image();
  await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('The diagram could not be drawn as an image.')); img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); });
  const cv2 = document.createElement('canvas'); cv2.width = z.w; cv2.height = z.h; const g = cv2.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, z.w, z.h); g.drawImage(img, 0, 0, z.w, z.h);
  let data;
  if (t === 'png' || t === 'jpg') data = cv2.toDataURL(t === 'png' ? 'image/png' : 'image/jpeg', ei.quality / 100).split(',')[1];
  else { const bytes = t === 'gif' ? RP.encodeGif(z.w, z.h, g.getImageData(0, 0, z.w, z.h).data) : IMG.encodeBmp(z.w, z.h, g.getImageData(0, 0, z.w, z.h).data); let bin = ''; for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192)); data = btoa(bin); }
  if (data.length > EI_MAX_B64) throw new Error('The picture is too large to save. Choose a smaller size.');
  return { kind: t, data };
}
function eiTake() { // read the dialog back into the state
  const b = $('ei').querySelector('.g4-body'), v = k => b.querySelector(`[data-ei="${k}"]`), m = b.querySelector('[name="ei-mode"]:checked');
  ei.type = v('type').value; ei.visible = v('visible').checked; ei.selected = v('selected').checked; if (m) ei.mode = m.value; ei.aspect = v('aspect').checked;
  const q = Number(v('quality').value); ei.quality = Number.isFinite(q) ? Math.min(100, Math.max(0, Math.round(q))) : 90; ei.w = v('w').value; ei.h = v('h').value;
}
function eiEnsure() {
  if ($('ei')) return;
  const d = g4Dialog('ei', 'Save As Image'); d.classList.remove('wide'); d.querySelector('menu').innerHTML = '<button type="button" id="ei-ok">OK</button><button type="button" id="ei-cancel">Cancel</button><button type="button" id="ei-help">Help</button>';
  d.addEventListener('change', ev => { // only a change of type, size choice or aspect redraws the dialog: typing in the other boxes must keep the focus
    const t = ev.target, k = t.dataset.ei; if (!ei || !t.closest('.g4-body')) return;
    eiTake();
    if (ei.mode === 'custom' && ei.aspect && (k === 'w' || k === 'h' || k === 'aspect' || t.name === 'ei-mode')) {
      const b = DG.bounds(ctx()); if (b) { const ar = (b.y1 - b.y0 + 48) / (b.x1 - b.x0 + 48); if (k === 'h') ei.w = Math.max(1, Math.round(ei.h / ar)); else ei.h = Math.max(1, Math.round(ei.w * ar)); }
      d.querySelector('[data-ei=w]').value = ei.w; d.querySelector('[data-ei=h]').value = ei.h;
    }
    if (k === 'type' || k === 'aspect' || t.name === 'ei-mode') eiRender();
  });
  d.addEventListener('input', ev => { const k = ev.target.dataset.ei; if (k === 'qr') d.querySelector('[data-ei=quality]').value = ev.target.value; else if (k === 'quality') d.querySelector('[data-ei=qr]').value = ev.target.value; });
  $('ei-cancel').addEventListener('click', () => d.close()); $('ei-help').addEventListener('click', () => openHelp('reports'));
  $('ei-ok').addEventListener('click', async () => {
    eiTake(); const err = d.querySelector('p.chk-error'); err.textContent = '';
    let img; try { img = await eiRun(); } catch (e) { err.textContent = e.message; return; }
    const r = await api.saveImage({ ...img, name: eiName() }); // the save dialog opens on the same name
    if (r && r.error) err.textContent = r.error; else if (r) { d.close(); toast(`Saved ${base(r.path)}.`, true); }
  });
}
