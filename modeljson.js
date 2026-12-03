// Model JSON import (pure): read a model.json (domains > products > attributes, with glossary terms, tags, stewards, metric views)
// and build a model with all three levels that stay linked: the PHYSICAL tables (schema per domain), the LOGICAL entities and attributes
// (business names from the glossary terms), and the CONCEPTUAL concepts linked to them, with a sub model per domain at every level.
const MJ = (() => {
  const node = typeof require === 'function';
  const GL = node ? require('./glossary.js') : GLO;
  const MD = node ? require('./model.js') : { createSubmodel, genConcepts, validate, addPhysical };
  const RV = node ? require('./reverse.js') : { schemaToModel, setPhys, autoLayout, arrangeDiagram };
  const DGX = node ? require("./diagram.js") : null; const DGP = () => (DGX || (typeof DG !== "undefined" ? DG : null));
  
  // CREATE [OR REPLACE] VIEW `cat`.`schema`.`name` WITH METRICS LANGUAGE YAML AS $$ ...yaml... $$  ->  {catalog, schema, name, yaml} or null
  function metricSql(sql) {
    const m = /\bVIEW\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:`[^`]*`|[\w-]+)(?:\s*\.\s*(?:`[^`]*`|[\w-]+))*)/i.exec(sql), a = sql.indexOf('$$'), b = a < 0 ? -1 : sql.indexOf('$$', a + 2);
    if (!m || a < 0 || b < 0 || !/WITH\s+METRICS/i.test(sql.slice(0, a))) return null;
    const parts = m[1].split('.').map(x => x.trim().replace(/^`|`$/g, ''));
    return { catalog: parts.length > 2 ? parts[parts.length - 3] : '', schema: parts.length > 1 ? parts[parts.length - 2] : '', name: parts[parts.length - 1], yaml: sql.slice(a + 2, b).replace(/^\n+|\s+$/g, '') };
  }
  const lc = s => String(s || '').toLowerCase(), str = v => (typeof v === 'string' ? v : v == null ? '' : String(v));
  const title = s => str(s).replace(/[_\s]+/g, ' ').trim().replace(/\b([a-z])/g, c => c.toUpperCase());
  const slug = s => str(s).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'model';
  const explicit = o => { // the tags somebody chose (derived ones are written back from the fields they come from)
    const t = {};
    for (const x of Array.isArray(o && o.tag_set) ? o.tag_set : []) if (x && x.source === 'explicit' && x.key) t[str(x.key)] = str(x.value);
    if (!Object.keys(t).length && o && typeof o.tags === 'string' && o.tags.trim()) for (const part of o.tags.split(',')) { const [k, ...v] = part.split('='); if (v.length && k.trim() && k.trim().length <= 100) t[k.trim()] = v.join('=').trim().slice(0, 500); } // only key=value pairs are tags; free text such as "[enum-ref-candidate: a|b ...]" is a note, not a tag
    return t;
  };
  // "P&C (Property & Casualty), FNOL (First Notice of Loss), ..." -> [{term, abbr}]; commas inside parentheses stay.
  function jargons(text) {
    const out = [], parts = []; let depth = 0, cur = '';
    for (const c of str(text)) { if (c === '(') depth++; if (c === ')') depth = Math.max(0, depth - 1); if (c === ',' && depth === 0) { parts.push(cur); cur = ''; } else cur += c; }
    parts.push(cur);
    for (const p of parts) { const t = p.trim(); if (!t) continue; const m = /^(.+?)\s*\((.+)\)$/.exec(t); out.push(m ? { abbr: m[1].trim(), term: m[2].trim() } : { term: t }); }
    return out;
  }

  // -> {model, report}. Throws when the file is not a model file.
  function fromJson(J, opts = {}) {
    const src = J && J.model;
    if (!src || !Array.isArray(src.domains)) throw new Error('This is not a model.json: it has no model.domains list.');
    const obj = x => !!x && typeof x === 'object' && !Array.isArray(x), objs = l => (Array.isArray(l) ? l : []).filter(obj); // (a null or a number where an object belongs is not one of the file's domains, products or attributes)
    const domains = objs(src.domains).map(d => ({ ...d, subdomains: objs(d.subdomains), products: objs(d.products).map(p => ({ ...p, attributes: objs(p.attributes) })) })); // (cleaned once: every list below holds objects)
    const req = J.model_requirements || {}, report = { domains: 0, products: 0, attributes: 0, keys: 0, foreignKeys: 0, unresolvedForeignKeys: [], glossary: 0, termsFromColumns: 0, metricViews: 0, warnings: [] };
    const schemaOf = new Map(domains.map(d => [lc(d.name), str(d.database_name || d.name)]));
    const tables = [], metas = [];
    for (const d of domains) {
      const schema = schemaOf.get(lc(d.name)); report.domains++;
      const subSteward = new Map(d.subdomains.map(s => [lc(s.name), str(s.steward)]));
      for (const p of d.products) {
        const table = str(p.table_name || p.name), pks = str(p.primary_key).split(',').map(x => x.trim()).filter(Boolean).map(lc), attrs = p.attributes;
        const columns = [], fks = [];
        for (const a of attrs) {
          const col = str(a.column_name || a.name); if (!col) continue;
          columns.push({ name: col, type: str(a.type) || 'STRING', nullable: !pks.includes(lc(col)), comment: str(a.description) || undefined, tags: explicit(a) });
          const f = str(a.foreign_key_to).split('.').map(x => x.trim()).filter(Boolean);
          if (f.length === 3 || f.length === 2) { fks.push({ cols: [col], refTable: `${f.length === 3 ? (schemaOf.get(lc(f[0])) || f[0]) : schema}.${f[f.length - 2]}`, refCols: [f[f.length - 1]] }); report.foreignKeys++; }
          else if (f.length) report.unresolvedForeignKeys.push(`${schema}.${table}.${col} -> ${a.foreign_key_to}`);
        }
        tables.push({ name: `${schema}.${table}`, columns, pk: columns.filter(c => pks.includes(lc(c.name))).map(c => c.name), uniques: [], fks, indexes: [], comment: str(p.description) || undefined, tags: explicit(p) });
        metas.push({ p, d, schema, table, steward: str(p.steward) || subSteward.get(lc(p.subdomain)) || '' });
        report.products++; report.attributes += columns.length; report.keys += pks.length;
      }
    }
    if (!tables.length) throw new Error('The model has no data products.');
    const R = RV.schemaToModel({ tables, views: [] }, 'databricks');
    const M = R.model; report.warnings.push(...R.warnings.filter(w => !/^\d+ lineage/.test(w)));
    // ---- the logical level: business names and the metadata around them
    tables.forEach((t, i) => {
      const e = M.e[i], { p, schema, table, steward } = metas[i];
      e.n = title(p.name || table); e.pn = table; // the physical names are the model's own: pinned, so renaming a business name never renames a table
      e.sc = schema; if (p.subdomain) e.sub = str(p.subdomain); if (p.data_type) e.cls = str(p.data_type); if (p.type) e.kind = str(p.type); if (p.reference) e.ref = str(p.reference); if (steward) e.steward = steward;
      const seen = new Set(), cols = (Array.isArray(p.attributes) ? p.attributes : []).filter(a => str(a.column_name || a.name));
      e.a.forEach((a, j) => {
        const s = cols[j], col = str(s.column_name || s.name), term = str(s.business_glossary_term);
        let n = term || title(col); if (seen.has(lc(n))) n = `${n} (${col})`; seen.add(lc(n));
        a.n = n; a.pn = col; if (term) a.gt = term; if (s.value_regex) a.rx = str(s.value_regex); if (s.references) a.ref = str(s.references); if (s.steward) a.steward = str(s.steward);
      });
    });
    // ---- namespaces and model-level facts
    M.name = str(src.name || req.business_name) || 'Imported model';
    M.schemas = domains.map(d => { const tg = { ...explicit(d) }; if (d.division) tg.dbx_division = str(d.division); return { n: schemaOf.get(lc(d.name)), ...(d.description ? { d: str(d.description) } : {}), ...(Object.keys(tg).length ? { tags: tg } : {}) }; });
    const props = { industry_alignment: src.industry_alignment, version: src.version, model_scope: req.data_model_scopes, core_business_processes: src.core_business_processes, organization_divisions: req.org_divisions || src.orgnaization_divisions, systems_of_record: src.operational_systems_of_records, governing_body: src.industry_governing_body, source: J.agent_version ? `Vibe Modelling Agent ${J.agent_version}` : '' };
    for (const [k, v] of Object.entries(props)) if (str(v).trim()) (M.props = M.props || {})[k] = str(v).trim();
    if (src.description) M.desc = str(src.description);
    const gl = jargons(src.common_business_jargons).slice(0, 500); if (gl.length) { M.glossary = gl.map(g => ({ id: Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 4), term: g.term, ...(g.abbr ? { abbr: g.abbr } : {}) })); report.glossary = gl.length; }
    report.termsFromColumns = GL.fromAttributes(M).length; // every term a column names is a glossary term too (a draft: the source gives no definition for it)
    // ---- metric views (Databricks), with the catalog they were written for
    let catalog = opts.catalog || '';
    for (const mv of objs(src.metric_views)) {
      try {
        const v = metricSql(str(mv.sql)); if (!v) { report.warnings.push(`Metric view ${mv.view_name}: no YAML body found; skipped.`); continue; }
        if (!catalog && v.catalog) catalog = v.catalog;
        (M.metrics = M.metrics || []).push({ id: Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 4), n: str(mv.view_name) || v.name, ...(v.schema ? { sc: v.schema } : {}), yaml: v.yaml, ...(mv.owner_domain ? { d: `Metrics for ${mv.owner_domain}.${mv.owner_product || ''}`.replace(/\.$/, '') } : {}) });
        report.metricViews++;
      } catch (e) { report.warnings.push(`Metric view ${mv.view_name}: ${e.message}; skipped.`); }
    }
    M.catalog = catalog || str(req.deployment_catalog) || slug(M.name);
    MD.addPhysical(M, 'Snowflake', { target: 'snowflake', catalog: M.catalog }); // the same logical model, written for Snowflake too: the first physical model is the Databricks one
    // ---- sub models: one per domain (laid out on its own), plus the master data overview; concepts join them below
    const byDomain = new Map(); M.e.forEach(e => { (byDomain.get(e.sc) || byDomain.set(e.sc, []).get(e.sc)).push(e); });
    // Layouts are worked out at the size the boxes are drawn with every attribute shown (the default), wide enough for the logical and the physical view.
    const DGx = DGP(), wAll = e => (DGx ? Math.max(...[false, true].map(phys => DGx.wOf({ M, phys, target: 'databricks', detail: 'all' }, e))) : 180);
    const conceptLayout = cons => { // concepts are small boxes: lay them out as such (two text rows each)
      const ids = new Set(cons.map(c => c.id)), shim = { e: cons.map(c => ({ id: c.id, n: c.n, a: [1, 2], x: 0, y: 0 })), r: (M.crels || []).filter(r => ids.has(r.a) && ids.has(r.b)).map(r => ({ id: r.id, p: r.a, c: r.b, card: r.card })), views: [] };
      RV.autoLayout(shim, e => (DGx ? DGx.cW(M.concepts.find(c => c.id === e.id)) : 170)); return new Map(shim.e.map(o => [o.id, { x: Math.round(o.x * 1.2), y: Math.round(o.y * 1.4) }]));
    };
    RV.arrangeDiagram(M, null, 'all', wAll);
    const place = (name, ents) => { if (!ents.length) return null; const dg = MD.createSubmodel(M, name, ents.map(e => e.id)); RV.arrangeDiagram(M, dg, 'all', wAll); return dg; };
    const domainName = new Map(domains.map(d => [schemaOf.get(lc(d.name)), d.name]));
    for (const [sc, ents] of byDomain) place(title(domainName.get(sc) || sc), ents);
    const masters = M.e.filter(e => /^master/i.test(e.kind || '')); if (masters.length > 1 && masters.length < M.e.length) place('Master data overview', masters);
    // ---- the conceptual level: a concept per entity (linked, sharing its name and description), in the same sub models, laid out as concepts
    MD.genConcepts(M);
    for (const [id, q] of conceptLayout(M.concepts)) { const c = M.concepts.find(x => x.id === id); c.x = q.x; c.y = q.y; }
    for (const dg of M.diagrams) { const cons = M.concepts.filter(c => dg.objs.some(o => o.id === c.id)), pos = conceptLayout(cons); for (const o of dg.objs) { const p = pos.get(o.id); if (p && M.concepts.some(c => c.id === o.id)) { o.x = p.x; o.y = p.y; } } }
    const err = MD.validate(M); if (err) throw new Error('The imported model is not valid: ' + err);
    return { model: M, report };
  }
  return { fromJson, jargons, title, metricSql };
})();
if (typeof module !== 'undefined') module.exports = MJ;
