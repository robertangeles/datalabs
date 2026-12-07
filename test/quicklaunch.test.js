// run: node test/quicklaunch.test.js - Quick Launch: our own JSON, versioned, validated on load; the diagram keeps named entries; no secret is ever written.
const assert = require('assert');
const QL = require('../quicklaunch.js'), m = require('../model.js'), REPO = require('../repo.js');
const model = () => ({ v: 2, name: 'm', target: 'postgres', e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'ak', n: 'Id', t: 'INTEGER', pk: true }] }], r: [] });

// a file: our JSON with a format, a version and the wizard it belongs to (never XML)
{ const t = QL.text('compare', { target: { kind: 'file' }, props: ['tbl'] }, { cur: ['Src', 'Dst'] }), j = JSON.parse(t);
  assert.deepStrictEqual([j.format, j.version, j.wizard], ['archos-datalabs-quick-launch', 1, 'compare']); assert.ok(!/<\?xml|DOCTYPE|ReferenceVendor/i.test(t), 'not XML');
  assert.deepStrictEqual(QL.parse(t, 'compare'), { settings: { target: { kind: 'file' }, props: ['tbl'] }, objects: { cur: ['Src', 'Dst'] } }, 'round trip');
  assert.deepStrictEqual(QL.parse(QL.text('xsd', { a: 1 }), 'xsd'), { settings: { a: 1 }, objects: {} }, 'objects are optional'); }
// the file extensions: DDO, CMO, NSO, XQO, RVO, and GPO for Generate Physical Model
assert.deepStrictEqual(Object.entries(QL.WIZ).map(([k, v]) => [k, v.ext]), [['gendb', 'ddo'], ['physical', 'gpo'], ['compare', 'cmo'], ['naming', 'nso'], ['xsd', 'xqo'], ['reverse', 'rvo']]);
// never a secret
{ const t = QL.text('xsd', { conn: { host: 'h', user: 'u', password: 'hunter2', Password: 'x', dbPass: 'y', csPassword: 'z', apiKey: 'k', token: 't', secret: 's', passphrase: 'p' }, m_csDatabasePassword: 'q' }), j = JSON.parse(t);
  assert.deepStrictEqual(j.settings, { conn: { host: 'h', user: 'u' } }, 'passwords, tokens and keys are dropped when written'); assert.ok(!/hunter2|"z"|"q"/.test(t));
  const back = QL.parse(JSON.stringify({ format: QL.FORMAT, version: 1, wizard: 'xsd', settings: { conn: { user: 'u', password: 'leak' } } }), 'xsd'); assert.deepStrictEqual(back.settings, { conn: { user: 'u' } }, 'and when read'); }
// never a path: not written, not read (a saved file is shared; a hostile one must not aim a later write at a path)
{ const st = { scriptPath: '/home/rob/secret/out.sql', file: 'C:\\Users\\rob\\a.sql', dir: '/tmp', folder: 'x', o: { scriptDir: '/etc', note: '/etc/passwd', ok: 'fine' }, general: { ignoreCase: true }, level: 'physical', target: { kind: 'file' } };
  for (const w of ['compare', 'gendb', 'physical', 'xsd', 'naming', 'reverse']) { const t = QL.text(w, st, { cur: ['/etc/passwd'], where: '~/x', unc: '\\\\host\\share' }); assert.ok(!/\/home\/rob|C:\\\\Users|\/etc|\/tmp|~\/x|host/.test(t), w + ': no path in the file: ' + t); }
  const hostile = { format: QL.FORMAT, version: 1, wizard: 'compare', settings: { ...st, scriptPath: '/etc/cron.d/x', extra: 1, general: { ignoreCase: true } }, objects: { cur: ['A'], evil: ['/etc/passwd'] } }, p = QL.parse(JSON.stringify(hostile), 'compare');
  assert.deepStrictEqual(Object.keys(p.settings).sort(), ['general', 'level', 'target'], 'only the keys of the wizard are kept: no scriptPath, no extras'); assert.deepStrictEqual(p.objects, { cur: ['A'] }); assert.ok(!JSON.stringify(p).includes('/etc'));
  assert.deepStrictEqual(QL.parse(JSON.stringify({ format: QL.FORMAT, version: 1, wizard: 'physical', settings: { owner: '/etc/x', tableSpace: 'ts' } }), 'physical').settings, { owner: '', tableSpace: 'ts' }, 'a path as a value is emptied'); }
// hostile files
{ const P = s => QL.parse(s, 'compare'), ok = o => ({ format: QL.FORMAT, version: 1, wizard: 'compare', ...o }), bad = (s, why) => assert.ok(P(typeof s === 'string' ? s : JSON.stringify(s)).error, why);
  bad('not json', 'text'); bad('[]', 'an array'); bad('null', 'null'); bad({ format: 'x' }, 'another format'); bad(ok({ version: 2 }), 'a newer version'); bad(ok({ version: '1' }), 'a version that is a string'); bad(ok({ wizard: 'naming' }), 'another wizard\'s file'); bad(ok({ wizard: 'nope' }), 'an unknown wizard');
  bad(ok({ settings: [] }), 'settings that are a list'); bad(ok({ settings: 'x' }), 'settings that are text'); bad('{"format":"archos-datalabs-quick-launch","version":1,"wizard":"compare","settings":{"__proto__":{"x":1}}}', 'a __proto__ field');
  bad(ok({ settings: { 'a b<': 1 } }), 'a field name with markup'); bad(ok({ settings: { x: 'y'.repeat(5000) } }), 'long text'); bad(ok({ settings: { x: Array.from({ length: 20001 }, () => 1) } }), 'a long list'); bad(ok({ objects: { x: { a: { b: { c: { d: { e: { f: { g: { h: { i: 1 } } } } } } } } } } }), 'deep nesting');
  // eslint-disable-next-line no-loss-of-precision -- 1e999 on purpose: a number that is not finite
  bad(ok({ settings: Object.fromEntries(Array.from({ length: 401 }, (_, i) => ['k' + i, 1])) }), 'many fields'); bad('x'.repeat(QL.MAX_BYTES + 1), 'a file over 1 MB'); bad(ok({ settings: { n: 1e999 } }).toString(), 'not text'); assert.ok(P('{"format":"archos-datalabs-quick-launch","version":1,"wizard":"compare","settings":{"n":1e999}}').error, 'a number that is not finite');
  const hostile = QL.parse(JSON.stringify(ok({ wizard: 'xsd', settings: { name: '<img src=x onerror=alert(1)>', sql: "'; DROP TABLE t; --" } })), 'xsd'); assert.strictEqual(hostile.settings.name, '<img src=x onerror=alert(1)>', 'text is kept as text (the wizard escapes it)'); }
// the entries kept in the diagram: a name is upper-cased (ddl1 becomes DDL1); one per name per wizard; rename; delete
{ let ql; ql = QL.put(ql, 'gendb', 'ddl1', { multi: true }, { t: ['A'] }); assert.deepStrictEqual(QL.names(ql, 'gendb'), ['DDL1'], 'upper-cased'); ql = QL.put(ql, 'gendb', 'Ddl1', { multi: false }); assert.deepStrictEqual(ql.gendb, [{ n: 'DDL1', s: { multi: false }, o: {} }], 'saving under the same name replaces it');
  ql = QL.put(ql, 'gendb', 'two', {}); ql = QL.rename(ql, 'gendb', 'DDL1', 'one'); assert.deepStrictEqual(QL.names(ql, 'gendb'), ['ONE', 'TWO'], 'rename keeps the place'); ql = QL.remove(ql, 'gendb', 'ONE'); ql = QL.remove(ql, 'gendb', 'TWO'); assert.strictEqual(ql, undefined, 'the last one takes the key away');
  assert.throws(() => QL.put(undefined, 'gendb', '<b>x</b>', {}), /letters, digits/); assert.throws(() => QL.put(undefined, 'gendb', 'x'.repeat(61), {})); assert.throws(() => QL.put(undefined, 'gendb', 'a', { multi: () => 1 })); }
// stored in the model: validated, round trip (git format and JSON), a model without any has none
{ const M = model(); M.ql = QL.put(M.ql, 'compare', 'cmp1', { target: { kind: 'file' } }, { cur: ['A'] }); assert.strictEqual(m.validate(M), null); assert.deepStrictEqual(REPO.fromFiles(REPO.toFiles(M)).model.ql, M.ql, 'the folder format keeps them'); assert.deepStrictEqual(JSON.parse(JSON.stringify(M)).ql, M.ql);
  assert.ok(!('ql' in REPO.fromFiles(REPO.toFiles(model())).model));
  const bad = ql => { const X = model(); X.ql = ql; return m.validate(X); };
  assert.ok(bad('x') && bad([]) && bad({ nope: [{ n: 'A', s: {}, o: {} }] }) && bad({ compare: [] }) && bad({ compare: [{ n: 'lower', s: {}, o: {} }] }) && bad({ compare: [{ n: 'A', s: {}, o: {} }, { n: 'A', s: {}, o: {} }] }) && bad({ compare: [{ n: 'A', s: [], o: {} }] }) && bad({ compare: [{ n: 'A', s: {}, o: {}, x: 1 }] }) && bad({ compare: [{ n: 'A', s: { 'a<b': 1 }, o: {} }] }), 'hostile entries are refused');
  assert.ok(bad({ compare: [{ n: 'A', s: { password: 'x' }, o: {} }] }) === null, 'a secret key is dropped on read, not an error'); }
console.log('quicklaunch ok');
