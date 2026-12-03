// Diagram objects on the page: the Insert tools, dragging and resizing, the editors (Edit Shape, Line, Title Block, Text Block, Business Data Object), their menus and the
// Explorer sections. A page script loaded after objects.js: it shares app.js's globals (M, sel, mode, commit, draw, panel, ctx, DG ...). The drawing itself is diagram-objects.js.
// Every user-visible label of this feature is in TXT (or DOB.LABEL) so a rename pass touches one place.
const DOBUI = (() => {
  const BDO = 'Entity Group'; // our name for it in one place (the later rename pass: Entity Group)
  const TXT = {
    insertShape: 'Click the diagram to place the shape. Esc or Select stops.', insertNote: 'Click the diagram to place the note. Esc or Select stops.', insertTitle: 'Click the diagram to place the title block. Esc or Select stops.',
    insertText: 'Drag a rectangle on the diagram, then type the text. Esc or Select stops.', insertLine: 'Click the object the line starts at, then the object it ends at. Esc or Select stops.', insertUser: 'Click the diagram to place a database user. Esc or Select stops.',
    insertRole: 'Click the diagram to place a database role. Esc or Select stops.', insertBdo: `Click the diagram to place a ${BDO}. Esc or Select stops.`, conceptual: 'Switch to the logical or physical model to draw these objects.',
    shapeTitle: 'Shape Editor', lineTitle: 'Line Editor', titleTitle: 'Title Block', fontsTitle: 'Change Fonts', bdoTitle: `${BDO} Editor`, contTitle: 'Containment',
  };
  const L = DOB.LABEL, HALIGN = [['l', 'Left'], ['c', 'Center'], ['r', 'Right']], VALIGN = [['t', 'Top'], ['m', 'Middle'], ['b', 'Bottom']];
  let tool = null, dragState = null, lastPress = { id: null, t: 0, x: 0, y: 0 }, raf = 0;
  const clone = o => JSON.parse(JSON.stringify(o));
  const api = () => DG.objApi(ctx());
  const objOf = id => (M.draw || []).find(o => o.id === id), bdoById = id => (M.bdo || []).find(b => b.id === id);
  const owns = id => !!id && (!!objOf(id) || !!bdoById(id));
  const here = () => DOB.scopeOf(ctx());
  const boxOf = id => { const o = objOf(id); if (!o) return DG.boxById(ctx(), id); const c = ctx(), a = api(); return o.k === 'line' ? null : o.k === 'user' || o.k === 'role' ? DOB.principalBox(c, o, a.textW) : DOB.boxOfObj(o, a.textW); };
  const today = () => new Date().toISOString().slice(0, 10);
  const mkDialog = id => { let d = $(id); if (!d) { d = document.createElement('dialog'); d.id = id; d.className = 'wide dob-dlg'; document.body.appendChild(d); } return d; };
  const HELP_TITLES = [TXT.shapeTitle, TXT.lineTitle, TXT.titleTitle]; // the Shape, Line and Title Block editors have a Help button
  const frame = (title, tabs, tab, body, extra = '') => `<h3>${esc(title)}</h3>${extra}${tabs ? `<div class="ee-tabs" role="tablist">${tabs.map(([k, t]) => `<button type="button" role="tab" data-tab="${k}" class="${k === tab ? 'on' : ''}" aria-selected="${k === tab}">${esc(t)}</button>`).join('')}</div>` : ''}<div class="dob-body">${body}</div><p class="err dob-err" role="alert"></p><menu><button type="button" data-act="ok">OK</button><button type="button" data-act="cancel">Cancel</button>${HELP_TITLES.includes(title) ? '<button type="button" data-act="help">Help</button>' : ''}</menu>`;
  const fail = (d, m) => { d.querySelector('.dob-err').textContent = m; return false; };
  // one step: apply `fn` to a copy-on-failure model, keep it only if the whole model still validates
  function applyEdit(d, fn, key) {
    const before = snap(); try { fn(); } catch (e) { restoreM(before); return fail(d, e.message); }
    const bad = validate(M); if (bad) { restoreM(before); return fail(d, bad); }
    commit(key); panel(); draw(); d.close(); return true;
  }
  const colorField = (k, v, d, label) => `<label>${esc(label)}<input type="color" data-f="${k}" value="${/^#[0-9a-fA-F]{6}$/.test(v || '') ? v : d}"></label>`;
  function fontForm(k, f) { // Set Font: family, style, size, strikeout, underline
    f = f || {};
    return `<details class="dob-font"><summary>Set Font</summary><div class="two"><div><label>Font<input data-ft="${k}.f" list="cf-fam" maxlength="64" value="${esc(f.f || '')}" placeholder="the diagram's own font"></label></div>
      <div><label>Font Style<select data-ft="${k}.st">${['Regular', 'Italic', 'Bold', 'Bold Italic'].map(x => `<option ${cfStyle(f) === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div></div>
      <div class="two"><div><label>Size<input data-ft="${k}.s" type="number" min="6" max="72" step="1" value="${f.s || ''}" placeholder="default"></label></div><div class="flags"><label class="chk"><input type="checkbox" data-ft="${k}.x" ${f.x ? 'checked' : ''}> Strikeout</label><label class="chk"><input type="checkbox" data-ft="${k}.u" ${f.u ? 'checked' : ''}> Underline</label></div></div></details>`;
  }
  function fontInput(D, t) { // data-ft="nf.s" -> D.nf = {f, s, b, i, u, x}
    const [k, p] = t.dataset.ft.split('.'), f = D[k] ? { ...D[k] } : {};
    if (p === 'f') { if (t.value) f.f = t.value; else delete f.f; }
    else if (p === 's') { if (t.value !== '') f.s = Math.round(+t.value); else delete f.s; }
    else if (p === 'st') { f.b = /Bold/.test(t.value); f.i = /Italic/.test(t.value); if (!f.b) delete f.b; if (!f.i) delete f.i; }
    else if (t.checked) f[p] = true; else delete f[p];
    if (Object.keys(f).length) D[k] = f; else delete D[k];
  }
  const listFam = () => (document.getElementById('cf-fam') ? '' : `<datalist id="cf-fam">${CF_FAMILIES.map(x => `<option value="${esc(x)}">`).join('')}</datalist>`);

  // ======================================================= Insert tools
  function arm(kind, st) {
    if (concept()) return toast(TXT.conceptual);
    mode = 'draw'; pend = null; tool = { kind, st }; hint();
  }
  const hintText = () => (!tool ? '' : tool.kind === 'shape' ? (tool.st === 'note' ? TXT.insertNote : TXT.insertShape) : { title: TXT.insertTitle, text: TXT.insertText, line: TXT.insertLine, user: TXT.insertUser, role: TXT.insertRole, bdo: TXT.insertBdo }[tool.kind]);
  function hintNow() { cv.style.cursor = 'crosshair'; $('hint').textContent = hintText(); }
  const shapesMenu = () => [...L.shapes.map(([st, label]) => ({ label, run: () => arm('shape', st), disabled: () => concept() })), { label: L.line, run: () => arm('line'), disabled: () => concept() }, { label: L.title, run: () => arm('title'), disabled: () => concept() }, { label: 'Text Box', run: () => arm('text'), disabled: () => concept() }]; // (the Shapes menu says Text Box, the canvas menu Insert Text Block)
  const objectsMenu = () => [{ label: L.bdo, run: () => arm('bdo'), disabled: () => concept() }, { label: 'Entity', run: () => CMDS.addE() }, { label: 'View', run: () => CMDS.addV() }, { label: L.user, run: () => arm('user'), disabled: () => concept() }, { label: L.role, run: () => arm('role'), disabled: () => concept() }];
  // the right-click menu of the empty diagram: the same objects, placed at once where the menu opened
  const canvasItems = ev => [{ sep: 1 }, { label: 'Insert Text Block', run: () => dropAt('text', ev) }, { label: 'Insert Title Block', run: () => dropAt('title', ev) }, { label: 'Insert User', run: () => dropAt('user', ev) }, { label: 'Insert Role', run: () => dropAt('role', ev) },
    { label: 'Insert Shape', sub: L.shapes.map(([st, label]) => ({ label, run: () => dropAt('shape', ev, st) })) }].map(i => (i.sep ? i : { ...i, disabled: () => concept() }));
  function dropAt(kind, ev, st) { if (concept()) return; const p = world(ev); place(kind, st, { x: snapv(p.x), y: snapv(p.y) }); }
  function place(kind, st, at) {
    if (kind === 'user' || kind === 'role') return openPrincipal(kind); // a wizard, and nothing is drawn; the Explorer lists Users and Roles
    const sc = here(); let o;
    if (kind === 'shape') o = DOB.addShape(M, st, at, sc); else if (kind === 'title') o = DOB.addTitle(M, at, sc);
    else if (kind === 'bdo') { const b = DOB.bdoAdd(M, at); sel = b.id; multi.clear(); commit('bdoadd'); panel(); setTimeout(() => inlineBdo(b.id), 0); return b; }
    else if (kind === 'text') { o = DOB.addText(M, at, { w: at.w || DOB.TEXT_W, h: at.h || DOB.TEXT_H }, '', sc); sel = o.id; multi.clear(); draw(); setTimeout(() => inlineText(o.id, true), 0); return o; }
    sel = o.id; multi.clear(); commit('doadd'); panel(); return o;
  }

  // ======================================================= pointer handling (before app.js: it never sees these presses)
  function down(ev, i) {
    if (ev.button !== 0 || concept()) return false;
    const g = ev.target.closest('[data-do],[data-bdo]'), id = g && (g.dataset.do || g.dataset.bdo), h = ev.target.dataset && ev.target.dataset.h;
    if (mode === 'draw' && tool) {
      focusPane(i); const p = world(ev), at = { x: snapv(p.x), y: snapv(p.y) };
      if (tool.kind === 'line') {
        const tg = ev.target.closest('[data-e],[data-v],[data-do]'), tid = tg && (tg.dataset.e || tg.dataset.v || tg.dataset.do); if (!tid || (tg.dataset.dk === 'line')) return true;
        if (!pend) { pend = tid; draw(); } else if (pend !== tid) { const o = DOB.addLine(M, pend, tid, here()); pend = null; if (o) { sel = o.id; commit('doline'); panel(); } } // the tool stays armed
        return true;
      }
      if (tool.kind === 'text') { dragState = { type: 'rect', x0: p.x, y0: p.y, sx: ev.clientX, sy: ev.clientY, moved: false }; return true; }
      place(tool.kind, tool.st, at); return true;
    }
    if (mode || !g) return false; // another tool, or the empty diagram: app.js
    focusPane(i); multi.clear(); sel = id; panel(); draw();
    const now = performance.now(), dbl = lastPress.id === id && now - lastPress.t < 400 && Math.hypot(ev.clientX - lastPress.x, ev.clientY - lastPress.y) < 6; lastPress = { id, t: now, x: ev.clientX, y: ev.clientY };
    if (dbl) { lastPress = { id: null, t: 0 }; edit(id); return true; }
    const o = objOf(id), p = world(ev);
    if (h && o && (o.k === 'shape' || o.k === 'text')) { const b = boxOf(id); dragState = { type: 'size', id, h, b: { ...b }, p0: p, moved: false, w0: o.w, h0: o.h }; return true; }
    if (o && o.k === 'line') return true;
    const b = bdoById(id), at = b ? DOB.bdoBox(ctx(), b, api()) : boxOf(id);
    if (!at) return true;
    const members = b ? b.ents.filter(e => DG.boxById(ctx(), e)) : o && o.k === 'shape' && o.cont ? DOB.insideIds(ctx(), o, api()) : []; // dragging a container, or a shape with Containment on, takes what is inside it along
    dragState = { type: 'move', id, p0: p, o0: b ? { x: num(b.x, at.x), y: num(b.y, at.y) } : { x: o.x, y: o.y }, members: members.map(m => { const e = ent(M, m) || viewOf(m), q = P(e); return { q, x: q.x, y: q.y }; }), moved: false };
    return true;
  }
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  function move(ev) {
    if (!dragState) return; const p = world(ev), d = dragState;
    if (d.type === 'rect') { if (!d.moved && Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 4) return; d.moved = true; const r = cv.querySelector('#dob-rect') || (() => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'rect'); e.id = 'dob-rect'; e.setAttribute('class', 'mq'); cv.appendChild(e); return e; })(), a = screen({ clientX: d.sx, clientY: d.sy }), b = screen(ev); r.setAttribute('x', Math.min(a.x, b.x)); r.setAttribute('y', Math.min(a.y, b.y)); r.setAttribute('width', Math.abs(a.x - b.x)); r.setAttribute('height', Math.abs(a.y - b.y)); return; }
    const o = objOf(d.id), b = bdoById(d.id);
    if (d.type === 'move') {
      if (!d.moved && Math.hypot((p.x - d.p0.x) * V.s, (p.y - d.p0.y) * V.s) < 3) return; d.moved = true;
      const dx = snapv(d.o0.x + p.x - d.p0.x) - d.o0.x, dy = snapv(d.o0.y + p.y - d.p0.y) - d.o0.y;
      if (o) { o.x = d.o0.x + dx; o.y = d.o0.y + dy; } else if (b && !b.ents.some(e => DG.boxById(ctx(), e))) { b.x = d.o0.x + dx; b.y = d.o0.y + dy; }
      for (const m of d.members) { m.q.x = m.x + dx; m.q.y = m.y + dy; }
    } else if (d.type === 'size' && o) {
      d.moved = true; let { x, y, w, h } = d.b; const k = d.h, dx = p.x - d.p0.x, dy = p.y - d.p0.y;
      if (k.includes('e')) w = d.b.w + dx; if (k.includes('s')) h = d.b.h + dy; if (k.includes('w')) { w = d.b.w - dx; x = d.b.x + dx; } if (k.includes('n')) { h = d.b.h - dy; y = d.b.y + dy; }
      if (w < 10) { if (k.includes('w')) x = d.b.x + d.b.w - 10; w = 10; } if (h < 10) { if (k.includes('n')) y = d.b.y + d.b.h - 10; h = 10; }
      o.x = snapv(x); o.y = snapv(y); o.w = Math.round(w); o.h = Math.round(h);
    }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); });
  }
  function up(ev) {
    const d = dragState; if (!d) return; dragState = null;
    if (d.type === 'rect') { const r = cv.querySelector('#dob-rect'); if (r) r.remove(); const p = world(ev), x = Math.min(d.x0, p.x), y = Math.min(d.y0, p.y), w = Math.abs(p.x - d.x0), h = Math.abs(p.y - d.y0); place('text', undefined, { x: snapv(x), y: snapv(y), w: d.moved ? w : DOB.TEXT_W, h: d.moved ? h : DOB.TEXT_H }); return; }
    if (d.moved) { lastPress = { id: null, t: 0 }; commit(d.type === 'size' ? 'dosize' : 'domove'); }
  }
  PANES.forEach((p, i) => p.el.addEventListener('pointerdown', ev => { const a = document.activeElement; if (a && a.id === 'inl') a.blur(); /* a name or text being typed is kept first */ if (down(ev, i)) { ev.stopImmediatePropagation(); ev.preventDefault(); } }, true));
  addEventListener('pointermove', move); addEventListener('pointerup', up);

  // ======================================================= inline editors
  function overlay(el, r) { const st = $('stage'), sr = st.getBoundingClientRect(), cr = cv.getBoundingClientRect(); el.style.cssText = `position:absolute;left:${cr.left - sr.left + V.tx + r.x * V.s}px;top:${cr.top - sr.top + V.ty + r.y * V.s}px;width:${Math.max(60, r.w * V.s)}px;height:${Math.max(22, r.h * V.s)}px;z-index:5`; st.appendChild(el); }
  function inlineBdo(id) { // the new container's name: Enter keeps it and opens the editor, a click elsewhere keeps it
    const b = bdoById(id), r = b && DOB.bdoBox(ctx(), b, api()); if (!b || !r) return;
    const inp = document.createElement('input'); inp.id = 'inl'; inp.value = b.n; inp.setAttribute('aria-label', 'Name'); overlay(inp, { x: r.x, y: r.y, w: r.w, h: 24 }); inp.focus(); inp.select();
    let over = false;
    const done = (keep, enter) => { if (over || !inp.isConnected) return; over = true; const v = inp.value.replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; inp.remove();
      if (keep && v && v !== b.n && !(M.bdo || []).some(x => x !== b && x.n.toLowerCase() === v.toLowerCase())) { if (b.pn === b.n) b.pn = v; b.n = v; commit('inl' + id); panel(); } if (enter) openBdo(id); };
    inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') done(true, true); else if (e.key === 'Escape') done(false); });
    inp.addEventListener('blur', () => done(true));
  }
  function inlineText(id, isNew) { // type the text of a text block; a click elsewhere keeps it; an empty new block is dropped
    const o = objOf(id); if (!o) return; const b = boxOf(id);
    const ta = document.createElement('textarea'); ta.id = 'inl'; ta.value = o.t || ''; ta.maxLength = 5000; ta.setAttribute('aria-label', 'Text'); overlay(ta, b); ta.focus(); ta.select();
    let over = false;
    const done = keep => { if (over || !ta.isConnected) return; over = true; const v = [...ta.value].filter(c => !NOTE_BAD.test(c)).join(''); ta.remove();
      if (keep && v.trim()) { if (v !== o.t) { o.t = v; commit('text' + id); } else if (isNew) commit('text' + id); } else if (isNew) { DOB.del(M, id); sel = null; draw(); } panel(); draw(); };
    ta.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') done(!isNew); });
    ta.addEventListener('blur', () => done(true));
  }

  // ======================================================= editing, deleting
  function edit(id) { const o = objOf(id); if (bdoById(id)) return openBdo(id); if (!o) return; ({ shape: openShape, line: openLine, title: openTitle, text: x => inlineText(x, false), user: () => CMDS.users(), role: () => CMDS.users() })[o.k](id); }
  function del(id) { // the symbol of a user or role goes; the user or role stays in Users and Roles
    if (bdoById(id)) DOB.bdoDel(M, id); else if (!DOB.del(M, id)) return; sel = null; multi.clear(); commit('dodel'); panel(); draw();
  }
  const ord = (id, how) => { if (DOB.order(M, id, how)) { commit('doorder'); draw(); } };
  const setCont = (id, on) => { const o = objOf(id); if (on) o.cont = true; else delete o.cont; commit('docont'); draw(); };
  const pickObj = id => { sel = id; mode = pend = null; multi.clear(); panel(); draw(); };
  function menuFor(id) {
    const o = objOf(id), b = bdoById(id);
    if (b) return [{ label: `Edit ${BDO}…`, run: () => openBdo(id) }, { label: `Delete ${BDO}`, run: () => del(id) }];
    if (!o) return null;
    const cp = [{ sep: 1 }, { label: 'Cut', key: 'Ctrl+X', run: () => { pickObj(id); CMDS.cut(); } }, { label: 'Copy', key: 'Ctrl+C', run: () => { pickObj(id); CMDS.copy(); } }];
    // The shape menu, in order: Edit, Format (grey), Delete | Apply To Submodel(s) | order | Containment | Macros, shortcuts | Cut, Copy. Cross-file mappings are not offered.
    if (o.k === 'shape') return [{ label: 'Edit Shape…', run: () => openShape(id) }, { label: 'Format…', disabled: () => true, title: 'Not available' }, { label: 'Delete Shape', run: () => del(id) }, { sep: 1 },
      { label: 'Apply To Submodel(s)…', run: () => CMDS.applyToSubmodels() }, { sep: 1 },
      { label: 'Bring to Front', run: () => ord(id, 'front') }, { label: 'Send to Back', run: () => ord(id, 'back') }, { label: 'Bring Forward', run: () => ord(id, 'forward') }, { label: 'Send Backward', run: () => ord(id, 'backward') }, { sep: 1 },
      { label: 'Containment', sub: [{ label: 'Enable', run: () => setCont(id, true), disabled: () => !!o.cont }, { label: 'Disable', run: () => setCont(id, false), disabled: () => !o.cont }] }, { sep: 1 },
      { label: 'Automation Scripts', sub: [{ label: '(No shortcuts selected)', ph: 1, disabled: () => true }] }, { label: 'Add/Remove Script Shortcuts', run: () => CMDS.macroShortcuts() }, ...cp];
    if (o.k === 'line') return [{ label: 'Layout Line', sub: [{ label: 'Elbowed', run: () => lineStyle(id, 'elbow'), checked: () => (o.ty || 'elbow') === 'elbow', radio: 1 }, { label: 'Straight', run: () => lineStyle(id, 'straight'), checked: () => o.ty === 'straight', radio: 1 }] },
      { label: 'Straighten Line', run: () => lineStyle(id, 'straight') }, { label: 'Format…', run: () => openLine(id) }, { label: 'Delete Line', run: () => del(id) }, { sep: 1 },
      { label: 'Apply To Submodel(s)…', run: () => CMDS.applyToSubmodels() }, { sep: 1 }, // (Set Verb Position To Default and object locking are not offered)
      { label: 'Navigate to Parent', run: () => go(o.a) }, { label: 'Navigate to Child', run: () => go(o.b) }];
    if (o.k === 'title') return [{ label: 'Edit Title Block…', run: () => openTitle(id) }, { label: 'Delete Title Block', run: () => del(id) }];
    if (o.k === 'text') return [{ label: 'Edit Text Block', run: () => inlineText(id, false) }, { label: 'Delete Text Block', run: () => del(id) }, { label: 'Change Fonts…', run: () => openFontsOf(id) }];
    return [{ label: o.k === 'user' ? 'Edit Users and Roles…' : 'Edit Users and Roles…', run: () => CMDS.users() }, { label: 'Remove from This Diagram', run: () => del(id) }];
  }
  const lineStyle = (id, ty) => { const o = objOf(id); if (ty === 'straight') o.ty = 'straight'; else delete o.ty; commit('dolayout'); draw(); };
  const go = id => { pickObj(id); const b = boxOf(id); if (b) { V.tx = cv.clientWidth / 2 - (b.x + b.w / 2) * V.s; V.ty = cv.clientHeight / 2 - (b.y + b.h / 2) * V.s; applyView(); } };
  function menuAt(ev) { const g = ev.target.closest('[data-do],[data-bdo]'); if (!g) return null; const id = g.dataset.do || g.dataset.bdo; pickObj(id); return menuFor(id); }
  const at = id => { const b = bdoById(id) ? DOB.bdoBox(ctx(), bdoById(id), api()) : boxOf(id); return b ? { x: b.x, y: b.y } : null; };

  // ======================================================= Edit Shape (tabs Shape Text, Colors and Fonts, Attachment Bindings)
  let SH_ = null;
  function openShape(id) { const o = objOf(id); if (!o) return; SH_ = { id, D: clone(o), tab: 'text', bp: {} }; shapeRender(); mkDialog('dsh').showModal(); }
  function shapeRender() {
    const d = mkDialog('dsh'), D = SH_.D, T = SH_.tab;
    const body = T === 'text' ? `<textarea data-f="t" rows="8" maxlength="5000" aria-label="Shape text">${esc(D.t || '')}</textarea>
      <fieldset><legend>Text Positioning in Shape</legend><div class="two"><div><label>Horizontal<select data-f="ha">${HALIGN.map(([v, t]) => `<option value="${v}" ${(D.ha || 'l') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Vertical<select data-f="va">${VALIGN.map(([v, t]) => `<option value="${v}" ${(D.va || 't') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>
        <div class="dob-grid" aria-label="Nine positions">${VALIGN.flatMap(([v]) => HALIGN.map(([h]) => `<button type="button" data-pos="${h}${v}" class="${(D.ha || 'l') === h && (D.va || 't') === v ? 'on' : ''}" aria-label="${h}${v}"></button>`)).join('')}</div>
        <div class="flags"><label class="chk"><input type="checkbox" data-f="wr" ${D.wr !== false && !D.fit ? 'checked' : ''} ${D.fit ? 'disabled' : ''}> Wrap Text</label><label class="chk"><input type="checkbox" data-f="fit" ${D.fit ? 'checked' : ''}> Fit Shape</label></div></div></fieldset>`
      : T === 'colors' ? `<fieldset><legend>Shape</legend><label>Shape Type<select data-f="st">${L.shapes.map(([v, t]) => `<option value="${v}" ${(D.st || 'rect') === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></label>${colorField('bg', D.bg, '#ffffff', 'Background')}${colorField('ol', D.ol, '#000000', 'Outline')}</fieldset>
        <fieldset><legend>Text Colors &amp; Fonts</legend>${colorField('nc', D.nc, '#000000', 'Name')}${fontForm('nf', D.nf)}${colorField('tc', D.tc, '#000000', 'Text')}${fontForm('tf', D.tf)}</fieldset>${listFam()}`
      : `${bpHtml('att', D, SH_.bp, 'shape')}`;
    d.innerHTML = frame(TXT.shapeTitle, [['text', 'Shape Text'], ['colors', 'Colors and Fonts'], ['att', 'Custom Property Bindings']], T, body, `<label>Name<input data-f="n" maxlength="128" value="${esc(D.n || '')}" autocomplete="off"></label>`);
    if (!d._wired) { d._wired = true; wire(d, () => SH_, shapeRender, shapeOk); }
  }
  function wire(d, state, rerender, okFn) {
    d.addEventListener('click', ev => {
      const S = state(); if (!S) return; const t = ev.target;
      if (t.dataset.act === 'ok') return okFn();
      if (t.dataset.act === 'cancel') return d.close();
      if (t.dataset.act === 'help') return openHelp();
      if (t.dataset.tab) { S.tab = t.dataset.tab; return rerender(); }
      if (t.dataset.pos) { S.D.ha = t.dataset.pos[0]; S.D.va = t.dataset.pos[1]; return rerender(); }
      if (bpEvent(ev, 'att', S.D, S.bp, undefined) === true) rerender();
    });
    d.addEventListener('input', ev => {
      const S = state(); if (!S) return; const t = ev.target, D = S.D;
      if (t.dataset.ft) { fontInput(D, t); return; }
      if (t.dataset.bpv !== undefined) return void bpEvent(ev, 'att', D, S.bp, undefined);
      const k = t.dataset.f; if (!k) return;
      if (t.type === 'checkbox') { if (k === 'wr') { if (t.checked) delete D.wr; else D.wr = false; } else if (t.checked) D[k] = true; else delete D[k]; if (k === 'fit') rerender(); return; }
      if (t.value === '' && !['n', 't', 'pj', 'ver'].includes(k)) delete D[k]; else D[k] = t.value;
      if (k === 'st' || k === 'ha' || k === 'va') rerender();
    });
    d.addEventListener('change', ev => { const S = state(); if (S && ev.target.dataset.f === 'cy') { /* number field: kept as typed */ } });
  }
  function shapeOk() {
    const d = $('dsh'), D = SH_.D, name = String(D.n || '').replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0;
    if (!name) return fail(d, 'The shape needs a name.');
    D.n = name; for (const k of ['bg', 'ol', 'nc', 'tc']) if (D[k] === (k === 'bg' ? '#ffffff' : '#000000')) delete D[k]; if (D.st === 'rect') delete D.st; if (D.ha === 'l') delete D.ha; if (D.va === 't') delete D.va; if (!D.t) delete D.t;
    applyEdit(d, () => { const i = M.draw.findIndex(o => o.id === SH_.id); M.draw[i] = D; }, 'doedit');
  }

  // ======================================================= Line Format (tabs Properties, Attachment Bindings)
  let LN = null;
  function openLine(id) { const o = objOf(id); if (!o) return; LN = { id, D: clone(o), tab: 'props', bp: {}, reset: false }; lineRender(); mkDialog('dln').showModal(); }
  function lineRender() {
    const d = mkDialog('dln'), D = LN.D, sel1 = (k, list, cur) => `<select data-f="${k}">${list.map(([v, t]) => `<option value="${v}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
    const body = LN.tab === 'props' ? `<fieldset><legend>Line</legend><div class="two"><div>${colorField('col', D.col, '#000000', 'Color')}<label>Style${sel1('lt', L.lines, D.lt || 'solid')}</label></div>
        <div><label class="chk"><input type="checkbox" data-f="cv" ${D.cv ? 'checked' : ''}> Curved Line</label><label>Width${sel1('w', [1, 2, 3, 4, 5].map(n => [String(n), String(n)]), String(D.w || 1))}</label></div></div></fieldset>
      <fieldset><legend>Arrows</legend><div class="two"><div><label>Source Style${sel1('sa', L.arrows, D.sa || 'none')}</label></div><div><label>Target Style${sel1('ta', L.arrows, D.ta || 'none')}</label></div></div></fieldset>
      <fieldset><legend>Name &amp; Verb Phrases</legend><label>Name<input data-f="n" maxlength="200" value="${esc(D.n || '')}"></label><label>Verb Phrase<input data-f="vp" maxlength="200" value="${esc(D.vp || '')}"></label><label>Inverse Verb Phrase<input data-f="ivp" maxlength="200" value="${esc(D.ivp || '')}"></label></fieldset>
      <label class="chk"><input type="checkbox" data-f="reset"> Reset to default</label>` : bpHtml('att', D, LN.bp, 'line');
    d.innerHTML = frame(TXT.lineTitle, [['props', 'Properties'], ['att', 'Custom Property Bindings']], LN.tab, body);
    if (!d._wired) { d._wired = true; wire(d, () => LN, lineRender, lineOk); }
  }
  function lineOk() {
    const d = $('dln'), D = LN.D;
    if (D.reset) { for (const k of ['col', 'cv', 'lt', 'w', 'sa']) delete D[k]; D.ta = 'triangle'; } delete D.reset; // the default: black, solid, width 1, an arrowhead at the target
    if (D.w !== undefined) { D.w = +D.w; if (D.w === 1) delete D.w; } if (D.lt === 'solid') delete D.lt; if (D.sa === 'none') delete D.sa; if (D.ta === 'none') D.ta = 'none';
    if (D.col === '#000000') delete D.col; if (D.cv === false) delete D.cv; for (const k of ['n', 'vp', 'ivp']) if (!D[k]) delete D[k];
    applyEdit(d, () => { const i = M.draw.findIndex(o => o.id === LN.id); M.draw[i] = D; }, 'doedit');
  }

  // ======================================================= Title Block editor
  let TB = null;
  function openTitle(id) { const o = objOf(id); if (!o) return; TB = { id, D: clone(o) }; titleRender(); mkDialog('dtb').showModal(); }
  function titleRender() {
    const d = mkDialog('dtb'), D = TB.D, c = ctx(), rows = DOB.titleRows(c, D), v = n => (rows.find(r => r[0] === n) || [])[1] || '';
    d.innerHTML = frame(TXT.titleTitle, null, '', `<label>Project<input data-f="pj" maxlength="200" value="${esc(v('Project'))}" autocomplete="off"></label><label>File Name<input readonly value="${esc(v('File Name'))}"></label><label>Submodel<input readonly value="${esc(v('SubModel'))}"></label>
      <label>Author<input data-f="au" maxlength="200" value="${esc(D.au || '')}" autocomplete="off"></label><label>Company<input data-f="co" maxlength="200" value="${esc(D.co || '')}" autocomplete="off"></label>
      <div class="two"><label>Version<input data-f="ver" maxlength="40" value="${esc(v('Version'))}" autocomplete="off"></label><div class="hint">Created: ${esc(DOB.showDate(D.cr || ''))}<br>Modified: ${esc(DOB.showDate(D.md || D.cr || ''))}</div></div>
      <div class="two"><label>Copyright year<input data-f="cy" type="number" min="1000" max="9999" step="1" value="${esc(D.cy || '')}"></label><label>Copyright text<input data-f="ct" maxlength="200" value="${esc(D.ct || '')}" autocomplete="off"></label></div>`);
    if (!d._wired) { d._wired = true; wire(d, () => TB, titleRender, titleOk); }
  }
  function titleOk() {
    const d = $('dtb'), D = TB.D; if (D.cy !== undefined && D.cy !== '') D.cy = Math.round(+D.cy); else delete D.cy; for (const k of ['au', 'co', 'ct']) if (!D[k] && !{ au: M.au, co: M.co, ct: M.cr }[k]) delete D[k]; D.md = today(); // (an emptied box stays empty when the Diagram Properties would fill it: au, co, ct are kept as '')
    applyEdit(d, () => { const i = M.draw.findIndex(o => o.id === TB.id); M.draw[i] = D; }, 'doedit');
  }
  // ======================================================= Change Fonts (a text block)
  let TF = null;
  function openFontsOf(id) { const o = objOf(id); if (!o) return; TF = { id, D: clone(o), tab: '' }; const d = mkDialog('dtf'); d.innerHTML = frame(TXT.fontsTitle, null, '', fontForm('fo', TF.D.fo).replace('<details class="dob-font">', '<details class="dob-font" open>') + listFam()); if (!d._wired) { d._wired = true; wire(d, () => TF, () => {}, () => applyEdit(d, () => { const i = M.draw.findIndex(o => o.id === TF.id); M.draw[i] = TF.D; }, 'dofont')); } d.showModal(); }

  // ======================================================= Business Data Object editor (tabs Containment, Definition, Note, Security Information, Attachment Bindings)
  let BE = null;
  const relFrom = (M0, set, field, other) => new Set(M0.r.filter(r => set.has(r[other]) && r[field] !== r[other]).map(r => r[field])); // children (field c, other p) / parents (field p, other c) of a set
  // addEntityId: from an entity's menu: the object it belongs to, else a new one holding it (named by default and applied when OK is pressed)
  function openBd(addEntityId, id) {
    if (id && bdoById(id)) return openBdo(id);
    if (addEntityId) { const b = DOB.bdoOf(M, addEntityId); if (b) return openBdo(b.id); return openBdo(null, addEntityId); }
    const b = (M.bdo || []).find(x => x.id === sel) || (M.bdo || [])[0]; if (b) return openBdo(b.id); arm('bdo'); toast(TXT.insertBdo, true);
  }
  function openBdo(id, addEnt) {
    const b = id && bdoById(id), n = DOB.bdoNewName(M), D = b ? clone(b) : { id: uid(), n, pn: n, ents: addEnt ? [addEnt] : [], ...(addEnt ? { root: addEnt } : {}) };
    BE = { id, D, tab: 'cont', bp: {}, row: null, isNew: !b }; bdoRender(); mkDialog('dbo').showModal();
  }
  function bdoRender() {
    const d = mkDialog('dbo'), D = BE.D, T = BE.tab, ents = D.ents.map(x => ent(M, x)).filter(Boolean);
    const body = T === 'cont' ? `<label>List of contained entities/tables:</label><ul class="plist dob-ents">${ents.map(e => `<li data-row="${esc(e.id)}" class="${BE.row === e.id ? 'on' : ''}">${D.root === e.id ? '&#9875; ' : ''}${esc(phys() ? tname(e) : e.n)}${D.root === e.id ? ' <span class="hint">(anchor)</span>' : ''}</li>`).join('') || '<li class="hint">None yet. Containment… adds entities.</li>'}</ul>
        <p><button type="button" data-act="anchor" ${BE.row ? '' : 'disabled'}>Set anchor</button> <button type="button" data-act="contain">Containment…</button></p>`
      : T === 'def' ? `<textarea data-f="d" rows="8" maxlength="5000" aria-label="Definition">${esc(D.d || '')}</textarea>`
      : T === 'note' ? `<textarea data-f="note" rows="8" maxlength="5000" aria-label="Note">${esc(D.note || '')}</textarea>`
      : T === 'sec' ? bpHtml('secprop', D, BE.bp, 'bdo') : bpHtml('att', D, BE.bp, 'bdo');
    d.innerHTML = frame(TXT.bdoTitle, [['cont', 'Containment'], ['def', 'Definition'], ['note', 'Note'], ['sec', 'Security Information'], ['att', 'Custom Property Bindings']], T, body,
      `<div class="two"><label>Logical name<input data-f="n" maxlength="200" value="${esc(D.n)}" autocomplete="off"></label><label>Physical name<input data-f="pn" maxlength="200" value="${esc(D.pn || '')}" autocomplete="off"></label></div>`);
    if (!d._wired) {
      d._wired = true;
      d.addEventListener('click', ev => {
        if (!BE) return; const t = ev.target, a = t.dataset.act, li = t.closest('[data-row]');
        if (a === 'ok') return bdoOk(); if (a === 'cancel') return d.close();
        if (t.dataset.tab) { BE.tab = t.dataset.tab; return bdoRender(); }
        if (li) { BE.row = li.dataset.row; return bdoRender(); }
        if (a === 'anchor' && BE.row) { BE.D.root = BE.row; return bdoRender(); }
        if (a === 'contain') return openContain();
        const kind = BE.tab === 'sec' ? 'secprop' : BE.tab === 'att' ? 'att' : null; if (kind && bpEvent(ev, kind, BE.D, BE.bp, 'bdo') === true) bdoRender();
      });
      d.addEventListener('input', ev => {
        if (!BE) return; const t = ev.target; if (t.dataset.bpv !== undefined) return void bpEvent(ev, BE.tab === 'sec' ? 'secprop' : 'att', BE.D, BE.bp, 'bdo');
        const k = t.dataset.f; if (!k) return; if (t.value === '' && k !== 'n') delete BE.D[k]; else BE.D[k] = t.value;
      });
    }
  }
  function bdoOk() {
    const d = $('dbo'), D = BE.D, n = String(D.n || '').replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0;
    if (!n) return fail(d, `Every ${BDO.toLowerCase()} needs a name.`);
    if ((M.bdo || []).some(x => x.id !== D.id && x.n.toLowerCase() === n.toLowerCase())) return fail(d, `Two ${BDO.toLowerCase()}s have the same name.`);
    D.n = n; if (D.pn !== undefined) D.pn = String(D.pn).replace(CTRL_G, '').trim(); CTRL_G.lastIndex = 0; if (!D.pn) delete D.pn; if (!D.ents.includes(D.root)) delete D.root;
    applyEdit(d, () => { const i = (M.bdo || []).findIndex(x => x.id === D.id); if (i >= 0) M.bdo[i] = D; else { const at = freeSpot(); D.x = at.x; D.y = at.y; (M.bdo = M.bdo || []).push(D); } sel = D.id; }, 'bdo');
  }
  // Containment...: a checklist of the entities that belong to no other object, with Show only contained objects / Include children / Include parents
  let CN = null;
  function openContain() { CN = { on: new Set(BE.D.ents), only: false, kids: false, pars: false }; containRender(); mkDialog('dco').showModal(); }
  function containRender() {
    const d = mkDialog('dco'), pool = DOB.bdoPool(M, BE.D.id && bdoById(BE.D.id) ? bdoById(BE.D.id) : { id: BE.D.id }), mine = CN.on;
    const kids = CN.only && CN.kids ? relFrom(M, mine, 'c', 'p') : new Set(), pars = CN.only && CN.pars ? relFrom(M, mine, 'p', 'c') : new Set();
    const shown = pool.filter(e => !CN.only || mine.has(e.id) || kids.has(e.id) || pars.has(e.id));
    d.innerHTML = `<h3>${esc(TXT.contTitle)}</h3><label class="chk"><input type="checkbox" data-o="only" ${CN.only ? 'checked' : ''}> Show only contained objects</label><label class="chk"><input type="checkbox" data-o="kids" ${CN.kids ? 'checked' : ''} ${CN.only ? '' : 'disabled'}> Include children of contained objects</label>
      <label class="chk"><input type="checkbox" data-o="pars" ${CN.pars ? 'checked' : ''} ${CN.only ? '' : 'disabled'}> Include parents of contained objects</label><div class="flags bi dob-pool">${shown.slice(0, 2000).map(e => `<label><input type="checkbox" data-e="${esc(e.id)}" ${mine.has(e.id) ? 'checked' : ''}> ${esc(phys() ? tname(e) : e.n)}</label>`).join('') || '<span class="hint">None.</span>'}</div>
      <menu><button type="button" data-act="ok">OK</button><button type="button" data-act="cancel">Cancel</button></menu>`;
    if (!d._wired) {
      d._wired = true;
      d.addEventListener('click', ev => { const a = ev.target.dataset.act; if (a === 'cancel') d.close(); else if (a === 'ok' && CN) { BE.D.ents = [...CN.on]; if (BE.D.root && !BE.D.ents.includes(BE.D.root)) delete BE.D.root; d.close(); bdoRender(); } });
      d.addEventListener('change', ev => { const t = ev.target; if (!CN) return; if (t.dataset.o) { CN[t.dataset.o] = t.checked; containRender(); } else if (t.dataset.e) { if (t.checked) CN.on.add(t.dataset.e); else CN.on.delete(t.dataset.e); containRender(); } });
    }
  }
  function removeFromBdo(entId) { const b = DOB.bdoOf(M, entId); if (!b) return; b.ents = b.ents.filter(x => x !== entId); if (b.root === entId) delete b.root; commit('bdorem'); panel(); draw(); }

  // ======================================================= User Wizard / Role Wizard: User Name or Role Name, a Roles list, Cancel, Help, Back, Next, Finish (grey until a name is typed)
  // The Oracle User Wizard has five pages: 1 Properties, Roles (Add opens Select Roles), Extended Properties and Tablespace Quota; 2 System Privileges; 3 Table permissions; 4 a definition; 5 the DDL, read only.
  // The roles and the definition are kept in the model but not written to the script; only the first ten system privileges are listed, and quotas are not modelled.
  let PW = null;
  const UW_PERMS = [['INS', 'INSERT'], ['SEL', 'SELECT'], ['UPD', 'UPDATE'], ['DEL', 'DELETE'], ['REF', 'REFERENCES'], ['ALT', 'ALTER'], ['INDEX', 'INDEX']];
  const UW_SYS = ['ADMINISTER DATABASE TRIGGER', 'ALTER ANY CLUSTER', 'ALTER ANY DIMENSION', 'ALTER ANY INDEX', 'ALTER ANY INDEXTYPE', 'ALTER ANY LIBRARY', 'ALTER ANY MATERIALIZED VIEW', 'ALTER ANY OUTLINE', 'ALTER ANY PROCEDURE', 'ALTER ANY ROLE'];
  const UW_TABS = ['Tables', 'Views', 'Procedures', 'Packages', 'Materialized Views', 'Sequences', 'Functions'];
  const uwTables = () => (M.e || []).filter(e => !e.lo && !e.dng).sort((a, b) => tname(a).localeCompare(tname(b)));
  function openPrincipal(kind, id) {
    if (!(kind === 'user' && tgt() === 'oracle')) return uzOpen(kind); // every other database: the three-page wizard below
    const ex = id && (M.dbusers || []).find(u => u.id === id), { id: _i, n, ...x } = ex || {};
    PW = { kind, id: ex && ex.id, n: n || '', x, page: 1, perm: {}, cell: null, ora: kind === 'user' && tgt() === 'oracle' };
    if (PW.ora && ex) for (const e of uwTables()) for (const [, p] of UW_PERMS) { const v = permCell(e, ex.n, p); if (v) PW.perm[e.id + '|' + p] = v; }
    principalRender(); mkDialog('dpw').showModal(); const f = $('dpw').querySelector('[data-f=n]'); if (f) f.focus();
  }
  function uwPage(d) {
    const x = PW.x, pg = PW.page, esc2 = esc;
    const legend = '<fieldset class="uw-legend"><legend>Legend</legend><p>✔ Granted &nbsp; ✖ Revoked</p></fieldset>';
    if (pg === 1) {
      const roles = (x.rl || []).map((r, i) => `<li data-role="${i}" class="${PW.roleSel === i ? 'on' : ''}">${esc2(r)}</li>`).join('');
      return `<div class="two"><div>${oraUserHtml(x, 'wf', `<label>User Name<input data-f="n" maxlength="128" autocomplete="off" value="${esc2(PW.n)}" ${PW.id ? 'readonly' : ''}></label>`)}</div>
        <div><fieldset><legend>Roles</legend><ul class="dob-ents" data-f="members">${roles}</ul><button type="button" data-act="addrole">Add</button> <button type="button" data-act="droprole" ${PW.roleSel === undefined ? 'disabled' : ''}>Drop</button></fieldset>
        <fieldset><legend>Tablespace Quota</legend><select disabled title="Quotas are not modelled"><option></option></select> <button type="button" disabled title="Quotas are not modelled">Set Quota...</button></fieldset></div></div>`;
    }
    if (pg === 2) return `<table class="uw-grid"><tr><th>System Privilege</th><th>State</th></tr>${UW_SYS.map(n => `<tr><td>${esc2(n)}</td><td></td></tr>`).join('')}</table>
      <fieldset><legend>GRANT Information</legend><button type="button" disabled title="System privileges are not modelled">Grant</button> <button type="button" disabled title="System privileges are not modelled">Revoke</button> ${legend}</fieldset>`;
    if (pg === 3) return `<div class="ee-tabs" role="tablist">${UW_TABS.map((t, i) => `<button type="button" role="tab" ${i ? 'disabled title="Not modelled"' : ''} class="${i ? '' : 'on'}">${t}</button>`).join('')}</div>
      <table class="uw-grid"><tr><th>Table Name</th>${UW_PERMS.map(([a]) => `<th>${a}</th>`).join('')}</tr>${uwTables().map(e => `<tr><td>${esc2(tname(e))}</td>${UW_PERMS.map(([, p]) => { const v = PW.perm[e.id + '|' + p], on = PW.cell === e.id + '|' + p; return `<td data-cell="${esc2(e.id + '|' + p)}" class="${on ? 'on' : ''}">${v === 'G' ? '✔' : v === 'R' ? '✖' : ''}</td>`; }).join('')}</tr>`).join('')}</table>
      <label class="chk"><input type="checkbox" disabled title="Inherited permissions are not modelled"> Show inherited permissions</label>
      <fieldset><legend>GRANT Information</legend><button type="button" data-act="grant" ${PW.cell ? '' : 'disabled'}>Grant</button> <button type="button" data-act="revoke" ${PW.cell ? '' : 'disabled'}>Revoke</button> ${legend}</fieldset>`;
    if (pg === 4) return `<p>Enter a definition here:</p><textarea data-wf="def" rows="12" maxlength="10000">${esc2(x.def || '')}</textarea>`;
    return `<p>DDL:</p><textarea readonly rows="12" data-f="ddl">${esc2(oracleUser({ ...x, n: PW.n }) + '\n;')}</textarea>`;
  }
  function principalRender() {
    const d = mkDialog('dpw'), user = PW.kind === 'user', word = user ? 'User' : 'Role', ok = !!PW.n.trim();
    d.innerHTML = `<h3>${word} Wizard${PW.ora ? ` - Page ${PW.page} of 5` : ''}</h3>${PW.ora ? uwPage(d) : `<div class="two"><fieldset><legend>Properties</legend><label>${word} Name<input data-f="n" maxlength="128" autocomplete="off" value="${esc(PW.n)}"></label></fieldset>
      <fieldset><legend>${user ? 'Roles' : 'Users'}</legend><ul class="dob-ents" data-f="members"></ul><button type="button" disabled title="Membership is not modelled">Add</button> <button type="button" disabled title="Membership is not modelled">Drop</button></fieldset></div>`}
      <p class="err dob-err" role="alert"></p><menu><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="help">Help</button><button type="button" data-act="back" ${PW.ora && PW.page > 1 ? '' : 'disabled'}>Back</button><button type="button" data-act="next" ${PW.ora && ok && PW.page < 5 ? '' : 'disabled'}>Next</button><button type="button" data-act="ok" ${ok ? '' : 'disabled'}>Finish</button></menu>`;
    if (d._wired) return; d._wired = true;
    const upd = () => { const ok = !!PW.n.trim(); d.querySelector('[data-act=ok]').disabled = !ok; if (PW.ora) d.querySelector('[data-act=next]').disabled = !ok || PW.page >= 5; };
    d.addEventListener('input', ev => { const t = ev.target; if (t.dataset.f === 'n') { PW.n = t.value; upd(); } else if (t.dataset.wf) { const v = t.type === 'checkbox' ? t.checked : t.value.trim(); if (v === '' || v === false) delete PW.x[t.dataset.wf]; else PW.x[t.dataset.wf] = v; } }); // the Oracle options
    d.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.dataset.f === 'n') { ev.preventDefault(); d.querySelector('[data-act=ok]').click(); } });
    d.addEventListener('click', ev => {
      const cell = ev.target.closest('[data-cell]'), role = ev.target.closest('[data-role]'); if (cell) { PW.cell = cell.dataset.cell; return principalRender(); } if (role) { PW.roleSel = +role.dataset.role; return principalRender(); }
      const a = ev.target.dataset.act; if (a === 'cancel') d.close(); else if (a === 'help') openHelp();
      else if (a === 'back') { PW.page--; principalRender(); } else if (a === 'next') { PW.page++; principalRender(); }
      else if (a === 'addrole') openRoles();
      else if (a === 'droprole') { PW.x.rl.splice(PW.roleSel, 1); if (!PW.x.rl.length) delete PW.x.rl; PW.roleSel = undefined; principalRender(); }
      else if (a === 'grant' || a === 'revoke') { const v = a === 'grant' ? 'G' : 'R'; if (PW.perm[PW.cell] === v) delete PW.perm[PW.cell]; else PW.perm[PW.cell] = v; principalRender(); } // pressing the same button again clears the cell, as in the Permissions tab of a table
      else if (a === 'ok') { const n = PW.n.trim(), f = PW.kind === 'user' ? 'dbusers' : 'dbroles'; applyEdit(d, () => {
        if (!n) throw new Error('Type a name.'); if ([...(M.dbusers || []), ...(M.dbroles || [])].some(u => u.id !== PW.id && u.n.toLowerCase() === n.toLowerCase())) throw new Error(`"${n}" is already a user or role.`);
        const o = { id: PW.id || MD.uid(), n, ...(PW.ora ? PW.x : {}) }, i = PW.id ? M[f].findIndex(u => u.id === PW.id) : -1; if (i >= 0) M[f][i] = o; else (M[f] = M[f] || []).push(o);
        if (PW.ora) for (const e of uwTables()) for (const [, p] of UW_PERMS) { const v = PW.perm[e.id + '|' + p] || '', was = permCell(e, n, p); if (v !== was) permSet(e, 'user', n, p, v); } // the table permissions of page 3
      }, 'urnew'); }
    });
  }
  // Select Roles to Apply to the User: Select All, Unselect All, the list, OK, Cancel, Help
  function openRoles() {
    const d = mkDialog('dsr'), have = new Set(PW.x.rl || []), roles = (M.dbroles || []).map(r => r.n);
    d.innerHTML = `<fieldset><legend>Select Roles to Apply to the User</legend><button type="button" data-act="all">Select All</button> <button type="button" data-act="none">Unselect All</button><div class="flags bi">${roles.map(n => `<label><input type="checkbox" data-r="${esc(n)}" ${have.has(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('') || '<span class="hint">No roles in this model.</span>'}</div></fieldset>
      <menu><button type="button" data-act="ok">OK</button><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="help">Help</button></menu>`;
    if (!d._wired) { d._wired = true; d.addEventListener('click', ev => { const a = ev.target.dataset.act; if (!a) return;
      if (a === 'all' || a === 'none') d.querySelectorAll('[data-r]').forEach(c => { c.checked = a === 'all'; });
      else if (a === 'cancel') d.close(); else if (a === 'help') openHelp();
      else if (a === 'ok') { const l = [...d.querySelectorAll('[data-r]:checked')].map(c => c.dataset.r); if (l.length) PW.x.rl = l; else delete PW.x.rl; PW.roleSel = undefined; d.close(); principalRender(); } }); }
    d.showModal();
  }

  // The User Wizard and Role Wizard of every database but Oracle: "<User|Role> Wizard - Page n of 3". 1: Properties (the name) and Roles (Add opens Select Roles to Apply to the User:
  // Select All, Unselect All, the list, OK, Cancel, Help; Drop); Next and Finish stay grey until a name is typed. 2: Table Name by INSERT SELECT UPDATE DELETE REFERENCES ALTER, one row per entity, tabs Tables / Views,
  // Show inherited permissions, GRANT Information (Grant, Revoke) and a Legend. 3: "Enter a definition here:". Finish draws nothing; the Explorer counts one more.
  // The grants are the ones of the Permissions grid (G and R: "with grant", cascade and inherited permissions are not modelled); the definition is plain text; the roles and the definition are stored but not written to the script
  // a role's own Users list (Add / Drop) stays grey; ALTER is greyed outside Oracle, and REFERENCES / ALTER on a view.
  const UZ_PRIVS = [['INSERT', 'INSE'], ['SELECT', 'SELE'], ['UPDATE', 'UPD'], ['DELETE', 'DELE'], ['REFERENCES', 'REFE'], ['ALTER', 'ALTER']];
  let UZ = null;
  const uzRows = () => (UZ.tab === 'views' ? [...(M.views || [])].map(v => ({ o: v, n: v.n })) : [...M.e].map(e => ({ o: e, n: tname(e) }))).sort((a, b) => a.n.localeCompare(b.n));
  const uzOff = (tab, p) => (tab === 'views' && ['REFERENCES', 'ALTER'].includes(p)) || (p === 'ALTER' && tgt() !== 'oracle');
  function uzOpen(kind) { UZ = { kind, n: '', rl: [], def: '', page: 1, perm: {}, cells: new Set(), tab: 'tables', roleSel: -1 }; uzRender(); mkDialog('dpw3').showModal(); const f = $('dpw3').querySelector('[data-f=n]'); if (f) f.focus(); }
  function uzPage() {
    const user = UZ.kind === 'user', pg = UZ.page;
    if (pg === 1) return `<div class="two"><fieldset><legend>Properties</legend><label>${user ? 'User' : 'Role'} Name<input data-f="n" maxlength="128" autocomplete="off" value="${esc(UZ.n)}"></label></fieldset>
      <fieldset><legend>${user ? 'Roles' : 'Users'}</legend><ul class="dob-ents" data-f="members">${UZ.rl.map((r, i) => `<li data-role="${i}" class="${UZ.roleSel === i ? 'on' : ''}">${esc(r)}</li>`).join('')}</ul>
      <button type="button" data-act="addrole" ${user ? '' : 'disabled title="Not available"'}>Add</button> <button type="button" data-act="droprole" ${user && UZ.roleSel >= 0 ? '' : 'disabled'}>Drop</button></fieldset></div>`;
    if (pg === 2) {
      const rows = uzRows(), key = (o, p) => UZ.tab + '|' + o.id + '|' + p, name = UZ.n.trim();
      const val = (o, p) => (key(o, p) in UZ.perm ? UZ.perm[key(o, p)] : '');
      return `<div class="ee-tabs" role="tablist">${[['tables', 'Tables'], ['views', 'Views']].map(([k, t]) => `<button type="button" role="tab" data-uzt="${k}" class="${UZ.tab === k ? 'on' : ''}" aria-selected="${UZ.tab === k}">${t}</button>`).join('')}</div>
        <table class="uz-grid"><tr><th>Table Name</th>${UZ_PRIVS.map(([p, a]) => `<th data-uzcol="${p}">${a}</th>`).join('')}</tr>${rows.map(({ o, n }) => `<tr><td data-uzrow="${esc(o.id)}">${esc(n)}</td>${UZ_PRIVS.map(([p]) => { const off = uzOff(UZ.tab, p), v = val(o, p); return `<td ${off ? 'class="off"' : `data-uzc="${esc(o.id)}|${p}" class="${UZ.cells.has(key(o, p)) ? 'sel' : ''}"`}>${v === 'G' ? '✔' : v === 'R' ? '✖' : ''}</td>`; }).join('')}</tr>`).join('')}</table>
        <label class="chk"><input type="checkbox" disabled title="Not modelled: roles here hold no permissions of their own to inherit"> Show inherited permissions</label>
        <fieldset><legend>GRANT Information</legend><button type="button" data-act="grant" ${UZ.cells.size && name ? '' : 'disabled'}>Grant</button> <button type="button" data-act="revoke" ${UZ.cells.size && name ? '' : 'disabled'}>Revoke</button>
          <fieldset class="uz-legend"><legend>Legend</legend><p>✔ Granted <span class="off" title="Not modelled">✔ with grant</span> ✖ Revoked <span class="off" title="Not modelled">✖ Revoked with cascade option</span> <span class="uz-blue off" title="Not modelled">Blue permissions are inherited via roles</span></p></fieldset></fieldset>`;
    }
    return `<p>Enter a definition here:</p><textarea data-f="def" rows="12" maxlength="10000" aria-label="Definition">${esc(UZ.def)}</textarea>`;
  }
  function uzRender() {
    const d = mkDialog('dpw3'), user = UZ.kind === 'user', ok = !!UZ.n.trim();
    d.innerHTML = `<h3>${user ? 'User' : 'Role'} Wizard - Page ${UZ.page} of 3</h3><div class="dob-body">${uzPage()}</div><p class="err dob-err" role="alert"></p>
      <menu><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="help">Help</button><button type="button" data-act="back" ${UZ.page > 1 ? '' : 'disabled'}>Back</button><button type="button" data-act="next" ${ok && UZ.page < 3 ? '' : 'disabled'}>Next</button><button type="button" data-act="ok" ${ok ? '' : 'disabled'}>Finish</button></menu>`;
    if (d._wired) return; d._wired = true;
    d.addEventListener('input', ev => { const t = ev.target; if (t.dataset.f === 'n') { UZ.n = t.value; const ok2 = !!UZ.n.trim(); d.querySelector('[data-act=ok]').disabled = !ok2; d.querySelector('[data-act=next]').disabled = !ok2 || UZ.page >= 3; } else if (t.dataset.f === 'def') UZ.def = t.value; });
    d.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.dataset.f === 'n') { ev.preventDefault(); d.querySelector('[data-act=ok]').click(); } });
    d.addEventListener('click', ev => {
      const t = ev.target, a = t.dataset.act, tab = t.closest('[data-uzt]'), cell = t.closest('[data-uzc]'), row = t.closest('[data-uzrow]'), col = t.closest('[data-uzcol]'), role = t.closest('[data-role]');
      const keyOf = (id, p) => UZ.tab + '|' + id + '|' + p;
      if (tab) { UZ.tab = tab.dataset.uzt; UZ.cells.clear(); return uzRender(); }
      if (role) { UZ.roleSel = +role.dataset.role; return uzRender(); }
      if (cell) { const [id, p] = cell.dataset.uzc.split('|'), k = keyOf(id, p); if (ev.ctrlKey || ev.metaKey) { if (UZ.cells.has(k)) UZ.cells.delete(k); else UZ.cells.add(k); } else { UZ.cells.clear(); UZ.cells.add(k); } return uzRender(); }
      if (row) { UZ.cells.clear(); for (const [p] of UZ_PRIVS) if (!uzOff(UZ.tab, p)) UZ.cells.add(keyOf(row.dataset.uzrow, p)); return uzRender(); } // a name selects its row
      if (col) { UZ.cells.clear(); for (const { o } of uzRows()) UZ.cells.add(keyOf(o.id, col.dataset.uzcol)); return uzRender(); } // a column header selects the column
      if (a === 'cancel') d.close(); else if (a === 'help') openHelp();
      else if (a === 'back') { UZ.page--; uzRender(); } else if (a === 'next') { UZ.page++; uzRender(); }
      else if (a === 'addrole') uzRoles();
      else if (a === 'droprole') { UZ.rl.splice(UZ.roleSel, 1); UZ.roleSel = -1; uzRender(); }
      else if (a === 'grant' || a === 'revoke') { const v = a === 'grant' ? 'G' : 'R'; for (const k of UZ.cells) { if (UZ.perm[k] === v) delete UZ.perm[k]; else UZ.perm[k] = v; } uzRender(); } // pressing the same button again clears the cell, as in the Permissions grid
      else if (a === 'ok') uzFinish(d);
    });
  }
  function uzFinish(d) {
    const n = UZ.n.trim(), f = UZ.kind === 'user' ? 'dbusers' : 'dbroles';
    applyEdit(d, () => {
      if (!n) throw new Error('Type a name.'); if ([...(M.dbusers || []), ...(M.dbroles || [])].some(u => u.n.toLowerCase() === n.toLowerCase())) throw new Error(`"${n}" is already a user or role.`);
      (M[f] = M[f] || []).push({ id: MD.uid(), n, ...(UZ.rl.length ? { rl: [...UZ.rl] } : {}), ...(UZ.def.trim() ? { def: UZ.def } : {}) });
      for (const [k, v] of Object.entries(UZ.perm)) { const [tab, id, p] = k.split('|'), o = tab === 'views' ? (M.views || []).find(x => x.id === id) : ent(M, id); if (o && v) permSet(o, UZ.kind === 'user' ? 'user' : '', n, p, v); } // the grants of page 2
    }, 'urnew');
  }
  // Select Roles to Apply to the User: Select All, Unselect All, the list, OK, Cancel, Help
  function uzRoles() {
    const d = mkDialog('dsr3'), have = new Set(UZ.rl), roles = (M.dbroles || []).map(r => r.n);
    d.innerHTML = `<h3>Select Roles to Apply to the User</h3><button type="button" data-act="all">Select All</button> <button type="button" data-act="none">Unselect All</button><div class="flags bi">${roles.map(n => `<label class="chk"><input type="checkbox" data-r="${esc(n)}" ${have.has(n) ? 'checked' : ''}> ${esc(n)}</label>`).join('') || '<p class="hint">No roles yet.</p>'}</div>
      <menu><button type="button" data-act="ok">OK</button><button type="button" data-act="cancel">Cancel</button><button type="button" data-act="help">Help</button></menu>`;
    if (!d._wired) { d._wired = true; d.addEventListener('click', ev => { const a = ev.target.dataset.act; if (!a) return;
      if (a === 'all' || a === 'none') d.querySelectorAll('[data-r]').forEach(c => { c.checked = a === 'all'; });
      else if (a === 'cancel') d.close(); else if (a === 'help') openHelp();
      else if (a === 'ok') { UZ.rl = [...d.querySelectorAll('[data-r]:checked')].map(c => c.dataset.r); UZ.roleSel = -1; d.close(); uzRender(); } }); }
    d.showModal();
  }

  // ======================================================= Explorer: Business Data Objects and Shapes under the model
  function sections(sec, hit, M0) {
    const bd = (M0.bdo || []).filter(b => hit(b.n)).map(b => `<div class="ex-row${sel === b.id ? ' on' : ''}" data-sel="${esc(b.id)}" data-kind="bdo" role="treeitem" tabindex="0" title="Double-click to edit">${esc(b.n)} <span class="hint">${b.ents.length}</span></div>`);
    const sh = (M0.draw || []).filter(o => o.k === 'shape' && hit(o.n || '')).map(o => `<div class="ex-row${sel === o.id ? ' on' : ''}" data-sel="${esc(o.id)}" data-kind="shape" role="treeitem" tabindex="0" title="Double-click to edit">${esc(o.n || '')} <span class="hint">${esc((L.shapes.find(s => s[0] === (o.st || 'rect')) || [])[1] || '')}</span></div>`);
    const pr = (k, f) => (M0[f] || []).filter(u => hit(u.n)).map(u => `<div class="ex-row${sel === u.id ? ' on' : ''}" data-sel="${esc(u.id)}" data-kind="${k}" role="treeitem" tabindex="0" title="Double-click to edit">${esc(u.n)}</div>`); // Users (n) and Roles (n) nodes
    return sec('bdos', BDO + 's', bd, (M0.bdo || []).length) + sec('users', 'Users', pr('user', 'dbusers'), (M0.dbusers || []).length) + sec('roles', 'Roles', pr('role', 'dbroles'), (M0.dbroles || []).length) + sec('shapes', 'Shapes', sh, (M0.draw || []).filter(o => o.k === 'shape').length);
  }
  $('explorer').addEventListener('dblclick', ev => { const r = ev.target.closest('[data-kind=bdo],[data-kind=shape]'); if (r) edit(r.dataset.sel); else { const u = ev.target.closest('[data-kind=user]'); if (u && tgt() === 'oracle') openPrincipal('user', u.dataset.sel); else if (u || ev.target.closest('[data-kind=role]')) CMDS.users(); } });

  return { arm, hint: hintNow, owns, del, menuFor, menuAt, canvasItems, shapesMenu, objectsMenu, sections, at, openBd, openBdo, removeFromBdo, edit, place };
})();
function openBd(addEntityId, id) { return DOBUI.openBd(addEntityId, id); } // (the entity menu and the Model tab open the Business Data Object editor)
CMDS.bdos = () => openBd();
