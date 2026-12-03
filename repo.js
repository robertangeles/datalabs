// Git storage format (pure): a model <-> a folder of small canonical JSON files, so git's line-based diff and merge work on it.
//   model.json                 {format, v, name, target, naming}        (small)
//   entities/<id>.json         one entity (columns, indexes, descriptions) - NO coordinates
//   relationships/<id>.json    views/<id>.json   domains/<id>.json   glossary/<id>.json
//   subtypes/<id>.json   subtype clusters (a subtype link is a relationship with sc = the cluster id)   viewrels/<id>.json   view relationships
//   diagrams/<id>.json         {id, n, d?, par?, inh?, ha?, disp?, objs: {objectId: [x, y]}}        (subject areas; disp = the display options they were given)
//   concepts/<id>.json  crels/<id>.json   the conceptual level (a concept's coordinates are in layout/concepts.json)
//   layout/main.json           {objectId: [x, y]}                       (main diagram)
//   owned/<physical model id>/{model.json, layout.json, entities/<id>.json, relationships/<id>.json}   an INDEPENDENT physical model's own tables (model.js withOwned): the same split, model.json holding its order, counters and the rest
// Definitions and layout live in different files on purpose: moving a box must never conflict with someone editing its columns.
// Everything is written with sorted keys and 2-space indentation, entities/relationships/etc. in a canonical order, so a change to
// one object touches one file and a few lines. Column order is meaningful, so arrays keep their order.
const REPO = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { validate, pruneFlows, syncConcepts, migrateLineage, migratePlatforms };
  const FORMAT = 1;
  const DIRS = ['entities', 'relationships', 'subtypes', 'views', 'viewrels', 'domains', 'glossary', 'diagrams', 'systems', 'flows', 'concepts', 'crels', 'metrics', 'dfolders', 'defaults', 'rules', 'refvals', 'udts', 'atypes', 'atts', 'sectypes', 'secprops', 'nsts', 'dmrules', 'dflows', 'layout']; // the folders this format owns
  const OWNED_FILE = /^owned\/([\w-]{1,64})\/(model\.json|layout\.json|(entities|relationships)\/([\w-]{1,64})\.json)$/;
  // the model's own settings and counters, written to model.json and read back (one list for both). fkv: syncFks' naming-rules version; a model that lacks it has every foreign key column whose name differs from its key's re-read as a role name.
  const META_KEYS = ['name', 'target', 'platform', 'version', 'mapping', 'naming', 'lines', 'notation', 'typemap', 'catalog', 'schemas', 'desc', 'props', 'physical', 'pm', 'sfx', 'dn', 'udm', 'ql', 'gen', 'attach', 'bdo', 'draw', 'procs', 'dbusers', 'dbroles', 'opt', 'seq', 'nameHandling', 'ab', 'sv', 'subinh', 'lay', 'rpo', 'fonts', 'colors', 'cinh', 'dmp', 'au', 'co', 've', 'cy', 'cr', 'lp', 'pp', 'fkv'];
  const MANAGED = new Set(['model.json']), DICT_KINDS = ['dfolders', 'defaults', 'rules', 'refvals', 'udts', 'atypes', 'atts', 'sectypes', 'secprops', 'nsts']; // Data Dictionary objects (dictionary.js)
  const ID_FILE = /^(entities|relationships|subtypes|views|viewrels|domains|glossary|diagrams|systems|flows|concepts|crels|metrics|dfolders|defaults|rules|refvals|udts|atypes|atts|sectypes|secprops|nsts|dmrules|dflows)\/([\w-]{1,64})\.json$/;

  const sortKeys = v => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sortKeys(v[k])])) : v);
  const stable = v => JSON.stringify(sortKeys(v), null, 2) + '\n';
  const strip = (o, ...keys) => { const c = { ...o }; keys.forEach(k => delete c[k]); return c; };
  const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

  // Model -> Map(path -> text). Throws if the model is not valid (we never write a file we would refuse to read).
  function toFiles(M) {
    const err = MD.validate(M);
    if (err) throw new Error('Cannot write an invalid model: ' + err);
    const files = new Map();
    const meta = { format: FORMAT, v: M.v === undefined ? 2 : M.v };
    for (const k of META_KEYS) if (M[k] !== undefined) meta[k] = M[k];
    if (M.physical !== undefined) meta.physical = M.physical.map(p => strip(p, 'owned')); // an independent model's tables are files of their own
    files.set('model.json', stable(meta));
    for (const p of M.physical || []) if (p.owned) {
      const o = p.owned, dir = `owned/${p.id}/`, pos = {};
      files.set(dir + 'model.json', stable({ ...strip(o, 'entities', 'rels'), eo: o.entities.map(e => e.id), ro: o.rels.map(r => r.id) }));
      for (const e of o.entities) { pos[e.id] = [e.x, e.y]; files.set(`${dir}entities/${e.id}.json`, stable(strip(e, 'x', 'y'))); }
      for (const r of o.rels) files.set(`${dir}relationships/${r.id}.json`, stable(r));
      files.set(dir + 'layout.json', stable(pos));
    }
    const main = {};
    for (const e of M.e) { main[e.id] = [e.x, e.y]; files.set(`entities/${e.id}.json`, stable(strip(e, 'x', 'y'))); }
    for (const r of M.r) files.set(`relationships/${r.id}.json`, stable(r));
    for (const c of M.sc || []) files.set(`subtypes/${c.id}.json`, stable(c));
    for (const v of M.vr || []) files.set(`viewrels/${v.id}.json`, stable(v));
    for (const v of M.views || []) { main[v.id] = [v.x, v.y]; files.set(`views/${v.id}.json`, stable(strip(v, 'x', 'y'))); }
    for (const d of M.domains || []) files.set(`domains/${d.id}.json`, stable(d));
    for (const s of M.systems || []) files.set(`systems/${s.id}.json`, stable(s));
    for (const f of M.flows || []) files.set(`flows/${f.id}.json`, stable(f));
    for (const k of ['dmrules', 'dflows']) for (const o of M[k] || []) files.set(`${k}/${o.id}.json`, stable(o)); // data movement rules and data flows: one file each
    if ((M.concepts || []).length) {
      const cpos = {};
      for (const c of M.concepts) { cpos[c.id] = [c.x, c.y]; files.set(`concepts/${c.id}.json`, stable(strip(c, 'x', 'y'))); }
      files.set('layout/concepts.json', stable(cpos));
    }
    for (const r of M.crels || []) files.set(`crels/${r.id}.json`, stable(r));
    for (const v of M.metrics || []) files.set(`metrics/${v.id}.json`, stable(v));
    for (const k of DICT_KINDS) for (const o of M[k] || []) files.set(`${k}/${o.id}.json`, stable(o)); // one file per dictionary object, so two edits to different ones merge
    for (const g of M.glossary || []) files.set(`glossary/${g.id}.json`, stable(g));
    for (const d of M.diagrams || []) files.set(`diagrams/${d.id}.json`, stable({ id: d.id, n: d.n, ...(d.d ? { d: d.d } : {}), ...(d.par ? { par: d.par } : {}), ...(d.inh ? { inh: true } : {}), ...(d.ha ? { ha: d.ha } : {}), ...(d.disp ? { disp: d.disp } : {}), objs: Object.fromEntries(d.objs.map(o => [o.id, [o.x, o.y]])) }));
    files.set('layout/main.json', stable(main));
    return files;
  }

  // Map|object(path -> text) -> {model, warnings}. Unknown files are ignored (forward compatible); a file we cannot parse, a newer
  // format, or an inconsistent result is an error naming what is wrong, never a silently partial model.
  function fromFiles(input) {
    const files = input instanceof Map ? input : new Map(Object.entries(input)), warnings = [];
    const parse = (path, text) => { try { return JSON.parse(text); } catch (e) { throw new Error(`${path} is not valid JSON (${e.message})`); } };
    if (!files.has('model.json')) throw new Error('This folder has no model.json: it is not an Archos DataLabs repository.');
    const meta = parse('model.json', files.get('model.json'));
    if (!meta || typeof meta !== 'object' || !Number.isInteger(meta.format)) throw new Error('model.json has no format number.');
    if (meta.format > FORMAT) throw new Error(`This repository uses format ${meta.format}; this version of Archos DataLabs understands up to ${FORMAT}. Update the app.`);
    const kinds = { entities: [], relationships: [], subtypes: [], views: [], viewrels: [], domains: [], glossary: [], diagrams: [], systems: [], flows: [], dmrules: [], dflows: [], concepts: [], crels: [], metrics: [], ...Object.fromEntries(DICT_KINDS.map(k => [k, []])) };
    const ownedFiles = new Map(); // physical model id -> {model, layout, entities, relationships}
    for (const [path, text] of files) {
      const w = OWNED_FILE.exec(path);
      if (w) {
        const o = ownedFiles.get(w[1]) || ownedFiles.set(w[1], { entities: [], relationships: [] }).get(w[1]), obj = parse(path, text);
        if (w[3]) { if (!obj || typeof obj !== 'object' || obj.id !== w[4]) throw new Error(`${path}: the id inside the file does not match its name.`); o[w[3]].push(obj); } else o[w[2] === 'model.json' ? 'model' : 'layout'] = obj;
        continue;
      }
      const m = ID_FILE.exec(path);
      if (!m) continue;
      const obj = parse(path, text);
      if (!obj || typeof obj !== 'object' || obj.id !== m[2]) throw new Error(`${path}: the id inside the file does not match its name.`);
      kinds[m[1]].push(obj);
    }
    const layout = files.has('layout/main.json') ? parse('layout/main.json', files.get('layout/main.json')) : {};
    let missing = 0;
    const place = (o, i) => {
      const p = layout && layout[o.id];
      if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) { o.x = p[0]; o.y = p[1]; } else { o.x = 60 + 240 * (i % 4); o.y = 60 + 170 * Math.floor(i / 4); missing++; }
      return o;
    };
    const clay = files.has('layout/concepts.json') ? parse('layout/concepts.json', files.get('layout/concepts.json')) : {};
    const cplace = (c, i) => { const p = clay && clay[c.id]; if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) { c.x = p[0]; c.y = p[1]; } else { c.x = 80 + 240 * (i % 4); c.y = 60 + 150 * Math.floor(i / 4); missing++; } return c; };
    const byName = (a, b) => String(a.n).toLowerCase().localeCompare(String(b.n).toLowerCase()) || byId(a, b);
    const M = { v: meta.v === undefined ? 2 : meta.v };
    for (const k of META_KEYS) if (meta[k] !== undefined) M[k] = meta[k];
    M.e = kinds.entities.sort(byName).map(place);
    M.r = kinds.relationships.sort(byId);
    if (kinds.subtypes.length) M.sc = kinds.subtypes.sort(byId);
    if (kinds.viewrels.length) M.vr = kinds.viewrels.sort(byId);
    M.views = kinds.views.sort(byName).map((v, i) => place(v, M.e.length + i));
    if (kinds.domains.length) M.domains = kinds.domains.sort(byName);
    if (kinds.glossary.length) M.glossary = kinds.glossary.sort((a, b) => String(a.term).toLowerCase().localeCompare(String(b.term).toLowerCase()) || byId(a, b));
    if (kinds.diagrams.length) M.diagrams = kinds.diagrams.sort(byName).map(d => ({ id: d.id, n: d.n, ...(typeof d.d === 'string' ? { d: d.d } : {}), ...(typeof d.par === 'string' ? { par: d.par } : {}), ...(d.inh === true ? { inh: true } : {}), ...(d.ha && typeof d.ha === 'object' ? { ha: d.ha } : {}), ...(d.disp && typeof d.disp === 'object' ? { disp: d.disp } : {}), objs: Object.entries(d.objs || {}).filter(([, p]) => Array.isArray(p)).map(([id, p]) => ({ id, x: p[0], y: p[1] })).sort(byId) }));
    if (kinds.concepts.length) M.concepts = kinds.concepts.sort(byName).map(cplace);
    if (kinds.crels.length) M.crels = kinds.crels.sort(byId);
    if (kinds.metrics.length) M.metrics = kinds.metrics.sort(byName);
    for (const k of DICT_KINDS) if (kinds[k].length) M[k] = kinds[k].sort(byName);
    for (const [pid, o] of ownedFiles) { // an independent physical model: its lists in their saved order, positions from its layout file
      const p = (M.physical || []).find(x => x.id === pid);
      if (!p) { warnings.push(`The files of an independent physical model that this model does not list (${pid}) were ignored.`); continue; }
      if (!o.model || typeof o.model !== 'object') throw new Error(`owned/${pid}/model.json is missing.`);
      const { eo, ro, ...rest } = o.model, order = (list, ids) => (Array.isArray(ids) ? ids.map(i => list.find(x => x.id === i)).filter(Boolean) : list), lay = o.layout && typeof o.layout === 'object' ? o.layout : {};
      if (!Array.isArray(eo) || !Array.isArray(ro) || order(o.entities, eo).length !== eo.length || eo.length !== o.entities.length || order(o.relationships, ro).length !== ro.length || ro.length !== o.relationships.length) throw new Error(`owned/${pid}: its entity or relationship files do not match its list.`);
      p.owned = { ...rest, entities: order(o.entities, eo).map(e => { const q = lay[e.id]; return Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]) ? { ...e, x: q[0], y: q[1] } : e; }), rels: order(o.relationships, ro) };
    }
    MD.syncConcepts(M); // a link to something that is not there any more is dropped, not an error
    if (kinds.systems.length) M.systems = kinds.systems.sort(byName);
    if (kinds.flows.length) M.flows = kinds.flows.sort(byId);
    if (kinds.dmrules.length) M.dmrules = kinds.dmrules.sort(byName);
    if (kinds.dflows.length) M.dflows = kinds.dflows.sort(byName);
    warnings.push(...MD.migratePlatforms(M)); // a version past its vendor's end of life moves to the family's oldest remaining one, with a notice
    if (MD.migrateLineage) MD.migrateLineage(M); // models from before data movement properties: the sources their mappings use are registered
    const dropped = MD.pruneFlows(M); // a mapping whose end was deleted on the other side of a merge is dropped, not an error
    if (dropped) warnings.push(`${dropped} lineage mapping(s) pointed at something that no longer exists and were removed.`);
    if (M.flows && !M.flows.length) delete M.flows;
    if (missing) warnings.push(`${missing} object(s) had no saved position and were placed on a grid. Use Arrange.`);
    const err = MD.validate(M);
    if (err) throw new Error('The repository contents are inconsistent: ' + err);
    return { model: M, warnings };
  }

  // Which paths belong to the format (only these are ever written or deleted in a worktree).
  const isManaged = path => MANAGED.has(path) || ID_FILE.test(path) || OWNED_FILE.test(path) || path === 'layout/main.json' || path === 'layout/concepts.json';
  // 'entities/ab12.json' -> {kind:'entity', id:'ab12'}; used to name changed files in the UI.
  const KIND = { entities: 'entity', relationships: 'relationship', subtypes: 'subtype group', views: 'view', viewrels: 'view relationship', domains: 'domain', glossary: 'glossary term', diagrams: 'diagram', systems: 'lineage system', flows: 'lineage mapping', dmrules: 'transfer details rule', dflows: 'data flow', concepts: 'concept', crels: 'concept relationship', metrics: 'metric view', dfolders: 'domain folder', defaults: 'default', rules: 'rule', refvals: 'allowed value', udts: 'user datatype', atypes: 'custom property type', atts: 'custom property', sectypes: 'security type', secprops: 'security property', nsts: 'naming convention' };
  const describe = path => { if (OWNED_FILE.test(path)) return { kind: 'independent physical model' }; const m = ID_FILE.exec(path); return m ? { kind: KIND[m[1]], id: m[2] } : (path === 'layout/main.json' || path === 'layout/concepts.json') ? { kind: 'layout' } : path === 'model.json' ? { kind: 'model settings' } : { kind: 'other' }; };

  return { FORMAT, DIRS, toFiles, fromFiles, isManaged, describe, stable };
})();
if (typeof module !== 'undefined') module.exports = REPO;
