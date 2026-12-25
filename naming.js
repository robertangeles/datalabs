// Naming standards (pure). M.glossary [{term, abbr?, def?}] and M.naming {style: any|snake|camel|pascal, requireTerms}.
//   lintNaming(M)   -> [{level, msg}]  style violations and names using words that are not in the glossary
//   applyNaming(M)  -> {changed, skipped}  writes physical names (pn) with glossary abbreviations applied
// Abbreviations apply to single words ("Customer" -> "cust"); a physical name a person set by hand is never overwritten.
const NAMING = (() => {
  const D = typeof require === 'function' ? require('./ddl.js') : { physName };
  const lc = s => String(s).toLowerCase();
  const words = s => String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9]+/).filter(Boolean);
  const STYLE = { snake: /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/, camel: /^[a-z][a-zA-Z0-9]*$/, pascal: /^[A-Z][a-zA-Z0-9]*$/ };
  const LABEL = { snake: 'snake_case', camel: 'camelCase', pascal: 'PascalCase' };

  const known = M => new Set((M.glossary || []).flatMap(g => [...words(g.term), ...(g.abbr ? words(g.abbr) : [])]).map(lc));
  const abbrs = M => new Map((M.glossary || []).filter(g => g.abbr && words(g.term).length === 1).map(g => [lc(g.term), g.abbr]));

  function lintNaming(M) {
    const style = (M.naming && M.naming.style) || 'any', req = !!(M.naming && M.naming.requireTerms), kn = known(M), out = [];
    if (style === 'any' && !req && !M.e.some(e => e.ns && e.ns !== 'any')) return out;
    let sty = style, ids; // an entity can bind its own naming style (Entity Editor > Naming Standards)
    const check = (what, name) => {
      if (sty !== 'any' && !STYLE[sty].test(name)) out.push({ level: 'warn', msg: `${what} "${name}" is not ${LABEL[sty]}.`, ids });
      if (req) for (const w of words(name)) if (!/^\d+$/.test(w) && !kn.has(lc(w))) out.push({ level: 'warn', msg: `${what} "${name}" uses "${w}", which is not in the glossary.`, ids });
    };
    for (const e of M.e) {
      sty = e.ns || style; ids = [e.id];
      check('Entity', e.n);
      for (const a of e.a) if (!a.fk) check(`Column ${e.n}.`, a.n); // foreign-key columns are named after their parent
    }
    return out;
  }

  // The physical name `name` would get with the glossary's abbreviations applied.
  function abbreviate(name, M) {
    const ab = abbrs(M), ws = words(name);
    if (!ws.some(w => ab.get(lc(w)))) return D.physName(name); // nothing to abbreviate: the logical name stands
    return D.physName(ws.map(w => ab.get(lc(w)) || w).join('_') || name);
  }

  function applyNaming(M) {
    let changed = 0, skipped = 0;
    const apply = o => {
      const target = abbreviate(o.n, M), derived = D.physName(o.n);
      if (target === derived) return;
      if (o.pn === undefined) { o.pn = target; changed++; } else if (o.pn !== target) skipped++; // a hand-set physical name wins
    };
    for (const e of M.e) { apply(e); e.a.forEach(apply); (e.idx || []).forEach(apply); }
    (M.views || []).forEach(apply);
    return { changed, skipped };
  }

  return { words, lintNaming, abbreviate, applyNaming };
})();
if (typeof module !== 'undefined') module.exports = NAMING;
