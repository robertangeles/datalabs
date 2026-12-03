// Find and Replace Names (pure): search, and replace, names and strings across the model (Govern > Find and Replace Names).
// The dialog: String Specification (Search, Replacement), Options (Ignore Case, Whole Word), Range (Prompted | Global), Object Scope (object kinds, Intra-Object String Usage: Default Value, Description, Name).
// Changes are made only by apply(); search() and plan() never touch the model.
// The object kinds below (the ones this model has), which model fields are a "Name", a "Description" and a "Default Value", the Model Scope tab (Logical | Physical),
// and what Prompted does (a row can be unticked before Apply; Global applies every row).
const UNU = (() => {
  const node = typeof require === 'function', MD = node ? require('./model.js') : { entNameProblem };
  const MAX_ROWS = 50000, MAX_TEXT = 200; // (a bound on memory, far above any real model: a model of 3000 attributes can have thousands of matches, and a row that is not listed cannot be replaced)
  // kind: label, scope ('logical' | 'physical'), items(M) -> [{id, obj, where?, name}], fields: usage -> property of the object holding the string.
  const KINDS = [
    { id: 'att', label: 'Custom Property', scope: 'logical', items: M => (M.atts || []).map(a => ({ id: a.id, obj: a, name: a.n })), fields: { name: 'n', desc: 'd' } },
    { id: 'atype', label: 'Custom Property Type', scope: 'logical', items: M => (M.atypes || []).map(a => ({ id: a.id, obj: a, name: a.n })), fields: { name: 'n', desc: 'd' } },
    { id: 'entity', label: 'Entity', scope: 'logical', items: M => M.e.map(e => ({ id: e.id, obj: e, name: e.n })), fields: { name: 'n', desc: 'd' } },
    { id: 'attribute', label: 'Attribute', scope: 'logical', items: M => M.e.flatMap(e => e.a.map(a => ({ id: a.id, obj: a, where: e.n, name: a.n }))), fields: { name: 'n', desc: 'd', def: 'def' } },
    { id: 'relationship', label: 'Relationship', scope: 'logical', items: M => M.r.map(r => ({ id: r.id, obj: r, name: r.bn || r.cname || r.vp || '' })), fields: { name: 'bn', desc: 'd' } },
    { id: 'view', label: 'View', scope: 'logical', items: M => (M.views || []).map(v => ({ id: v.id, obj: v, name: v.n })), fields: { name: 'n', desc: 'd' } },
    { id: 'domain', label: 'Domain', scope: 'logical', items: M => (M.domains || []).map(d => ({ id: d.id, obj: d, name: d.n })), fields: { name: 'n', desc: 'd', def: 'def' } },
    { id: 'submodel', label: 'Submodel', scope: 'logical', items: M => (M.diagrams || []).map(d => ({ id: d.id, obj: d, name: d.n })), fields: { name: 'n' } },
    { id: 'bdo', label: 'Entity Group', scope: 'logical', items: M => (M.bdo || []).map(b => ({ id: b.id, obj: b, name: b.n })), fields: { name: 'n', desc: 'd' } },
    { id: 'index', label: 'Index', scope: 'logical', items: M => M.e.flatMap(e => (e.idx || []).map(i => ({ id: i.id, obj: i, where: e.n, name: i.n }))), fields: { name: 'n' } },
    { id: 'check', label: 'Check Constraint', scope: 'logical', items: M => M.e.flatMap(e => (e.ck || []).map(c => ({ id: c.id, obj: c, where: e.n, name: c.n }))), fields: { name: 'n' } },
    { id: 'procedure', label: 'Procedure', scope: 'logical', items: M => (M.procs || []).filter(p => p.kind !== 'trigger').map(p => ({ id: p.id, obj: p, name: p.n })), fields: { name: 'n' } },
    { id: 'trigger', label: 'Trigger', scope: 'logical', items: M => (M.procs || []).filter(p => p.kind === 'trigger').map(p => ({ id: p.id, obj: p, name: p.n })), fields: { name: 'n' } },
    { id: 'table', label: 'Table', scope: 'physical', items: M => M.e.map(e => ({ id: e.id, obj: e, name: e.pn || e.n })), fields: { name: 'pn' } }, // only a name that was typed (derived names follow the entity)
    { id: 'column', label: 'Column', scope: 'physical', items: M => M.e.flatMap(e => e.a.map(a => ({ id: a.id, obj: a, where: e.pn || e.n, name: a.pn || a.n }))), fields: { name: 'pn' } },
  ];
  const USAGES = [['def', 'Default Value'], ['desc', 'Description'], ['name', 'Name']]; // The Intra-Object String Usage list
  // Object Scope (a list of 26, sorted by label): each entry searches the kinds above it covers; an entry whose objects this model does not have lists nothing.
  const OBJECTS = [['Custom Property', 'att'], ['Custom Property Type', 'atype'], ['Attribute', 'attribute', 'column'], ['Entity Group', 'bdo'], ['Check Constraint', 'check'], ['Data Flow'], ['Default'], ['Table Reshaping'], ['Diagram'], ['Domain', 'domain'], ['Entity', 'entity', 'table'], ['Index', 'index'], ['Model'], ['Package'], ['Procedure', 'procedure'], ['Allowed Value'], ['Relationship', 'relationship'], ['Reusable Objects'], ['Rule'], ['Shape'], ['Storage Object'], ['Submodel', 'submodel'], ['Transformation'], ['Trigger', 'trigger'], ['User Data Type'], ['View', 'view']]
    .sort((a, b) => a[0].localeCompare(b[0])).map(([label, ...kinds], i) => ({ id: 'o' + i, label, kinds }));
  const ALL = { kinds: KINDS.map(k => k.id), usages: USAGES.map(u => u[0]), scopes: ['logical', 'physical'], objects: OBJECTS.map(o => o.id) };
  // Model Scope: the logical model, then each physical model (the ones that are not independent share the table and column names typed on the logical model: one entry for them).
  const scopeList = M => [['logical', 'Logical'], ...((M.physical || []).some(p => !p.owned) ? [['physical', 'Physical (typed table and column names)']] : []), ...(M.physical || []).filter(p => p.owned).map(p => ['phys:' + p.id, p.n || 'Physical'])];
  // The models a search reads: the logical one, and each independent physical model's own lists (the shared lists, custom properties and domains, are searched once, in the logical model).
  const sources = M => [{ pre: '', label: 'Logical', m: M, scope: k => k.scope }, ...(M.physical || []).filter(p => p.owned).map(p => ({ pre: p.id + '/', label: p.n || 'Physical', m: { ...M, e: p.owned.entities, r: p.owned.rels, views: p.owned.views || [], diagrams: p.owned.diagrams || [], bdo: p.owned.bdo || [], procs: [] }, scope: () => 'phys:' + p.id, skip: k => ['att', 'atype', 'domain'].includes(k.id) }))];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // spec: {find, replace?, ignoreCase, wholeWord, kinds?, usages?, scopes?} -> {re, kinds, usages, scopes}; throws on a spec that cannot be searched.
  function compile(spec) {
    const find = String(spec && spec.find !== undefined ? spec.find : ''); if (!find) throw new Error('Type the text to search for.');
    if (find.length > MAX_TEXT || /[\u0000-\u001f]/.test(find)) throw new Error(`The search text must be up to ${MAX_TEXT} characters without control characters.`);
    const rep = spec.replace === undefined ? '' : String(spec.replace); if (rep.length > MAX_TEXT || /[\u0000-\u001f]/.test(rep)) throw new Error(`The replacement must be up to ${MAX_TEXT} characters without control characters.`);
    const re = new RegExp((spec.wholeWord ? '(?<![\\p{L}\\p{N}_])' : '') + esc(find) + (spec.wholeWord ? '(?![\\p{L}\\p{N}_])' : ''), 'gu' + (spec.ignoreCase ? 'i' : ''));
    const set = (v, all) => new Set(v === undefined ? all : v);
    return { re, rep, kinds: set(spec.kinds, ALL.kinds), usages: set(spec.usages, ALL.usages), scopes: spec.scopes === undefined ? null : new Set(spec.scopes) }; // (no scopes given: every model)
  }
  function* hits(M, c) { // every string that matches: {row data, obj, key}
    for (const src of sources(M)) for (const k of KINDS) {
      const sc = src.scope(k); if (!c.kinds.has(k.id) || (src.skip && src.skip(k)) || (c.scopes && !c.scopes.has(sc))) continue;
      for (const it of k.items(src.m)) for (const [u, label] of USAGES) {
        const key = k.fields[u]; if (!key || !c.usages.has(u)) continue;
        const v = it.obj[key]; if (typeof v !== 'string' || !v) continue;
        c.re.lastIndex = 0; if (!c.re.test(v)) continue;
        yield { id: `${src.pre}${k.id}:${it.id}:${u}`, model: src.label, kind: k.id, kindLabel: k.label, where: it.where || '', name: it.name, usage: u, usageLabel: label, before: v, obj: it.obj, key, target: it.id };
      }
    }
  }
  // Search (and, with `replace` given, the proposed result of each row) -> {rows, more}. A row: {id, kind, kindLabel, where, name, usage, usageLabel, before, after?, target}.
  function search(M, spec) {
    const c = compile(spec), rows = []; let more = 0;
    for (const h of hits(M, c)) {
      if (rows.length >= MAX_ROWS) { more++; continue; }
      const { obj, key, ...row } = h; if (spec.replace !== undefined) row.after = h.before.replace(c.re, () => c.rep); rows.push(row);
    }
    return { rows, more };
  }
  // Make the replacements of the rows whose ids are in `ids` (all rows when omitted) on M, in place. -> the number of strings changed. Run it on a copy and validate it first: see the dialog.
  function apply(M, spec, ids) {
    const c = compile(spec), want = ids && new Set(ids); let n = 0;
    for (const h of [...hits(M, c)]) { if (want && !want.has(h.id)) continue; c.re.lastIndex = 0; const after = h.obj[h.key].replace(c.re, () => c.rep); if (after !== h.obj[h.key]) { h.obj[h.key] = after; n++; } }
    return n;
  }
  // The rules the editors apply to a name, for the names a replacement changed (validate() alone accepts an empty or repeated entity name). -> a message, or null.
  function check(before, after) {
    const was = new Map(); for (const k of KINDS) for (const it of k.items(before)) was.set(k.id + ':' + it.id, it.name);
    for (const k of KINDS) for (const it of k.items(after)) {
      const old = was.get(k.id + ':' + it.id); if (old === undefined || old === it.name || !k.fields.name) continue;
      if (!it.name.trim() && !['check', 'relationship', 'table', 'column'].includes(k.id)) return `The ${k.label.toLowerCase()} "${old}" would have no name.`;
      if (['domain', 'att', 'atype'].includes(k.id) && k.items(after).some(x => x.id !== it.id && x.name.trim().toLowerCase() === it.name.trim().toLowerCase())) return `${k.label} "${old}" -> "${it.name}": Duplicate Name.`; // (the dictionary's rule, DDO.duplicate)
      if (k.id === 'entity') { const p = MD.entNameProblem(after, it.name, it.id); if (p) return `Entity "${old}" -> "${it.name}": ${p.split('\n')[0]}`; }
      if (k.id === 'attribute') { const e = after.e.find(x => x.a.some(a => a.id === it.id)); if (e.a.some(a => a.id !== it.id && a.n.trim().toLowerCase() === it.name.trim().toLowerCase())) return `Attribute "${old}" -> "${it.name}": ${e.n} already has an attribute of that name.`; }
    }
    return null;
  }
  // The entities and views behind some rows (for Create Submodel).
  const memberIds = (M, rows) => { const own = new Set([...M.e.map(e => e.id), ...(M.views || []).map(v => v.id)]), out = new Set();
    for (const r of rows) { if (own.has(r.target)) out.add(r.target); else { const e = M.e.find(x => x.a.some(a => a.id === r.target) || (x.idx || []).some(i => i.id === r.target) || (x.ck || []).some(c => c.id === r.target)); if (e) out.add(e.id); } } return [...out]; };
  return { KINDS, USAGES, OBJECTS, ALL, scopeList, MAX_ROWS, search, apply, check, memberIds };
})();
if (typeof module !== 'undefined') module.exports = UNU;
