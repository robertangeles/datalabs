// Diagram layout algorithms (pure, no DOM): Circular, Hierarchical, Orthogonal, Symmetrical, Tree, Global, Incremental (the same result as Global), and the Layout Properties tree.
// run(nodes, edges, style, props, opts) -> Map id -> {x,y}. nodes [{id,w,h,x,y}], edges [{p,c}] (parent -> child). Nothing is mutated; the caller moves the objects.
// A style with no defined placement uses a standard algorithm of that name.
const LAYOUT = (() => {
  // [id, menu label] in menu order; the separators are drawn by the menu.
  const STYLES = [['circular', 'Circular Layout'], ['hierarchical', 'Hierarchical'], ['orthogonal', 'Orthogonal Layout'], ['symmetric', 'Symmetrical Layout'], ['tree', 'Tree Layout'], ['global', 'Global Layout'], ['incremental', 'Increment Layout']];
  const LINES = { circular: 'straight', symmetric: 'straight', tree: 'straight', hierarchical: 'orthogonal', orthogonal: 'orthogonal' }; // orthogonal and hierarchical draw right-angle lines, the others straight ones
  // The Layout Properties tabs with their defaults.
  const defaults = () => ({
    gen: { margin: 'const', l: 20, t: 20, r: 20, b: 20, nested: 'const', nl: 8, nt: 8, nr: 8, nb: 8, edgeH: 12, edgeV: 12, deep: false, fit: 'canvas' },
    disc: { mode: 'components', detect: true, stagger: false, staggerBy: 12, rowC: 20, rowP: 70, colC: 20, colP: 70, arr: 'packing', pack: 'ul', tile: 'rows', byName: true },
    circ: { size: 1, min: 1, max: 9999, nodes: 10, edges: 50, q: 'default', style: 'symmetric' },
    hier: { orient: 'tb', align: 'center', hC: 20, hP: 100, hB: 12, vC: 50, vP: 0, vE: 12, route: 'orthogonal', fixNodes: false, merge: false, between: 12, slope: 200, reduce: false, flow: false, q: 'default', varLevel: true, multi: 8, stagger: false, staggerBy: 20, undirected: false },
    orth: { hN: 20, hE: 60, vN: 20, vE: 60, q: 'default', multi: 8, side: 250, fixNodes: false, undirected: false },
    sym: { nodes: 10, edges: 8, q: 'default' },
    tree: { n1: 40, n2: 40, n3: 40, p1: 0, p2: 0, p3: 0, vE: 12, e2: 8, align: 'center', within: true, undirected: false },
    rout: { hN: 20, hE: 12, vN: 20, vE: 12, fixNodes: false, fixPos: false },
  });
  // Saved properties are untrusted file content: only known keys of the right type survive, numbers are clamped, strings are short words.
  function props(saved) {
    const d = defaults(), s = saved && typeof saved === 'object' ? saved : {};
    for (const g of Object.keys(d)) for (const k of Object.keys(d[g])) {
      const v = s[g] && typeof s[g] === 'object' ? s[g][k] : undefined, t = typeof d[g][k];
      if (t === 'number' && Number.isFinite(v)) d[g][k] = Math.min(1e5, Math.max(0, v));
      else if (t === 'boolean' && typeof v === 'boolean') d[g][k] = v;
      else if (t === 'string' && typeof v === 'string' && /^[a-z]{1,12}$/.test(v)) d[g][k] = v;
    }
    return d;
  }
  const styleOf = saved => (saved && STYLES.some(([i]) => i === saved.style) && saved.style !== 'global' && saved.style !== 'incremental' ? saved.style : 'hierarchical'); // the style Global and Incremental apply

  // ---- helpers over a component: ids, adjacency
  const graph = (nodes, edges) => {
    const ids = new Set(nodes.map(n => n.id)), out = new Map(nodes.map(n => [n.id, []])), inn = new Map(nodes.map(n => [n.id, []])), seen = new Set(), E = [];
    for (const e of edges) { const k = e.p + '\0' + e.c; if (e.p === e.c || !ids.has(e.p) || !ids.has(e.c) || seen.has(k)) continue; seen.add(k); E.push(e); out.get(e.p).push(e.c); inn.get(e.c).push(e.p); }
    return { out, inn, E, nb: id => [...out.get(id), ...inn.get(id)] };
  };
  const components = (nodes, G) => {
    const comp = new Map(), res = [];
    for (const n of nodes) {
      if (comp.has(n.id)) continue;
      const c = []; const st = [n.id]; comp.set(n.id, c);
      while (st.length) { const id = st.pop(); c.push(id); for (const m of G.nb(id)) if (!comp.has(m)) { comp.set(m, c); st.push(m); } }
      res.push(c);
    }
    const order = new Map(nodes.map((n, i) => [n.id, i]));
    return res.map(c => c.sort((a, b) => order.get(a) - order.get(b)));
  };
  // Breadth-first order from the best connected node that has no parent (ties: first in the model), so neighbours end up next to each other.
  const bfs = (ids, G, root) => {
    const deg = id => G.nb(id).length, src = ids.filter(i => !G.inn.get(i).length), start = root || (src.length ? src : ids).reduce((b, i) => (deg(i) > deg(b) ? i : b)), seen = new Set([start]), q = [start];
    for (let i = 0; i < q.length; i++) for (const m of G.nb(q[i])) if (!seen.has(m)) { seen.add(m); q.push(m); }
    for (const id of ids) if (!seen.has(id)) q.push(id); // (a component is connected: this is only a guard)
    return q;
  };

  // ---- the per-component placements; every one returns Map id -> {x,y} with the bounding box's top-left near (0,0)
  // Circular: nodes on one circle in breadth-first order, counter-clockwise from the top (customer top, then lower left, then right).
  function circular(ids, G, N, p) {
    const order = bfs(ids, G), n = order.length, res = new Map();
    if (n === 1) return new Map([[order[0], { x: 0, y: 0 }]]);
    const size = id => Math.hypot(N.get(id).w, N.get(id).h) + p.circ.nodes, need = order.reduce((s, id) => s + size(id), 0), r = Math.max(need / (2 * Math.PI), Math.max(...order.map(size)) / (2 * Math.sin(Math.PI / n)));
    order.forEach((id, i) => { const a = -Math.PI / 2 - (2 * Math.PI * i) / n; res.set(id, { x: r * Math.cos(a) - N.get(id).w / 2, y: r * Math.sin(a) - N.get(id).h / 2 }); });
    return res;
  }
  // Hierarchical: layers by relationship direction (parent above child), orientation as the property says. Cycles terminate: the pass cap stops them.
  function hierarchical(ids, G, N, p) {
    const h = p.hier, depth = new Map(ids.map(i => [i, 0]));
    for (let pass = 0; pass < ids.length; pass++) { let moved = false; for (const e of G.E) if (depth.has(e.p) && depth.has(e.c) && depth.get(e.c) < depth.get(e.p) + 1 && depth.get(e.p) + 1 < ids.length) { depth.set(e.c, depth.get(e.p) + 1); moved = true; } if (!moved) break; }
    if (h.undirected) { const d0 = bfsDepth(ids, G); ids.forEach(i => depth.set(i, d0.get(i))); }
    const layers = []; ids.forEach(i => (layers[depth.get(i)] = layers[depth.get(i)] || []).push(i));
    const row = new Map(), L = layers.filter(Boolean), vert = h.orient === 'tb' || h.orient === 'bt';
    const across = id => (vert ? N.get(id).w : N.get(id).h), along = id => (vert ? N.get(id).h : N.get(id).w), gapA = vert ? h.hC : h.vC, gapL = vert ? h.vC : h.hC;
    const bary = (id, side) => { const ps = (side === 'up' ? G.inn : G.out).get(id).map(q => row.get(q)).filter(v => v !== undefined); return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Infinity; };
    L.forEach((layer, li) => { layer.sort((a, b) => bary(a, 'up') - bary(b, 'up') || N.get(a).i - N.get(b).i); layer.forEach((id, i) => row.set(id, i)); });
    for (let sweep = 0; sweep < 2; sweep++) for (let li = L.length - 2; li >= 0; li--) { const layer = L[li]; layer.sort((a, b) => bary(a, 'down') - bary(b, 'down') || row.get(a) - row.get(b)); layer.forEach((id, i) => row.set(id, i)); }
    const widths = L.map(layer => layer.reduce((s, id) => s + across(id), 0) + gapA * (layer.length - 1)), W = Math.max(...widths), res = new Map();
    let m = 0;
    L.forEach((layer, li) => {
      const lh = Math.max(...layer.map(along)); let a = (W - widths[li]) / 2;
      for (const id of layer) {
        const o = h.align === 'top' ? 0 : h.align === 'bottom' ? lh - along(id) : (lh - along(id)) / 2;
        res.set(id, vert ? { x: a, y: m + o } : { x: m + o, y: a }); a += across(id) + gapA;
      }
      m += lh + gapL;
    });
    const tot = Math.max(...[...res.entries()].map(([id, q]) => (vert ? q.y + N.get(id).h : q.x + N.get(id).w)));
    if (h.orient === 'bt') for (const [id, q] of res) q.y = tot - q.y - N.get(id).h; else if (h.orient === 'rl') for (const [id, q] of res) q.x = tot - q.x - N.get(id).w;
    return res;
  }
  const bfsDepth = (ids, G) => { const d = new Map(), q = [bfs(ids, G)[0]]; d.set(q[0], 0); for (let i = 0; i < q.length; i++) for (const m of G.nb(q[i])) if (!d.has(m)) { d.set(m, d.get(q[i]) + 1); q.push(m); } ids.forEach(i => d.has(i) || d.set(i, 0)); return d; };
  // Tree: a root, one unique path to every other entity (breadth-first), each parent centred over its children; a chain comes out as an exact vertical line.
  function tree(ids, G, N, p) {
    const t = p.tree, kids = new Map(ids.map(i => [i, []])), depth = new Map(), tops = [], res = new Map(), span = new Map();
    const grow = r => { depth.set(r, 0); tops.push(r); const q = [r]; for (let i = 0; i < q.length; i++) for (const m of t.undirected ? G.nb(q[i]) : G.out.get(q[i])) if (!depth.has(m)) { depth.set(m, depth.get(q[i]) + 1); kids.get(q[i]).push(m); q.push(m); } };
    for (const r of [...(t.undirected ? [] : ids.filter(i => !G.inn.get(i).length)), ...bfs(ids, G)]) if (!depth.has(r)) grow(r);
    const width = id => { const k = kids.get(id), w = k.length ? k.reduce((s, c) => s + width(c), 0) + t.n1 * (k.length - 1) : 0; span.set(id, Math.max(N.get(id).w, w)); return span.get(id); };
    const place = (id, x0) => { const k = kids.get(id), s = span.get(id); res.set(id, { x: x0 + (s - N.get(id).w) / 2, y: 0 }); let cx = x0 + (s - (k.reduce((a, c) => a + span.get(c), 0) + t.n1 * (k.length - 1))) / 2; for (const c of k) { place(c, cx); cx += span.get(c) + t.n1; } };
    const levelH = new Map(); for (const id of ids) levelH.set(depth.get(id), Math.max(levelH.get(depth.get(id)) || 0, N.get(id).h));
    let x = 0; for (const r of tops) { width(r); place(r, x); x += span.get(r) + t.n1; }
    // one y per depth so siblings and cousins line up
    const ys = new Map(); let y = 0; for (let d = 0; levelH.has(d); d++) { ys.set(d, y); y += levelH.get(d) + t.n3; }
    for (const id of ids) res.get(id).y = ys.get(depth.get(id));
    return res;
  }
  // Grid placement: breadth-first from the best connected node, each neighbour in a free cell next to its anchor. A 3-table chain comes out as a 2x2 grid (two tables on the upper row, the root below the middle one), not one row.
  // the choice among the free neighbour cells is the one that keeps the grid squarest (smallest longer side, then smallest area), ties in the order up, left, down, right.
  function orthogonal(ids, G, N, p) {
    const o = p.orth, cell = new Map(), used = new Map(), order = bfs(ids, G), DIRS = [[0, -1], [-1, 0], [0, 1], [1, 0]];
    const key = (x, y) => x + ',' + y, free = (x, y) => !used.has(key(x, y)), put = (id, x, y) => { cell.set(id, [x, y]); used.set(key(x, y), id); };
    const grown = (x, y) => { const cs = [...cell.values(), [x, y]], w = Math.max(...cs.map(c => c[0])) - Math.min(...cs.map(c => c[0])) + 1, h = Math.max(...cs.map(c => c[1])) - Math.min(...cs.map(c => c[1])) + 1; return [Math.max(w, h), w * h]; };
    put(order[0], 0, 0);
    for (const id of order.slice(1)) {
      const anchor = G.nb(id).find(m => cell.has(m)) || order[0], [ax, ay] = cell.get(anchor);
      for (let r = 1, best = null; !best; r++) {
        for (const [dx, dy] of DIRS) { const x = ax + dx * r, y = ay + dy * r; if (!free(x, y)) continue; const g = grown(x, y); if (!best || g[0] < best.g[0] || (g[0] === best.g[0] && g[1] < best.g[1])) best = { x, y, g }; }
        if (best) put(id, best.x, best.y);
      }
    }
    const xs = [...new Set([...cell.values()].map(c => c[0]))].sort((a, b) => a - b), ys = [...new Set([...cell.values()].map(c => c[1]))].sort((a, b) => a - b), px = new Map(), py = new Map();
    let x = 0; for (const c of xs) { px.set(c, x); x += Math.max(...[...cell].filter(([, v]) => v[0] === c).map(([id]) => N.get(id).w)) + o.hN * 2; }
    let y = 0; for (const c of ys) { py.set(c, y); y += Math.max(...[...cell].filter(([, v]) => v[1] === c).map(([id]) => N.get(id).h)) + o.vN * 2; }
    return new Map([...cell].map(([id, [cx, cy]]) => [id, { x: px.get(cx), y: py.get(cy) }]));
  }
  // standard force-directed (Fruchterman-Reingold) layout with a fixed start and cooling; overlaps are pushed apart at the end.
  function symmetric(ids, G, N, p) {
    const n = ids.length; if (n === 1) return new Map([[ids[0], { x: 0, y: 0 }]]);
    const order = bfs(ids, G), pos = new Map(order.map((id, i) => [id, { x: 300 * Math.cos((2 * Math.PI * i) / n), y: 300 * Math.sin((2 * Math.PI * i) / n) }]));
    const avg = ids.reduce((s, i) => s + Math.hypot(N.get(i).w, N.get(i).h), 0) / n, k = avg + p.sym.nodes * 4;
    let temp = k * 3;
    for (let it = 0; it < 300; it++) {
      const d = new Map(ids.map(i => [i, { x: 0, y: 0 }]));
      for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const A = pos.get(ids[a]), B = pos.get(ids[b]); let dx = A.x - B.x, dy = A.y - B.y; const L = Math.hypot(dx, dy) || 0.01, f = (k * k) / L; dx /= L; dy /= L; d.get(ids[a]).x += dx * f; d.get(ids[a]).y += dy * f; d.get(ids[b]).x -= dx * f; d.get(ids[b]).y -= dy * f; }
      for (const e of G.E) { const A = pos.get(e.p), B = pos.get(e.c); let dx = A.x - B.x, dy = A.y - B.y; const L = Math.hypot(dx, dy) || 0.01, f = (L * L) / k; dx /= L; dy /= L; d.get(e.p).x -= dx * f; d.get(e.p).y -= dy * f; d.get(e.c).x += dx * f; d.get(e.c).y += dy * f; }
      for (const id of ids) { const v = d.get(id), L = Math.hypot(v.x, v.y) || 1, m = Math.min(L, temp); pos.get(id).x += (v.x / L) * m; pos.get(id).y += (v.y / L) * m; }
      temp *= 0.98;
    }
    const res = new Map(ids.map(i => [i, { x: pos.get(i).x - N.get(i).w / 2, y: pos.get(i).y - N.get(i).h / 2 }]));
    separate(ids, res, N, p.sym.nodes);
    return res;
  }
  // Push overlapping boxes apart along the axis of least overlap until none touch (bounded: 300 passes).
  function separate(ids, pos, N, gap) {
    for (let pass = 0; pass < 300; pass++) {
      let moved = false;
      for (let a = 0; a < ids.length; a++) for (let b = a + 1; b < ids.length; b++) {
        const A = pos.get(ids[a]), B = pos.get(ids[b]), na = N.get(ids[a]), nb = N.get(ids[b]);
        const ox = Math.min(A.x + na.w, B.x + nb.w) - Math.max(A.x, B.x) + gap, oy = Math.min(A.y + na.h, B.y + nb.h) - Math.max(A.y, B.y) + gap;
        if (ox <= 0 || oy <= 0) continue;
        moved = true;
        if (ox < oy) { const s = A.x + na.w / 2 <= B.x + nb.w / 2 ? 1 : -1; A.x -= (s * ox) / 2; B.x += (s * ox) / 2; } else { const s = A.y + na.h / 2 <= B.y + nb.h / 2 ? 1 : -1; A.y -= (s * oy) / 2; B.y += (s * oy) / 2; }
      }
      if (!moved) return;
    }
  }
  const SINGLE = { circular, hierarchical, orthogonal, symmetric, tree };

  const bbox = (pos, N) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (const [id, q] of pos) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x + N.get(id).w); y1 = Math.max(y1, q.y + N.get(id).h); } return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 }; };
  // Several components or loose nodes: place them as blocks (Disconnected tab). Packing = rows from the upper left; Tile to Rows / Grid / Columns as the property says.
  function pack(blocks, p) {
    const d = p.disc, gx = d.colC, gy = d.rowC, area = blocks.reduce((s, b) => s + (b.w + gx) * (b.h + gy), 0), target = Math.max(Math.sqrt(area) * 1.4, Math.max(...blocks.map(b => b.w)));
    const out = []; let x = 0, y = 0, rowH = 0;
    if (d.arr === 'tiling' && d.tile === 'grid') { const cols = Math.ceil(Math.sqrt(blocks.length)), cw = Math.max(...blocks.map(b => b.w)) + gx, ch = Math.max(...blocks.map(b => b.h)) + gy; blocks.forEach((b, i) => out.push({ x: (i % cols) * cw, y: Math.floor(i / cols) * ch })); return out; }
    if (d.arr === 'tiling' && d.tile === 'cols') { const tall = Math.max(Math.sqrt(area) * 1.4, Math.max(...blocks.map(b => b.h))); let colW = 0; for (const b of blocks) { if (y > 0 && y + b.h > tall) { x += colW + gx; y = 0; colW = 0; } out.push({ x, y }); y += b.h + gy; colW = Math.max(colW, b.w); } return out; }
    for (const b of blocks) { if (x > 0 && x + b.w > target) { x = 0; y += rowH + gy; rowH = 0; } out.push({ x, y }); x += b.w + gx; rowH = Math.max(rowH, b.h); }
    return out;
  }

  // Lay out `nodes`. opts: {origin:{x,y}} (where the top-left of the result goes; default the margins), {byName:true} order of loose nodes.
  function run(nodes, edges, style, saved, opts = {}) {
    const p = props(saved), res = new Map(); if (!nodes.length) return res;
    const N = new Map(nodes.map((n, i) => [n.id, { ...n, i, w: Math.max(1, n.w || 1), h: Math.max(1, n.h || 1) }])), G = graph(nodes, edges);
    if (style === 'global' || style === 'incremental') style = styleOf(saved); // Incremental re-arranges a scattered diagram exactly as Global does, and Global after it changes nothing
    if (!SINGLE[style]) throw new Error('Unknown layout style: ' + style);
    const comps = components(nodes, G);
    if (p.disc.byName) comps.sort((a, b) => (a.length === 1) - (b.length === 1) || b.length - a.length); // connected blocks first, loose entities after them (stable otherwise)
    const blocks = comps.map(ids => { const local = SINGLE[style](ids, graph(ids.map(i => N.get(i)), G.E), N, p), bb = bbox(local, N); for (const q of local.values()) { q.x -= bb.x0; q.y -= bb.y0; } return { ids, local, w: bb.w, h: bb.h }; });
    const at = blocks.length === 1 ? [{ x: 0, y: 0 }] : pack(blocks, p);
    blocks.forEach((b, i) => { for (const id of b.ids) res.set(id, { x: b.local.get(id).x + at[i].x, y: b.local.get(id).y + at[i].y }); });
    const bb = bbox(res, N), m = p.gen, prop = m.margin === 'prop', ox = opts.origin ? opts.origin.x : prop ? (bb.w * m.l) / 100 : m.l, oy = opts.origin ? opts.origin.y : prop ? (bb.h * m.t) / 100 : m.t;
    for (const q of res.values()) { q.x = Math.round(q.x - bb.x0 + ox); q.y = Math.round(q.y - bb.y0 + oy); }
    return res;
  }
  // The same overlap test the caller can use to say whether a layout is clean (no two boxes touch).
  const overlaps = (nodes, pos) => { for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) { const a = pos.get(nodes[i].id), b = pos.get(nodes[j].id), A = nodes[i], B = nodes[j]; if (a && b && a.x < b.x + B.w && b.x < a.x + A.w && a.y < b.y + B.h && b.y < a.y + A.h) return true; } return false; };
  return { STYLES, LINES, defaults, props, styleOf, run, overlaps };
})();
if (typeof module !== 'undefined') module.exports = LAYOUT;
