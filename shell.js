// Application shell (page only: needs the DOM and app.js's globals, so it loads after app.js and the vm page test does not run it):
// menu bar with submenus and keyboard navigation, the model explorer tree, the status bar, context menus, and the About / Shortcuts dialogs.
// Everything here calls the same commands (CMDS) the toolbar buttons call; there is one implementation of each action.
const SH = (() => {
  const entSel = () => !!ent(M, sel);
  const selRels = () => [...new Set([...multi, sel])].map(relOf).filter(r => r && r.p !== r.c); // the selected relationship lines (Ctrl+Shift+A selects them all)
  // Straighten Lines. Vertical (Ctrl+L): an elbowed line whose two boxes overlap on x becomes ONE vertical segment at the middle of the overlap; no change when they do not overlap.
  // On a line drawn straight (centre to centre) it also makes that segment. Central (Ctrl+E) does nothing: no change, no undo step.
  const vertical = () => { const c = ctx(), rs = selRels().map(r => [r, DG.straightDock(c, r, 'v')]).filter(x => x[1]); if (!rs.length) return; rs.forEach(([r, dk]) => { r.dk = dk; r.ls = 'elbow'; delete r.bd; }); commit(); draw(); };
  // Horizontal (Ctrl+H): the earlier behaviour stays:
  // the selected lines that run sideways (the child end is entered more sideways than from above or below) are drawn straight.
  const horizontal = () => {
    const rs = selRels().filter(r => { const z = DG.relGeom(ctx(), r).z; return !z || Math.abs(z.ux) >= Math.abs(z.uy); });
    if (!rs.length) return; rs.forEach(r => { r.ls = 'straight'; delete r.bd; }); commit(); draw();
  };
  // Reset to Natural Docking Side(s): bends dropped, facing sides; an elbowed line whose boxes overlap on the facing axis is one straight segment in the middle of the overlap.
  const resetDock = () => { const rs = selRels(), c = ctx(); if (!rs.length) return; rs.forEach(r => { delete r.dk; delete r.bd; if (DG.lineStyle(c, r) === 'orthogonal') { const dk = DG.straightDock(c, r); if (dk) r.dk = dk; } }); commit(); draw(); };
  const stored = (k, d) => { try { const v = localStorage.getItem('er.' + k); return v === '1' ? true : v === '0' ? false : d; } catch { return d; } }; // anything else (missing, damaged) is the default
  const keep = (k, v) => { try { localStorage.setItem('er.' + k, v ? '1' : '0'); } catch { /* private window: the choice just is not remembered */ } };
  const show = { explorer: stored('explorer', true), props: stored('props', false), status: stored('status', true), ribbon: stored('ribbon', true), autohide: stored('autohide', false), insp: stored('insp', false), ctxbar: stored('ctxbar', true), sqlp: stored('sqlp', false) };
  let focus = false; // focus mode lasts this session only: the app never starts with its controls hidden
  const recents = () => [...$('recent').options].filter(o => o.value).map(o => ({ label: base(o.value), run: () => doOpen(o.value), title: o.value }));
  const optsOf = id => [...$(id).options].map(o => [o.value, o.textContent]);
  const clickPanel = act => { const b = $('pn').querySelector(`[data-act=${act}]`); if (b) b.click(); else toast('Select an entity first.'); };
  const openTab = tab => Promise.resolve(openVersions()).then(() => verShow(tab));

  // The diagram as it is on screen (this level, this subject area), without the selection; Print draws it.
  const diagramSvg = () => { const c = ctx(); return DG.bounds(c) ? DG.standalone({ ...c, sel: null, pend: null, locks: null }) : null; };
  // ---- commands only the shell adds (toolbar and menus share them)
  Object.assign(CMDS, {
    delete: () => (sel ? del() : toast('Select an object first.')),
    zoomIn: () => zoomAt({ x: cv.clientWidth / 2, y: cv.clientHeight / 2 }, 1.25),
    zoomOut: () => zoomAt({ x: cv.clientWidth / 2, y: cv.clientHeight / 2 }, 0.8),
    subStyles: () => openFonts(),
    comments: () => { const c = commentItem(); if (c) c.run(); }, // Insert > Comments and Alt+C: the Comments item of the selected object's menu (grey until an object is selected)
    addAttr: () => (entSel() ? eeAddAttr(sel) : toast('Select an entity first.')),
    checks: () => { setShow('props', true); sel = null; mode = pend = null; panel(); draw(); $('pn').scrollTop = 0; },
    goldenThread: () => openThread(),
    find: () => openFind(), whereUsed: () => openWhere(sel), navRel: () => navigate(),
    toggleOverview: () => toggleFloat('overview'), toggleZoomWin: () => toggleFloat('zoomwin'), freezeZoomWin: () => zoomFreeze(),
    lineCentral: () => {}, lineHoriz: horizontal, lineVert: vertical, lineReset: resetDock,
    selectTypes: () => { // every object of the kinds of the selected ones: entities, views, relationships, concepts, shapes, lines ...
      const kind = id => (ent(M, id) ? 'e' : viewOf(id) ? 'v' : relOf(id) ? 'r' : conOf(M, id) ? 'c' : (DOB.kindOf(M, id) || '')), from = [...new Set([...multi, ...(sel ? [sel] : [])])], kinds = new Set(from.map(kind).filter(Boolean)); if (!kinds.size) return;
      const all = [...DG.entities(ctx()), ...DG.views(ctx()), ...DG.rels(ctx()), ...(concept() ? DG.concepts(ctx()) : []), ...DOB.list(ctx())].map(o => o.id).filter(id => kinds.has(kind(id)));
      multi.clear(); if (all.length > 1) all.forEach(i => multi.add(i)); sel = all.includes(sel) ? sel : all[0]; panel(); draw();
    },
    selectAllRels: () => { if (!relOf(sel)) return; const ids = DG.rels(ctx()).map(r => r.id); if (ids.length < 2) return; multi.clear(); ids.forEach(i => multi.add(i)); panel(); draw(); }, // Ctrl+Shift+A: needs one line selected first (help, Keyboard Commands)
    selectTool: () => { mode = pend = null; hint(); },
    showHidden: all => { const key = curDg || '', ids = all === true ? null : multi.size ? [...multi] : sel && ent(M, sel) ? [sel] : null, n = M.r.filter(r => r.hid && r.hid.includes(key) && (!ids || ids.includes(r.p) || ids.includes(r.c))); // Show Hidden Relationships: of the selected entities, or of the whole diagram when none is selected
      for (const r of n) { r.hid = r.hid.filter(k => k !== key); if (!r.hid.length) delete r.hid; } if (n.length) { commit(); draw(); } toast(n.length ? `${n.length} hidden relationship${n.length > 1 ? 's' : ''} shown.` : 'No hidden relationships.', true); },
    levelConceptual: () => setLevel('conceptual'), levelLogical: () => setLevel('logical'), levelPhysical: () => setLevel('physical'),
    toggleTypes: () => setDisp('types'), toggleVerbs: () => setDisp('verbs'), toggleExplorer: () => setShow('explorer', !show.explorer), toggleProps: () => setShow('props', !show.props), toggleStatus: () => setShow('status', !show.status), toggleRibbon: () => setShow('ribbon', !show.ribbon), toggleAutoHide: () => setShow('autohide', !show.autohide), toggleFocus: () => setFocus(!focus),
    toggleInspector: () => setShow('insp', !show.insp), toggleCtxBar: () => setShow('ctxbar', !show.ctxbar), toggleSqlPane: () => setShow('sqlp', !show.sqlp),
    workspace: name => setWorkspace(name),
    repoChanges: () => openTab('changes'), repoHistory: () => openTab('history'), repoBranches: () => openTab('branches'), repoSync: () => openTab('sync'),
    exportImage: () => eiOpen(), exportSvg: () => eiOpen('svg'), exportPng: () => eiOpen('png'), // the Export Image dialog (export-image.js)
    keys: () => $('keys').showModal(),
    about: () => $('about').showModal(),
    lock: () => clickPanel('lock'), unlock: () => clickPanel('unlock'),
    genConcepts: () => { const n = genConcepts(M); commit(); panel(); toast(n.concepts || n.rels ? `Added ${n.concepts} concept(s) and ${n.rels} relationship(s) from the logical model.` : 'Every logical entity already has a concept.', true); },
    realize: () => { const n = realize(M); commit(); panel(); toast(n.entities || n.rels ? `Created ${n.entities} logical entit${n.entities === 1 ? 'y' : 'ies'} and ${n.rels} relationship(s) from the concepts.` : 'Nothing to create: every concept is linked.', !n.skipped.length); },
  });
  // ---- File: Close, Print, Exit (Print hands the diagram to the system's print dialog)
  Object.assign(CMDS, {
    closeModel: () => (docs.length ? closeDocs([curDoc]) : undefined), // File > Close: the active document, asked first when it has unsaved work
    exit: () => api.quit(), // main.js closes the window: app.js closeDocs asks about each document with unsaved work
    print: async () => {
      const svg = diagramSvg(); if (!svg) return toast('The diagram is empty.');
      const img = new Image(); img.id = 'printsheet'; img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg); // an image cannot run scripts
      document.body.append(img);
      try { await img.decode(); document.body.classList.add('printing'); window.print(); } catch { toast('The diagram could not be printed.'); } finally { document.body.classList.remove('printing'); img.remove(); }
    },
    redraw: () => draw(), // F5
    focusExplorer: () => { // F2 (drawn now: setShow draws on the next frame, and until then a new explorer has nothing to focus)
      setShow('explorer', true); exRender(); const x = $('explorer'); (x.querySelector('.ex-row.on[tabindex]') || x.querySelector('.ex-row[tabindex],.ex-h[tabindex]') || x.querySelector('[data-extab]')).focus();
    },
    toggleShadow: () => { // F7: the Shadow option of the display settings, where this diagram keeps it (its own, or the shared one); Display Options asks before clearing the undo history, this does not
      const d = dgObj(), on = !dispOf().shadow;
      if (d && d.disp) { d.disp = { ...d.disp, shadow: on }; commit(); } else { DISP.shadow = on; try { localStorage.setItem('er.disp.shadow', on ? '1' : '0'); } catch { /* not remembered */ } }
      draw();
    },
  });
  let ready = false;
  const setLevel = v => { $('viewmode').value = v; $('viewmode').dispatchEvent(new Event('change')); };
  const setTarget = v => { $('target').value = v; $('target').dispatchEvent(new Event('change')); };
  const relType = t => { $('reltype').value = t; mode = 'rel'; pend = null; hint(); };
  function setDisp(k) { DISP[k] = !DISP[k]; try { localStorage.setItem('er.disp.' + k, DISP[k] ? '1' : '0'); } catch { /* not remembered */ } draw(); }
  // A relationship, view or concept is edited in the panel only, so the first time one is selected while the panel is hidden, bring it up (once a session: hiding it again sticks).
  let revealed = false; document.addEventListener('er-need-panel', () => { if (!show.props && !revealed) { revealed = true; setShow('props', true); } if (show.autohide && show.props) { peek('pn', true); held.pn = true; } });
  function setShow(k, v) {
    show[k] = v; keep(k, v);
    $('explorer').hidden = $('ex-split').hidden = !show.explorer; $('pn').hidden = $('pn-split').hidden = !show.props; $('status').hidden = !show.status; $('insp').hidden = !show.insp; $('sqlp').hidden = !show.sqlp; $('rdock').hidden = !show.insp && !show.sqlp; $('ctxbar').toggleAttribute('data-off', !show.ctxbar);
    $('ribbon').classList.toggle('collapsed', !show.ribbon); document.body.classList.toggle('autohide', show.autohide);
    { const r = $('rcollapse'), t = show.ribbon ? 'Collapse the ribbon (Ctrl+F1)' : 'Pin the ribbon (Ctrl+F1)'; r.title = t; r.setAttribute('aria-label', t); r.setAttribute('aria-pressed', !show.ribbon); }
    if (k === 'ribbon') { peek('bar', false); if (show.ribbon) fitTab(); } if (k === 'autohide') { peek('ex', false); peek('pn', false); }
    if (ready) { update(); if (typeof INSP !== 'undefined') INSP.update(); if (typeof SQLP !== 'undefined') SQLP.update(); } // (nothing here may call draw() while this file is still loading: app.js would reach shell.js before it exists)
  }
  // ---- room for the diagram: a collapsed ribbon shows its tabs only (a tab click shows that tab over the diagram until a command runs); auto-hidden
  // panels slide in when the pointer reaches the left edge (explorer) or the bottom edge (properties), never while a mouse button is down; focus mode
  // hides every control but the diagram and its own exit button. A peek is a class on body: peek-bar, peek-ex, peek-pn.
  // A panel brought in by a selection that needs it (held) or holding the keyboard focus stays until a click elsewhere, not until the pointer moves.
  const held = { ex: false, pn: false };
  function peek(what, on) { document.body.classList.toggle('peek-' + what, on); if (!on) held[what] = false; if (what === 'bar' && on) fitTab(); }
  const peeking = what => document.body.classList.contains('peek-' + what);
  const stays = (what, el) => held[what] || el.contains(document.activeElement);
  function setFocus(on) {
    focus = on; closeAll(); closeFolds(); ['bar', 'ex', 'pn'].forEach(w => peek(w, false));
    document.body.classList.toggle('focus', on); if (on) $('focus-exit').focus(); if (ready) update();
  }
  // ---- workspaces: presets of the ribbon tab, the explorer tab and the right-hand panels for one kind of work (chosen in the top bar, remembered; a damaged
  // stored name is Design). Choosing one sets the panels once; the Arrange > Show toggles still change them afterwards.
  const WORKSPACES = { design: ['Design', 'design', 'model', { insp: true, sqlp: false }], generate: ['Generate', 'database', 'model', { insp: false, sqlp: true }, 'model'], reverse: ['Reverse', 'exchange', 'model', { insp: false, sqlp: false }],
    compare: ['Compare', 'exchange', 'model', { insp: false, sqlp: true }, 'model'], document: ['Document', 'govern', 'dict', { insp: false, sqlp: false }], automate: ['Automate', 'team', 'macros', { insp: false, sqlp: false }] };
  let wsp = (() => { try { const v = localStorage.getItem('er.workspace'); return WORKSPACES[v] ? v : 'design'; } catch { return 'design'; } })();
  function wspLabel() { const b = $('wsp'); if (!b) return; b.dataset.w = wsp; b.querySelector('b').textContent = WORKSPACES[wsp][0]; b.setAttribute('aria-label', 'Workspace: ' + WORKSPACES[wsp][0]); }
  function setWorkspace(name) {
    if (!WORKSPACES[name]) return; wsp = name; try { localStorage.setItem('er.workspace', name); } catch { /* not remembered */ }
    const [, tab, exTab, panels, scope] = WORKSPACES[name]; wspLabel();
    if (!show.explorer) setShow('explorer', true); for (const [k, v] of Object.entries(panels)) if (show[k] !== v) setShow(k, v);
    if (scope && typeof SQLP !== 'undefined') SQLP.setScope(scope);
    X.tab = exTab; exRender(); showTab(tab);
  }
  // F6 / Shift+F6: the keyboard moves between the shown parts of the window (ribbon, explorer, diagram, properties, inspector, SQL), as in most desktop apps.
  function cyclePanes(back) {
    const parts = [['ribbon', () => $('rtabs').querySelector('.rt.on') || $('rtabs').querySelector('.rt')], ['explorer', () => $('explorer').querySelector('.ex-row.on[tabindex]') || $('explorer').querySelector('[tabindex="0"],[data-extab]')], ['cv', () => cv],
      ['pn', () => $('pn').querySelector('input,select,textarea,button,[tabindex="0"]')], ['insp', () => $('insp').querySelector('.insp-i:not(:disabled)')], ['sqlp', () => $('sqlp').querySelector('pre')]]
      .filter(([id]) => { const e = $(id); return e && !e.hidden && !e.closest('[hidden]') && e.getClientRects().length && getComputedStyle(e).display !== 'none'; }).map(([id, f]) => [id, f()]).filter(x => x[1]); // a part with nothing to focus is passed over
    if (!parts.length) return;
    const a = document.activeElement, i = parts.findIndex(([id]) => $(id).contains(a) || (id === 'cv' && a && a.closest && a.closest('#panes')));
    const t = parts[(i < 0 ? (back ? parts.length - 1 : 0) : i + (back ? parts.length - 1 : 1)) % parts.length][1];
    if (t === cv && !cv.hasAttribute('tabindex')) cv.setAttribute('tabindex', '-1'); t.focus();
  }
  document.body.insertAdjacentHTML('beforeend', '<button type="button" id="focus-exit" title="Show the ribbon and the panels again">Exit focus mode (F11)</button>');
  $('focus-exit').addEventListener('click', () => setFocus(false));
  document.addEventListener('mousemove', ev => {
    if (!show.autohide || focus || ev.buttons) return; // a drag that reaches an edge reveals nothing
    const m = $('main').getBoundingClientRect(), st = $('stage').getBoundingClientRect(), menuOpen = stack.length || document.querySelector('#bar .rg.open');
    if (show.explorer) { const e = $('explorer').getBoundingClientRect();
      if (!peeking('ex') && ev.clientX <= m.left + 4 && ev.clientY >= m.top && ev.clientY <= m.bottom) peek('ex', true);
      else if (peeking('ex') && !menuOpen && !stays('ex', $('explorer')) && !$('explorer').contains(ev.target) && ev.clientX > e.right + 12) peek('ex', false); }
    if (show.props) { const p = $('pn').getBoundingClientRect();
      if (!peeking('pn') && ev.clientY >= st.bottom - 4 && ev.clientY <= st.bottom + 2 && ev.clientX >= st.left && ev.clientX <= st.right) peek('pn', true);
      else if (peeking('pn') && !menuOpen && !stays('pn', $('pn')) && !$('pn').contains(ev.target) && ev.clientY < p.top - 12) peek('pn', false); }
  });
  $('explorer').addEventListener('mouseenter', () => { held.ex = false; }); $('pn').addEventListener('mouseenter', () => { held.pn = false; }); // once visited, leaving it sends it away
  document.addEventListener('mousedown', ev => { // a click elsewhere sends a held or focused panel away (a click in its own menu does not)
    if (!show.autohide || ev.target.closest('.menu')) return;
    for (const [w, id] of [['ex', 'explorer'], ['pn', 'pn']]) if (peeking(w) && !$(id).contains(ev.target)) { if ($(id).contains(document.activeElement)) document.activeElement.blur(); peek(w, false); }
  }, true);
  $('explorer').addEventListener('focusin', () => { if (show.autohide) peek('ex', true); }); $('pn').addEventListener('focusin', () => { if (show.autohide) peek('pn', true); }); // the keyboard (F2, Tab) reaches an auto-hidden panel too
  const toMenu = ev => !!(ev.relatedTarget && ev.relatedTarget.closest && ev.relatedTarget.closest('.menu')); // focus moving into a menu opened from the panel
  $('explorer').addEventListener('focusout', ev => { if (show.autohide && ev.relatedTarget && !$('explorer').contains(ev.relatedTarget) && !toMenu(ev)) peek('ex', false); });
  $('bar').addEventListener('focusout', ev => { const g = document.querySelector('#bar .rg.open'); if (g && ev.relatedTarget && !g.contains(ev.relatedTarget) && !toMenu(ev)) closeFolds(); }); // Tab out of an open folded group folds it back
  document.addEventListener('click', ev => { // a command run from a revealed ribbon folds it away again (a drop-down or a folded group keeps it open for its menu)
    if (!peeking('bar') || ev.target.closest('#rtabs')) return;
    if (ev.target.closest('#bar') && (ev.target.closest('[data-drop]') || ev.target.closest('.rgf'))) return;
    peek('bar', false);
  });

  // ---- ribbon: tabs of labelled groups (large buttons, small stacked buttons, dropdown buttons); the pinned commands bar keeps the everyday commands in view
  const B = (cmd, icon, label, tip, o = {}) => ({ cmd, icon, label, tip, ...o });
  const MOVE_TIP = 'Copy or Move Attribute\nSelect an attribute to move to another entity. Hold the Ctrl key to copy the attribute.';
  const D = (drop, icon, label, tip, o = {}) => ({ drop, icon, label, tip, ...o });
  const REL_KINDS = [['ident', 'Identifying Relationship'], ['nonid', 'Non-Identifying, Mandatory Relationship'], ['nonido', 'Non-Identifying Optional Relationship'], ['one', 'One-to-One Relationship'],
    ['nm', 'Non-Specific Relationship'], ['vr', 'View Relationship'], ['sx', 'Complete Subtype Group'], ['si', 'Incomplete Subtype Group']];
  // A 16 px picture of each relationship kind (a line with its end marks: dashed when non-identifying, a ring or a bar for the parent, a crow foot, a triangle or a half circle for subtypes).
  const relIcon = v => { const dash = ['nonid', 'nonido', 'vr', 'nm'].includes(v) ? ' stroke-dasharray="2 2"' : '', sub = v === 'sx' || v === 'si';
    return `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true">${sub ? `<path d="M3 11h10M8 11V6"/><path d="M4 6a4 4 0 0 1 8 0z" ${v === 'sx' ? 'fill="currentColor"' : ''}/>` : `<path d="M3 3l10 10"${dash}/>${v === 'ident' ? '<circle cx="3.5" cy="3.5" r="1.8" fill="currentColor"/>' : '<path d="M2 5l3-3"/>'}<path d="M10 14l3-3M13 14l-1-3M12 15l3-4"/>`}</svg>`; };
  const relKindItems = () => REL_KINDS.map(([v, l]) => ({ label: l, run: () => relType(v), icon: relIcon(v), ...(v === 'vr' ? { disabled: () => !(M.views || []).some(isStructured) } : {}) }));
  let examplesCache = { dir: null, files: [] }, projCache = [];
  const refreshProjects = () => api.projectRecent().then(r => { if (r && !r.error) projCache = r.projects; }).catch(() => {});
  const refreshExamples = () => api.examplesList().then(r => { if (r && !r.error) examplesCache = r; }).catch(() => {});
  const DROPS = {
    // (a header row naming the notation, no radio dot on the current kind; the header is known for IE Crow's Feet only, so the other notations get none)
    rel: () => [...(['idef1x', 'martin', 'filtered'].includes(M.notation) ? [] : [{ label: 'IE Crows Feet', head: 1, disabled: () => true }]), ...relKindItems().flatMap((it, i) => (i === 6 ? [{ sep: 1 }, it] : [it]))], // View Relationship stays off until a view exists
    examples: () => {
      const mb = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
      const files = (examplesCache.files || []).slice(0, 60).map(f => ({ label: f.name.replace(/\.(erm|json)$/i, '').replace(/\//g, ' / ') + (/\.json$/i.test(f.name) ? ' (import)' : ''), title: `${f.name} · ${mb(f.size)}`, run: () => CMDS.openExample(f.name) }));
      return [{ label: 'Small retail model: concepts, logical, physical (built in)', run: () => CMDS.openExample('@retail') }, { sep: 1 },
        ...(files.length ? files : [{ label: examplesCache.dir ? 'No .erm or model.json files in the chosen folder' : 'No examples folder chosen yet', disabled: () => true }]),
        ...((examplesCache.files || []).length > 60 ? [{ label: `… ${(examplesCache.files || []).length - 60} more in the folder`, disabled: () => true }] : []), { sep: 1 },
        { label: examplesCache.dir ? 'Change the examples folder…' : 'Choose the examples folder…', run: () => api.examplesChoose().then(r => { if (r && !r.error) examplesCache = r; else if (r && r.error) toast(r.error); }) }];
    },
    layout: () => [...LAYOUT.STYLES.slice(0, 5).map(([v, l]) => ({ label: l, cmd: 'layout_' + v })), { sep: 1 }, ...LAYOUT.STYLES.slice(5).map(([v, l]) => ({ label: l, cmd: 'layout_' + v })), { sep: 1 }, { label: 'Layout Properties…', cmd: 'layoutProps' }],
    // Zoom: the percentages with the current one checked, Fit Model, Fit WorkSpace, Zoom In, Interactive Zoom
    zoom: () => [...[400, 300, 200, 100, 75, 67, 50, 33, 25, 20].map(n => ({ label: n + '%', ...(n === 100 ? { cmd: 'zoom100' } : { run: () => zoomTo(n / 100) }), checked: () => Math.round(V.s * 100) === n, radio: 1 })), { sep: 1 }, { label: 'Fit Model', cmd: 'fit' }, { label: 'Fit WorkSpace', cmd: 'fitWorkspace' }, { sep: 1 }, { label: 'Zoom In', cmd: 'zoomIn' }, { label: 'Interactive Zoom', cmd: 'zoomInteractive', checked: () => mode === 'zoomi' }],
    objStyle: () => entStyleItems(null), // Selection Style (entityeditor.js)
    image: () => [{ label: 'Export Image…', cmd: 'exportImage' }],
    objects: () => DOBUI.objectsMenu(), shapes: () => DOBUI.shapesMenu(), // Insert > Objects and Shapes (diagram-objects-dialogs.js)
    recent: () => recents(),
    windows: () => [...(docs.length ? mru.map((d, i) => ({ label: `${i + 1} ${docLabel(d)}`, checked: () => d === curDoc, run: () => globalThis.activate(d) })) /* the menu engine has an activate of its own */ : [{ label: 'No document is open', disabled: () => true }]), // numbered by recent use, the active one checked (there is no Welcome Page to list first)
      ...(paneLayout !== 'single' && !mdi.on ? [{ sep: 1 }, { label: 'Other diagram window', cmd: 'switchPane' }] : [])], // (the two diagram windows of one document)
    winctl: () => [['Minimize', 'winMin'], ['Restore', 'winRestore'], ['Close', 'winClose'], ['Minimize All', 'winMinAll', () => docs.every(d => d.min)], ['Restore All', 'winRestoreAll', () => !docs.some(d => d.min)], ['Close All', 'winCloseAll']]
      .map(([label, cmd, off]) => ({ label, cmd, ...(off ? { disabled: off } : {}) })),
    projects: () => (projCache.length ? projCache.map(p => ({ label: p.name, title: p.dir, run: () => CMDS.projectOpenRecent(p.dir) })) : [{ label: 'No recent projects yet', disabled: () => true }]),
    align: () => [['Left', 'alignLeft'], ['Top', 'alignTop'], ['Right', 'alignRight'], ['Bottom', 'alignBottom'], ['Centre Vertically', 'alignCenter'], ['Centre Horizontally', 'alignMiddle'], ['Space Vertically', 'distributeV', 3], ['Space Horizontally', 'distributeH', 3]] // all grey with 0-1 objects; two enable the first six, the Space items need three. Centre Vertically = one shared vertical axis
      .map(([label, cmd, n = 2]) => ({ label, cmd, disabled: () => multi.size < n })),
    notation: () => [['IDEF1X', 'notationIdef', () => M.notation === 'idef1x'], ['IE (James Martin)', 'notationMartin', () => M.notation === 'martin'], ['Filtered IE (No FKs)', 'notationFiltered', () => M.notation === 'filtered'], ['IE (Crow\'s Feet)', 'notationIe', () => !['idef1x', 'martin', 'filtered'].includes(M.notation)]].map(([label, c, on]) => ({ label, cmd: c, checked: on, radio: 1 })),
    // Straighten Lines (Central, Vertical, Horizontal, Reset to Natural Docking Side(s); all greyed without a relationship). Central does nothing.
    disposition: () => [['Central', 'lineCentral', 'Ctrl+E'], ['Vertical', 'lineVert', 'Ctrl+L'], ['Horizontal', 'lineHoriz', 'Ctrl+H'], ['Reset to Natural Docking Side(s)', 'lineReset']].map(([label, cmd, key]) => ({ label, cmd, ...(key ? { key } : {}), disabled: () => !selRels().length })),
    select: () => [{ label: 'Select', cmd: 'selectTool', checked: () => !mode, radio: 1 }, { label: 'Select All', key: 'Ctrl+A', cmd: 'selectAll' }, { label: 'Select All Objects of Selected Types', cmd: 'selectTypes', disabled: () => !(sel || multi.size) }],
    importFile: () => [{ label: 'From a SQL File…', cmd: 'importSql' }, { label: 'From a JSON File…', cmd: 'importModelJson' }, { label: 'From a Descriptions (CSV) File…', cmd: 'importDict' }], // (From an ERX File and From External Metadata are not offered)
    // Tools > Export File: three entries plus Export SQL (it repeats the SQL Script button). Export Diagram Metadata stays greyed: its wizard's Export to list is empty, so it cannot finish.
    exportFile: () => [{ label: 'Export Diagram Metadata', disabled: () => true, title: 'Not built: the wizard has an empty Export to list, so nothing can be exported.' }, { label: 'Export SQL…', cmd: 'sql' },
      { label: 'XML File', sub: [{ label: 'Document Type Definition (DTD)', cmd: 'exportDtd' }, { label: 'XML Schema (XSD) Generation', cmd: 'exportXsd' }] },
      { label: 'Export RDF (Turtle)…', cmd: 'exportRdf' }],
    lines: () => [['Elbowed', 'lineOrtho', () => M.lines === 'orthogonal'], ['Straight', 'lineStraight', () => M.lines !== 'orthogonal']].map(([label, c, on]) => ({ label, cmd: c, checked: on, radio: 1 })),
    target: () => optsOf('target').map(([v, t]) => ({ label: t, run: () => setTarget(v), checked: () => tgt() === v, radio: 1 })),
  };
  const RIBBON = [ // by task: what you are doing, not where an old menu kept it
    ['home', 'Home', [
      ['home.project', 'Project', [B('projectNew', 'project', 'New Project', 'A project is a folder with one .adlproj file you open: all three levels, dictionary, glossary, lineage, history (Ctrl+N)', { big: 1 }), B('projectOpen', 'folder', 'Open Project', 'Open a project: pick its .adlproj file and everything in it comes back (Ctrl+O)', { big: 1 }), D('projects', 'recent', 'Recent Projects', 'Projects you opened lately', { big: 1 }), D('examples', 'cloud', 'Examples', 'Start a project from an example', { big: 1 }), B('projectProps', 'props', 'Properties', 'What the project holds, its folder and its history', { big: 1 }), B('projectClose', 'close', 'Close Project', 'Close the project', { big: 1 })]],
      ['home.model-file', 'Model File', [B('new', 'new', 'New Model', 'Create a New Model: draw a blank model, reverse-engineer a database or import one, as a new document (Ctrl+Shift+N)'), B('open', 'open', 'Open Model', 'Open a single model file (Ctrl+Shift+O)'), D('recent', 'recent', 'Open Recent File', 'Recently opened model files'), B('save', 'save', 'Save', 'Save (Ctrl+S): in a project this writes the project files'), B('saveAs', 'saveas', 'Save As', 'Save a copy as a single model file (Ctrl+Shift+S)'), B('closeModel', 'close', 'Close Model', 'Close the active document (asks first when it has unsaved changes)'), B('print', 'doc', 'Print', 'Print the diagram (Ctrl+P)'), B('exit', 'close', 'Exit', 'Close the application')]],
      ['home.clipboard', 'Edit', [B('cut', 'cut', 'Cut', 'Cut the selected entities (Ctrl+X)'), B('copy', 'copy', 'Copy', 'Copy the selected entities, with the relationships between them (Ctrl+C)'), B('paste', 'paste', 'Paste', 'Paste the copied entities (Ctrl+V)'), B('undo', 'undo', 'Undo', 'Undo (Ctrl+Z)'), B('redo', 'redo', 'Redo', 'Redo (Ctrl+Y)')]],
    ]],
    ['design', 'Design', [
      ['design.draw', 'Draw', [D('select', 'select', 'Select', 'Select tool (click, Shift+click for several, or drag a rectangle), Select All, or every object of the selected types (Ctrl+A)', { big: 1 }), B('moveTool', 'move', 'Move', MOVE_TIP), B('addE', 'entity', 'Entity', 'Place entities: click the diagram for each one (Select or Esc to stop)', { big: 1 }), B('addV', 'view', 'View', 'Place a view: click the diagram (with tables selected the view reads them; Select or Esc to stop)', { big: 1 }), B('addAttr', 'attr', 'Attribute', 'Add an attribute to the selected entity', { big: 1 }), D('objects', 'bdo', 'Objects', 'Entity Group, Entity, View, User and Role: choose one, then click the diagram', { big: 1 }), D('rel', 'rel', 'Relationships', 'Draw a relationship: choose a kind, then click the parent and the child', { big: 1 }), D('shapes', 'shapes', 'Shapes', 'Rectangle, Rounded Rectangle, Circle, Pentagon, Hexagon, Octagon, Note, Line, Title Block and Text Block: choose one, then click the diagram', { big: 1 }), B('comments', 'doc', 'Comments', 'Comments on the selected object (Alt+C)', { big: 1 })]],
      ['design.level', 'Level', [B('levelConceptual', 'concept', 'Conceptual', 'Conceptual model'), B('levelLogical', 'entity', 'Logical', 'Logical model'), B('levelPhysical', 'db', 'Physical', 'Physical model'), B('genConcepts', 'concept', 'Generate Concepts', 'Concepts from the logical model'), B('realize', 'entity', 'Create Logical', 'Logical entities from the concepts')]],
      ['design.find', 'Find', [B('find', 'find', 'Find', 'Find an entity, column or view by name (Ctrl+F)', { big: 1 }), B('whereUsed', 'where', 'Find Usages', 'What refers to the selected object', { big: 1 })]],
      ['design.sub-model', 'Submodel', [B('smCreate', 'submodel', 'Create', 'Create a sub model from the selected objects', { big: 1 }), B('smEdit', 'submodel', 'Edit', 'Rename the open sub model and change what it shows'), B('smAddRelated', 'attr', 'Add Related', 'Add everything related to the objects in the open sub model'), B('smDelete', 'delete', 'Delete', 'Delete the open sub model (its entities stay)'), B('smExport', 'doc', 'Export Metadata', 'Save the open sub model\'s columns as CSV')]],
    ]],
    ['arrange', 'Arrange', [
      ['arrange.layout', 'Layout', [D('layout', 'arrange', 'Layout', 'Circular, Hierarchical, Orthogonal, Symmetrical or Tree layout of the selected objects (or all), Global and Increment layout, and Layout Properties', { big: 1 }), D('align', 'align', 'Alignment', 'Align or space out the selected objects', { big: 1 }), B('resize', 'fit', 'Resize', 'Resize Object (Control+R)\nFit the selected objects to their text; drag a grab handle to resize one by hand'), D('disposition', 'lines', 'Straighten Lines', 'Central (Ctrl+E, does nothing), straighten the selected relationship lines vertically (Ctrl+L) or horizontally (Ctrl+H), or put them back on their natural docking sides'), D('lines', 'lines', 'Line Style', 'Straight or elbowed (right-angle) relationship lines'), B('showHidden', 'nav', 'Show Hidden Relationships', 'Show the relationships that were hidden (of the selected entities, or all)')]],
      ['arrange.styles', 'Styles', [B('subStyles', 'props', 'Diagram Styles', 'Colors & Fonts of the diagram: the colour and font of every kind of object (this button and the diagram menu open the same dialog)'), D('objStyle', 'props', 'Selection Style', 'Colors and fonts of the selected entities: background, outline and text colour, or back to the defaults')]],
      ['arrange.zoom', 'Zoom', [D('zoom', 'z100', 'Zoom', 'Zoom\nIncrease/decrease the size of the diagram in the viewspace', { big: 1, main: 'zoomInteractive' }), B('panTool', 'pan', 'Pan', 'Drag the diagram around (or use the middle mouse button)'), B('navRel', 'nav', 'Navigate Relationships', 'Move the selection to the next related entity'), B('redraw', 'sync', 'Refresh', 'Refresh Model (F5)\nRefresh the active window')]],
      ['arrange.window', 'Window', [B('cascade', 'cascade', 'Cascade', 'Arrange the open documents overlapping (with one document: a second diagram window floating over it)'), B('tileH', 'tileh', 'Tile Horizontal', 'Arrange the open documents one above the other (with one document: two diagram windows of it)'), B('tileV', 'tilev', 'Tile Vertical', 'Arrange the open documents side by side (with one document: two diagram windows of it)'), D('winctl', 'close', 'Window Control', 'Minimize, restore or close the document windows', { big: 1 }), D('windows', 'switch', 'Switch Windows', 'Switch between the open documents', { big: 1 }), B('toggleOverview', 'overview', 'Overview Window', 'A small map of the whole diagram', { ico: 1 }), B('toggleZoomWin', 'zoomwin', 'Zoom Window', 'A magnified view around the pointer', { ico: 1 })]],
      ['arrange.display', 'Show', [B('displayOpts', 'types', 'Display Options', 'Display Level and options of the entities: Diagram and Object Display Options', { big: 1 }), B('detailAll', 'types', 'All Attributes', 'Show every attribute of each entity', { ico: 1 }), B('detailKeys', 'attr', 'Keys Only', 'Show only the primary key columns (Primary Key Only): much smaller entities', { ico: 1 }), B('detailNames', 'entity', 'Names Only', 'Show only the entity names', { ico: 1 }), B('toggleTypes', 'types', 'Data Types', 'Show data types in entities', { ico: 1 }), B('toggleVerbs', 'verb', 'Verb Phrases', 'Show verb phrases on relationships', { ico: 1 }), B('toggleExplorer', 'explorer', 'Model Explorer', 'Show the model explorer', { ico: 1 }), B('toggleProps', 'props', 'Properties', 'Show the properties panel', { ico: 1 }), B('toggleStatus', 'status', 'Status Bar', 'Show the status bar', { ico: 1 }), B('toggleRibbon', 'ribbon', 'Collapse Ribbon', 'Show only the ribbon tabs; a tab click shows its commands until one runs (Ctrl+F1, or double-click a tab)', { ico: 1 }), B('toggleAutoHide', 'autohide', 'Auto-hide Panels', 'The explorer and the properties panel stay out of the way and slide in when the pointer reaches the left or the bottom edge', { ico: 1 }), B('toggleFocus', 'focus', 'Focus Mode', 'Only the diagram: the ribbon, the panels and the status bar are hidden until F11 or Exit focus mode (F11)', { ico: 1 }), B('toggleInspector', 'inspector', 'Inspector', 'A panel on the right with every action for the selection (the same actions as its right-click menu)', { ico: 1 }), B('toggleCtxBar', 'ctxbar', 'Context Toolbar', 'A small toolbar above the selection on the diagram: Edit, Attribute, Relate, Color, Usages, Delete', { ico: 1 }), B('toggleSqlPane', 'sql', 'SQL Pane', 'A read-only panel on the right with the SQL of the selection or of the whole model, kept up to date as you edit', { ico: 1 })]],
    ]],
    ['database', 'Database', [
      ['database.target', 'Target', [D('target', 'db', 'Target Database', 'The database the physical model is for', { big: 1 }), D('notation', 'rel', 'Model Notation', 'How relationships are drawn: IDEF1X, IE (James Martin), Filtered IE (No FKs) or IE (Crow\'s Feet)', { big: 1 })]],
      ['database.physical', 'Physical', [B('generatePhysical', 'db', 'Generate Physical Model', 'Make a new independent physical model from the logical model: the wizard asks for its platform, the objects, naming conventions and storage', { big: 1 }), B('addNewPhysical', 'db', 'Add New', 'Add a new physical model: Physical Models lists them, adds one and changes its database', { big: 1 }), B('physicalModels', 'db', 'Physical Models', 'Several named physical models over one logical model: Databricks and Snowflake, or dev, test and prod', { big: 1 }), B('makeIndependent', 'db', 'Make Independent', 'Give the active physical model its own copy of its tables, so it stops following the logical model (Undo reverses it)', { big: 1 })]],
      ['database.denormalization', 'Denormalization', [['dnRollup', 'Roll Up', 'Roll up: a parent table absorbs its child tables (two related tables selected)'], ['dnRolldown', 'Roll Down', 'Roll down: a parent table merges into its child tables (two related tables selected)'], ['dnHsplit', 'Split by Rows', 'Split one table into identical tables (one table selected)'], ['dnVsplit', 'Split by Columns', 'Distribute the columns of one table over several tables (one table selected)'], ['dnMerge', 'Combine Tables', 'Merge unrelated tables with identical keys (two tables selected)'], ['dnColmap', 'Column Remaps', 'Copy a column to another table (select the column in the explorer)']].map(([c, l, t]) => B(c, 'mapping', l, t + '. Physical model only.', { big: 1 }))],
      ['database.objects', 'Objects', [B('procs', 'proc', 'Procedures & Triggers', 'Hand-written procedures, functions and triggers, exported after the tables', { big: 1 }), B('users', 'attr', 'Users & Roles', 'Database users and roles the script can create (SQL Server, Oracle) and tables can grant to', { big: 1 }), B('capacity', 'db', 'Size Estimate', 'How big the tables and their indexes grow, from starting rows, growth and column widths', { big: 1 })]],
    ]],
    ['govern', 'Govern', [
      ['govern.quality', 'Quality', [B('checks', 'validate', 'Validate Model', 'Show the model checks', { big: 1 }), B('goldenThread', 'thread', 'Golden Thread', 'Trace a concept to its entity, columns and physical tables, and check the metadata', { big: 1 })]],
      ['govern.naming', 'Naming', [B('nstUtility', 'doc', 'Apply Naming Convention', 'Translate names with a Naming Convention: writes the physical (or logical) names and leaves the other side alone', { big: 1 }), B('universalNaming', 'doc', 'Find and Replace Names', 'Search for a string, and replace it if you like, in the names, descriptions and default values of the model', { big: 1 }), B('nstEditor', 'doc', 'Naming Convention Editor', 'Create a Naming Convention: case, prefix, suffix and abbreviations per object type', { big: 1 })]],
      ['govern.glossary', 'Dictionary', [B('glossary', 'doc', 'Business Glossary', 'The terms of this project, the columns that use them, and CSV import and export', { big: 1 }), B('bdos', 'bdo', 'Entity Groups', 'Group entities into business objects such as a customer or a policy', { big: 1 }), B('doc', 'doc', 'Data Dictionary', 'The data dictionary table, and our single-file HTML and PDF reports', { big: 1 }), B('typeMap', 'mapping', 'Datatype Mapping Editor', 'How each logical type is written for each database', { big: 1 })]],
      ['govern.lineage', 'Data Lineage', [B('createDataFlow', 'lineage', 'Create Data Flow', 'Create a data flow: drag tables onto its window, then insert transformations and data streams', { big: 1 }), B('dataMovement', 'props', 'Transfer Details', 'Which models feed this model and which it feeds (direct and secondary)', { big: 1 }), B('lineage', 'lineage', 'Mappings and Trace', 'Archos DataLabs: column remaps between systems, upstream and downstream trace, CSV', { big: 1 })]],
      ['govern.options', 'Model Settings', [B('diagramProps', 'props', 'Diagram Properties', 'The name, author, company, version, copyright and description of this file; they appear in the title block, the script header and the reports'), B('modelOptions', 'props', 'Model Options', 'Naming rules and Name Handling for this model'), B('modelProps', 'props', 'Model Properties', 'Security information and custom properties of this model; a physical model also has PreSQL and PostSQL for the script and its Name Handling')]],
    ]],
    ['exchange', 'Exchange', [
      ['exchange.import', 'Import', [B('import', 'import', 'Reverse Engineer', 'Reverse engineer a database', { big: 1 }), D('importFile', 'import', 'Import File', 'Import a SQL file, a model file (JSON) or descriptions (CSV)', { big: 1 }), B('importDataDict', 'doc', 'Import Data Dictionary', 'Add the domains, default values, validation rules, allowed values, user datatypes, custom properties and security information of another model file; choose what happens to a duplicate name', { big: 1 })]],
      ['exchange.export', 'Export', [B('genDb', 'sql', 'Build Database Script', 'Choose the objects and options, then write the SQL script (Build Database Script)', { big: 1 }), B('sql', 'sql', 'SQL Script', 'Export the SQL script for the target database with the saved Build Database Script options', { big: 1 }), D('exportFile', 'xml', 'Export File', 'Export SQL, an XML Schema (XSD) or RDF (Turtle)', { big: 1 }), D('image', 'image', 'Export Image', 'Export the diagram as a PNG, JPEG, GIF, BMP or SVG', { big: 1 }), B('reports', 'doc', 'Generate Reports', 'The Generate Reports wizard: an HTML site or an RTF document for the objects you choose', { big: 1 })]],
      ['exchange.compare', 'Compare', [B('compare', 'compare', 'Compare / Merge', 'Compare with a database, SQL file or another model', { big: 1 }), B('subSync', 'submodel', 'Sync Submodels', 'Copy this model\'s submodels into another model of the file or another model file: create, update or delete them there', { big: 1 })]],
    ]],
    ['team', 'Team', [
      ['team.versions', 'Versions', [B('versions', 'versions', 'Repository', 'Open version control: create or open a repository, commit, history, branches, sync', { big: 1 }), B('repoChanges', 'save', 'Commit', 'Commit changes to the repository', { big: 1 }), B('repoHistory', 'recent', 'History', 'Versions, compare and restore', { big: 1 }), B('repoBranches', 'branch', 'Branches', 'Create, switch and merge branches', { big: 1 }), B('repoSync', 'sync', 'Sync', 'Push and pull', { big: 1 })]],
      ['team.locks', 'Locks', [B('lock', 'lock', 'Lock Entity', 'Lock the selected entity for editing'), B('unlock', 'unlock', 'Unlock Entity', 'Release your lock')]],
      ['team.scripts', 'Scripts', [B('macroNew', 'macro', 'New Script', 'A new, empty automation script in the automation script editor', { big: 1 }), B('macros', 'macro', 'Automation Scripts', 'Run, edit and manage automation scripts (also the Scripts tab of the explorer)', { big: 1 }), B('macroShortcuts', 'macro', 'Manage Shortcuts', 'Choose up to ten automation scripts to show in the Script Shortcuts group of this tab', { big: 1 })]],
      ['team.shortcuts', 'Script Shortcuts', []],
    ]],
    ['help', 'Help', [
      ['help.learn', 'Learn', [B('help', 'help', 'Help Centre', 'Guides for beginners, ideas in plain words, and search (F1)', { big: 1 }), B('helpFirst', 'new', 'First Model', 'A 10-step walk-through: build a small bookshop model and export its SQL', { big: 1 })]],
      ['help.reference', 'Reference', [B('palette', 'find', 'Search Commands', 'Find any command by name and run it (Ctrl+K)', { big: 1 }), B('keys', 'help', 'Shortcuts', 'Keyboard shortcuts', { big: 1 }), B('about', 'about', 'About', 'About Archos DataLabs', { big: 1 })]],
      ['help.options', 'Settings', [B('options', 'props', 'Options', 'Settings for new models, undo, folders and more (options-dialog.js)', { big: 1 })]],
    ]],
  ];
  const QAT = [['projectNew', 'project', 'New project'], ['projectOpen', 'folder', 'Open project'], ['save', 'save', 'Save'], ['undo', 'undo', 'Undo'], ['redo', 'redo', 'Redo']];
  const STATE = { detailAll: () => DISP.detail === 'all', detailKeys: () => DISP.detail === 'keys', detailNames: () => DISP.detail === 'names', tileV: () => paneLayout === 'tileV', tileH: () => paneLayout === 'tileH', cascade: () => paneLayout === 'cascade', selectTool: () => !mode, panTool: () => mode === 'pan', moveTool: () => mode === 'move', addE: () => mode === 'ent', addV: () => mode === 'view', levelConceptual: () => VIEW === 'conceptual', levelLogical: () => VIEW === 'logical', levelPhysical: () => VIEW === 'physical',
    toggleTypes: () => DISP.types, toggleVerbs: () => DISP.verbs, toggleExplorer: () => show.explorer, toggleProps: () => show.props, toggleStatus: () => show.status, toggleRibbon: () => !show.ribbon, toggleAutoHide: () => show.autohide, toggleFocus: () => focus, toggleInspector: () => show.insp, toggleCtxBar: () => show.ctxbar, toggleSqlPane: () => show.sqlp, toggleOverview: () => !$('overview').hidden, toggleZoomWin: () => !$('zoomwin').hidden, rel: () => mode === 'rel' };
  const OFF = { ...dnOff(), subStyles: () => concept(), comments: () => !commentItem(), reports: () => noContent(), // Generate Reports is grey while the model has nothing in it
     makeIndependent: () => isOwned(M) || !M.e.length, generatePhysical: () => !rootOf(M).e.length, addV: () => phys() && !hasViews(tgt(), M), showHidden: () => !hiddenOf().length, paste: () => !CLIP || concept(), cut: () => concept() || !(multi.size || (sel && ent(M, sel))), copy: () => concept() || !(multi.size || (sel && ent(M, sel))), projectClose: () => !repo, projectProps: () => !repo, switchWindow: () => paneLayout === 'single', smCreate: () => !(concept() ? (M.concepts || []).length : M.e.length), smEdit: () => !dgObj(), smAddRelated: () => !dgObj() || concept(), smDelete: () => !dgObj(), smExport: () => !M.e.length, whereUsed: () => !sel || !(ent(viewNow(), sel) || viewById(viewNow(), sel)), navRel: () => !(sel && (ent(M, sel) || conOf(M, sel))), delete: () => !(sel && (ent(M, sel) || relOf(sel) || viewOf(sel) || conOf(M, sel) || crelOf(M, sel))), addAttr: () => !entSel(), resize: () => !(multi.size || entSel()), undo: () => hi <= 0, redo: () => hi >= hist.length - 1, lock: () => !repo || !entSel(), unlock: () => !repo || !entSel(), repoChanges: () => !repo, genConcepts: () => !M.e.length, realize: () => !(M.concepts || []).length };
  const HIDE = { generatePhysical: () => phys() }; // in a physical view the Physical group has only Add New
  const ctl = c => `<button type="button" class="rb${c.big ? ' big' : ''}${c.ico ? ' ico' : ''}" ${c.cmd ? `data-cmd="${c.cmd}"` : `data-drop="${c.drop}" ${c.main ? `data-main="${c.main}" ` : ''}aria-haspopup="true" aria-expanded="false"`} title="${esc(c.tip)}" aria-label="${esc(c.label)}"><svg class="ic"><use href="#i-${c.icon}"/></svg><span class="lb">${esc(c.label)}</span>${c.drop ? '<span class="car">▾</span>' : ''}</button>`;
  function groupHtml([id, title, items]) { // consecutive small buttons stack three to a column
    let out = '', stackBuf = [];
    const flush = () => { if (stackBuf.length) out += `<div class="rcol">${stackBuf.map(ctl).join('')}</div>`; stackBuf = []; };
    for (const c of items) { if (c.big) { flush(); out += `<div class="rcol big">${ctl(c)}</div>`; } else { stackBuf.push(c); if (stackBuf.length === 3) flush(); } }
    flush(); return `<div class="rg" data-g="${id}"><button type="button" class="rb big rgf" aria-haspopup="true" aria-expanded="false" title="${esc(title)}" aria-label="${esc(title)}"><svg class="ic"><use href="#i-${(items[0] || {}).icon || 'props'}"/></svg><span class="rgfl">${esc(title)}</span><span class="car">▾</span></button><div class="rgb">${out}</div><div class="rgt">${esc(title)}</div></div>`;
  }
  // A window too narrow for the tab folds its groups from the right into one button each; the button shows the group's own buttons under it.
  function fitTab() {
    const bar = $('bar'), p = bar.querySelector('.rp.on'); if (!p || (!bar.querySelector('.rg.fold') && p.scrollWidth <= bar.clientWidth)) return; closeFolds(); // the usual case (it all fits) costs one measurement
    bar.querySelectorAll('.rg.fold').forEach(g => g.classList.remove('fold')); const gs = [...p.querySelectorAll('.rg')];
    for (let i = gs.length - 1; i > 0 && p.scrollWidth > bar.clientWidth; i--) gs[i].classList.add('fold');
  }
  function closeFolds() { document.querySelectorAll('#bar .rg.open').forEach(g => { g.classList.remove('open'); g.querySelector('.rgf').setAttribute('aria-expanded', 'false'); const b = g.querySelector('.rgb'); b.style.left = b.style.top = ''; }); }
  function openFold(g) {
    const was = g.classList.contains('open'); closeAll(); closeFolds(); if (was) return;
    const f = g.querySelector('.rgf'), r = f.getBoundingClientRect(), b = g.querySelector('.rgb'); g.classList.add('open'); f.setAttribute('aria-expanded', 'true');
    b.style.left = Math.max(0, Math.min(r.left, innerWidth - b.offsetWidth - 2)) + 'px'; b.style.top = $('bar').getBoundingClientRect().bottom + 'px';
    const first = b.querySelector('button:not(:disabled)'); if (first) first.focus();
  }
  $('bar').addEventListener('click', ev => { const f = ev.target.closest('.rgf'); if (f) openFold(f.closest('.rg')); });
  document.addEventListener('click', ev => { if (!ev.target.closest('.rgf') && !(ev.target.closest('.rg.open > .rgb') && ev.target.closest('[data-drop]'))) closeFolds(); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && document.querySelector('#bar .rg.open')) { const f = document.querySelector('#bar .rg.open .rgf'); closeFolds(); f.focus(); ev.stopPropagation(); } }); // one Esc, one level: a revealed ribbon stays
  addEventListener('resize', () => fitTab());
  let tab = (() => { try { return localStorage.getItem('er.tab') || 'design'; } catch { return 'design'; } })();
  function showTab(name) {
    if (!RIBBON.some(([n]) => n === name)) name = RIBBON[0][0]; tab = name; try { localStorage.setItem('er.tab', name); } catch { /* not remembered */ }
    document.querySelectorAll('#rtabs .rt').forEach(b => { const on = b.dataset.tab === name; b.classList.toggle('on', on); b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; });
    document.querySelectorAll('#bar .rp').forEach(p => { p.classList.toggle('on', p.dataset.tab === name); p.hidden = p.dataset.tab !== name; });
    fitTab();
  }
  function renderRibbon() {
    $('rtabs').innerHTML = RIBBON.map(([n, label]) => `<button type="button" role="tab" class="rt" data-tab="${n}">${esc(label)}</button>`).join('');
    $('bar').innerHTML = RIBBON.map(([n, , groups]) => `<div class="rp" role="tabpanel" data-tab="${n}" hidden>${groups.map(groupHtml).join('')}</div>`).join('')
      + '<select id="reltype" hidden aria-hidden="true">' + ['ident', 'nonid', 'nonido', 'one', 'nm', 'vr', 'sx', 'si', '1:N', '1:1', 'N:M', 'x', 'i'].map(v => `<option value="${v}">${v}</option>`).join('') + '</select>';
    $('reltype').value = 'nonid';
    $('qat').innerHTML = QAT.map(([c, i, l]) => `<button type="button" class="qb" data-qcmd="${c}" title="${esc(l)}" aria-label="${esc(l)}"><svg class="ic"><use href="#i-${i}"/></svg></button>`).join('');
    showTab(tab);
  }
  $('rtabs').addEventListener('click', ev => { const b = ev.target.closest('.rt'); if (b) { closeAll(); const again = b.dataset.tab === tab && peeking('bar'); showTab(b.dataset.tab); if (!show.ribbon) peek('bar', !again); if ($('bar').querySelector(`.rp.on [data-drop=examples]`)) { refreshExamples(); refreshProjects(); } } });
  $('rtabs').addEventListener('dblclick', ev => { if (ev.target.closest('.rt')) setShow('ribbon', !show.ribbon); }); // double-click a tab: collapse or pin the ribbon
  $('rcollapse').addEventListener('click', () => setShow('ribbon', !show.ribbon));
  $('rtabs').addEventListener('keydown', ev => {
    const bs = [...document.querySelectorAll('#rtabs .rt')], i = bs.indexOf(document.activeElement); if (i < 0) return;
    const to = ev.key === 'ArrowRight' ? (i + 1) % bs.length : ev.key === 'ArrowLeft' ? (i + bs.length - 1) % bs.length : ev.key === 'Home' ? 0 : ev.key === 'End' ? bs.length - 1 : -1;
    if (to >= 0) { ev.preventDefault(); bs[to].focus(); showTab(bs[to].dataset.tab); }
  });
  $('qat').addEventListener('click', ev => { const b = ev.target.closest('[data-qcmd]'); if (b && !b.disabled) CMDS[b.dataset.qcmd](); });
  function ribbonState() { // pressed / disabled / hidden / label, recomputed on every redraw
    document.querySelectorAll('#bar [data-cmd],#qat [data-qcmd]').forEach(b => {
      const c = b.dataset.cmd || b.dataset.qcmd;
      if (STATE[c]) { const on = !!STATE[c](); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); }
      const lock = ownedPhys() && ownedLocked(c); // what does not apply to an independent physical model on screen is grey, and the button says why
      b.disabled = lock || !!(OFF[c] && OFF[c]()); // always recomputed from the current view: a command nothing switches off must come back on when the view or the document changes
      if (b.dataset.tip0 === undefined) b.dataset.tip0 = b.title; b.title = lock ? OWNED_TIP : c === 'makeIndependent' && isOwned(M) ? 'The active physical model is already independent of the logical model.' : b.dataset.tip0;
      if (HIDE[c]) b.hidden = !!HIDE[c]();
      if (!docs.length) b.disabled = !EMPTY_OK.has(c); // the empty frame (no document): only what makes or finds one stays on
    });
    document.querySelectorAll('#bar [data-drop]').forEach(b => { b.disabled = !docs.length && !['recent', 'projects', 'examples', 'windows'].includes(b.dataset.drop); }); // Switch Windows stays on
    document.querySelectorAll('#bar [data-drop=rel]').forEach(b => b.classList.toggle('on', mode === 'rel'));
    document.querySelectorAll('#bar [data-drop=select]').forEach(b => { b.classList.toggle('on', !mode); b.setAttribute('aria-pressed', !mode); });
    document.querySelectorAll('#bar [data-cmd=addE] .lb').forEach(l => { l.textContent = concept() ? 'Concept' : phys() ? 'Table' : 'Entity'; l.parentElement.setAttribute('aria-label', l.textContent); });
    document.querySelectorAll('#bar [data-cmd=addE]').forEach(b => { b.title = concept() ? 'Place concepts: click the diagram for each one (Select or Esc to stop)' : 'Place entities: click the diagram for each one (Select or Esc to stop)'; });
    if (!document.querySelector('#bar .rg.open')) fitTab(); // a label that changed width (Entity, Table, Concept) may change what fits
  }
  // ---- popup engine: one stack of open menus (a menu, then its submenu ...)
  let stack = [];
  const popup = (items, x, y, level) => {
    const el = document.createElement('div'); el.className = 'menu'; el.setAttribute('role', 'menu'); el.dataset.level = level;
    const live = typeof items === 'function' ? items() : items;
    const html = live.map((it, i) => it.cell ? `<div class="mi mcell" role="menuitem" tabindex="-1" data-i="${i}" title="${esc(it.label)}"><i class="sw" style="background:${esc(it.swatch)}"></i></div>` : it.sep ? '<div class="msep" role="separator"></div>' : `<div class="mi${it.disabled && it.disabled() ? ' off' : ''}${it.head ? ' mhead' : ''}" role="menuitem${it.radio ? 'radio' : it.checked ? 'checkbox' : ''}" tabindex="-1" data-i="${i}"${it.checked ? ` aria-checked="${!!it.checked()}"` : ''}${it.disabled && it.disabled() ? ' aria-disabled="true"' : ''}${it.sub ? ' aria-haspopup="true"' : ''}${it.title ? ` title="${esc(it.title)}"` : ''}>
      <span class="mk">${it.checked && it.checked() ? (it.radio ? '●' : '✓') : it.icon || ''}</span><span class="ml">${it.swatch ? `<i class="sw" style="background:${it.swatch}"></i>` : ''}${esc(it.label)}</span><span class="mkey">${it.sub ? '▸' : esc(it.key || '')}</span></div>`);
    el.innerHTML = html.map((h, i) => (live[i].cell ? (live[i - 1] && live[i - 1].cell ? '' : '<div class="mgrid">') + h + (live[i + 1] && live[i + 1].cell ? '' : '</div>') : h)).join(''); // swatches sit in a grid (the colour gallery: two rows of ten)
    document.body.appendChild(el);
    const r = el.getBoundingClientRect(); // keep it on screen
    el.style.left = Math.max(0, Math.min(x, innerWidth - r.width - 2)) + 'px'; el.style.top = Math.max(0, Math.min(y, innerHeight - r.height - 2)) + 'px';
    el._items = live; stack.push(el); return el;
  };
  function closeFrom(level) { while (stack.length > level) stack.pop().remove(); }
  function closeAll() { closeFrom(0); document.querySelectorAll('[data-drop][aria-expanded=true],#insp [aria-expanded=true],#ctxbar [aria-expanded=true],#wsp[aria-expanded=true]').forEach(b => b.setAttribute('aria-expanded', 'false')); }
  const enabled = el => [...el.querySelectorAll('.mi:not(.off)')];
  const itemOf = (el, n) => el._items[n.dataset.i];
  function focusItem(n) { if (n) n.focus(); }
  function openSub(el, n) {
    const it = itemOf(el, n); if (!it.sub || n.classList.contains('off')) return null;
    closeFrom(+el.dataset.level + 1);
    const r = n.getBoundingClientRect(), p = popup(it.sub, r.right - 2, r.top - 2, +el.dataset.level + 1), q = p.getBoundingClientRect();
    if (q.left < r.right - 4 && r.left - q.width + 2 >= 0) p.style.left = (r.left - q.width + 2) + 'px'; // no room on the right: open on the left so the submenu does not cover its parent item
    return p;
  }
  function activate(el, n) {
    const it = itemOf(el, n);
    if (n.classList.contains('off')) return;
    if (it.sub) { const p = openSub(el, n); if (p) focusItem(enabled(p)[0]); return; }
    const back = document.activeElement; closeAll(); runItem(it);
    if (back && back.blur) back.blur();
  }
  function runItem(it) { try { const out = it.cmd ? CMDS[it.cmd]() : track(it.run()); if (out && out.catch) out.catch(e => toast(e.message || String(e))); } catch (e) { toast(e.message || String(e)); } } // a menu item, an inspector row or a context toolbar button
  function contextMenu(items, x, y, anchor) { closeAll(); if (SH.menuHook) items = SH.menuHook(items); const p = popup(items, x, y, 0); if (anchor) anchor.setAttribute('aria-expanded', 'true'); focusItem(enabled(p)[0]); }
  // ---- a dropdown button opens a menu under itself
  function dropdown(btn) {
    const open = btn.getAttribute('aria-expanded') === 'true'; closeAll(); if (open) return;
    const r = btn.getBoundingClientRect(); contextMenu(DROPS[btn.dataset.drop](), r.left, r.bottom, btn);
  }
  document.addEventListener('click', ev => {
    const db = ev.target.closest('[data-drop]'), mi = ev.target.closest('.menu .mi');
    if (db) { if (db.dataset.main && !ev.target.closest('.car') && ev.detail !== 0) { closeAll(); CMDS[db.dataset.main](); return; } dropdown(db); return; } // a split button: its face runs the tool, its arrow opens the menu (a keyboard press opens the menu)
    if (mi) { activate(mi.closest('.menu'), mi); return; }
    if (stack.length) closeAll();
  });
  document.addEventListener('mouseover', ev => {
    const mi = ev.target.closest('.menu .mi');
    if (mi && !mi.classList.contains('off')) { const el = mi.closest('.menu'); closeFrom(+el.dataset.level + 1); focusItem(mi); if (itemOf(el, mi).sub) openSub(el, mi); }
  });
  document.addEventListener('keydown', ev => {
    const mi = ev.target.closest && ev.target.closest('.menu .mi'), k = ev.key; if (!mi) return;
    const el = mi.closest('.menu'), stop = () => { ev.preventDefault(); ev.stopPropagation(); }, list = enabled(el), at = list.indexOf(mi);
    if (k === 'Escape') { stop(); if (stack.length > 1) { closeFrom(stack.length - 1); const parent = stack[stack.length - 1]; focusItem(parent.querySelector('.mi[aria-haspopup]:focus') || [...parent.querySelectorAll('.mi[aria-haspopup]')].pop()); } else { const a = document.querySelector('[data-drop][aria-expanded=true]'); closeAll(); if (a) a.focus(); } }
    else if (k === 'ArrowDown') { stop(); focusItem(list[(at + 1) % list.length]); }
    else if (k === 'ArrowUp') { stop(); focusItem(list[(at + list.length - 1) % list.length]); }
    else if (k === 'Home') { stop(); focusItem(list[0]); } else if (k === 'End') { stop(); focusItem(list[list.length - 1]); }
    else if (k === 'Enter' || k === ' ') { stop(); activate(el, mi); }
    else if (k === 'ArrowRight') { if (itemOf(el, mi).sub) { stop(); const p = openSub(el, mi); if (p) focusItem(enabled(p)[0]); } }
    else if (k === 'ArrowLeft') { if (+el.dataset.level > 0) { stop(); closeFrom(stack.length - 1); const parent = stack[stack.length - 1]; focusItem([...parent.querySelectorAll('.mi[aria-haspopup]')].pop()); } }
    else if (k === 'Tab') closeAll();
  }, true);
  addEventListener('blur', () => { closeAll(); closeFolds(); }); addEventListener('resize', closeAll);

  // ---- context menus on the diagram and the explorer
  // What the model-level menus share. Labels for these menus are all here. Items whose feature this app does not have are left out: Export RDF (Turtle),
  // Comments on the model, Generate Physical Model, Insert Text Block / Title Block / User / Role / Shape, cross-file mappings, Resize.
  const macrosSub = () => [...(typeof macSaved !== 'undefined' ? macSaved : []).map(m => ({ label: m.name, run: () => macEdit('s:' + m.id, true) })), ...(typeof macSaved !== 'undefined' && macSaved.length ? [{ sep: 1 }] : []), { label: 'Automation Scripts…', cmd: 'macros' }];
  const noContent = () => !M.e.length && !(M.views || []).length && !(M.concepts || []).length; // the items greyed on an empty model
  const printItem = { label: 'Print Model…', key: 'Ctrl+P', cmd: 'print', disabled: () => noContent() };
  const toolItems = [{ label: 'Compare and Merge Utility…', cmd: 'compare' }, { label: 'Apply Naming Convention…', cmd: 'nstUtility', disabled: () => noContent() }, { label: 'XML Schema Generation…', cmd: 'exportXsd' }];
  const folderToggle = key => ({ label: X.open.has(key) ? 'Collapse' : 'Expand', run: () => { X.open.has(key) ? X.open.delete(key) : X.open.add(key); exRender(); } });
  const toolsSync = [toolItems[0], { label: 'Submodel Synch Utility…', cmd: 'subSync' }, toolItems[1], toolItems[2]]; // Compare, Submodel Synch, Naming Standards, XML Schema
  const modelComments = { label: 'Comments…', key: 'Alt+C', cmd: 'diagramProps' }; // the model's comments are the Description of Diagram Properties
  const modelItems = () => [ // the model node (Logical)
    { label: 'Validate Logical Model…', cmd: 'checks', disabled: () => noContent() },
    { label: 'Generate Physical Model…', cmd: 'generatePhysical', disabled: () => !M.e.length },
    { label: 'Add New Physical Model…', cmd: 'physicalModels' },
    { sep: 1 }, ...toolsSync,
    { sep: 1 },
    { label: 'Export Model Metadata…', run: () => CMDS.smExport(true) },
    { label: 'Export RDF (Turtle)…', cmd: 'exportRdf' },
    { label: 'Transfer Details…', cmd: 'dataMovement', disabled: () => noContent() },
    { sep: 1 },
    { label: 'Create Submodel…', cmd: 'smCreate', disabled: () => noContent() },
    { sep: 1 },
    { label: 'Automation Scripts', sub: macrosSub() },
    { label: 'Add/Remove Script Shortcuts', cmd: 'macroShortcuts' },
    { sep: 1 },
    { label: 'Model Options…', cmd: 'modelOptions' },
    { label: 'Model Properties…', cmd: 'modelProps' },
    { label: 'Generate Reports…', cmd: 'reports', disabled: () => noContent() },
    printItem,
    modelComments,
    { sep: 1 },
    { label: X.shut ? 'Expand' : 'Collapse', run: () => { X.shut = !X.shut; exRender(); } },
  ];
  const areaItems = id => [ // a subject area row (Main Model, and a submodel's menu)
    { label: 'Create Submodel…', cmd: 'smCreate', disabled: () => noContent() },
    { label: 'Edit Submodel…', cmd: 'smEdit', disabled: () => !id },
    { label: 'Delete Submodel', cmd: 'smDelete', disabled: () => !id },
    ...(id ? [] : [modelComments]),
    { sep: 1 },
    { label: 'Export Metadata…', cmd: 'smExport' },
    { label: 'Export RDF (Turtle)…', cmd: 'exportRdf' },
    { sep: 1 },
    ...(id ? [] : [{ label: 'Generate Physical Model…', cmd: 'generatePhysical', disabled: () => noContent() }]), // the Main Model row has it; a submodel's menu has none
    { label: 'Build Database Script…', cmd: 'genDb', disabled: () => !phys() || noContent() },
    { label: 'Size Estimate…', cmd: 'capacity', disabled: () => !phys() || noContent() },
    { label: 'Generate Reports…', cmd: 'reports', disabled: () => noContent() },
    { sep: 1 }, ...toolsSync,
    { sep: 1 },
    printItem,
    { sep: 1 },
    folderToggle('area:' + id),
  ];
  const folderItems = h => [ // a folder row: the folders offer New ... and Expand / Collapse
    ...(h.dataset.sec === 'bdos' ? [{ label: 'New Entity Group…', run: () => DOBUI.openBdo(null) }] : h.dataset.sec === 'shapes' ? [{ label: 'New Shape…', run: () => DOBUI.shapesMenu()[0].run() }] : []),
    ...(h.dataset.sec === 'users' ? [{ label: 'New Database User…', cmd: 'users' }] : h.dataset.sec === 'roles' ? [{ label: 'New Database Role…', cmd: 'users' }] : h.dataset.sec === 'views' ? [{ label: 'New View…', cmd: 'addV', disabled: () => phys() && !hasViews(tgt(), M) }] : []),
    folderToggle(h.dataset.sec),
  ];
  const physItems = () => [ // the physical model's own row, the items of its tree menu this app has
    { label: 'Rename Physical Model…', cmd: 'renamePhysical' },
    { label: 'Delete Model', cmd: 'deletePhysical', disabled: () => pmList().length < 2 },
    { label: 'Validate Physical Model…', cmd: 'checks', disabled: () => noContent() },
    { label: 'Add New Physical Model…', cmd: 'physicalModels' },
    toolItems[0], { label: 'Submodel Synch Utility…', cmd: 'subSync' }, toolItems[1], toolItems[2],
    { sep: 1 },
    { label: 'Export Model Metadata…', run: () => CMDS.smExport(true) },
    { sep: 1 },
    { label: 'Change Database Platform…', cmd: 'changePlatform' },
    { label: 'Build Database Script…', cmd: 'genDb', disabled: () => !phys() || noContent() },
    { label: 'Size Estimate…', cmd: 'capacity', disabled: () => !phys() || noContent() },
    { label: 'Transfer Details…', cmd: 'dataMovement', disabled: () => noContent() }, // (Data Source Mappings is not built)
    { sep: 1 },
    { label: 'Create Submodel…', cmd: 'smCreate', disabled: () => noContent() },
    { sep: 1 },
    { label: 'Automation Scripts', sub: macrosSub() },
    { label: 'Add/Remove Script Shortcuts', cmd: 'macroShortcuts' },
    { sep: 1 },
    { label: 'Model Options…', cmd: 'modelOptions' },
    { label: 'Model Properties…', cmd: 'modelProps' },
    { label: 'Generate Reports…', cmd: 'reports', disabled: () => noContent() },
    printItem,
    { label: 'Comments…', key: 'Alt+C', cmd: 'pmComments' },
    { sep: 1 },
    { label: X.shut ? 'Expand' : 'Collapse', run: () => { X.shut = !X.shut; exRender(); } },
  ];
  const nodeMenuFor = t => { // the explorer's model, subject-area and folder rows
    const area = t.closest('[data-dgsel]'), h = t.closest('[data-sec]'), sub = t.closest('[data-subf]');
    if (area) { showDiagram(area.dataset.dgsel); draw(); return areaItems(area.dataset.dgsel); }
    if (h) return folderItems(h);
    if (sub) { const k = sub.dataset.akey, tog = { label: X.open.has(k) ? 'Collapse' : 'Expand', run: () => { X.open.has(k) ? X.open.delete(k) : X.open.add(k); exRender(); } }; return sub.dataset.subf === 'rels' ? [{ label: 'New Relationship…', run: () => relType('nonid'), disabled: () => concept() }, tog] : [{ label: 'New Entity…', cmd: 'addE' }, tog]; } // (New Entity... / Collapse; New Entity starts placing an entity on the diagram; the folders are always listed, so Collapse folds the whole subject area)
    const ss = t.closest('[data-subsec]'); if (ss) { const k = ss.dataset.subsec; return [{ label: X.open.has(k) ? 'Collapse' : 'Expand', run: () => { X.open.has(k) ? X.open.delete(k) : X.open.add(k); exRender(); } }]; } // Attributes and Keys
    if (t.closest('[data-node=model]')) return phys() ? physItems() : modelItems();
    return null;
  };
  const objectItems = (id, ev) => (ent(M, id) ? entityItems(id) : conOf(M, id) ? conceptItems(id) : relOf(id) ? relItems(id, ev) : clusterOf(M, id) ? clusterItems(id) : viewOf(id) ? viewItems(id) : (M.vr || []).some(x => x.id === id) ? viewRelItems(id) : [{ label: 'Delete', run: () => CMDS.delete() }]);
  // The actions for a selection, as its right-click menu lists them (the inspector and the context toolbar read these): nothing selected is the model's
  // menu; several objects share the actions every one of them has, run as the first one's (Align, Delete and the like act on the whole selection).
  const itemsFor = ids => {
    const one = id => (!ent(M, id) && !conOf(M, id) && !relOf(id) && !clusterOf(M, id) && !viewOf(id) && !(M.vr || []).some(x => x.id === id) && DOBUI.menuFor(id)) || objectItems(id);
    const lists = ids.length ? ids.map(one) : [(phys() ? physItems() : modelItems()).filter(i => !/^(Expand|Collapse)$/.test(i.label))], labels = l => new Set(l.filter(i => !i.sep).map(i => i.label)), rest = lists.slice(1).map(labels);
    const out = lists[0].filter(i => i.sep || rest.every(s => s.has(i.label)));
    return (SH.menuHook ? SH.menuHook(out) : out).filter((i, n, a) => !i.sep || (n > 0 && n < a.length - 1 && !a[n - 1].sep)); // no separator first, last or twice
  };
  const commentItem = () =>(sel ? objectItems(sel).find(i => i.key === 'Alt+C') : null);
  const canvasItems = ev => [ // the empty diagram's menu
    { label: 'Select', cmd: 'selectTool' },
    { label: 'Find…', key: 'F4', cmd: 'find' },
    { sep: 1 },
    { label: concept() ? 'Insert Concept' : 'Insert Entity', run: () => placeAt(ev.clientX, ev.clientY, 'ent') }, // (the object goes where the menu opened)
    { label: 'Insert View', run: () => placeAt(ev.clientX, ev.clientY, 'view'), disabled: () => concept() || (phys() && !hasViews(tgt(), M)) },
    { label: 'Insert Relationship', sub: relKindItems().slice(0, 6), disabled: () => concept() },
    { label: 'Show All Hidden Relationships', run: () => CMDS.showHidden(true), disabled: () => !hiddenOf().length },
    { label: 'Insert Subtype Group', sub: relKindItems().slice(6), disabled: () => concept() },
    ...DOBUI.canvasItems(ev),
    { sep: 1 },
    { label: 'Create Submodel…', cmd: 'smCreate', disabled: () => noContent() },
    { label: 'Edit Submodel…', cmd: 'smEdit', disabled: () => !dgObj() },
    { sep: 1 },
    { label: 'Model', sub: [ // the whole-model commands
      { label: 'Model Properties…', cmd: 'modelProps' }, { label: 'Model Options…', cmd: 'modelOptions' }, { sep: 1 },
      { label: 'Validate Model…', cmd: 'checks', disabled: () => noContent() }, { label: 'Add New Physical Model…', cmd: 'physicalModels' }, { label: 'Generate Physical Model…', cmd: 'generatePhysical', disabled: () => !M.e.length }, { sep: 1 },
      toolItems[0], { label: 'Submodel Synch Utility…', cmd: 'subSync', disabled: () => noContent() }, toolItems[1], { sep: 1 }, toolItems[2]] },
    { label: 'Generate Reports…', cmd: 'reports', disabled: () => noContent() },
    { sep: 1 },
    { label: 'Diagram and Object Display Options…', cmd: 'displayOpts' },
    { label: 'Zoom Level', sub: [{ label: 'Zoom In', cmd: 'zoomIn' }, { label: 'Zoom Out', cmd: 'zoomOut' }, { label: 'Actual Size', cmd: 'zoom100' }, { label: 'Fit to Window', cmd: 'fit' }] },
    { label: 'Zoom Window', key: 'F8', cmd: 'toggleZoomWin' },
    { sep: 1 },
    { label: 'Automation Scripts', sub: macrosSub() },
    { label: 'Add/Remove Script Shortcuts', cmd: 'macroShortcuts' },
    { sep: 1 }, toolItems[0], { label: 'Submodel Synch Utility…', cmd: 'subSync', disabled: () => noContent() }, toolItems[1], toolItems[2],
    { label: 'Build Database Script…', cmd: 'genDb', disabled: () => !phys() || noContent() }, // grey in the logical model
    { label: 'Export RDF (Turtle)…', cmd: 'exportRdf' },
    { sep: 1 },
    { label: 'Colors & Fonts…', run: () => openFonts(), disabled: () => concept() },
    { label: 'Align Entities', sub: DROPS.align().slice(0, 6).map(i => ({ ...i, label: i.label.replace('Centre', 'Center') })) }, // six items spelled Center; no Space items
    { label: 'Auto-Arrange', cmd: 'arrange' }, // stays on purpose: the Diagram tab has no button for it
    { sep: 1 },
    { label: 'Cut', key: 'Shift+Delete', cmd: 'cut', disabled: () => OFF.cut() },
    { label: 'Copy', key: 'Ctrl+C', cmd: 'copy', disabled: () => OFF.copy() },
    { label: 'Paste', key: 'Ctrl+V', cmd: 'paste', disabled: () => !CLIP || concept() },
    { sep: 1 },
    printItem,
  ];
  const hiddenOf = id => M.r.filter(r => r.hid && r.hid.includes(curDg || '') && (!id || r.p === id || r.c === id)); // the relationships hidden in the diagram on screen
  const entityItems = id => [ // items this app has no feature for are left out (the physical view says Table where the logical one says Entity)
    { label: phys() ? 'Edit Table…' : 'Edit Entity…', run: () => { pick(id); openEe(id); }, disabled: () => multi.size > 1 },
    { label: 'Add Attribute', run: () => { sel = id; panel(); draw(); CMDS.addAttr(); } },
    curDg ? { label: 'Remove Entity', run: () => { sel = id; const g = dgObj(); g.objs = g.objs.filter(o => o.id !== id); sel = null; commit(); panel(); draw(); } } // (a submodel's menu has Remove Entity instead of Delete Entity: the entity leaves the submodel, not the model)
      : { label: phys() ? 'Delete Table' : 'Delete Entity', run: () => { sel = id; CMDS.delete(); } },
    { label: phys() ? 'Table Color and Font Settings' : 'Entity Color and Font Settings', sub: [...entStyleItems(id), { sep: 1 }, { label: 'Entity Header Color…', run: () => { pick(id); setShow('props', true); const c = $('pn').querySelector('[data-f=ecol]'); if (c) c.focus(); } }] },
    { label: 'Align Entities', sub: [['Left', 'alignLeft'], ['Top', 'alignTop'], ['Right', 'alignRight'], ['Bottom', 'alignBottom'], ['Center Vertical', 'alignCenter'], ['Center Horizontal', 'alignMiddle'], ['Space Evenly Vertically', 'distributeV', 3], ['Space Evenly Horizontally', 'distributeH', 3]].map(([label, c, n]) => ({ label, run: () => CMDS[c](), disabled: () => multi.size < (n || 2) })) }, // eight items in this order; Space Evenly needs three entities, the rest two. Center Vertical = one x centre, Center Horizontal = one y centre
    ...(phys() ? [{ label: 'Table Reshaping', sub: dnMenu() }] : []), // physical model only
    { label: 'Find Usages…', run: () => { pick(id); CMDS.whereUsed(); }, disabled: () => multi.size > 1 },
    { label: 'Resize', key: 'Ctrl+R', run: () => { pick(id); CMDS.resize(); } },
    { label: 'Comments…', key: 'Alt+C', run: () => { pick(id); CMDS.entComments(); }, disabled: () => multi.size > 1 },
    { label: 'Add to Entity Group…', run: () => { pick(id); openBd(id); } },
    { label: 'Remove From Entity Group', run: () => DOBUI.removeFromBdo(id), disabled: () => !(M.bdo || []).some(b => b.ents.includes(id)) }, // grey unless the entity belongs to one
    { label: 'Show Hidden Relationships', run: () => { pick(id); CMDS.showHidden(); }, disabled: () => !hiddenOf(id).length }, // grey unless a relationship of this table is hidden in this diagram
    { label: 'Select Relationships', sub: [['Incoming Relationships', r => r.c === id], ['Outgoing Relationships', r => r.p === id && r.c !== id]].map(([label, f]) => ({ label, run: () => { const ids = DG.rels(ctx()).filter(f).map(r => r.id); multi.clear(); ids.forEach(i => multi.add(i)); sel = ids[0]; panel(); draw(); }, disabled: () => !DG.rels(ctx()).some(f) })) }, // selects the relationship LINES where the table is the child / the parent, grey when there are none
    { label: 'Remove from This Diagram', run: () => { sel = id; const g = dgObj(); g.objs = g.objs.filter(o => o.id !== id); sel = null; commit(); panel(); draw(); }, disabled: () => !dgObj() },
    { sep: 1 },
    { label: 'Create Submodel…', run: () => { pick(id); CMDS.smCreate(); } },
    { label: 'Create Procedure', sub: [{ label: 'Scripted Procedure…', run: () => { pick(id); CMDS.newProc(id); }, disabled: () => concept() || !phys() }, { label: 'Templated Procedure…', disabled: () => true }] }, // two items; Templated is not built; Scripted Procedure is live in the physical view only and Scripted Trigger is grey in both (a trigger is made from Model > Procedures & Triggers)
    { label: 'Create Trigger', sub: [{ label: 'Scripted Trigger…', run: () => { pick(id); CMDS.newTrigger(id); }, disabled: () => true }, { label: 'Templated Trigger…', disabled: () => true }] },
    { label: 'Create View', run: () => entCreateView(id), disabled: () => concept() || (phys() && !hasViews(tgt(), M)) },
    { sep: 1 },
    { label: 'Apply To Submodel(s)…', run: () => { pick(id); CMDS.applyToSubmodels(); }, disabled: () => concept() },
    { sep: 1 },
    { label: 'Automation Scripts', sub: macrosSub() },
    { label: 'Add/Remove Script Shortcuts', cmd: 'macroShortcuts' },
    { sep: 1 },
    { label: 'Compare and Merge Utility…', run: () => CMDS.compare() },
    { label: 'Submodel Synch Utility…', cmd: 'subSync' },
    { label: 'Apply Naming Convention…', cmd: 'nstUtility' },
    { label: 'Build Database Script…', run: () => CMDS.genDb(), disabled: () => !phys() },
    { label: 'Generate Reports…', run: () => CMDS.reports() },
    { label: 'XML Schema Generation…', run: () => CMDS.exportXsd() },
    { sep: 1 },
    { label: 'Lock for Editing', run: () => { sel = id; panel(); CMDS.lock(); }, disabled: () => !repo },
    { sep: 1 },
    { label: 'Cut', key: 'Ctrl+X', run: () => { if (!multi.has(id)) { multi.clear(); sel = id; } CMDS.cut(); } },
    { label: 'Copy', key: 'Ctrl+C', run: () => { if (!multi.has(id)) { multi.clear(); sel = id; } CMDS.copy(); } },
    { label: 'Paste', key: 'Ctrl+V', run: () => CMDS.paste(), disabled: () => !CLIP },
  ];
  const relItems = (id, ev) => { // the line's menu (items this app has no feature for are left out)
    const r = relOf(id), line = f => () => { f(r); commit(); draw(); }, onBend = !!(ev && ev.target.dataset && ev.target.dataset.bi !== undefined), bi = onBend ? +ev.target.dataset.bi : -1, go = e => { pick(e); reveal(e); };
    return [
      { label: 'Layout Relationship', sub: [{ label: 'Elbowed', run: line(x => { x.ls = 'elbow'; delete x.bd; }), checked: () => DG.lineStyle(ctx(), r) === 'orthogonal', radio: 1 }, { label: 'Straight', run: line(x => { x.ls = 'straight'; }), checked: () => DG.lineStyle(ctx(), r) === 'straight', radio: 1 }] },
      { label: 'Straighten Relationship Line', run: line(x => { x.ls = 'straight'; delete x.bd; }) },
      { label: 'Relationship Color', sub: [{ label: 'Edit Settings…', run: () => openRelColor(id) }, { label: 'Set Relationship(s) to Use Submodel Defaults', run: line(x => { delete x.col; delete x.cinh; }), disabled: () => !r.col && !r.cinh }, { label: 'Inherit Relation Color From Parent Entity Color', run: line(x => { delete x.col; x.cinh = true; }), disabled: () => !!r.cinh }] },
      { label: 'Reset To Default Docking Position', /* enabled on a line with nothing to reset */ run: line(x => { delete x.dk; delete x.bd; }) },
      { label: 'Remove Bend', run: line(x => { x.bd.splice(bi, 1); if (!x.bd.length) delete x.bd; }), disabled: () => !onBend },
      { label: 'Remove All Bends', run: line(x => { delete x.bd; }) },
      { sep: 1 },
      { label: 'Comments…', key: 'Alt+C', run: () => { pick(id); openRe(id, 'note'); } },
      { label: 'Navigate to Parent', run: () => go(r.p) }, { label: 'Navigate to Child', run: () => go(r.c) },
      { sep: 1 },
      { label: 'Automation Scripts', sub: macrosSub() },
      { label: 'Add/Remove Script Shortcuts', cmd: 'macroShortcuts' },
      { sep: 1 },
      { label: 'Apply To Submodel(s)…', run: () => { pick(id); CMDS.applyToSubmodels(); } }, // (a relationship is drawn where both its ends are, so this adds its two ends)
      { sep: 1 },
      { label: 'Compare and Merge Utility…', cmd: 'compare' },
      { label: 'Submodel Synch Utility…', cmd: 'subSync' },
      { label: 'Build Database Script…', run: () => CMDS.genDb(), disabled: () => !phys() },
      { label: 'Generate Reports…', run: () => CMDS.reports() },
      { sep: 1 }, // the Edit group last
      { label: r.sc ? 'Edit Subtype Group…' : reName('Edit'), run: () => { pick(id); openRe(id); } },
      { label: reName('Delete'), run: () => { sel = id; CMDS.delete(); } },
      ...(curDg ? [{ label: 'Hide Relationship(s)', run: () => hideRelationship(id) }] : []), // only in a submodel
      { label: 'Edit Rolenames…', run: () => { pick(id); openRoleName(id); }, disabled: () => r.card === 'N:M' || !!r.sc },
      { label: 'Set Verb Position To Default', run: line(x => { delete x.vpos; }) },
    ];
  };
  const clusterItems = id => [ // right-click the cluster symbol
    { label: 'Edit Subtype Group…', run: () => { pick(id); openSc(id); } },
    { label: 'Delete Subtype Group', run: () => { sel = id; CMDS.delete(); } },
    { label: 'Comments…', key: 'Alt+C', run: () => { pick(id); CMDS.entComments(); } }, // (Reset To Default Docking Position and Layout Relationship > are not built)
    { sep: 1 },
    { label: 'Subtype Group Color…', run: () => { pick(id); setShow('props', true); const c = $('pn').querySelector('[data-f=sccol]'); if (c) c.focus(); } },
    { sep: 1 },
    { label: 'Compare and Merge Utility…', cmd: 'compare' }, { label: 'Submodel Synch Utility…', cmd: 'subSync' }, // (the cluster menu has them)
    { label: 'Build Database Script…', run: () => CMDS.genDb(), disabled: () => !phys() }, { label: 'Generate Reports…', run: () => CMDS.doc() },
  ];
  const viewItems = id => [ // right-click a view
    { label: 'Edit Database View…', run: () => { pick(id); openVe(id); } },
    { label: 'Delete Database View', run: () => { sel = id; CMDS.delete(); } },
    { sep: 1 },
    { label: 'Remove from This Diagram', run: () => { const g = dgObj(); g.objs = g.objs.filter(o => o.id !== id); sel = null; commit(); panel(); draw(); }, disabled: () => !dgObj() },
    { label: 'Create Submodel…', run: () => { pick(id); CMDS.smCreate(); } },
    { sep: 1 },
    { label: 'Generate Reports…', run: () => CMDS.doc() },
  ];
  const viewRelItems = id => { const r = M.vr.find(x => x.id === id), go = e => { pick(e); reveal(e); }; return [ // a view relationship has no Edit item
    { label: 'Navigate to Parent', run: () => go(r.p) }, { label: 'Navigate to Child', run: () => go(r.c) },
    { sep: 1 },
    { label: 'Delete Relationship', run: () => { sel = id; CMDS.delete(); } },
  ]; };
  const conceptItems = id => [
    { label: 'Show in Logical Model', run: () => { pick(id); $('viewmode').value = 'logical'; $('viewmode').dispatchEvent(new Event('change')); }, disabled: () => !conOf(M, id).e },
    { label: 'Create Logical Entity', run: () => { pick(id); realizeConcept(M, conOf(M, id)); commit(); panel(); }, disabled: () => !!conOf(M, id).e },
    { sep: 1 }, { label: 'Delete', run: () => { sel = id; CMDS.delete(); } },
  ];
  const pick = id => { sel = id; mode = pend = null; panel(); draw(); };
  onCanvas('contextmenu', ev => ev.preventDefault()); // the menu opens from canvasMenu when the right button is released without a drag (a right-drag pans)
  const canvasMenu = ev => {
    const dm = DOBUI.menuAt(ev); if (dm) return contextMenu(dm, ev.clientX, ev.clientY); // a shape, line, title or text block, a user or role symbol, a Business Data Object frame
    const g = ev.target.closest('[data-e],[data-r],[data-v],[data-c],[data-cr],[data-sc],[data-vw]'), id = g && (g.dataset.e || g.dataset.r || g.dataset.v || g.dataset.c || g.dataset.cr || g.dataset.sc || g.dataset.vw);
    if (id) { pick(id); contextMenu(objectItems(id, ev), ev.clientX, ev.clientY); } else contextMenu(canvasItems(ev), ev.clientX, ev.clientY);
  };

  // ---- explorer
  const X = { shut: false, open: new Set(['bdos', 'shapes', 'views', 'dnmaps', 'dd-doms', 'dd-terms', 'areas', 'concepts', 'crels', 'area:']), cols: new Set(), filter: '', tab: 'model' };
  function reveal(id) { // bring an object to the middle of the diagram
    const cr = crelOf(M, id), o = ent(M, id) || viewOf(id) || conOf(M, id), r = M.r.find(x => x.id === id);
    const mid = (a, b) => (a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : null);
    const at = o ? P(o) : cr ? mid(conOf(M, cr.a), conOf(M, cr.b)) : r ? mid(P(ent(M, r.p)), P(ent(M, r.c))) : DOBUI.at(id);
    if (!at) return;
    V.tx = cv.clientWidth / 2 - (at.x + 90) * V.s; V.ty = cv.clientHeight / 2 - (at.y + 40) * V.s; applyView();
  }
  let dupN; // names that two owners both use (a reverse engineering of several schemas): the tree writes owner.name for them
  const dups = () => dupN || (dupN = (() => { const seen = new Map(), out = new Set(); for (const e of M.e) { if (!e.sc) continue; const k = (phys() ? tname(e) : e.n).toLowerCase(), o = seen.get(k); if (o === undefined) seen.set(k, e.sc); else if (o !== e.sc) out.add(k); } return out; })());
  const nm = e => { const n = phys() ? tname(e) : e.n; return e.sc && dups().has(n.toLowerCase()) ? `${e.sc}.${n}` : n; }, cn = a => (phys() ? cname(a) : a.n);
  const locked = id => !!(repo && repo.locks && repo.locks[id]);
  function treeHtml() {
    const M = physModel(); // the physical model shows the tables its Denormalization Mappings leave
    const q = X.filter.trim().toLowerCase(), hit = s => !q || String(s).toLowerCase().includes(q);
    const sec = (key, title, rows, total) => {
      const open = q ? true : X.open.has(key);
      return `<div class="ex-sec"><div class="ex-h" data-sec="${key}" role="treeitem" aria-expanded="${open}" tabindex="0"><span class="tw">${open ? '▾' : '▸'}</span>${esc(title)} <span class="hint">${total}</span></div>${open ? rows.join('') : ''}</div>`;
    };
    if (concept()) { // the conceptual level: concepts (↔ linked to a logical entity, ○ not yet) and the relationships between them
      const cs = M.concepts || [], crs = M.crels || [], nameOfC = id => (conOf(M, id) || { n: '?' }).n;
      const crow = cs.filter(c => hit(c.n)).map(c => `<div class="ex-row con${sel === c.id ? ' on' : ''}" data-sel="${esc(c.id)}" data-kind="concept" role="treeitem" aria-selected="${sel === c.id}" tabindex="0"><span class="k ${c.e ? 'lnk' : 'unl'}" title="${c.e ? 'Linked to a logical entity' : 'Not linked yet'}">${c.e ? '↔' : '○'}</span>${esc(c.n)}</div>`);
      const rrow = crs.filter(r => hit(nameOfC(r.a)) || hit(nameOfC(r.b)) || hit(r.v1 || '') || hit(r.v2 || '')).map(r => `<div class="ex-row${sel === r.id ? ' on' : ''}" data-sel="${esc(r.id)}" data-kind="crel" role="treeitem" tabindex="0">${esc(nameOfC(r.a))} → ${esc(nameOfC(r.b))} <span class="hint">${esc(r.v1 || r.card)}</span></div>`);
      const careas = [{ id: '', n: 'Main diagram' }, ...(M.diagrams || [])].filter(x => hit(x.n)).map(x => `<div class="ex-row${(curDg || '') === x.id ? ' on' : ''}" data-dgsel="${esc(x.id)}" role="treeitem" tabindex="0">${esc(x.n)}</div>`);
      return `<div class="ex-root" data-node="model"><span class="tw">${X.shut ? '▸' : '▾'}</span><b>${esc(M.name || (cur ? base(cur) : 'Untitled'))}</b> <span class="hint">conceptual</span></div>` + (X.shut ? '' : sec('concepts', 'Concepts', crow, cs.length) + sec('crels', 'Relationships', rrow, crs.length) + sec('areas', 'Subject areas', careas, (M.diagrams || []).length + 1));
    }
    const entRow = e => {
      const open = X.cols.has(e.id) || (q && e.a.some(a => hit(a.n)) && !hit(e.n));
      const cols = open ? e.a.filter(a => !q || hit(a.n) || hit(e.n)).map(a => `<div class="ex-row col${sel === e.id ? ' of' : ''}" data-sel="${esc(e.id)}" data-col="${esc(a.id)}" role="treeitem"><span class="k ${a.pk ? 'pk' : a.fk ? 'fk' : ''}">${a.pk ? 'PK' : a.fk ? 'FK' : '·'}</span>${esc(cn(a))} <span class="hint">${esc(type(M, a))}</span></div>`).join('') : '';
      return `<div class="ex-row ent${sel === e.id ? ' on' : ''}" data-sel="${esc(e.id)}" data-kind="entity" role="treeitem" aria-expanded="${open}" aria-selected="${sel === e.id}" tabindex="0"><span class="tw" data-tw="${esc(e.id)}">${e.a.length ? (open ? '▾' : '▸') : ''}</span>${esc(nm(e))}${locked(e.id) ? ' <span class="lk" title="Locked">🔒</span>' : ''}</div>${cols}`;
    };
    const nameOf = id => { const e = ent(M, id); return e ? nm(e) : '?'; };
    const relRow = r => `<div class="ex-row${sel === r.id ? ' on' : ''}" data-sel="${esc(r.id)}" data-kind="rel" role="treeitem" tabindex="0">${esc(nameOf(r.p))} → ${esc(nameOf(r.c))} <span class="hint">${r.sub ? 'subtype' : esc(relCardText(r))}</span></div>`;
    const views = (M.views || []).filter(v => hit(v.n)).map(v => `<div class="ex-row${sel === v.id ? ' on' : ''}" data-sel="${esc(v.id)}" data-kind="view" role="treeitem" tabindex="0">${esc(v.n)}</div>`);
    const procs = (M.procs || []).filter(p => hit(p.n)).map(p => `<div class="ex-row" data-px="${esc(p.id)}" role="treeitem" tabindex="0" title="Edit">${esc(p.n)} <span class="hint">${esc(p.kind)}${p.e && ent(M, p.e) ? ' on ' + esc(ent(M, p.e).n) : ''}</span></div>`);
    // The Attributes and Keys folders of the tree: every attribute as `attribute  Entity`, every key as `PK1.Entity`; collapsed until opened (a big model lists nothing it was not asked for).
    const subFolder = (key, title, items) => { const open = q ? true : X.open.has(key); return `<div class="ex-subf" data-subsec="${esc(key)}" role="treeitem" aria-expanded="${open}" tabindex="0"><span class="tw">${open ? '▾' : '▸'}</span>${title} <span class="hint">${items.length}</span></div>${open ? items.filter(([, html]) => !q || hit(html.replace(/<[^>]*>/g, ' '))).map(x => x[1]).join('') : ''}`; };
    const keyNames = e => [...(e.a.some(a => a.pk) ? [e.pkn || 'PK' + String(e.no || '')] : []), ...(e.ak || []).map(k => k.n), ...(e.idx || []).filter(k => !k.uq).map(k => k.n)].filter(Boolean);
    // Subject areas -> entities (-> columns) and the relationships among them. The main diagram holds everything.
    const opened = repo ? repo.dir : cur; if (X.seen !== opened) { X.seen = opened; if ((M.diagrams || []).length) X.open.delete('area:'); } // a model with subject areas starts with the areas listed and the all-entities one collapsed
    const areas = [{ d: { id: '', n: 'Main diagram' }, depth: 0 }, ...submodelTree(M, undefined)].map(({ d, depth }) => {
      const inD = id => !d.id || d.objs.some(o => o.id === id), key = 'area:' + d.id;
      const es = M.e.filter(e => inD(e.id)), rs = M.r.filter(r => inD(r.p) && inD(r.c));
      const shownE = es.filter(e => hit(e.n) || hit(tname(e)) || e.a.some(a => hit(a.n))), shownR = rs.filter(r => hit(nameOf(r.p)) || hit(nameOf(r.c)));
      if (q && !hit(d.n) && !shownE.length && !shownR.length) return '';
      const open = q ? true : X.open.has(key), body = !open ? '' : `<div class="ex-sub" data-subf="ents" data-akey="${key}">Entities <span class="hint">${shownE.length}</span></div>${shownE.map(entRow).join('')}${subFolder(key + ':attrs', 'Attributes', shownE.flatMap(e => e.a.map(a => [e, `<div class="ex-row col" data-sel="${esc(e.id)}" data-col="${esc(a.id)}" role="treeitem" tabindex="0"><span class="k ${a.pk ? 'pk' : a.fk ? 'fk' : ''}">${a.pk ? 'PK' : a.fk ? 'FK' : '·'}</span>${esc(cn(a))} <span class="hint">${esc(nm(e))}</span></div>`])))}${subFolder(key + ':keys', 'Keys', shownE.flatMap(e => keyNames(e).map(k => [e, `<div class="ex-row col" data-sel="${esc(e.id)}" role="treeitem" tabindex="0">${esc(k)}.${esc(nm(e))}</div>`])))}<div class="ex-sub" data-subf="rels" data-akey="${key}">Relationships <span class="hint">${shownR.length}</span></div>${shownR.map(relRow).join('')}`;
      return `<div class="ex-row area${(curDg || '') === d.id ? ' on' : ''}" data-dgsel="${esc(d.id)}" role="treeitem" aria-expanded="${open}" tabindex="0"${depth ? ` style="margin-left:${depth * 14}px"` : ''}><span class="tw" data-aw="${esc(key)}">${open ? '▾' : '▸'}</span>${esc(d.n)} <span class="hint">${es.length} entities</span></div>${body}`;
    }).filter(Boolean);
    return `<div class="ex-top" role="treeitem" aria-label="Model">Model</div><div class="ex-root" data-node="model"><span class="tw">${X.shut ? '▸' : '▾'}</span><b>${esc(M.name || (cur ? base(cur) : 'Untitled'))}</b> <span class="hint">${esc(VIEW)} · ${esc(tgt())}</span></div>`
      + (X.shut ? '' : sec('areas', 'Subject areas', areas, (M.diagrams || []).length + 1)
      + DOBUI.sections(sec, hit, M) // Business Data Objects and Shapes under the model (diagram-objects-dialogs.js)
      + sec('views', 'Views', views, (M.views || []).length)
      + (phys() || (M.procs || []).length ? sec('procs', 'Procedures and triggers', procs, (M.procs || []).length) : '')
      + (phys() && (M.dn || []).length ? sec('dnmaps', 'Table Reshaping', dnSectionRows(), M.dn.length) : ''))
      ;
  }
  // Data Dictionary: the things that are defined once and reused across the model.
  function dictHtml() {
    const q = X.filter.trim().toLowerCase(), hit = s => !q || String(s).toLowerCase().includes(q), gl = M.glossary || [], tm = Object.values(M.typemap || {}).reduce((c, m) => c + Object.keys(m).length, 0);
    const terms = gl.filter(t => hit(t.term)).map(t => `<div class="ex-row" data-gl="1" role="treeitem" tabindex="0" title="Open the Business Glossary"><span class="tw"></span>${esc(t.term)} <span class="hint">${esc(t.status || '')}</span></div>`);
    return ddTree(q) // the dictionary's own tree (dictionary-dialogs.js); below it: glossary terms, datatype mappings
      + sec('dd-terms', 'Business glossary terms', terms, gl.length)
      + `<div class="ex-row" data-tmap="1" role="treeitem" tabindex="0" title="Open the datatype mapping editor"><span class="tw"></span>Datatype mappings <span class="hint">${tm} override${tm === 1 ? '' : 's'}</span></div>`
      + `<p class="ex-more"><button type="button" data-gl="1">Open Business Glossary…</button></p>`;
  }
  const lineageHtml = () => lnTreeHtml(); // the tree is drawn by data-flow-dialogs.js
  const macrosHtml = () => (typeof macroTreeHtml === 'function' ? macroTreeHtml() : ''); // the tree is drawn by automation-ui.js
  function exRender() {
    const ex = $('explorer'); if (ex.hidden) return;
    const keepScroll = ex.querySelector('.ex-body') ? ex.querySelector('.ex-body').scrollTop : 0, hadFocus = document.activeElement && document.activeElement.id === 'ex-filter';
    const was = document.activeElement, spot = was && was.tabIndex >= 0 && ex.contains(was) ? [...was.attributes].filter(a => a.name.startsWith('data-')).map(a => `[${a.name}="${CSS.escape(a.value)}"]`).join('') : ''; // a re-render must not drop the keyboard focus (F2, arrow keys); every tab names its rows with its own data- attributes
    ex.innerHTML = `<div class="ex-tabs" role="tablist">${[['model', 'Model'], ['dict', 'Dictionary'], ['lineage', 'Lineage'], ['macros', 'Scripts']].map(([k, t]) => `<button type="button" role="tab" class="${X.tab === k ? 'on' : ''}" aria-selected="${X.tab === k}" data-extab="${k}">${t}</button>`).join('')}</div>`
      + (X.tab === 'model' || X.tab === 'dict' ? `<input id="ex-filter" type="search" placeholder="Filter (Ctrl+F)" value="${esc(X.filter)}" aria-label="Filter the explorer" autocomplete="off">` : '')
      + `<div class="ex-body" role="tree">${X.tab === 'model' ? treeHtml() : X.tab === 'dict' ? dictHtml() : X.tab === 'lineage' ? lineageHtml() : macrosHtml()}</div>`;
    ex.querySelector('.ex-body').scrollTop = keepScroll;
    if (hadFocus) { const f = $('ex-filter'); f.focus(); f.setSelectionRange(f.value.length, f.value.length); } else if (spot) { const n = ex.querySelector(spot); if (n) n.focus(); }
  }
  const exMenuFor = row => {
    const id = row.dataset.sel, kind = row.dataset.kind;
    if (row.dataset.col) return phys() ? [{ label: 'Column Remaps…', run: () => { dnSetCol(row.dataset.col); CMDS.dnColmap(); }, disabled: () => !dnCan('colmap') }] : null; // (the column menu of the physical explorer)
    if (kind === 'entity' && !ent(M, id)) return [{ label: 'Table Reshaping', sub: dnMenu() }]; // a table a mapping made: no logical entity behind it
    if (kind === 'entity') return entityItems(id);
    if (kind === 'concept') return conceptItems(id);
    if (kind === 'crel') return [{ label: 'Delete', run: () => { sel = id; CMDS.delete(); } }];
    if (kind === 'rel') return [{ label: reName('Edit'), run: () => { pick(id); openRe(id); } }, { label: reName('Delete'), run: () => { sel = id; CMDS.delete(); } }];
    if (kind === 'view') return [{ label: 'Delete', run: () => { sel = id; CMDS.delete(); } }];
    if (kind === 'bdo' || kind === 'shape') return DOBUI.menuFor(id);
    return null;
  };
  $('explorer').addEventListener('click', ev => {
    const t = ev.target;
    if (t.closest('[data-extab]')) { X.tab = t.closest('[data-extab]').dataset.extab; exRender(); if (X.tab === 'lineage') lnTabOpened(); return; }
    const px1 = t.closest('[data-px]'); if (px1) return openPx({ id: px1.dataset.px });
    if (t.closest('[data-gl]')) return CMDS.glossary();
    if (t.closest('[data-tmap]')) return CMDS.typeMap();
    const dm = t.closest('[data-dom]'); if (dm) { sel = null; openSections.add('domains'); panel(); setShow('props', true); return; }
    if (t.closest('[data-mac]')) return CMDS.macros();
    const ss = t.closest('[data-subsec]'); if (ss) { const k = ss.dataset.subsec; X.open.has(k) ? X.open.delete(k) : X.open.add(k); return exRender(); }
    const h = t.closest('[data-sec]'); if (h) { const k = h.dataset.sec; X.open.has(k) ? X.open.delete(k) : X.open.add(k); return exRender(); }
    const aw = t.closest('[data-aw]'); if (aw) { const k = aw.dataset.aw; X.open.has(k) ? X.open.delete(k) : X.open.add(k); return exRender(); }
    const dg = t.closest('[data-dgsel]'); if (dg) { X.open.add('area:' + dg.dataset.dgsel); showDiagram(dg.dataset.dgsel); return draw(); }
    const tw = t.closest('[data-tw]'); if (tw) { const id = tw.dataset.tw; X.cols.has(id) ? X.cols.delete(id) : X.cols.add(id); return exRender(); }
    const dn = t.closest('[data-dn]'); if (dn) return dnEdit(dn.dataset.dn);
    const row = t.closest('[data-sel]'); if (row) { dnSetCol(row.dataset.col); pick(row.dataset.sel); reveal(row.dataset.sel); }
  });
  $('explorer').addEventListener('dblclick', ev => { const row = ev.target.closest('.ent[data-sel]'); if (row && ent(M, row.dataset.sel)) openEe(row.dataset.sel); }); // a double-click on an entity opens the Entity Editor; the twisty shows its columns
  $('explorer').addEventListener('contextmenu', ev => {
    const row = ev.target.closest('[data-sel]'), items = row ? exMenuFor(row) : X.tab === 'model' || X.tab === 'dict' ? nodeMenuFor(ev.target) : null; if (!items) return; ev.preventDefault();
    if (row) { dnSetCol(row.dataset.col); pick(row.dataset.sel); } contextMenu(items, ev.clientX, ev.clientY);
  });
  $('explorer').addEventListener('input', ev => { if (ev.target.id === 'ex-filter') { X.filter = ev.target.value; exRender(); } });
  $('explorer').addEventListener('keydown', ev => {
    const row = ev.target.closest('[data-sel],[data-sec],[data-dgsel]'); if (!row) return;
    const rows = [...$('explorer').querySelectorAll('.ex-row[tabindex],.ex-h')], at = rows.indexOf(row);
    if (ev.key === 'ArrowDown') { ev.preventDefault(); if (rows[at + 1]) rows[at + 1].focus(); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); if (rows[at - 1]) rows[at - 1].focus(); }
    else if (ev.key === 'Home' || ev.key === 'End') { ev.preventDefault(); const to = ev.key === 'Home' ? rows[0] : rows[rows.length - 1]; if (to) to.focus(); } // the ends of a long list (no row is left out of it)
    else if (ev.key === 'PageDown' || ev.key === 'PageUp') { ev.preventDefault(); const to = rows[Math.max(0, Math.min(rows.length - 1, at + (ev.key === 'PageDown' ? 15 : -15)))]; if (to) to.focus(); }
    else if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); row.click(); }
    else if (ev.key === 'Delete' && row.dataset.sel) { pick(row.dataset.sel); if (ev.shiftKey) { ev.stopPropagation(); ev.preventDefault(); if (!OFF.cut()) CMDS.cut(); } else CMDS.delete(); } // Shift+Delete is Cut
  });

  // ---- Golden thread: concept -> entity -> physical objects, the completeness checks, and the traceability export
  let gtList = [], gtAt = null;
  function gtRender() {
    const chk = USE.threadCheck(M), lv = chk.levels;
    $('gt-sum').innerHTML = `<span class="lv">Conceptual ${lv.conceptual}</span><span class="lv">Logical ${lv.logical}</span><span class="lv">Physical ${lv.physical}</span><span class="lv">${chk.passed} of ${chk.total} checks pass</span>`
      + chk.checks.map(c => `<span class="ck ${c.ok ? 'ok' : 'bad'}" title="${esc(c.ok ? '' : c.sample.join(', ') + (c.count > c.sample.length ? ' …' : ''))}">${c.ok ? '✓' : '✗'} ${esc(c.name)}${c.ok ? '' : ` (${c.count} of ${c.of})`}</span>`).join('');
    const q = lc0($('gt-q').value.trim()), items = (M.concepts && M.concepts.length ? M.concepts.map(c => ({ id: c.id, n: c.n, kind: 'concept' })) : M.e.map(e => ({ id: e.id, n: e.n, kind: 'entity' }))).filter(x => !q || lc0(x.n).includes(q));
    gtList = items; if (!gtAt || !gtList.some(x => x.id === gtAt)) gtAt = gtList[0] && gtList[0].id;
    $('gt-list').innerHTML = gtList.map(x => `<li data-id="${esc(x.id)}" class="${x.id === gtAt ? 'on' : ''}">${esc(x.n)}</li>`).join('');
    gtTrace();
  }
  const lc0 = s => String(s).toLowerCase();
  function gtTrace() {
    const t = gtAt && USE.thread(M, gtAt); if (!t) { $('gt-trace').innerHTML = '<p class="hint">Nothing to show.</p>'; return; }
    const e = t.entity, c = t.concept, tag = o => Object.entries(o || {}).map(([k, v]) => (v ? `${k}=${v}` : k)).join(', ');
    $('gt-trace').innerHTML = `${c ? `<div class="gt-step con"><h4>Conceptual</h4><b>${esc(c.n)}</b>${c.d ? `<div>${esc(c.d.length > 400 ? c.d.slice(0, 399) + '…' : c.d)}</div>` : '<div class="hint">No description.</div>'}</div><div class="gt-arrow">▼ linked</div>` : '<div class="gt-step con"><h4>Conceptual</h4><span class="hint">No concept is linked to this entity.</span></div>'}
      ${e ? `<div class="gt-step"><h4>Logical</h4><b>${esc(e.n)}</b> ${e.kind ? `<span class="hint">(${esc(e.kind)})</span>` : ''}${e.sub ? ` · subdomain ${esc(e.sub)}` : ''}${e.steward ? ` · steward ${esc(e.steward)}` : ''}${e.ref ? `<div class="hint">Standards: ${esc(e.ref)}</div>` : ''}${e.tags ? `<div class="hint">Tags: ${esc(tag(e.tags))}</div>` : ''}<div>${t.columns.length} attribute(s), ${t.relationships.length} relationship(s)</div></div><div class="gt-arrow">▼ implemented as</div>
      <div class="gt-step phy"><h4>Physical</h4>Databricks <code>${esc(t.physical.databricks)}</code><br>Snowflake <code>${esc(t.physical.snowflake)}</code></div>
      <table><tr><th>Attribute (logical)</th><th>Glossary term</th><th>Column</th><th>Databricks</th><th>Snowflake</th><th>Key</th></tr>${t.columns.map(x => `<tr><td>${esc(x.logical)}</td><td>${esc(x.term)}</td><td><code>${esc(x.physical)}</code></td><td>${esc(x.databricks)}</td><td>${esc(x.snowflake)}</td><td>${esc(x.key)}</td></tr>`).join('')}</table>` : ''}`;
  }
  function openThread() { if (!M.e.length) return toast('The model has no entities yet.'); gtAt = (sel && (conOf(M, sel) || ent(M, sel))) ? sel : null; $('gt-q').value = ''; gtRender(); $('gt').showModal(); }
  $('gt-q').addEventListener('input', gtRender);
  $('gt-list').addEventListener('click', ev => { const li = ev.target.closest('li[data-id]'); if (li) { gtAt = li.dataset.id; gtRender(); } });
  $('gt-close').addEventListener('click', () => $('gt').close());
  $('gt-show').addEventListener('click', () => { const t = gtAt && USE.thread(M, gtAt); if (!t) return; $('gt').close(); const toLevel = l => { if (VIEW !== l) { $('viewmode').value = l; $('viewmode').dispatchEvent(new Event('change')); } }; if (t.concept && concept()) { pick(t.concept.id); reveal(t.concept.id); } else if (t.entity) { if (concept()) toLevel('logical'); pick(t.entity.id); reveal(t.entity.id); } });
  $('gt-csv').addEventListener('click', async () => { const r = await api.exportText({ name: `${(M.name || 'model').replace(/[^\w.-]+/g, '_')}-golden-thread.csv`, text: USE.threadCsv(M) }); if (r && r.error) toast(r.error); else if (r) toast(`Saved ${base(r.path)}.`, true); });

  // ---- Find and Where Used
  let found = [], foundAt = 0;
  const KIND = { entity: 'Entity', column: 'Column', view: 'View', concept: 'Concept', domain: 'Domain', system: 'System' };
  function goTo(item) { // select the thing and bring it into view; a concept needs the conceptual level, an entity the logical or physical one
    const toLevel = l => { if (VIEW !== l) { $('viewmode').value = l; $('viewmode').dispatchEvent(new Event('change')); } };
    if (item.kind === 'concept') { toLevel('conceptual'); pick(item.id); reveal(item.id); }
    else if (item.kind === 'entity' || item.kind === 'column') { const id = item.kind === 'column' ? item.entityId : item.id; if (concept()) toLevel('logical'); pick(id); X.cols.add(id); reveal(id); }
    else if (item.kind === 'view') { if (concept()) toLevel('logical'); pick(item.id); reveal(item.id); }
    else if (item.kind === 'domain') { sel = null; openSections.add('domains'); if (concept()) toLevel('logical'); panel(); setShow('props', true); toast('Domains are listed in the properties panel.', true); }
    else if (item.kind === 'system') CMDS.lineage();
    else if (item.kind === 'flow') CMDS.lineage();
    else if (item.kind === 'diagram') { showDiagram(item.id); draw(); }
    else if (item.kind === 'relationship') { pick(item.id); reveal(item.id); }
  }
  function findRender() {
    const q = $('find-q').value; found = USE.find(viewNow(), q); foundAt = Math.min(foundAt, Math.max(0, found.length - 1));
    $('find-list').innerHTML = found.map((f, i) => `<li role="option" data-i="${i}" class="${i === foundAt ? 'on' : ''}"><span class="kb">${KIND[f.kind]}</span>${esc(f.label)}</li>`).join('');
    $('find-n').textContent = found.length ? `${found.length} match${found.length === 1 ? '' : 'es'}. Enter goes to the highlighted one.` : 'Nothing has that name.';
    $('find-go').disabled = $('find-where').disabled = !found.length;
  }
  function openFind() { $('find-q').value = ''; foundAt = 0; findRender(); $('find').showModal(); $('find-q').focus(); }
  const findGo = () => { const f = found[foundAt]; if (f) { $('find').close(); goTo(f); } };
  $('find-q').addEventListener('input', () => { foundAt = 0; findRender(); });
  $('find-q').addEventListener('keydown', ev => { if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); foundAt = Math.max(0, Math.min(found.length - 1, foundAt + (ev.key === 'ArrowDown' ? 1 : -1))); findRender(); const on = $('find-list').querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' }); } else if (ev.key === 'Enter') { ev.preventDefault(); findGo(); } });
  $('find-list').addEventListener('click', ev => { const li = ev.target.closest('li'); if (li) { foundAt = +li.dataset.i; findGo(); } });
  $('find-go').addEventListener('click', findGo); $('find-close').addEventListener('click', () => $('find').close());
  $('find-where').addEventListener('click', () => { const f = found[foundAt]; if (f) { $('find').close(); openWhere(f.kind === 'column' ? f.id : f.id); } });
  let whereTree = null;
  function whereRender() { // Where Used: a tree of the models; a node expands to its Owner and Definition
    const t = whereTree, open = $('where-subonly').checked; if (!t) { $('where-tree').innerHTML = ''; return; }
    const li = (txt, kids = '', cls = '') => `<li class="${cls}">${esc(txt)}${kids ? `<ul>${kids}</ul>` : ''}</li>`, props = o => li(`Owner: ${o.owner}`) + li(`Definition: ${o.def}`), node = (txt, o) => `<li><details><summary>${esc(txt)}</summary><ul>${props(o)}</ul></details></li>`; // a node with properties starts collapsed
    const group = li(`Entity Group: ${t.groups.length ? t.groups.join(', ') : '[None]'}`, '', t.groups.length ? '' : 'dim');
    const lg = (t.logical ? node(`Entity Name: ${t.logical.name}`, t.logical) : group) + t.subs.filter(s => s.uses || !open).map(s => li(`Submodel: ${s.name}`, '', s.uses ? '' : 'dim')).join('');
    const target = v => ([...$('target').options].find(o => o.value === v) || {}).textContent || v;
    $('where-tree').innerHTML = `<ul><li><b>Find Usages</b><ul>${li('Logical', lg)}${t.physical.map(p => li(`${p.name} (${target(p.target)})`, t.logical && p.cur ? group : node(`Table Name: ${p.table}`, p), t.logical && p.cur ? 'cur' : '')).join('')}</ul></li></ul>`;
  }
  $('where-subonly').addEventListener('change', whereRender); $('where-cancel').addEventListener('click', () => $('where').close()); $('where-help').addEventListener('click', () => openHelp('diagram'));
  function openWhere(id) {
    const w = id && USE.whereUsed(viewNow(), id, VIEW === 'physical'); if (!w) return toast('Select an entity or view first.');
    whereTree = w.tree || null; whereRender();
    $('where-title').textContent = `Find Usages: ${w.title}`; $('where-none').hidden = w.uses.length > 0;
    $('where-list').innerHTML = w.uses.map((u, i) => `<li data-i="${i}"><span class="kb">${esc(u.kind)}</span>${esc(u.label)}</li>`).join(''); $('where-list')._uses = w.uses;
    $('where').showModal();
  }
  $('where-list').addEventListener('click', ev => { const li = ev.target.closest('li'); if (!li) return; const u = $('where-list')._uses[+li.dataset.i]; $('where').close(); goTo(u.kind === 'column' || u.kind === 'index' ? { kind: 'entity', id: u.id } : u); });
  $('where-close').addEventListener('click', () => $('where').close());
  // Navigate Relationships: each press moves the selection to the next entity related to the current one
  let navFrom = null, navAt = 0;
  function navigate() {
    const from = navFrom && (sel === navFrom.cur) ? navFrom.from : sel; if (!from) return toast('Select an entity first.');
    const rel = concept() ? (M.crels || []).filter(r => r.a === from || r.b === from).map(r => (r.a === from ? r.b : r.a)) : M.r.filter(r => r.p === from || r.c === from).map(r => (r.p === from ? r.c : r.p));
    const ids = [...new Set(rel)].filter(i => i !== from); if (!ids.length) return toast('Nothing is related to it.');
    navAt = navFrom && navFrom.from === from ? (navAt + 1) % ids.length : 0; const to = ids[navAt]; navFrom = { from, cur: to }; pick(to); reveal(to);
  }
  // ---- Overview window (the whole diagram, with the part on screen outlined) and Zoom window (a magnified view around the pointer)
  function toggleFloat(id) { const el = $(id); el.hidden = !el.hidden; if (!el.hidden) floatsRender(); update(); }
  document.addEventListener('click', ev => { const x = ev.target.closest('[data-close]'); if (x) { $(x.dataset.close).hidden = true; update(); } });
  const sizeOfObj = o => (conOf(M, o.id) ? { w: DG.cW(o), h: DG.cH(o) } : viewOf(o.id) ? { w: DG.vW(ctx(), o), h: DG.vH(ctx(), o) } : { w: DG.wOf(ctx(), o), h: DG.H(o) });
  function overviewRender() {
    const b = DG.bounds(ctx()); const svg = $('ov-svg'), W = svg.clientWidth || 220, Hh = 140;
    if (!b) { svg.innerHTML = ''; svg._map = null; return; }
    const pad = 20, x0 = b.x0 - pad, y0 = b.y0 - pad, bw = b.x1 - b.x0 + 2 * pad, bh = b.y1 - b.y0 + 2 * pad, k = Math.min(W / bw, Hh / bh), ox = (W - bw * k) / 2, oy = (Hh - bh * k) / 2;
    const objs = concept() ? (M.concepts || []) : [...DG.entities(ctx()), ...DG.views(ctx())];
    const boxes = objs.map(o => { const p = P(o), z = sizeOfObj(o); return `<rect class="ovb${o.id === sel || multi.has(o.id) ? ' sel' : ''}" x="${ox + (p.x - x0) * k}" y="${oy + (p.y - y0) * k}" width="${Math.max(2, z.w * k)}" height="${Math.max(2, z.h * k)}"/>`; }).join('');
    const vx = (-V.tx / V.s - x0) * k + ox, vy = (-V.ty / V.s - y0) * k + oy, vw = cv.clientWidth / V.s * k, vh = cv.clientHeight / V.s * k;
    svg.innerHTML = boxes + `<rect class="ovv" x="${vx}" y="${vy}" width="${vw}" height="${vh}"/>`; svg._map = { x0, y0, k, ox, oy };
  }
  $('ov-svg').addEventListener('pointerdown', ev => { // click or drag in the map: centre the diagram on that spot
    const m = $('ov-svg')._map; if (!m) return; const mv = e => { const r = $('ov-svg').getBoundingClientRect(), wx = (e.clientX - r.left - m.ox) / m.k + m.x0, wy = (e.clientY - r.top - m.oy) / m.k + m.y0; V.tx = cv.clientWidth / 2 - wx * V.s; V.ty = cv.clientHeight / 2 - wy * V.s; applyView(); overviewRender(); };
    mv(ev); const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); }; addEventListener('pointermove', mv); addEventListener('pointerup', up);
  });
  let ptr = null;
  addEventListener('pointermove', ev => { if (cv.contains(ev.target)) { ptr = screen(ev); if (!$('zoomwin').hidden && !zfz) zoomRender(); } }); // the pointer's place in the window being used
  // Shift+F8 freezes the Zoom window (it stays on the diagram point it showed, so the diagram can be panned and the object stays in focus: help, Keyboard Commands); the same key unfreezes it.
  let zfz = null; // the frozen point, in diagram coordinates
  function zoomFreeze() { if ($('zoomwin').hidden) return; const p = ptr || { x: cv.clientWidth / 2, y: cv.clientHeight / 2 }; zfz = zfz ? null : { x: (p.x - V.tx) / V.s, y: (p.y - V.ty) / V.s }; zoomRender(); }
  const applyView0 = applyView; applyView = () => { applyView0(); if (zfz) zoomRender(); }; // a pan or zoom moves the frozen point on screen
  function zoomRender() { // the diagram group is drawn again at 2.5x around the pointer: <use> of the live group, so it is always current
    const svg = $('zw-svg'), W = svg.clientWidth || 220, Hh = 150, k = 2.5, p = zfz ? { x: zfz.x * V.s + V.tx, y: zfz.y * V.s + V.ty } : ptr || { x: cv.clientWidth / 2, y: cv.clientHeight / 2 };
    svg.innerHTML = `<g transform="translate(${W / 2},${Hh / 2}) scale(${k}) translate(${-p.x},${-p.y})"><use href="#${cv.querySelector('.world').id}"/></g><circle cx="${W / 2}" cy="${Hh / 2}" r="3" fill="none" stroke="#d33"/>`;
  }
  function floatsRender() { if (!$('overview').hidden) overviewRender(); if ($('zoomwin').hidden) zfz = null; else zoomRender(); }
  // ---- status bar
  function statusRender() {
    $('st-model').textContent = (M.name || (cur ? base(cur) : 'Untitled')) + (dirty ? ' *' : '');
    $('st-level').textContent = `${VIEW[0].toUpperCase() + VIEW.slice(1)} · ${M.platform ? platFull() : (optsOf('target').find(([v]) => v === tgt()) || ['', tgt()])[1]}${DISP.detail === 'keys' ? ' · key columns only' : DISP.detail === 'names' ? ' · names only' : ''}`;
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`, V = viewNow(), cnt = (V.e || []).reduce((t, e) => t + (e.a || []).length, 0), vws = (V.views || []).length;
    // logical "Views = 0  Entities = 3  Attributes = 12  Relationships = 4"; physical "Views = 0  Tables = 3  Columns = 12  Foreign Keys = 4" (the whole model, not the selection)
    $('st-counts').textContent = concept() ? [n((M.concepts || []).length, 'concept', 'concepts'), n((M.crels || []).length, 'relationship', 'relationships')].join(' · ') : phys() ? `Views = ${vws}  Tables = ${V.e.length}  Columns = ${cnt}  Foreign Keys = ${V.r.length}` : `Views = ${vws}  Entities = ${V.e.length}  Attributes = ${cnt}  Relationships = ${V.r.length}`;
    $('st-repo').textContent = repo ? `Project ${base(repo.dir)} · branch ${repo.branch || '—'}${repo.changes && repo.changes.length ? ' · ' + repo.changes.length + ' change(s)' : ''}` : 'No project';
  }
  let raf = 0;
  function update() { if (!ready) return; statusRender(); ribbonState(); floatsRender(); if (raf) return; raf = requestAnimationFrame(() => { raf = 0; exRender(); }); } // the ribbon and status bar are cheap and always current; the explorer redraws on the next frame

  // ---- command palette (Ctrl+K): every ribbon command and drop-down item by name, run with Enter. A command that cannot run now is listed grey, with why;
  // the grey state is the rendered button's own (the OFF rules stay private to the ribbon). The last five commands run come first.
  const PAL = { at: 0, rows: [] }, EXTRA = []; // EXTRA: commands with no ribbon button ({ cmd, label, where, tip })
  const palRecent = () => { try { const v = JSON.parse(localStorage.getItem('er.palRecent') || '[]'); return Array.isArray(v) ? v.filter(k => typeof k === 'string').slice(0, 5) : []; } catch { return []; } };
  function palItems() {
    const out = [], gone = b => !b || b.disabled || b.hidden;
    for (const [, tabLabel, groups] of RIBBON) for (const [, title, items] of groups) for (const c of items) {
      if (c.cmd) { out.push({ key: 'c:' + c.cmd, label: c.label, where: `${tabLabel} > ${title}`, tip: c.tip, off: gone(document.querySelector(`#bar [data-cmd="${c.cmd}"]`)), run: () => CMDS[c.cmd]() }); continue; }
      const b = document.querySelector(`#bar [data-drop="${c.drop}"]`); let list = []; try { list = DROPS[c.drop]() || []; } catch { /* a menu that cannot be built now offers nothing */ }
      for (const it of list) if (it.label && !it.sep && !it.sub && !it.cell && !it.ph && (it.cmd || it.run))
        out.push({ key: `d:${c.drop}:${it.label}`, label: it.label.replace(/…$/, ''), where: `${tabLabel} > ${c.label}`, tip: it.title || c.tip, off: gone(b) || !!(it.disabled && it.disabled()), run: () => (it.cmd ? CMDS[it.cmd]() : track(it.run())) }); // track(): as the menus run it, so a document switch waits for it
    }
    for (const c of EXTRA) out.push({ ...c, key: 'c:' + c.cmd, off: false, run: () => CMDS[c.cmd]() });
    return out;
  }
  function palMatch(q, items) { // every word must appear in the name or where it lives; a name that starts with the first word ranks first
    const ws = q.toLowerCase().split(/\s+/).filter(Boolean);
    return items.map(it => { const l = it.label.toLowerCase(); if (!ws.every(w => (l + ' ' + it.where.toLowerCase()).includes(w))) return null; return [l.startsWith(ws[0]) ? 0 : l.split(/[^a-z0-9]+/).some(x => x.startsWith(ws[0])) ? 1 : l.includes(ws[0]) ? 2 : 3, it]; })
      .filter(Boolean).sort((a, b) => a[0] - b[0] || a[1].off - b[1].off || a[1].label.localeCompare(b[1].label)).map(x => x[1]);
  }
  function palRender() {
    const items = palItems(), q = $('pal-q').value.trim();
    const rows = q ? palMatch(q, items).map(it => ['', it]) : [...palRecent().map(k => items.find(i => i.key === k)).filter(Boolean).map(it => ['Recent', it]), ...items.map(it => [it.where.split(' > ')[0], it])];
    PAL.rows = rows.map(r => r[1]); PAL.at = Math.max(0, Math.min(PAL.at, PAL.rows.length - 1)); let head = '';
    $('pal-list').innerHTML = rows.length ? rows.map(([h, it], i) => (h && h !== head ? `<li class="pal-h" role="presentation">${esc(head = h)}</li>` : '')
      + `<li id="pal-${i}" role="option" class="pal-i${it.off ? ' off' : ''}" aria-selected="${i === PAL.at}" aria-disabled="${it.off}" data-i="${i}" title="${esc(it.tip || '')}"><span class="pal-l">${esc(it.label)}</span><span class="pal-w">${esc(it.where)}${it.off ? ' · not available now' : ''}</span></li>`).join('')
      : `<li class="pal-none" role="presentation">No command matches “${esc(q)}”.</li>`;
    $('pal-q').setAttribute('aria-activedescendant', rows.length ? 'pal-' + PAL.at : ''); const cur = $('pal-' + PAL.at); if (cur) cur.scrollIntoView({ block: 'nearest' });
  }
  function palRun(i) {
    const it = PAL.rows[i]; if (!it || it.off) return; $('palette').close();
    try { localStorage.setItem('er.palRecent', JSON.stringify([it.key, ...palRecent().filter(k => k !== it.key)].slice(0, 5))); } catch { /* not remembered */ }
    try { const out = it.run(); if (out && out.catch) out.catch(e => toast(e.message || String(e))); } catch (e) { toast(e.message || String(e)); }
  }
  function openPalette() { if ($('palette').open) return; closeAll(); closeFolds(); peek('bar', false); ribbonState(); $('pal-q').value = ''; PAL.at = 0; palRender(); $('palette').showModal(); $('pal-q').focus(); }
  CMDS.palette = openPalette;
  $('pal-q').addEventListener('input', () => { PAL.at = 0; palRender(); });
  $('pal-q').addEventListener('keydown', ev => {
    const n = PAL.rows.length, step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[ev.key];
    if (step && n) { ev.preventDefault(); PAL.at = Math.max(0, Math.min(n - 1, PAL.at + step)); palRender(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); palRun(PAL.at); }
  });
  $('pal-list').addEventListener('click', ev => { const li = ev.target.closest('.pal-i'); if (li) palRun(+li.dataset.i); });

  // ---- shortcuts and dialogs
  const KEYS = [['Ctrl+N / O / S', 'New, open, save'], ['Shift+click, or drag a rectangle', 'Select several objects'], ['F1', 'Help Centre'], ['Ctrl+K', 'Search commands by name and run one'], ['F6 / Shift+F6', 'Move between the ribbon, the explorer, the diagram and the panels'], ['Ctrl+F1', 'Collapse or pin the ribbon (or double-click a tab)'], ['F11', 'Focus mode on or off: only the diagram'], ['Ctrl+A', 'Select every object'], ['Ctrl+C / X / V', 'Copy, cut and paste entities (also between projects)'], ['Ctrl+Shift+S', 'Save as'], ['Ctrl+Z / Ctrl+Y', 'Undo, redo'], ['Delete', 'Delete the selected object'], ['Ctrl+F', 'Find an entity, column or view'],
    ['Ctrl+= / Ctrl+- / Ctrl+0', 'Zoom in, out, actual size'], ['Mouse wheel', 'Zoom the diagram'], ['Drag empty space', 'Select everything in a rectangle'], ['Right-drag', 'Pan the diagram'], ['Right-click', 'Menu for the object under the pointer'], ['Shift+Delete', 'Cut'], ['Alt+C', 'Comments of the selected object'], ['Ctrl+P', 'Print the diagram'], ['F2', 'Focus the explorer'], ['F4', 'Find an entity, column or view'], ['F5', 'Redraw the diagram'], ['F7', 'Shadows on or off'], ['F8', 'Zoom window on or off'],
    ['Arrow keys', 'Move through menus and the explorer; in the diagram they scroll it one line'], ['Page Up / Page Down', 'Scroll the diagram one screen'], ['Ctrl+Home', 'Scroll to the upper left of the model'], ['-', 'Zoom out one step'], ['Enter', 'Open the Entity Editor of the selected entity'], ['Ctrl+Shift+A', 'Select every relationship line (one line selected first)'], ['Ctrl+E / Ctrl+L / Ctrl+H', 'Straighten the selected relationship lines: Central (does nothing), Vertical, Horizontal'], ['Ctrl+Page Down / Up', 'With the explorer focused: the next / previous explorer tab'], ['Shift+F8', 'Freeze or unfreeze the Zoom window'], ['Esc', 'Close a menu']];
  KEYS.push(['Ctrl+F6 / Ctrl+Tab', 'Next document window'], ['Ctrl+Shift+F6 / Ctrl+Shift+Tab', 'Previous document window']);
  $('keys-t').innerHTML = KEYS.map(([k, d]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(d)}</td></tr>`).join('');
  $('keys-close').addEventListener('click', () => $('keys').close()); $('about-close').addEventListener('click', () => $('about').close());
  $('about-v').textContent = 'Version ' + APP_VERSION;
  const FKEYS = { F2: 'focusExplorer', F4: 'find', F5: 'redraw', F7: 'toggleShadow', F8: 'toggleZoomWin' };
  // Scrolling keys: arrows scroll one line, Page Up / Down one screen, Ctrl+Home to the upper left of the model, - zooms out one step. They act on the diagram window only.
  // Ctrl+Page Down / Up with the explorer focused: the next / previous explorer tab, wrapping round; entering Data Lineage with no data flow asks the question the tab click asks.
  const EXTABS = ['model', 'dict', 'lineage', 'macros'];
  const exTabStep = d => { X.tab = EXTABS[(EXTABS.indexOf(X.tab) + d + EXTABS.length) % EXTABS.length]; exRender(); const b = $('explorer').querySelector(`[data-extab="${X.tab}"]`); if (b) b.focus(); if (X.tab === 'lineage') lnTabOpened(); };
  const LINE = 20; // how far "one line" is (px)
  const scrollBy = (dx, dy) => { V.tx += dx; V.ty += dy; applyView(); update(); };
  const SCROLL = { ArrowUp: () => scrollBy(0, LINE), ArrowDown: () => scrollBy(0, -LINE), ArrowLeft: () => scrollBy(LINE, 0), ArrowRight: () => scrollBy(-LINE, 0), PageUp: () => scrollBy(0, cv.clientHeight), PageDown: () => scrollBy(0, -cv.clientHeight), '-': () => CMDS.zoomOut() };
  const home = () => { const b = DG.bounds(ctx()); V.tx = -Math.min(0, b ? b.x0 : 0) * V.s; V.ty = -Math.min(0, b ? b.y0 : 0) * V.s; applyView(); update(); }; // "the upper left hand page of the model" read as the model's top left corner
  const onDiagram = ev => ev.target === document.body || cv.contains(ev.target); // the key was pressed on the diagram, not in a menu, the explorer or a field (ev.target: an in-place editor that closes on this very key is already gone from activeElement)
  addEventListener('keydown', ev => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName), k = ev.key, free = !document.querySelector('dialog[open]'); // the keys below belong to the diagram window, not to a dialog
    if (ev.ctrlKey && !ev.altKey && !ev.shiftKey && k === 'F1') { ev.preventDefault(); CMDS.toggleRibbon(); }
    else if (k === 'F1') { ev.preventDefault(); CMDS.help(); }
    else if (k === 'F6' && !ev.ctrlKey && !ev.altKey && !document.querySelector('dialog[open]')) { ev.preventDefault(); cyclePanes(ev.shiftKey); }
    else if (free && ev.ctrlKey && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'k') { ev.preventDefault(); openPalette(); } // also in focus mode, where it is the way to every command
    else if (k === 'F11' && !ev.ctrlKey && !ev.altKey && !ev.shiftKey) { ev.preventDefault(); setFocus(!focus); } // also inside a dialog: focus mode can always be left
    else if (k === 'Escape' && peeking('bar') && !stack.length && !document.querySelector('#bar .rg.open')) peek('bar', false);
    else if (free && ev.ctrlKey && !ev.altKey && (k === 'F6' || k === 'Tab')) { ev.preventDefault(); CMDS[ev.shiftKey ? 'prevDoc' : 'nextDoc'](); } // the next / previous document window
    else if (free && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && FKEYS[k]) { ev.preventDefault(); CMDS[FKEYS[k]](); }
    else if (free && !ev.ctrlKey && !ev.altKey && ev.shiftKey && k === 'F8') { ev.preventDefault(); CMDS.freezeZoomWin(); }
    else if (free && !typing && ev.ctrlKey && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'h') { ev.preventDefault(); CMDS.lineHoriz(); }
    else if (free && !typing && ev.ctrlKey && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'l') { ev.preventDefault(); CMDS.lineVert(); }
    else if (free && !typing && ev.ctrlKey && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'e') { ev.preventDefault(); CMDS.lineCentral(); }
    else if (free && !typing && ev.ctrlKey && !ev.altKey && ev.shiftKey && k.toLowerCase() === 'a') { ev.preventDefault(); CMDS.selectAllRels(); }
    else if (free && !typing && onDiagram(ev) && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && SCROLL[k]) { ev.preventDefault(); SCROLL[k](); }
    else if (free && !typing && onDiagram(ev) && ev.ctrlKey && !ev.altKey && !ev.shiftKey && k === 'Home') { ev.preventDefault(); home(); }
    else if (free && !typing && onDiagram(ev) && !ev.ctrlKey && !ev.altKey && !ev.shiftKey && k === 'Enter' && entSel() && !mode) { ev.preventDefault(); openEe(sel); } // Enter on a selected entity opens the Entity Editor
    else if (free && ev.ctrlKey && !ev.altKey && !ev.shiftKey && (k === 'PageDown' || k === 'PageUp') && $('explorer').contains(document.activeElement)) { ev.preventDefault(); exTabStep(k === 'PageDown' ? 1 : -1); } // with the explorer focused; with the diagram focused nothing happens
    else if (free && ev.ctrlKey && !ev.altKey && !ev.shiftKey && k.toLowerCase() === 'p') { ev.preventDefault(); CMDS.print(); }
    else if (free && ev.altKey && !ev.ctrlKey && !ev.shiftKey && k.toLowerCase() === 'c' && sel) { const c = commentItem(); if (c) { ev.preventDefault(); c.run(); } } // the Comments item the menus show
    else if (ev.ctrlKey && !ev.altKey && (k === '=' || k === '+')) { ev.preventDefault(); CMDS.zoomIn(); }
    else if (ev.ctrlKey && !ev.altKey && k === '-') { ev.preventDefault(); CMDS.zoomOut(); }
    else if (ev.ctrlKey && !ev.altKey && k === '0') { ev.preventDefault(); CMDS.zoom100(); }
    else if (ev.ctrlKey && !ev.altKey && k.toLowerCase() === 'a' && !typing) { ev.preventDefault(); CMDS.selectAll(); }
    else if (ev.ctrlKey && !ev.altKey && k.toLowerCase() === 'f' && !(typing && document.activeElement.id !== 'ex-filter')) { ev.preventDefault(); CMDS.find(); }
  });

  renderRibbon(); refreshExamples(); refreshProjects();
  $('rcollapse').insertAdjacentHTML('beforebegin', '<button type="button" id="wsp" aria-haspopup="true" aria-expanded="false" title="A workspace opens the ribbon tab and the panels for one kind of work"><svg class="ic"><use href="#i-workspace"/></svg><span>Workspace:</span><b></b><span class="car">▾</span></button>');
  $('wsp').addEventListener('click', ev => { // the app's own menu, like the ribbon's drop-downs (a second click closes it)
    ev.stopPropagation(); const b = $('wsp'); if (b.getAttribute('aria-expanded') === 'true') return closeAll();
    const r = b.getBoundingClientRect(); contextMenu([{ label: 'Workspace', head: 1, disabled: () => true }, ...Object.entries(WORKSPACES).map(([k, w]) => ({ label: w[0], radio: 1, checked: () => wsp === k, run: () => setWorkspace(k) }))], r.left, r.bottom, b);
  });
  wspLabel();
  setShow('explorer', show.explorer); ready = true; update();
  return { update, exRender, reveal, closeAll, showTab, fitTab, RIBBON, EXTRA, DROPS, X, canvasMenu, contextMenu, itemsFor, runItem, relType };
})();
function shellUpdate() { SH.update(); docTabsRender(); if (typeof INSP !== 'undefined') INSP.update(); if (typeof SQLP !== 'undefined') SQLP.update(); }
