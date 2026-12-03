// Data Dictionary objects (pure), as the explorer's Dictionary tab has them.
// Kinds: domain (+ folders), default, rule, refval (reference value), udt (user datatype), atype + att (attachment type and attachment), sectype + secprop
// (data security type and property), nst (naming standards template; namingstd.js). Dictionary objects have NO default name: add() refuses an empty one.
// A binding lives on the BOUND object (a.df a.ru a.rv a.udt a.dom, x.ab, x.sv, x.nt), never on the dictionary object; "Binding Information" is a projection of those fields.
//   add(M, kind, o) edit(M, kind, id, patch) del(M, kind, id)         create, change, delete (deleting unbinds; a domain's/UDT's columns keep their values)
//   bindingsOf(M, kind, id) setBound(M, kind, id, cls, objId, on)       who is bound / bind or unbind one object
//   colFacts(M, a) ddlFacts(M, a, colName)                              the default / rule / reference value a column ends up with, and what the DDL writes
const DDO = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { uid, domainOf, udtOf, delDomain, delDomainFolder, propSets }, D = { physName: s => (node ? require('./ddl.js').physName : physName)(s) }; // (ddl.js loads after this file in the page: looked up when called)
  const KIND = {
    folder: { list: 'dfolders', label: 'Domain Folder' }, domain: { list: 'domains', label: 'Domain' }, default: { list: 'defaults', label: 'Default Value' }, rule: { list: 'rules', label: 'Validation Rule' },
    refval: { list: 'refvals', label: 'Allowed Value' }, udt: { list: 'udts', label: 'User Datatype' }, atype: { list: 'atypes', label: 'Custom Property Type' }, att: { list: 'atts', label: 'Custom Property' },
    sectype: { list: 'sectypes', label: 'Security Type' }, secprop: { list: 'secprops', label: 'Security Property' }, nst: { list: 'nsts', label: 'Naming Convention' },
  };
  // The tree under "Main", in its order. Reusable Procedural Logic and Libraries are listed but have no objects here (our procedures live under Database > Procedures & Triggers).
  const NODES = [['attachments', 'Custom Properties'], ['security', 'Security Classification Information'], ['defaults', 'Default Values'], ['rules', 'Validation Rules'], ['refvals', 'Allowed Values'], ['nsts', 'Naming Conventions'], ['udts', 'User Datatypes'], ['domains', 'Domains'], ['logic', 'Reusable Procedural Logic']];
  const ATT_KINDS = [['bool', 'Boolean'], ['date', 'Date'], ['file', 'External File Path'], ['num', 'Numeric'], ['text', 'Text'], ['list', 'Text List'], ['time', 'Time']]; // the Value tab's list, Text is the default
  const USAGE = ['Diagram', 'Model', 'SubModel', 'Entity / Table', 'Attribute / Column', 'View', 'Relationship', 'Index', 'Subtype Group', 'Storage Objects', 'Trigger', 'Procedure / Function', 'Package / Object Type', 'Validation Rule', 'Default Value', 'UserDatatype', 'Domain', 'Allowed Value', 'Templated Procedure', 'User', 'Role/Schema', 'Naming Convention', 'Shape', 'Line', 'User Defined Mappings', 'Transformation', 'Entity Group', 'Cross-Model Links']; // all ticked by default
  const USAGE_CLASS = { Diagram: 'model', Model: 'model', SubModel: 'submodel', 'Entity / Table': 'entity', 'Attribute / Column': 'attr', View: 'view', Relationship: 'rel', 'Validation Rule': 'rule', 'Default Value': 'default', UserDatatype: 'udt', Domain: 'domain', 'Allowed Value': 'refval', 'Naming Convention': 'nst', 'Entity Group': 'bdo' }; // the classes our model has objects for
  const CLASS_LABEL = { attr: 'Attribute', entity: 'Entity', model: 'Model', submodel: 'Submodel', view: 'View', bdo: 'Entity Group', rel: 'Relationship', domain: 'Domain', udt: 'User Datatype', rule: 'Validation Rule', default: 'Default Value', refval: 'Allowed Value', nst: 'Naming Convention' };
  // Object Class List of Binding Information per dictionary kind; the Naming Standards Template list: domain, entity/table, attribute/column.
  const CLASSES = { default: ['attr', 'domain', 'udt'], rule: ['attr', 'domain', 'udt'], refval: ['attr', 'domain'], udt: ['attr', 'domain'], domain: ['attr'], secprop: ['attr', 'bdo', 'entity', 'model', 'submodel', 'view'], nst: ['attr', 'domain', 'entity'] };
  const FIELD = { default: 'df', rule: 'ru', refval: 'rv', udt: 'udt', nst: 'nt' };
  const SEC_DEFAULTS = [ // "Generate Default Security Information"
    { n: 'Compliance', props: [{ n: 'Compliance Mapping', vals: ['Internal Corporate Policy', 'HIPAA', 'Sarbanes-Oxley', 'FISMA', 'PCI', 'DSS', 'GLBA', 'ISO17799', 'EU Data Privacy', 'Basel II', 'GDPR', 'PII', 'SPII', 'CCPA', 'FERPA', 'None'], def: 'None',
      d: 'The compliance mapping security property allow objects to be associated with an internal policy or standard that is dictating a given "Security Impact" and/or "Privacy Classification".' }] },
    { n: 'Security Classification', props: [
      { n: 'Privacy Level', vals: ['NA', 'Internal Use Only', 'Regulated Customer Info', 'Highly Confidential'], def: 'NA', d: 'This privacy level property specified the level of privacy for a given piece of information in a model, submodel, table or column.' },
      { n: 'Security Impact', vals: ['None', 'Low', 'Moderate', 'High'], def: 'None', d: 'The security impact of a given piece of information.' }] }];

  const list = (M, kind) => M[KIND[kind].list] || [];
  const find = (M, kind, id) => (id ? list(M, kind).find(o => o.id === id) : undefined);
  const nameProblem = (kind, o) => { const need = kind === 'domain' ? ['n', 'an', 'cn'] : ['n']; const miss = need.find(k => !String(o[k] || '').trim()); return miss ? `${KIND[kind].label}: ${{ n: 'the name', an: 'the Attribute Name', cn: 'the Column Name' }[miss]} is required.` : null; };

  // A domain whose name equals another's, ignoring case and across folders, is rejected: "Error: Duplicate Name". // the other kinds follow the same rule.
  const duplicate = (M, kind, o) => list(M, kind).some(x => x.id !== o.id && String(x.n).trim().toLowerCase() === String(o.n).trim().toLowerCase());
  // Create a dictionary object. No default name: an empty name is an error (OK stays greyed). Returns the object.
  function add(M, kind, o) {
    const p = nameProblem(kind, o); if (p) throw new Error(p);
    if (duplicate(M, kind, o)) throw new Error('Duplicate Name');
    const k = KIND[kind], obj = { ...o, id: MD.uid() }; for (const f of ['n', 'an', 'cn']) if (typeof obj[f] === 'string') obj[f] = obj[f].trim();
    if (kind === 'domain') { obj.t = obj.t || 'CHAR(10)'; obj.rp = obj.rp !== false; if (obj.rp) delete obj.rp; else obj.rp = false; } // Receive Parent Modifications is ticked by default
    if (kind === 'udt' && obj.nn === undefined) obj.nn = true; // Allow Nulls? defaults to No
    if (kind === 'atype' && !obj.use) obj.use = [...USAGE];
    if ((kind === 'att' || kind === 'secprop') && !obj.vt) obj.vt = 'text';
    if (kind === 'refval' && !obj.k) obj.k = 'range';
    (M[k.list] = M[k.list] || []).push(obj); return obj;
  }
  function edit(M, kind, id, patch) {
    const o = find(M, kind, id); if (!o) throw new Error('No such object.');
    const p = nameProblem(kind, { ...o, ...patch }); if (p) throw new Error(p);
    if (patch.n !== undefined && duplicate(M, kind, { ...o, ...patch })) throw new Error('Duplicate Name');
    for (const [k, v] of Object.entries(patch)) if (v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length && k !== 'use')) delete o[k]; else o[k] = typeof v === 'string' && ['n', 'an', 'cn'].includes(k) ? v.trim() : v;
    if (kind === 'udt') syncUdtDomains(M, o);
    return o;
  }
  // Everything bound by one dictionary object, as [{cls, id, label}] (View Bindings / Binding Information, "Show only currently bound objects").
  const holders = (M, cls) => ({
    attr: () => M.e.flatMap(e => e.a.map(a => ({ id: a.id, label: `${e.n}.${a.n}`, o: a }))), entity: () => M.e.map(e => ({ id: e.id, label: e.n, o: e })), view: () => (M.views || []).map(v => ({ id: v.id, label: v.n, o: v })),
    submodel: () => (M.diagrams || []).map(d => ({ id: d.id, label: d.n, o: d })), model: () => [{ id: 'model', label: M.name || 'Model', o: M }], bdo: () => (M.bdo || []).map(b => ({ id: b.id, label: b.n, o: b })),
    rel: () => M.r.map(r => ({ id: r.id, label: `${(M.e.find(e => e.id === r.p) || {}).n} - ${(M.e.find(e => e.id === r.c) || {}).n}`, o: r })), domain: () => (M.domains || []).map(d => ({ id: d.id, label: d.n, o: d })),
    udt: () => (M.udts || []).map(u => ({ id: u.id, label: u.n, o: u })), rule: () => (M.rules || []).map(u => ({ id: u.id, label: u.n, o: u })), default: () => (M.defaults || []).map(u => ({ id: u.id, label: u.n, o: u })),
    refval: () => (M.refvals || []).map(u => ({ id: u.id, label: u.n, o: u })), nst: () => (M.nsts || []).map(u => ({ id: u.id, label: u.n, o: u })),
  }[cls] || (() => []))();
  const arrayField = kind => (kind === 'att' ? 'ab' : kind === 'secprop' ? 'sv' : null);
  const isBound = (x, kind, id) => (arrayField(kind) ? (x[arrayField(kind)] || []).some(i => i.id === id) : kind === 'domain' ? x.dom === id : x[FIELD[kind]] === id);
  // The classes of objects a dictionary object may be bound to. An attachment: those its type's Usage allows.
  function classesOf(M, kind, id) {
    if (kind === 'att') { const a = find(M, 'att', id), t = a && find(M, 'atype', a.ty); return [...new Set(((t && t.use) || []).map(u => USAGE_CLASS[u]).filter(Boolean))]; }
    return CLASSES[kind] || [];
  }
  function bindingsOf(M, kind, id) {
    const out = [];
    for (const cls of classesOf(M, kind, id)) for (const h of holders(M, cls)) if (isBound(h.o, kind, id)) out.push({ cls, id: h.id, label: h.label });
    return out;
  }
  // The objects of one class, each marked bound or not (the right-hand tree of Binding Information).
  const holdersOf = (M, kind, id, cls) => holders(M, cls).map(h => ({ id: h.id, label: h.label, bound: isBound(h.o, kind, id) }));
  function setBound(M, kind, id, cls, objId, on) {
    const h = holders(M, cls).find(x => x.id === objId); if (!h) throw new Error('No such object.');
    if (!classesOf(M, kind, id).includes(cls)) throw new Error(`${CLASS_LABEL[cls] || cls} objects cannot be bound to this.`);
    const x = h.o, af = arrayField(kind);
    if (af) { const l = x[af] || []; if (on && !l.some(i => i.id === id)) x[af] = [...l, { id }]; else if (!on) { x[af] = l.filter(i => i.id !== id); if (!x[af].length) delete x[af]; } }
    else if (kind === 'domain') { if (on) x.dom = id; else if (x.dom === id) unbindDomain(M, x); }
    else if (on) { x[FIELD[kind]] = id; if (kind === 'udt' && cls === 'domain') syncUdtDomains(M, find(M, 'udt', id)); } else if (x[FIELD[kind]] === id) { if (kind === 'udt') freezeUdt(M, x); delete x[FIELD[kind]]; }
  }
  const unbindDomain = (M, a) => { const dm = MD.domainOf(M, a); if (dm) { a.t = dm.t; if (dm.pt) a.pt = { ...dm.pt }; } delete a.dom; if (a.ov) { delete a.ov.dt; if (!Object.keys(a.ov).length) delete a.ov; } };
  const freezeUdt = (M, x) => { const u = find(M, 'udt', x.udt); if (u) { x.t = u.t; if (u.nn && !x.pk) x.nn = true; } };
  const syncUdtDomains = (M, u) => { for (const d of M.domains || []) if (d.udt === u.id) { d.t = u.t; if (u.nn) d.nn = true; } };

  // Delete a dictionary object. Columns keep the values it supplied; only the link goes.
  function del(M, kind, id) {
    const k = KIND[kind];
    if (kind === 'domain') return MD.delDomain(M, id);
    if (kind === 'folder') return MD.delDomainFolder(M, id);
    if (kind === 'atype') for (const a of list(M, 'att').filter(a => a.ty === id)) del(M, 'att', a.id);
    if (kind === 'sectype') for (const a of list(M, 'secprop').filter(a => a.ty === id)) del(M, 'secprop', a.id);
    if (kind === 'udt') for (const x of [...M.e.flatMap(e => e.a), ...(M.domains || [])]) if (x.udt === id) { freezeUdt(M, x); delete x.udt; }
    for (const cls of ['attr', 'entity', 'view', 'submodel', 'model', 'bdo', 'rel', 'domain', 'udt']) for (const h of [...holders(M, cls), ...(cls === 'model' ? MD.propSets(M).map(o => ({ o })) : [])]) { // (the Model Properties objects hold bindings too)
      const x = h.o, af = arrayField(kind);
      if (af && x[af]) { x[af] = x[af].filter(i => i.id !== id); if (!x[af].length) delete x[af]; } else if (FIELD[kind] && x[FIELD[kind]] === id) delete x[FIELD[kind]];
    }
    if (kind === 'default' || kind === 'rule') for (const u of M.udts || []) if (u[FIELD[kind]] === id) delete u[FIELD[kind]];
    M[k.list] = list(M, kind).filter(o => o.id !== id); if (!M[k.list].length) delete M[k.list];
  }
  // Copy / Paste Dictionary Object(s) (a domain with a child pasted on a folder lands inside it as D1_1 with the child copied under it as D2_1; a domain pasted on a domain becomes its child;
  // a security type pasted on its folder becomes the sibling ST1_1). Every copy is named <name>_<n>, n the first free number, ignoring case. The tree node a kind is pasted on, and where it goes:
  // the other kinds paste on their own folder or on an object of the same kind (a property or attachment on its type or a sibling), and what a pasted folder, attachment type or security type
  // brings along (its folders / domains, attachments, properties) is the subtree the domain case suggests.
  const PASTE_NODE = { domain: 'domains', folder: 'domains', default: 'defaults', rule: 'rules', refval: 'refvals', nst: 'nsts', udt: 'udts', atype: 'attachments', sectype: 'security' };
  const PARENT = { att: 'atype', secprop: 'sectype' };
  // Where a copy of `clip` ({kind, id}) goes when pasted on the tree node tk ('node' = a folder node, id its key; otherwise the object's kind and id): a placement {fo?, par?, ty?} or null.
  function pasteTarget(M, clip, tk, tid) {
    const src = clip && find(M, clip.kind, clip.id); if (!src) return null; const k = clip.kind, t = tk === 'node' ? null : find(M, tk, tid);
    if (tk === 'node') return PASTE_NODE[k] === tid ? {} : null;
    if (!t) return null;
    if (k === 'domain') return tk === 'folder' ? { fo: t.id } : tk === 'domain' ? { par: t.id, ...(t.fo ? { fo: t.fo } : {}) } : null;
    if (k === 'folder') return tk === 'folder' ? { par: t.id } : null;
    if (PARENT[k]) return tk === PARENT[k] ? { ty: t.id } : tk === k ? { ty: t.ty } : null;
    return tk === k ? {} : null;
  }
  const uniqueName = (M, kind, n) => { let i = 1; while (list(M, kind).some(x => String(x.n).toLowerCase() === `${n}_${i}`.toLowerCase())) i++; return `${n}_${i}`; };
  function paste(M, clip, tk, tid) {
    const place = pasteTarget(M, clip, tk, tid); if (!place) throw new Error('Nothing to paste here.');
    // keep: a property inside a pasted type keeps its name (as on a Security Type)
    const put = (kind, src, over) => { const c = JSON.parse(JSON.stringify(src)); for (const f of ['fo', 'par', 'ty']) delete c[f]; Object.assign(c, over, { id: MD.uid(), n: over && over.keep ? src.n : uniqueName(M, kind, src.n) }); delete c.keep; (M[KIND[kind].list] = M[KIND[kind].list] || []).push(c); return c; };
    const kids = (kind, f, id) => list(M, kind).filter(x => x[f] === id);
    // the subtree is read in full before anything is added (a domain pasted on itself, or under its own child, copies only what was there)
    const tree = (kind, src) => ({ kind, src, sub: kind === 'domain' ? kids('domain', 'par', src.id).map(d => tree('domain', d)) : kind === 'folder' ? [...kids('folder', 'par', src.id).map(f => tree('folder', f)), ...kids('domain', 'fo', src.id).filter(d => !d.par).map(d => tree('domain', d))]
      : kind === 'atype' ? kids('att', 'ty', src.id).map(x => tree('att', x)) : kind === 'sectype' ? kids('secprop', 'ty', src.id).map(x => tree('secprop', x)) : [] });
    const build = (t, over) => { const c = put(t.kind, t.src, over); for (const x of t.sub) build(x, x.kind === 'domain' ? (t.kind === 'domain' ? { par: c.id, ...(c.fo ? { fo: c.fo } : {}) } : { fo: c.id }) : x.kind === 'folder' ? { par: c.id } : { ty: c.id, keep: true }); return c; };
    const root = build(tree(clip.kind, find(M, clip.kind, clip.id)), place);
    return root;
  }
  // A subdomain's folder: dragged onto a folder; its parent: dragged onto another domain. A domain cannot become its own ancestor.
  function moveDomain(M, id, { fo, par }) {
    const d = find(M, 'domain', id); if (!d) throw new Error('No such domain.');
    if (par) for (let p = find(M, 'domain', par); p; p = find(M, 'domain', p.par)) if (p.id === id) throw new Error('A domain cannot be moved under itself.');
    if (par !== undefined) { if (par) d.par = par; else delete d.par; } if (fo !== undefined) { if (fo) d.fo = fo; else delete d.fo; }
  }
  // A child with "Receive Parent Modifications" takes the parent's datatype / default / rule when they change, but only the properties it has not changed itself (child width 5 stays 5 when
  // the parent goes to 30; a child that never changed it follows); its reference values, naming template, attachment and bindings are its own. `was` is the parent as it was before
  // the edit: a child property still equal to it is "unchanged" (a copy of the old value, not a per-property flag).
  const SYNC_KEYS = ['t', 'pt', 'nn', 'def', 'df', 'ru', 'rt', 'idn'], same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  function syncSubdomains(M, id, was) {
    const p = find(M, 'domain', id); if (!p) return; was = was || {};
    for (const c of (M.domains || []).filter(d => d.par === id && d.rp !== false)) {
      const cw = JSON.parse(JSON.stringify(c));
      for (const k of SYNC_KEYS) if (same(c[k], was[k])) { if (p[k] === undefined) delete c[k]; else c[k] = JSON.parse(JSON.stringify(p[k])); }
      syncSubdomains(M, c.id, cw);
    }
  }
  // Override Controls "Disallow": the property can no longer be overridden, and every override on a bound column is removed (help [DOM]).
  function applyOverrideControls(M, id) {
    const d = find(M, 'domain', id), oc = (d && d.oc) || {};
    for (const a of M.e.flatMap(e => e.a)) if (a.dom === id) {
      if (oc.dt === 'disallow' && a.ov) { delete a.ov.dt; if (!Object.keys(a.ov).length) delete a.ov; }
      if (oc.def === 'disallow') { delete a.def; delete a.df; } if (oc.rule === 'disallow') { delete a.rt; delete a.ru; }
    }
  }
  // "Apply nullability to all bound columns": the domain's / UDT's Allow Nulls becomes each bound column's own setting.
  function applyNullability(M, kind, id) {
    const o = find(M, kind, id); if (!o) return 0; let n = 0;
    for (const a of M.e.flatMap(e => e.a)) if (!a.pk && (kind === 'domain' ? a.dom === id : a.udt === id)) { if (o.nn) a.nn = true; else delete a.nn; n++; }
    return n;
  }

  // What a column ends up with. Own values win (a column that has its own default is "overriding"), then the column's bound default/rule, then its domain's, then its user datatype's.
  const text = (M, kind, id) => (find(M, kind, id) || {}).x;
  function colFacts(M, a) {
    const dm = MD.domainOf(M, a), ud = MD.udtOf(M, a) || (dm && find(M, 'udt', dm.udt));
    const src = [[a, 'own'], [dm, 'domain'], [ud, 'udt']].filter(([o]) => o);
    const out = {};
    for (const [o, from] of src) {
      if (out.def === undefined) { const v = o.def || text(M, 'default', o.df); if (v) { out.def = v; out.defFrom = from; if (o.df && !o.def) out.defBinding = o.df; } }
      if (out.rule === undefined) { const v = o.rt || text(M, 'rule', o.ru); if (v) { out.rule = v; out.ruleFrom = from; if (o.ru && !o.rt) out.ruleBinding = o.ru; } }
      if (out.rv === undefined && o.rv) { out.rv = o.rv; out.rvFrom = from; }
    }
    return out;
  }
  // How a domain's name is shown in the Entity Editor's Domain column and the attribute editor's Domain Name list (Options > Data Dictionary > Show data dictionary name):
  // <dictionary_name>.<object_name> for fmt 'dn', else <object_name>.<dictionary_name>. The dictionary tree and the domain editor keep the plain name.
  const DICT_NAME = 'Main';
  // The line above a comment (Alt+C): `<DOMAIN>\<user>  MM/DD/YYYY HH:MM:SS`, two spaces between, 24-hour local time. A comment saved before the stamp shows what it has.
  const p2 = n => String(n).padStart(2, '0');
  const stamp = c => { const t = c.d && new Date(c.d), w = t && !Number.isNaN(t.getTime()) ? `${p2(t.getMonth() + 1)}/${p2(t.getDate())}/${t.getFullYear()} ${p2(t.getHours())}:${p2(t.getMinutes())}:${p2(t.getSeconds())}` : ''; return [c.u, w].filter(Boolean).join('  '); };
  const shown = (name, v) => (v && v['dd.show'] ? (v['dd.fmt'] === 'dn' ? `${DICT_NAME}.${name}` : `${name}.${DICT_NAME}`) : name);
  const ruleSql = (rule, colName) => String(rule).replace(/@var/g, colName);
  // The default and the CHECK the DDL writes for a column (inline DEFAULT <text>, inline unnamed CHECK with @var replaced by the column name; reference values write nothing).
  // SQL Server: a bound default / rule is written as an object bound with sp_bindefault / sp_bindrule when the option says so (`bind`, and the object goes in `used`), or not at all
  // when Generate Defaults / Generate Rules is off. A column's own text (and every other platform) is always inline.
  function ddlFacts(M, a, d, gen = {}, used) {
    const f = colFacts(M, a), out = {};
    for (const [k, kind, text, bound, on, mode] of [['def', 'default', f.def, f.defBinding, gen.defaults !== false, gen.defMode], ['check', 'rule', f.rule, f.ruleBinding, gen.rules !== false, gen.ruleMode]]) {
      if (!text) continue;
      if (d === 'sqlserver' && bound) {
        if (!on) continue;
        const o = mode === 'bind' && find(M, kind, bound); if (o) { out.bind = [...(out.bind || []), { kind, name: o.n }]; if (used) used[kind].set(o.id, o); continue; }
      }
      out[k] = text;
    }
    return out;
  }

  // "Generate Default Security Information": adds what is missing (matched by name), keeps what a person already edited.
  function genSecurity(M) {
    let n = 0;
    for (const t of SEC_DEFAULTS) {
      const ty = list(M, 'sectype').find(x => x.n === t.n) || (n++, add(M, 'sectype', { n: t.n }));
      for (const p of t.props) if (!list(M, 'secprop').some(x => x.ty === ty.id && x.n === p.n)) { add(M, 'secprop', { ty: ty.id, n: p.n, d: p.d, vt: 'list', opts: [...p.vals], def: p.def }); n++; }
    }
    return n;
  }
  // The value an attachment / security property has on an object: its own, else the property's default (security: the list's default item; attachment: its own Value).
  function valueOf(M, kind, item) {
    const o = find(M, kind, item.id); if (!o) return '';
    return item.v !== undefined ? item.v : kind === 'secprop' ? (o.def !== undefined ? o.def : o.vt === 'list' ? (o.opts || [])[0] || '' : o.v || '') : o.v !== undefined ? o.v : o.vt === 'list' ? (o.def !== undefined ? o.def : (o.opts || [])[0] || '') : '';
  }
  // Name Synchronization (Override Controls, Partial Sync by default; editing the domain's Attribute Name renamed the bound attribute): after a domain's Attribute Name / Column Name changed
  // from `was` {an, cn}, the bound attributes whose name (column name) was the domain's follow it. Never Sync (oc.an / oc.cn) leaves them. The column name is the typed one or, when none was typed, the
  // name derived from the attribute.
  function followNames(M, id, was) {
    const d = find(M, 'domain', id), oc = (d && d.oc) || {}; if (!d) return;
    for (const a of M.e.flatMap(e => e.a)) if (a.dom === id) {
      const oldPhys = a.pn !== undefined ? a.pn : D.physName(a.n);
      if (was.an !== d.an && oc.an !== 'never' && a.n === was.an) a.n = d.an;
      if (oc.cn !== 'never' && oldPhys === was.cn) { if (d.cn === D.physName(a.n)) delete a.pn; else a.pn = d.cn; }
    }
  }
  function renameDomainNames(M, id, patch) { const d = find(M, 'domain', id), was = { an: d.an, cn: d.cn }; edit(M, 'domain', id, patch); followNames(M, id, was); }
  // Drag a domain onto an entity: the entity gets a new non-key attribute named from the domain's Attribute Name and bound to the domain. A name the entity already
  // has becomes <name>_<n> and then keeps no typed Column Name; whether a drop on the key area makes a primary key and the attribute being opened in an inline box are not built.
  function attrFromDomain(M, entityId, domainId, migrate = false) {
    const e = M.e.find(x => x.id === entityId), d = find(M, 'domain', domainId); if (!e || !d) throw new Error('No such entity or domain.');
    const used = new Set(e.a.map(a => a.n.toLowerCase())); let n = d.an, i = 0; while (used.has(n.toLowerCase())) n = `${d.an}_${++i}`;
    const a = { id: MD.uid(), n, pk: false, dom: d.id }; if (n === d.an && d.cn !== D.physName(n)) a.pn = d.cn; if (migrate && Array.isArray(d.ab) && d.ab.length) a.ab = JSON.parse(JSON.stringify(d.ab)); e.a.push(a); return a; // migrate: the domain's custom property bindings go onto the new attribute (Options > Data Dictionary)
  }

  // Import Data Dictionary (Exchange > Import/Export): the dictionary objects of another model are added to this one. An object whose name is already used (same kind, any case) follows the
  // chosen rule: 'rename' adds it as <name>_<n>, n the first free number (Dom1_1, then Dom1_2; a domain's Column Name follows when it equals its name, its Attribute Name stays),
  // 'update' makes the existing object take the imported data (the domain's Receive Parent Modifications comes out unticked), 'skip' adds nothing. What the imported objects refer to
  // (a domain's default, rule, folder, parent ...) is mapped to the object it became here, or to the existing one it duplicated. S must already be a valid model (the caller validates it).
  // Imports: domain folders, domains, defaults, rules, reference values, user datatypes, attachment types and attachments, security types and properties. Not imported: naming standards templates.
  const IMPORT_ORDER = ['folder', 'atype', 'sectype', 'default', 'rule', 'refval', 'udt', 'domain', 'att', 'secprop'];
  const IMPORT_REFS = { domain: ['fo', 'par', 'df', 'ru', 'rv', 'udt'], udt: ['df', 'ru'], att: ['ty'], secprop: ['ty'] };
  function importFrom(M, S, mode) {
    if (!['rename', 'update', 'skip'].includes(mode)) throw new Error('Unknown way of resolving duplicate names.');
    const map = new Map(), out = { added: 0, updated: 0, skipped: 0, renamed: [] }, lc = x => String(x).toLowerCase();
    const remap = o => { const c = JSON.parse(JSON.stringify(o)); delete c.nt; for (const k of ['__proto__', 'constructor', 'prototype']) delete c[k]; // (own keys of that name in a model file would otherwise reach Object.assign)
      for (const f of IMPORT_REFS[o.__kind] || []) if (c[f] !== undefined) { if (map.has(c[f])) c[f] = map.get(c[f]); else delete c[f]; } for (const f of ['ab', 'sv']) if (Array.isArray(c[f])) { c[f] = c[f].filter(x => map.has(x.id)).map(x => ({ ...x, id: map.get(x.id) })); if (!c[f].length) delete c[f]; } return c; };
    for (const kind of IMPORT_ORDER) {
      let todo = list(S, kind).map(o => ({ ...o, __kind: kind })), guard = todo.length + 1;
      while (todo.length && guard-- > 0) { // a subdomain after its parent (a loop or a missing parent is imported without the parent)
        const ready = todo.filter(o => kind !== 'domain' || !o.par || map.has(o.par) || !todo.some(x => x.id === o.par)); const rest = todo.filter(o => !ready.includes(o));
        for (const o of (ready.length ? ready : todo)) {
          const taken = list(M, kind).find(x => lc(x.n) === lc(o.n)), c = remap(o); delete c.__kind;
          if (taken && mode === 'skip') { map.set(o.id, taken.id); out.skipped++; continue; }
          if (taken && mode === 'update') { const keep = taken.id; for (const k of Object.keys(taken)) delete taken[k]; Object.assign(taken, c, { id: keep }); if (kind === 'domain') taken.rp = false; map.set(o.id, keep); out.updated++; continue; }
          let n = c.n; if (taken) { let i = 1; while (list(M, kind).some(x => lc(x.n) === lc(c.n + '_' + i))) i++; n = c.n + '_' + i; if (kind === 'domain' && c.cn === c.n) c.cn = n; out.renamed.push(`${c.n} -> ${n}`); c.n = n; }
          c.id = MD.uid(); (M[KIND[kind].list] = M[KIND[kind].list] || []).push(c); map.set(o.id, c.id); out.added++;
        }
        todo = ready.length ? rest : [];
      }
    }
    return out;
  }
  const importCounts = S => Object.fromEntries(IMPORT_ORDER.map(k => [k, list(S, k).length]).filter(([, n]) => n));
  return { DICT_NAME, shown, stamp, importFrom, importCounts, IMPORT_ORDER, KIND, NODES, ATT_KINDS, USAGE, CLASS_LABEL, CLASSES, SEC_DEFAULTS, list, find, add, edit, del, bindingsOf, holdersOf, classesOf, setBound, moveDomain, pasteTarget, paste, duplicate, syncSubdomains, applyOverrideControls, applyNullability, colFacts, ruleSql, ddlFacts, genSecurity, valueOf, renameDomainNames, followNames, attrFromDomain };
})();
if (typeof module !== 'undefined') module.exports = DDO;
