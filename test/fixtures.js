// Shared fixtures. sample() exercises everything the DDL generator emits.
const m = require('../model.js');
const clone = o => JSON.parse(JSON.stringify(o)), find = (M, id) => M.e.find(e => e.id === id), att = (M, eid, n) => find(M, eid).a.find(a => a.n === n);
Object.assign(exports, { clone, find, att });
exports.sample = () => {
  const E = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: id + 'pk', n: 'Id', t: 'INTEGER', pk: true, ai: true }] });
  const M = { v: 2, e: [E('cust', 'Customer'), E('ord', 'Customer Order'), E('prod', 'Product'), E('line', 'OrderLine'), E('stu', 'Student'), E('crs', 'Course'), E('party', 'Party'), E('person', 'Person'), E('emp', 'Employee')], r: [] };
  const add = (id, n, t, extra = {}) => M.e.find(e => e.id === id).a.push({ id: id + n, n, t, pk: false, ...extra });
  add('cust', 'Email', 'VARCHAR(120)', { nn: true, uq: true }); add('cust', 'Joined', 'TIMESTAMP', { def: 'CURRENT_TIMESTAMP' }); add('cust', 'Active', 'BOOLEAN');
  add('prod', 'Price', 'NUMERIC(10,2)', { def: '0' }); add('prod', 'Sku', 'VARCHAR(20)'); add('person', 'Name', 'TEXT');
  m.addRel(M, 'cust', 'ord'); m.addRel(M, 'ord', 'line', { ident: true }); m.addRel(M, 'prod', 'line', { ident: true });
  m.addRel(M, 'stu', 'crs', { card: 'N:M' }); m.addRel(M, 'party', 'person', { sub: 'x' }); m.addRel(M, 'emp', 'emp', { resolve: Object.fromEntries(M.e.find(e => e.id === 'emp').a.filter(k => k.pk).map(k => [k.id, { action: 'role', name: 'Parent Id' }])) }); m.addRel(M, 'cust', 'person', { card: '1:1', opt: true });
  M.e.find(e => e.id === 'cust').d = 'A person who buys things';
  M.e.find(e => e.id === 'cust').a.find(a => a.n === 'Email').d = "Login address (it's unique) \\ really";
  M.e.find(e => e.id === 'prod').a.find(a => a.n === 'Price').d = 'Unit price';
  M.e.find(e => e.id === 'prod').idx = [{ id: 'i1', n: 'ix_product_sku', cols: ['prodSku'], uq: true }];
  M.views = [{ id: 'v1', n: 'Expensive Products', sql: 'SELECT id FROM product WHERE price > 100', x: 0, y: 0 }];
  if (m.validate(M)) throw new Error(m.validate(M));
  return M;
};

// Spelling/order-insensitive view of a neutral schema, for comparing two introspections or parses.
exports.norm = S => ({
  tables: S.tables.map(t => ({
    name: t.name, cm: t.comment || null, pk: [...t.pk].sort(),
    cols: t.columns.map(c => ({ n: c.name, cm: c.comment || null, type: c.type.toLowerCase().replace(/\s+/g, '').replace(/^charactervarying/, 'varchar').replace(/withouttimezone$/, ''), nn: !c.nullable, ai: !!c.ai, def: c.def || null,
      uq: t.uniques.some(u => u.cols.length === 1 && u.cols[0] === c.name) })),
    uniques: t.uniques.filter(u => u.cols.length > 1).map(u => u.cols.join()).sort(),
    fks: t.fks.map(f => `${f.cols}>${f.refTable}(${f.refCols})`).sort(),
    idx: t.indexes.map(i => `${i.name}:${i.unique}:${i.cols}`).sort(),
  })).sort((a, b) => a.name.localeCompare(b.name)),
  views: S.views.map(v => v.name).sort(),
});

// Ways to change the sample model. [name, mutate(B), expected item kinds]. `names:true` = only visible as a rename between two MODELS (a database has no ids).
exports.mutations = [
  ['add nullable column', B => find(B, 'prod').a.push({ id: 'x1', n: 'Weight', t: 'NUMERIC(8,2)', pk: false }), 'add-column'],
  ['add NOT NULL column with default', B => find(B, 'cust').a.push({ id: 'x2', n: 'Tier', t: 'INTEGER', nn: true, def: '1', pk: false }), 'add-column'],
  ['drop column', B => m.delAttr(B, att(B, 'cust', 'Active').id), 'drop-column'],
  ['rename column (matched by id)', B => { att(B, 'prod', 'Sku').n = 'Code'; }, 'rename-column'],
  ['change type', B => { att(B, 'prod', 'Price').t = 'INTEGER'; }, 'alter-column'],
  ['set NOT NULL', B => { att(B, 'person', 'Name').nn = true; }, 'alter-column'],
  ['drop NOT NULL', B => { att(B, 'cust', 'Email').nn = false; }, 'alter-column'],
  ['change default', B => { att(B, 'prod', 'Price').def = '1'; }, 'alter-column'],
  ['drop default', B => { delete att(B, 'cust', 'Joined').def; }, 'alter-column'],
  ['auto-increment off', B => { delete att(B, 'cust', 'Id').ai; }, 'alter-column'],
  ['rename table (matched by id)', B => { find(B, 'ord').n = 'Purchase'; }, 'rename-table'],
  ['add table with FK and index', B => {
    B.e.push({ id: 'rev', n: 'Review', x: 0, y: 0, a: [{ id: 'revpk', n: 'Id', t: 'INTEGER', pk: true, ai: true }], idx: [{ id: 'rix', n: 'ix_review_prod', cols: ['revpk'], uq: false }] });
    m.addRel(B, 'prod', 'rev');
  }, 'add-fk,add-index,add-table'],
  ['drop table', B => m.delEntity(B, 'emp'), 'drop-table'],
  ['drop FK but keep the column', B => m.detachRel(B, B.r.find(r => r.p === 'cust' && r.c === 'person').id), 'drop-fk'], // a one-to-one relationship no longer adds a UNIQUE, so only the foreign key goes,
  ['add FK on a new column', B => m.addRel(B, 'prod', 'person'), 'add-column,add-fk'],
  ['add unique', B => { att(B, 'prod', 'Sku').uq = true; }, 'add-unique'],
  ['drop unique', B => { att(B, 'cust', 'Email').uq = false; }, 'drop-unique'],
  ['drop index', B => { find(B, 'prod').idx = []; }, 'drop-index'],
  ['add index', B => { find(B, 'cust').idx = [{ id: 'ci', n: 'ix_cust_joined', cols: ['custJoined'], uq: false }]; }, 'add-index'],
  ['change index columns', B => { find(B, 'prod').idx[0].cols = ['prodSku', 'prodPrice']; }, 'alter-index'],
  ['primary key change', B => m.setIdent(B, B.r.find(r => r.p === 'ord' && r.c === 'line').id, false), 'change-pk'],
  ['add view', B => B.views.push({ id: 'v2', n: 'All Customers', sql: 'SELECT id FROM customer', x: 0, y: 0 }), 'add-view'],
  ['drop view', B => { B.views = []; }, 'drop-view'],
  ['change view', B => { B.views[0].sql = 'SELECT id FROM product WHERE price > 500'; }, 'replace-view'],
];

// A small model.json in the shape of the real ones (3 domains, 5 products, an unresolved foreign key, tags, glossary, one metric view).
const modelJson = () => require('../examples.js').retailModel();
module.exports.modelJson = modelJson;

// The neutral schema every live introspector returns (the shape is documented in reverse.js). Strict: a field that is not listed, a missing required field or a wrong type fails; an own key whose value is undefined counts as absent.
const sh = (o, where, spec) => {
  const assert = require('assert');
  assert.ok(o && typeof o === 'object' && !Array.isArray(o), `${where}: expected an object`);
  for (const k of Object.keys(o)) assert.ok(k in spec, `${where}: unknown field "${k}"`);
  for (const [k, [ok, req]] of Object.entries(spec)) {
    if (o[k] === undefined) { assert.ok(!req, `${where}: missing field "${k}"`); continue; }
    assert.ok(ok(o[k]), `${where}.${k}: wrong type (${JSON.stringify(o[k])})`);
  }
};
exports.assertNeutralSchema = S => {
  const assert = require('assert');
  const str = v => typeof v === 'string', ne = v => str(v) && v !== '', bool = v => typeof v === 'boolean', arr = f => v => Array.isArray(v) && v.every(f), strs = arr(str);
  const ri = v => ['RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'].includes(v), obj = (spec, where) => v => { sh(v, where, spec); return true; };
  const COL = { name: [ne, 1], type: [str, 1], nullable: [bool, 1], ai: [bool, 1], def: [str], gbd: [bool], comment: [str] };
  const UQ = { name: [str], cols: [v => strs(v) && v.length > 0, 1] };
  const FK = { name: [str], cols: [v => strs(v) && v.length > 0, 1], refTable: [ne, 1], refSchema: [ne], refCols: [strs, 1], onDelete: [ri], onUpdate: [ri] };
  const IX = { name: [ne, 1], cols: [v => strs(v) && v.length > 0, 1], unique: [bool, 1], hidden: [ne] };
  const TABLE = { name: [ne, 1], schema: [ne], dep: [bool], comment: [str], engine: [str], columns: [arr(obj(COL, 'column')), 1], pk: [strs, 1], pkName: [str], uniques: [arr(obj(UQ, 'unique')), 1], fks: [arr(obj(FK, 'fk')), 1], indexes: [arr(obj(IX, 'index')), 1],
    checks: [arr(obj({ name: [str], x: [ne, 1] }, 'check'))], unread: [arr(obj({ text: [ne, 1], index: [ne] }, 'unread'))] };
  sh(S, 'schema', { tables: [arr(obj(TABLE, 'table')), 1], views: [arr(obj({ name: [ne, 1], schema: [ne], sql: [ne, 1], deps: [strs] }, 'view')), 1], has: [obj({ names: [bool], comments: [bool], checks: [bool], fkAnyKey: [bool] }, 'has')] });
  const lc = s => s.toLowerCase(), seen = new Set();
  for (const t of S.tables) {
    const key = lc(`${t.schema || ''}.${t.name}`); assert.ok(!seen.has(key), `duplicate table ${key}`); seen.add(key);
    const cols = new Set(t.columns.map(c => lc(c.name))); assert.strictEqual(cols.size, t.columns.length, `${t.name}: duplicate column names`);
    const within = (what, names) => names.forEach(n => assert.ok(cols.has(lc(n)), `${t.name}: ${what} names a column that does not exist: ${n}`));
    within('primary key', t.pk); t.uniques.forEach(u => within('unique', u.cols)); t.indexes.forEach(i => within(`index ${i.name}`, i.cols)); t.fks.forEach(f => { within('foreign key', f.cols); assert.ok(!f.refCols.length || f.refCols.length === f.cols.length, `${t.name}: foreign key column counts differ`); });
  }
  return S;
};

// Every statement an introspector sends must be a read-only catalog query: SELECT or WITH ... SELECT, or one of the few session SETs, and exactly one statement. Strings, quoted names and comments are blanked first, then
// a write keyword anywhere (WITH ... DELETE, SELECT ... INTO, FOR UPDATE, EXEC) fails too. Returns the sql so a mock can wrap it.
exports.assertReadOnlySql = sql => {
  const assert = require('assert');
  assert.strictEqual(typeof sql, 'string', 'the statement is text');
  const bare = sql.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"|\[[^\]]*\]|--[^\n]*|\/\*[\s\S]*?\*\//g, ' ');
  assert.ok(!/;\s*\S/.test(bare), `a second statement follows a semicolon: ${sql.slice(0, 80)}`);
  const SET = /^\s*SET\s+(NOCOUNT\s+(ON|OFF)|LOCK_TIMEOUT\s+\d+|TEXTSIZE\s+\d+|TRANSACTION\s+READ\s+ONLY|SESSION\s+TRANSACTION\s+READ\s+ONLY|TRANSACTION\s+ISOLATION\s+LEVEL\s+(READ\s+UNCOMMITTED|READ\s+COMMITTED|SNAPSHOT))\s*;?\s*$/i;
  assert.ok(/^\s*(SELECT|WITH)\b/i.test(bare) || SET.test(bare), `not a read-only statement: ${sql.slice(0, 80)}`);
  assert.ok(!/\b(INSERT|UPDATE|DELETE|MERGE|DROP|ALTER|CREATE|TRUNCATE|GRANT|REVOKE|EXEC|EXECUTE|CALL|INTO|BULK|OPENROWSET|OPENQUERY|XP_CMDSHELL)\b|\bFOR\s+UPDATE\b/i.test(SET.test(bare) ? '' : bare), `a write keyword in a read-only statement: ${sql.slice(0, 80)}`);
  return sql;
};
