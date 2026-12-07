// Subtype clusters, views and view relationships, PostgreSQL inheritance, referential actions, Logical Only / Do Not Generate.
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), DG = require('../diagram.js'), REPO = require('../repo.js'), R = require('../report.js');
const E = (id, n, key) => ({ id, n, x: 0, y: 0, a: key === false ? [] : [{ id: id + 'k', n: key || n + ' Id', t: 'CHAR(10)', pk: true }] });
const mk = (...es) => { const M = { v: 2, target: 'postgres', e: es, r: [], views: [] }; m.syncFks(M); return M; };
const hasN = (s, x) => has(s.replace(/ +/g, ' '), x.replace(/ +/g, ' ')), has = (s, x) => assert.ok(s.includes(x), `missing: ${x}\n--- in ---\n${s}`), lacks = (s, x) => assert.ok(!s.includes(x), `unexpected: ${x}\n--- in ---\n${s}`);
const animals = () => { const M = mk(E('an', 'Animal'), E('dog', 'Dog', false), E('cat', 'Cat', false), E('bird', 'Bird', false), E('fish', 'Fish', 'Fish Id'), E('eel', 'Eel', false)); M.e[0].a.push({ id: 'akind', n: 'Kind', t: 'CHAR(10)', pk: false }); return M; };
const a = (M, id, n) => M.e.find(e => e.id === id).a.find(x => x.n === n);

// ---- clusters: create, defaults, FK key propagation
{
  const M = animals();
  const r1 = m.addSubtypes(M, 'an', ['dog'], { type: 'c' }), r2 = m.addSubtypes(M, 'an', ['cat'], { type: 'i' });
  assert.ok(r1.sc && r2.sc && M.sc.length === 2, 'two clusters under one supertype, no message');
  assert.deepStrictEqual([r1.sc.type, r1.sc.mem, r2.sc.type, r2.sc.mem], ['c', 'i', 'i', 'i'], 'both menu items default to Inclusive');
  const link = r1.rels[0]; assert.ok(link.sc === r1.sc.id && link.ident && link.card === '1:1' && !link.opt && link.sub === undefined);
  { const f = a(M, 'dog', 'Animal Id'); assert.ok(f.fk && f.pk && f.fk.ref === M.e[0].a[0].id, 'the child gets the supertype key as FK and PK, with the same name'); }
  assert.strictEqual(m.validate(M), null);
  // a chain: a subtype is the supertype of another cluster, the root key propagates unchanged
  const ch = m.addSubtypes(M, 'cat', ['eel']); assert.ok(ch.sc); assert.ok(a(M, 'eel', 'Animal Id').pk, 'Eel got Animal Id through the chain');
  assert.strictEqual(m.clusterText(r1.sc), 'Complete, Inclusive');
  // refusals, in order
  assert.deepStrictEqual(m.addSubtypes(M, 'dog', ['eel']), { error: 'This entity is already a member of another subtype group.' }, 'a member of another cluster (before the key check)');
  assert.deepStrictEqual(m.addSubtypes(M, 'eel', ['an']), { silent: true }, 'a cycle (the root ancestor) is refused with no message');
  assert.deepStrictEqual(m.addSubtypes(M, 'an', ['an']), { silent: true }, 'an entity cannot be its own subtype');
  assert.ok(/^Only an entity without primary keys can be a subtype\./.test(m.addSubtypes(M, 'an', ['fish']).error), 'an entity with a key of its own');
  assert.ok(/^Only an entity without primary keys/.test(m.addSubtypes(M, 'eel', ['fish']).error));
  assert.strictEqual(M.sc.length, 3, 'nothing was created by a refusal');
  // Ctrl+click: one cluster with several subtypes; the cluster symbol then Identifying adds one
  const N = animals(), g = m.addSubtypes(N, 'an', ['dog', 'cat'], { type: 'c', mem: 'x' }); assert.deepStrictEqual([N.sc.length, g.rels.length, N.sc[0].mem], [1, 2, 'x']);
  assert.ok(m.addToCluster(N, N.sc[0].id, 'bird').rels && N.r.filter(r => r.sc === N.sc[0].id).length === 3 && a(N, 'bird', 'Animal Id').fk);
}

// ---- discriminator, delete a link, delete a cluster
{
  const M = animals(); const { sc, rels } = m.addSubtypes(M, 'an', ['dog', 'cat']);
  m.setCluster(M, sc.id, { disc: 'akind', mem: 'x', type: 'c' }); assert.deepStrictEqual([sc.disc, sc.mem, sc.type], ['akind', 'x', 'c']);
  m.setCluster(M, sc.id, { disc: 'nope' }); assert.strictEqual(sc.disc, undefined, 'a discriminator must be an attribute of the supertype'); m.setCluster(M, sc.id, { disc: 'akind' });
  assert.strictEqual(m.validate(M), null); M.sc[0].disc = 'dogk'; assert.ok(/discriminator/.test(m.validate(M))); M.sc[0].disc = 'akind';
  m.delAttr(M, 'akind'); assert.strictEqual(M.sc[0].disc, undefined, 'deleting the discriminator attribute clears it');
  // delete one link: the other stays; the last one takes the cluster with it and the child loses the inherited key
  m.removeFromCluster(M, rels[0].id); m.syncFks(M); assert.ok(M.sc.length === 1 && !a(M, 'dog', 'Animal Id'));
  m.removeFromCluster(M, rels[1].id); m.syncFks(M); assert.ok(!M.sc && !a(M, 'cat', 'Animal Id'), 'the cluster goes with its last child');
  // Make Foreign Keys Native: the child keeps the key as a plain PK and can never join a cluster
  const N = animals(), g = m.addSubtypes(N, 'an', ['bird']); m.removeFromCluster(N, g.rels[0].id, { native: true }); m.syncFks(N);
  assert.ok(a(N, 'bird', 'Animal Id').pk && !a(N, 'bird', 'Animal Id').fk && !N.sc); assert.ok(m.addSubtypes(N, 'an', ['bird']).error);
  // Delete Subtype Cluster: every child loses the key, and what depended on it (a chain)
  const D = animals(), c1 = m.addSubtypes(D, 'an', ['dog', 'cat']), c2 = m.addSubtypes(D, 'cat', ['eel']); m.addSubtypes(D, 'an', ['bird']);
  assert.ok(a(D, 'eel', 'Animal Id')); m.delCluster(D, c1.sc.id);
  assert.ok(!a(D, 'dog', 'Animal Id') && !a(D, 'cat', 'Animal Id') && !a(D, 'eel', 'Animal Id'), 'children and downstream FKs are gone');
  assert.ok(D.sc.length === 2 && D.sc.some(c => c.id === c2.sc.id) && a(D, 'bird', 'Animal Id'), 'the other clusters stay (the chain cluster too)');
  m.addSubtypes(D, 'an', ['cat']); m.syncFks(D); assert.ok(a(D, 'eel', 'Animal Id'), 'propagation follows the chain when the supertype regains a cluster to Cat');
}

// ---- a subtype that gets a key of its own: the cluster dissolves into an identifying relationship with a composite key
{
  const M = animals(); m.addSubtypes(M, 'an', ['dog', 'cat']); const dog = M.e.find(e => e.id === 'dog');
  dog.a.push({ id: 'dc', n: 'Dog Code', t: 'CHAR(10)', pk: true }); m.syncFks(M);
  const l = M.r.find(r => r.c === 'dog');
  assert.ok(!l.sc && l.ident && l.card === '1:N' && l.cd === undefined && m.relCard(l) === 'zm', 'a plain identifying relationship, one to zero or more');
  assert.deepStrictEqual(dog.a.filter(x => x.pk).map(x => x.n), ['Animal Id', 'Dog Code'], 'composite key: the FK stays a key attribute');
  assert.ok(M.sc.length === 1 && M.r.find(r => r.c === 'cat').sc, 'the other member is untouched');
  assert.strictEqual(m.validate(M), null);
  assert.ok(m.SUB_OWN_KEY_WARNING.includes('turns the subtype relationship into an identifying relationship'));
}

// ---- migration of the old flag (sub 'x' | 'i'): one-member clusters, same SQL, idempotent, repo round trip
{
  const base = mk(E('p', 'Party', 'Party Id'), E('q', 'Person', false), E('z', 'Org', false)); m.addRel(base, 'p', 'q', { sub: 'x' }); m.addRel(base, 'p', 'z', { sub: 'i' });
  const was = ddl.sql(base), O = JSON.parse(JSON.stringify(base)); // the same model as an old file wrote it: a flag on the relationship, no clusters
  for (const r of O.r) { r.sub = base.sc.find(c => c.id === r.sc).mem; delete r.sc; } delete O.sc; assert.strictEqual(m.validate(O), null, 'an old file is valid');
  m.syncFks(O);
  assert.ok(O.sc.length === 2 && O.r.every(r => r.sub === undefined && O.sc.some(c => c.id === r.sc)), 'each old subtype relationship is a one-member cluster');
  assert.deepStrictEqual(O.sc.map(c => [c.type, c.mem]), [['c', 'x'], ['i', 'i']]);
  const again = JSON.stringify(O); m.syncFks(O); assert.strictEqual(JSON.stringify(O), again, 'idempotent');
  assert.strictEqual(ddl.sql(O), was, 'the exported SQL does not change'); assert.strictEqual(m.validate(O), null);
  const back = REPO.fromFiles(REPO.toFiles(O)).model; const byId = (x, y) => (x.id < y.id ? -1 : 1); assert.deepStrictEqual([...back.sc].sort(byId), [...O.sc].sort(byId)); assert.deepStrictEqual([...back.r].sort(byId), [...O.r].sort(byId));
  assert.ok([...REPO.toFiles(O).keys()].some(k => k.startsWith('subtypes/')));
  // the old API still works for macros: addRel with sub, setSub
  const S = mk(E('x', 'Party', 'Party Id'), E('y', 'Person', 'Person Id')); const r = m.addRel(S, 'x', 'y', { card: '1:1', ident: true, sub: 'i' });
  assert.ok(r.sc && !r.sub && m.clusterOf(S, r.sc).mem === 'i' && !S.e[1].a.some(k => k.n === 'Person Id' && k.pk && !k.fk), 'the subtype\'s own key became an ordinary column');
  assert.ok(m.pruneClusters && (m.setSub(S, r.id, null), !r.sc && !S.sc));
}

// ---- copy / paste carry clusters; delete entity prunes
{
  const M = animals(); const { sc } = m.addSubtypes(M, 'an', ['dog', 'cat'], { mem: 'x' }); m.setCluster(M, sc.id, { disc: 'akind' });
  const clip = m.copyEntities(M, ['an', 'dog', 'cat']), N = mk(); const ids = m.pasteEntities(N, clip, 10, 10); m.syncFks(N);
  assert.ok(N.sc.length === 1 && N.sc[0].id !== sc.id && N.sc[0].mem === 'x' && N.sc[0].disc && N.r.filter(r => r.sc === N.sc[0].id).length === 2 && ids.length === 3 && m.validate(N) === null, 'pasted with its cluster');
  m.delEntity(M, 'an'); assert.ok(!M.sc && M.r.length === 0, 'deleting the supertype deletes the cluster'); assert.strictEqual(m.validate(M), null);
}

// ---- diagram: symbols per notation, absent in the physical view
{
  const M = animals(); const c1 = m.addSubtypes(M, 'an', ['dog'], { type: 'c', mem: 'i' }); m.addSubtypes(M, 'an', ['cat'], { type: 'i', mem: 'x' });
  [['an', 100, 0], ['dog', 0, 300], ['cat', 260, 300]].forEach(([id, x, y]) => { const e = M.e.find(q => q.id === id); e.x = x; e.y = y; }); m.setCluster(M, c1.sc.id, { disc: 'akind' });
  const ctx = o => ({ M, dg: null, phys: false, target: 'postgres', ...o });
  const ie = DG.render(ctx()), count = (s, re) => (s.match(re) || []).length;
  assert.strictEqual(count(ie, /data-sc="/g), 2, 'one symbol per cluster'); assert.ok(/marker-end="url\(#mk-arrow\)"/.test(ie), 'IE: a filled arrowhead into the supertype');
  assert.strictEqual(count(ie, /<path d="M[\d.]+ [\d.]+A8 8 0 0 1/g), 2, 'IE: a dome'); assert.strictEqual(count(ie, /stroke-width="1"/g), 1, 'IE: an X inside the dome of the Exclusive cluster only');
  assert.ok(/class="disc"[^>]*>Kind</.test(ie), 'the discriminator is printed beside the symbol'); assert.ok(/font-weight="700"[^>]*>Kind</.test(ie));
  const id = DG.render(ctx({ notation: 'idef1x' })); assert.ok(!/url\(#mk-arrow\)/.test(id), 'IDEF1X: no arrowhead'); assert.strictEqual(count(id, /<circle [^>]*r="6"/g), 2, 'IDEF1X: an open circle');
  assert.ok(/M[\d.]+ [\d.]+H[\d.]+M[\d.]+ [\d.]+H[\d.]+" fill="none"/.test(id), 'IDEF1X: Complete has two bars'); assert.ok(/<path d="M[\d.]+ [\d.]+H[\d.]+" fill="none"/.test(id), 'IDEF1X: Incomplete has one bar');
  assert.ok(/data-sc=/.test(DG.render(ctx({ notation: 'filtered' }))), 'Filtered IE draws it like IE');
  const ph = DG.render(ctx({ phys: true })); assert.ok(!/data-sc=/.test(ph) && /<text class="card"[^>]*>Z</.test(ph), 'physical: plain identifying relationships with cardinality Z, no symbol');
  const link = M.r.find(r => r.sc); assert.ok(DG.relGeom(ctx(), link).d.startsWith('M'), 'a subtype line starts at the symbol');
  assert.ok(!/marker-end="url\(#mk-(cfoot|bfoot|barE)\)"/.test(DG.relGroup(ctx(), link)), 'no cardinality symbols on a subtype line');
  assert.strictEqual(DG.clusters(ctx({ M: { ...M, sc: [{ ...M.sc[0], p: 'nope' }] } })).length, 0);
}

// ---- physical generation: identifying with PK = FK (default), or INHERITS
{
  const M = animals(); m.addSubtypes(M, 'an', ['cat', 'dog']); M.e.find(e => e.id === 'cat').no = 3;
  const def = ddl.tableDdl(M, 'cat', 'postgres');
  hasN(def, 'CREATE TABLE "Cat"(\n    "Animal Id"  character(10)  NOT NULL,\n    CONSTRAINT "PK3" PRIMARY KEY ("Animal Id"),\n    CONSTRAINT "RefAnimal'); has(def, 'FOREIGN KEY ("Animal Id")\n    REFERENCES "Animal"("Animal Id")'); lacks(def, 'INHERITS'); lacks(def, 'UNIQUE');
  M.subinh = true; const inh = ddl.tableDdl(M, 'cat', 'postgres');
  has(inh, 'CREATE TABLE "Cat"(\n    CONSTRAINT "PK3" PRIMARY KEY ("Animal Id")\n) INHERITS ("Animal")\n;'); lacks(inh, 'FOREIGN KEY'); lacks(inh, '"Animal Id"  character'); lacks(inh, 'NOT NULL');
  const full = ddl.sql(M, 'postgres'); assert.ok(full.indexOf('CREATE TABLE "Animal"') < full.indexOf('CREATE TABLE "Cat"'), 'the parent first'); lacks(full, 'FOREIGN KEY');
  assert.ok(!ddl.sql(M, 'mysql').includes('INHERITS'), 'PostgreSQL only');
  assert.strictEqual(m.validate(M), null);
  // a relationship's own Inherits box (identifying, with an own key): only the own key, the inherited column is not declared, no FOREIGN KEY
  const D = animals(); m.addRel(D, 'an', 'fish', { ident: true }); D.r[0].inh = true;
  const out = ddl.tableDdl(D, 'fish', 'postgres'); hasN(out, 'CREATE TABLE "Fish"(\n    "Fish Id"  character(10)  NOT NULL,\n    CONSTRAINT "PK5" PRIMARY KEY ("Fish Id")\n) INHERITS ("Animal")'); lacks(out, '"Animal Id"'); lacks(out, 'FOREIGN KEY');
  D.r[0].inh = 'yes'; assert.ok(/bad relationship inh/.test(m.validate(D)));
  // eslint-disable-next-line no-unused-vars -- ph (the physical render before inh is set) is never checked: a check to add
  const ph = DG.render({ M: D, phys: true, target: 'postgres', dg: null }); D.r[0].inh = true; assert.ok(/marker-start="url\(#mk-triS\)"/.test(DG.render({ M: D, phys: true, target: 'postgres', dg: null })), 'a hollow triangle at the parent end'); assert.ok(!/triS/.test(DG.render({ M: D, phys: false, target: 'postgres', dg: null })), 'only in the physical model');
}

// ---- referential actions
{
  const M = mk(E('c', 'Cust'), E('o2', 'Ord2'), E('o3', 'Ord3'), E('o1', 'Ord1')); const r2 = m.addRel(M, 'c', 'o2'), r3 = m.addRel(M, 'c', 'o3'); m.addRel(M, 'c', 'o1');
  r2.trg = { p: { u: 'R', d: 'C' } }; r3.trg = { p: { u: 'C', d: 'SN' } }; M.e.forEach((e, i) => { e.no = i + 1; }); M.r.forEach((r, i) => { r.no = i + 2; });
  const pg = ddl.sql(M, 'postgres'), ms = ddl.sql(M, 'sqlserver');
  has(pg, 'REFERENCES "Cust"("Cust Id") ON DELETE CASCADE ON UPDATE RESTRICT'); has(pg, 'REFERENCES "Cust"("Cust Id") ON DELETE SET NULL ON UPDATE CASCADE');
  has(ms, 'REFERENCES Cust([Cust Id]) ON DELETE CASCADE\n'); lacks(ms, 'ON UPDATE RESTRICT'); has(ms, 'REFERENCES Cust([Cust Id]) ON UPDATE CASCADE ON DELETE SET NULL');
  assert.ok(!/ON (DELETE|UPDATE)/.test(pg.split('Ord1')[1].split(';')[0].split('\n').filter(l => l.includes('REFERENCES')).join('')), 'None emits nothing');
  assert.ok(!/TRIGGER/i.test(pg + ms), 'no triggers are generated'); r2.trg = { p: { d: 'SD' }, c: { i: 'R' } }; has(ddl.sql(M, 'postgres'), 'ON DELETE SET DEFAULT\n');  // (child actions: no DDL)
  r2.trg = { p: { d: 'C' } }; assert.ok(/ON DELETE CASCADE/.test(ddl.sql(M, 'snowflake')) /* Snowflake writes referential actions */ && !/ON DELETE/.test(ddl.sql(M, 'databricks')) && !/ON UPDATE/.test(ddl.sql(M, 'oracle')) && /ON DELETE CASCADE/.test(ddl.sql(M, 'oracle')));
  r2.cname = 'FK_MINE'; has(ddl.sql(M, 'postgres'), 'CONSTRAINT "FK_MINE" \n    FOREIGN KEY'); r2.cname = undefined; delete r2.cname; r2.cd = 'n'; r2.cn = 3; lacks(ddl.sql(M, 'postgres'), '"3"'); // (the constraint name is r.cname, not the Exactly-N count)
}

// ---- Logical Only / Do Not Generate
{
  const mkM = () => { const M = mk(E('c', 'Cust'), E('o1', 'Ord1'), E('o3', 'Ord3'), E('ol', 'OrdLO')); m.addRel(M, 'c', 'o1'); m.addRel(M, 'c', 'o3', { opt: true }); m.addRel(M, 'c', 'ol'); M.e.forEach((e, i) => { e.no = i + 1; }); M.r.forEach((r, i) => { r.no = i + 1; }); return M; };
  let M = mkM(); M.r[2].lo = true; let s = ddl.sql(M, 'postgres');
  assert.ok(!/CREATE TABLE "OrdLO"\([\s\S]*?\n\)\n/.exec(s)[0].includes('Cust Id') && !s.includes('RefCust3'), 'Logical Only on a relationship: no FK column and no constraint in the physical model');
  has(s, 'RefCust1'); assert.ok(M.e[3].a.some(x => x.n === 'Cust Id'), 'the logical model keeps the column'); assert.ok(m.validate(M) === null);
  M = mkM(); M.e[0].dng = true; s = ddl.sql(M, 'sqlserver');
  lacks(s, 'CREATE TABLE Cust('); lacks(s, 'RefCust'); hasN(s, '[Cust Id]  char(10)  NOT NULL'); has(s, 'CREATE TABLE Ord1(');
  assert.ok(ddl.sql(M, 'sqlserver', { fkDng: true }).includes('RefCust1'), 'Generate FKs for Do Not Generate tables');
  M = mkM(); M.r[1].dng = true; s = ddl.sql(M, 'sqlserver'); has(s, 'RefCust1'); lacks(s, 'RefCust2'); has(s, 'CREATE TABLE Ord3('); assert.ok(/CREATE TABLE Ord3\([\s\S]*?\)\n/.exec(s)[0].includes('[Cust Id]'), 'Do Not Generate on a relationship: the column stays');
  M = mkM(); M.e[0].dng = true; M.views = [{ id: 'v', n: 'V', x: 0, y: 0, sql: 'SELECT 1 FROM "Cust"' }]; has(ddl.sql(M, 'postgres'), 'CREATE VIEW "V"'); // a view over a Do Not Generate table is still generated
  M.e[0].dng = 'x'; assert.ok(/dng is not true/.test(m.validate(M)));
}

// ---- views
{
  const M = mk(E('c', 'Cust'), E('o', 'Ord1', 'Ord1 Id')); M.e[1].a.push({ id: 'oc', n: 'Cust Id', t: 'CHAR(10)', pk: false }); M.e.forEach((e, i) => { e.no = i + 1; });
  const empty = m.addView(M, { x: 5, y: 6 }), v = m.addView(M, { x: 9, y: 9, tables: ['c', 'o'] });
  assert.deepStrictEqual([empty.n, v.n], ['View1', 'View2'], 'View1, View2: the counter'); m.delView(M, empty.id); assert.strictEqual(m.addView(M).n, 'View3', 'the counter does not reuse names');
  assert.deepStrictEqual(v.tb.map(t => [t.e, t.al]), [['c', 'Cu'], ['o', 'Ord']], 'aliases from the table names (Cust -> Cu, Ord1 -> Ord)'); assert.deepStrictEqual([m.viewAlias('P3', new Set()), m.viewAlias('P3', new Set(['p3'])), m.viewAlias('Animal', new Set(['an'])), m.viewAlias('Animal', new Set(['an', 'ani'])), m.viewAlias('Ord1', new Set())], ['P3', 'P31', 'Ani', 'Anim', 'Ord'], 'the alias numbering rule');
  { const t = new Set(), got = []; for (let k = 0; k < 6; k++) { const al = m.viewAlias('P3', t); got.push(al); t.add(al.toLowerCase()); } assert.deepStrictEqual(got, ['P3', 'P31', 'P312', 'P3123', 'P31234', 'P312345'], 'a table used five times: the name then the digits one more at a time'); const a = new Set(), an = []; for (let k = 0; k < 4; k++) { const al = m.viewAlias('Animal', a); an.push(al); a.add(al.toLowerCase()); } assert.deepStrictEqual(an, ['An', 'Ani', 'Anim', 'Anima']); }
  assert.strictEqual(m.viewAlias('Cust', new Set(['cu'])), 'Cus'); assert.deepStrictEqual(M.vr.filter(r => r.c === v.id).map(r => r.p), ['c', 'o'], 'a view relationship from each selected table');
  assert.deepStrictEqual(v.vc, [], 'columns are not selected automatically'); assert.strictEqual(ddl.viewDdl(M, v.id, 'postgres'), '', 'no columns: no DDL'); assert.ok(!ddl.sql(M, 'postgres').includes('CREATE VIEW'));
  M.views = M.views.filter(x => x.id === v.id); v.n = 'VCustOrd';
  const col = (t, aid, al) => ({ id: 'vc' + (v.vc.length + 1), t: v.tb.find(x => x.e === t).id, a: aid, ...(al ? { al } : {}) }); v.vc.push(col('o', 'ok'), col('o', 'oc'), col('c', 'ck', 'CustKey'));
  assert.strictEqual(m.validate(M), null);
  assert.strictEqual(ddl.viewDdl(M, v.id, 'postgres'), 'CREATE VIEW "VCustOrd" AS\nSELECT Ord."Ord1 Id", Ord."Cust Id", Cu."Cust Id" CustKey\nFROM "Cust" Cu, "Ord1" Ord', 'the Table Editor DDL (one space)');
  const full = ddl.sql(M, 'postgres'); has(full, 'CREATE VIEW "VCustOrd"   AS\nSELECT Ord."Ord1 Id", Ord."Cust Id", Cu."Cust Id" CustKey\nFROM "Cust" Cu, "Ord1" Ord\n;'); assert.ok(full.indexOf('CREATE TABLE "Ord1"') < full.indexOf('CREATE VIEW'), 'after the tables');
  v.w = 'Ord."Cust Id" IS NOT NULL'; v.dist = true; v.chk = true; has(ddl.viewDdl(M, v.id, 'postgres'), 'SELECT DISTINCT'); has(ddl.viewDdl(M, v.id, 'postgres'), 'WHERE Ord."Cust Id" IS NOT NULL\nWITH CHECK OPTION'); delete v.w; delete v.dist; delete v.chk;
  v.cl = true; has(ddl.viewDdl(M, v.id, 'postgres'), 'CREATE VIEW "VCustOrd"("Ord1 Id", "Cust Id", "CustKey") AS'); delete v.cl;
  v.lo = true; assert.ok(!ddl.sql(M, 'postgres').includes('CREATE VIEW'), 'a Logical Only view is not generated'); delete v.lo;
  assert.ok(DG.render({ M, phys: false, target: 'postgres', dg: null }).includes('data-vw='), 'a dotted view relationship line in the logical diagram too'); assert.ok(/stroke-dasharray="1.5 3"/.test(DG.render({ M, phys: true, target: 'postgres', dg: null })));
  assert.ok(DG.render({ M, phys: true, target: 'postgres', dg: null }).includes('CustKey'), 'the view box lists its column names / aliases'); assert.strictEqual(DG.views({ M, phys: false, dg: null }).length, 1); v.po = true; assert.strictEqual(DG.views({ M, phys: false, dg: null }).length, 0, 'Physical Only: not in the logical diagram'); delete v.po;
  // deleting the view relationship removes the table and its columns from the view
  const rel = M.vr.find(r => r.p === 'c'); m.delViewRel(M, rel.id);
  assert.strictEqual(ddl.viewDdl(M, v.id, 'postgres'), 'CREATE VIEW "VCustOrd" AS\nSELECT Ord."Ord1 Id", Ord."Cust Id"\nFROM "Ord1" Ord'); assert.ok(!M.vr.some(r => r.p === 'c'));
  // a view relationship: table first, then the view; a view cannot read itself or a cycle; duplicates are not made
  assert.ok(m.addViewRel(M, 'c', v.id) && v.tb.length === 2 && v.tb[1].al === 'Cu'); assert.strictEqual(M.vr.filter(r => r.p === 'c').length, 1);
  const w = m.addView(M, { tables: [] }); assert.ok(m.addViewRel(M, v.id, w.id) && !m.addViewRel(M, w.id, v.id) && !m.addViewRel(M, w.id, w.id) && !m.addViewRel(M, 'c', 'o'), 'view -> view is allowed once; a cycle, itself or a non-view end is not');
  // a table (or column) deleted: the view loses it
  m.delAttr(M, 'oc'); assert.ok(!v.vc.some(c => c.a === 'oc')); m.delEntity(M, 'c'); assert.ok(v.tb.every(t => t.e !== 'c') && !M.vr.some(r => r.p === 'c'));
  assert.strictEqual(m.validate(M), null);
  const back = REPO.fromFiles(REPO.toFiles(M)).model; assert.deepStrictEqual(back.views.map(x => [x.tb, x.vc]), M.views.map(x => [x.tb, x.vc])); const bid = (x, y) => (x.id < y.id ? -1 : 1); assert.deepStrictEqual([...back.vr].sort(bid), [...M.vr].sort(bid));
  // unsafe clauses are refused like any raw SQL
  v.w = '1=1; DROP TABLE x'; assert.ok(/unsafe SQL/.test(m.validate(M))); v.w = 'x'; v.vc.push({ id: 'zz', t: 'nope', a: 'ok' }); assert.ok(/bad columns in view/.test(m.validate(M)));
  // a raw SQL view (imported, an old model) stays what it was
  const O = mk(E('c', 'Cust')); O.views = [{ id: 'old', n: 'Old', x: 0, y: 0, sql: 'SELECT 1' }]; assert.strictEqual(m.validate(O), null); has(ddl.sql(O, 'postgres'), 'CREATE VIEW "Old"   AS\nSELECT 1'); assert.strictEqual(DG.views({ M: O, phys: true, dg: null }).length, 1);
  assert.ok(R.buildReport(M, {}).includes('Ord1'));
}
console.log('subtypes ok');

// ---- hostile view clauses and view-reads-view graphs
{
  const base = () => { const M = mk(E('c', 'Cust')); M.e[0].no = 1; const v = m.addView(M, { tables: ['c'] }); v.n = 'V'; v.vc.push({ id: 'k1', t: v.tb[0].id, a: 'ck' }); return { M, v }; };
  for (const hostile of ['1=1; DROP TABLE t', 'x -- ;', "a'; b", '1=1;', 'x /* ; */', 'a\n;\nDROP TABLE t']) for (const field of ['w', 'g', 'h', 'x']) {
    const { M, v } = base(); if (field === 'x') v.vc[0].x = hostile; else v[field] = hostile;
    assert.ok(/unsafe SQL|View V/.test(m.validate(M) || ''), `validate refuses ${field}: ${JSON.stringify(hostile)}`);
    for (const d of ddl.DIALECTS) assert.throws(() => ddl.sql(M, d), /Refusing to export/, `${d} refuses ${field}: ${JSON.stringify(hostile)}`);
  }
  { const { M, v } = base(); v.w = "name = 'a;b'"; assert.strictEqual(m.validate(M), null); assert.ok(ddl.sql(M, 'postgres').includes("WHERE name = 'a;b'"), 'a ; inside a string literal is only text'); }
  // the builder strips a trailing ';' even if validation was bypassed
  { const { M, v } = base(); v.w = 'a = 1;'; v.vc[0].x = 'upper(a);'; v.vc[0].al = 'Z'; const S = JSON.parse(JSON.stringify(M)); const old = m.rawProblems; m.rawProblems = () => []; try { const out = ddl.toSchema(S, 'postgres').views[0].sql; assert.ok(!/;/.test(out) && out.includes('WHERE a = 1') && out.includes('upper(a) Z'), out); } finally { m.rawProblems = old; } }
  // view-reads-view: a 2-view cycle, a self reference, a dangling column reference
  const two = () => { const { M, v } = base(); const w = m.addView(M, { tables: [] }); w.n = 'W'; m.addViewTable(M, w, v.id); w.vc.push({ id: 'w1', t: w.tb[0].id, c: 'k1' }); return { M, v, w }; };
  { const { M, v, w } = two(); assert.strictEqual(m.validate(M), null, 'a view over a view is fine'); assert.ok(DG.render({ M, phys: true, target: 'postgres', dg: null }).length > 0);
    assert.strictEqual(m.viewCycle(M, v.id, w.id), true); assert.strictEqual(m.addViewRel(M, w.id, v.id), null, 'the tool refuses a cycle'); assert.strictEqual(m.addViewRel(M, v.id, v.id), null);
    v.tb.push({ id: 'cyc', e: w.id, al: 'W' }); assert.ok(/reads itself/.test(m.validate(M)), 'a 2-view cycle'); v.tb.pop();
    w.vc[0].c = 'nope'; assert.ok(/bad column reference/.test(m.validate(M)), 'a column of a view that the view does not have'); w.vc[0].c = 'k1';
    w.vc[0] = { id: 'w1', t: w.tb[0].id, c: 'w1' }; assert.ok(/bad column reference/.test(m.validate(M)), 'a column that names itself on its own view'); }
  { const { M, v } = base(); v.tb.push({ id: 'self', e: v.id, al: 'V' }); assert.ok(/bad tables in view/.test(m.validate(M)), 'a view cannot read itself'); }
  // rendering a hostile cycle (validation bypassed) ends
  { const { M, v, w } = two(); v.tb.push({ id: 'cyc', e: w.id, al: 'W' }); v.vc.push({ id: 'k2', t: 'cyc', c: 'w1' }); w.vc[0].c = 'k2'; assert.ok(typeof DG.render({ M, phys: true, target: 'postgres', dg: null }) === 'string'); }
}
console.log('subtypes (hostile) ok');
