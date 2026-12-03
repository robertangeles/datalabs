// run: node test/entities.test.js — entity numbering, name rules, key display and display levels
const assert = require('assert');
const m = require('../model.js'), DG = require('../diagram.js'), REPO = require('../repo.js');
const ent = (id, n, a = [], o = {}) => ({ id, n, x: 0, y: 0, a, ...o });
const at = (id, n, o = {}) => ({ id, n, t: 'CHAR(10)', pk: false, ...o });
const mk = (...e) => ({ e, r: [] });
const text = (svg, id) => { const i = svg.indexOf(`data-e="${id}"`); return svg.slice(svg.indexOf('>', i) + 1, svg.indexOf('</g>', i)).replace(/<[^>]+>/g, '|').replace(/\s*\|[\s|]*/g, '|'); };

// ---- a model-wide counter that never goes back: Entity<n> and PK<n>
{
  const M = mk();
  assert.strictEqual(m.newEntNo(M), 1); M.e.push(ent('a', 'Entity1', [], { no: 1 }));
  assert.strictEqual(m.newEntNo(M), 2); M.e.push(ent('b', 'Entity2', [], { no: 2 }));
  M.e = M.e.filter(e => e.id !== 'a');
  assert.strictEqual(m.newEntNo(M), 3, 'Entity1 is not reused');
  M.e.push(ent('c', 'Entity3', [], { no: 3 })); M.e = M.e.filter(e => e.id !== 'c'); // the highest goes: still not reused
  assert.strictEqual(m.newEntNo(M), 4);
  const old = mk(ent('x', 'Entity7'), ent('y', 'Customer')); // a model saved before the counters: start above the highest EntityN
  assert.strictEqual(m.newEntNo(old), 8);
  // constraint numbers: deleting the highest and adding another never hands the number out twice
  const P = mk(ent('p', 'P', [at('p1', 'id', { pk: true })]), ent('q', 'Q', [at('q1', 'id', { pk: true })]), ent('s', 'S', [at('s1', 'id', { pk: true })]));
  m.addRel(P, 'p', 'q'); m.addRel(P, 'q', 's'); m.syncFks(P);
  assert.deepStrictEqual(P.e.map(e => e.no), [1, 2, 3]); assert.deepStrictEqual(P.r.map(r => r.no), [1, 2]);
  m.delEntity(P, 's'); P.e.push(ent('t', 'T', [at('t1', 'id', { pk: true })])); m.addRel(P, 'q', 't'); m.syncFks(P);
  assert.strictEqual(P.e.find(e => e.id === 't').no, 4, 'the number of the deleted entity is not reused'); assert.strictEqual(P.r[P.r.length - 1].no, 3, 'nor the relationship number');
  assert.deepStrictEqual(P.seq, { e: 4, r: 3 });
  assert.strictEqual(m.validate(P), null);
}

// ---- entity names: unique ignoring case, at most Model Options > Max Entity Name Length (default 65)
{
  const M = mk(ent('a', 'Customer'), ent('b', 'Order'));
  const dup = 'Another entity already has this name.\nEnter a different name.';
  assert.strictEqual(m.entNameProblem(M, 'customer', 'b'), dup); assert.strictEqual(m.entNameProblem(M, 'CUSTOMER', 'b'), dup);
  assert.strictEqual(m.entNameProblem(M, 'Customer', 'a'), null, 'an entity may keep its own name');
  assert.strictEqual(m.entNameProblem(M, 'Customer Order', 'b'), null); assert.strictEqual(m.entNameProblem(M, '1st Order-A&B/C (x) ;,.%#@!', 'b'), null);
  assert.strictEqual(m.entNameProblem(M, 'x'.repeat(65), 'b'), null);
  assert.ok(/^ERROR: The entity name is too long\.\nAn entity name can have at most 65 characters\./.test(m.entNameProblem(M, 'x'.repeat(66), 'b')));
  M.opt = { entNameLen: 10 }; assert.ok(/can have at most 10 characters\./.test(m.entNameProblem(M, 'x'.repeat(11), 'b'))); assert.strictEqual(m.entNameProblem(M, 'x'.repeat(10), 'b'), null);
  assert.strictEqual(m.validate(M), null); M.opt = { entNameLen: 300 }; assert.strictEqual(m.validate(M), 'bad model options'); M.opt = { entNameLen: 0 }; assert.strictEqual(m.validate(M), null);
  delete M.opt; M.seq = { e: -1 }; assert.strictEqual(m.validate(M), 'bad counters');
}

// ---- the counters and the option round trip through the repository format
{
  const M = mk(ent('a', 'Customer', [at('a1', 'id', { pk: true })], { no: 5 })); M.opt = { entNameLen: 100 }; M.seq = { e: 9, r: 2 };
  const back = REPO.fromFiles(REPO.toFiles(M)).model;
  assert.deepStrictEqual([back.opt, back.seq], [M.opt, M.seq]);
}

// ---- how an entity is drawn: levels and options
{
  const M = mk(ent('c', 'Customer', [at('i', 'Customer Id', { pk: true }), at('em', 'Email'), at('rg', 'Region'), at('ln', 'Last Name', { dom: 'd1' }), at('od', 'Order Date', { uq: true, nn: true })],
    { no: 2, d: 'A customer is a buyer.', note: 'Note text here.', ak: [{ id: 'k1', n: 'MyAK', cols: ['rg', 'em'] }], idx: [{ id: 'k2', n: 'MyIE', cols: ['em', 'ln'], uq: false }] }));
  M.domains = [{ id: 'd1', n: 'Status Code', t: 'DECIMAL(8,2)' }];
  const c = (o = {}) => ({ M, dg: null, phys: false, target: 'postgres', ...o });
  const row = (o, n) => text(DG.render(c(o)), 'c').split('|').filter(Boolean).join(' ');
  // no invented markers any more
  const plain = DG.render(c()); assert.ok(!/ \*<|\(U\)/.test(plain), 'no " *" for NOT NULL and no "(U)" for unique'); assert.ok(!plain.includes('(PK)'), '(PK) only at the physical level');
  // the options add their columns, in this order: Domain, Datatype, Null Option, then the key tags
  const all = row({ dom: true, nul: true, akt: true, iet: true });
  assert.ok(all.includes('Region CHAR(10) NULL (AK1:1)'), all); assert.ok(all.includes('Email CHAR(10) NULL (AK1:2) (IE1:1)'), all);
  assert.ok(all.includes('Last Name (Status Code) DECIMAL(8,2) NULL (IE1:2)'), all); assert.ok(all.includes('Customer Id CHAR(10) NOT NULL'), all); assert.ok(all.includes('Order Date CHAR(10) NOT NULL'), all);
  assert.ok(!row({ akt: false, iet: true }).includes('AK1'), 'the Alternate Key option is separate'); assert.ok(!row({ nul: false }).includes('NULL'));
  // key tags number the keys of each type in order, whatever their names
  M.e[0].ak.push({ id: 'k3', n: 'Second', cols: ['rg'] }); assert.ok(row({ akt: true }).includes('Region CHAR(10) (AK1:1) (AK2:1)')); M.e[0].ak.pop();
  // levels
  const phys = row({ detail: 'physical', nul: true }); assert.ok(phys.includes('Customer Id (PK) CHAR(10) NOT NULL'), phys);   assert.ok(!DG.render(c({ detail: 'physical' })).includes('class="dv"'), 'one compartment at the physical level');
  assert.ok(DG.render(c()).includes('class="dv"'), 'key compartment and the rest by default');
  const ent1 = row({ detail: 'names' }); assert.strictEqual(ent1, 'Customer'); assert.ok(DG.H(M.e[0], c({ detail: 'names' })) < DG.H(M.e[0], c({ detail: 'keys' })));
  assert.strictEqual(row({ detail: 'keys' }), 'Customer Customer Id CHAR(10)');
  assert.strictEqual(row({ detail: 'definition' }), 'Customer A customer is a buyer.'); assert.strictEqual(row({ detail: 'note' }), 'Customer Note text here.');
  // All Keys: the primary key, and of the others only foreign keys (members of alternate keys are not shown)
  const ch = ent('o', 'Order', [at('oi', 'Order Id', { pk: true }), at('f', 'Customer Id', { fk: { rel: 'r1', ref: 'i' } }), at('x', 'Other')]); M.e.push(ch); M.r.push({ id: 'r1', p: 'c', c: 'o', card: '1:N' });
  const ak = text(DG.render(c({ detail: 'allkeys' })), 'o'); assert.ok(ak.includes('Customer Id (FK)') && !ak.includes('Other'), ak); assert.ok(!text(DG.render(c({ detail: 'allkeys' })), 'c').includes('Email'));
  assert.ok(!text(DG.render(c({ detail: 'keys' })), 'o').includes('Customer Id (FK)'), 'Primary Key Only hides a foreign key that is not part of the key');
  // Indexes compartment, name compartment, bitmaps, shadow
  const ix = row({ idxc: true }); assert.ok(ix.includes('PK2') && ix.includes('MyAK (AK1)') && ix.includes('MyIE (IE1)'), ix);
  assert.ok(DG.render(c({ bmp: false })).indexOf('href="#k-pk"') < 0 && DG.render(c()).includes('href="#k-pk"'));
  assert.ok(DG.render(c({ shadow: true })).includes('opacity=".25"')); assert.ok(DG.render(c({ ncomp: true })).includes('style="fill:#fff"'));
  // a box is as wide as its widest row with every column on
  const w0 = DG.wOf(c(), M.e[0]), w1 = DG.wOf(c({ dom: true, nul: true, akt: true, iet: true }), M.e[0]); assert.ok(w1 > w0);
}
{ // the stored numbers become part of SQL and markup: a model file cannot smuggle anything through them
  const mk = () => ({ e: [{ id: 'a', n: 'A', x: 0, y: 0, a: [{ id: 'a1', n: 'id', t: 'INTEGER', pk: true }] }], r: [] });
  const ok = mk(); ok.e[0].no = 3; assert.strictEqual(m.validate(ok), null);
  for (const bad of ['<img src=x onerror=1>', '1; DROP TABLE a', 1.5, 0, -1, 1e12, null]) { const M = mk(); M.e[0].no = bad; assert.strictEqual(m.validate(M), 'bad constraint number', String(bad)); }
  const R = mk(); R.e.push({ id: 'b', n: 'B', x: 0, y: 0, a: [{ id: 'b1', n: 'id', t: 'INTEGER', pk: true }] }); const r = m.addRel(R, 'a', 'b'); r.no = 'x'; assert.strictEqual(m.validate(R), 'bad constraint number', 'relationship numbers too');
}
console.log('entities ok');
