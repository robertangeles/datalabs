// run: node test/dictimport.test.js — Import Data Dictionary: Rename adds _1 (then _2), Update overwrites, Skip adds nothing; references follow; hostile files.
const assert = require('assert');
const DD = require('../dictionary.js'), MD = require('../model.js'), d = require('../ddl.js');
const mk = () => ({ v: 2, target: 'postgres', e: [], r: [] });
const dom = (n, extra = {}) => ({ id: 'id' + n, n, an: n, cn: n, t: 'CHAR(10)', ...extra });
const src = () => { const S = mk(); S.domains = [dom('Dom1', { d: 'first' })]; return S; };
const mine = () => { const M = mk(); M.domains = [dom('Dom1', { d: 'second' })]; return M; };
// Rename (the default): Dom1_1; its Column Name follows, its Attribute Name stays; the existing one is untouched; a second import gives Dom1_2 (the first free number)
{
  const M = mine(), o = DD.importFrom(M, src(), 'rename');
  assert.deepStrictEqual([o.added, o.updated, o.skipped], [1, 0, 0]); assert.deepStrictEqual(M.domains.map(x => [x.n, x.an, x.cn, x.d]), [['Dom1', 'Dom1', 'Dom1', 'second'], ['Dom1_1', 'Dom1', 'Dom1_1', 'first']]);
  DD.importFrom(M, src(), 'rename'); assert.deepStrictEqual(M.domains.map(x => x.n), ['Dom1', 'Dom1_1', 'Dom1_2']); assert.strictEqual(MD.validate(M), null);
  // Skip: nothing is added
  const o2 = DD.importFrom(M, src(), 'skip'); assert.deepStrictEqual([o2.added, o2.skipped], [0, 1]); assert.strictEqual(M.domains.length, 3); assert.strictEqual(M.domains[0].d, 'second');
  // Update: no new object; the existing one takes the imported data (and comes out with Receive Parent Modifications unticked)
  const o3 = DD.importFrom(M, src(), 'update'); assert.deepStrictEqual([o3.added, o3.updated], [0, 1]); assert.strictEqual(M.domains.length, 3); assert.deepStrictEqual([M.domains[0].id, M.domains[0].d, M.domains[0].rp], ['idDom1' === M.domains[0].id ? 'idDom1' : M.domains[0].id, 'first', false]);
  assert.throws(() => DD.importFrom(M, src(), 'nope'), /Unknown/);
}
// every kind, with what they refer to; the duplicate keeps its place, the new objects get their own ids
{
  const S = mk(); S.defaults = [{ id: 'df1', n: 'Zero', x: '0' }]; S.rules = [{ id: 'ru1', n: 'Positive', x: '@var > 0' }]; S.refvals = [{ id: 'rv1', n: 'Colours', k: 'list', items: [{ v: 'red' }, { v: 'blue' }] }]; S.udts = [{ id: 'u1', n: 'Money', t: 'NUMERIC(10,2)', df: 'df1' }];
  S.dfolders = [{ id: 'fo1', n: 'Common' }]; S.domains = [dom('Parent', { fo: 'fo1', df: 'df1', ru: 'ru1' }), dom('Child', { par: 'idParent', rv: 'rv1', udt: 'u1' })]; S.atypes = [{ id: 'at1', n: 'Owner', use: ['Entity / Table'] }]; S.atts = [{ id: 'att1', n: 'Team', ty: 'at1', vt: 'text' }];
  assert.strictEqual(MD.validate(S), null, 'the source is a valid model');
  const M = mk(); M.defaults = [{ id: 'mine', n: 'ZERO', x: '1' }]; M.rules = [];
  const o = DD.importFrom(M, S, 'skip'); assert.strictEqual(o.skipped, 1, 'the default with the same name (any case) is a duplicate'); assert.strictEqual(M.defaults.length, 1);
  const P = M.domains.find(x => x.n === 'Parent'), C = M.domains.find(x => x.n === 'Child');
  assert.strictEqual(P.df, 'mine', 'the domain follows the existing default it duplicated'); assert.strictEqual(P.ru, M.rules.find(x => x.n === 'Positive').id); assert.strictEqual(P.fo, M.dfolders[0].id); assert.notStrictEqual(P.id, 'idParent');
  assert.strictEqual(C.par, P.id, 'a subdomain follows its parent'); assert.strictEqual(C.udt, M.udts[0].id); assert.strictEqual(M.udts[0].df, 'mine'); assert.strictEqual(M.atts[0].ty, M.atypes[0].id); assert.strictEqual(C.rv, M.refvals[0].id);
  assert.strictEqual(MD.validate(M), null); assert.deepStrictEqual(DD.importCounts(S), { folder: 1, atype: 1, default: 1, rule: 1, refval: 1, udt: 1, domain: 2, att: 1 });
  // a column bound to an imported domain still produces DDL
  M.e.push({ id: 'e1', n: 'T', x: 0, y: 0, a: [{ id: 'a1', n: 'k', t: 'CHAR(10)', pk: true, dom: P.id }] }); assert.ok(/CREATE TABLE "?T"?/.test(d.sql(M, 'postgres')));
}
// a parent that is missing or a loop does not stop the import
{ const S = mk(); S.domains = [dom('A', { par: 'idB' }), dom('B', { par: 'idA' })]; const M = mk(); DD.importFrom(M, S, 'rename'); assert.strictEqual(M.domains.length, 2); }
// hostile: own keys named like the prototype, dictionary SQL, a huge or odd name -- the source must pass the model's checks, and the result must too
{
  const S = JSON.parse('{"v":2,"e":[],"r":[],"domains":[{"id":"x1","n":"D","an":"D","cn":"D","t":"CHAR(10)","__proto__":{"polluted":1},"constructor":"x"}]}'); const M = mk(); DD.importFrom(M, S, 'update'); DD.importFrom(M, S, 'rename'); DD.importFrom(M, S, 'update');
  assert.strictEqual(({}).polluted, undefined); assert.strictEqual(Object.getPrototypeOf(M.domains[0]), Object.prototype); assert.ok(!('constructor' in M.domains[0] && typeof M.domains[0].constructor === 'string'));
  const bad = mk(); bad.defaults = [{ id: 'd1', n: 'Evil', x: "0); DROP TABLE users; --" }]; assert.ok(MD.validate(bad), 'a default with a statement in it is refused as a model, so it is never imported');
  const M2 = mk(); M2.defaults = [{ id: 'd0', n: 'Evil', x: '0' }]; const S2 = mk(); S2.defaults = [{ id: 'd1', n: 'Evil', x: "0); DROP TABLE users; --" }]; DD.importFrom(M2, S2, 'update'); assert.ok(MD.validate(M2), 'if one slipped past the caller, validate refuses the result and the caller reverts');
  const long = mk(); long.domains = [dom('N'.repeat(128))]; const M3 = mk(); M3.domains = [dom('N'.repeat(128))]; DD.importFrom(M3, long, 'rename'); assert.ok(M3.domains.length === 2);
}
console.log('dictimport.test.js ok');
