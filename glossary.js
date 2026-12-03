// Business glossary (pure): the terms of a project and how columns use them.
//   M.glossary = [{id, term, abbr?, def?, cat?, status?, steward?, syn?: [text]}]
// A column names its term in a.gt (the term's text, matched ignoring case) and, once the glossary defines that term, links it by id in a.gi, so renaming
// a term, or merging a project that renamed it, never breaks the link; when a.gi resolves it wins, and a.gt (the column's own spelling, kept while it still names the term) is brought into step by sync().
// The terms are the project's own list: a column can name a term that is not defined here (that is a gap the golden thread reports),
// and deleting a term never rewrites the columns that use it (they keep the word; sync() drops the dead id).
const GLO = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { uid, CONTROL, termText };
  const CSVR = node ? require('./dict.js') : DICT; // the CSV reader (DICT is the page's global)
  const STATUS = ['draft', 'approved', 'deprecated'];
  const HEAD = ['Term', 'Abbreviation', 'Category', 'Status', 'Steward', 'Synonyms', 'Definition', 'Used by columns'];
  const LIMITS = { term: 300, text: 5000, syn: 50 };
  const key = s => String(s == null ? '' : s).trim().toLowerCase();
  const CTRL = MD.CONTROL; // control characters, incl. line breaks
  const FREE = new RegExp('[' + [[0, 8], [11, 12], [14, 31], [127, 159]].map(r => r.map(c => String.fromCharCode(c)).join('-')).join('') + ']'); // a definition may hold line breaks and tabs, nothing else
  const find = (M, term) => (M.glossary || []).find(g => key(g.term) === key(term)) || null;

  // key -> [{e, a}]: the columns that name each term (a linked column counts under its term's current text)
  function usage(M) {
    const m = new Map(), tt = MD.termText(M);
    for (const e of M.e) for (const a of e.a) { const t = tt(a); if (t) { const k = key(t); if (!m.has(k)) m.set(k, []); m.get(k).push({ e, a }); } }
    return m;
  }
  // Make a column name `text` (or no term when empty): linked by id when the glossary defines it, in the glossary's own spelling.
  function setTerm(M, a, text) {
    text = String(text == null ? '' : text).trim(); const g = text ? find(M, text) : null;
    if (g) { a.gt = g.term; a.gi = g.id; } else { if (text) a.gt = text; else delete a.gt; delete a.gi; }
  }
  // Tidy every column's link: a term the glossary defines is linked by id and spelt as the glossary spells it; an id with no term (deleted) is dropped
  // and the column keeps its word. Idempotent. -> the number of columns changed.
  function sync(M) {
    const tt = MD.termText(M), by = new Map((M.glossary || []).map(g => [key(g.term), g])); let n = 0;
    for (const e of M.e) for (const a of e.a) {
      if (!a.gt && !a.gi) continue;
      const t = tt(a), g = t && by.get(key(t));
      if (g) { const keep = a.gt && key(a.gt) === key(g.term); if (a.gi !== g.id || !keep) { a.gi = g.id; if (!keep) a.gt = g.term; n++; } } else if (a.gi) { delete a.gi; n++; }
    }
    return n;
  }
  // Terms that columns use but the glossary does not define: [{term, uses}], most used first.
  function undefinedTerms(M) {
    const have = new Set((M.glossary || []).map(g => key(g.term)));
    return [...usage(M)].filter(([k]) => !have.has(k)).map(([, u]) => ({ term: u[0].a.gt, uses: u.length })).sort((a, b) => b.uses - a.uses || a.term.localeCompare(b.term));
  }
  // The text a field may hold, or a reason it may not.
  function problem(field, v) {
    if (field === 'term') return !String(v).trim() ? 'A term needs a name.' : String(v).length > LIMITS.term ? 'The term is too long.' : CTRL.test(v) ? 'A term cannot hold control characters.' : null;
    if (field === 'status') return v && !STATUS.includes(v) ? 'The status must be draft, approved or deprecated.' : null;
    return String(v).length > LIMITS.text ? 'That text is too long.' : (field === 'def' ? FREE : CTRL).test(v) ? 'That field cannot hold control characters.' : null;
  }
  // Add a term. Throws if the name is empty or taken.
  function add(M, term, props = {}) {
    term = String(term).trim(); const bad = problem('term', term); if (bad) throw new Error(bad);
    if (find(M, term)) throw new Error(`The glossary already has "${find(M, term).term}".`);
    const g = { id: MD.uid(), term }; for (const k of ['abbr', 'def', 'cat', 'steward', 'status']) if (props[k]) g[k] = String(props[k]);
    if (props.syn && props.syn.length) g.syn = props.syn.map(String);
    (M.glossary = M.glossary || []).push(g); return g;
  }
  // A tool that works on a copy of the model (a macro) may rewrite a column's word and leave its id: the word is what it meant, so drop the id and link afresh.
  function adoptEdits(after, before) {
    const was = new Map(); for (const e of before.e) for (const a of e.a) was.set(a.id, a);
    for (const e of after.e) for (const a of e.a) { const o = a.gi && was.get(a.id); if (o && o.gi === a.gi && o.gt !== a.gt) delete a.gi; }
    return sync(after);
  }
  // Rename a term, and the columns that use it follow (linked by id, or naming it by its text).
  function rename(M, id, name) {
    const g = (M.glossary || []).find(x => x.id === id); if (!g) throw new Error('No such term.');
    name = String(name).trim(); const bad = problem('term', name); if (bad) throw new Error(bad);
    const other = find(M, name); if (other && other !== g) throw new Error(`The glossary already has "${other.term}".`);
    const tt = MD.termText(M); let n = 0; for (const e of M.e) for (const a of e.a) if (tt(a) && key(tt(a)) === key(g.term)) { a.gt = name; a.gi = g.id; n++; }
    g.term = name; return n;
  }
  // Define every term that columns use but the glossary lacks, as drafts (no definition is invented). -> the terms added.
  function fromAttributes(M) { const added = undefinedTerms(M).map(u => add(M, u.term, { status: 'draft' })); sync(M); return added; }

  // ---- CSV (what the page exports and imports)
  const cell = v => { v = String(v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; }; // a spreadsheet must not run a cell as a formula
  const unCell = v => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);
  function csv(M) {
    const u = usage(M), rows = [HEAD, ...(M.glossary || []).map(g => [g.term, g.abbr || '', g.cat || '', g.status || '', g.steward || '', (g.syn || []).join('; '), g.def || '', (u.get(key(g.term)) || []).length])];
    return rows.map(r => r.map(cell).join(',')).join('\n') + '\n';
  }
  // Read a CSV with a Term column (the others are optional) and say what would change: {create: [props], update: [{id, term, set}], same, errors: [text]}.
  function plan(M, text) {
    const rows = CSVR.parseCsv(text); if (rows.length < 2) throw new Error('The file has no rows.');
    const head = rows[0].map(h => h.trim().toLowerCase()), col = (...n) => head.findIndex(h => n.includes(h));
    const c = { term: col('term', 'name'), abbr: col('abbreviation', 'abbr'), cat: col('category'), status: col('status'), steward: col('steward'), syn: col('synonyms'), def: col('definition', 'description') };
    if (c.term < 0) throw new Error('The file needs a "Term" column.');
    const out = { create: [], update: [], same: 0, errors: [] }, seen = new Set();
    rows.slice(1).forEach((r, i) => {
      const at = k => (c[k] < 0 ? undefined : unCell((r[c[k]] || '').trim())), term = at('term'); if (!term && r.every(x => !x)) return;
      const line = `row ${i + 2}`; let bad = problem('term', term || ''); if (bad) return out.errors.push(`${line}: ${bad}`);
      if (seen.has(key(term))) return out.errors.push(`${line}: "${term}" appears twice.`); seen.add(key(term));
      const props = { term }; for (const k of ['abbr', 'cat', 'status', 'steward', 'def']) { const v = at(k); if (v !== undefined) { bad = problem(k, v); if (bad) return out.errors.push(`${line}: ${bad}`); props[k] = v; } }
      if (c.syn >= 0) { const s = at('syn').split(/\s*;\s*/).filter(Boolean); if (s.length > LIMITS.syn || s.some(x => problem('abbr', x))) return out.errors.push(`${line}: the synonyms are not usable.`); props.syn = s; }
      const g = find(M, term);
      if (!g) return out.create.push(props);
      const set = {}; for (const k of Object.keys(props)) if (k !== 'term' && (k === 'syn' ? (props.syn || []).join('\n') !== (g.syn || []).join('\n') : (props[k] || '') !== (g[k] || ''))) set[k] = props[k];
      if (Object.keys(set).length) out.update.push({ id: g.id, term: g.term, set }); else out.same++;
    });
    return out;
  }
  function apply(M, p) {
    for (const props of p.create) add(M, props.term, props);
    for (const u of p.update) { const g = M.glossary.find(x => x.id === u.id); for (const [k, v] of Object.entries(u.set)) { if (Array.isArray(v) ? v.length : v) g[k] = v; else delete g[k]; } }
    sync(M); // columns that already named a new term now link to it
  }

  // ---- suggestions: terms for columns that name none. Proposals only: nothing is written until a person accepts (accept()).
  // A column's name is read as words ("CustEmail", "cust_email" -> cust email) and looked up, most certain first, against: a term's own name, a synonym,
  // the column's name with each abbreviation spelt out ("cust_id" -> customer identifier), the abbreviation itself, and the entity's name in front of the
  // column's ("Customer" + "Name" -> "Customer Name"). A name that two terms claim equally is not guessed; a deprecated term is never proposed.
  const words = s => String(s == null ? '' : s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w.toLowerCase());
  const HOW = { name: t => `its name is the term "${t}"`, syn: t => `its name is a synonym of "${t}"`, exp: t => `its name, with abbreviations spelt out, is "${t}"`, abbr: t => `its name is the abbreviation of "${t}"`, pre: t => `its entity's name and its own make "${t}"` };
  function suggest(M, { limit = 5000 } = {}) {
    const terms = (M.glossary || []).filter(g => g.status !== 'deprecated'); if (!terms.length) return [];
    const idx = new Map(), put = (k, g, how) => { if (!k) return; if (!idx.has(k)) idx.set(k, []); const l = idx.get(k); if (!l.some(x => x.g === g)) l.push({ g, how }); };
    for (const g of terms) { put(words(g.term).join(' '), g, 'name'); for (const s of g.syn || []) put(words(s).join(' '), g, 'syn'); if (g.abbr) put(words(g.abbr).join(' '), g, 'abbr'); }
    const spell = new Map(); // abbreviation -> the words of the term it stands for (only a one-word term has an abbreviation that is a word)
    for (const g of terms) if (g.abbr && words(g.term).length === 1 && words(g.abbr).length === 1) spell.set(words(g.abbr)[0], words(g.term)[0]);
    const out = [], tt = MD.termText(M);
    const pick = (cands, rank) => { // the best rank wins; two different terms at the best rank is no answer
      for (const how of rank) { const hit = cands.filter(c => c.how === how); const ids = new Set(hit.map(c => c.g.id)); if (ids.size === 1) return hit[0]; if (ids.size > 1) return null; }
      return null;
    };
    for (const e of M.e) for (const a of e.a) {
      if (tt(a) || a.fk || a.pk) continue; // keys are left out, as in the golden thread's check that columns have a term
      const cands = [];
      for (const nm of [a.n, a.pn]) {
        const w = words(nm); if (!w.length) continue;
        (idx.get(w.join(' ')) || []).forEach(x => cands.push({ g: x.g, how: x.how }));
        if (w.length > 1 && w.some(x => spell.has(x))) (idx.get(w.map(x => spell.get(x) || x).join(' ')) || []).forEach(x => { if (x.how !== 'abbr') cands.push({ g: x.g, how: 'exp' }); });
        (idx.get(words(e.n).concat(w).join(' ')) || []).forEach(x => { if (x.how !== 'abbr') cands.push({ g: x.g, how: 'pre' }); });
      }
      const c = pick(cands, ['name', 'syn', 'exp', 'abbr', 'pre']); if (c) { out.push({ eid: e.id, aid: a.id, entity: e.n, column: a.n, term: c.g.term, tid: c.g.id, how: c.how, why: HOW[c.how](c.g.term) }); if (out.length >= limit) return out; }
    }
    return out;
  }
  // Accept proposals (a list from suggest(), or part of one): each column that still names no term gets it. -> how many were applied.
  function accept(M, list) {
    let n = 0;
    for (const p of list) { const e = M.e.find(x => x.id === p.eid), a = e && e.a.find(x => x.id === p.aid), g = (M.glossary || []).find(x => x.id === p.tid); if (a && g && !MD.termText(M)(a)) { setTerm(M, a, g.term); n++; } }
    return n;
  }
  return { STATUS, HEAD, LIMITS, key, find, usage, setTerm, sync, adoptEdits, suggest, accept, undefinedTerms, problem, add, rename, fromAttributes, csv, plan, apply };
})();
if (typeof module !== 'undefined') module.exports = GLO;
