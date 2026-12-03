// The corpus of physical models the accessor tests read: every shape the suite builds (shared by physical-accessor.test.js and physical-owned.test.js).
const m = require('../model.js'), DN = require('../denormalize.js'), MJ = require('../modeljson.js');
const { sample, modelJson } = require('./fixtures');
// ---- the corpus: every shape of physical model the suite builds. p = a physical model id (null: the active one).
const E = (id, n, cols = []) => ({ id, n, x: 10, y: 10, a: [{ id: id + 'k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + c, n: c, t: 'CHAR(10)', pk: false }))] });
function dnModel() {
  const M = { v: 2, target: 'postgres', e: [E('p11', 'Par11'), E('c11', 'Chi11', ['c11_val']), E('pn', 'ParN'), E('cn', 'ChiN', ['cn_val']), E('cu', 'Customer'), E('or', 'Order'), E('ma', 'MrgA'), E('mb', 'MrgB')], r: [] };
  M.e.find(e => e.id === 'ma').a = [{ id: 'mak', n: 'Mrg Id', t: 'CHAR(10)', pk: false }]; M.e.find(e => e.id === 'mb').a = [{ id: 'mbk', n: 'Mrg Id', t: 'CHAR(10)', pk: false }];
  m.addRel(M, 'p11', 'c11', { card: '1:1' }); m.addRel(M, 'pn', 'cn', { ident: true }); m.addRel(M, 'cu', 'or'); m.syncFks(M); return M;
}
function corpus() {
  const out = [], add = (name, M, p = null) => out.push({ name, M, p });
  add('sample', sample());
  { const M = sample(); M.target = 'postgres'; M.e[0].sc = 'sales'; M.catalog = 'shop'; M.sfx = '_x'; add('sample+schema+catalog+sfx', M); }
  { const M = sample(); M.typemap = { postgres: { TEXT: 'CITEXT' }, mysql: { TEXT: 'MEDIUMTEXT' } }; M.gen = { comments: true, colComments: true }; add('sample+typemap+gen', M); }
  { const M = sample(); M.subinh = true; add('sample+subinh', M); }
  { const M = sample(); M.target = 'postgres'; M.e[0].sc = 'sales'; const dev = m.addPhysical(M, 'Dev', { catalog: 'shop', sfx: '_dev' }), snow = m.addPhysical(M, 'Snow', { target: 'snowflake', catalog: 'SHOP', sfx: '_prod' });
    add('sample/physical active', M); add('sample/physical dev', M, dev.id); add('sample/physical snow', M, snow.id); }
  { const { model: L } = MJ.fromJson(modelJson()); add('retail/active', L); for (const p of L.physical) add('retail/' + p.n, L, p.id); }
  for (const [n, rec] of Object.entries({ rollup: { kind: 'rollup', parent: 'p11', kids: ['c11'], rep: 3 }, rolldown: { kind: 'rolldown', parent: 'p11', kids: ['c11'] },
    hsplit: { kind: 'hsplit', t: 'c11', parts: DN.splitParts({ n: 'Chi11', pn: 'Chi11' }, 2) }, vsplit: { kind: 'vsplit', t: 'c11', parts: DN.splitParts({ n: 'Chi11', pn: 'Chi11' }, 2), cols: [['c11c11_val'], []] },
    merge: { kind: 'merge', tabs: ['ma', 'mb'], base: 'ma', tn: 'MrgA', en: 'MrgA' }, colmap: { kind: 'colmap', col: 'cncn_val', to: 'or' } })) {
    const M = dnModel(); M.dn = [{ id: 'm0', n: 'Map0', ...rec }]; add('dn/' + n, M);
    const P = dnModel(); const a = m.addPhysical(P, 'A'), b = m.addPhysical(P, 'B'); m.activatePhysical(P, b.id); P.dn = [{ id: 'm0', n: 'Map0', ...rec }]; m.syncPhysical(P); m.activatePhysical(P, a.id); add('dn/' + n + ' on a non-active physical model', P, b.id);
  }
  return out;
}

// seeded: the ids the fixtures create (uid) are the same on every run
const seeded = () => { const rnd = Math.random; let x = 12345; Math.random = () => ((x = (x * 1103515245 + 12345) % 2147483648) / 2147483648); try { return corpus(); } finally { Math.random = rnd; } };
module.exports = { corpus, seeded };
