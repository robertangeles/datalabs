// Diagram objects (pure, no DOM): shapes, the note, lines, title blocks, text blocks, the symbols of database users and roles, and the container drawn round a
// Business Data Object (our name for it: Entity Group in the later rename pass). diagram.js calls render() and extent() so the page, the image export and the reports agree.
// Model: M.draw [{id, k, lv?, dg?, ...}] (validated by drawProblem in model.js). lv 'p' = drawn in the physical model (absent: logical); dg = the sub model it is drawn in (absent: the main diagram).
const DOB = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { uid };
  // every user-visible label of this feature is here (a later rename pass changes them in one place)
  const LABEL = {
    shapes: [['rect', 'Rectangle'], ['round', 'Rounded Rectangle'], ['circle', 'Circle'], ['pent', 'Pentagon'], ['hex', 'Hexagon'], ['oct', 'Octagon'], ['note', 'Note']],
    shapeDefault: 'Shape', title: 'Title Block', text: 'Text Block', line: 'Line', user: 'User', role: 'Role', bdo: 'Entity Group', bdoDefault: 'Entity Group',
    arrows: [['none', 'None'], ['triangle', 'Triangle'], ['ancient', 'Ancient'], ['basic', 'Basic'], ['diamond', 'Diamond']], lines: [['solid', 'Solid'], ['dash', 'Dash'], ['dot', 'Dot'], ['dashdot', 'Dash Dot'], ['dashdotdot', 'Dash Dot Dot']],
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  const COLOR = /^#[0-9a-fA-F]{6}$/, FAMILY = /^[A-Za-z0-9][A-Za-z0-9 ,._-]{0,63}$/;
  const col = (c, d) => (COLOR.test(c || '') ? c : d), num = (v, d) => (Number.isFinite(v) ? v : d);
  const roleCol = (ctx, k, d) => col(ctx.M.colors && ctx.M.colors[k], d); // Colors & Fonts > Colors: the model's colour of a role, for an object with none of its own
  const SHAPE_SIZE = { rect: [70, 70], round: [70, 70], circle: [100, 100], pent: [110, 85], hex: [100, 100], oct: [100, 100], note: [80, 70] }, SHAPE_W = 70, SHAPE_H = 70, NOTE_W = 80, // the size each shape drops with (at 100%)
     TEXT_W = 120, TEXT_H = 40, TITLE_W = 226, TROW = 18, UROW = 30, BHEAD = 24, BPAD = 16, BEMPTY = 160;
  const showDate = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d); return m ? `${m[2]}/${m[3]}/${m[1]}` : d; }; // the title block shows MM/DD/YYYY (e.g. 11/19/2026); the file keeps ISO
  const kindOf = (M, id) => ((M.draw || []).find(o => o.id === id) || {}).k;
  const has = (M, id) => !!id && (M.draw || []).some(o => o.id === id);
  // a font as inline style (the family is checked again: it goes into markup)
  const fontCss = f => (!f || typeof f !== 'object' ? '' : [FAMILY.test(f.f || '') ? `font-family:'${f.f}'` : '', Number.isInteger(f.s) && f.s >= 6 && f.s <= 72 ? `font-size:${f.s}px` : '', f.b !== undefined ? `font-weight:${f.b ? 700 : 400}` : '', f.i !== undefined ? `font-style:${f.i ? 'italic' : 'normal'}` : '',
    f.u || f.x ? `text-decoration:${[f.u && 'underline', f.x && 'line-through'].filter(Boolean).join(' ')}` : ''].filter(Boolean).join(';'));
  const fontSize = (f, d) => (f && Number.isInteger(f.s) && f.s >= 6 && f.s <= 72 ? f.s : d);

  // ---- which objects a diagram shows
  const scopeOf = ctx => ({ lv: ctx.phys ? 'p' : undefined, dg: ctx.dg ? ctx.dg.id : undefined });
  const visible = (ctx, o) => ctx.level !== 'conceptual' && (o.lv === 'p') === !!ctx.phys && (o.dg || '') === (ctx.dg ? ctx.dg.id : '');
  const list = ctx => (ctx.M.draw || []).filter(o => visible(ctx, o));

  // ---- text layout
  function wrapText(tw, text, maxW) { // greedy wrap; a word longer than the line is cut
    const out = [];
    for (const para of String(text || '').split('\n')) {
      let line = '';
      for (const word of para.split(/\s+/).filter(Boolean)) {
        let w = word;
        while (tw(w) > maxW && w.length > 1) { let n = w.length - 1; while (n > 1 && tw(w.slice(0, n)) > maxW) n--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
        if (line && tw(line + ' ' + w) > maxW) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
      }
      out.push(line);
    }
    return out;
  }
  // the box of a shape, text block, title block or user / role symbol (a shape with Fit Shape is as big as its text)
  function sizeOf(o, tw) {
    if (o.k === 'shape') {
      if (o.fit && o.t) { const ls = String(o.t).split('\n'), f = fontSize(o.tf, 12), w = Math.max(40, Math.ceil(Math.max(...ls.map(l => tw(l))) * f / 12) + 24), h = Math.max(30, ls.length * Math.round(f * 1.35) + 16); return { w, h }; }
      const d = SHAPE_SIZE[o.st] || SHAPE_SIZE.rect; return { w: o.w || d[0], h: o.h || d[1] };
    }
    if (o.k === 'text') return { w: o.w || TEXT_W, h: o.h || TEXT_H };
    if (o.k === 'title') return { w: TITLE_W, h: TROW * 7 };
    if (o.k === 'user' || o.k === 'role') return { w: 120, h: UROW };
    return { w: 0, h: 0 };
  }
  const boxOfObj = (o, tw) => ({ x: o.x, y: o.y, ...sizeOf(o, tw) });

  // ---- the Business Data Object container: the box round the entities it holds that this diagram shows (an empty one sits where it was dropped)
  function bdoBox(ctx, b, api) {
    const bs = (b.ents || []).map(id => api.box(id)).filter(Boolean);
    if (!bs.length) return ctx.dg ? null : { x: num(b.x, 40), y: num(b.y, 40), w: BEMPTY, h: BEMPTY, empty: true };
    const x0 = Math.min(...bs.map(r => r.x)) - BPAD, y0 = Math.min(...bs.map(r => r.y)) - BPAD - BHEAD, x1 = Math.max(...bs.map(r => r.x + r.w)) + BPAD, y1 = Math.max(...bs.map(r => r.y + r.h)) + BPAD;
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }
  function bdoGroup(ctx, b, api) {
    const r = bdoBox(ctx, b, api); if (!r) return '';
    const on = ctx.sel === b.id, nm = esc(b.n), tw = api.textW(b.n) * 1.1, fg = roleCol(ctx, 'bof', '#555555');
    return `<g data-bdo="${esc(b.id)}" class="bdo" transform="translate(${r.x},${r.y})"><rect class="bdo-frame" width="${r.w}" height="${r.h}" rx="14" fill="none" stroke="${on ? '#1a73e8' : fg}" stroke-width="${on ? 2 : 1.3}" ${on ? 'stroke-dasharray="5 3"' : ''} pointer-events="stroke"/>`
      + `<path d="M0 14A14 14 0 0 1 14 0H${r.w - 14}A14 14 0 0 1 ${r.w} 14V${BHEAD}H0Z" fill="${roleCol(ctx, 'bob', '#eef1f6')}" stroke="${fg}" stroke-width="1.3" opacity=".9"/>`
      + `<text class="f-bo" x="10" y="16" font-weight="600" fill="${roleCol(ctx, 'bot', '#000000')}" ${tw > r.w - 20 ? 'textLength="' + Math.max(10, r.w - 20) + '" lengthAdjust="spacingAndGlyphs"' : ''}>${nm}</text></g>`;
  }

  // ---- shapes
  const poly = (n, w, h, rot) => Array.from({ length: n }, (_, i) => { const t = rot + (i * 2 * Math.PI) / n; return `${(w / 2 + (w / 2) * Math.cos(t)).toFixed(1)},${(h / 2 + (h / 2) * Math.sin(t)).toFixed(1)}`; }).join(' ');
  function outline(o, w, h, ol, bg, sw) {
    const a = `fill="${bg}" stroke="${ol}" stroke-width="${sw}"`;
    switch (o.st || 'rect') {
      case 'round': return `<rect width="${w}" height="${h}" rx="${Math.min(14, w / 4, h / 4)}" ${a}/>`;
      case 'circle': return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}" ${a}/>`;
      case 'pent': return `<polygon points="${poly(5, w, h, -Math.PI / 2)}" ${a}/>`;
      case 'hex': return `<polygon points="${poly(6, w, h, 0)}" ${a}/>`;
      case 'oct': return `<polygon points="${poly(8, w, h, Math.PI / 8)}" ${a}/>`;
      case 'note': { const f = Math.min(14, w / 3, h / 3); return `<polygon points="0,0 ${w - f},0 ${w},${f} ${w},${h} 0,${h}" ${a}/><path d="M${w - f} 0V${f}H${w}" fill="none" stroke="${ol}" stroke-width="${sw}"/>`; }
      default: return `<rect width="${w}" height="${h}" ${a}/>`;
    }
  }
  const inset = o => ({ circle: 0.15, pent: 0.2, hex: 0.12, oct: 0.12 })[o.st] || 0;
  const HANDLES = [['nw', 0, 0], ['n', 0.5, 0], ['ne', 1, 0], ['e', 1, 0.5], ['se', 1, 1], ['s', 0.5, 1], ['sw', 0, 1], ['w', 0, 0.5]];
  const handles = (w, h) => HANDLES.map(([k, fx, fy]) => `<rect data-h="${k}" x="${fx * w - 3.5}" y="${fy * h - 3.5}" width="7" height="7" fill="#1a73e8" stroke="#fff" stroke-width="1" style="cursor:${k.length === 2 ? (k === 'nw' || k === 'se' ? 'nwse' : 'nesw') : k === 'n' || k === 's' ? 'ns' : 'ew'}-resize"/>`).join('');
  function textBlockSvg(tw, t, w, h, o, cls, fill, ha, va, wrap, fo) {
    const f = fontSize(fo, 12), lh = Math.round(f * 1.35), lines = wrap ? wrapText(tw, t, Math.max(10, (w - 8) * 12 / f)) : String(t || '').split('\n');
    if (!String(t || '').length) return '';
    const total = lines.length * lh, y0 = va === 'm' ? (h - total) / 2 : va === 'b' ? h - total - 4 : 4, anchor = ha === 'c' ? 'middle' : ha === 'r' ? 'end' : 'start', x = ha === 'c' ? w / 2 : ha === 'r' ? w - 4 : 4;
    const st = [`fill:${fill}`, fontCss(fo)].filter(Boolean).join(';');
    return `<text class="${cls}" style="${esc(st)}" text-anchor="${anchor}">${lines.map((l, i) => `<tspan x="${x}" y="${y0 + (i + 1) * lh - 4}">${esc(l)}</tspan>`).join('')}</text>`;
  }
  function shapeGroup(ctx, o, api) {
    const { w, h } = sizeOf(o, api.textW), on = ctx.sel === o.id || ctx.pend === o.id, bg = col(o.bg, roleCol(ctx, 'shb', '#ffffff')), ol = col(o.ol, roleCol(ctx, 'shf', '#000000')), tcol = col(o.tc, roleCol(ctx, 'shx', '#000000')), ins = inset(o);
    const inner = ins ? `<g transform="translate(${w * ins},${h * ins})">${textBlockSvg(api.textW, o.t, w * (1 - 2 * ins), h * (1 - 2 * ins), o, 'f-st', tcol, o.ha || 'l', o.va || 't', o.wr !== false && !o.fit, o.tf)}</g>`
      : textBlockSvg(api.textW, o.t, w, h, o, 'f-st', tcol, o.ha || 'l', o.va || 't', o.wr !== false && !o.fit, o.tf);
    const nm = ctx.dnames ? `<text class="f-sn" x="0" y="-4" style="fill:${col(o.nc, roleCol(ctx, 'sht', '#000000'))};${esc(fontCss(o.nf))}">${esc(o.n || '')}</text>` : '';
    return `<g data-do="${esc(o.id)}" data-dk="shape" transform="translate(${o.x},${o.y})">${outline(o, w, h, ol, bg, 1)}${inner}${nm}${on ? `<rect width="${w}" height="${h}" fill="none" stroke="#1a73e8" stroke-dasharray="3 2" pointer-events="none"/>${o.fit ? '' : handles(w, h)}` : ''}</g>`;
  }
  function textGroup(ctx, o, api) {
    const { w, h } = sizeOf(o, api.textW), on = ctx.sel === o.id || ctx.pend === o.id;
    return `<g data-do="${esc(o.id)}" data-dk="text" transform="translate(${o.x},${o.y})"><rect width="${w}" height="${h}" fill="#fff" fill-opacity="0"/>${textBlockSvg(api.textW, o.t, w, h, o, 'f-tb', roleCol(ctx, 'tf', '#000000'), 'l', 't', true, o.fo)}${on ? `<rect width="${w}" height="${h}" fill="none" stroke="#1a73e8" stroke-dasharray="3 2" pointer-events="none"/>${handles(w, h)}` : ''}</g>`;
  }
  // ---- title block: Project, File Name, SubModel, Author, Company, Version + Modified, Copyright
  const titleRows = (ctx, o) => [['Project', o.pj !== undefined ? o.pj : ctx.M.name || 'Untitled'], ['File Name', ctx.file || ctx.M.name || 'Untitled'], ['SubModel', ctx.dg ? ctx.dg.n : 'Main Model'], ['Author', o.au !== undefined ? o.au : ctx.M.au || ''], ['Company', o.co !== undefined ? o.co : ctx.M.co || ''], ['Version', o.ver !== undefined ? o.ver : ctx.M.ve !== undefined ? ctx.M.ve : '1.0'], ['Copyright (c)', `${o.cy !== undefined ? o.cy : ctx.M.cy !== undefined ? ctx.M.cy : new Date().getFullYear()} ${o.ct !== undefined ? o.ct : ctx.M.cr || ''}`.trim()]]; // (an unset Author / Company / Copyright text follows the Diagram Properties)
  function titleGroup(ctx, o, api) {
    const rows = titleRows(ctx, o), W = TITLE_W, H = TROW * rows.length, on = ctx.sel === o.id || ctx.pend === o.id;
    const body = rows.map(([l, v], i) => {
      const y = i * TROW + 13, last = i === rows.length - 1;
      return last ? `<text x="5" y="${y}">${esc(l)}  ${esc(v)}</text>` : `<text x="5" y="${y}">${esc(l)}</text><text x="68" y="${y}">:</text><text x="74" y="${y}">${esc(v)}</text>`
        + (l === 'Version' ? `<line x1="98" x2="98" y1="${i * TROW}" y2="${(i + 1) * TROW}" stroke="#000"/><text x="104" y="${y}">Modified:  ${esc(showDate(o.md || o.cr || ''))}</text>` : '');
    }).join('');
    return `<g data-do="${esc(o.id)}" data-dk="title" transform="translate(${o.x},${o.y})"><rect width="${W}" height="${H}" rx="6" fill="#fff" stroke="#000"/>${rows.slice(1).map((_, i) => `<line x1="0" x2="${W}" y1="${(i + 1) * TROW}" y2="${(i + 1) * TROW}" stroke="#000"/>`).join('')}${body}${on ? `<rect width="${W}" height="${H}" fill="none" stroke="#1a73e8" stroke-dasharray="3 2" pointer-events="none"/>` : ''}</g>`;
  }
  // ---- the symbol of a database user or role
  function principalGroup(ctx, o, api) {
    const p = ((o.k === 'user' ? ctx.M.dbusers : ctx.M.dbroles) || []).find(u => u.id === o.ref); if (!p) return '';
    const w = Math.max(90, Math.ceil(api.textW(p.n) + 40)), on = ctx.sel === o.id || ctx.pend === o.id;
    const ico = o.k === 'user' ? '<circle cx="13" cy="10" r="4" fill="#cfe0ff" stroke="#1a4fb3"/><path d="M5 23c0-5 4-7 8-7s8 2 8 7z" fill="#cfe0ff" stroke="#1a4fb3"/>' : '<circle cx="10" cy="11" r="4" fill="#f2c230" stroke="#8a6a00"/><circle cx="17" cy="11" r="4" fill="#f2c230" stroke="#8a6a00"/><path d="M4 24c0-4 3-6 6-6h7c3 0 6 2 6 6z" fill="#f7e19b" stroke="#8a6a00"/>';
    return `<g data-do="${esc(o.id)}" data-dk="${o.k}" transform="translate(${o.x},${o.y})"><rect width="${w}" height="${UROW}" rx="6" fill="#fff" stroke="#555"/>${ico}<text x="30" y="19">${esc(p.n)}</text>${on ? `<rect width="${w}" height="${UROW}" rx="6" fill="none" stroke="#1a73e8" stroke-dasharray="3 2" pointer-events="none"/>` : ''}</g>`;
  }
  const principalBox = (ctx, o, tw) => { const p = ((o.k === 'user' ? ctx.M.dbusers : ctx.M.dbroles) || []).find(u => u.id === o.ref); return p ? { x: o.x, y: o.y, w: Math.max(90, Math.ceil(tw(p.n) + 40)), h: UROW } : null; };

  // ---- lines: from the edge of one box to the edge of another; elbowed (default) with one bend, straight, or curved
  function edgeOf(r, tx, ty) { const cx = r.x + r.w / 2, cy = r.y + r.h / 2, dx = tx - cx, dy = ty - cy; if (!dx && !dy) return [cx, cy]; const t = Math.min(dx ? r.w / 2 / Math.abs(dx) : Infinity, dy ? r.h / 2 / Math.abs(dy) : Infinity); return [cx + dx * t, cy + dy * t]; }
  function routeOf(o, a, b) { // -> {pts, d} (pts: the polyline the arrowheads and verb phrases follow)
    const ac = [a.x + a.w / 2, a.y + a.h / 2], bc = [b.x + b.w / 2, b.y + b.h / 2];
    const apart = a.x + a.w < b.x || b.x + b.w < a.x, above = a.y + a.h < b.y || b.y + b.h < a.y, curved = !!o.cv;
    if (o.ty === 'straight' || (!apart && !above)) {
      const p1 = edgeOf(a, bc[0], bc[1]), p2 = edgeOf(b, ac[0], ac[1]);
      return { pts: [p1, p2], d: curved ? `M${p1}Q${(p1[0] + p2[0]) / 2},${p1[1]} ${p2}` : `M${p1}L${p2}` };
    }
    if (apart) { const r = bc[0] >= ac[0], x1 = r ? a.x + a.w : a.x, x2 = r ? b.x : b.x + b.w, xm = (x1 + x2) / 2, y1 = ac[1], y2 = bc[1]; return { pts: [[x1, y1], [xm, y1], [xm, y2], [x2, y2]], d: curved ? `M${x1},${y1}C${xm},${y1} ${xm},${y2} ${x2},${y2}` : `M${x1},${y1}H${xm}V${y2}H${x2}` }; }
    const dn = bc[1] >= ac[1], y1 = dn ? a.y + a.h : a.y, y2 = dn ? b.y : b.y + b.h, ym = (y1 + y2) / 2, x1 = ac[0], x2 = bc[0];
    return { pts: [[x1, y1], [x1, ym], [x2, ym], [x2, y2]], d: curved ? `M${x1},${y1}C${x1},${ym} ${x2},${ym} ${x2},${y2}` : `M${x1},${y1}V${ym}H${x2}V${y2}` };
  }
  const along = (pts, t) => { const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1])), tot = seg.reduce((s, x) => s + x, 0) || 1; let d = t * tot; for (let i = 0; i < seg.length; i++) { if (d <= seg[i] || i === seg.length - 1) { const k = seg[i] ? d / seg[i] : 0; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * k, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * k]; } d -= seg[i]; } return pts[0]; };
  const tri = (p, q, c) => { const dx = p[0] - q[0], dy = p[1] - q[1], l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l; return `<polygon points="${p[0]},${p[1]} ${p[0] - ux * 11 - uy * 5},${p[1] - uy * 11 + ux * 5} ${p[0] - ux * 11 + uy * 5},${p[1] - uy * 11 - ux * 5}" fill="${c}" stroke="${c}" stroke-width="1"/>`; };
  // The five arrow styles: Triangle = a filled triangle; Ancient = a small solid head with short barbs, about 8 px long; Basic = an open V of two thin strokes; Diamond = a filled diamond
  // about 14 x 8 px centred on the line's end. p is the end, q the point before it.
  const head = (st, p, q, c) => {
    if (st === 'triangle') return tri(p, q, c);
    const dx = p[0] - q[0], dy = p[1] - q[1], l = Math.hypot(dx, dy) || 1, u = [dx / l, dy / l], n = [-u[1], u[0]], at = (a, b) => `${(p[0] - u[0] * a + n[0] * b).toFixed(1)},${(p[1] - u[1] * a + n[1] * b).toFixed(1)}`;
    if (st === 'ancient') return `<polygon class="ah-ancient" points="${at(0, 0)} ${at(8, 3.5)} ${at(5.5, 0)} ${at(8, -3.5)}" fill="${c}" stroke="${c}" stroke-width="1"/>`;
    if (st === 'basic') return `<polyline class="ah-basic" points="${at(9, 4)} ${at(0, 0)} ${at(9, -4)}" fill="none" stroke="${c}" stroke-width="1"/>`;
    if (st === 'diamond') return `<polygon class="ah-diamond" points="${at(-7, 0)} ${at(0, 4)} ${at(7, 0)} ${at(0, -4)}" fill="${c}" stroke="${c}" stroke-width="1"/>`;
    return '';
  };
  function lineGroup(ctx, o, api) {
    const a = api.box(o.a), b = api.box(o.b); if (!a || !b) return '';
    const g = routeOf(o, a, b), c = col(o.col, roleCol(ctx, 'ln', '#000000')), w = Number.isInteger(o.w) && o.w >= 1 && o.w <= 5 ? o.w : 1, on = ctx.sel === o.id || ctx.pend === o.id, pts = g.pts, dash = { dash: '6 4', dot: '2 3', dashdot: '6 3 2 3', dashdotdot: '6 3 2 3 2 3' }[o.lt] || '';
    const heads = head(o.ta, pts[pts.length - 1], pts[pts.length - 2], c) + head(o.sa, pts[0], pts[1], c);
    const lab = (t, s) => { if (!t) return ''; const p = along(pts, s); return `<text class="f-vb" x="${p[0]}" y="${p[1] - 5}" text-anchor="middle" stroke="#fafafa" stroke-width="3" paint-order="stroke">${esc(t)}</text>`; };
    const texts = (ctx.sverbs !== false ? lab(o.vp, 0.3) + lab(o.ivp, 0.7) : '') + (ctx.slname ? lab(o.n, 0.5) : ''); // Drawing Shapes tab: Display Verb Phrases, Display Shape Line Name
    return `<g data-do="${esc(o.id)}" data-dk="line"><path d="${g.d}" fill="none" stroke="${c}" stroke-width="${w}" ${dash ? `stroke-dasharray="${dash}"` : ''}${on ? ' filter="none"' : ''}/>${heads}<path d="${g.d}" fill="none" stroke="transparent" stroke-width="12" pointer-events="stroke"/>${texts}`
      + `${on ? `<path d="${g.d}" fill="none" stroke="#1a73e8" stroke-width="${w + 2}" opacity=".35" pointer-events="none"/><circle cx="${pts[0][0]}" cy="${pts[0][1]}" r="3.5" fill="#1a73e8"/><circle cx="${pts[pts.length - 1][0]}" cy="${pts[pts.length - 1][1]}" r="3.5" fill="#1a73e8"/>` : ''}</g>`;
  }

  // ---- the drawing layer (below the relationships and entities) and the extent of what it draws
  // api = { box(id) -> {x,y,w,h} | null for an entity or view this diagram shows, textW(s) }
  const withObjectBoxes = (ctx, api) => { const m = new Map(list(ctx).filter(o => o.k !== 'line').map(o => [o.id, o.k === 'user' || o.k === 'role' ? principalBox(ctx, o, api.textW) : boxOfObj(o, api.textW)])); return { ...api, box: id => m.get(id) || api.box(id) }; };
  function render(ctx, api0) {
    if (ctx.level === 'conceptual') return '';
    const api = withObjectBoxes(ctx, api0), os = list(ctx);
    return (ctx.M.bdo || []).map(b => bdoGroup(ctx, b, api)).join('') + os.filter(o => o.k !== 'line' && !(o.k === 'shape' && ctx.dshapes === false)).map(o => ({ shape: shapeGroup, text: textGroup, title: titleGroup, user: principalGroup, role: principalGroup })[o.k](ctx, o, api)).join('') + (ctx.dsrel === false ? '' : os.filter(o => o.k === 'line').map(o => lineGroup(ctx, o, api)).join(''));
  }
  function extent(ctx, api0) { // [{p:{x,y}, w, h}] like the entities' boxes in DG.bounds
    if (ctx.level === 'conceptual') return [];
    const api = withObjectBoxes(ctx, api0);
    return [...list(ctx).filter(o => o.k !== 'line').map(o => ({ o, r: api.box(o.id) })).filter(x => x.r).map(({ r }) => ({ p: { x: r.x, y: r.y }, w: r.w, h: r.h })), ...(ctx.M.bdo || []).map(b => bdoBox(ctx, b, api)).filter(Boolean).map(r => ({ p: { x: r.x, y: r.y }, w: r.w, h: r.h }))];
  }

  // ---- changing the model (every function is one undoable step for its caller)
  const newName = (M, base, re) => { const n = Math.max(0, ...(M.draw || []).filter(o => o.k === 'shape').map(o => { const m = re.exec(o.n || ''); return m ? +m[1] : 0; })); return base + (n + 1); };
  const put = (M, o) => { (M.draw = M.draw || []).push(o); return o; };
  function scoped(o, scope) { if (scope && scope.lv) o.lv = scope.lv; if (scope && scope.dg) o.dg = scope.dg; return o; }
  function addShape(M, st, at, scope) { // the shape is dropped with its top-left corner at `at`; every shape, the note too, takes the next Shape<n> (one counter)
    const [w, h] = SHAPE_SIZE[st] || SHAPE_SIZE.rect, o = { id: MD.uid(), k: 'shape', st, n: newName(M, LABEL.shapeDefault, /^Shape(\d+)$/), x: Math.round(at.x), y: Math.round(at.y), w, h };
    return put(M, scoped(o, scope));
  }
  const today = () => new Date().toISOString().slice(0, 10);
  function addTitle(M, at, scope, now = today()) { return put(M, scoped({ id: MD.uid(), k: 'title', x: Math.round(at.x), y: Math.round(at.y), cr: now, md: now }  /* (Author, Company, Version and the copyright follow the Diagram Properties until this block is edited) */, scope)); }
  function addText(M, at, size, text, scope) { return put(M, scoped({ id: MD.uid(), k: 'text', x: Math.round(at.x), y: Math.round(at.y), w: Math.max(10, Math.round(size.w)), h: Math.max(10, Math.round(size.h)), t: text || '' }, scope)); }
  function addLine(M, a, b, scope) { // null when an end is missing or both are the same
    if (!a || !b || a === b) return null; return put(M, scoped({ id: MD.uid(), k: 'line', a, b, ta: 'triangle' }, scope)); // an arrowhead at the target
  }
  function addPrincipal(M, kind, at, scope) { // a new database user or role, named User1 / Role1 ..., with its symbol
    const field = kind === 'user' ? 'dbusers' : 'dbroles', word = kind === 'user' ? 'User' : 'Role', names = new Set([...(M.dbusers || []), ...(M.dbroles || [])].map(u => u.n.toLowerCase()));
    let i = (M[field] || []).length + 1; while (names.has((word + i).toLowerCase())) i++;
    const p = { id: MD.uid(), n: word + i }; (M[field] = M[field] || []).push(p);
    return put(M, scoped({ id: MD.uid(), k: kind, ref: p.id, x: Math.round(at.x), y: Math.round(at.y) }, scope));
  }
  function setLine(M, id, patch) { const o = (M.draw || []).find(x => x.id === id && x.k === 'line'); if (!o) return null; for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '' || v === false) delete o[k]; else o[k] = v; return o; }
  function del(M, id) { const had = has(M, id); M.draw = (M.draw || []).filter(o => o.id !== id && o.a !== id && o.b !== id); if (!M.draw.length) delete M.draw; return had; }
  function order(M, id, how) { // Bring to Front, Send to Back, Bring Forward, Send Backward
    const l = M.draw || [], i = l.findIndex(o => o.id === id); if (i < 0) return false;
    const [o] = l.splice(i, 1), j = how === 'front' ? l.length : how === 'back' ? 0 : how === 'forward' ? Math.min(l.length, i + 1) : Math.max(0, i - 1); l.splice(j, 0, o); return true;
  }
  // Containment (help: Locking Data Model Objects to a Drawing Shape): with it on, the entities and views inside the shape move with it
  const insideIds = (ctx, o, api) => { const r = boxOfObj(o, api.textW); return [...(ctx.M.e || []), ...(ctx.M.views || [])].map(x => ({ id: x.id, b: api.box(x.id) })).filter(x => x.b && x.b.x + x.b.w / 2 >= r.x && x.b.x + x.b.w / 2 <= r.x + r.w && x.b.y + x.b.h / 2 >= r.y && x.b.y + x.b.h / 2 <= r.y + r.h).map(x => x.id); };
  function copyOut(M, ids) { // the objects (not the lines) and the lines between two copied objects
    const set = new Set(ids), os = (M.draw || []).filter(o => o.k !== 'line' && set.has(o.id)), keep = new Set(os.map(o => o.id));
    return JSON.parse(JSON.stringify([...os, ...(M.draw || []).filter(o => o.k === 'line' && keep.has(o.a) && keep.has(o.b))]));
  }
  function pasteIn(M, data, dx, dy, scope) { // new ids; a symbol of a user the model does not have, or an attachment it does not have, is left out
    const map = new Map(), made = [], users = new Set([...(M.dbusers || []), ...(M.dbroles || [])].map(u => u.id));
    for (const o of (data || []).filter(x => x.k !== 'line')) {
      if (o.ref && !users.has(o.ref)) continue; const c = JSON.parse(JSON.stringify(o)); map.set(o.id, c.id = MD.uid()); c.x += dx; c.y += dy; delete c.lv; delete c.dg; if (c.ab) { c.ab = c.ab.filter(i => (M.atts || []).some(a => a.id === i.id)); if (!c.ab.length) delete c.ab; } made.push(put(M, scoped(c, scope)));
    }
    for (const o of (data || []).filter(x => x.k === 'line')) if (map.has(o.a) && map.has(o.b)) { const c = JSON.parse(JSON.stringify(o)); c.id = MD.uid(); c.a = map.get(o.a); c.b = map.get(o.b); delete c.lv; delete c.dg; if (c.ab) delete c.ab; made.push(put(M, scoped(c, scope))); }
    return made.map(o => o.id);
  }
  // ---- Business Data Objects (M.bdo): the editor's rules
  const bdoNewName = M => 'Entity Group' + (Math.max(0, ...(M.bdo || []).map(b => { const m = /^(?:Entity Group|Business Data Object)(\d+)$/.exec(b.n || ''); return m ? +m[1] : 0; })) + 1);
  function bdoAdd(M, at) { const n = bdoNewName(M), b = { id: MD.uid(), n, pn: n, ents: [], x: Math.round(at.x), y: Math.round(at.y) }; (M.bdo = M.bdo || []).push(b); return b; }
  const bdoOf = (M, entId) => (M.bdo || []).find(b => b.ents.includes(entId)); // an entity belongs to one object only
  const bdoPool = (M, b) => M.e.filter(e => { const o = bdoOf(M, e.id); return !o || o === b; }); // what the Containment list offers: entities in no other object
  function bdoSetEnts(M, b, ids) { b.ents = [...new Set(ids)].filter(id => M.e.some(e => e.id === id) && (!bdoOf(M, id) || bdoOf(M, id) === b)); if (b.root && !b.ents.includes(b.root)) delete b.root; return b; }
  function bdoDel(M, id) { M.bdo = (M.bdo || []).filter(b => b.id !== id); if (!M.bdo.length) delete M.bdo; }
  return { LABEL, showDate, SHAPE_SIZE, SHAPE_W, SHAPE_H, NOTE_W, TEXT_W, TEXT_H, TITLE_W, handles, wrapText, sizeOf, boxOfObj, principalBox, routeOf, visible, list, has, kindOf, scopeOf, render, extent, bdoBox, titleRows, fontCss,
    addShape, addTitle, addText, addLine, addPrincipal, setLine, del, order, insideIds, copyOut, pasteIn, bdoNewName, bdoAdd, bdoOf, bdoPool, bdoSetEnts, bdoDel };
})();
if (typeof module !== 'undefined') module.exports = DOB;
