// run: node test/submodel-options.test.js: the two Edit Submodel option boxes. Invented names.
const assert = require('assert');
const MD = require('../model.js'), R = require('../repo.js');
const mk = () => ({ v: 2, target: 'postgres', e: ['Alpha', 'Beta', 'Gamma', 'Delta'].map((n, i) => ({ id: 'e' + i, n, x: 100 * i, y: 50 * i, a: [{ id: 'a' + i, n: n + ' Id', t: 'CHAR(10)', pk: true }] })), r: [], views: [] });
const ids = d => d.objs.map(o => o.id);

{ // Inherit Objects Added to Nested Submodels: ticked on the parent, an object added in a nested sub model reaches the parent; unticked it does not (and is not offered)
  const M = mk(), p = MD.createSubmodel(M, 'P', ['e0']); p.inh = true;
  const c = MD.createSubmodel(M, 'C', ['e1'], p.id);
  assert.deepStrictEqual([ids(p), ids(c)], [['e0', 'e1'], ['e1']], 'the parent gained Beta');
  assert.strictEqual(MD.submodelScope(M, p.id), null, 'a root sub model that inherits offers the whole model to a nested one');
  const q = MD.createSubmodel(M, 'Q', ['e0']), r = MD.createSubmodel(M, 'R', ['e1'], q.id);
  assert.deepStrictEqual([ids(q), ids(r)], [['e0'], []], 'control: without the box the parent keeps its own and the nested one only holds what the parent holds');
  assert.strictEqual(MD.validate(M), null);
}
{ // up the chain while each ancestor inherits; stops at one that does not (the nested one then holds only what that ancestor holds)
  const M = mk(), g = MD.createSubmodel(M, 'G', ['e0']), p = MD.createSubmodel(M, 'P', ['e0'], g.id); p.inh = true;
  const c = MD.createSubmodel(M, 'C', ['e2'], p.id);
  assert.deepStrictEqual([ids(g), ids(p), ids(c)], [['e0'], ['e0'], []], 'the grandparent does not inherit, so Gamma is out of everyone\'s reach');
  g.inh = true; const c2 = MD.createSubmodel(M, 'C2', ['e2'], p.id);
  assert.deepStrictEqual([ids(g), ids(p), ids(c2)], [['e0', 'e2'], ['e0', 'e2'], ['e2']]);
  assert.strictEqual(MD.validate(M), null);
  M.diagrams[0].inh = 1; assert.match(MD.validate(M), /inherit/); M.diagrams[0].inh = true;
  const back = R.fromFiles(R.toFiles(M)).model; assert.ok(back.diagrams.find(d => d.id === g.id).inh === true && !back.diagrams.find(d => d.id === c.id).inh, 'the flag survives a repository round trip');
}
{ // Place New Objects Near Existing Objects: ticked, the objects added later stack in a column under the existing ones at the same x; unticked they keep their main-diagram positions
  const h = id => ({ e0: 100, e1: 60, e2: 80 })[id] || 100;
  for (const near of [true, false]) {
    const M = mk(), d = MD.createSubmodel(M, 'S', ['e0']); MD.setSubmodelMembers(M, d.id, ['e0', 'e1', 'e2'], { near, h });
    const p = id => d.objs.find(o => o.id === id);
    if (near) assert.deepStrictEqual([p('e0'), p('e1'), p('e2')].map(o => [o.x, o.y]), [[0, 0], [0, 124], [0, 208]], 'a column at the existing x, 24 below each');
    else assert.deepStrictEqual([p('e1'), p('e2')].map(o => [o.x, o.y]), [[100, 50], [200, 100]], 'main-diagram positions');
  }
  const M = mk(), d = MD.createSubmodel(M, 'S', ['e1', 'e2']); MD.setSubmodelMembers(M, d.id, ['e1', 'e2', 'e3'], { near: true, h: () => 100 });
  assert.deepStrictEqual(d.objs.find(o => o.id === 'e3'), { id: 'e3', x: 200, y: 224 }, 'the x of the lowest existing member');
  const E = MD.createSubmodel(mk(), 'Empty', []); assert.deepStrictEqual(E.objs, []);
}
console.log('submodel options ok');
