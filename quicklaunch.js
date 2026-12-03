// Quick Launch: a wizard's settings and chosen objects, kept under a name INSIDE the diagram (M.ql, saved with the model) or in a FILE.
// Our files are our own JSON, never XML: {format, version, wizard, settings, objects}. Pure: validation of what is read, and the list of named entries of a diagram. Never keeps a secret.
// Each wizard has its own file extension (Generate Physical Model: .gpo). Settings and objects are each plain JSON, checked here; the wizard coerces what it reads.
const QL = (() => {
  // keys: the fields a wizard's file may hold (settings s, objects o); anything else is dropped. null: the wizard's own options (checked against its defaults when applied).
  const WIZ = { gendb: { ext: 'ddo', label: 'DDO Files', keys: { s: ['o', 'multi'], o: ['t', 'u', 'r'] } }, physical: { ext: 'gpo', label: 'GPO Files' },
    compare: { ext: 'cmo', label: 'CMO Files', keys: { s: ['level', 'target', 'model', 'props', 'general', 'gen', 'upd', 'backup', 'pre', 'post', 'rebuildViews', 'onlyDiff'], o: ['cur', 'tgt', 'viewCur', 'viewTgt', 'forced', 'forcedA'] } }, naming: { ext: 'nso', label: 'NSO Files', keys: { s: ['template', 'source', 'target'], o: ['e', 'a'] } }, xsd: { ext: 'xqo', label: 'XQO Files' }, reverse: { ext: 'rvo', label: 'RVO Files' } };
  const FORMAT = 'archos-datalabs-quick-launch', VERSION = 1, MAX_BYTES = 1024 * 1024, MAX_ENTRIES = 200, MAX_STR = 4000, MAX_ARR = 20000, MAX_KEYS = 400, MAX_DEPTH = 8;
  const PATHKEY = /path|folder|director|(^|[^a-z])dir$|file/i, PATHVAL = /^(\/|~|[A-Za-z]:[\\/]|\\\\|file:)/; // a local path is never kept in a file that is shared, and never read from one
  const NAME = /^[\w .()-]{1,60}$/, KEY = /^[\w .$()-]{1,100}$/, SECRET = /pass(word|wd|phrase)?$|^pwd$|secret|token|credential|api.?key|private.?key/i; // a key that holds a secret is never written, and is dropped when read
  const plain = o => Object.prototype.toString.call(o) === '[object Object]'; // (a JSON object, from this window or another)
  // Plain JSON only (strings, finite numbers, booleans, null, arrays, objects with safe keys), bounded. -> the cleaned copy, or throws an Error saying what is wrong.
  function clean(v, depth = 0) {
    if (depth > MAX_DEPTH) throw new Error('is nested too deeply');
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('has a number that is not finite'); return v; }
    if (typeof v === 'string') { if (v.length > MAX_STR) throw new Error('has text that is too long'); return PATHVAL.test(v) ? '' : v; }
    if (Array.isArray(v)) { if (v.length > MAX_ARR) throw new Error('has a list that is too long'); return v.map(x => clean(x, depth + 1)); }
    if (plain(v)) {
      const ks = Object.keys(v); if (ks.length > MAX_KEYS) throw new Error('has too many fields'); const out = {};
      for (const k of ks) { if (!KEY.test(k) || k === '__proto__') throw new Error('has a field name that is not allowed'); if (SECRET.test(k) || PATHKEY.test(k)) continue; out[k] = clean(v[k], depth + 1); }
      return out;
    }
    throw new Error('has a value that is not plain data');
  }
  // What a file or an entry may hold: settings and objects, each a plain object (or absent).
  const part = (v, what, wiz) => { if (v === undefined) return {}; if (!plain(v)) throw new Error(`${what} is not an object`); const k = wiz && WIZ[wiz].keys && WIZ[wiz].keys[what === 'settings' || what === 's' ? 's' : 'o']; try { const o = clean(v); return k ? Object.fromEntries(Object.entries(o).filter(([f]) => k.includes(f))) : o; } catch (e) { throw new Error(`${what} ${e.message}`); } };
  const text = (wiz, settings, objects) => JSON.stringify({ format: FORMAT, version: VERSION, wizard: wiz, settings: part(settings, 'settings', wiz), objects: part(objects, 'objects', wiz) }, null, 2) + '\n';
  // A file's text -> {settings, objects} or {error}. The wizard must match: a Naming Standards file does not load into Compare.
  function parse(src, wiz) {
    if (typeof src !== 'string' || src.length > MAX_BYTES) return { error: 'The Quick Launch file is not a text file of up to 1 MB.' };
    let j; try { j = JSON.parse(src); } catch { return { error: 'The file is not a Quick Launch file (it is not valid JSON).' }; }
    if (!plain(j) || j.format !== FORMAT) return { error: 'The file is not a Quick Launch file of Archos DataLabs.' };
    if (j.version !== VERSION) return { error: `The Quick Launch file has version ${typeof j.version === 'number' ? j.version : '?'}; this program reads version ${VERSION}.` };
    if (j.wizard !== wiz) return { error: `The Quick Launch file is for ${WIZ[j.wizard] ? 'another wizard' : 'an unknown wizard'}.` };
    try { return { settings: part(j.settings, 'settings', wiz), objects: part(j.objects, 'objects', wiz) }; } catch (e) { return { error: 'The Quick Launch file ' + e.message + '.' }; }
  }
  // ---- the named entries kept in the diagram: M.ql = {wizard: [{n, s, o}]}. A name is upper-cased (typing ddl1 lists DDL1). Each function returns the new value of M.ql (the caller sets it).
  const norm = n => String(n).trim().toUpperCase();
  const names = (ql, wiz) => ((ql || {})[wiz] || []).map(x => x.n);
  const entry = (ql, wiz, n) => ((ql || {})[wiz] || []).find(x => x.n === n);
  function put(ql, wiz, n, settings, objects) {
    n = norm(n); if (!NAME.test(n)) throw new Error('A name is letters, digits, spaces and . _ - ( ), up to 60 characters.');
    const keep = (((ql || {})[wiz]) || []).filter(x => x.n !== n); if (keep.length >= MAX_ENTRIES) throw new Error(`At most ${MAX_ENTRIES} Quick Launch settings per wizard.`);
    return { ...(ql || {}), [wiz]: [...keep, { n, s: part(settings, 'settings', wiz), o: part(objects, 'objects', wiz) }] };
  }
  const rename = (ql, wiz, from, to) => { to = norm(to); if (!NAME.test(to)) throw new Error('A name is letters, digits, spaces and . _ - ( ), up to 60 characters.'); return { ...ql, [wiz]: ql[wiz].filter(x => x.n !== to).map(x => (x.n === from ? { ...x, n: to } : x)) }; };
  function remove(ql, wiz, n) { const o = { ...ql, [wiz]: (ql[wiz] || []).filter(x => x.n !== n) }; if (!o[wiz].length) delete o[wiz]; return Object.keys(o).length ? o : undefined; }
  // Model validation of M.ql.
  function problem(ql) {
    if (ql === undefined) return null;
    if (!plain(ql) || Object.keys(ql).some(k => !WIZ[k])) return 'bad Quick Launch settings';
    for (const [k, l] of Object.entries(ql)) {
      if (!Array.isArray(l) || !l.length || l.length > MAX_ENTRIES) return `bad Quick Launch settings of ${k}`;
      const seen = new Set();
      for (const x of l) {
        if (!plain(x) || Object.keys(x).some(f => !['n', 's', 'o'].includes(f)) || typeof x.n !== 'string' || !NAME.test(x.n) || x.n !== x.n.toUpperCase() || seen.has(x.n)) return `bad Quick Launch setting of ${k} (a name once, up to 60 characters)`;
        seen.add(x.n); try { part(x.s, 's', k); part(x.o, 'o', k); } catch (e) { return `bad Quick Launch setting ${x.n}: ${e.message}`; }
      }
    }
    return null;
  }
  return { WIZ, FORMAT, VERSION, MAX_BYTES, NAME, clean, text, parse, norm, names, entry, put, rename, remove, problem };
})();
if (typeof module !== 'undefined') module.exports = QL;
