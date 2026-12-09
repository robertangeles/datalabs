// run: node test/usage.test.js — Find and Where Used.
const assert = require('assert'), U = require('../usage.js'), m = require('../model.js'), L = require('../lineage.js');
const { sample, find, att } = require('./fixtures');
const M = sample(); m.genConcepts(M); find(M, 'ord').pn = 'customer_order'; // the default physical name now equals the logical one, so the 'by physical name' search needs an explicit one
const crm = L.addSystem(M, { n: 'CRM Customers', kind: 'database' }); L.addFlow(M, { s: crm.id, t: 'accounts' }, { e: 'cust', a: att(M, 'cust', 'Email').id }, { rule: 'lower(email)' });
// ---- find: by name, case-insensitive, entities / columns / views / concepts / systems, best match first
{
  const r = U.find(M, 'customer'); assert.ok(r.length >= 4); assert.strictEqual(r[0].label, 'Customer', 'an exact match comes first');
  assert.ok(r.some(x => x.kind === 'entity' && x.label === 'Customer Order') && r.some(x => x.kind === 'column' && x.label === 'Customer Order.Customer_Id') && r.some(x => x.kind === 'concept') && r.some(x => x.kind === 'system'));
  assert.deepStrictEqual(U.find(M, 'zzz-nothing'), []); assert.ok(U.find(M, '').length > 20, 'an empty search lists everything'); assert.ok(U.find(M, '', 5).length === 5, 'capped');
  assert.ok(U.find(M, 'EXPENSIVE').some(x => x.kind === 'view'), 'views'); assert.ok(U.find(M, 'customer_order').some(x => x.kind === 'entity' && /customer_order/.test(x.label)), 'by physical name too');
}
// ---- where used
{
  const w = U.whereUsed(M, 'cust'), kinds = w.uses.map(u => u.kind);
  assert.strictEqual(w.title, 'Entity Customer'); for (const k of ['relationship', 'column', 'view', 'concept', 'flow']) assert.ok(kinds.includes(k) || k === 'view', k + ': ' + kinds);
  assert.ok(w.uses.some(u => /Customer → Customer Order/.test(u.label)) && w.uses.some(u => /Customer Order\.Customer_Id is a foreign key to this entity/.test(u.label)) && w.uses.some(u => /lower\(email\)/.test(u.label)));
  assert.ok(w.tree && Array.isArray(w.tree.groups) && Array.isArray(w.tree.subs) && w.tree.physical.length >= 1 && w.tree.physical.every(p => p.table && p.name), 'the model tree: groups, sub models and one table row per physical model');
  assert.deepStrictEqual(w.tree.physical.map(p => p.table), w.tree.physical.map(() => 'Customer'), 'the table name per physical model');
  const prod = U.whereUsed(M, 'prod'); assert.ok(prod.uses.some(u => u.kind === 'view' && /Expensive Products/.test(u.label)), 'a view that selects from the table');
  const col = U.whereUsed(M, att(M, 'cust', 'Id').id); assert.ok(/^Column Customer\.Id/.test(col.title) && col.uses.some(u => /references it/.test(u.label)), 'a key column: who references it');
  assert.deepStrictEqual(col.uses.filter(u => /references it/.test(u.label)).map(u => u.label), ['Customer Order.Customer_Id references it', 'Person.Customer_Id references it'], 'each referencing column once, not once per relationship in the model');
  assert.ok(U.whereUsed(M, att(M, 'cust', 'Email').id).uses.some(u => u.kind === 'flow'));
  assert.strictEqual(U.whereUsed(M, 'nope'), null); assert.deepStrictEqual(U.whereUsed(M, 'stu').uses.filter(u => u.kind === 'view'), []);
  // a name with regex characters does not break the view search
  find(M, 'prod').n = 'a.b(c)'; assert.doesNotThrow(() => U.whereUsed(M, 'prod'));
}
// ---- sub models: created from ids at their main-diagram positions, edited, related objects, metadata CSV
{
  const N = sample(), d = m.createSubmodel(N, 'Sales', ['cust', 'ord', 'nope']);
  assert.deepStrictEqual(d.objs.map(o => o.id), ['cust', 'ord'], 'unknown ids are ignored'); assert.deepStrictEqual(d.objs.map(o => [o.x, o.y]), [[find(N, 'cust').x, find(N, 'cust').y], [find(N, 'ord').x, find(N, 'ord').y]]); assert.strictEqual(m.validate(N), null);
  d.objs[0].x = 999; m.setSubmodelMembers(N, d.id, ['cust', 'prod']); assert.strictEqual(d.objs.find(o => o.id === 'cust').x, 999, 'a member that stays keeps its own position'); assert.deepStrictEqual(d.objs.map(o => o.id), ['cust', 'prod']);
  assert.deepStrictEqual(m.relatedOf(N, ['cust']).sort(), ['ord', 'person']); assert.deepStrictEqual(m.relatedOf(N, ['cust', 'ord', 'person']).sort(), ['line', 'party'], 'only what is not already in');
  assert.strictEqual(m.setSubmodelMembers(N, 'missing', ['cust']), null); m.setSubmodelMembers(N, d.id, ['cust', 'cust']); assert.strictEqual(d.objs.length, 1, 'no duplicates');
  const csv = U.submodelCsv(N, d), rows = csv.trim().split('\n'); assert.strictEqual(rows[0], '"Sub model","Entity","Table","Column","Physical column","Type","Key","Nullable","Description"'); assert.strictEqual(rows.length - 1, find(N, 'cust').a.length); assert.ok(rows[1].startsWith('"Sales","Customer","Customer","Id"'));
  att(N, 'cust', 'Email').d = '=HYPERLINK("x")'; assert.ok(U.submodelCsv(N, d).includes('"\'=HYPERLINK(""x"")"'), 'formula cells are defanged'); assert.strictEqual(U.submodelCsv(N, null).trim().split('\n').length - 1, N.e.reduce((n, e) => n + e.a.length, 0), 'no sub model: the whole model');
  m.delEntity(N, 'cust'); assert.ok(!d.objs.some(o => o.id === 'cust'), 'deleting an entity takes it out of every sub model'); assert.strictEqual(m.validate(N), null);
}
console.log('usage ok');
