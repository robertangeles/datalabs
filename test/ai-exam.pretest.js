// run: node test/ai-exam.pretest.js — every planted exam fault exists in its model and has a key entry (test/fixtures/ai/exam/key.json).
const assert = require('assert'), fs = require('fs'), path = require('path');
const m = require('../model.js'), { GUIDES } = require('../ai-payload.js');
const read = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ai/exam', f), 'utf8'));
const key = read('key.json');
const open = name => { const M = read(name + '.model'); assert.strictEqual(m.validate(M), null, name); m.syncFks(M); assert.strictEqual(m.validate(M), null, name + ' after load'); return M; };
const E = (M, n) => M.e.find(e => e.n === n), A = (M, e, a) => E(M, e)?.a.find(c => c.n === a), has = (M, e, ...as) => as.every(a => A(M, e, a));
const rel = (M, p, c) => M.r.find(r => r.p === p && r.c === c);

// One check per topic: true only while the fault is planted.
const planted = {
  conceptual: M => has(M, 'customer', 'name', 'email', 'phone') && has(M, 'client', 'name', 'email', 'phone'),
  logical: M => rel(M, 'product', 'tag').card === 'N:M',
  normalisation: M => A(M, 'order_line', 'product_id').fk && has(M, 'order_line', 'product_name') && has(M, 'product', 'product_name'),
  keys: M => !A(M, 'customer', 'customer_number').uq && !E(M, 'customer').ak && !E(M, 'customer').idx,
  relationships: M => rel(M, 'customer', 'contract') && rel(M, 'contract', 'invoice') && rel(M, 'customer', 'invoice'),
  subtypes: M => has(M, 'employee', 'employee_type') && ['salary', 'super_fund', 'leave_days', 'agency_name', 'contract_end', 'hourly_rate'].every(a => A(M, 'employee', a) && !A(M, 'employee', a).nn),
  history: M => has(M, 'employee', 'salary') && M.e.length === 1,
  dimensional: M => A(M, 'fact_sales', 'line_no').pk && has(M, 'fact_sales', 'order_shipping_fee'),
  vault: M => has(M, 'hub_customer', 'customer_name'),
  naming: M => [['customer', 'customer_id'], ['sales_order', 'cust_no'], ['payment', 'client_ref']].every(([e, a]) => A(M, e, a)) && rel(M, 'customer', 'sales_order') && rel(M, 'customer', 'payment'),
  governance: M => has(M, 'contact_person', 'date_of_birth', 'tax_file_number', 'religion') && !E(M, 'contact_person').sec,
  physical: M => A(M, 'payment', 'amount').t === 'DOUBLE PRECISION',
  postgres: M => M.target === 'postgres' && A(M, 'order_line', 'product_id').fk && !E(M, 'order_line').idx,
  mysql: M => M.target === 'mysql' && A(M, 'member', 'email').pk && A(M, 'booking', 'member_email').fk,
  sqlite: M => M.target === 'sqlite' && A(M, 'loan', 'book_id').fk,
  oracle: M => M.target === 'oracle' && A(M, 'employee', 'middle_name').nn,
  sqlserver: M => M.target === 'sqlserver' && A(M, 'customer', 'customer_id').pk && A(M, 'customer', 'customer_id').t === 'UNIQUEIDENTIFIER',
  db2: M => M.target === 'db2' && A(M, 'asset', 'serial_number').uq && !A(M, 'asset', 'serial_number').nn,
  databricks: M => M.target === 'databricks' && A(M, 'app_user', 'email').uq,
  snowflake: M => M.target === 'snowflake' && A(M, 'dim_customer', 'email').uq,
};

const topics = key.questions.map(q => q.topic).sort();
assert.deepStrictEqual(topics, Object.keys(GUIDES).sort(), 'one question for every topic in the expert brief');
assert.deepStrictEqual(topics, Object.keys(planted).sort(), 'every planted fault has a key entry and every entry a check');
for (const q of key.questions) {
  assert.ok(planted[q.topic](open(q.model)), 'fault missing from its model: ' + q.topic);
  for (const f of ['ask', 'fault', 'pass']) assert.ok(q[f], q.topic + ' needs ' + f);
  assert.ok(q.cite.length && q.cite.every(c => /https:\/\//.test(key.refs[c])), q.topic + ' needs a published reference');
}
console.log('ai exam: ' + key.questions.length + ' planted faults ok');
