// Data Lineage window drawing (pure): a data flow as one SVG. Tables are boxes titled with the table and its columns (keys marked (PK) / (FK)), a transformation is a rounded
// box with a header (name, type) and two compartments (inputs, outputs), a data stream is an orthogonal line with an arrowhead at its target. The page window
// (data-flow-dialogs.js) and the report draw it with the same function; everything shown is escaped here. What a transformation box shows follows the four display flags
// (Transformation Type, Input and Output Columns, Code Definition, Business Definition; set on the Transformation tab of Diagram and Object Display Options).
const DFL = (() => {
  const node = typeof require === 'function';
  const LN = node ? require('./lineage.js') : LIN;
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const W = 190, TW = 200, HEAD = 22, ROW = 15, MAXROWS = 40;
  const DEFAULT_SHOW = { type: true, io: true, code: false, biz: false };
  const clip = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));
  const firstLine = s => String(s).split(/\r?\n/)[0];

  // What a table component shows: its title and one line per column.
  function tableRows(M, c) {
    const d = LN.describe(M, c.ep), cols = LN.tableColumns(M, c.ep);
    const rows = cols.slice(0, MAXROWS).map(x => ({ text: x.n + (x.pk ? ' (PK)' : x.fk ? ' (FK)' : ''), fk: x.fk && !x.pk }));
    if (cols.length > MAXROWS) rows.push({ text: `… ${cols.length - MAXROWS} more` });
    return { title: d.table, sub: d.system === 'This model' ? '' : d.system, ok: d.ok, rows };
  }
  // A transformation: header lines and its two compartments.
  function trRows(M, t, show) {
    const side = l => l.slice(0, MAXROWS).map(ep => { const d = LN.describe(M, ep); return clip(`${d.table}.${d.col}`, 30); });
    const extra = [];
    if (show.code && t.code) extra.push(clip(firstLine(t.code), 30));
    if (show.biz && t.biz) extra.push(clip(firstLine(t.biz), 30));
    return { head: [t.n, ...(show.type && t.type ? [t.type] : [])], extra, ins: show.io ? side(t.in) : [], outs: show.io ? side(t.out) : [] };
  }
  // Boxes with their geometry: [{id, kind: 'cm'|'tr', x, y, w, h, ...}]
  function boxes(M, df, show = DEFAULT_SHOW) {
    const out = [];
    for (const c of df.cm) { const r = tableRows(M, c); out.push({ id: c.id, kind: 'cm', x: c.x, y: c.y, w: W, h: HEAD + 4 + Math.max(1, r.rows.length) * ROW, r }); }
    for (const t of df.tr) { const r = trRows(M, t, show); out.push({ id: t.id, kind: 'tr', x: t.x, y: t.y, w: TW, h: HEAD + (r.head.length - 1) * ROW + 6 + (r.extra.length ? r.extra.length * ROW + 4 : 0) + Math.max(1, r.ins.length) * ROW + Math.max(1, r.outs.length) * ROW + 12, r }); }
    return out;
  }
  const hit = (list, x, y) => [...list].reverse().find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h);
  // The line between two boxes: from the side of a facing b, bent at the middle, ending at b's near side.
  function route(a, b) {
    const acy = a.y + a.h / 2, bcy = b.y + b.h / 2, acx = a.x + a.w / 2, bcx = b.x + b.w / 2;
    if (a.x + a.w <= b.x) { const mx = (a.x + a.w + b.x) / 2; return { d: `M${a.x + a.w} ${acy}H${mx}V${bcy}H${b.x}`, end: [b.x, bcy], dir: 'e' }; }
    if (b.x + b.w <= a.x) { const mx = (b.x + b.w + a.x) / 2; return { d: `M${a.x} ${acy}H${mx}V${bcy}H${b.x + b.w}`, end: [b.x + b.w, bcy], dir: 'w' }; }
    if (a.y + a.h <= b.y) { const my = (a.y + a.h + b.y) / 2; return { d: `M${acx} ${a.y + a.h}V${my}H${bcx}V${b.y}`, end: [bcx, b.y], dir: 's' }; }
    const my = (b.y + b.h + a.y) / 2;
    return { d: `M${acx} ${a.y}V${my}H${bcx}V${b.y + b.h}`, end: [bcx, b.y + b.h], dir: 'n' };
  }
  const CSS = '.tb{fill:#fff;stroke:#445}.tb.bad{stroke:#a11;stroke-dasharray:4 3}.th{fill:#e8edf6}.tr{fill:#fff8e1;stroke:#a60}.trh{fill:#ffe9a8}.sel{stroke:#06c;stroke-width:2.5}text{font:11px system-ui,sans-serif;fill:#222}.hd{font-weight:600}.sm{font-size:9px;fill:#667}.fk{fill:#1a5fb4}.ln{fill:none;stroke:#222;stroke-width:1.3}.ln.sel{stroke:#06c;stroke-width:2.5}.cmp{fill:none;stroke:#a60;stroke-opacity:.5}';
  // opts: {show, selected: Set of ids, w, h (a minimum canvas)}. Every box carries data-id, every stream data-st, for the window's clicks.
  function svg(M, df, opts = {}) {
    const show = { ...DEFAULT_SHOW, ...(opts.show || {}) }, sel = opts.selected || new Set(), list = boxes(M, df, show), by = new Map(list.map(b => [b.id, b]));
    const width = Math.max(opts.w || 0, 40 + Math.max(0, ...list.map(b => b.x + b.w))), height = Math.max(opts.h || 0, 40 + Math.max(0, ...list.map(b => b.y + b.h)));
    const lines = df.st.map(s => {
      const a = by.get(s.a), b = by.get(s.b); if (!a || !b) return '';
      const r = route(a, b), [x, y] = r.end, ah = { e: `${x} ${y}l-8 -4v8z`, w: `${x} ${y}l8 -4v8z`, s: `${x} ${y}l-4 -8h8z`, n: `${x} ${y}l-4 8h8z` }[r.dir];
      return `<g data-st="${esc(s.id)}"><path class="ln${sel.has(s.id) ? ' sel' : ''}" d="${r.d}"/><path d="M${ah}" fill="${sel.has(s.id) ? '#06c' : '#222'}"/><path d="${r.d}" fill="none" stroke="transparent" stroke-width="10"/></g>`;
    }).join('');
    const box = b => {
      const s = sel.has(b.id) ? ' sel' : '';
      if (b.kind === 'cm') {
        const r = b.r;
        return `<g data-id="${esc(b.id)}"><rect class="tb${r.ok ? '' : ' bad'}${s}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"/><rect class="th" x="${b.x}" y="${b.y}" width="${b.w}" height="${HEAD}"/><text class="hd" x="${b.x + 6}" y="${b.y + 15}">${esc(clip(r.title, 26))}</text>`
          + (r.sub ? `<text class="sm" x="${b.x + b.w - 6}" y="${b.y + 14}" text-anchor="end">${esc(clip(r.sub, 16))}</text>` : '')
          + r.rows.map((x, i) => `<text class="${x.fk ? 'fk' : ''}" x="${b.x + 6}" y="${b.y + HEAD + 14 + i * ROW}">${esc(clip(x.text, 30))}</text>`).join('') + '</g>';
      }
      const r = b.r; let y = b.y + 15, out = `<g data-id="${esc(b.id)}"><rect class="tr${s}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="10"/><rect class="trh" x="${b.x + 1}" y="${b.y + 1}" width="${b.w - 2}" height="${HEAD + (r.head.length - 1) * ROW}" rx="9"/>`;
      r.head.forEach((h, i) => { out += `<text class="${i ? 'sm' : 'hd'}" x="${b.x + b.w / 2}" y="${y + i * ROW}" text-anchor="middle">${esc(clip(h, 30))}</text>`; });
      y = b.y + HEAD + (r.head.length - 1) * ROW + 4;
      for (const x of r.extra) { out += `<text class="sm" x="${b.x + 6}" y="${y + 11}">${esc(x)}</text>`; y += ROW; }
      const part = l => { out += `<rect class="cmp" x="${b.x + 3}" y="${y}" width="${b.w - 6}" height="${Math.max(1, l.length) * ROW + 3}"/>` + l.map((t, i) => `<text x="${b.x + 8}" y="${y + 13 + i * ROW}">${esc(t)}</text>`).join(''); y += Math.max(1, l.length) * ROW + 6; };
      part(r.ins); part(r.outs);
      return out + '</g>';
    };
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}"><style>${CSS}</style>${lines}${list.map(box).join('')}</svg>`;
  }
  return { W, TW, HEAD, ROW, DEFAULT_SHOW, boxes, hit, route, svg, tableRows, trRows };
})();
if (typeof module !== 'undefined') module.exports = DFL;
