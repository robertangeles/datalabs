// User-Defined Mappings: informational pairs of objects of ONE file (a logical entity and a physical table, or two tables),
// each with a definition and a note. They show in Where Used and are written by the Compare wizard's Save Matches; Compare and DDL generation never read them.
// M.udm = [{a, b, d?, nt?}]: entity/table ids (model.js udmProblem checks them). Pure.
const UDM = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { rootOf, udmIds, udmProblem };
  const DDL = node ? require('./ddl.js') : { tname };
  const lc = s => String(s).toLowerCase();
  const same = (x, a, b) => (x.a === a && x.b === b) || (x.a === b && x.b === a);
  // Every entity / table of the file with the model it belongs to: [{e, model: 'Logical' | the physical model's name, owned: its id | undefined}].
  function objects(M) {
    const R = MD.rootOf(M), out = R.e.map(e => ({ e, model: 'Logical' }));
    for (const p of R.physical || []) if (p.owned) for (const e of p.owned.entities || []) out.push({ e, model: p.n, owned: p.id });
    return out;
  }
  const find = (M, id) => objects(M).find(o => o.e.id === id) || null;
  // The mappings of one object, either side: [{id: the other object, d, nt}].
  const of = (M, id) => (M.udm || []).filter(x => x.a === id || x.b === id).map(x => ({ id: x.a === id ? x.b : x.a, d: x.d || '', nt: x.nt || '' }));
  // Replace what maps to object `id` by `targets` ([{id, d?, nt?}]): the pairs of other objects stay. -> an error text, or null.
  function setFor(M, id, targets) {
    const ids = MD.udmIds(M), all = M.udm || [];
    for (const t of targets) if (!ids.has(t.id) || t.id === id) return 'A mapping joins two different objects of this model.';
    const keep = all.filter(x => x.a !== id && x.b !== id);
    for (const t of targets) { const x = { a: id, b: t.id }; if (t.d) x.d = t.d; if (t.nt) x.nt = t.nt; keep.push(x); }
    if (keep.length) M.udm = keep; else delete M.udm;
    return MD.udmProblem(M);
  }
  // Delete.
  function remove(M, a, b) { const keep = (M.udm || []).filter(x => !same(x, a, b)); if (keep.length) M.udm = keep; else delete M.udm; }
  // Save Matches (the Compare wizard) in a model whose active physical model is independent: its tables matched to the logical entities they were made from, else by name. -> [{a: the table, b: the entity}].
  function matches(M) {
    const R = MD.rootOf(M), p = (R.physical || []).find(x => x.id === R.pm), owned = p && p.owned; if (!owned) return [];
    const byName = new Map(R.e.map(e => [lc(DDL.tname(e)), e])), byId = new Map(R.e.map(e => [e.id, e]));
    return owned.entities.map(t => ({ a: t.id, b: (byId.get(t.sourceId) || byName.get(lc(DDL.tname(t))) || {}).id, names: [DDL.tname(t), (byId.get(t.sourceId) || byName.get(lc(DDL.tname(t))) || {}).n] })).filter(x => x.b);
  }
  // Write pairs; one that exists keeps its definition and note. -> how many were new.
  function add(M, pairs) {
    const l = [...(M.udm || [])]; let n = 0;
    for (const { a, b } of pairs) if (a !== b && !l.some(x => same(x, a, b))) { l.push({ a, b }); n++; }
    if (l.length) M.udm = l; return n;
  }
  // The object types Save Matches knows: only Entity/Table is stored.
  const KINDS = ['Entity/Table', 'Shape', 'Attribute/Column', 'View'], KINDS_USER = ['Entity/Table'];
  return { objects, find, of, setFor, remove, matches, add, KINDS, KINDS_USER };
})();
if (typeof module !== 'undefined') module.exports = UDM;
