// Diagram rendering (pure, no DOM): the page and the HTML/PDF reports draw from here, so they always agree.
// ctx = {M, dg, phys, target, sel?, pend?}  dg = a subject-area diagram {objs:[{id,x,y}]} or null for the main diagram,
// whose positions are e.x/e.y (entities) and v.x/v.y (views). A view shows in the logical diagram unless it is Physical Only, in the physical one unless it is Logical Only.
const DG = (() => {
  const node = typeof require === 'function';
  const D = node ? require('./ddl.js') : { tname, cname, ptype, physName };
  const OB = node ? require('./diagram-objects.js') : DOB; // shapes, lines, title and text blocks, Business Data Object frames
  const MD = node ? require('./model.js') : { type, ent, conOf, fkLinks, fkNul, FONT_ROLES, fontsProblem, domainOf, relCard, clusterOf, clusterRels, viewById, isStructured };
  const esc = s => String(s).replace(/[&<>"]/g, c => '&#' + c.charCodeAt(0) + ';');
  const W = 180, VH = 84, ROW = 20, HEAD = 28;
  // An entity box: a header, then the key columns, a divider, then the other columns (key columns first, each group in the model's own order).
  // ctx.detail is the Display Level: 'all' Logical Attribute Order (default: key compartment, divider, the rest), 'physical' Physical Attribute Ordering (one compartment in sequence order, keys and others interleaved as the sequence has them, PK marked), 'names' Entity (name only), 'definition' / 'note' (that text), 'keys' Primary Key Only, 'allkeys' All Keys (primary keys, then only the foreign keys).
  // Options (ctx.types Datatype, dom Domain, nul Null Option, akt Alternate Key, iet Inversion Entry, idxc Indexes, ncomp Name Compartment, bmp Attribute Bitmaps, shadow) add what each row says.
  const noFk = ctx => !!ctx && ctx.notation === 'filtered'; // Filtered IE (No FKs): foreign key attributes are not drawn at all
  const lvl = ctx => (ctx && ctx.detail) || 'all';
  const shown = (ctx, e) => { const l = lvl(ctx), r = l === 'all' || l === 'physical' ? e.a : l === 'keys' ? e.a.filter(a => a.pk) : l === 'allkeys' ? e.a.filter(a => a.pk || a.fk) : []; const ha = hidAttrs(ctx, e); return (noFk(ctx) ? r.filter(a => !a.fk) : r).filter(a => !ha.includes(a.id)); };
  const hidAttrs = (ctx, e) => (ctx && ctx.dg && ctx.dg.ha && ctx.dg.ha[e.id]) || []; // the sub model's Attributes tab: what it leaves out (an ellipsis row says so)
  const moreRow = (ctx, e) => ['all', 'physical', 'keys', 'allkeys'].includes(lvl(ctx)) && hidAttrs(ctx, e).length > 0;
  const keys = (ctx, e) => (lvl(ctx) === 'physical' ? [] : shown(ctx, e).filter(a => a.pk)), others = (ctx, e) => (lvl(ctx) === 'physical' ? shown(ctx, e) : shown(ctx, e).filter(a => !a.pk));
  const textLines = (ctx, e) => { const l = lvl(ctx); return l === 'definition' ? wrap(e.d, 34) : l === 'note' ? wrap(e.note, 34) : null; }; // null = the level lists attributes
  // The Indexes compartment: the primary key, then each alternate key / inversion entry with its tag (AK1 = the first alternate key, whatever it is called).
  const idxKinds = (ctx, e) => [...(e.a.some(a => a.pk) ? ['ipk'] : []), ...(e.ak || []).map(() => 'iuq'), ...ies(e).map(() => 'inu')]; // the category of each Indexes line, in idxLines' order
  const idxLines = (ctx, e) => (ctx && ctx.idxc ? [...(e.a.some(a => a.pk) ? ['PK' + (e.no || '')] : []), ...(e.ak || []).map((k, i) => `${k.n} (AK${i + 1})`), ...ies(e).map((k, i) => `${k.n} (IE${i + 1})`)] : []);
  const ies = e => (e.idx || []).filter(i => !i.uq); // inversion entries: the non-unique indexes
  const H = (e, ctx) => {
    if (e.sz) return e.sz.h;
    const t = textLines(ctx, e), n = shown(ctx, e).length, l = lvl(ctx), il = idxLines(ctx, e);
    const body = l === 'names' ? 0 : t ? Math.max(1, t.length) * ROW : Math.max(1, n + (moreRow(ctx, e) ? 1 : 0)) * ROW + (keys(ctx, e).length && others(ctx, e).length ? 6 : 0);
    return HEAD + body + 6 + (il.length ? il.length * ROW + 6 : 0);
  };
  const dependent = e => e.a.some(a => a.pk && a.fk); // its key includes a parent's key (IDEF1X draws these with rounded corners)
  const COLOR = /^#[0-9a-fA-F]{6}$/;

  // The live {x,y} of an object in this diagram (a sub-diagram has its own coordinates). Undefined when it is not shown there.
  const posRef = (M, dg, o) => (dg ? dg.objs.find(p => p.id === o.id) : o);
  const P = (ctx, o) => posRef(ctx.M, ctx.dg, o);
  const picked = (ctx, id) => ctx.sel === id || ctx.pend === id || !!(ctx.multi && ctx.multi.has(id)); // selected, being related, or one of several selected
  const entities = ctx => ctx.M.e.filter(e => P(ctx, e));
  const views = ctx => (ctx.dviews !== false && !(ctx.phys && ctx.noViews) ? (ctx.M.views || []).filter(v => P(ctx, v) && !(ctx.phys ? v.lo : v.po)) : []);
  const hiddenHere = (ctx, r) => !!r.hid && r.hid.includes(ctx.dg ? ctx.dg.id : ''); // Hide Relationship is per diagram (the main diagram is '')
  const rels = ctx => ctx.M.r.filter(r => P(ctx, MD.ent(ctx.M, r.p)) && P(ctx, MD.ent(ctx.M, r.c)) && !hiddenHere(ctx, r));

  // Where the centre-to-centre line leaves box a. (Boxes are as wide as their longest line; see wOf.)
  function edgeTo(ctx, a, pa, tx, ty) { // where the line from the centre of box a to the point (tx, ty) leaves a
    const wa = wOf(ctx, a), ax = pa.x + wa / 2, ay = pa.y + H(a, ctx) / 2, dx = tx - ax, dy = ty - ay;
    const t = Math.min(wa / 2 / Math.abs(dx), H(a, ctx) / 2 / Math.abs(dy));
    return [ax + dx * t, ay + dy * t];
  }
  const edge = (ctx, a, pa, b, pb) => edgeTo(ctx, a, pa, pb.x + wOf(ctx, b) / 2, pb.y + H(b, ctx) / 2);
  const mk = (id, refX, d, w = 12) => `<marker id="mk-${id}" viewBox="0 0 ${w} 12" refX="${refX}" refY="6" markerWidth="${w}" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto">${d}</marker>`;
  const S = 'stroke="#333" stroke-width="1.5"';
  const DEFS = `<defs>
 ${mk('foot', 12, `<path d="M0 6L12 0M0 6H12M0 6L12 12" fill="none" ${S}/>`)}
 ${mk('footS', 0, `<path d="M12 6L0 0M12 6H0M12 6L0 12" fill="none" ${S}/>`)}
 ${mk('bar', 0, `<path d="M5 0V12" ${S}/>`)}
 ${mk('barE', 12, `<path d="M7 0V12" ${S}/>`)}
 <symbol id="k-pk" viewBox="0 0 14 14"><circle cx="4.5" cy="4.5" r="3" fill="#f2c230" stroke="#8a6a00" stroke-width="1"/><path d="M6.7 6.7L12 12M9.5 9.5l1.6-1.6M11 11l1.4-1.4" stroke="#8a6a00" stroke-width="1.3" fill="none"/></symbol>
 <symbol id="k-fk" viewBox="0 0 14 14"><circle cx="4.5" cy="4.5" r="3" fill="#cfe0ff" stroke="#1a4fb3" stroke-width="1"/><path d="M6.7 6.7L12 12M9.5 9.5l1.6-1.6M11 11l1.4-1.4" stroke="#1a4fb3" stroke-width="1.3" fill="none"/></symbol>
 <symbol id="k-col" viewBox="0 0 14 14"><path d="M7 2.5L11.5 7 7 11.5 2.5 7z" fill="#d6e6f7" stroke="#5b7ea6" stroke-width="1"/></symbol>
 ${mk('cfoot', 26, `<circle cx="5" cy="6" r="4.2" fill="#fff" ${S}/><path d="M14 6L26 0M14 6H26M14 6L26 12" fill="none" ${S}/>`, 26)}
 ${mk('bfoot', 26, `<path d="M5 0V12" ${S}/><path d="M14 6L26 0M14 6H26M14 6L26 12" fill="none" ${S}/>`, 26)}
 ${mk('cfootS', 0, `<circle cx="21" cy="6" r="4.2" fill="#fff" ${S}/><path d="M12 6L0 0M12 6H0M12 6L0 12" fill="none" ${S}/>`, 26)}
 ${mk('bfootS', 0, `<path d="M21 0V12" ${S}/><path d="M12 6L0 0M12 6H0M12 6L0 12" fill="none" ${S}/>`, 26)}
 ${mk('circE', 22, `<path d="M11 6H22" fill="none" ${S}/><circle cx="6.5" cy="6" r="4.2" fill="#fff" ${S}/>`, 22)}
 ${mk('dot', 12, `<circle cx="6" cy="6" r="4.2" fill="#333" ${S}/>`)}
 ${mk('dotS', 0, `<circle cx="6" cy="6" r="4.2" fill="#333" ${S}/>`)}
 ${mk('dia', 0, `<path d="M0 6L6 1.5L12 6L6 10.5Z" fill="#fff" ${S}/>`)}
 ${mk('diaE', 12, `<path d="M0 6L6 1.5L12 6L6 10.5Z" fill="#fff" ${S}/>`)}
 ${mk('circ', 0, `<circle cx="7" cy="6" r="4.5" fill="#fff" ${S}/>`)}
 ${mk('arrow', 12, `<path d="M0 1.5L12 6L0 10.5Z" fill="#333" stroke="#333" stroke-width="1"/>`)}
 ${mk('triS', 0, `<path d="M0.8 6L13 0.8V11.2Z" fill="#fff" ${S}/>`, 14)}</defs>`;
  // The page styles these with app.css; a standalone SVG (reports) carries its own.
  const SVG_CSS = '.mvsrc{fill:#666;opacity:.55}.mvline{stroke:#222;stroke-width:2}.box{fill:#fff;stroke:#333}.hd{fill:#ece6d6;stroke:#333}.box.view{fill:#e6e6e6}.hd.view{fill:#d2d2d2}.box.concept{fill:#fff;stroke:#3d5a3d}.hd.concept{fill:#dcebd9;stroke:#3d5a3d}.box.unlinked{stroke-dasharray:5 3}.lnk{fill:#2f6fd0}.verb{font-size:11px;font-style:italic;fill:#334}text{font:12px system-ui,sans-serif;fill:#222}.t{font-weight:600;font-size:13px}.pk{font-weight:700}.fk{fill:#1a4fb3}.ty,.tg{fill:#555}.fkpk{fill:#c0261c}.card{font-size:11px;font-weight:600}.vp{font-size:11px;font-style:italic;fill:#334}.dv{stroke:#333;stroke-width:1}.rel{stroke:#333;stroke-width:1.5;fill:none}.hit{display:none}';

  // Colors & Fonts > Fonts: one CSS rule per font the person set (the family is validated to a safe character set by validate; size 6..72).
  const fontDecl = (f, q = '"') => [f.f ? `font-family:${q}${f.f}${q}` : '', f.s ? `font-size:${f.s}px` : '', f.b !== undefined ? `font-weight:${f.b ? 700 : 400}` : '', f.i !== undefined ? `font-style:${f.i ? 'italic' : 'normal'}` : '', f.u || f.x ? `text-decoration:${[f.u && 'underline', f.x && 'line-through'].filter(Boolean).join(' ')}` : ''].filter(Boolean).join(';');
  const fontCss = fonts => (!fonts || MD.fontsProblem(fonts) ? [] : FONT_ROLES_OF(fonts)).map(([k, sel]) => { const d = fontDecl(fonts[k]); return d ? `${sel}{${d}}` : ''; }).join('');
  // Colours: a role's colour (Colors & Fonts > Colors) and an entity's own (Entity/Attributes Colors and Fonts). All are #rrggbb (validate refuses anything else) and go into style attributes.
  const hex = c => (COLOR.test(c || '') ? c : '');
  const roleC = (ctx, k) => hex(ctx.M.colors && ctx.M.colors[k]);
  const sty = (...p) => { const t = p.filter(Boolean).join(';'); return t ? ` style="${t}"` : ''; };
  // the entity's foreground: its own Outline, else the model's Entity Foreground (the colour 'Inherit from parent entity foreground' passes on)
  const entFg = (ctx, e) => hex(e && e.ol) || roleC(ctx, 'ef');
  // text of one category of an entity: its own colour and font (ov: the row's own, e.rs[attribute id], set from the Colors and Fonts dialog's Current Text Selection), else the model's role colour (inherited key roles may take the parent entity's foreground)
  // (catStyle's fonts use single quotes: they go inside a style="..." attribute)
  const catStyle = (ctx, e, k, parent, ov) => { const own = hex(ov && ov.c) || hex(e.fc && e.fc[k]), inh = !own && ctx.M.cinh && ctx.M.cinh[k] && parent ? entFg(ctx, parent) : '', c = own || inh || roleC(ctx, k === 'en' ? 'et' : k), f = ov && ov.f ? { ...(e.ff && e.ff[k]), ...ov.f } : e.ff && e.ff[k]; return sty(c && `fill:${c}`, f && !MD.fontsProblem({ en: f }) && fontDecl(f, "'")); };
  const FONT_ROLES_OF = fonts => MD.FONT_ROLES.filter(([k, , sel]) => sel && fonts && fonts[k] && typeof fonts[k] === 'object').map(([k, , sel]) => [k, sel]);
  const fontScale = ctx => { const f = ctx.M.fonts; return f ? Math.max(1, ...Object.entries(f).map(([k, v]) => ((v && v.s) || 0) / (k === 'en' ? 13 : 12)), ...Object.values(f).map(v => (v && v.b ? 1.1 : 1))) : 1; }; // the box has to hold the widest text
  const dn0 = (ctx, e) => (ctx.phys ? D.tname(e) : e.n);
  const da = (ctx, a) => (ctx.phys ? D.cname(a) : a.n);
  // Display Table Names / Display Column Names: the other name follows in brackets, also when both are the same: `logical (table)`; a physical model reads `table (entity)`
  const dn = (ctx, e) => (ctx.tnames ? `${dn0(ctx, e)} (${ctx.phys ? e.n : D.tname(e)})` : dn0(ctx, e));
  const dt = (ctx, a) => (ctx.phys ? D.ptype(ctx.M, a, ctx.target) : MD.type(ctx.M, a));
  // Box width: pure code cannot measure text, so estimate it per character, deliberately a little wide (fonts differ by platform),
  // rounded up so layouts are stable. The e2e suite measures the real rendered text and fails if any line outgrows its box.
  const cw = c => c === 'W' ? 14 : c === 'M' ? 11 : c === 'm' || c === 'w' ? 9.5 : /[A-Z]/.test(c) ? 8 : /[iljtIf.,:;'|!]/.test(c) ? 4.2 : c === ' ' ? 3.8 : /[r()\[\]\-]/.test(c) ? 5.2 : /[0-9]/.test(c) ? 6.6 : 6;
  const textW = (s, bold) => [...String(s)].reduce((w, c) => w + cw(c), 0) * (bold ? 1.2 : 1);
  const PAD = 22;
  const ICON = 26, GAP = 22, COLGAP = 14;
  // Box widths are worked out once per drawing (the cache lives on ctx and is dropped when a drawing starts): a relationship line needs both of its boxes' widths several times.
  function wOf(ctx, e) {
    const cache = ctx._wc || (ctx._wc = new Map()), hit = cache.get(e.id);
    if (hit !== undefined) return hit;
    const w = e.sz ? e.sz.w : wOfNow(ctx, e); cache.set(e.id, w); return w; // e.sz: a size set by dragging a Resize handle (kept per entity, not per diagram)
  }
  // One row says: name (+ ' (PK)' where marked, + ' (FK)'), then the columns of the options that are on. Key tags read (AK1:2) = the 1st alternate key, this column 2nd in it.
  // Full Rolename (Display Options > Relationship): a role-named foreign key reads <Rolename>.<Parent key name> in the entity box; not drawn on the line.
  const keyName = (ctx, a) => { const m = ctx._am || (ctx._am = new Map(ctx.M.e.flatMap(e => e.a).map(x => [x.id, x]))), k = m.get(a.fk.ref); return k ? k.n : ''; };
  const shownName = (ctx, a) => { const n = ctx.rfull === true && !ctx.phys && a.fk && a.fk.role && keyName(ctx, a) ? `${a.fk.role}.${keyName(ctx, a)}` : da(ctx, a); return ctx.cnames ? `${n} (${ctx.phys ? a.n : D.cname(a)})` : n; };
  const label = (ctx, a) => shownName(ctx, a) + ((ctx.phys || lvl(ctx) === 'physical') && a.pk ? ' (PK)' : '') + (a.fk ? ' (FK)' : '');
  const nnOf = (ctx, a) => { const d = MD.domainOf(ctx.M, a), o = MD.fkNul(a); return o !== undefined ? !o : !!(a.pk || a.nn || (d && d.nn) || (a.fk && MD.fkLinks(a).some(l => { const r = ctx.M.r.find(x => x.id === l.rel); return r && !r.opt; }))); };
  const tags = (list, kind) => { const m = new Map(); list.forEach((k, i) => (k.cols || []).forEach((c, p) => { if (!m.has(c)) m.set(c, []); m.get(c).push(`(${kind}${i + 1}:${p + 1})`); })); return m; };
  function layout(ctx, e) {
    const rs = shown(ctx, e), on = [ctx.dom && 'dom', ctx.types !== false && 'ty', ctx.nul && 'nul', !ctx.phys && ctx.akt && 'ak', !ctx.phys && ctx.iet && 'ie'].filter(Boolean);
    const ak = tags(e.ak || [], 'AK'), ie = tags(ies(e), 'IE');
    const cell = (k, a) => { if (k === 'dom') { const d = MD.domainOf(ctx.M, a); return d ? `(${d.n})` : ''; } return k === 'ty' ? dt(ctx, a) : k === 'nul' ? (nnOf(ctx, a) ? 'NOT NULL' : 'NULL') : (k === 'ak' ? ak : ie).get(a.id) ? (k === 'ak' ? ak : ie).get(a.id).join(' ') : ''; };
    const cw = on.map(k => Math.max(0, ...rs.map(a => textW(cell(k, a))))), icon = ctx.bmp === false ? 8 : ICON;
    const need = icon + Math.max(0, ...rs.map(a => textW(label(ctx, a)))) + (on.length ? GAP + cw.reduce((n, x) => n + x, 0) + (on.length - 1) * COLGAP : 0) + 10;
    return { rs, on, cell, cw, icon, need };
  }
  function wOfNow(ctx, e) {
    const t = textLines(ctx, e), il = idxLines(ctx, e);
    const longest = Math.max(layout(ctx, e).need, ...(t || []).map(l => textW(l) + 20), ...il.map(l => textW(l) + 20), textW(dn(ctx, e), true) * 1.1 + PAD, 0);
    return Math.max(W, Math.ceil(longest * fontScale(ctx) / 10) * 10);
  }
  // A view: the name above a grey box, one row per view column (its alias or name); a view with no columns is an empty box. A raw view shows the first lines of its SQL.
  const vlines = v => (v.sql || '').split('\n').slice(0, 3).map(l => (l.length > 26 ? l.slice(0, 25) + '…' : l));
  const vrows = (ctx, v) => MD.isStructured(v) ? (v.vc || []).map(c => viewColLabel(ctx, v, c)) : vlines(v);
  const viewColLabel = (ctx, v, c, depth = 0) => { if (c.al) return c.al; if (depth > 20) return ''; // (validate refuses cycles; a bound as well, in case a model reaches here unchecked)
     if (c.a) { const a = ctx.M.e.flatMap(e => e.a).find(x => x.id === c.a); return a ? da(ctx, a) : ''; } if (c.c) { const t = v.tb.find(x => x.id === c.t), w = t && MD.viewById(ctx.M, t.e), k = w && (w.vc || []).find(x => x.id === c.c); return k ? viewColLabel(ctx, w, k, depth + 1) : ''; } return c.x || ''; };
  const vH = (ctx, v) => (MD.isStructured(v) ? HEAD + Math.max(1, vrows(ctx, v).length) * ROW + 6 : VH);
  const vW = (ctx, v) => Math.max(W, Math.ceil(Math.max(textW('«view» ' + (v.pn || D.physName(v.n)), true) * 1.1 + PAD, ...vrows(ctx, v).map(l => textW(l) + 24)) / 10) * 10);
  const vBox = (ctx, v) => ({ ...P(ctx, v), w: vW(ctx, v), h: vH(ctx, v) });

  const boxOf = (ctx, e, p) => ({ x: p.x, y: p.y, w: wOf(ctx, e), h: H(e, ctx) });
  // Right-angled routing between two boxes {x,y,w,h}: leave the side that faces the other box, bend once in the gap, arrive at the facing side.
  // Returns the same {d, mx, my, p1, p2} as the straight geometry (p1 / p2: where the two verb phrases go).
  // side ('t'|'r'|'b'|'l'): both ends dock on that side of their boxes (what dragging the middle segment past both boxes does); the line runs round outside them.
  // dk.o / po / co (Straighten Lines): the boxes face each other on axis o ('v' = bottom to top, 'h' = side to side), each end docked po / co (a fraction of the side's length, from its middle) along that side.
  function orthoGeom(a, b, dk) {
    const side = dk && dk.s, po = (dk && dk.po) || 0, co = (dk && dk.co) || 0;
    const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
    if (side) {
      const v = side === 't' || side === 'b', sg = side === 'b' || side === 'r' ? 1 : -1, out = o => (v ? (sg > 0 ? o.y + o.h : o.y) : sg > 0 ? o.x + o.w : o.x), far = sg > 0 ? Math.max(out(a), out(b)) + 30 : Math.min(out(a), out(b)) - 30;
      const d = v ? `M${ax} ${out(a)}V${far}H${bx}V${out(b)}` : `M${out(a)} ${ay}H${far}V${by}H${out(b)}`, mid = v ? { x: (ax + bx) / 2, y: far } : { x: far, y: (ay + by) / 2 };
      return { z: v ? { x: bx, y: out(b), ux: 0, uy: -sg } : { x: out(b), y: by, ux: -sg, uy: 0 }, d, c: mid, mx: v ? ax : out(a) + sg * 26, my: v ? out(a) + sg * 26 : ay, p1: v ? { x: ax + 8, y: out(a) + sg * 14 } : { x: out(a) + sg * 40, y: ay - 6 }, p2: v ? { x: bx + 8, y: out(b) + sg * 14 } : { x: out(b) + sg * 40, y: by + 15 } };
    }
    const horiz = dk && dk.o ? dk.o === 'h' : a.x + a.w < b.x || b.x + b.w < a.x || (Math.abs(bx - ax) * a.h >= Math.abs(by - ay) * a.w && !(a.y + a.h < b.y || b.y + b.h < a.y));
    if (horiz) {
      const right = bx >= ax, x1 = right ? a.x + a.w : a.x, x2 = right ? b.x : b.x + b.w, xm = (x1 + x2) / 2, y1 = ay + po * a.h, y2 = by + co * b.h, s1 = right ? 1 : -1;
      return { z: { x: x2, y: y2, ux: s1, uy: 0 }, c: { x: xm, y: (y1 + y2) / 2 }, d: `M${x1} ${y1}H${xm}V${y2}H${x2}`, mx: x1 + s1 * 26, my: y1, p1: { x: x1 + s1 * Math.min(45, Math.abs(xm - x1)), y: y1 - 6 }, p2: { x: x2 - s1 * Math.min(45, Math.abs(xm - x1)), y: y2 + 15 } };
    }
    const down = by >= ay, y1 = down ? a.y + a.h : a.y, y2 = down ? b.y : b.y + b.h, ym = (y1 + y2) / 2, x1 = ax + po * a.w, x2 = bx + co * b.w, s1 = down ? 1 : -1;
    return { z: { x: x2, y: y2, ux: 0, uy: s1 }, c: { x: (x1 + x2) / 2, y: ym }, d: `M${x1} ${y1}V${ym}H${x2}V${y2}`, mx: x1, my: y1 + s1 * 26, p1: { x: x1 + 8, y: y1 + s1 * Math.min(30, Math.abs(ym - y1)) + 4 }, p2: { x: x2 + 8, y: y2 - s1 * Math.min(30, Math.abs(ym - y1)) + 4 } };
  }
  // Where a relationship line runs. A recursive one is a loop outside the entity: it leaves the right edge at the key/non-key divider and comes back down onto the top edge.
  // r.ls overrides the model's line style for this one line; r.bd (bends) shapes a straight line. z = the child end {x, y, ux, uy} (uy, ux: the direction it points into the box).
  const lineStyle = (ctx, r) => (r.ls ? (r.ls === 'elbow' ? 'orthogonal' : 'straight') : ctx.lines === 'orthogonal' ? 'orthogonal' : 'straight');
  function relGeom(ctx, r) {
    if (r.sc && !ctx.phys && ctx.M.sc) { const L = legGeom(ctx, r); if (L) return L; }
    const p = MD.ent(ctx.M, r.p), c = MD.ent(ctx.M, r.c), pp = P(ctx, p), pc = P(ctx, c);
    if (p === c) {
      const w = wOf(ctx, p), xr = pp.x + w, xe = pp.x + w - 30, yd = pp.y + HEAD + Math.max(keys(ctx, p).length, 1) * ROW + 4, yt = Math.min(yd - 65, pp.y - 24);
      return { z: { x: xe, y: pp.y, ux: 0, uy: 1 }, c: { x: xr + 26, y: (yd + yt) / 2 }, d: `M${xr} ${yd}H${xr + 26}V${yt}H${xe}V${pp.y}`, mx: xr + 26, my: (yd + yt) / 2, p1: { x: xr + 34, y: (yd + yt) / 2 - 4 }, p2: { x: xr + 34, y: (yd + yt) / 2 + 12 } };
    }
    const style = lineStyle(ctx, r), bends = style === 'orthogonal' ? [] : r.bd || [];
    if (style === 'orthogonal') return orthoGeom(boxOf(ctx, p, pp), boxOf(ctx, c, pc), r.dk);
    const cc = o => [P(ctx, o).x + wOf(ctx, o) / 2, P(ctx, o).y + H(o, ctx) / 2], [pcx, pcy] = cc(c), [ppx, ppy] = cc(p);
    const [x1, y1] = bends.length ? edgeTo(ctx, p, pp, bends[0].x, bends[0].y) : edgeTo(ctx, p, pp, pcx, pcy), [x2, y2] = bends.length ? edgeTo(ctx, c, pc, bends[bends.length - 1].x, bends[bends.length - 1].y) : edgeTo(ctx, c, pc, ppx, ppy);
    const pts = [[x1, y1], ...bends.map(b => [b.x, b.y]), [x2, y2]], [fx, fy] = pts[1], [lx, ly] = pts[pts.length - 2];
    const len = Math.hypot(fx - x1, fy - y1) || 1, ux = (fx - x1) / len, uy = (fy - y1) / len, elen = Math.hypot(x2 - lx, y2 - ly) || 1, eux = (x2 - lx) / elen, euy = (y2 - ly) / elen;
    const at = (k, side) => ({ x: x1 + ux * k - uy * side, y: y1 + uy * k + ux * side }); // along the line, a little to one side: one reading above, the other below
    const mid = pts[Math.floor((pts.length - 1) / 2)], nxt = pts[Math.ceil((pts.length - 1) / 2)], g = { pts, c: { x: (mid[0] + nxt[0]) / 2, y: (mid[1] + nxt[1]) / 2 }, z: { x: x2, y: y2, ux: eux, uy: euy }, d: 'M' + pts.map(q => q.join(' ')).join('L'), mx: x1 + ux * 26, my: y1 + uy * 26, p1: at(len < 150 ? len / 2 : len * 0.3, -6), p2: at(len < 150 ? len / 2 : len * 0.7, 15) };
    if (bends.length) g.p2 = { x: x2 - eux * Math.min(45, elen / 2) - euy * 15, y: y2 - euy * Math.min(45, elen / 2) + eux * 15 };
    return g;
  }

  // ---- subtype clusters (logical level). One symbol per cluster, placed beyond the supertype on the side its subtypes lie, a line from it into the supertype and a line to each
  // subtype. IE: an open dome (flat side down), with an X when Exclusive, a filled arrowhead into the supertype; Complete and Incomplete look the same. IDEF1X: an open circle on bars (two = Complete,
  // one = Incomplete), no arrowhead; membership is not shown. The discriminator is printed in bold beside the symbol.
  const clusters = ctx => (ctx.phys || ctx.level === 'conceptual' ? [] : (ctx.M.sc || []).filter(sc => symbolOf(ctx, sc)));
  function symbolOf(ctx, sc) {
    const p = MD.ent(ctx.M, sc.p), pp = p && P(ctx, p); if (!pp) return null;
    const kids = MD.clusterRels(ctx.M, sc.id).map(r => ({ r, c: MD.ent(ctx.M, r.c) })).filter(k => k.c && P(ctx, k.c)); if (!kids.length) return null;
    const pb = boxOf(ctx, p, pp), mid = k => { const q = P(ctx, k.c); return { x: q.x + wOf(ctx, k.c) / 2, y: q.y + H(k.c, ctx) / 2 }; };
    const cx0 = kids.reduce((n, k) => n + mid(k).x, 0) / kids.length, cy0 = kids.reduce((n, k) => n + mid(k).y, 0) / kids.length, dx = cx0 - (pb.x + pb.w / 2), dy = cy0 - (pb.y + pb.h / 2);
    const sibs = ctx.M.sc.filter(c => c.p === sc.p), shift = (sibs.indexOf(sc) - (sibs.length - 1) / 2) * 56, idef = ctx.notation === 'idef1x', D = 42;
    const vert = Math.abs(dy) * pb.w >= Math.abs(dx) * pb.h; let cx, cy, side;
    if (vert) { side = dy >= 0 ? 'b' : 't'; cx = Math.max(pb.x + 14, Math.min(pb.x + pb.w - 14, pb.x + pb.w / 2 + shift)); cy = side === 'b' ? pb.y + pb.h + D : pb.y - D; }
    else { side = dx >= 0 ? 'r' : 'l'; cy = Math.max(pb.y + 14, Math.min(pb.y + pb.h - 14, pb.y + pb.h / 2 + shift)); cx = side === 'r' ? pb.x + pb.w + D : pb.x - D; }
    const box = idef ? { x: cx - 12, y: cy - 10, w: 24, h: sc.type === 'c' ? 19 : 15 } : { x: cx - 8, y: cy - 4, w: 16, h: 8 };
    return { cx, cy, side, box, kids, pb, idef };
  }
  function legGeom(ctx, r) { // the line from the cluster's symbol to one subtype
    const sc = MD.clusterOf(ctx.M, r.sc), sy = sc && symbolOf(ctx, sc), c = MD.ent(ctx.M, r.c); if (!sy || !P(ctx, c)) return null;
    return orthoGeom(sy.box, boxOf(ctx, c, P(ctx, c)));
  }
  function clusterGroup(ctx, sc) {
    const sy = symbolOf(ctx, sc), { cx, cy, side, box, pb, idef } = sy, col = COLOR.test(sc.col || '') ? ` style="stroke:${sc.col}"` : '';
    const sx = side === 'b' || side === 't' ? cx : side === 'r' ? pb.x + pb.w : pb.x, sy2 = side === 'b' ? pb.y + pb.h : side === 't' ? pb.y : cy;
    const edgeY = side === 'b' ? box.y : side === 't' ? box.y + box.h : cy, edgeX = side === 'r' ? box.x : side === 'l' ? box.x + box.w : cx;
    const up = side === 'b' || side === 't' ? `M${cx} ${edgeY}V${sy2}` : `M${edgeX} ${cy}H${sx}`; // from the symbol to the supertype
    const parent = `<path class="rel" d="${up}"${col} ${idef ? '' : 'marker-end="url(#mk-arrow)"'}/>`;
    let glyph;
    if (idef) glyph = `<circle cx="${cx}" cy="${cy - 4}" r="6" fill="#fff" ${S}${col}/><path d="M${cx - 12} ${cy + 5}H${cx + 12}${sc.type === 'c' ? `M${cx - 12} ${cy + 9}H${cx + 12}` : ''}" fill="none" ${S}${col}/>`;
    else glyph = `<path d="M${cx - 8} ${cy + 4}A8 8 0 0 1 ${cx + 8} ${cy + 4}Z" fill="#fff" ${S}${col}/>${sc.mem === 'x' ? `<path d="M${cx - 3.5} ${cy - 1}L${cx + 3.5} ${cy + 3}M${cx + 3.5} ${cy - 1}L${cx - 3.5} ${cy + 3}" fill="none" stroke="#333" stroke-width="1"${col}/>` : ''}`;
    const disc = sc.disc ? (MD.ent(ctx.M, sc.p).a.find(a => a.id === sc.disc) || {}) : null;
    const dtext = disc && disc.n ? `<text class="disc" x="${cx + (idef ? 16 : 12)}" y="${cy + 18}" font-weight="700">${esc(ctx.phys ? da(ctx, disc) : disc.n)}</text>` : '';
    return `<g data-sc="${sc.id}" class="${picked(ctx, sc.id) ? 'sel' : ''}">${parent}${glyph}${dtext}<rect class="hit" x="${cx - 14}" y="${cy - 12}" width="28" height="26" style="fill:transparent;stroke:transparent;cursor:pointer"/></g>`;
  }

  // Which segment of a straight line a point is nearest to (the index a new bend is inserted at in r.bd).
  function nearestSegment(ctx, r, pt) {
    const pts = relGeom(ctx, r).pts || [], dist = ([ax, ay], [bx, by]) => { const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((pt.x - ax) * dx + (pt.y - ay) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(pt.x - ax - t * dx, pt.y - ay - t * dy); };
    let best = 0, bd = Infinity; for (let i = 0; i + 1 < pts.length; i++) { const d = dist(pts[i], pts[i + 1]); if (d < bd) { bd = d; best = i; } } return best;
  }
  // Straighten Lines: the docking that makes an elbowed line ONE straight segment at the middle of where the two boxes overlap on the other axis ('v': x ranges overlap and
  // one box is above the other; 'h': the same turned). null when the boxes do not overlap that way: the command then changes nothing. axis omitted = whichever the boxes face (Reset).
  function straightDock(ctx, r, axis) {
    const p = MD.ent(ctx.M, r.p), c = MD.ent(ctx.M, r.c); if (!p || !c || p === c) return null;
    const a = boxOf(ctx, p, P(ctx, p)), b = boxOf(ctx, c, P(ctx, c)), ox = [Math.max(a.x, b.x), Math.min(a.x + a.w, b.x + b.w)], oy = [Math.max(a.y, b.y), Math.min(a.y + a.h, b.y + b.h)];
    const v = ox[0] < ox[1] && oy[0] >= oy[1], h = oy[0] < oy[1] && ox[0] >= ox[1], o = axis || (v ? 'v' : h ? 'h' : null);
    if (!o || (o === 'v' ? !v : !h)) return null;
    const m = o === 'v' ? (ox[0] + ox[1]) / 2 : (oy[0] + oy[1]) / 2, f = (m, lo, len) => (m - lo - len / 2) / len;
    return o === 'v' ? { o, po: f(m, a.x, a.w), co: f(m, b.x, b.w) } : { o, po: f(m, a.y, a.h), co: f(m, b.y, b.h) };
  }
  // The side an elbowed line docks on when its middle segment is dragged to pt: past BOTH boxes on that side; anywhere else (null) = the default docking.
  function dockSide(ctx, r, pt) {
    const a = boxOf(ctx, MD.ent(ctx.M, r.p), P(ctx, MD.ent(ctx.M, r.p))), b = boxOf(ctx, MD.ent(ctx.M, r.c), P(ctx, MD.ent(ctx.M, r.c)));
    return pt.y > Math.max(a.y + a.h, b.y + b.h) ? 'b' : pt.y < Math.min(a.y, b.y) ? 't' : pt.x > Math.max(a.x + a.w, b.x + b.w) ? 'r' : pt.x < Math.min(a.x, b.x) ? 'l' : null;
  }
  // The two ends of a relationship line in a notation (ctx.notation: undefined = IE crow's feet, 'martin', 'filtered', 'idef1x'): the marker at the parent end, at the child end, and the P / Z / N label.
  // Parent end: bar = mandatory, circle (IDEF1X: hollow diamond) = optional. Child end by cardinality: zero or more = circle + crow's foot, one or more = bar + crow's foot + P,
  // zero or one = circle on a stub + Z, exactly N = a single short bar and the number; IDEF1X: a dot (with the same letters). Non-specific: crow's foot at both ends; IDEF1X: a hollow diamond for
  // an Optional end, a filled circle for a Mandatory one.
  function ends(r, notation, inh) {
    const idef = notation === 'idef1x';
    if (inh) return { start: 'triS', end: '', label: '' }; // PostgreSQL inheritance (physical): a plain line with a hollow triangle at the parent end
    if (r.card === 'N:M') return idef ? { start: r.opt ? 'dia' : 'dotS', end: r.copt === false ? 'dot' : 'diaE', label: '' } : { start: r.opt ? 'cfootS' : 'bfootS', end: r.copt === false ? 'bfoot' : 'cfoot', label: '' };
    const cd = MD.relCard(r), start = idef ? (r.opt ? 'dia' : '') : r.opt ? 'circ' : 'bar', end = idef ? 'dot' : { zm: 'cfoot', om: 'bfoot', zo: 'circE', n: r.cn === 1 ? 'barE' : '' }[cd]; // Exactly 1 ends in a short bar; Exactly 3 draws nothing at the child end, only the digit
    return { start, end, label: cd === 'om' ? 'P' : cd === 'zo' ? 'Z' : cd === 'n' ? String(r.cn || 0) : '' };
  }
  const solidLine = (r, notation) => !!r.ident || r.card === 'N:M' || notation === 'martin' || notation === 'filtered';
  // Does this relationship inherit (PostgreSQL, physical model)? A relationship's own Inherits box, or every former subtype link when the physical model asks for inheritance.
  const inherits = (ctx, r) => !!(ctx.phys && ctx.target === 'postgres' && r.ident && r.p !== r.c && (r.inh || (ctx.M.subinh && r.sc)));
  const isLeg = (ctx, r) => !!(r.sc && !ctx.phys && ctx.M.sc); // a subtype link in the logical model is drawn from the cluster's symbol to the subtype (the physical model draws it as the identifying relationship it generates)
  function relGroup(ctx, r) {
    const g = relGeom(ctx, r), leg = isLeg(ctx, r), e = leg ? { start: '', end: '', label: '' } : ends(r, ctx.notation, inherits(ctx, r)), z = g.z;
    const lab = e.label && ctx.rcard !== false ? `<text class="card" x="${z.x - z.ux * 16 + Math.abs(z.uy) * 10}" y="${z.y - z.uy * 16 + Math.abs(z.ux) * 16}" text-anchor="middle">${esc(e.label)}</text>` : '';
    const pc = r.cinh && (MD.ent(ctx.M, r.p) || {}).col, lc = r.cinh ? pc : r.col || (ctx.M.cinh && ctx.M.cinh.rl ? entFg(ctx, MD.ent(ctx.M, r.p)) : roleC(ctx, 'rl')), col = COLOR.test(lc || '') ? ` style="stroke:${lc}"` : ''; // Inherit Relation Color From Parent Entity Color
    const bends = ctx.sel === r.id && r.bd && lineStyle(ctx, r) === 'straight' && r.p !== r.c ? r.bd.map((b, i) => `<circle class="bend" data-bi="${i}" cx="${b.x}" cy="${b.y}" r="5"/>`).join('') : '';
    return `<g data-r="${r.id}" class="${picked(ctx, r.id) ? 'sel' : ''}"><path class="hit" d="${g.d}"/>
    <path class="rel" d="${g.d}"${col} ${solidLine(r, ctx.notation) || leg ? '' : 'stroke-dasharray="6 4"'} ${e.start ? ` marker-start="url(#mk-${e.start})"` : ''}${e.end ? ` marker-end="url(#mk-${e.end})"` : ''}/>${lab}${bends}</g>`;
  }
  const ownerOf = (ctx, a) => { const m = ctx._ao || (ctx._ao = new Map(ctx.M.e.flatMap(x => x.a.map(y => [y.id, x])))); return a.fk ? m.get(a.fk.ref) : null; }; // the entity whose key a foreign key column copies
  // The Move tool's drop target: what lies at height ly (inside the entity box) of entity e. {area: 'name' | 'key' | 'nonkey', after: the attribute row dropped on (null: the entity shows no rows), y: where the line under that row is drawn, on: over a row itself}.
  // The row under the pointer is the row dropped on, the gap between the key rows and the others belongs to the key row above it.
  function rowAt(ctx, e, ly) {
    if (ly < HEAD) return { area: 'name', after: null, y: HEAD };
    const ks = keys(ctx, e), os = others(ctx, e), rows = textLines(ctx, e) ? [] : lvl(ctx) === 'names' ? [] : [...ks.map((a, i) => ({ a, y: HEAD + i * ROW + 3 })), ...os.map((a, i) => ({ a, y: HEAD + ks.length * ROW + (ks.length ? 9 : 3) + i * ROW }))];
    if (!rows.length) return { area: 'nonkey', after: null, y: HEAD + 3 };
    const r = [...rows].reverse().find(x => ly >= x.y) || rows[0];
    return { area: r.a.pk ? 'key' : 'nonkey', after: r.a.id, y: r.y + ROW, on: ly >= r.y && ly < r.y + ROW }; // on: the pointer is over that row itself
  }
  const RH = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  function entGroup(ctx, e) {
    const p = P(ctx, e), w = wOf(ctx, e), h = H(e, ctx), rx = dependent(e) ? 10 : 0, fill = COLOR.test(e.col || '') && !ctx.ncomp ? ` style="fill:${e.col}"` : ctx.ncomp ? ' style="fill:#fff"' : '';
    const ks = keys(ctx, e), os = others(ctx, e), div = ks.length && os.length, L = layout(ctx, e), t = textLines(ctx, e), il = idxLines(ctx, e), base = h - (il.length ? il.length * ROW + 6 : 0);
    const ends = []; { let cur = w - 10; for (let i = L.on.length - 1; i >= 0; i--) { ends[i] = cur; cur -= L.cw[i] + COLGAP; } }
    const mv = ctx.mv, row = (a, i, extra) => { const y = HEAD + i * ROW + extra, ico = a.pk ? 'k-pk' : a.fk ? 'k-fk' : 'k-col';
      return (mv && mv.src === a.id ? `<rect class="mvsrc" x="2" y="${y}" width="${w - 4}" height="${ROW}"/>` : '') + (ctx.bmp === false ? '' : `<use href="#${ico}" x="7" y="${y + 3}" width="14" height="14"/>`) + (ctx.hiRow === a.id ? `<rect class="rowhi" x="2" y="${y}" width="${w - 4}" height="${ROW}" fill="#8a4fd0" fill-opacity=".35"/>` : '') + `<text class="${a.fk ? (a.pk ? 'fk fkpk f-fpk' : 'fk f-fnk') : a.pk ? 'f-pk' : 'f-nk'}"${ctx.rowIds ? ` data-row="${esc(a.id)}"` : ''}${catStyle(ctx, e, a.fk ? (a.pk ? 'fpk' : 'fnk') : a.pk ? 'pk' : 'nk', ownerOf(ctx, a), e.rs && e.rs[a.id])} x="${L.icon}" y="${y + 14}">${esc(label(ctx, a))}</text>`
        + L.on.map((k, c) => { const v = L.cell(k, a); return v ? `<text class="${k === 'ty' ? 'ty' : 'tg'}" x="${ends[c]}" y="${y + 14}" text-anchor="end">${esc(v)}</text>` : ''; }).join(''); };
    const body = t ? t.map((l, i) => `<text x="8" y="${HEAD + 3 + i * ROW + 14}">${esc(l)}</text>`).join('')
      : lvl(ctx) === 'names' ? '' : ks.map((a, i) => row(a, i, 3)).join('') + (div ? `<line class="dv" x1="0" x2="${w}" y1="${HEAD + ks.length * ROW + 6}" y2="${HEAD + ks.length * ROW + 6}"/>` : '') + os.map((a, i) => row(a, ks.length + i, div ? 9 : 3)).join('') + (moreRow(ctx, e) ? `<text class="tg" x="${L.icon}" y="${HEAD + (ks.length + os.length) * ROW + (div ? 9 : 3) + 14}">…</text>` : '');
    const idx = il.length ? `<line class="dv" x1="0" x2="${w}" y1="${base - 3}" y2="${base - 3}"/>` + il.map((l, i) => `<text class="f-${idxKinds(ctx, e)[i]}"${catStyle(ctx, e, idxKinds(ctx, e)[i])} x="8" y="${base + i * ROW + 14}">${esc(l)}</text>`).join('') : '';
    const pk = picked(ctx, e.id), bg = hex(e.bg) || roleC(ctx, 'eb'), fg = entFg(ctx, e), clip = e.sz ? `clip-path="url(#cl-${e.id})"` : '';
    const handles = ctx.sel === e.id && ctx.handles !== false && !ctx.multi?.size ? RH.map(k => `<rect class="rh" data-rh="${k}" x="${(k.includes('w') ? 0 : k.includes('e') ? w : w / 2) - 3}" y="${(k.includes('n') ? 0 : k.includes('s') ? h : h / 2) - 3}" width="6" height="6" style="cursor:${k}-resize"/>`).join('') : ''; // the 8 Resize handles of a selected entity
    return `<g data-e="${e.id}" transform="translate(${p.x},${p.y})" class="${pk ? 'sel' : ''}">${ctx.shadow ? `<rect x="4" y="4" width="${w}" height="${h}" fill="#000" opacity=".25"/>` : ''}${e.sz ? `<clipPath id="cl-${e.id}"><rect width="${w}" height="${h}"/></clipPath>` : ''}
    <rect class="box" width="${w}" height="${h}" rx="${rx}"${sty(bg && `fill:${bg}`, fg && !pk && `stroke:${fg}`)}/>${rx ? `<path class="hd" d="M0 ${rx}A${rx} ${rx} 0 0 1 ${rx} 0H${w - rx}A${rx} ${rx} 0 0 1 ${w} ${rx}V${HEAD}H0Z"${fill}/>` : `<rect class="hd" width="${w}" height="${HEAD}"${fill}/>`}
    <text class="t f-en"${catStyle(ctx, e, 'en')} x="${w / 2}" y="19" text-anchor="middle">${esc(dn(ctx, e))}</text>${ctx.locks && ctx.locks[e.id] ? `<text x="${w - 6}" y="19" text-anchor="end"><title>Locked by ${esc(ctx.locks[e.id].owner.name)}</title>🔒</text>` : ''}
    <g ${clip}>${body}${idx}</g>${mv && mv.drop && mv.drop.e === e.id ? `<line class="mvline" x1="2" x2="${w - 2}" y1="${mv.drop.y}" y2="${mv.drop.y}"/>` : ''}${handles}</g>`;
  }
  function viewGroup(ctx, v) {
    const p = P(ctx, v), w = vW(ctx, v), h = vH(ctx, v), rows = vrows(ctx, v), st = MD.isStructured(v);
    return `<g data-v="${v.id}" transform="translate(${p.x},${p.y})" class="${picked(ctx, v.id) ? 'sel' : ''}">
    <rect class="box view" width="${w}" height="${h}"${sty(roleC(ctx, 'vb') && `fill:${roleC(ctx, 'vb')}`, roleC(ctx, 'vf') && !picked(ctx, v.id) && `stroke:${roleC(ctx, 'vf')}`)}/><rect class="hd view" width="${w}" height="28"/>
    <text class="t f-vn"${sty(roleC(ctx, 'vt') && `fill:${roleC(ctx, 'vt')}`)} x="${w / 2}" y="19" text-anchor="middle">«view» ${esc(v.pn || D.physName(v.n))}</text>
    ${rows.map((l, i) => `<text class="f-vc"${sty(roleC(ctx, 'vc') && `fill:${roleC(ctx, 'vc')}`)} x="8" y="${(st ? 46 : 46) + i * (st ? ROW : 16) - (st ? 2 : 0)}">${esc(l)}</text>`).join('')}</g>`;
  }
  // A view relationship: a thin dotted line from the table (or view) to the view, with no cardinality symbols; it cannot be edited, only deleted.
  const vrels = ctx => (ctx.M.vr || []).filter(r => { const p = MD.ent(ctx.M, r.p) || MD.viewById(ctx.M, r.p), c = MD.viewById(ctx.M, r.c); return p && c && P(ctx, p) && P(ctx, c) && views(ctx).includes(c) && (MD.ent(ctx.M, r.p) || views(ctx).includes(p)); });
  const srcBox = (ctx, id) => { const e = MD.ent(ctx.M, id); return e ? boxOf(ctx, e, P(ctx, e)) : vBox(ctx, MD.viewById(ctx.M, id)); };
  function vrGroup(ctx, r) {
    const g = orthoGeom(srcBox(ctx, r.p), srcBox(ctx, r.c));
    return `<g data-vw="${r.id}" class="${picked(ctx, r.id) ? 'sel' : ''}"><path class="hit" d="${g.d}"/><path class="rel" d="${g.d}" style="stroke-width:1${roleC(ctx, 'vr') ? `;stroke:${roleC(ctx, 'vr')}` : ''}" stroke-dasharray="1.5 3"/></g>`;
  }

  // ---- conceptual level: concepts (rounded boxes with a name and a short description) and their relationships, with a verb phrase at each end.
  const concepts = ctx => (ctx.M.concepts || []).filter(c => P(ctx, c)); // the ones shown in this diagram
  const crels = ctx => (ctx.M.crels || []).filter(r => { const a = MD.conOf(ctx.M, r.a), b = MD.conOf(ctx.M, r.b); return a && b && P(ctx, a) && P(ctx, b); });
  const wrap = (s, n) => { const out = []; let line = ''; for (const w of String(s || '').split(/\s+/).filter(Boolean)) { if ((line + ' ' + w).trim().length > n && line) { out.push(line); line = w; } else line = (line + ' ' + w).trim(); } if (line) out.push(line); return out; };
  const cdesc = c => { const l = wrap(c.d, 30); return l.length > 2 ? [l[0], l[1].replace(/.{0,2}$/, '') + '…'] : l; };
  const cH = c => 40 + (cdesc(c).length ? cdesc(c).length * 15 + 6 : 0);
  const cW = c => Math.max(150, Math.ceil((Math.max(textW(c.n, true) * 1.15 + 44, ...cdesc(c).map(l => textW(l) + 24))) / 10) * 10);
  const at0 = (ctx, c) => ({ ...c, ...P(ctx, c) }); // a concept with its position in THIS diagram
  function crelGeom(ctx, r) {
    const a = at0(ctx, MD.conOf(ctx.M, r.a)), b = at0(ctx, MD.conOf(ctx.M, r.b)), wa = cW(a), ha = cH(a);
    if (a === b) { const x = a.x + wa, y = a.y + 14; return { d: `M${x} ${y}h40v36h-40`, mx: x + 40, my: y + 18, p1: { x: x + 20, y: y - 6 }, p2: { x: x + 20, y: y + 50 } }; }
    if (ctx.lines === 'orthogonal') return orthoGeom({ x: a.x, y: a.y, w: wa, h: ha }, { x: b.x, y: b.y, w: cW(b), h: cH(b) });
    const wb = cW(b), hb = cH(b), box = (o, w, h, o2, w2, h2) => { const ax = o.x + w / 2, ay = o.y + h / 2, dx = o2.x + w2 / 2 - ax, dy = o2.y + h2 / 2 - ay; const t = Math.min(w / 2 / (Math.abs(dx) || 1e-9), h / 2 / (Math.abs(dy) || 1e-9)); return [ax + dx * t, ay + dy * t]; };
    const [x1, y1] = box(a, wa, ha, b, wb, hb), [x2, y2] = box(b, wb, hb, a, wa, ha), len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
    const at = (k, side) => ({ x: x1 + ux * k - uy * side, y: y1 + uy * k + ux * side }); // along the line, a little to one side of it
    return { d: `M${x1} ${y1}L${x2} ${y2}`, mx: x1 + ux * 26, my: y1 + uy * 26, p1: at(len < 150 ? len / 2 : len * 0.3, -6), p2: at(len < 150 ? len / 2 : len * 0.7, 15) }; // one reading above the line, the other below
  }
  function crelGroup(ctx, r) {
    const g = crelGeom(ctx, r), start = r.card === 'N:M' ? 'footS' : 'bar', end = r.card === '1:1' ? 'barE' : 'foot';
    const sub = r.sub ? `<circle cx="${g.mx}" cy="${g.my}" r="9" fill="#fff" ${S}/><text x="${g.mx}" y="${g.my + 4}" text-anchor="middle">${r.sub}</text>` : '';
    return `<g data-cr="${r.id}" class="${picked(ctx, r.id) ? 'sel' : ''}"><path class="hit" d="${g.d}"/>
    <path class="rel" d="${g.d}" ${r.r ? '' : 'stroke-dasharray="6 4"'} marker-start="url(#mk-${start})" marker-end="url(#mk-${end})"/>${sub}</g>`;
  }
  function conGroup(ctx, c) {
    const w = cW(c), h = cH(c), e = c.e && MD.ent(ctx.M, c.e), lines = cdesc(c), p = P(ctx, c);
    return `<g data-c="${c.id}" transform="translate(${p.x},${p.y})" class="${picked(ctx, c.id) ? 'sel' : ''}">
    <rect class="box concept${e ? '' : ' unlinked'}" width="${w}" height="${h}" rx="10"/><path class="hd concept" d="M0 10A10 10 0 0 1 10 0H${w - 10}A10 10 0 0 1 ${w} 10V30H0Z"/>
    <text class="t" x="${w / 2}" y="20" text-anchor="middle">${esc(c.n)}</text>
    ${e ? `<rect class="lnk" x="${w - 16}" y="9" width="8" height="8" rx="2"><title>Linked to the logical entity ${esc(e.n)}</title></rect>` : ''}
    ${lines.map((l, i) => `<text x="12" y="${50 + i * 15}">${esc(l)}</text>`).join('')}</g>`;
  }
  const renderC = ctx => crels(ctx).map(r => crelGroup(ctx, r)).join('') + concepts(ctx).map(c => conGroup(ctx, c)).join('');
  function boundsC(ctx) {
    const o = concepts(ctx); if (!o.length) return null;
    return { x0: Math.min(...o.map(c => P(ctx, c).x)), y0: Math.min(...o.map(c => P(ctx, c).y)), x1: Math.max(...o.map(c => P(ctx, c).x + cW(c) + 40)), y1: Math.max(...o.map(c => P(ctx, c).y + cH(c))) };
  }

  // Verb phrases sit in their own layer ABOVE the boxes, so a short line never hides one behind an entity.
  const vtext = (cls, v, p) => `<text class="${cls}" x="${p.x}" y="${p.y}" text-anchor="middle" stroke="#fafafa" stroke-width="3" paint-order="stroke">${esc(v)}</text>`;
  // A verb phrase can be dragged: r.vpos {vp|vc: {dx, dy}} is its offset from the default place (Set Verb Position To Default clears it). The phrases are the only part of this layer that takes the mouse.
  const vat = (r, k, p) => { const o = r.vpos && r.vpos[k]; return o ? { x: p.x + o.dx, y: p.y + o.dy } : p; };
  const vdrag = (r, k, v, p) => `<g data-vr="${r.id}" data-vk="${k}" pointer-events="all" style="cursor:move">${vtext('vp f-vb', v, vat(r, k, p))}</g>`;
  // Display Options > Relationship texts: the Constraint Name sits centred ABOVE the line, the Business Name centred BELOW it, Containment text below the line near the parent end
  // (<Child contains Parent>; Parent is Container reads the other way: the reading of the checkbox), Trigger Action as two stacked lines near each end: D:<x> over U:<y> (the parent's delete / update action).
  // Letters: N None, R Restrict, C Cascade, D Set Default, S Set Null. A relationship with no action set shows N.
  const TRG_LETTER = { R: 'R', C: 'C', SD: 'D', SN: 'S' };
  const trgRows = r => ['d', 'u'].map(k => `${k.toUpperCase()}:${TRG_LETTER[r.trg && r.trg.p && r.trg.p[k]] || 'N'}`);
  const contText = (ctx, r) => { const p = MD.ent(ctx.M, r.p), c = MD.ent(ctx.M, r.c); return r.cnt && r.cnt.c && ctx.rcont !== false && p && c ? (r.cnt.pc ? `<${p.n} contains ${c.n}>` : `<${c.n} contains ${p.n}>`) : ''; };
  const relTexts = (ctx, r) => {
    const g = relGeom(ctx, r), c = g.c || { x: g.mx, y: g.my }, out = [];
    if (ctx.rcn && r.cname) out.push(vtext('vp f-rn', r.cname, { x: c.x, y: c.y - 6 }));
    if (ctx.rbn && r.bn) out.push(vtext('vp f-rb', r.bn, { x: c.x, y: c.y + 14 }));
    const ct = contText(ctx, r); if (ct) out.push(vtext('vp', ct, { x: g.mx, y: g.my + 16 }));
    if (ctx.rtrg && r.card !== 'N:M') { // (a non-specific relationship has no actions to draw)
      const rows = trgRows(r), z = g.z, at = (x, y) => rows.map((t, i) => `<text class="vp" x="${x}" y="${y + i * 11}" text-anchor="start" stroke="#fafafa" stroke-width="3" paint-order="stroke">${esc(t)}</text>`).join('');
      out.push(at(g.mx + 6, g.my - 12));
      if (z) out.push(at(z.x + 8 - z.ux * 30, z.y - z.uy * 30 - 20)); // the child end repeats the parent's two values (the child's own Insert / Update are not shown)
    }
    return out.join('');
  };
  const verbLayer = ctx => `<g id="verbs" pointer-events="none">${ctx.level === 'conceptual'
    ? crels(ctx).map(r => { const g = crelGeom(ctx, r); return (r.v1 ? vtext('verb f-vb', r.v1, g.p1) : '') + (r.v2 ? vtext('verb f-vb', r.v2, g.p2) : ''); }).join('')
    : rels(ctx).map(r => { const g = relGeom(ctx, r); return (ctx.verbs === false ? '' : (r.vp ? vdrag(r, 'vp', r.vp, g.p1) : '') + (r.vc ? vdrag(r, 'vc', r.vc, g.p2) : '')) + relTexts(ctx, r); }).join('')}</g>`;
  // The grid (Diagram tab): thin lines every step, stronger every `per` steps; px = the step in pixels.
  const gridLayer = ctx => { const g = ctx.grid; if (!g || !(g.px >= 4)) return ''; const n = g.px * (g.per || 1), big = 'stroke="#c9c3b3" stroke-width="1"', thin = 'stroke="#e6e1d3" stroke-width="1"';
    return `<defs><pattern id="grid" width="${n}" height="${n}" patternUnits="userSpaceOnUse">${Array.from({ length: g.per || 1 }, (_, i) => i ? `<path d="M${i * g.px} 0V${n}M0 ${i * g.px}H${n}" fill="none" ${thin}/>` : '').join('')}<path d="M0 0V${n}M0 0H${n}" fill="none" ${big}/></pattern></defs><rect x="-20000" y="-20000" width="40000" height="40000" fill="url(#grid)" pointer-events="none"/>`; };
  const boxById = (ctx, id) => { const e = MD.ent(ctx.M, id), v = !e && MD.viewById(ctx.M, id); return e ? (P(ctx, e) ? boxOf(ctx, e, P(ctx, e)) : null) : v && views(ctx).includes(v) ? vBox(ctx, v) : null; };
  const objApi = ctx => ({ box: id => boxById(ctx, id), textW: s => textW(s) });
  const render = ctx => (ctx._wc = null, ctx._am = null, ctx._ao = null, gridLayer(ctx) + OB.render(ctx, objApi(ctx)) + renderNow(ctx));
  const renderNow = ctx => ctx.level === 'conceptual' ? renderC(ctx) + verbLayer(ctx) : rels(ctx).map(r => relGroup(ctx, r)).join('') + vrels(ctx).map(r => vrGroup(ctx, r)).join('') + clusters(ctx).map(c => clusterGroup(ctx, c)).join('') + entities(ctx).map(e => entGroup(ctx, e)).join('') + views(ctx).map(v => viewGroup(ctx, v)).join('') + verbLayer(ctx);
  // Bounding box of what is shown (null when nothing is).
  function bounds(ctx) {
    ctx._wc = null;
    if (ctx.level === 'conceptual') return boundsC(ctx);
    const o = [...entities(ctx).map(e => ({ p: P(ctx, e), h: H(e, ctx), w: wOf(ctx, e) })), ...views(ctx).map(v => ({ p: P(ctx, v), h: vH(ctx, v), w: vW(ctx, v) })), ...OB.extent(ctx, objApi(ctx))];
    if (!o.length) return null;
    return { x0: Math.min(...o.map(i => i.p.x)), y0: Math.min(...o.map(i => i.p.y)), x1: Math.max(...o.map(i => i.p.x + i.w + 40)), y1: Math.max(...o.map(i => i.p.y + i.h)) };
  }
  // A self-contained <svg> of the diagram (for reports).
  function standalone(ctx, pad = 24) {
    const b = bounds(ctx);
    if (!b) return '<p class="muted">This diagram is empty.</p>';
    const w = b.x1 - b.x0 + 2 * pad, h = b.y1 - b.y0 + 2 * pad;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${b.x0 - pad} ${b.y0 - pad} ${w} ${h}" width="${w}" height="${h}" style="max-width:100%;height:auto${roleC(ctx, 'mb') ? `;background:${roleC(ctx, 'mb')}` : ''}"><style>${SVG_CSS}${fontCss(ctx.M.fonts)}</style>${DEFS}${render(ctx)}</svg>`;
  }

  return { rowAt, fontCss, vH, vW, vBox, vrels, clusters, symbolOf, clusterGroup, inherits, dockSide, straightDock, relTexts, gridLayer, concepts, W, H, VH, verbLayer, boxOf, cW, cH, conGroup, crelGroup, wOf, DEFS, SVG_CSS, esc, posRef, entities, views, rels, edge, relGroup, relGeom, lineStyle, nearestSegment, ends, entGroup, viewGroup, render, bounds, standalone, boxById, objApi };
})();
if (typeof module !== 'undefined') module.exports = DG;
