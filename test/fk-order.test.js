// run: node test/fk-order.test.js — where a foreign key column lands, the collation of the table order, unique table names, the FK blocks and Generate Owner.
// The models and names are invented (entities Alpha, Beta ..., tables _gamma, 9nine ...).
const assert = require('assert');
const m = require('../model.js'), ddl = require('../ddl.js'), PL = require('../platforms.js');
const E = (id, n, pk, nk, o) => ({ id, n, x: 0, y: 0, ...(o || {}), a: [...pk.map(p => ({ id: id + p, n: p, t: 'CHAR(10)', pk: true })), ...nk.map(p => ({ id: id + p, n: p, t: 'CHAR(10)' }))] });
const cols = (M, id) => M.e.find(e => e.id === id).a.map(a => a.n + (a.pk ? '*' : ''));
const role = (...pairs) => Object.fromEntries(pairs.map(([k, n]) => [k, { action: 'role', name: n }]));

// ---- column order (Logical Order)
{
  const M = { v: 2, e: [E('al', 'Alpha', ['alpha_id'], ['a_n1', 'a_n2']), E('be', 'Beta', ['beta_k1', 'beta_k2'], ['b_n1', 'b_n2']), E('ga', 'Gamma', ['gamma_id'], ['g_n1']), E('de', 'Delta', ['delta_id'], ['d_n1', 'd_n2', 'd_n3']), E('ze', 'Zeta', ['zeta_id'], ['z_n1']), E('ep', 'Epsilon', ['eps_id'], ['e_n1', 'e_n2']), E('th', 'Theta', ['theta_id'], ['t_n1'])], r: [], views: [] };
  m.addRel(M, 'al', 'al', { resolve: role(['alalpha_id', 'alpha_parent']) });
  assert.deepStrictEqual(cols(M, 'al'), ['alpha_id*', 'alpha_parent', 'a_n1', 'a_n2'], 'a: recursive, one-column key: column 2, before every non-key');
  m.addRel(M, 'be', 'be', { resolve: role(['bebeta_k1', 'beta_p1'], ['bebeta_k2', 'beta_p2']) });
  assert.deepStrictEqual(cols(M, 'be'), ['beta_k1*', 'beta_k2*', 'beta_p1', 'beta_p2', 'b_n1', 'b_n2'], 'b: recursive, two-column key: after the whole key block, in the order of the keys');
  m.addRel(M, 'ga', 'de', {}); m.addRel(M, 'ga', 'al', {});
  assert.deepStrictEqual(cols(M, 'de'), ['delta_id*', 'd_n1', 'd_n2', 'd_n3', 'gamma_id'], 'c: an ordinary foreign key is appended');
  assert.deepStrictEqual(cols(M, 'al'), ['alpha_id*', 'alpha_parent', 'a_n1', 'a_n2', 'gamma_id'], 'c: after the recursive one and the non-keys');
  m.addRel(M, 'de', 'de', { resolve: role(['dedelta_id', 'delta_parent']) }); m.addRel(M, 'th', 'de', {});
  assert.deepStrictEqual(cols(M, 'de'), ['delta_id*', 'delta_parent', 'd_n1', 'd_n2', 'd_n3', 'gamma_id', 'theta_id'], 'a: the recursive key goes ahead of an existing ordinary foreign key; the next ordinary one is last');
  m.numberObjects(M); const n = M.r.length, seq = M.seq.r;
  assert.strictEqual(m.addRel(M, 'th', 'th', { ident: true }), null, 'f: an identifying recursive relationship is refused');
  assert.ok(M.r.length === n && M.seq.r === seq && !m.syncFks(M).length, 'f: no relationship, no number used'); const ri = m.addRel(M, 'ze', 'ep', { ident: true }); m.numberObjects(M); assert.strictEqual(ri.no, seq + 1, 'f: the next relationship has the next number');
  assert.deepStrictEqual(cols(M, 'ep'), ['eps_id*', 'zeta_id*', 'e_n1', 'e_n2'], 'e: an identifying foreign key goes right after the own key and joins it');
  m.addRel(M, 'ep', 'ep', { resolve: role(['epeps_id', 'eps_p1'], [M.e.find(e => e.id === 'ep').a.find(a => a.n === 'zeta_id').id, 'eps_p2']) });
  assert.deepStrictEqual(cols(M, 'ep'), ['eps_id*', 'zeta_id*', 'eps_p1', 'eps_p2', 'e_n1', 'e_n2'], 'b: recursive, with an identifying key in the key block: after it');
  // a relationship made identifying later moves its column into the key block; made non-identifying again, to the end
  const r = m.addRel(M, 'ze', 'th', {}); assert.deepStrictEqual(cols(M, 'th'), ['theta_id*', 't_n1', 'zeta_id']);
  m.setRelType(M, r.id, 'ident'); assert.deepStrictEqual(cols(M, 'th'), ['theta_id*', 'zeta_id*', 't_n1']);
  m.setRelType(M, r.id, 'nonid'); assert.deepStrictEqual(cols(M, 'th'), ['theta_id*', 't_n1', 'zeta_id']);
  // the script has the same order (the physical model copies the logical sequence)
  assert.ok(/CREATE TABLE "?Epsilon"?\(\n {4}eps_id +character\(10\) +NOT NULL,\n {4}zeta_id +character\(10\) +NOT NULL,\n {4}eps_p1 +character\(10\) +NOT NULL,\n {4}eps_p2 /.test(ddl.sql(M, 'postgres', { header: false })));
  // Physical Order: the column is appended as before
  const P = { v: 2, opt: { attrOrder: 'p' }, e: [E('al', 'Alpha', ['alpha_id'], ['a_n1'])], r: [], views: [] }; m.addRel(P, 'al', 'al', { resolve: role(['alalpha_id', 'alpha_parent']) });
  assert.deepStrictEqual(cols(P, 'al'), ['alpha_id*', 'a_n1', 'alpha_parent'], 'Physical Order: appended');
}

// ---- collation of the table order and the FK blocks
const NAMES = ['Zeta', 'alpha', 'Beta', 'beta_2', 'Beta2', '_gamma', '9nine', 'BetaA', 'ALPHAX'], PKS = { Zeta: 'zeta_pk', alpha: 'alpha_pk', Beta: 'beta_pk', beta_2: 'beta_2_pk', Beta2: 'beta2_pk', _gamma: 'gamma_pk', '9nine': 'nine_pk', BetaA: 'betaa_pk', ALPHAX: 'alphau_pk' };
const cModel = () => {
  const M = { v: 2, e: NAMES.map(n => E(n, n, [PKS[n]], [])), r: [], views: [] };
  for (const [p, c] of [['Beta2', 'Zeta'], ['_gamma', 'alpha'], ['beta_2', 'Beta'], ['Beta2', 'beta_2'], ['alpha', 'Zeta']]) m.addRel(M, p, c, {});
  const z = M.e.find(e => e.id === 'Zeta'); z.a.push(...z.a.splice(1, 1)); // columns zeta_pk, alpha_pk, beta2_pk (the counters say beta2_pk first): the column order must not decide the FK order
  assert.strictEqual(m.validate(M), null); return M;
};
{
  const out = ddl.sql(cModel(), 'postgres', { banner: null }), order = re => [...out.matchAll(re)].map(x => x[1]);
  assert.deepStrictEqual(order(/^CREATE TABLE "?(\w+)"?\(/gm), ['_gamma', '9nine', 'alpha', 'ALPHAX', 'Beta', 'beta_2', 'Beta2', 'BetaA', 'Zeta'], 'underscore before digits before letters, case-insensitive, a prefix first');
  assert.deepStrictEqual(order(/^-- Table: "?(\w+)"?\nALTER/gm), ['alpha', 'Beta', 'beta_2', 'Zeta'], 'FK blocks by child table in the same order (counter order would be Zeta, alpha, Beta, beta_2); none for a table that is no child');
  assert.deepStrictEqual(order(/^ALTER TABLE "?Zeta"? ADD CONSTRAINT "(\w+)"/gm), ['RefBeta21', 'Refalpha5'], 'inside a block by counter, not by column order (zeta_pk, beta2_pk, alpha_pk)');
  assert.deepStrictEqual(order(/ADD CONSTRAINT "(\w+)"/gm), ['Ref_gamma2', 'Refbeta_23', 'RefBeta24', 'RefBeta21', 'Refalpha5']);
}
{ // a recursive foreign key is last in its block when its counter is the highest
  const M = { v: 2, e: [E('x', 'x', ['x_id'], []), E('y', 'y', ['y_id'], [])], r: [], views: [] };
  m.addRel(M, 'y', 'x', {}); m.addRel(M, 'x', 'x', { resolve: role(['xx_id', 'x_parent']) });
  assert.strictEqual(M.e[0].a[1].n, 'x_parent'); assert.deepStrictEqual([...ddl.sql(M, 'postgres', { banner: null }).matchAll(/ADD CONSTRAINT "(\w+)"/g)].map(x => x[1]), ['Refy1', 'Refx2'], 'the recursive key is second in its block, whatever its column position');
}

// ---- unique table names
{
  const M = { v: 2, e: [E('a', 'alpha', ['i'], []), E('b', 'Beta', ['j'], [], { pn: 'tbl_b' })], r: [], views: [] };
  assert.ok(/^Another entity already has this name\./.test(m.entNameProblem(M, 'ALPHA')), 'an entity name: unique ignoring case');
  assert.strictEqual(m.entNameProblem(M, 'tbl_b'), 'Another table already has this name.\nEnter a different name.', 'it is also the table name');
  assert.strictEqual(m.tableNameProblem(M, 'ALPHA', 'b'), 'Another table already has this name.\nEnter a different name.', 'a table name next to alpha');
  assert.strictEqual(m.tableNameProblem(M, 'ALPHA', 'a'), null, 'its own name is not a clash'); assert.strictEqual(m.entNameProblem(M, 'Gamma'), null);
  assert.strictEqual(m.entNameProblem(M, 'Other', 'b'), null, 'an entity with its own table name can be renamed freely'); M.e[0].lo = true; assert.strictEqual(m.tableNameProblem(M, 'ALPHA', 'b'), null, 'a Logical Only entity has no table');
}

// ---- Generate Owner (B2 scripts): the written name is owner.table, sorted with the owner-less tables interleaved, no CREATE SCHEMA
{
  const o = (id, n, sc) => E(id, n, [n + '_id'], [], sc ? { sc } : {});
  const M = { v: 2, e: [o('alpha', 'alpha', 'order'), o('beta', 'beta', 'shop'), o('gamma', 'gamma'), o('zulu', 'zulu'), o('aaa', 'aaa', 'shop')], r: [], views: [] };
  m.addRel(M, 'gamma', 'alpha', {}); m.addRel(M, 'alpha', 'beta', {}); m.addRel(M, 'aaa', 'zulu', {});
  const g = x => ddl.sql(M, 'postgres', { banner: null, ...x }), tabs = s => [...s.matchAll(/^CREATE TABLE (\S+?)\(/gm)].map(x => x[1]);
  assert.deepStrictEqual(tabs(g({ owner: true })), ['gamma', 'order.alpha', 'shop.aaa', 'shop.beta', 'zulu']);
  const own = g({ owner: true }); assert.ok(own.includes('-- Table: order.alpha\nALTER TABLE order.alpha ADD CONSTRAINT "Refgamma1" \n    FOREIGN KEY (gamma_id)\n    REFERENCES gamma(gamma_id)\n;') && own.includes('ALTER TABLE shop.beta ADD CONSTRAINT "Refalpha2" \n    FOREIGN KEY (alpha_id)\n    REFERENCES order.alpha(alpha_id)\n;') && !/CREATE SCHEMA/.test(own), own);
  assert.ok(g({ owner: true, quote: true, quoteMode: 'conflict' }).includes('CREATE TABLE "order".alpha(') && g({ owner: true, quote: true, quoteMode: 'conflict' }).includes('REFERENCES "order".alpha(alpha_id)') && g({ owner: true, quote: true, quoteMode: 'conflict' }).includes('CREATE TABLE shop.aaa('), 'only the reserved word is quoted');
  const all = g({ owner: true, quote: true, quoteMode: 'all' }); assert.ok(all.includes('-- Table: "order"."alpha"\n') && all.includes('CREATE TABLE "gamma"(\n    "gamma_id"  character(10)    NOT NULL,') && all.includes('ALTER TABLE "shop"."beta" ADD CONSTRAINT "Refalpha2" \n    FOREIGN KEY ("alpha_id")\n    REFERENCES "order"."alpha"("alpha_id")'), all);
  assert.ok(g({}).includes('CREATE TABLE alpha(\n    alpha_id    character(10)    NOT NULL,\n    gamma_id    character(10)    NOT NULL,'), 'columns: the unquoted name + 4 wide (also in the B2 scripts)');
}

// ---- round 3: the FK column takes the parent key's COLUMN name (es05), the SQL Server verify block, bare NUMERIC
{
  const par = E('mi', 'Menu Item', ['Menu Item ID'], ['Name']), kid = E('ri', 'Recipe Item', ['Recipe Item ID'], []), grand = E('ln', 'Line', ['Line ID'], []);
  par.a[0].pn = 'menu_item_id'; par.pn = 'menu_item'; kid.pn = 'recipe_item'; grand.pn = 'line'; kid.a[0].pn = 'recipe_item_id'; grand.a[0].pn = 'line_id';
  const M = { v: 2, e: [par, kid, grand], r: [], views: [] }; m.addRel(M, 'mi', 'ri', {}); m.addRel(M, 'ri', 'ln', {}); m.syncFks(M);
  const sql = () => ddl.sql(M, 'postgres', { banner: null }), fkA = () => M.e[1].a.find(a => a.fk);
  const s1 = sql(); assert.ok(/\n {4}menu_item_id +character\(10\)/.test(s1) && s1.includes('FOREIGN KEY (menu_item_id)\n    REFERENCES menu_item(menu_item_id)') && !/Menu Item ID|"Recipe Item ID"/.test(s1), s1);
  assert.ok(/CREATE TABLE line\(\n {4}line_id +character\(10\) +NOT NULL,\n {4}recipe_item_id /.test(s1), 'a key that is also the child of a chain keeps the column name');
  assert.ok(ddl.tableDdl(M, 'ri', 'postgres').includes('FOREIGN KEY (menu_item_id)'), 'the Table Editor DDL');
  assert.strictEqual(ddl.cname(fkA()), 'menu_item_id'); assert.strictEqual(fkA().n, 'Menu Item ID', 'the logical name stays');
  par.a[0].pn = 'mi_pk'; m.syncFks(M); assert.ok(sql().includes('FOREIGN KEY (mi_pk)'), 'it follows the parent column when that is renamed');
  delete par.a[0].pn; m.syncFks(M); assert.ok(!fkA().fk.col, 'nothing is stored while the parent column has its logical name');
  par.a[0].pn = 'menu_item_id'; fkA().fk.crole = 'item_ref'; m.syncFks(M); assert.ok(sql().includes('FOREIGN KEY (item_ref)'), 'a Default Column Rolename (Synchronize unticked) wins');
  delete fkA().fk.crole; m.syncFks(M);
  m.addRel(M, 'mi', 'mi', { resolve: role([par.a[0].id, 'Parent Item']) }); m.syncFks(M); const rc = M.e[0].a.find(a => a.n === 'Parent Item');
  assert.strictEqual(ddl.cname(rc), 'Parent Item', 'with a rolename the column is named after it (Synchronize ticked)'); assert.ok(!rc.fk.col);
  const old = JSON.parse(JSON.stringify(M)); for (const e of old.e) for (const a of e.a) if (a.fk) delete a.fk.col; assert.ok(ddl.sql(old, 'postgres', { banner: null }).includes('FOREIGN KEY (menu_item_id)'), 'a model that never went through syncFks (an older file) gets the same names');
}
{
  const o = (id, n, sc) => E(id, n, [n + '_id'], [], sc ? { sc } : {});
  const M = { v: 2, target: 'sqlserver', platform: 'sqlserver', version: 'Microsoft SQL Server 2019', e: [o('alpha', 'alpha', 'shop'), o('beta', 'beta', 'shop')], r: [], views: [] };
  m.addRel(M, 'alpha', 'beta', {}); M.e[0].idx = [{ id: 'i1', n: 'ix_a', cols: [M.e[0].a[0].id], uq: false, ie: true }];
  const ms = x => ddl.sql(M, 'sqlserver', { banner: { project: 'P', when: 'W' }, ieIdx: true, ...x });
  const off = ms({}), on = ms({ owner: true });
  assert.ok(off.includes("go\n\n\nIF OBJECT_ID('alpha') IS NOT NULL\n    PRINT 'Created table alpha'\nELSE\n    PRINT 'Could not create table alpha'\ngo\n\n/* Table: beta */"), off);
  assert.ok(on.includes('CREATE TABLE shop.alpha(') && on.includes("IF OBJECT_ID('shop.alpha') IS NOT NULL\n    PRINT 'Created table shop.alpha'") && !off.includes("IF OBJECT_ID('shop.alpha') IS NOT NULL"), 'the table verify block: the owner only when Generate Owner is on (the index verify block keeps the qualified name)');
  assert.ok(/CREATE INDEX ix_a ON alpha\(alpha_id\)\ngo\nIF EXISTS \(SELECT \* FROM sys\.indexes/.test(off) && /'Could not create index [\w.]*ix_a'\ngo\n\n/.test(off), 'an index block: the batch, its verify on the next line, one blank line after');
  assert.ok(off.endsWith('go\n\n\n') && off.includes('ADD CONSTRAINT Refalpha1 \n    FOREIGN KEY (alpha_id)\n    REFERENCES alpha(alpha_id)\ngo\n\n\n'), 'the foreign key block, and the file, end with two blank lines');
  assert.ok(off.startsWith('/*\n * Archos DataLabs\n * Model:    P\n * Platform: Microsoft SQL Server 2019\n * Created:  W\n */\n\n/* Table: alpha */\n'));
  const p19 = PL.resolve('sqlserver', 'sqlserver', 'Microsoft SQL Server 2019');
  assert.strictEqual(ddl.mapType('NUMERIC', 'sqlserver', p19), 'numeric(10, 0)', 'bare NUMERIC (es04)'); assert.strictEqual(ddl.mapType('NUMERIC(12,2)', 'sqlserver', p19), 'numeric(12, 2)'); assert.strictEqual(ddl.mapType('NUMERIC', 'postgres'), 'numeric(10, 0)');
}

// ---- round 4: a rolename on a duplicate relationship splits its own column off, directly after the shared one
{
  const mk = () => { const M = { v: 2, e: [E('p', 'p', ['p_id'], []), E('q', 'q', ['q_id'], []), E('c', 'c', ['c_id'], ['c_n'])], r: [], views: [] };
    const r = [['p', 'c'], ['q', 'c'], ['p', 'c'], ['q', 'c']].map(([a, b]) => m.addRel(M, a, b, {})); m.syncFks(M); return { M, r }; };
  const key = (M, id) => M.e.find(e => e.id === id).a[0].id, names = M => M.e.find(e => e.id === 'c').a.map(a => a.n);
  let { M, r } = mk(); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'q_id'], 'two columns for four relationships');
  assert.ok(m.setRole(M, r[2].id, key(M, 'p'), 'r3_p')); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'r3_p', 'q_id'], 'the new column directly after p_id, not at the end');
  assert.ok(m.setRole(M, r[3].id, key(M, 'q'), 'r4_q')); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'r3_p', 'q_id', 'r4_q'], 'the column of r4 directly after q_id');
  assert.ok(m.setRole(M, r[0].id, key(M, 'p'), 'r1_p')); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'r1_p', 'r3_p', 'q_id', 'r4_q'], 'the column of r1 is renamed in place');
  assert.ok(m.setRole(M, r[2].id, key(M, 'p'), '')); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'r1_p', 'p_id', 'q_id', 'r4_q'], 'the sibling was renamed: no merge, the column keeps its place and the key name');
  const fks = ddl.sql(M, 'postgres', { banner: null }); assert.ok(/CREATE TABLE c\(\n {4}c_id +character\(10\) +NOT NULL,\n {4}c_n +character\(10\),\n {4}r1_p +character\(10\) +NOT NULL,\n {4}p_id /.test(fks));
  ({ M, r } = mk());
  m.setRole(M, r[3].id, key(M, 'q'), 'r4_q'); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'q_id', 'r4_q'], 'r4 first'); m.setRole(M, r[2].id, key(M, 'p'), 'r3_p');
  assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'r3_p', 'q_id', 'r4_q'], 'the same final order whenever the names are set');
  M.e.push(E('a', 'Entity4', ['a_id'], [])); m.addRel(M, 'a', 'c', {}); m.syncFks(M); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'r3_p', 'q_id', 'r4_q', 'a_id'], 'a new parent: at the end');
  assert.ok(m.setRole(M, r[2].id, key(M, 'p'), '')); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'p_id', 'q_id', 'r4_q', 'a_id'], 'the sibling keeps the default name: the column vanishes and r3 shares p_id again');
  assert.strictEqual(M.e.find(e => e.id === 'c').a.find(a => a.n === 'p_id').fk.also.length, 1);
  assert.strictEqual(m.setRole(M, r[0].id, key(M, 'p'), 'x'), true); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'x', 'p_id', 'q_id', 'r4_q', 'a_id'], 'the first relationship of a shared column: its column is renamed in place, the others get a new column of the default name right after it');
  // a rolename given in the Duplicate Relationship dialog (resolve) lands in the same place
  const D = { v: 2, e: [E('p', 'p', ['p_id'], []), E('q', 'q', ['q_id'], []), E('c', 'c', ['c_id'], ['c_n'])], r: [], views: [] };
  m.addRel(D, 'p', 'c', {}); m.addRel(D, 'q', 'c', {}); m.addRel(D, 'p', 'c', { resolve: { [key(D, 'p')]: { action: 'role', name: 'again_p' } } }); m.syncFks(D);
  assert.deepStrictEqual(names(D), ['c_id', 'c_n', 'p_id', 'again_p', 'q_id']);
}

// ---- round 4: the logical -> physical rows for SQL Server 2019 and PostgreSQL 13.x-16.x, through the whole script
{
  const ROWS = [['NUMERIC(10,0)', 'numeric(10, 0)', 'numeric(10, 0)'], ['NUMERIC(10,2)', 'numeric(10, 2)', 'numeric(10, 2)'], ['DECIMAL(10,0)', 'decimal(10, 0)', 'decimal(10, 0)'], ['DECIMAL(8,2)', 'decimal(8, 2)', 'decimal(8, 2)'], ['FLOAT', 'float', 'float4'], ['REAL', 'real', 'real'],
    ['DOUBLE PRECISION', 'double precision', 'double precision'], ['SMALLINT', 'smallint', 'smallint'], ['TINYINT', 'tinyint', 'int2'], ['BIGINT', 'bigint', 'bigint'], ['INTEGER', 'int', 'integer'], ['CHAR(10)', 'char(10)', 'character(10)'], ['CHAR(5)', 'char(5)', 'character(5)'],
    ['VARCHAR(20)', 'varchar(20)', 'varchar(20)'], ['BIT', 'bit', 'boolean'], ['DATE', 'date', 'date'], ['TIME', 'time(7)', 'time(6)'], ['TIMESTAMP', 'timestamp', 'timestamp(6)'], ['TEXT', 'text', 'text'], ['VARBINARY(10)', 'varbinary(10)', 'bit varying'],
    ['LARGE BINARY', 'image', 'bytea'], ['BINARY(10)', 'binary(10)', 'bit(10)'], ['DATETIME', 'datetime', 'time(6) without time zone'], ['MONEY', 'money', 'money']];
  const ent = E('ty', 'types', ['types_id'], []); ROWS.forEach(([t], i) => ent.a.push({ id: 'ty' + i, n: 'col_' + i, t }));
  for (const [d, plat, ver, idx] of [['sqlserver', 'sqlserver', 'Microsoft SQL Server 2019', 1], ['postgres', 'postgres', 'PostgreSQL 13.x-16.x', 2]]) {
    const M = { v: 2, target: d, platform: plat, version: ver, e: [ent], r: [], views: [] }, out = ddl.sql(M, d, { banner: null });
    ROWS.forEach((row, i) => assert.ok(new RegExp('\\n {4}col_' + i + ' +' + row[idx].replace(/[().]/g, '\\$&') + '( +NULL)?,?\\n').test(out), d + ' ' + row[0] + ' -> ' + row[idx]));
  }
}

// ---- round 5: when the second relationship of a pair asks "Duplicate Relationship"; counters never go down
{
  const Es = (...x) => { const e = E(...x); e.a.forEach(a => { a.id = a.id.replace(/\W/g, '_'); }); return e; }; // (ids that are valid in a saved model)
  const pair = (n, pn) => { const p = Es('p', 'P', [n], ['P Note']); if (pn) p.a[0].pn = pn; const M = { v: 2, e: [p, Es('c', 'C', ['C Identifier'], ['C Note'])], r: [], views: [] }; m.addRel(M, 'p', 'c', {}); m.syncFks(M); return M; };
  const kind = M => m.fkPlan(M, 'p', 'c')[0].kind;
  assert.strictEqual(kind(pair('P Identifier', 'p_id')), null, 'A: the logical name differs from the column: silent');
  assert.strictEqual(kind(pair('P Id')), 'duplicate', 'B: logical name = column name (no column name typed): the dialog');
  assert.strictEqual(kind(pair('p_id', 'p_id')), 'duplicate', 'V3');
  assert.strictEqual(kind(pair('P_ID', 'p_id')), null, 'V4: case only differs: silent'); assert.strictEqual(kind(pair('pid', 'p_id')), null, 'V2');
  { const M = pair('P Identifier', 'p_id'), r0 = M.r.length, n0 = M.e[1].a.length, r2 = m.addRel(M, 'p', 'c', {}); m.syncFks(M);
    assert.ok(M.r.length === r0 + 1 && M.e[1].a.length === n0, 'silent: relationship +1, attribute +0'); assert.strictEqual(M.e[1].a.find(a => a.fk).fk.also.length, 1, 'one shared column, both relationships on it');
    assert.strictEqual(M.e[1].a.filter(a => a.fk).length, 1); assert.strictEqual(r2.card, '1:N'); }
  // edits before a duplicate pair exists never arm the question; a save of the key (even with the same text) while a pair exists, or a Constraint Name typed on a relationship of the pair, does
  { const M = pair('P_ID', 'p_id'), key = M.e[0].a[0], all = new Set(M.e[0].a.map(a => a.id));
    key.n = 'P_IDx'; m.syncFks(M); m.armDup(M, all); assert.ok(!key.dsave && kind(M) === null, 'a rename with ONE relationship: silent'); key.n = 'P_ID'; m.syncFks(M);
    const r2 = m.addRel(M, 'p', 'c', {}); m.syncFks(M); assert.strictEqual(kind(M), null, 'the pair exists, nothing saved since: silent'); m.armDup(M, new Set()); assert.ok(!key.dsave, 'untouched controls stay silent');
    m.armDup(M, new Set([M.e[0].a[1].id])); assert.ok(!key.dsave, 'another attribute saved: not this key (per key)');
    m.armDup(M, all); assert.ok(key.dsave && kind(M) === 'duplicate', 'the key saved while a duplicate pair exists: the next relationship asks (an identical retype counts)');
    assert.strictEqual(m.validate(M), null, 'the flag is part of the model format'); key.dsave = false; assert.notStrictEqual(m.validate(M), null, 'only true is valid'); delete key.dsave;
    m.armRel(M, r2.id); assert.ok(key.dsave, 'a Constraint Name typed on a relationship of the pair arms the key'); key.rnm = true; m.syncFks(M); assert.ok(!('rnm' in key), 'the round-5 flag of an older file is ignored and dropped'); }
  { const M = pair('P_ID', 'p_id'), r1 = M.r[0]; m.armRel(M, r1.id); assert.ok(!M.e[0].a[0].dsave, 'a name typed on the only relationship (no pair yet): silent'); }
  { const M = pair('P Identifier', 'p_id'); M.e[1].a.push({ id: 'nat', n: 'P Identifier', t: 'CHAR(10)' }); m.syncFks(M); }
  { const p = Es('p', 'P', ['P Identifier'], []), c = Es('c', 'C', ['C Id'], []); c.a.push({ id: 'nat', n: 'P Identifier', t: 'CHAR(10)' }); const M = { v: 2, e: [p, c], r: [], views: [] };
    assert.strictEqual(m.fkPlan(M, 'p', 'c')[0].kind, 'native', 'a child attribute with the key\'s logical name: the Duplicate Attribute case is unchanged'); }
  // counters
  { const M = { v: 2, e: [E('a', 'A', ['a_id'], []), E('b', 'B', ['b_id'], []), E('x', 'X', ['x_id'], [])], r: [], views: [] }; m.addRel(M, 'a', 'b', {}); m.addRel(M, 'b', 'x', {}); m.numberObjects(M);
    const before = JSON.parse(JSON.stringify(M)); M.e.push(E('d', 'D', ['d_id'], [])); m.addRel(M, 'x', 'a', {}); m.numberObjects(M); assert.deepStrictEqual([M.seq.e, M.seq.r], [4, 3]);
    const back = JSON.parse(JSON.stringify(before)); m.keepCounters(M, back); assert.deepStrictEqual(back.seq, { e: 4, r: 3 }, 'undo brings the old model back with the counters it had');
    back.e.push(E('f', 'F', ['f_id'], [])); m.numberObjects(back); assert.strictEqual(back.e[3].no, 5, 'the next entity is number 5, not the undone number 4');
    m.addRel(back, 'a', 'x', {}); m.numberObjects(back); assert.strictEqual(back.r[2].no, 4, 'and the next relationship 4');
    const redo = JSON.parse(JSON.stringify(M)); m.keepCounters(back, redo); assert.deepStrictEqual(redo.seq, { e: 5, r: 4 }, 'redo restores the numbers of the objects, the counters stay above them'); assert.strictEqual(redo.e[3].no, 4);
    const same = { v: 2, e: [], r: [] }; m.keepCounters({ seq: { e: 2 } }, same); assert.deepStrictEqual(same.seq, { e: 2 }); }
}

// ---- round 6 (es02..es09): a second relationship shares the first one's column only when the NAMES clash
{
  const mk = (n, pn) => { const p = E('p', 'P', [n], []); if (pn) p.a[0].pn = pn; return { v: 2, e: [p, E('q', 'Q', ['q_id'], []), E('c', 'C', ['c_id'], ['c_n'])], r: [], views: [] }; };
  const names = M => M.e.find(e => e.id === 'c').a.map(a => a.n), plan = M => m.fkPlan(M, 'p', 'c')[0].kind;
  for (const [n, pn, third] of [['P Id', undefined, 'duplicate'], ['P Identifier', 'p_id', null]]) {
    const M = mk(n, pn), key = M.e[0].a[0].id;
    m.addRel(M, 'p', 'c', { resolve: role([key, 'first_p']) }); m.addRel(M, 'q', 'c', {}); m.syncFks(M);
    assert.strictEqual(plan(M), null, n + ': the first relationship has a rolename: no clash, no question');
    const r2 = m.addRel(M, 'p', 'c', {}); m.syncFks(M);
    assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'first_p', 'q_id', n], 'a column of its own at once, named like the key, at the end'); assert.strictEqual(M.e[2].a.filter(a => a.fk && a.fk.ref === key).length, 2);
    assert.strictEqual(plan(M), third, 'a third relationship: its name now clashes with the second column: the Duplicate Relationship trigger decides');
    m.addRel(M, 'p', 'c', {}); m.syncFks(M); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'first_p', 'q_id', n], 'the third unifies with the second');
    assert.strictEqual(m.fkLinks(M.e[2].a.find(a => a.n === n)).length, 2); assert.ok(r2);
  }
  // the first has no rolename: unified as before, a rolename set later still splits right after the sibling's column
  const M = mk('P Identifier', 'p_id'), key = M.e[0].a[0].id; const r1 = m.addRel(M, 'p', 'c', {}); m.addRel(M, 'q', 'c', {}); const r3 = m.addRel(M, 'p', 'c', {}); m.syncFks(M);
  assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'P Identifier', 'q_id'], 'unnamed pair: one shared column'); assert.ok(m.setRole(M, r3.id, key, 'r3_p')); assert.deepStrictEqual(names(M), ['c_id', 'c_n', 'P Identifier', 'r3_p', 'q_id']);
  // the second rolename'd relationship of a pair whose first one is named: the new column is appended; setting it later keeps the position
  const N = mk('P Identifier', 'p_id'), k2 = N.e[0].a[0].id; m.addRel(N, 'p', 'c', { resolve: role([k2, 'first_p']) }); m.addRel(N, 'q', 'c', {}); m.addRel(N, 'p', 'c', { resolve: role([k2, 'second_p']) }); m.syncFks(N);
  assert.deepStrictEqual(names(N), ['c_id', 'c_n', 'first_p', 'q_id', 'second_p']);
}

// ---- round 6 addendum (es08): only a column rolename on a shared column splits it, with the logical rolename `<key>_1`
{
  const mk = () => { const p = E('p', 'Menu Modifier', ['Modifier ID'], []); p.a[0].pn = 'menu_modifier_id'; const M = { v: 2, e: [p, E('q', 'Q', ['q_id'], []), E('c', 'Order Modifier', ['c_id'], [])], r: [], views: [] };
    m.addRel(M, 'p', 'c', {}); m.addRel(M, 'q', 'c', {}); const r2 = m.addRel(M, 'p', 'c', {}); m.syncFks(M); return { M, r1: M.r[0], r2, key: p.a[0].id }; };
  const col = M => M.e[2].a.map(a => a.n + '/' + ddl.cname(a));
  let { M, r1, r2, key } = mk(); assert.deepStrictEqual(col(M), ['c_id/c_id', 'Modifier ID/menu_modifier_id', 'q_id/q_id'], 'a silent pair: one shared column');
  assert.ok(m.setRole(M, r2.id, key, '', 'second_col')); assert.deepStrictEqual(col(M), ['c_id/c_id', 'Modifier ID/menu_modifier_id', 'Modifier ID_1/second_col', 'q_id/q_id'], 'a column rolename alone: attribute +1, the logical rolename `<key>_1`, directly after the shared column');
  assert.ok(m.setRole(M, r1.id, key, 'First Role')); assert.deepStrictEqual(col(M), ['c_id/c_id', 'First Role/First Role', 'Modifier ID/second_col', 'q_id/q_id'], 'the other relationship gets its own logical rolename: the first one shows the plain key name again');
  ({ M, r1, r2, key } = mk()); assert.ok(m.setRole(M, r2.id, key, 'Second Role', 'second_col')); assert.deepStrictEqual(col(M), ['c_id/c_id', 'Modifier ID/menu_modifier_id', 'Second Role/second_col', 'q_id/q_id'], 'both typed in one pass');
  ({ M, r1, r2, key } = mk()); assert.ok(m.setRole(M, r1.id, key, '', 'first_col')); assert.deepStrictEqual(col(M), ['c_id/c_id', 'Modifier ID_1/first_col', 'Modifier ID/menu_modifier_id', 'q_id/q_id'], 'on the first relationship: its column is renamed in place, the other gets the default column after it');
  assert.strictEqual(m.setRole(M, r2.id, key, '', 'first_col'), false, 'a column name already used in the table is refused');
  assert.ok(ddl.sql(M, 'postgres', { banner: null }).includes('FOREIGN KEY (first_col)'));
}

// ---- round 10: the order of the foreign keys inside one table block, and the `_n` suffix of a column-only rolename
{
  const M = { v: 2, e: [E('c', 'C', ['c_id'], []), ...[3, 1, 6, 2, 5, 4].map(i => E('p' + i, 'P' + i, ['p' + i + '_id'], []))], r: [], views: [] };
  const rel = [3, 1, 6, 2, 5, 4].map(i => m.addRel(M, 'p' + i, 'c', {})); m.syncFks(M);
  const order = () => [...ddl.sql(M, 'postgres', { banner: null }).matchAll(/ALTER TABLE "?C"? ADD CONSTRAINT "?(\w+)"? /g)].map(x => x[1]);
  assert.deepStrictEqual(order(), ['RefP31', 'RefP12', 'RefP63', 'RefP24', 'RefP55', 'RefP46'], 'a: nothing edited: counter order');
  rel[1].cname = 'zz_fk'; rel[4].cname = 'aa_fk'; assert.deepStrictEqual(order(), ['RefP31', 'RefP63', 'RefP24', 'RefP46', 'aa_fk', 'zz_fk'], 'b: unnamed first in counter order, named after by name');
  delete rel[1].cname; delete rel[4].cname; assert.deepStrictEqual(order(), ['RefP31', 'RefP12', 'RefP63', 'RefP24', 'RefP55', 'RefP46'], 'b2: cleared: back');
  for (const r of [rel[1], rel[2]]) r.bn = 'business'; rel[3].vp = 'x'; rel[3].opt = true; assert.deepStrictEqual(order(), ['RefP31', 'RefP12', 'RefP63', 'RefP24', 'RefP55', 'RefP46'], 'd, f2: a Business Name alone, a verb phrase, the existence do not move a key');
  rel[1].cname = 'RefP12'; assert.deepStrictEqual(order(), ['RefP31', 'RefP63', 'RefP24', 'RefP55', 'RefP46', 'RefP12'], 'e: the default text typed in makes it named: it moves to the end');
  rel[4].cname = 'aa_fk'; rel[0].cname = 'Bb_fk'; assert.deepStrictEqual(order(), ['RefP63', 'RefP24', 'RefP46', 'aa_fk', 'Bb_fk', 'RefP12'], 'e2: the named group case-insensitively');
  M.e.find(e => e.id === 'p2').n = 'Pz2'; M.e.find(e => e.id === 'p2').a[0].pn = 'p2_id'; assert.ok(order().includes('RefPz24') && order().indexOf('RefPz24') === 1, 'g: a parent rename keeps the default name in its counter slot');
  rel[1].cfz = true; assert.deepStrictEqual(order(), ['RefP12', 'RefP63', 'RefPz24', 'RefP46', 'aa_fk', 'Bb_fk'], 'cfz: a default name frozen by Make Independent is not typed text: it keeps its counter slot');
}
{
  const p = E('p', 'P', ['P Identifier'], ['P Note']); p.a[0].pn = 'p_id'; const M = { v: 2, e: [p, E('c', 'C', ['c_id'], ['c_note'])], r: [], views: [] };
  const key = p.a[0].id.replace(/\W/g, '_'); p.a.forEach(a => { a.id = a.id.replace(/\W/g, '_'); });
  const r1 = m.addRel(M, 'p', 'c', { opt: true }), r2 = m.addRel(M, 'p', 'c', { opt: true }), r3 = m.addRel(M, 'p', 'c', { opt: true }); m.syncFks(M);
  const names = () => M.e[1].a.map(a => a.n + '/' + ddl.cname(a));
  assert.deepStrictEqual(names(), ['c_id/c_id', 'c_note/c_note', 'P Identifier/p_id'], 'a triple shares one column');
  assert.ok(m.setRole(M, r2.id, p.a[0].id, '', 'cr2')); assert.deepStrictEqual(names(), ['c_id/c_id', 'c_note/c_note', 'P Identifier/p_id', 'P Identifier_1/cr2'], 'r2: the first free number is 1');
  assert.ok(m.setRole(M, r3.id, p.a[0].id, '', 'cr3')); assert.deepStrictEqual(names(), ['c_id/c_id', 'c_note/c_note', 'P Identifier/p_id', 'P Identifier_2/cr3', 'P Identifier_1/cr2'], 'r3: the lowest unused number is 2; the later column goes right after the shared one, before cr2');
  assert.strictEqual(M.e[1].a.find(a => a.n === 'P Identifier').fk.role, undefined, 'r1 keeps the key name and no column rolename'); assert.ok(r1);
}
console.log('fk-order ok');
