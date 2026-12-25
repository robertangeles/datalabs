const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const { propose, KEY_LOST, KEPT, FK_RENAME, NO_KEY, NO_COLUMNS, REVERSED } = require('../ai-worker');
const D = require('../ddl');
const { syncFks } = require('../model');
const { build, instructionFor, GUIDES } = require('../ai-payload');

const exam = name => {
  const M = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ai/exam', `${name}.model`), 'utf8'));
  syncFks(M);
  return M;
};
const job = model => {
  const baseModel = exam(model), { aliasMap, sentText } = build(baseModel);
  const alias = (entity, column) => {
    const e = baseModel.e.find(x => x.n === entity), id = column ? e.a.find(x => x.n === column).id : e.id;
    return [...aliasMap].find(([, v]) => v === id)[0];
  };
  return { alias, job: { namespace: 'logical', baseModel, aliasMap, sentText } };
};
const cols = (m, n) => m.e.find(e => e.n === n).a.map(a => [a.n, !!a.pk, !!a.fk]);

test('A: the unedited Review question brings in the guide of every target database', () => {
  const ask = fs.readFileSync(path.join(__dirname, '../model-review.js'), 'utf8').match(/const ASK = '(.*?)';/)[1];
  for (const target of 'postgres mysql sqlite oracle sqlserver db2 databricks snowflake'.split(' ')) {
    const text = instructionFor('ask', ask, [], target);
    for (const topic of [target, 'physical', 'keys', 'naming']) assert.ok(text.includes(GUIDES[topic]), `${target}: ${topic}`);
  }
  assert.doesNotMatch(ask, /naming style/);
});

test('B1: a foreign key column added along with its relationship appears once', async () => {
  const s = job('shop');
  const { model } = await propose({ ...s.job, ops: [{ op: 'addEntity', ref: 'N', n: 'product_tag' },
    { op: 'addAttr', e: 'N', ref: 'N.1', n: 'product_id', t: 'integer', pk: true, nn: true },
    { op: 'addAttr', e: 'N', ref: 'N.2', n: 'tag_id', t: 'integer', pk: true, nn: true },
    { op: 'addRel', p: s.alias('product'), c: 'N' }, { op: 'addRel', p: s.alias('tag'), c: 'N' }] });
  assert.deepEqual(cols(model, 'product_tag').sort(), [['product_id', true, true], ['tag_id', true, true]]);
});

const members = s => [{ op: 'addAttr', e: s.alias('member'), ref: 'm', n: 'member_id', t: 'BIGINT', pk: true, nn: true },
  { op: 'delAttr', a: s.alias('member', 'email') }, { op: 'addAttr', e: s.alias('member'), ref: 'x', n: 'email', t: 'VARCHAR(320)', nn: true }];

test('B2: replacing a key column, so it is no longer unique, is refused', async () => {
  const s = job('members');
  await assert.rejects(propose({ ...s.job, ops: members(s) }), { message: KEY_LOST });
});

test('B3: renaming and retyping a key column into another is refused', async () => {
  const s = job('members'), a = s.alias('member', 'email');
  await assert.rejects(propose({ ...s.job, ops: [{ op: 'renameAttr', a, n: 'member_id' }, { op: 'setAttrType', a, t: 'INT AUTO_INCREMENT' },
    { op: 'addAttr', e: s.alias('member'), ref: 'x', n: 'email', t: 'VARCHAR(320)', nn: true }] }), { message: KEY_LOST });
});

test('B4: an identifying link that widens an existing key is refused', async () => {
  const s = job('crm');
  await assert.rejects(propose({ ...s.job, ops: [{ op: 'addEntity', ref: 'P', n: 'party' },
    { op: 'addAttr', e: 'P', ref: 'P.1', n: 'party_id', t: 'int', pk: true, nn: true },
    { op: 'addRel', p: 'P', c: s.alias('customer'), ident: true, card: '1:1' }] }), { message: KEY_LOST });
});

test('B5: a column the fix offered to make nullable is not deleted', async () => {
  const s = job('hr'), ops = [{ op: 'delAttr', a: s.alias('employee', 'middle_name') }];
  const question = 'Fix: drop middle_name, or split full_name and make middle_name nullable.';
  await assert.rejects(propose({ ...s.job, ops, question }), { message: KEPT });
  assert.ok((await propose({ ...s.job, ops, question: 'Fix: drop middle_name.' })).counts.Deletions);
});

test('a foreign key rename that would be dropped is refused, not reported as applied', async () => {
  const s = job('shop'), child = s.job.baseModel.e.find(e => e.a.some(a => a.fk)), column = child.a.find(a => a.fk);
  await assert.rejects(propose({ ...s.job, ops: [{ op: 'renameAttr', a: s.alias(child.n, column.n), n: 'other_name' }] }), { message: FK_RENAME });
});

test('common reply slips are read: a code fence, "d": null and a column deletion sent as "e"', async () => {
  const s = job('hr');
  const ops = [{ op: 'delAttr', e: s.alias('employee', 'middle_name') },
    { op: 'addAttr', e: s.alias('employee'), ref: 'n', n: 'started_on', t: 'DATE', d: null }];
  const { counts } = await propose({ ...s.job, text: '```json\n' + JSON.stringify(ops) + '\n```' });
  assert.deepEqual([counts.Deletions, counts.Additions], [1, 1]);
});

test('a link from a new table with no key is refused, so the replaced columns survive', async () => {
  const s = job('hr');
  await assert.rejects(propose({ ...s.job, ops: [{ op: 'addEntity', ref: 'N', n: 'agency' },
    { op: 'addAttr', e: 'N', ref: 'N.1', n: 'agency_name', t: 'VARCHAR2(100)', nn: true },
    { op: 'addRel', p: 'N', c: s.alias('employee') }, { op: 'delAttr', a: s.alias('employee', 'agency_name') }] }), { message: NO_KEY });
});

test('a new table with no columns is refused', async () => {
  const s = job('assets'), add = { op: 'addEntity', ref: 'N', n: 'owner' };
  await assert.rejects(propose({ ...s.job, ops: [add] }), { message: NO_COLUMNS });
  await assert.rejects(propose({ ...s.job, ops: [add, { op: 'addRel', p: 'N', c: s.alias('asset') }] }), { message: NO_KEY });
});

test('a key type that numbers itself is not copied to foreign keys in the SQL', () => {
  for (const type of ['INTEGER GENERATED BY DEFAULT AS IDENTITY', 'INT AUTO_INCREMENT', 'INT IDENTITY(1,1)', 'BIGSERIAL', 'bigserial', ' BIGSERIAL ', ' serial ',
    'NUMBER AUTOINCREMENT START 1 INCREMENT 1', 'NUMBER IDENTITY START 1 INCREMENT 1']) {
    const M = exam('shop'), customer = M.e.find(e => e.n === 'customer');
    customer.a.find(a => a.pk).t = type;
    syncFks(M);
    const sql = D.sql(M, M.target), numbered = sql.match(/^.*(?:IDENTITY|AUTO_?INCREMENT|SERIAL|START 1).*$/gim) || [];
    assert.equal(numbered.filter(line => /customer_id|client_ref|cust_no/i.test(line)).length, 1, `${type}\n${sql}`);
  }
});

test('"make it nullable, or drop it" keeps the column too', async () => {
  const s = job('hr'), ops = [{ op: 'delAttr', a: s.alias('employee', 'middle_name') }];
  await assert.rejects(propose({ ...s.job, ops, question: 'Fix: make middle_name nullable, or drop it.' }), { message: KEPT });
});

// A table of its own for a column of an existing one, linked from that existing table.
const move = (s, from, column, table, key, extra = [], rel = {}) => [{ op: 'addEntity', ref: 'N', n: table },
  ...[...key, ...extra].map(([n, t], i) => ({ op: 'addAttr', e: 'N', ref: `N.${i}`, n, t, pk: i < key.length })),
  { op: 'addAttr', e: 'N', ref: 'N.m', n: column, t: 'VARCHAR(100)' },
  { op: 'addRel', p: s.alias(from), c: 'N', ...rel }, { op: 'delAttr', a: s.alias(from, column) }];

test('a lookup table linked the wrong way round is refused, identifying or not', async () => {
  const s = job('hr');
  for (const [column, table] of [['agency_name', 'agency'], ['super_fund', 'super_fund']]) for (const ident of [false, true]) {
    await assert.rejects(propose({ ...s.job, ops: move(s, 'employee', column, table, [['code', 'VARCHAR(20)']], [], { ident }) }), { message: REVERSED });
  }
});

test('a reversed lookup is refused even when the lookup table has a date of its own', async () => {
  const s = job('hr');
  for (const date of ['registered_date', 'created_at', 'RegisteredDate']) for (const ident of [false, true]) {
    const ops = move(s, 'employee', 'agency_name', 'agency', [['code', 'VARCHAR(20)']], [[date, 'DATE']], { ident });
    await assert.rejects(propose({ ...s.job, ops }), { message: REVERSED }, date);
  }
});

test('satellite, history and subtype moves are still accepted', async () => {
  for (const [model, from, column, key, extra, ident] of [
    ['lakehouse', 'hub_customer', 'customer_name', [], [['load_date', 'TIMESTAMP']], true],
    ['assets', 'asset', 'serial_number', [['history_id', 'INTEGER']], [['valid_from', 'DATE']], false],
    ['shop', 'product', 'list_price', [['valid_from', 'DATE']], [], true],
    ['assets', 'asset', 'serial_number', [['history_id', 'INTEGER']], [['effectiveDate', 'DATE']], false],
    ['assets', 'asset', 'serial_number', [['history_id', 'INTEGER']], [['changed_at', 'TIMESTAMP']], false],
    ['assets', 'asset', 'serial_number', [['reading_date', 'DATE']], [], true],
    ['hr', 'employee', 'agency_name', [], [], true]]) {
    const s = job(model);
    assert.ok((await propose({ ...s.job, ops: move(s, from, column, `${from}_detail`, key, extra, { ident }) })).counts.Deletions, model);
  }
});
