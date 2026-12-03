// run: node test/concept.test.js — the conceptual level and its links to the logical one (pure model code; the page and files are covered elsewhere).
const assert = require('assert');
const m = require('../model.js'), REPO = require('../repo.js');
const { sample, clone, find } = require('./fixtures');

// ---- generate concepts from a logical model: one per entity, one per relationship, all linked
{
  const M = sample(), n = m.genConcepts(M);
  assert.deepStrictEqual(n, { concepts: M.e.length, rels: M.r.length });
  assert.ok(M.concepts.every(c => c.e && m.ent(M, c.e).n === c.n), 'every concept is linked and carries the entity name');
  assert.ok(M.crels.every(r => r.r && M.r.some(x => x.id === r.r)), 'every concept relationship is linked');
  assert.strictEqual(m.validate(M), null);
  assert.deepStrictEqual(m.genConcepts(M), { concepts: 0, rels: 0 }, 'running it again adds nothing');
  const sub = M.crels.find(r => r.sub); assert.ok(sub, 'a subtype relationship keeps its kind'); assert.strictEqual(M.crels.find(r => r.card === 'N:M').card, 'N:M');
  // a rename or a new description on the logical side reaches the concept at the next sync; and a new entity gets a concept on the next generate
  find(M, 'cust').n = 'Client'; find(M, 'cust').d = 'Someone who buys'; assert.ok(m.syncConcepts(M) >= 2);
  const c = M.concepts.find(x => x.e === 'cust'); assert.strictEqual(c.n, 'Client'); assert.strictEqual(c.d, 'Someone who buys');
  delete find(M, 'cust').d; m.syncConcepts(M); assert.strictEqual(M.concepts.find(x => x.e === 'cust').d, undefined, 'removing the description removes it from the concept');
  M.e.push({ id: 'newe', n: 'Warehouse', x: 0, y: 0, a: [{ id: 'nw', n: 'id', t: 'INTEGER', pk: true }] });
  assert.deepStrictEqual(m.genConcepts(M), { concepts: 1, rels: 0 });
  // deleting the entity unlinks the concept but keeps it (it becomes a placeholder), and the link of a deleted relationship is dropped
  m.delEntity(M, 'newe'); const orphan = M.concepts.find(x => x.n === 'Warehouse'); assert.ok(orphan && orphan.e === undefined, 'the concept survives as a placeholder');
  const rel = M.r.find(r => r.p === 'cust' && r.c === 'ord'); m.delRel(M, rel.id); assert.ok(!M.crels.some(r => r.r === rel.id) && M.crels.some(r => !r.r), 'the concept relationship stays, unlinked');
  assert.strictEqual(m.validate(M), null);
  // deleting a concept removes its relationships but never the entity
  const cc = M.concepts.find(x => x.e === 'prod'); const before = M.e.length; m.delConcept(M, cc.id);
  assert.ok(!M.crels.some(r => r.a === cc.id || r.b === cc.id)); assert.strictEqual(M.e.length, before, 'the logical entity is untouched'); assert.strictEqual(m.validate(M), null);
}

// ---- realize: concepts that have no entity get one; relationships between them become logical relationships
{
  const M = { v: 2, target: 'postgres', e: [], r: [] };
  const cu = m.addConcept(M, 'Customer', { d: 'A buyer' }), pr = m.addConcept(M, 'Product'), or = m.addConcept(M, 'Order');
  assert.ok(m.addCrel(M, cu.id, or.id, { card: '1:N', v1: 'places', v2: 'is placed by' })); assert.ok(m.addCrel(M, or.id, pr.id, { card: 'N:M', v1: 'contains', v2: 'is part of' }));
  assert.strictEqual(m.addCrel(M, cu.id, 'nope'), null); assert.ok(m.addCrel(M, cu.id, cu.id, { v1: 'refers' }), 'a recursive relationship is allowed'); M.crels.pop();
  assert.strictEqual(m.validate(M), null);
  const r = m.realize(M); assert.deepStrictEqual([r.entities, r.rels, r.skipped], [3, 2, []]);
  assert.strictEqual(m.validate(M), null); assert.deepStrictEqual(M.e.map(e => e.n).sort(), ['Customer', 'Order', 'Product']);
  assert.ok(M.concepts.every(c => c.e) && M.crels.every(x => x.r), 'everything is linked afterwards');
  const cust = M.e.find(e => e.n === 'Customer'); assert.strictEqual(cust.d, 'A buyer'); assert.ok(M.e.find(e => e.n === 'Order').a.some(a => a.fk && a.n.startsWith('Customer')), 'the 1:N relationship made a foreign key column');
  assert.deepStrictEqual(m.realize(M), { entities: 0, rels: 0, skipped: [] }, 'idempotent');
  // names stay one thing: renaming through the concept is renaming the entity (the page writes both; sync makes a stale one follow)
  cust.n = 'Client'; m.syncConcepts(M); assert.strictEqual(M.concepts.find(c => c.e === cust.id).n, 'Client');
}

// ---- validation: a link may not point at nothing, be shared, or hide odd text
{
  const base = () => { const M = sample(); m.genConcepts(M); return M; };
  const bad = (f, re, msg) => { const M = base(); f(M); const e = m.validate(M); assert.ok(e && re.test(e), `${msg}: ${e}`); };
  bad(M => { M.concepts[0].e = 'nope'; }, /concept is linked to an entity/, 'link to a missing entity');
  bad(M => { M.concepts[1].e = M.concepts[0].e; }, /concept is linked to an entity/, 'two concepts, one entity');
  bad(M => { M.crels[0].r = 'nope'; }, /linked to a relationship/, 'link to a missing relationship');
  bad(M => { M.crels[0].a = 'nope'; }, /bad concept relationship/, 'dangling end');
  bad(M => { M.crels[0].card = '2:3'; }, /cardinality/, 'unknown cardinality');
  bad(M => { M.crels[0].v1 = 'x\u0000y'; }, /verb phrase/, 'control characters in a verb');
  bad(M => { M.concepts[0].n = 'a\nb'; }, /bad concept/, 'control characters in a name');
  bad(M => { M.concepts[0].d = 'one\nGO\ntwo'; }, /bad concept/, 'a description that a SQL client would run as a command');
  bad(M => { M.concepts[0].id = M.e[0].id; }, /bad concept/, 'an id used by an entity');
  bad(M => { M.concepts = {}; }, /bad concepts/, 'not a list');
}

// ---- files: one file per concept and relationship, positions in their own file, and a stale link is cleaned on load
{
  const M = sample(); m.genConcepts(M); M.concepts[0].x = 11; M.concepts[0].y = 22;
  const files = REPO.toFiles(M), paths = [...files.keys()];
  assert.ok(paths.some(p => /^concepts\/[\w-]+\.json$/.test(p)) && paths.some(p => /^crels\/[\w-]+\.json$/.test(p)) && paths.includes('layout/concepts.json'));
  assert.ok(!files.get(`concepts/${M.concepts[0].id}.json`).includes('"x"'), 'a concept file holds no coordinates: moving a box never conflicts with editing it');
  const back = REPO.fromFiles(files).model; assert.deepStrictEqual(back.concepts.map(c => [c.id, c.n, c.e, c.x, c.y]).sort(), M.concepts.map(c => [c.id, c.n, c.e, c.x, c.y]).sort()); assert.deepStrictEqual(back.crels.length, M.crels.length);
  const gone = new Map(files); gone.delete('entities/cust.json');
  assert.throws(() => REPO.fromFiles(gone), /./, 'a repository whose entity is missing but whose relationships still point at it is refused (unchanged rule)');
  const noC = sample(); assert.ok(![...REPO.toFiles(noC).keys()].some(p => p.startsWith('concepts/') || p === 'layout/concepts.json'), 'a model without concepts writes none');
  assert.ok(REPO.isManaged('layout/concepts.json') && REPO.isManaged('concepts/ab12.json') && REPO.isManaged('crels/ab12.json'));
}
console.log('concept ok');
