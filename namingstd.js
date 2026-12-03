// Naming Standards Templates, Apply Naming Convention and Name Handling (pure).
// A template (M.nsts [{id,n,d?,logical:{<object type>:{case,pre,suf,max}},physical:{...},abbr:[{l,p,prime?,qual?,cls?,illegal?,pri}],lsep,psep,special}]) maps names between the logical and the
// physical side: words are mapped through its abbreviations, cased, joined, and given the prefix and suffix. The Utility writes the PHYSICAL names (Table/Column) from the logical ones
// and leaves the logical names alone (Order -> TB_ORD with Customer=CUST, Order=ORD, prefix TB_, UPPER). Freeze Names (x.frz) keeps an object out of it.
const NSTD = (() => {
  const node = typeof require === 'function';
  const D = node ? require('./ddl.js') : { physName };
  const CASES = ['none', 'UPPER', 'lower', 'UpperCamel', 'lowerCamel'], CASE_LABEL = { none: '[none]', UPPER: 'UPPER', lower: 'lower', UpperCamel: 'UpperCamel', lowerCamel: 'lowerCamel' };
  const LOGICAL = [['Entity', 65], ['Attribute', 128], ['View', 65], ['Key', 65], ['Relationship', 65]], PHYSICAL = [['Table', 65], ['Column', 128], ['View', 65], ['Index', 65], ['Foreign Key', 65]]; // rows and Max Length defaults
  const rows = l => Object.fromEntries(l.map(([t, max]) => [t, { max, case: 'none', pre: '', suf: '' }]));
  const SPECIAL = '?.,()-=+!@'; // the default Invalid Character list; the default action is Ignore
  // A new template (no default name: the editor opens with an empty one). The default word separator is a single space for both sides.
  const newTemplate = o => ({ n: '', logical: rows(LOGICAL), physical: rows(PHYSICAL), abbr: [], lsep: { mode: 'char', ch: ' ' }, psep: { mode: 'char', ch: ' ' }, special: { chars: SPECIAL, mode: 'ignore', repl: '' }, ...o });
  const newAbbr = () => ({ l: '', p: '', prime: false, qual: false, cls: false, illegal: false, pri: 'primary' }); // four checkboxes unticked, Priority Primary
  // Priority: one Primary per physical name; setting a Primary demotes the previous one (help).
  function setPriority(abbr, row, pri) {
    row.pri = pri; if (pri === 'primary') for (const o of abbr) if (o !== row && o.p.toLowerCase() === row.p.toLowerCase() && o.pri === 'primary') o.pri = 'secondary';
  }

  const cap = w => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w);
  const split = (text, sep) => String(text).split(sep.mode === 'case' ? /(?<=[a-z0-9])(?=[A-Z])|\s+/ : sep.ch && sep.ch.trim() ? new RegExp('[' + sep.ch.replace(/[\]\\^-]/g, '\\$&') + ']+|\\s+') : /\s+/).filter(Boolean);
  // Words through the abbreviations of one direction; phrases of up to 4 words, longest match first (help: "Customer Number" -> CustNum). Each result is {w, part, illegal}: an Illegal word is dropped
  // by translate, and part is the slot of the Order tab's default order Prime (0), Qualifier (1), Class (2). // a word with no flag (or no abbreviation) counts as a Qualifier (CUST_NBR
  // from "Foo Customer Order Number" needs the unflagged Number before the Class Order)
  function mapWords(words, abbr, dir) {
    const from = dir === 'l2p' ? 'l' : 'p', to = dir === 'l2p' ? 'p' : 'l', by = new Map();
    for (const r of abbr) {
      if (!r[from] || (!r[to] && !r.illegal)) continue; const k = r[from].toLowerCase(), old = by.get(k);
      if (old && old.illegal) continue; // an Illegal row for the same text wins
      if (!old || r.illegal || (dir === 'p2l' && r.pri === 'primary')) by.set(k, { w: r[to], part: r.prime ? 0 : r.cls ? 2 : 1, illegal: !!r.illegal }); // physical -> logical: the Primary one wins
    }
    const out = [];
    for (let i = 0; i < words.length; ) {
      let hit = null; for (let n = Math.min(4, words.length - i); n >= 1 && !hit; n--) { const k = words.slice(i, i + n).join(' ').toLowerCase(); if (by.has(k)) hit = [by.get(k), n]; }
      out.push(hit ? { ...hit[0], w: hit[0].illegal ? words.slice(i, i + hit[1]).join(' ') : hit[0].w } : { w: words[i], part: 1, illegal: false }); i += hit ? hit[1] : 1; // (an Illegal row keeps the typed text, for a name made only of Illegal words)
    }
    return out;
  }
  const casing = (words, c, join) => (c === 'UPPER' ? words.map(w => w.toUpperCase()).join(join) : c === 'lower' ? words.map(w => w.toLowerCase()).join(join) : c === 'UpperCamel' ? words.map(cap).join('') : c === 'lowerCamel' ? words.map((w, i) => (i ? cap(w) : w.toLowerCase())).join('') : words.join(join));
  // text -> the translated name. dir 'l2p' (logical to physical; type = a physical object type) or 'p2l' (type = a logical one).
  function translate(tpl, text, dir, type) {
    const row = ((dir === 'l2p' ? tpl.physical : tpl.logical) || {})[type] || {}, inSep = (dir === 'l2p' ? tpl.lsep : tpl.psep) || { mode: 'char', ch: ' ' }, outSep = (dir === 'l2p' ? tpl.psep : tpl.lsep) || { mode: 'char', ch: ' ' };
    let mapped = mapWords(split(text, inSep), tpl.abbr || [], dir);
    if (mapped.some(m => !m.illegal)) mapped = mapped.filter(m => !m.illegal); // a name made only of Illegal words is kept as it is (an empty name is no name)
    const words = mapped.sort((x, y) => x.part - y.part).map(m => m.w); // stable: the order inside a part is the typed order
    const join = outSep.mode === 'case' ? '' : outSep.ch || ''; // the separator is joined literally (the default single space gives `CUST Id`, " _" gives CUST _ID); an empty one joins without a gap (CUSTOMERADDRESSCODE)
    let s = casing(words, row.case || 'none', join);
    const sp = tpl.special || {}; if (sp.mode && sp.mode !== 'ignore' && sp.chars) s = [...s].map(ch => (sp.chars.includes(ch) ? (sp.mode === 'remove' ? '' : sp.repl || '') : ch)).join('');
    const out = (row.pre || '') + s + (row.suf || ''), max = Number(row.max);
    return max > 0 ? out.slice(0, max) : out; // Max Length cuts the finished name (CUST_NBR_ORD -> CUST_NBR at 8)
  }
  // Model Options > General Options > Case Shift (Preserve / Lower / Upper Case): applies to names typed after it is set; existing names stay (abc Def -> ABC DEF).
  const caseShift = (M, name) => { const c = (M.opt || {}).caseShift, s = String(name); return c === 'upper' ? s.toUpperCase() : c === 'lower' ? s.toLowerCase() : s; };

  // Which template applies to an object: its own binding, then (Use entity/table NST for children) its entity's, then the one the caller chose, then the model's binding.
  const find = (M, id) => (M.nsts || []).find(t => t.id === id);
  function effective(M, x, parent, chosen) {
    const nh = M.nameHandling || {};
    return find(M, x.nt) || (nh.childNst !== false && parent && find(M, parent.nt)) || chosen || find(M, nh.nst) || null;
  }
  // The Utility's Output tab: one row per entity and attribute with the translation it would give. o.frz (a Set of ids) is the Freeze column as it stands in the dialog; without it each object's own Freeze Names flag (x.frz) counts.
  function plan(M, o = {}) {
    const dir = o.source === 'physical' ? 'p2l' : 'l2p', chosen = find(M, o.tpl), out = [], phys = x => (x.pn !== undefined ? x.pn : D.physName(x.n));
    for (const e of M.e) {
      const rowOf = (x, parent, lt, pt) => { const t = effective(M, x, parent, chosen), frozen = o.frz ? o.frz.has(x.id) : !!x.frz, src = dir === 'l2p' ? x.n : phys(x); return { id: x.id, kind: lt, src, tpl: t && t.id, frozen, out: t && !frozen ? translate(t, src, dir, dir === 'l2p' ? pt : lt) : src, skipped: !t || frozen }; };
      out.push(rowOf(e, null, 'Entity', 'Table'));
      for (const a of e.a) if (!a.fk) out.push({ ...rowOf(a, e, 'Attribute', 'Column'), entity: e.id });
      // the Keys folder of the tree: the primary key, named PK<n> (the logical key; the physical one is the Index). Only the physical side has a name to write (e.pkn).
      if (e.no !== undefined && e.a.some(a => a.pk)) out.push({ ...rowOf({ id: e.id + '#pk', n: e.pkn || 'PK' + e.no, pn: e.pkn || 'PK' + e.no, nt: e.nt }, e, 'Key', 'Index'), entity: e.id, ent: e.id });
    }
    return out;
  }
  // Apply the rows: Logical -> Physical writes Table/Column names (pn) and never the logical names; a name equal to the default is stored as no override. Returns how many changed.
  function run(M, rows, o = {}) {
    let n = 0;
    for (const r of rows) {
      if (r.skipped || r.frozen || !r.out) continue;
      const e = M.e.find(x => x.id === (r.kind === 'Entity' ? r.id : r.entity)), x = r.kind === 'Entity' ? e : e && e.a.find(a => a.id === r.id);
      if (r.kind === 'Key') { if (e && o.source !== 'physical' && r.out.trim() && r.out !== (e.pkn || 'PK' + e.no)) { e.pkn = r.out; n++; } continue; } // a logical key has no name of its own to write
      if (!x) continue;
      if (o.source === 'physical') { if (r.out.trim() && x.n !== r.out) { x.n = r.out; n++; } } // physical -> logical writes the logical name
      else if ((x.pn !== undefined ? x.pn : D.physName(x.n)) !== r.out) { if (r.out === D.physName(x.n)) delete x.pn; else x.pn = r.out; n++; }
    }
    return n;
  }

  // Name Handling (Model Options > Name Handling): Complete = the table name is always the entity name; Partial = it follows until the table name is typed over; No = it never follows.
  // Defaults: Entity and Table Partial, Attribute and Column No Synchronization, Physical: Table and Entity / Column and Attribute No Synchronization (stored only), Enable Logical Name Editing off, Allow unification off, automatic translation off, children use the entity's template.
  const NH_DEFAULT = { ent: 'partial', attr: 'none', pent: 'none', pattr: 'none', logicalEdit: false, unify: false, autoTranslate: false, childNst: true };
  const handling = M => ({ ...NH_DEFAULT, ...(M.nameHandling || {}) });
  // After an entity is renamed. No Synchronization does not prompt for both names; the table keeps its old name.
  function entityRenamed(M, e, oldName) {
    const mode = handling(M).ent;
    if (mode === 'complete') delete e.pn; else if (mode === 'none' && e.pn === undefined && oldName !== e.n) e.pn = D.physName(oldName);
  }
  // Attributes: Complete drops a typed-over column name; the default (No Synchronization) is kept as today's "follows until typed over" because its prompt is not built.
  const attrRenamed = (M, a) => { if (handling(M).attr === 'complete') delete a.pn; };
  return { CASES, CASE_LABEL, LOGICAL, PHYSICAL, SPECIAL, newTemplate, newAbbr, setPriority, translate, caseShift, effective, plan, run, NH_DEFAULT, handling, entityRenamed, attrRenamed };
})();
if (typeof module !== 'undefined') module.exports = NSTD;
