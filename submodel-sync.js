// Sync Submodels (pure): copy the submodels of the model on screen (the source) into another main model (the target): create the ones the
// target lacks, update the ones both have, delete the ones only the target has. Submodels are matched by name; their members by the id link an independent physical model keeps (sourceId, either way) and
// otherwise by name. A source member the target does not have is skipped without a message. A side is {e, views, diagrams}: the lists of a model.
// Create copies a submodel with its members and positions; `mem` adds the members the target has; `pos` moves a member to the source's position (a member added at the same time lands at the source's position);
// a Deletion removes the submodel. Also: `col` copies the entity colour of the members, `lvl` copies the display level (disp.detail / pdetail), `hier` makes the
// target's parent the one the source has (when the target has a submodel of that name), `mem` never removes a member, and the Main Model row under Updates applies `pos` and `col` to the whole target.
const SUBSYNC = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { createSubmodel, setSubmodelMembers, delSubmodel, submodelTree, submodelKids };
  const OPTIONS = [['pos', 'Synchronize object positioning'], ['col', 'Synchronize color and font settings'], ['lvl', 'Synchronize submodel display level'], ['mem', 'Synchronize members'], ['hier', 'Synchronize submodel hierarchies']];
  const key = s => String(s).trim().toLowerCase();
  const lists = side => ({ e: side.e || [], views: side.views || [], diagrams: side.diagrams || [] });

  // source object id -> target object id, for entities and views
  function link(from, to) {
    const m = new Map();
    for (const [A, B] of [[from.e || [], to.e || []], [from.views || [], to.views || []]]) {
      const byName = new Map(), byId = new Map(B.map(o => [o.id, o])), bySrc = new Map(B.filter(o => o.sourceId).map(o => [o.sourceId, o]));
      for (const o of B) if (!byName.has(key(o.n))) byName.set(key(o.n), o);
      for (const a of A) { const b = bySrc.get(a.id) || (a.sourceId && byId.get(a.sourceId)) || byName.get(key(a.n)); if (b) m.set(a.id, b.id); }
    }
    return m;
  }
  // What Finish can do: Creates (source submodels the target lacks), Updates (both have; the Main Model is always listed), Deletions (only the target has). Each list is parents first.
  function plan(from, to) {
    const F = lists(from), T = lists(to), tn = new Map(T.diagrams.map(d => [key(d.n), d])), sn = new Set(F.diagrams.map(d => key(d.n)));
    const order = side => MD.submodelTree({ diagrams: side.diagrams }, undefined).map(x => x.d);
    return { creates: order(F).filter(d => !tn.has(key(d.n))), updates: order(F).filter(d => tn.has(key(d.n))).map(d => ({ from: d, to: tn.get(key(d.n)) })), deletions: order(T).filter(d => !sn.has(key(d.n))) };
  }
  // Attribute ids of a matched entity pair, source -> target (the hidden-attribute lists of a submodel name attributes by id).
  function attrLink(a, b) {
    const m = new Map(), bySrc = new Map(b.a.filter(x => x.sourceId).map(x => [x.sourceId, x])), byId = new Map(b.a.map(x => [x.id, x])), byName = new Map(b.a.map(x => [key(x.n), x]));
    for (const x of a.a) { const y = bySrc.get(x.id) || (x.sourceId && byId.get(x.sourceId)) || byName.get(key(x.n)); if (y) m.set(x.id, y.id); }
    return m;
  }
  // sel: {creates: ids of source submodels, updates: ids of source submodels (and 'main'), deletions: ids of target submodels}; o: the five options. Changes `to`'s lists (it assigns to.diagrams). -> counts
  function apply(from, to, sel, o) {
    const F = lists(from), L = link(F, lists(to)), T = { e: to.e || [], views: to.views || [], r: [], diagrams: to.diagrams || [], concepts: [] }, out = { created: 0, updated: 0, deleted: 0, skipped: 0 };
    const P = plan(F, T), made = new Map(); // made: source submodel id -> the target one it became (or is)
    const tById = id => T.diagrams.find(d => d.id === id), tName = n => T.diagrams.find(d => key(d.n) === key(n));
    const srcObj = id => F.e.find(x => x.id === id) || F.views.find(x => x.id === id), tgtObj = id => T.e.find(x => x.id === id) || T.views.find(x => x.id === id);
    for (const d of P.deletions) if (sel.deletions.has(d.id) && tById(d.id)) { out.deleted += MD.delSubmodel(T, d.id); }
    const copyAt = (sd, td, ids) => { for (const x of td.objs) { const s = sd.objs.find(y => L.get(y.id) === x.id); if (s && ids.has(x.id)) { x.x = s.x; x.y = s.y; } } };
    for (const sd of P.creates) {
      if (!sel.creates.has(sd.id)) continue;
      const kept = sd.objs.filter(x => L.has(x.id)); out.skipped += sd.objs.length - kept.length;
      const par = sd.par ? (made.get(sd.par) || (F.diagrams.find(x => x.id === sd.par) && tName(F.diagrams.find(x => x.id === sd.par).n)) || {}).id : undefined;
      const d = MD.createSubmodel(T, sd.n, kept.map(x => L.get(x.id)), par); made.set(sd.id, d); out.created++;
      copyAt(sd, d, new Set(d.objs.map(x => x.id)));
      if (sd.d !== undefined) d.d = sd.d; if (sd.disp) d.disp = { ...sd.disp }; // the settings of a new submodel all migrate
      if (sd.ha) { const ha = {}; for (const [eid, atts] of Object.entries(sd.ha)) { const a = srcObj(eid), b = tgtObj(L.get(eid)); if (!a || !b || !a.a || !d.objs.some(x => x.id === b.id)) continue; const am = attrLink(a, b), ids = atts.map(x => am.get(x)).filter(Boolean); if (ids.length) ha[b.id] = ids; } if (Object.keys(ha).length) d.ha = ha; }
    }
    for (const u of P.updates) {
      const sd = u.from, td = tById(u.to.id); if (!td || !sel.updates.has(sd.id)) continue; out.updated++;
      if (o.mem) {
        const have = new Set(td.objs.map(x => x.id)), scope = td.par && tById(td.par) ? new Set(tById(td.par).objs.map(x => x.id)) : null;
        const add = sd.objs.filter(x => L.has(x.id) && !have.has(L.get(x.id)) && (!scope || scope.has(L.get(x.id)))); out.skipped += sd.objs.filter(x => !L.has(x.id)).length;
        if (add.length) { MD.setSubmodelMembers(T, td.id, [...td.objs.map(x => x.id), ...add.map(x => L.get(x.id))]); copyAt(sd, td, new Set(add.map(x => L.get(x.id)))); }
      }
      if (o.pos) copyAt(sd, td, new Set(td.objs.map(x => x.id)));
      if (o.col) for (const x of sd.objs) { const a = srcObj(x.id), b = L.has(x.id) && tgtObj(L.get(x.id)); if (a && b) { if (a.col !== undefined) b.col = a.col; else delete b.col; } }
      if (o.lvl) { const disp = { ...(td.disp || {}) }; for (const k of ['detail', 'pdetail']) if (sd.disp && sd.disp[k] !== undefined) disp[k] = sd.disp[k]; else delete disp[k]; if (Object.keys(disp).length) td.disp = disp; else delete td.disp; }
    }
    if (o.hier) for (const u of P.updates) { // after every update, so a parent that the run changed is the one the child nests in
      const sd = u.from, td = tById(u.to.id); if (!td || !sel.updates.has(sd.id)) continue;
      const sp = sd.par && F.diagrams.find(x => x.id === sd.par), pt = sp && tName(sp.n);
      if (sd.par && !pt) continue; // the target has no such parent: leave it where it is
      if (pt && (pt.id === td.id || MD.submodelKids(T, td.id).includes(pt.id))) continue; // never into itself
      if (pt) td.par = pt.id; else delete td.par;
      if (pt) { const keep = new Set(pt.objs.map(x => x.id)); td.objs = td.objs.filter(x => keep.has(x.id)); for (const k of MD.submodelKids(T, td.id)) { const x = tById(k); x.objs = x.objs.filter(y => td.objs.some(z => z.id === y.id)); } } // a nested submodel holds only what its parent holds
    }
    if (sel.updates.has('main')) { // the Main Model row
      for (const a of F.e.concat(F.views)) { const b = L.has(a.id) && tgtObj(L.get(a.id)); if (!b) continue; if (o.pos) { b.x = a.x; b.y = a.y; } if (o.col) { if (a.col !== undefined) b.col = a.col; else delete b.col; } }
      out.updated++;
    }
    to.diagrams = T.diagrams; return out;
  }
  // ---- the models of a file that can be a target
  // The lists of the logical model (entry null) or of an independent physical model; `put` stores the changed submodel list back where it belongs (an empty list is not stored).
  function sideOf(root, entry) {
    const s = entry ? { e: entry.owned.entities, views: entry.owned.views || [], diagrams: entry.owned.diagrams || [] } : { e: root.e, views: root.views || [], diagrams: root.diagrams || [] };
    s.put = () => { const h = entry ? entry.owned : root; if (s.diagrams.length) h.diagrams = s.diagrams; else delete h.diagrams; };
    return s;
  }
  // Another model of the file that holds its own submodels: the logical model, and every independent physical model (a derived one shares the logical model's). skip: the id of the physical model on screen, or null
  // while the logical one is (then the logical model is not offered).
  const candidates = (root, skip) => [...(skip ? [{ id: '', n: 'Logical', entry: null }] : []), ...(root.physical || []).filter(p => p.owned && p.id !== skip).map(p => ({ id: p.id, n: p.n, entry: p }))];
  return { OPTIONS, link, plan, apply, sideOf, candidates };
})();
if (typeof module !== 'undefined') module.exports = SUBSYNC;
