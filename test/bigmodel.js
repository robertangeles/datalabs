// A synthetic model the size of a real data warehouse (no third-party data): 90 entities, 510 relationships, about 3000 attributes, a few subject areas. node test/bigmodel.js prints its size.
const m = require('./../model.js');
function bigModel({ ents = 90, rels = 510, own = 27, areas = 4 } = {}) {
  const e = Array.from({ length: ents }, (_, i) => ({ id: 'e' + i, n: 'Table ' + String(i).padStart(2, '0'), x: 40 + (i % 10) * 300, y: 40 + Math.floor(i / 10) * 360, a: [{ id: 'k' + i, n: 'Key ' + i, t: 'BIGINT', pk: true, pn: 'key_' + i }, ...Array.from({ length: own }, (_, j) => ({ id: `a${i}_${j}`, n: `Attribute ${i} ${j}`, t: 'VARCHAR(40)' }))] }));
  const M = { v: 2, target: 'postgres', e, r: [], views: [] };
  for (let n = 0; n < rels; n++) { const p = (n * 7 + 1) % ents, c = (p + 1 + (n % (ents - 1))) % ents; m.addRel(M, 'e' + p, 'e' + c, { resolve: { ['k' + p]: { action: 'role', name: 'Role ' + n } } }); }
  m.syncFks(M);
  M.diagrams = Array.from({ length: areas }, (_, d) => ({ id: 'sa' + d, n: 'Area ' + d, objs: e.filter((_, i) => i % areas === d).map(x => ({ id: x.id, x: 0, y: 0 })) }));
  return M;
}
module.exports = { bigModel };
if (require.main === module) { const M = bigModel(); console.log(M.e.length, M.r.length, M.e.reduce((n, x) => n + x.a.length, 0), m.validate(M)); }
