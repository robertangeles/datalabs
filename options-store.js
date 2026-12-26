// User-level application options (Help > Options). Pure, shared by the page and the main process.
// They belong to the USER, not to a model file: main.js keeps them in options.json in the user-data folder (atomic write); clean() makes any text found there safe, so a hand-edited or corrupt file
// falls back key by key to the defaults. Only options that change something in this app are stored here; the dialog (options-dialog.js) also lists the rest, disabled.
const OPTS = (() => {
  const node = typeof require === 'function';
  const MD = node ? require('./model.js') : { TARGETS, ENT_NAME_LEN }, NH = (node ? require('./namingstd.js') : NSTD).NH_DEFAULT, TM = node ? require('./typemap.js') : { LOGICAL_LIST, renamedType };
  const NOTATIONS = ['idef1x', 'martin', 'filtered', 'ie'], SYNC = ['complete', 'partial', 'none'];
  // All 66 datatypes of Options > Logical > Default Datatype: which types take a Width, which a Scale, and which grey the Null radios (forced No).
  const SIZED = ['BINARY', 'CHAR', 'DECIMAL', 'DECIMALN', 'MLSLABEL', 'MONEY', 'NCHAR', 'NUMERIC', 'NUMERICN', 'NVARCHAR', 'ROWID', 'VARBINARY', 'VARCHAR', 'VECTOR'], SCALED = ['DATETIMEOFFSET', 'DECIMAL', 'DECIMALN', 'MONEY', 'NUMERIC', 'NUMERICN'], NULL_OFF = ['BIT', 'COUNTER', 'SERIAL'];
  const PATH = /^(\/|[A-Za-z]:[\\/]|\\\\)/, CTRL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
  // AI consent: main alone writes these (ai-setup.js); only a version and a time are ever stored.
  const disclosureVersion = 3, AI_KEYS = ['ai.on', 'ai.disclosure', 'ai.terms', 'ai.localPort', 'ai.localModel'], PROVIDERS = ['anthropic', 'openai', 'google', 'xai', 'openrouter', 'meta', 'local'];
  const ack = v => !!v && typeof v === 'object' && Object.keys(v).sort().join() === 'ts,version' && Number.isSafeInteger(v.version) && v.version > 0
    && typeof v.ts === 'string' && Number.isFinite(Date.parse(v.ts)) && new Date(v.ts).toISOString() === v.ts;
  // key: [kind, default, limit]. int: [min, max]; enum: the allowed values; str: a longest length; dir: '' (the system's own choice) or an absolute folder path.
  const S = {
    'ai.on': ['bool', false], 'ai.disclosure': ['ack', null], 'ai.terms': ['terms', {}],
    'ai.localPort': ['int', 0, [0, 65535]], // the local AI server's port on 127.0.0.1; 0 = not set, and the transport refuses it
    'ai.localModel': ['str', '', 64],
    'app.maximize': ['bool', true], 'app.fullPath': ['bool', false], 'app.autoSave': ['bool', false],
    'app.autoSaveMin': ['int', 5, [1, 1440]], // minutes, 1 to 1440
    'lg.entLen': ['int', 65, [0, 256]], 'lg.case': ['enum', 'preserve', ['preserve', 'lower', 'upper']], 'lg.prefix': ['str', '', 128], 'lg.fkNote': ['enum', 'partial', ['none', 'partial']], 'lg.notation': ['enum', 'ie', NOTATIONS],
    'lg.dtype': ['enum', 'CHAR', TM.LOGICAL_LIST], 'lg.width': ['int', 10, [1, 4000]], 'lg.scale': ['int', 0, [0, 100]], 'lg.null': ['enum', 'yes', ['yes', 'no']], // CHAR(10), nulls allowed is the fresh-model default
    'ph.target': ['enum', 'postgres', MD.TARGETS], // this app has always started on PostgreSQL
    'nh.ent': ['enum', NH.ent, SYNC], 'nh.attr': ['enum', NH.attr, SYNC], 'nh.pent': ['enum', NH.pent, SYNC], 'nh.pattr': ['enum', NH.pattr, SYNC],
    'nh.logicalEdit': ['bool', NH.logicalEdit], 'nh.unify': ['bool', NH.unify], 'nh.autoTranslate': ['bool', NH.autoTranslate], 'nh.childNst': ['bool', NH.childNst],
    'co.new': ['enum', 'l', ['l', 'p']], 'co.re': ['enum', 'p', ['l', 'p']], // Column Order (Application): the Attribute Order a new model / a reverse-engineered model starts with (Logical / Physical Order)
    'dp.lines': ['enum', 'orthogonal', ['orthogonal', 'straight']],
    'obj.rules': ['bool', true], 'obj.defaults': ['bool', true], 'obj.udts': ['bool', true],
    'dir.models': ['dir', ''], 'dir.scripts': ['dir', ''], 'dir.reports': ['dir', ''], 'dir.quicklaunch': ['dir', ''], 'dir.useLast': ['bool', true], // '' = the folder the system dialog remembers
    'dg.partialWarn': ['bool', true],
    'dd.drag': ['enum', 'w', ['w', 'n', 'd']], 'dd.migrate': ['bool', true],
    'dd.show': ['bool', false], 'dd.fmt': ['enum', 'no', ['no', 'dn']], 'dd.defn': ['enum', 'x', ['a', 'd', 'x']], // Data Dictionary: show the dictionary name beside a domain (off; ticking selects <object_name>.<dictionary_name>, 'no'; 'dn' = <dictionary_name>.<object_name>); Definition Updating: Allow ('a'), Disallow ('d'), per attribute ('x', the default)
     // Data Dictionary > Domain Drag and Drop: warn / don't warn / disallow; migrate custom property bindings onto the attribute a drop creates (effect taken from the label)
    'sc.pu': ['enum', '', ['', 'R', 'C', 'SN', 'SD']], 'sc.pd': ['enum', '', ['', 'R', 'C', 'SN', 'SD']], 'sc.ci': ['enum', '', ['', 'R']], 'sc.cu': ['enum', '', ['', 'R']], // None (a fresh relationship shows None)
    'undo.max': ['int', 16, [0, 64]], 'undo.disp': ['bool', true], 'undo.dnmap': ['bool', true], 'undo.macro': ['bool', true], 'undo.layprops': ['bool', true], 'undo.dflow': ['bool', true], 'undo.srcmodel': ['bool', true], 'undo.subsync': ['bool', true],
  };
  const KEYS = Object.keys(S);
  const good = (k, v) => {
    const [kind, , lim] = S[k];
    if (kind === 'ack') return v === null || ack(v);
    if (kind === 'terms') return !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every(p => PROVIDERS.includes(p) && ack(v[p]));
    return kind === 'bool' ? typeof v === 'boolean' : kind === 'int' ? Number.isInteger(v) && v >= lim[0] && v <= lim[1] : kind === 'enum' ? lim.includes(v)
      : kind === 'str' ? typeof v === 'string' && v.length <= lim && !CTRL.test(v) : typeof v === 'string' && (v === '' || (v.length <= 1024 && PATH.test(v) && !CTRL.test(v)));
  };
  const defaults = () => Object.fromEntries(KEYS.map(k => [k, k === 'ai.terms' ? {} : S[k][1]]));
  const own = (o, k) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.prototype.hasOwnProperty.call(o, k);
  // Whatever was read (a file, a message) as a complete, valid set: a key that is missing, unknown-typed or out of range takes its default.
  const clean = raw => { const o = Object.fromEntries(KEYS.map(k => { const v = own(raw, k) && (k === 'lg.dtype' ? TM.renamedType(raw[k]) : raw[k]); return [k, own(raw, k) && good(k, v) ? v : defaults()[k]]; })); // (a Default Datatype saved under a type's earlier name takes its new one)
    if (o['ai.disclosure']?.version !== disclosureVersion) o['ai.on'] = false; // a stale acknowledgement turns the assistant off
    return o;
  };
  // What a generic (renderer) save must carry over unchanged from disk.
  const aiPart = v => Object.fromEntries(AI_KEYS.map(k => [k, v[k]]));
  // The keys of `raw` that are not valid options (for a request that must be refused rather than repaired).
  const invalid = raw => (!raw || typeof raw !== 'object' || Array.isArray(raw) ? ['(not an object)'] : [...Object.keys(raw).filter(k => !own(S, k)), ...KEYS.filter(k => own(raw, k) && !good(k, raw[k]))]);
  // What the dialog says about text typed into a number box.
  const intProblem = (k, text) => {
    const [min, max] = S[k][2], t = String(text).trim();
    if (!/^\d+$/.test(t)) return { icon: 'warning', msg: k === 'undo.max' ? 'Enter a whole number.' : `Enter a whole number from ${min} to ${max}.` };
    const n = Number(t);
    if (n > max) return { icon: 'error', msg: k === 'undo.max' ? `The number cannot be over ${max}` : `The number cannot be over ${max}.` };
    return n < min ? { icon: 'error', msg: `The number cannot be under ${min}.` } : null;
  };
  // A new model starts from these (Home > New Model and the first start): Logical, Name Handling, Display's line style, the default database and the object types.
  const blank = v => {
    const o = {}, nh = {}, gen = {};
    if (v['lg.entLen'] !== MD.ENT_NAME_LEN) o.entNameLen = v['lg.entLen'];
    if (v['lg.case'] !== 'preserve') o.caseShift = v['lg.case'];
    if (v['lg.prefix']) o.rolePrefix = v['lg.prefix'];
    if (v['lg.fkNote'] === 'none') o.fkSync = 'none';
    if (v['co.new'] === 'p') o.attrOrder = 'p';
    for (const [k, f] of [['nh.ent', 'ent'], ['nh.attr', 'attr'], ['nh.pent', 'pent'], ['nh.pattr', 'pattr'], ['nh.logicalEdit', 'logicalEdit'], ['nh.unify', 'unify'], ['nh.autoTranslate', 'autoTranslate'], ['nh.childNst', 'childNst']]) if (v[k] !== NH[f]) nh[f] = v[k];
    for (const [k, f] of [['obj.rules', 'rules'], ['obj.defaults', 'defaults'], ['obj.udts', 'udts']]) if (v[k] !== S[k][1]) gen[f] = v[k];
    return { v: 2, target: v['ph.target'], lines: v['dp.lines'], e: [], r: [], views: [], ...(Object.keys(o).length ? { opt: o } : {}), ...(v['lg.notation'] !== 'ie' ? { notation: v['lg.notation'] } : {}), ...(Object.keys(nh).length ? { nameHandling: nh } : {}), ...(Object.keys(gen).length ? { gen } : {}) };
  };
  // The datatype (and nullability) of an attribute added without choosing one: Logical > Default Datatype.
  const newAttr = v => {
    const b = v['lg.dtype'], w = SIZED.includes(b), sc = SCALED.includes(b) && v['lg.scale'], t = w || sc ? `${b}(${[w ? v['lg.width'] : '', sc ? v['lg.scale'] : ''].filter(x => x !== '').join(',')})` : b;
    return { t, ...(v['lg.null'] === 'no' || NULL_OFF.includes(b) ? { nn: true } : {}) };
  };
  // The same for one model: its Model Options > Default Datatype (M.opt.dtype/dwidth/dscale/dnull) over the user's.
  const modelAttr = (M, v) => { const o = M.opt || {}; return newAttr({ ...v, ...(o.dtype !== undefined ? { 'lg.dtype': o.dtype } : {}), ...(o.dwidth !== undefined ? { 'lg.width': o.dwidth } : {}), ...(o.dscale !== undefined ? { 'lg.scale': o.dscale } : {}), ...(o.dnull !== undefined ? { 'lg.null': o.dnull } : {}) }); };
  // The Trigger actions a new relationship starts with (Schema Objects), or undefined when all are None.
  const relTrg = v => {
    const p = {}, c = {}; if (v['sc.pu']) p.u = v['sc.pu']; if (v['sc.pd']) p.d = v['sc.pd']; if (v['sc.ci']) c.i = v['sc.ci']; if (v['sc.cu']) c.u = v['sc.cu'];
    return Object.keys(p).length || Object.keys(c).length ? { ...(Object.keys(p).length ? { p } : {}), ...(Object.keys(c).length ? { c } : {}) } : undefined;
  };
  return { KEYS, SIZED, SCALED, NULL_OFF, disclosureVersion, aiPart, defaults, clean, invalid, good, intProblem, blank, newAttr, modelAttr, relTrg, limit: k => S[k][2], cur: defaults() }; // cur: what the page is running with (options-dialog.js loads it at start)
})();
if (typeof module !== 'undefined') module.exports = OPTS;
