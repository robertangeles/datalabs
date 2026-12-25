// run: node test/entityx.test.js — what the Entity Editor's tabs write: alternate keys, checks, logical only, grants, storage, PreSQL/PostSQL, compare options
const assert = require('assert'), D = require('./../ddl.js'), MD = require('./../model.js'), C = require('./../compare.js'), N = require('./../naming.js');
const { sample, clone, find, att } = require('./fixtures');
const mk = () => { const M = sample(), cust = find(M, 'cust'); return { M, cust }; };
const bad = (M, re) => { const v = MD.validate(M); assert.ok(v && re.test(v), `expected a problem matching ${re}, got ${v}`); };

{ // alternate key -> CREATE UNIQUE INDEX (only when asked); logical only -> no table and no FK to it
  const { M, cust } = mk(); cust.ak = [{ id: 'k1', n: 'ak1', cols: [att(M, 'cust', 'Email').id, att(M, 'cust', 'Joined').id] }];
  assert.strictEqual(MD.validate(M), null);
  assert.ok(!/INDEX ak1/.test(D.sql(M, 'postgres')), 'alternate keys are generated only when the wizard option is ticked');
  assert.match(D.sql(M, 'postgres', { akIdx: true }), /CREATE UNIQUE INDEX ak1 ON "Customer"\("Email", "Joined"\)\n;/);
  assert.ok(!/UNIQUE/.test(D.sql(M, 'databricks', { akIdx: true })), 'no UNIQUE is exported for Databricks');
  const said = X => D.lint(X, 'databricks').map(l => l.msg).filter(m => /UNIQUE constraints for Databricks/.test(m)).join();
  assert.match(said(M), /so the constraint is left out/, 'a unique column: says the constraint is left out');
  const K = clone(M); att(K, 'cust', 'Email').uq = false;
  assert.match(said(K), /so alternate keys are left out/, 'an alternate key with no unique column says so too');
  MD.delAttr(M, att(M, 'cust', 'Joined').id); assert.deepStrictEqual(cust.ak, [], 'deleting a key column drops the key');
  const L = mk(); find(L.M, 'cust').lo = true;
  const out = D.sql(L.M, 'postgres'); assert.ok(!/CREATE TABLE "Customer"\(/.test(out)); assert.ok(!/REFERENCES "Customer"\(/.test(out), 'no FK to a logical-only entity');
  assert.strictEqual(MD.validate(L.M), null); assert.ok(!D.lint(L.M, 'postgres').some(l => /customer/.test(l.msg) && /primary key/.test(l.msg)));
}
{ // checks, grants, storage, pre/post per dialect
  const { M, cust } = mk(); Object.assign(cust, { ck: [{ id: 'c1', n: 'Positive Id', x: 'id > 0' }], gr: [{ id: 'g1', to: 'analysts', priv: ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] }, { id: 'g2', to: 'PUBLIC', priv: ['SELECT'] }], pre: 'DROP TABLE IF EXISTS customer', post: "INSERT INTO customer (id) VALUES (1)", st: { ts: 'fast' } });
  assert.strictEqual(MD.validate(M), null);
  const G = { tableCheck: true, perms: true }, pg = D.sql(M, 'postgres', G); assert.ok(!/CHECK|GRANT/.test(D.sql(M, 'postgres')), 'table checks and permissions are off by default'); assert.match(pg, /CONSTRAINT "Positive Id" CHECK \(id > 0\)/); assert.match(pg, /\) TABLESPACE fast\n;/); for (const p of ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) assert.match(pg, new RegExp(`GRANT ${p} ON "Customer" TO analysts\\n;`)); assert.match(pg, /TO PUBLIC\n;/);
  assert.ok(pg.indexOf('PreSQL') < pg.indexOf('CREATE TABLE "Customer"(') && pg.indexOf('CREATE TABLE "Customer"(') < pg.indexOf('PostSQL'), 'PreSQL before, PostSQL after the table');
  assert.match(pg, /DROP TABLE IF EXISTS customer;/);
  assert.match(D.sql(M, 'sqlserver'), /\) ON fast\n\ngo/); assert.match(D.sql(M, 'db2'), /\) IN fast\n;/); assert.match(D.sql(M, 'mysql'), /\)ENGINE=INNODB TABLESPACE fast/);
  const dx = D.sql(M, 'databricks', G); assert.match(dx, /GRANT SELECT ON TABLE Customer TO `analysts`\n;/); assert.match(dx, /GRANT MODIFY ON TABLE Customer TO `analysts`\n;/); assert.ok(!/GRANT REFERENCES/.test(dx)); assert.match(dx, /ADD \n    CONSTRAINT `Positive Id` CHECK \(id > 0\)\n;/);
  assert.match(D.sql(M, 'snowflake', G), /GRANT REFERENCES ON TABLE Customer TO ROLE "analysts"\n;/); assert.ok(!/CHECK/.test(D.sql(M, 'snowflake')), 'no table check unless asked'); assert.match(D.sql(M, 'snowflake', G), /CONSTRAINT "Positive Id" CHECK \(id > 0\)/, 'the check is written for Snowflake too; lint says Snowflake ignores it');
  assert.ok(!/GRANT/.test(D.sql(M, 'sqlite', G))); assert.ok(D.lint(M, 'sqlite').some(l => /no GRANT/.test(l.msg))); assert.ok(D.lint(M, 'postgres').some(l => /hand-written PreSQL and PostSQL/.test(l.msg)));
  cust.st = { part: [att(M, 'cust', 'Joined').id], clu: [att(M, 'cust', 'Email').id] }; delete cust.pre; delete cust.post;
  assert.match(D.sql(M, 'databricks'), /USING DELTA\s+PARTITIONED BY \(Joined\)\s+CLUSTER BY \(Email\)/); assert.ok(D.lint(M, 'databricks').some(l => l.level === 'error' && /both partition and cluster/.test(l.msg)));
  assert.match(D.sql(M, 'snowflake'), /\)\s*CLUSTER BY \(Email\)/);
}
{ // what the model refuses
  let t = mk(); t.cust.ak = [{ id: 'k', n: 'x', cols: ['nope'] }]; bad(t.M, /bad ak/);
  t = mk(); t.cust.gr = [{ id: 'g', to: 'a b; DROP', priv: ['SELECT'] }]; bad(t.M, /bad gr/);
  t = mk(); t.cust.gr = [{ id: 'g', to: 'ok', priv: ['ALL'] }]; bad(t.M, /bad gr/);
  t = mk(); t.cust.ck = [{ id: 'c', n: 'x', x: 'id > 0); DROP TABLE x; --' }]; bad(t.M, /unsafe SQL/);
  t = mk(); t.cust.pre = 'select 1;\nGO\nselect 2'; bad(t.M, /unsafe SQL.*PreSQL/);
  t = mk(); t.cust.post = '\\! rm -rf /'; bad(t.M, /unsafe SQL.*PostSQL/);
  t = mk(); t.cust.post = "select '$$ a $$'"; bad(t.M, /unsafe SQL/);
  t = mk(); t.cust.st = { ts: 'a;b' }; bad(t.M, /bad storage/);
  t = mk(); t.cust.st = { part: ['x'] }; bad(t.M, /bad storage/);
  t = mk(); t.cust.sec = { cls: 'secret' }; bad(t.M, /security/);
  t = mk(); t.cust.ns = 'kebab'; bad(t.M, /naming style/);
  t = mk(); t.cust.cap = { rows: -1 }; bad(t.M, /capacity/);
  t = mk(); t.cust.att = { zz: 'x' }; bad(t.M, /custom propert/);
  t = mk(); t.M.attach = [{ id: 'a1', n: 'Owner', t: 'text' }]; t.cust.att = { a1: 'finance' }; assert.strictEqual(MD.validate(t.M), null);
  t = mk(); t.M.attach = [{ id: 'a1', n: 'Owner', t: 'blob' }]; bad(t.M, /custom propert/);
  t = mk(); t.cust.pre = 'select 1; -- fine\nselect 2'; assert.strictEqual(MD.validate(t.M), null, 'several statements and comments are allowed in PreSQL');
}
{ // security info becomes tags on the Databricks and Snowflake targets; the naming style binds per entity
  const { M, cust } = mk(); cust.sec = { cls: 'restricted', pii: true, law: ['GDPR', 'CCPA'] };
  const dx = D.sql(M, 'databricks'); assert.match(dx, /'sec_classification' = 'restricted'/); assert.match(dx, /'pii' = 'true'/); assert.match(dx, /'compliance' = 'GDPR,CCPA'/);
  const n = mk(); n.cust.n = 'CustomerRow'; n.cust.ns = 'snake'; assert.ok(N.lintNaming(n.M).some(l => /CustomerRow/.test(l.msg)), 'the entity style applies'); n.cust.ns = 'any'; assert.ok(!N.lintNaming(n.M).some(l => /CustomerRow/.test(l.msg)));
}
{ // Compare Options
  const { M, cust } = mk(), B = clone(M); att(B, 'cust', 'Email').t = 'INTEGER'; find(B, 'ord').idx = [{ id: 'i9', n: 'ix_new', cols: [att(B, 'ord', 'Id').id], uq: false }];
  const items = X => C.diffSchemas(D.toSchema(M, 'postgres'), D.toSchema(X, 'postgres'), 'postgres', {}).items;
  assert.ok(items(B).some(i => /email/i.test(i.label)) && items(B).some(i => /ix_new/.test(i.label)));
  find(M, 'ord').cx = { idx: true }; assert.ok(!items(B).some(i => /ix_new/.test(i.label)) && items(B).some(i => /email/i.test(i.label)), 'indexes left out');
  cust.cx = { all: true }; assert.ok(!items(B).some(i => /email|customer/i.test(i.label)), 'the whole entity left out');
}
console.log('entityx ok');
// ---- procedures / triggers, business data objects, copy and paste, diagram description
{
  const { M, cust } = mk(); M.procs = [{ id: 'p1', n: 'Archive Orders', kind: 'procedure', sql: 'CREATE PROCEDURE archive_orders AS\nBEGIN\n  SELECT 1;\nEND' }, { id: 'p2', n: 'Audit', kind: 'trigger', e: cust.id, sql: 'CREATE TRIGGER trg_audit AFTER INSERT ON customer BEGIN SELECT 1; END' }];
  assert.strictEqual(MD.validate(M), null);
  assert.match(D.sql(M, 'sqlserver'), /GO\nCREATE PROCEDURE archive_orders AS\nBEGIN\n  SELECT 1;\nEND/); assert.match(D.sql(M, 'oracle'), /END;\n\//); assert.match(D.sql(M, 'mysql'), /DELIMITER \/\/\nCREATE PROCEDURE[\s\S]*\n\/\/\nDELIMITER ;/);
  assert.match(D.sql(M, 'postgres'), /-- Procedure Archive Orders \(hand-written\)\nCREATE PROCEDURE archive_orders AS\nBEGIN\n  SELECT 1;\nEND;/);
  assert.ok(D.lint(M, 'sqlite').some(l => /no stored procedures/.test(l.msg))); assert.ok(D.lint(M, 'snowflake').some(l => /no triggers/.test(l.msg)));
  const bad2 = sql => { const X = clone(M); X.procs[0].sql = sql; return MD.validate(X); };
  assert.match(bad2('CREATE PROCEDURE a AS $$ select 1 $$'), /unsafe SQL/); assert.match(bad2('select 1;\nGO\nselect 2'), /unsafe SQL/); assert.match(bad2('select 1;\n\nselect 2'), /unsafe SQL/); assert.match(bad2('\\copy x'), /unsafe SQL/);
  const X = clone(M); X.procs[1].e = 'nope'; assert.match(MD.validate(X), /bad trigger/);
  MD.delEntity(M, cust.id); assert.deepStrictEqual(M.procs.map(p => p.id), ['p1'], 'a trigger goes with its table');
}
{
  const { M, cust } = mk(); M.bdo = [{ id: 'b1', n: 'Customer 360', d: 'All about a buyer\nin two lines', root: cust.id, ents: [cust.id, find(M, 'ord').id] }]; assert.strictEqual(MD.validate(M), null);
  MD.delEntity(M, cust.id); assert.deepStrictEqual(M.bdo[0].ents, ['ord']); assert.strictEqual(M.bdo[0].root, undefined); assert.strictEqual(MD.validate(M), null);
  const Y = mk(); Y.M.bdo = [{ id: 'b', n: 'x', root: 'ord', ents: ['cust'] }]; assert.match(MD.validate(Y.M), /bad entity group/);
  const Z = mk(); Z.cust.note = 'two\nlines'; assert.strictEqual(MD.validate(Z.M), null, 'a note may have several lines');
  Z.M.diagrams = [{ id: 'd1', n: 'Sales', d: 'the sales area\nsecond line', objs: [] }]; assert.strictEqual(MD.validate(Z.M), null);
  const R = require('./../repo.js'); assert.strictEqual(R.fromFiles(R.toFiles(Z.M)).model.diagrams[0].d, 'the sales area\nsecond line', 'the description survives the project files');
  Z.M.bdo = [{ id: 'b1', n: 'Orders', ents: ['ord'] }]; Z.M.attach = [{ id: 'a1', n: 'Owner', t: 'text' }]; Z.M.procs = [{ id: 'p1', n: 'P', kind: 'procedure', sql: 'select 1' }];
  const back = R.fromFiles(R.toFiles(Z.M)).model; assert.deepStrictEqual([back.bdo, back.attach, back.procs], [Z.M.bdo, Z.M.attach, Z.M.procs], 'bdo, custom properties and procedures survive the project files');
}
{ // copy and paste
  const { M } = mk(); const cust = find(M, 'cust'), ord = find(M, 'ord'); const before = M.e.length;
  const clip = MD.copyEntities(M, [cust.id, ord.id]);
  assert.strictEqual(clip.ents.length, 2); assert.strictEqual(clip.rels.length, M.r.filter(r => [cust.id, ord.id].includes(r.p) && [cust.id, ord.id].includes(r.c)).length);
  const made = MD.pasteEntities(M, clip, 50, 60); assert.strictEqual(M.e.length, before + 2); assert.strictEqual(MD.validate(M), null);
  const c2 = M.e.find(e => e.id === made[0]); assert.strictEqual(c2.n, 'Customer_1'); assert.strictEqual(c2.x, cust.x + 50);
  const o2 = M.e.find(e => e.id === made[1]); const r2 = M.r.find(r => r.p === c2.id && r.c === o2.id); assert.ok(r2, 'the relationship between the two copies came along'); assert.ok(o2.a.some(a => a.fk && a.fk.rel === r2.id && c2.a.some(x => x.id === a.fk.ref)), 'the copied FK points at the copied key');
  assert.strictEqual(new Set(M.e.flatMap(e => e.a.map(a => a.id))).size, M.e.flatMap(e => e.a).length, 'every attribute id is unique');
  const again = MD.pasteEntities(M, clip); assert.strictEqual(M.e.find(e => e.id === again[0]).n, 'Customer_2'); assert.strictEqual(MD.validate(M), null);
  // an entity copied without its parent keeps the foreign key as an ordinary column of the same type
  const lone = MD.copyEntities(M, [ord.id]); const ordCust = ord.a.find(a => a.fk); const lc = lone.ents[0].a.find(a => a.id === ordCust.id); assert.ok(!lc.fk && lc.t === MD.type(M, ordCust), 'FK became a plain column typed like its parent key');
  const N = mk().M; MD.pasteEntities(N, lone); assert.strictEqual(MD.validate(N), null);
  // between models: a domain travels with the copy
  const A = mk().M; A.domains = [{ id: 'dm', n: 'Email', t: 'VARCHAR(120)' }]; att(A, 'cust', 'Email').dom = 'dm'; const B2 = { ...mk().M, e: [], r: [], views: [], sc: undefined }; MD.pasteEntities(B2, MD.copyEntities(A, ['cust'])); assert.strictEqual(B2.domains.length, 1); assert.strictEqual(MD.validate(B2), null);
}
console.log('entityx (objects) ok');
