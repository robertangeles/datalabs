// @ts-check
// Generate Physical Model (pure): the engine behind the wizard in physical-wizard.js. It MATERIALIZES a new INDEPENDENT physical model (ddl.js materialize: its own tables with their own ids) from the
// logical model, applying the wizard's choices: which entities and views come over, the options of
// the Tables tab, the naming conventions (page 3), the global storage defaults (page 4) and the general options (page 5). The logical model is never changed: the choices are made on a COPY, and a new
// physical entry (with its owned lists) is added to the file's model only when the whole result passes the independent model's checks, so a throw leaves the model as it was.
// NOT built: the Dimensional type, 'Create as Tables with Exceptions', 'Create tables without relationship',
// the Business Data Object / Users / Roles tabs, Quick Launch, a naming-standards file ("Select External ..."), index naming options, Oracle datatype defaults and the other storage fields of page 4.
const PGEN = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { delEntity, delView, addPhysical, ensurePhysical, activatePhysical, rootOf, ownedProblem, CONTROL, uid };
  const DD = node ? require('./ddl.js') : { materialize, DIALECTS, PLATFORM, tname, cname, fkNameIn, physName };
  const NS = node ? require('./namingstd.js') : NSTD, PL = node ? require('./platforms.js') : PLAT; // PL: the platform families and versions (platforms.js)
  const clone = o => JSON.parse(JSON.stringify(o));
  const ENUMS = { type: ['relational'], extFk: ['delete', 'native'], tables: ['all'], subtypes: ['identifying', 'inheritance'], owner: ['retain', 'apply', 'none'], spaces: ['preserve', 'remove', 'underscore'], case: ['preserve', 'lower', 'upper'], invalid: ['preserve', 'underscore'], nm: ['associative'] };
  const BOOLS = ['validate', 'pkClustered', 'akIdx', 'ieIdx', 'fkIdx', 'submodels', 'textBlocks', 'shapes'];
  const STR = { name: 60, prefix: 60, suffix: 60, vprefix: 60, vsuffix: 60, ownerName: 128, nst: 64, tableSpace: 128, version: 80, mapping: 80 };
  // The wizard's defaults: name blank, Relational, Snowflake (the platform combo's first value), validate after generating, everything selected, no index options ticked, Delete Attributes,
  // Create All as Tables, Identifying Relationship, no naming change, Retain current owner names, Preserve spaces / case / invalid characters, no storage default, associative entity, no artifacts.
  const defaults = M => ({
    name: '', type: 'relational', platform: 'snowflake', version: '', mapping: '', validate: true, entities: M.e.map(e => e.id), views: (M.views || []).map(v => v.id),
    pkClustered: false, akIdx: false, ieIdx: false, fkIdx: false, extFk: 'delete', tables: 'all', subtypes: 'identifying',
    nst: '', prefix: '', suffix: '', vprefix: '', vsuffix: '', owner: 'retain', ownerName: '', spaces: 'preserve', case: 'preserve', invalid: 'preserve',
    tableSpace: '', nm: 'associative', submodels: false, textBlocks: false, shapes: false,
  });
  // Every option checked at the boundary: a wrong kind or an unknown value is refused, never repaired.
  function check(M, o) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('The wizard options are not an object.');
    const d = defaults(M), ents = new Set(M.e.map(e => e.id)), views = new Set((M.views || []).map(v => v.id)), bad = m => { throw new Error(m); };
    for (const k of Object.keys(o)) if (!Object.prototype.hasOwnProperty.call(d, k)) bad(`Unknown wizard option ${JSON.stringify(k.slice(0, 40))}.`);
    const v = { ...d, ...o };
    for (const k of BOOLS) if (typeof v[k] !== 'boolean') bad(`${k} must be true or false.`);
    for (const [k, l] of Object.entries(ENUMS)) if (!l.includes(v[k])) bad(`${k}: ${JSON.stringify(String(v[k]).slice(0, 40))} is not one of ${l.join(', ')}.`);
    for (const [k, max] of Object.entries(STR)) if (typeof v[k] !== 'string' || v[k].length > max || MD.CONTROL.test(v[k])) bad(`${k} must be text of at most ${max} characters without a line break.`);
    const fam = typeof v.platform === 'string' && PL.family(v.platform); // platform: the family's id (the SQL dialects keep their own names: postgres, oracle ...); version: one of its versions ('' = the family's default, recorded as no version); mapping: a version of the same family
    if (!fam || !fam.gen) bad(`${JSON.stringify(String(v.platform).slice(0, 40))} is ${fam ? 'not generated yet' + (fam.why ? ' (' + fam.why.replace(/^Not available: /, '').replace(/\.$/, '') + ')' : '') : 'not a database platform this app writes'}.`);
    if (v.version && !PL.version(fam, v.version)) bad(`${JSON.stringify(v.version.slice(0, 40))} is not a version of ${fam.name}.`);
    if (v.mapping && !(v.version && PL.version(fam, v.mapping))) bad(`${JSON.stringify(v.mapping.slice(0, 40))} is not a datatype mapping of ${fam.name}.`);
    if (!v.name.trim()) bad('Name the physical model.');
    for (const [k, set] of /** @type {[string, Set<string>][]} */ ([['entities', ents], ['views', views]])) if (!Array.isArray(v[k]) || v[k].length > 20000 || v[k].some(i => typeof i !== 'string' || !set.has(i))) bad(`${k}: an item is not in the logical model.`);
    if (v.subtypes === 'inheritance' && (fam.dialect !== 'postgres' || (fam.flags || {}).noInherit)) bad('Inheritance Relationship is for PostgreSQL only.');
    if (v.owner === 'apply' && !v.ownerName.trim()) bad('Type the owner name to apply.');
    if (v.nst && !(M.nsts || []).some(t => t.id === v.nst)) bad('That Naming Convention is not in this model.');
    if (v.tableSpace && !/^[\w$.-]+$/.test(v.tableSpace)) bad('A Table Space is letters, digits, _ $ . and - only.');
    return { ...v, name: v.name.trim(), ownerName: v.ownerName.trim() };
  }
  // The naming conventions of page 3's General Options, one name at a time. Whitespace is governed by the spaces option alone (the invalid-character option leaves it), and a prefix or suffix is
  // added to the finished name, case shift not applied to it.
  const convention = o => s => {
    s = o.spaces === 'remove' ? s.replace(/\s+/g, '') : o.spaces === 'underscore' ? s.replace(/\s/g, '_') : s;
    if (o.invalid === 'underscore') s = s.replace(/[^\w$#\s]/g, '_');
    return o.case === 'lower' ? s.toLowerCase() : o.case === 'upper' ? s.toUpperCase() : s;
  };
  const noDraw = (x, o) => (x.k === 'text' || x.k === 'title' ? o.textBlocks : x.k === 'shape' || x.k === 'line' ? o.shapes : false); // (user and role shapes name security objects, which the wizard does not bring over)
  // Generate. M: the file's model (a working model is written back first). Returns {entry}; throws, changing nothing, when the choices or the result are not valid.
  function generate(M, opts) {
    const root = MD.rootOf(M), o = check(root, opts), C = clone(root);
    // ---- page 2: the objects that come over (the choices are made on the copy; the logical model keeps everything)
    for (const e of [...C.e]) if (!o.entities.includes(e.id)) MD.delEntity(C, e.id, { native: o.extFk === 'native' }); // Make Native: a child keeps the columns its deleted parent gave it as ordinary columns
    for (const v of [...(C.views || [])]) if (!o.views.includes(v.id)) MD.delView(C, v.id);
    if (!o.submodels) delete C.diagrams;
    if (C.draw) { // text blocks and shapes come over only when ticked; a line only with both of its ends
      C.draw = C.draw.filter(x => x.k !== 'line' && noDraw(x, o) && (o.submodels || !x.dg));
      const ends = new Set([...C.e.map(e => e.id), ...(C.views || []).map(v => v.id), ...C.draw.map(x => x.id)]);
      C.draw.push(...root.draw.filter(x => x.k === 'line' && o.shapes && (o.submodels || !x.dg) && ends.has(x.a) && ends.has(x.b)).map(clone));
      if (!C.draw.length) delete C.draw;
    }
    const fam = PL.family(o.platform), entry = MD.addPhysical(C, o.name, { target: fam.dialect, ...(o.version ? { platform: o.platform, version: o.version, ...(o.mapping && o.mapping !== o.version ? { mapping: o.mapping } : {}) } : {}) });
    if ((C.physical || []).some(p => p !== entry && p.n.toLowerCase() === o.name.toLowerCase())) throw new Error(`There is already a physical model named ${o.name}.`);
    for (const k of ['catalog', 'sfx', 'typemap', 'gen', 'subinh', ...(o.version ? [] : ['platform', 'version', 'mapping'])]) delete entry[k]; // a new model starts from the platform's own defaults, not from the model it was generated beside
    const gen = {}; for (const k of ['pkClustered', 'akIdx', 'ieIdx', 'fkIdx']) if (o[k]) gen[k] = true; if (Object.keys(gen).length) entry.gen = gen;
    if (o.subtypes === 'inheritance') entry.subinh = true;
    const nh = {}; for (const [k, key] of [['spaces', 'sp'], ['case', 'cs'], ['invalid', 'iv']]) if (o[k] !== 'preserve') nh[key] = o[k]; // Model Properties > Name Handling shows what the wizard applied (read-only)
    if (Object.keys(nh).length) entry.pp = { nh };
    DD.materialize(C, entry.id); // the junction table of a non-specific relationship (Create associative entity), numbers, constraint names and ids are made here
    const own = entry.owned, Y = { ...C, e: own.entities };
    for (const r of own.rels) for (const k of ['po', 'dng', 'nck', 'nfr', 'dis', 'dfr', 'idf', 'nvl']) delete r[k]; for (const e of own.entities) delete e.po; // a new physical model starts with every relationship flag off and no table Physical Only; nothing is carried from the logical side
    // ---- page 3: naming conventions (a Naming Standards Template first, then the conventions, the prefix / suffix and the owner)
    const was = new Map(own.entities.map(e => [e.id, DD.tname(e)]));
    if (o.nst) NS.run(Y, NS.plan(Y, { tpl: o.nst }));
    const conv = convention(o), frozen = x => !!x.frz;
    for (const e of own.entities) {
      if (!frozen(e)) { const n = o.prefix + conv(DD.tname(e)) + o.suffix; if (n !== DD.tname(e)) e.pn = n; }
      for (const a of e.a) if (!frozen(a)) { const cur = DD.cname(a), n = conv(cur); if (n !== cur) a.pn = n; }
      if (o.owner === 'apply') e.sc = o.ownerName; else if (o.owner === 'none') delete e.sc;
      if (o.tableSpace) e.st = { ...(e.st || {}), ts: o.tableSpace };
    }
    for (const v of own.views || []) { const n = o.vprefix + conv(v.pn || DD.physName(v.n)) + o.vsuffix; if (n !== (v.pn || DD.physName(v.n))) v.pn = n; if (o.owner === 'apply') v.sc = o.ownerName; else if (o.owner === 'none') delete v.sc; }
    const byId = new Map(own.entities.map(e => [e.id, e]));
    for (const r of own.rels) { // an automatic foreign key name follows its parent's new table name (the Ref prefix and the number stay), a typed one is left
      const pe = byId.get(r.p); if (!pe || !r.cname || r.cname !== DD.fkNameIn(entry, { ...r, cname: '' }, was.get(r.p))) continue;
      r.cname = DD.fkNameIn(entry, { ...r, cname: '' }, DD.tname(pe));
    }
    const bad = MD.ownedProblem(C, entry.id); if (bad) throw new Error('Cannot generate the physical model: ' + bad);
    // ---- the model joins the file: the first physical model of a file that lists none is recorded first, the new one becomes the active model
    MD.ensurePhysical(root);
    const made = clone(entry); root.physical.push(made); MD.activatePhysical(root, made.id);
    return { entry: made };
  }
  return { defaults, check, generate, convention, ENUMS };
})();
if (typeof module !== 'undefined') module.exports = PGEN;
