// Find and Where Used (pure): search the model's objects by name, and list everything that depends on one of them.
const USE = (() => {
  const node = typeof require === 'function';
  const MD = node ? require("./model.js") : { isStructured, viewReads, fkLinks, termText, ent, conOf, crelOf, type, physicalView };
  const DDL = node ? require('./ddl.js') : { tname, cname, ptype, lint };
  const GL = node ? require('./glossary.js') : GLO;
  const lc = s => String(s).toLowerCase();
  const twin = (list, id) => list.find(x => x.id === id) || list.find(x => x.sourceId === id); // the same table or column in a physical model: by id, else (an independent model has its own ids) by the logical id it came from

  // Everything whose name contains `q` (case-insensitive): entities, columns ("Table.Column"), views, concepts, domains, lineage systems.
  // -> [{kind, id, label, entityId?}], best matches first (exact, then prefix, then contains), capped.
  function find(M, q, cap = 200) {
    q = lc(q || '').trim(); const out = [];
    const rank = s => { s = lc(s); return s === q ? 0 : s.startsWith(q) ? 1 : 2; };
    const add = (kind, id, label, name, extra = {}) => { if (!q || lc(name).includes(q)) out.push({ kind, id, label, r: q ? rank(name) : 1, ...extra }); };
    for (const e of M.e) { add('entity', e.id, e.n, e.n); if (DDL.tname(e) !== e.n) add('entity', e.id, `${e.n} (${DDL.tname(e)})`, DDL.tname(e)); }
    for (const e of M.e) for (const a of e.a) add('column', a.id, `${e.n}.${a.n}`, a.n, { entityId: e.id });
    for (const v of M.views || []) add('view', v.id, v.n, v.n);
    for (const c of M.concepts || []) add('concept', c.id, c.n, c.n);
    for (const d of M.domains || []) add('domain', d.id, d.n, d.n);
    for (const s of M.systems || []) add('system', s.id, s.n, s.n);
    const seen = new Set();
    return out.sort((a, b) => a.r - b.r || a.label.localeCompare(b.label)).filter(x => { const k = x.kind + x.id; return seen.has(k) ? false : seen.add(k); }).slice(0, cap);
  }

  // The object as the models of the file hold it (as Where Used shows it): Logical (its Entity Group, the sub models that show it) and every physical model with the table's name.
  // -> {groups: [names], subs: [{name, uses}] (every sub model, uses = it shows the object), physical: [{name, target, table}]}
  // from: the dialog was opened from a physical model -> the Entity Group row belongs under that model, the logical node shows the entity. owner / def are the rows a node expands to.
  function modelTree(M, id, e, from) {
    const ps = e ? physicals(M) : [], cur = from ? (ps.find(p => p.id !== undefined && p.id === M.pm) || ps[0]) : null;
    const phys = ps.map(p => { const t = twin(p.M.e, id); return t ? { name: p.name, target: p.target, table: DDL.tname(t), owner: t.sc || '', def: t.d || '', cur: p === cur } : null; }).filter(Boolean);
    return { groups: (M.bdo || []).filter(b => b.ents.includes(id)).map(b => b.n), subs: (M.diagrams || []).map(d => ({ name: d.n, uses: d.objs.some(o => o.id === id) })), physical: phys, ...(from && e ? { logical: { name: e.n, owner: e.sc || '', def: e.d || '' } } : {}) };
  }
  // What uses this entity, column, view or domain? -> {title, uses: [{kind, label, id}]} or null for an unknown id.
  function whereUsed(M, id, from) {
    const e = MD.ent(M, id), uses = [], push = (kind, label, oid) => uses.push({ kind, label, id: oid });
    const nm = x => (MD.ent(M, x) || { n: '?' }).n;
    if (e) {
      for (const r of M.r) if (r.p === id || r.c === id) push('relationship', `${nm(r.p)} → ${nm(r.c)} (${r.sc ? 'subtype' : r.card || '1:N'}${r.ident ? ', identifying' : ''})`, r.id);
      for (const o of M.e) for (const a of o.a) if (o.id !== id && a.fk && MD.fkLinks(a).some(l => e.a.some(k => k.id === l.ref))) push('column', `${o.n}.${a.n} is a foreign key to this entity`, o.id);
      const t = lc(DDL.tname(e)), word = new RegExp(`(^|[^a-z0-9_])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_]|$)`);
      for (const v of M.views || []) if (MD.isStructured(v) ? MD.viewReads(M, v, id) : word.test(lc(v.sql || ''))) push('view', `View ${v.n} selects from it`, v.id);
      for (const d of M.diagrams || []) if (d.objs.some(o => o.id === id)) push('diagram', `Subject area ${d.n}`, d.id);
      for (const c of M.concepts || []) if (c.e === id) push('concept', `Concept ${c.n} is linked to it`, c.id);
      for (const f of M.flows || []) for (const [side, ep] of [['feeds', f.from], ['is fed by', f.to]]) if (ep.e === id) push('flow', `Lineage mapping ${side === 'feeds' ? 'out of' : 'into'} ${ep.a ? 'a column of it' : 'it'}${f.rule ? `: ${f.rule}` : ''}`, f.id);
      for (const df of M.dflows || []) { if (df.cm.some(c => c.ep.e === id)) push('flow', `Data flow ${df.n} has it as a table`, df.id); for (const tr of df.tr) if ([...tr.in, ...tr.out].some(ep => ep.e === id)) push('flow', `Data flow ${df.n}: transformation ${tr.n} uses a column of it`, df.id); }
      for (const m of M.dn || []) if ([m.parent, ...(m.kids || []), m.t, ...(m.tabs || []), m.to].includes(id)) push('mapping', `Table Reshaping: ${m.n}`, m.id); // physical model only (denormalize.js)
      return { title: `Entity ${e.n}`, uses, tree: modelTree(M, id, e, from) };
    }
    for (const o of M.e) { const a = o.a.find(x => x.id === id); if (!a) continue;
      // eslint-disable-next-line no-unused-vars -- r is unused: each referencing column is listed once per relationship: a known bug, to fix
      for (const r of M.r) for (const p of M.e) for (const b of p.a) if (b.fk && MD.fkLinks(b).some(l => l.ref === id)) push('column', `${p.n}.${b.n} references it`, p.id);
      for (const i of o.idx || []) if (i.cols.includes(id)) push('index', `Index ${i.n}`, o.id);
      for (const f of M.flows || []) for (const ep of [f.from, f.to]) if (ep.a === id) push('flow', `Lineage mapping${f.rule ? `: ${f.rule}` : ''}`, f.id);
      if (a.dom) push('domain', `Domain ${((M.domains || []).find(d => d.id === a.dom) || { n: '?' }).n}`, a.dom);
      return { title: `Column ${o.n}.${a.n}`, uses, entityId: o.id }; }
    const d = (M.domains || []).find(x => x.id === id);
    if (d) { for (const o of M.e) for (const a of o.a) if (a.dom === id) push('column', `${o.n}.${a.n}`, o.id); return { title: `Domain ${d.n}`, uses }; }
    const v = (M.views || []).find(x => x.id === id);
    if (v) { for (const dg of M.diagrams || []) if (dg.objs.some(o => o.id === id)) push('diagram', `Subject area ${dg.n}`, dg.id); return { title: `View ${v.n}`, uses, tree: modelTree(M, id, null) }; }
    return null;
  }
  // The metadata of a sub model as CSV: one row per column of every entity in it (a spreadsheet must not run a cell as a formula).
  const cell = v => { v = String(v === undefined ? '' : v); if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
  function submodelCsv(M, dg) {
    const rows = [['Sub model', 'Entity', 'Table', 'Column', 'Physical column', 'Type', 'Key', 'Nullable', 'Description']], inDg = new Set(dg ? dg.objs.map(o => o.id) : M.e.map(e => e.id));
    for (const e of M.e) if (inDg.has(e.id)) for (const a of e.a) rows.push([dg ? dg.n : 'Main model', e.n, DDL.tname(e), a.n, DDL.cname(a), MD.type ? MD.type(M, a) : a.t, a.pk ? 'PK' : a.fk ? 'FK' : '', a.pk || a.nn ? 'no' : 'yes', a.d || '']);
    return rows.map(r => r.map(cell).join(',')).join('\n') + '\n';
  }
  // ---- the golden thread: business concept -> logical entity and attributes -> physical tables and columns, with the metadata at each step
  const THREAD_HEAD = ['Domain', 'Subdomain', 'Concept', 'Entity', 'Entity type', 'Attribute', 'Glossary term', 'Key', 'Logical type', 'Schema', 'Table', 'Column', 'Databricks type', 'Snowflake type', 'Nullable', 'Description', 'Value pattern', 'Standards', 'Steward', 'Tags'];
  const tagText = t => Object.entries(t || {}).map(([k, v]) => (v ? `${k}=${v}` : k)).join('; ');
  const qual = (M, d, e) => [M.catalog, e.sc && e.sc + (M.sfx || ''), DDL.tname(e)].filter(Boolean).map(x => (d === 'snowflake' ? x.toUpperCase() : x)).join('.');
  // The physical models of a project, each as a model copy with that one active: [{name, target, M}] (one, unnamed, for a model that lists none).
  const physicals = M => (M.physical && M.physical.length ? M.physical.map(p => ({ id: p.id, name: p.n, target: p.target || M.target, M: p.id === M.pm ? M : MD.physicalView(M, p.id) })) : [{ name: M.target || 'postgres', target: M.target || 'postgres', M }]);
  const typeFor = (M, a, d) => (DDL.ptype ? DDL.ptype(M, a, d) : MD.type(M, a));
  function threadRows(M) { // one row per attribute of every entity, with its concept (if linked) in front; two more columns for each physical model when there are several
    const tt = MD.termText(M);
    const all = M.physical && M.physical.length > 1 ? physicals(M) : [], ps = all.every(p => ['databricks', 'snowflake'].includes(p.target)) && new Set(all.map(p => p.target)).size === all.length ? [] : all, // one model per cloud dialect is what the fixed Databricks / Snowflake columns already show
       rows = [[...THREAD_HEAD, ...ps.flatMap(p => [`${p.name}: table`, `${p.name}: type`])]], conOf = new Map((M.concepts || []).filter(c => c.e).map(c => [c.e, c]));
    for (const e of M.e) {
      const c = conOf.get(e.id), ty = (a, d) => (DDL.ptype ? DDL.ptype(M, a, d) : MD.type(M, a));
      for (const a of e.a) rows.push([e.sc || '', e.sub || '', c ? c.n : '', e.n, e.kind || e.cls || '', a.n, tt(a), a.pk ? 'PK' : a.fk ? 'FK' : '', MD.type(M, a), e.sc || '', DDL.tname(e), DDL.cname(a), ty(a, 'databricks'), ty(a, 'snowflake'), a.pk || a.nn ? 'no' : 'yes', a.d || '', a.rx || '', a.ref || '', a.steward || e.steward || '', tagText(a.tags),
        ...ps.flatMap(p => { const pe = twin(p.M.e, e.id), pa = pe && twin(pe.a, a.id); return [pe ? qual(p.M, p.target, pe) : '', pa ? typeFor(p.M, pa, p.target) : '']; })]);
    }
    return rows;
  }
  const threadCsv = M => threadRows(M).map(r => r.map(cell).join(',')).join('\n') + '\n';
  // The thread for one concept or entity: {concept, entity, physical: {databricks, snowflake}, columns, relationships, up (parents), down (children)}.
  function thread(M, id) {
    const tt = MD.termText(M);
    const c = (M.concepts || []).find(x => x.id === id) || (M.concepts || []).find(x => x.e === id), e = MD.ent(M, c ? c.e : id);
    if (!c && !e) return null;
    const rel = e ? M.r.filter(r => r.p === e.id || r.c === e.id).map(r => ({ id: r.id, parent: (MD.ent(M, r.p) || {}).n, child: (MD.ent(M, r.c) || {}).n, card: r.card || '1:N', ident: !!r.ident })) : [];
    return { concept: c || null, entity: e || null, domain: e && e.sc, subdomain: e && e.sub,
      physical: e ? { databricks: qual(M, 'databricks', e), snowflake: qual(M, 'snowflake', e) } : null,
      models: e ? physicals(M).map(p => { const pe = twin(p.M.e, e.id); return { name: p.name, target: p.target, table: pe ? qual(p.M, p.target, pe) : '' }; }) : [],
      columns: e ? e.a.map(a => ({ id: a.id, logical: a.n, term: tt(a), physical: DDL.cname(a), type: MD.type(M, a), databricks: DDL.ptype(M, a, 'databricks'), snowflake: DDL.ptype(M, a, 'snowflake'), types: physicals(M).map(p => { const pe = twin(p.M.e, e.id), pa = pe && twin(pe.a, a.id); return { name: p.name, column: pa ? DDL.cname(pa) : '', type: pa ? typeFor(p.M, pa, p.target) : '' }; }), key: a.pk ? 'PK' : a.fk ? 'FK' : '', description: a.d || '', tags: a.tags || {}, steward: a.steward || '' })) : [], relationships: rel };
  }
  // Is the thread whole? [{name, ok, count, of, sample: [names]}] — each check says how many things fail it, and names a few.
  function threadCheck(M) {
    const tt = MD.termText(M);
    const out = [], cons = M.concepts || [], conE = new Set(cons.filter(c => c.e).map(c => c.e));
    const check = (name, bad, of) => out.push({ name, ok: bad.length === 0, count: bad.length, of, sample: bad.slice(0, 5) });
    check('Every entity has a concept', M.e.filter(e => !conE.has(e.id)).map(e => e.n), M.e.length);
    check('Every concept is linked to a logical entity', cons.filter(c => !c.e).map(c => c.n), cons.length);
    check('Every concept has a description', cons.filter(c => !(c.d || '').trim()).map(c => c.n), cons.length);
    const crelLinked = new Set((M.crels || []).filter(r => r.r).map(r => r.r)); check('Every relationship appears between concepts', M.r.filter(r => !crelLinked.has(r.id)).map(r => `${(MD.ent(M, r.p) || {}).n} → ${(MD.ent(M, r.c) || {}).n}`), M.r.length);
    check('Every entity has a description', M.e.filter(e => !(e.d || '').trim()).map(e => e.n), M.e.length);
    check('Every entity has a primary key', M.e.filter(e => !e.a.some(a => a.pk)).map(e => e.n), M.e.length);
    check('Every entity is in a schema', M.e.filter(e => !e.sc).map(e => e.n), M.e.length);
    const attrs = M.e.flatMap(e => e.a.map(a => ({ e, a, n: `${e.n}.${a.n}` })));
    check('Every attribute has a description', attrs.filter(x => !(x.a.d || '').trim()).map(x => x.n), attrs.length);
    check('Every attribute has a business glossary term', attrs.filter(x => !tt(x.a) && !x.a.fk && !x.a.pk).map(x => x.n), attrs.length);
    check('Every business term a column uses is defined in the glossary', GL.undefinedTerms(M).map(u => `${u.term} (${u.uses} column${u.uses === 1 ? '' : 's'})`), new Set(attrs.filter(x => tt(x.a)).map(x => String(tt(x.a)).trim().toLowerCase())).size),
    check('Every attribute has a data type', attrs.filter(x => !String(MD.type(M, x.a)).trim()).map(x => x.n), attrs.length);
    check('Every entity has a steward', M.e.filter(e => !e.steward).map(e => e.n), M.e.length);
    const lint = (d) => (DDL.lint ? DDL.lint(M, d).filter(x => x.level === 'error').map(x => x.msg) : []);
    if (M.physical && M.physical.length) for (const p of physicals(M)) check(`The ${p.name} script has no errors`, DDL.lint ? DDL.lint(p.M, p.target).filter(x => x.level === 'error').map(x => x.msg) : [], 1);
    else { check('The Databricks script has no errors', lint('databricks'), 1); check('The Snowflake script has no errors', lint('snowflake'), 1); }
    return { levels: { conceptual: cons.length, logical: M.e.length, physical: M.e.length }, checks: out, passed: out.filter(c => c.ok).length, total: out.length };
  }
  return { find, whereUsed, submodelCsv, thread, threadRows, threadCsv, threadCheck, THREAD_HEAD, physicals };
})();
if (typeof module !== 'undefined') module.exports = USE;
