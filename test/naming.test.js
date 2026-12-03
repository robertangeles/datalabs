// run: node test/naming.test.js
const assert = require('assert');
const N = require('../naming.js'), ddl = require('../ddl.js'), m = require('../model.js');
const mk = () => ({ e: [{ id: 'c', n: 'Customer Order', x: 0, y: 0, a: [{ id: 'a1', n: 'Order Number', t: 'INTEGER', pk: true }, { id: 'a2', n: 'customerId', t: 'INTEGER', pk: false }, { id: 'a3', n: 'Qty', t: 'INTEGER', pk: false }],
  idx: [{ id: 'i', n: 'Customer Index', cols: ['a2'], uq: false }] }], r: [], views: [{ id: 'v', n: 'Customer View', sql: 'SELECT 1', x: 0, y: 0 }] });

assert.deepStrictEqual(N.words('CustomerOrder_line item2'), ['Customer', 'Order', 'line', 'item2']);

// style
{
  const M = mk(), msgs = () => N.lintNaming(M).map(x => x.msg);
  M.naming = { style: 'snake' };
  assert.ok(msgs().includes('Entity "Customer Order" is not snake_case.'), msgs().join('\n'));
  assert.ok(msgs().some(x => /"Order Number" is not snake_case/.test(x)) && msgs().some(x => /"Qty" is not snake_case/.test(x)));
  M.naming = { style: 'any' }; assert.deepStrictEqual(N.lintNaming(M), [], 'any style, no glossary requirement: nothing to report');
  M.naming = { style: 'pascal' };
  assert.ok(msgs().some(x => /"customerId" is not PascalCase/.test(x)) && !msgs().some(x => /"Qty"/.test(x)), 'pascal accepts Qty, rejects customerId: ' + msgs().join('\n'));
  M.naming = { style: 'camel' };
  assert.ok(msgs().some(x => /"Qty" is not camelCase/.test(x)) && !msgs().some(x => /"customerId"/.test(x)), 'camel accepts customerId, rejects Qty');
}
// glossary terms
{
  const M = mk(); M.naming = { style: 'any', requireTerms: true }; M.glossary = [{ id: 't1', term: 'Customer' }, { id: 't2', term: 'Order', abbr: 'ord' }, { id: 't3', term: 'Number' }];
  const msgs = N.lintNaming(M).map(x => x.msg);
  assert.ok(msgs.some(x => /uses "Id", which is not in the glossary/.test(x)) && msgs.some(x => /uses "Qty"/.test(x)), msgs.join('\n'));
  assert.ok(!msgs.some(x => /uses "Customer"/.test(x)) && !msgs.some(x => /uses "Order"/.test(x)), 'glossary words are accepted');
  M.glossary.push({ id: 't4', term: 'Qty' }, { id: 't5', term: 'Id' }); assert.deepStrictEqual(N.lintNaming(M), []);
  // FK columns are not judged: they are named after the parent
  const F = { e: [{ id: 'p', n: 'Parent', x: 0, y: 0, a: [{ id: 'pk', n: 'Id', t: 'INTEGER', pk: true }] }, { id: 'k', n: 'Child', x: 0, y: 0, a: [{ id: 'kp', n: 'Id', t: 'INTEGER', pk: true }] }], r: [], naming: { requireTerms: true }, glossary: [{ id: 'g', term: 'Parent' }, { id: 'h', term: 'Child' }, { id: 'i', term: 'Id' }] };
  m.addRel(F, 'p', 'k'); assert.deepStrictEqual(N.lintNaming(F), [], 'Parent_Id (generated FK column) is not reported');
}
// abbreviations -> physical names
{
  const M = mk(); M.glossary = [{ id: 't1', term: 'Customer', abbr: 'cust' }, { id: 't2', term: 'Order', abbr: 'ord' }, { id: 't3', term: 'Quantity Ordered', abbr: 'qo' }];
  assert.strictEqual(N.abbreviate('Customer Order', M), 'cust_ord'); assert.strictEqual(N.abbreviate('CustomerOrder', M), 'cust_ord'); assert.strictEqual(N.abbreviate('Unrelated Thing', M), 'Unrelated Thing', 'nothing to abbreviate: the logical name stands');
  assert.strictEqual(N.abbreviate('Quantity', M), 'Quantity', 'multi-word terms are not applied word by word');
  const r = N.applyNaming(M);
  assert.strictEqual(M.e[0].pn, 'cust_ord'); assert.strictEqual(M.e[0].a[0].pn, 'ord_Number', '"Order Number" -> ord_Number (words without an abbreviation keep their case)'); assert.strictEqual(M.e[0].a[2].pn, undefined, '"Qty" has no abbreviation: nothing to override');
  assert.ok(/ord_Number/.test(ddl.sql(M, 'postgres')) && /CREATE TABLE cust_ord\(/.test(ddl.sql(M, 'postgres')) && /INDEX "cust_Index" /.test(ddl.sql(M, 'postgres')) && /CREATE VIEW "cust_View" /.test(ddl.sql(M, 'postgres')), ddl.sql(M, 'postgres'));
  assert.ok(r.changed >= 4 && r.skipped === 0);
  // a hand-set physical name is never overwritten; applying twice changes nothing more
  const H = mk(); H.glossary = M.glossary; H.e[0].pn = 'my_orders';
  const r2 = N.applyNaming(H); assert.strictEqual(H.e[0].pn, 'my_orders'); assert.ok(r2.skipped >= 1);
  const again = N.applyNaming(M); assert.strictEqual(again.changed, 0, 'idempotent');
  assert.strictEqual(m.validate(M), null);
}
console.log('naming ok');
