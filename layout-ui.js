// Arrange > Layout menu commands and the Layout Properties dialog. A page script loaded after app.js: it shares M, ctx, P, multi, commit, fit, toast, dgObj ...
// The algorithms are in layout.js (pure). The properties are saved with the model in M.lay = {style?, <tab>: {<key>: value}} (only what differs from the defaults).
// Not built: Layout Properties "Apply" to several selected diagrams at once (the model has one set).
// Layout Properties asks "Changing layout properties cannot be undone. Continue?" first and clears the undo history when a change is saved (the same askUndoable as the display options).
const LP_TABS = [['gen', 'General'], ['disc', 'Disconnected'], ['circ', 'Circular'], ['hier', 'Hierarchical'], ['orth', 'Orthogonal'], ['sym', 'Symmetric'], ['tree', 'Tree'], ['rout', 'Routing']];
const LP_Q = ['r', 'q', [['draft', 'Draft'], ['default', 'Default'], ['proof', 'Proof']]];
// [kind, key, label] n number, b checkbox, r radio group [key, [[value, label]]], h heading. The paired "Between" boxes are numbered.
const LP_UI = {
  gen: [['h', 'Margin Spacing'], ['r', 'margin', [['const', 'Constant'], ['prop', 'Proportional']]], ['n', 'l', 'Left'], ['n', 't', 'Top'], ['n', 'r', 'Right'], ['n', 'b', 'Bottom'],
    ['h', 'Nested View Spacing'], ['r', 'nested', [['const', 'Constant'], ['prop', 'Proportional']]], ['n', 'nl', 'Left'], ['n', 'nt', 'Top'], ['n', 'nr', 'Right'], ['n', 'nb', 'Bottom'],
    ['h', 'Interdrawing Edge Spacing'], ['n', 'edgeH', 'Horizontal'], ['n', 'edgeV', 'Vertical'], ['h', 'Style'], ['b', 'deep', 'Apply Style Deeply'],
    ['h', 'Drawing Fitting'], ['r', 'fit', [['canvas', 'Fit To Canvas'], ['print', 'Fit For Printing'], ['none', 'No Fitting']]]],
  disc: [['r', 'mode', [['components', 'Components'], ['nodes', 'Disconnected Nodes']]], ['h', 'Components Options'], ['b', 'detect', 'Detect Components'], ['b', 'stagger', 'Stagger'], ['n', 'staggerBy', 'Stagger'],
    ['h', 'Row Spacing'], ['n', 'rowC', 'Constant'], ['n', 'rowP', 'Proportional'], ['h', 'Column Spacing'], ['n', 'colC', 'Constant'], ['n', 'colP', 'Proportional'],
    ['h', 'Arrangement'], ['r', 'arr', [['packing', 'Packing'], ['tiling', 'Tiling']]], ['r', 'pack', [['ul', 'Towards Upper Left'], ['ll', 'Towards Lower Left'], ['ur', 'Towards Upper Right'], ['lr', 'Towards Lower Right'], ['mid', 'Towards Middle']]],
    ['r', 'tile', [['rows', 'Tile to Rows'], ['grid', 'Tile to Grid'], ['cols', 'Tile to Columns']]], ['b', 'byName', 'Tile by Name']],
  circ: [['h', 'Clustering'], ['n', 'size', 'Cluster Size'], ['n', 'min', 'Min Number of'], ['n', 'max', 'Max Number of'], ['h', 'Spacing'], ['n', 'nodes', 'Between Nodes'], ['n', 'edges', 'Between Edges'], ['h', 'Layout Quality'], LP_Q,
    ['h', 'Cluster Layout Style'], ['r', 'style', [['symmetric', 'Symmetric'], ['circular', 'Circular']]]],
  hier: [['h', 'Orientation'], ['r', 'orient', [['tb', 'Top to Bottom'], ['lr', 'Left to Right'], ['bt', 'Bottom to Top'], ['rl', 'Right to Left']]], ['h', 'Level Alignment'], ['r', 'align', [['top', 'Top'], ['center', 'Center'], ['bottom', 'Bottom']]],
    ['h', 'Horizontal Spacing'], ['n', 'hC', 'Between Constant'], ['n', 'hP', 'Proportional'], ['n', 'hB', 'Between'], ['h', 'Vertical Spacing'], ['n', 'vC', 'Between Constant'], ['n', 'vP', 'Proportional'], ['n', 'vE', 'Between Edges'],
    ['h', 'Routing'], ['r', 'route', [['orthogonal', 'Orthogonal Routing'], ['polyline', 'Polyline Routing']]], ['b', 'fixNodes', 'Fix Node Sizes'], ['b', 'merge', 'Merge Channels'], ['n', 'between', 'Polyline Spacing Between'], ['n', 'slope', 'Minimum Slope'],
    ['h', 'Incremental Layout'], ['b', 'reduce', 'Reduce Crossings'], ['b', 'flow', 'Respect Flow'], ['h', 'Layout Quality'], LP_Q, ['b', 'varLevel', 'Variable Level Spacing'], ['n', 'multi', 'Multiedge'], ['b', 'stagger', 'Stagger Nodes By'], ['n', 'staggerBy', 'Stagger Nodes By'], ['b', 'undirected', 'Undirected Layout']],
  orth: [['h', 'Horizontal Spacing'], ['n', 'hN', 'Between Nodes'], ['n', 'hE', 'Between Edges'], ['h', 'Vertical Spacing'], ['n', 'vN', 'Between Nodes'], ['n', 'vE', 'Between Edges'], ['h', 'Layout Quality'], LP_Q, ['n', 'multi', 'Multiedge'], ['n', 'side', 'Side Offset Per'], ['b', 'fixNodes', 'Fix Node Sizes'], ['b', 'undirected', 'Undirected Layout']],
  sym: [['h', 'Spacing'], ['n', 'nodes', 'Between Nodes'], ['n', 'edges', 'Between Edges'], ['h', 'Layout Quality'], LP_Q],
  tree: [['h', 'Node Spacing Constant'], ['n', 'n1', 'Between (1)'], ['n', 'n2', 'Between (2)'], ['n', 'n3', 'Between (3)'], ['h', 'Node Spacing Proportional'], ['n', 'p1', 'Between (1)'], ['n', 'p2', 'Between (2)'], ['n', 'p3', 'Between (3)'],
    ['h', 'Edge Spacing'], ['n', 'vE', 'Vertical Between Edges'], ['n', 'e2', 'Between'], ['h', 'Level Alignment'], ['r', 'align', [['top', 'Top'], ['center', 'Center'], ['bottom', 'Bottom']]], ['b', 'within', 'Route Within Level'], ['b', 'undirected', 'Undirected Layout']],
  rout: [['h', 'Horizontal Spacing'], ['n', 'hN', 'Between Nodes'], ['n', 'hE', 'Between Edges'], ['h', 'Vertical Spacing'], ['n', 'vN', 'Between Nodes'], ['n', 'vE', 'Between Edges'], ['b', 'fixNodes', 'Fix Node Sizes'], ['b', 'fixPos', 'Fix Node Positions']],
};
// Controls greyed while a choice makes them meaningless (Hierarchical and Disconnected): `tab.key` -> true while greyed.
// Nothing else is greyed (e.g. the Packing radios under Tiling, or Fix Node Sizes under Polyline Routing).
const LP_OFF = { 'hier.between': w => w.hier.route === 'orthogonal', 'hier.slope': w => w.hier.route === 'orthogonal', 'hier.staggerBy': w => !w.hier.stagger, 'disc.staggerBy': w => !w.disc.stagger, 'disc.tile': w => w.disc.arr === 'packing', 'disc.byName': w => w.disc.arr === 'packing' };
let lpTab = 'gen', lpWork = null, lpOpen = null;

// ---- applying a layout
const lpAsk = () => new Promise(done => { // the partial-layout notice
  if (!OPTS.cur['dg.partialWarn']) return done(true); // Options > Diagram: Display Partial Layout Warning
  const d = $('lay-partial'), fin = ok => { d.onclose = null; if (ok && $('lay-partial-skip').checked) optsSet({ 'dg.partialWarn': false }); done(ok); };
  $('lay-partial-skip').checked = false; $('lay-partial-ok').onclick = () => { d.close(); fin(true); }; $('lay-partial-cancel').onclick = () => { d.close(); fin(false); }; $('lay-partial-help').onclick = () => CMDS.helpArticle('layout'); d.showModal();
});
async function layoutApply(style) {
  if (concept()) return toast('Layouts apply to the logical and physical diagrams, not the conceptual one.');
  const c = ctx(), all = [...DG.entities(c).map(o => ({ o, w: DG.wOf(c, o), h: DG.H(o, c) })), ...DG.views(c).map(o => ({ o, w: DG.W, h: DG.VH }))];
  if (!all.length) return toast('The diagram is empty.');
  const part = style !== 'global' ? all.filter(n => multi.has(n.o.id)) : []; // one selected object also asks, and OK then leaves everything unchanged
  if (part.length && !(await lpAsk())) return;
  if (part.length === 1) return;
  const use = part.length > 1 ? part : all, ids = new Set(use.map(n => n.o.id));
  const nodes = use.map(n => ({ id: n.o.id, w: n.w, h: n.h, x: P(n.o).x, y: P(n.o).y })), rels = M.r.filter(r => ids.has(r.p) && ids.has(r.c));
  const origin = part.length > 1 ? { x: Math.min(...nodes.map(n => n.x)), y: Math.min(...nodes.map(n => n.y)) } : undefined;
  let pos; try { pos = LAYOUT.run(nodes, rels.map(r => ({ p: r.p, c: r.c })), style, M.lay, { origin }); } catch (e) { return toast(e.message); }
  for (const n of use) Object.assign(P(n.o), pos.get(n.o.id));
  const shape = LAYOUT.LINES[style === 'global' ? LAYOUT.styleOf(M.lay) : style]; // straight or elbowed lines follow the style, for the relationships that were laid out
  if (shape) for (const r of rels) { r.ls = shape === 'orthogonal' ? 'elbow' : 'straight'; if (shape === 'orthogonal') delete r.bd; }
  if (style !== 'global' && style !== 'incremental') (M.lay = M.lay || {}).style = style;
  commit(); if (LAYOUT.props(M.lay).gen.fit !== 'none') fit();
  toast(`${LAYOUT.STYLES.find(s => s[0] === style)[1]} applied to ${use.length} object${use.length === 1 ? '' : 's'}.`, true);
}

// ---- Layout Properties
const lpDiff = w => { const d = LAYOUT.defaults(), out = {}; for (const g of Object.keys(d)) for (const k of Object.keys(d[g])) if (w[g][k] !== d[g][k]) (out[g] = out[g] || {})[k] = w[g][k]; return out; };
function lpRender() {
  $('lp-tabs').innerHTML = LP_TABS.map(([k, l]) => `<button type="button" role="tab" data-lptab="${k}" aria-selected="${k === lpTab}" class="${k === lpTab ? 'on' : ''}">${l}</button>`).join('');
  $('lp-body').innerHTML = LP_UI[lpTab].map(x => {
    if (x[0] === 'h') return `<h4>${esc(x[1])}</h4>`;
    const v = lpWork[lpTab][x[1]], at = `data-lp="${lpTab}.${x[1]}"`;
    if (x[0] === 'n') return `<label>${esc(x[2])} <input type="number" min="0" max="100000" ${at} value="${v}"></label>`;
    if (x[0] === 'b') return `<label class="chk"><input type="checkbox" ${at} ${v ? 'checked' : ''}> ${esc(x[2])}</label>`;
    return x[2].map(([val, l]) => `<label class="chk"><input type="radio" name="lp-${lpTab}-${x[1]}" ${at} value="${val}" ${v === val ? 'checked' : ''}> ${esc(l)}</label>`).join('');
  }).join('');
  lpGrey();
}
function lpGrey() { $('lp-body').querySelectorAll('[data-lp]').forEach(i => { const f = LP_OFF[i.dataset.lp]; i.disabled = !!(f && f(lpWork)); }); }
function lpTake() { // what the dialog shows -> lpWork
  $('lp-body').querySelectorAll('[data-lp]').forEach(i => { const [g, k] = i.dataset.lp.split('.'); if (i.type === 'checkbox') lpWork[g][k] = i.checked; else if (i.type === 'radio') { if (i.checked) lpWork[g][k] = i.value; } else if (Number.isFinite(i.valueAsNumber)) lpWork[g][k] = Math.min(1e5, Math.max(0, i.valueAsNumber)); });
}
function lpSave() { lpTake(); const d = lpDiff(lpWork); if (M.lay && M.lay.style) d.style = M.lay.style; if (JSON.stringify(d) !== JSON.stringify(M.lay || {})) { if (Object.keys(d).length) M.lay = d; else delete M.lay; commit('layprops'); resetHistory(); } }
async function openLayoutProps() { if (!(await askUndoable('Changing layout properties cannot be undone. Continue?', 'layprops'))) return; lpOpen = LAYOUT.props(M.lay); lpWork = LAYOUT.props(M.lay); lpTab = 'gen'; lpRender(); $('lp-title').textContent = `Layout Properties of ${M.name || (cur ? base(cur) : 'Untitled')}`; $('lp').showModal(); }
$('lp-body').addEventListener('change', () => { lpTake(); lpGrey(); });
$('lp-tabs').addEventListener('click', ev => { const t = ev.target.closest('[data-lptab]'); if (t) { lpTake(); lpTab = t.dataset.lptab; lpRender(); } });
$('lp-ok').addEventListener('click', () => { lpSave(); $('lp').close(); });
$('lp-cancel').addEventListener('click', () => $('lp').close());
$('lp-apply').addEventListener('click', lpSave);
$('lp-layout').addEventListener('click', async () => { lpSave(); $('lp').close(); await layoutApply('global'); });
$('lp-reset').addEventListener('click', () => { lpWork = JSON.parse(JSON.stringify(lpOpen)); lpRender(); });
$('lp-defaults').addEventListener('click', () => { lpWork = LAYOUT.defaults(); lpRender(); });
$('lp-help').addEventListener('click', () => CMDS.helpArticle('layout'));

Object.assign(CMDS, Object.fromEntries(LAYOUT.STYLES.map(([s]) => ['layout_' + s, () => layoutApply(s)])), { layoutProps: openLayoutProps });
