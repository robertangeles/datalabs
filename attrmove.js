// Move tool: drop an attribute row on another entity's rows, Ctrl copies.
// Pure: AMV.drop edits the model (the caller commits ONE undo step; commit's syncFks migrates the keys).
const AMV = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { uid, ent, type, typeSrc, delAttr, fkLinks, fkKeys, isMounted, aiView, aiHeldCols, fkNul, relOpt, attrOrder };
  const lc = s => String(s).toLowerCase();
  // in the LOGICAL view a move, a copy or a paste of an attribute is refused when the kind of Display Level (Logical Attribute Order 'all' / Physical Attribute Ordering 'physical') is not the model's Attribute Order
  // type, even when the sequence happens to be keys first; the physical view is never refused. The other Display Levels (Entity, Definition, Note, Primary Key Only, All Keys) are not refused.
  const REFUSED = 'Attributes cannot be moved by dragging while the display order differs from the attribute order. Change the display level or the attribute order type, then try again.';
  const LEVEL_KIND = { all: 'l', physical: 'p' };
  const refusal = (M, detail, physView) => (!physView && Object.hasOwn(LEVEL_KIND, detail) && LEVEL_KIND[detail] !== MD.attrOrder(M) ? REFUSED : null);
  // A name that clashes in the target gets _1, _2, ... (for a move and for a copy; case-insensitive like entity names).
  function clash(e, n) {
    const have = new Set(e.a.map(a => lc(a.n)));
    if (!have.has(lc(n))) return n;
    let i = 1; while (have.has(lc(`${n}_${i}`))) i++;
    return `${n}_${i}`;
  }
  // An inherited (foreign key) attribute stays where it is: what is copied is a plain attribute with the parent key's type (no message).
  function plainCopy(M, source, a, key) {
    const c = JSON.parse(JSON.stringify(a)); c.id = MD.uid(); if (c.sourceId) c.aiFrom = c.aiFrom || c.sourceId; delete c.sourceId; // (a copy made in an independent physical model exists only there; aiFrom keeps AI Assistant's marking)
    const mounted = MD.isMounted(M);
    const cols = new Map(M.e.flatMap(e => e.a.map(x => [x.id, x]))), held = MD.aiHeldCols(MD.aiView(M).e);
    if ([a.id, ...MD.fkKeys(cols, a, k => [k.id])].some(x => held.has(x))) c.aiHide = true; // a column of a held table, or a key copied from one, stays held
    if (!mounted || a.fk) {
      const origins = new Set(a.aiKey);
      if (!mounted) origins.add(source.id);
      c.aiKey = [...MD.fkKeys(cols, a, k => [k.id, k.sourceId, k.aiFrom, ...(k.aiKey || [])], origins)];
    }
    if (a.fk) {
      c.t = MD.type(M, a); const pt = MD.typeSrc(M, a).pt; if (pt) c.pt = { ...pt }; else delete c.pt; delete c.fk; delete c.ov;
      const over = MD.fkNul(a), mand = MD.fkLinks(a).some(l => { const r = M.r.find(x => x.id === l.rel); return r && !MD.relOpt(r); });
      if (over !== undefined ? !over : mand) c.nn = true; else delete c.nn; // what NULL meant for the foreign key stays
    }
    c.pk = !!key; if (!key) delete c.ai;
    return c;
  }
  // o: {copy, area: 'name' | 'key' | 'nonkey' (where it was dropped), after: the id of the attribute row dropped on (null: the end of the list)}.
  // A drop on the name area makes the first key attribute; on a key row a key attribute after it; on a non-key row a non-key attribute after it (the key icon goes).
  // -> {id} of the attribute that now sits in the target, or {error}.
  function drop(M, srcId, entId, o = {}) {
    const se = M.e.find(e => e.a.some(a => a.id === srcId)), te = MD.ent(M, entId);
    if (!se || !te) return { error: 'There is nothing to move there.' };
    const a = se.a.find(x => x.id === srcId), key = o.area === 'name' || o.area === 'key';
    if (o.after && !te.a.some(x => x.id === o.after)) return { error: 'There is nothing to move there.' };
    const place = (list, x) => { // insert x where the drop says, in the list that no longer holds it
      const at = o.area === 'name' ? 0 : o.after ? list.findIndex(y => y.id === o.after) + 1 : list.length; list.splice(at, 0, x);
    };
    if (se === te && !o.copy && !a.fk) { // reordering inside one entity keeps the attribute (and the keys that point at it): its key flag follows the area
      const rest = te.a.filter(x => x !== a); if (o.after === a.id) return { id: a.id }; // dropped on itself
      a.pk = key; if (!key) delete a.ai; place(rest, a); te.a = rest; return { id: a.id };
    }
    const c = plainCopy(M, se, a, key); c.n = clash(te, a.n);
    place(te.a, c);
    if (!o.copy && !a.fk) MD.delAttr(M, a.id); // moving: out of the source, and the foreign keys of its children go with it
    return { id: c.id };
  }
  return { clash, drop, refusal, REFUSED };
})();
if (typeof module !== 'undefined') module.exports = AMV;
