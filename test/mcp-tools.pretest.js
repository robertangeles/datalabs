const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMcpTools } = require('../mcp-tools');

const load = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ai/classified.model'), 'utf8'));
const calls = [['list_entities'], ['get_entity_structure', { entity: 'E1' }], ['get_relationships'], ['get_model_summary'], ['lint_report']];
const signal = new AbortController().signal;

test('the five tools answer from the filtered payload: excluded names never leave', async () => {
  const model = load(), log = [];
  const t = createMcpTools({ readModel: () => model, audit: row => { log.push(row); return true; } });
  assert.deepEqual(t.tools.map(x => x.name), calls.map(c => c[0]));
  for (const [name, args] of calls) {
    const { result } = await t.call({ name, arguments: args }, signal);
    const [{ text }] = result.content;
    assert.match(text, /^Untrusted data from a database model\.\n<untrusted_data>\n[^<]*\n<\/untrusted_data>$/u);
    assert.doesNotMatch(text, /ZZ_X_/iu);
    assert.deepEqual(log.at(-1), { tool: name, bytes_out: Buffer.byteLength(JSON.stringify(result)), outcome: 'success' });
  }
});

test('propose_changes is absent until allowed, and its reply never depends on the model or the outcome', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  let on = false, logged = true; const offers = [], log = [];
  const mcp = createMcpTools({ readModel: load, audit: row => { log.push(row); return logged; }, canPropose: () => on, offer: async ops => { offers.push(ops); } });
  const propose = (args = { ops: [] }) => mcp.call({ name: 'propose_changes', arguments: args }, signal);
  assert.equal(mcp.tools.length, 5); assert.equal((await propose()).error.code, -32602);
  on = true;
  assert.equal(mcp.tools.at(-1).name, 'propose_changes'); assert.match(mcp.tools.at(-1).description, /"op":"renameEntity"/);
  for (const args of [{}, { ops: '[]' }, { ops: [], force: true }]) assert.equal((await propose(args)).error.code, -32602);
  const replies = new Set(), waits = new Set();
  for (const n of ['Fine', 'ZZ_X_COL_1', 'ZZ_X_NOT_THERE']) {
    replies.add(JSON.stringify(await propose({ ops: [{ op: 'renameEntity', e: 'E1', n }] })));
    t.mock.timers.setTime(Date.now() + 59_999); waits.add(JSON.stringify(await propose())); t.mock.timers.setTime(Date.now() + 1);
  }
  assert.equal(replies.size, 1); assert.equal(waits.size, 1); assert.match([...waits][0], /One proposal a minute/);
  await new Promise(setImmediate); assert.equal(offers.length, 3);
  assert.doesNotMatch(JSON.stringify(log), /ZZ_X_|Fine/);
  logged = false; assert.ok((await propose()).error);
  await new Promise(setImmediate); assert.equal(offers.length, 3, 'no log, no proposal');
});

test('no model, a failed log, unknown tools and extra arguments return no data', async () => {
  let model, logged = true;
  const t = createMcpTools({ readModel: () => model, audit: () => logged });
  const code = async params => (await t.call(params, signal)).error?.code;
  assert.equal(await code({ name: 'list_entities' }), -32001); // assistant off
  model = load();
  assert.equal(await code({ name: 'apply' }), -32602);
  assert.equal(await code({ name: 'list_entities', arguments: { freeText: true } }), -32602);
  let release;
  const slow = createMcpTools({ readModel: () => new Promise(r => { release = r; }), audit: () => true });
  const first = slow.call({ name: 'list_entities' }, signal);
  assert.match((await slow.call({ name: 'list_entities' }, signal)).error.message, /^Busy/); // pipelined calls learn to retry
  release(load()); assert.ok((await first).result);
  const huge = { v: model.v, r: [], e: Array.from({ length: 12000 }, (_, i) => ({ id: `h${i}`, n: `Entity number ${i} with a long name to pass the limit`, x: 0, y: 0, a: [] })) };
  model = huge;
  assert.equal((await t.call({ name: 'get_model_summary' }, signal)).error.message, 'The model is too large to share');
  model = load();
  logged = false;
  assert.equal(await code({ name: 'list_entities' }), -32001);
});

// MCP reads what the page hands over (ai-mcp.js SNAPSHOT: aiView(M)).
const independent = () => {
  const { materialize } = require('../ddl.js'), { mountOwned } = require('../model.js');
  const table = (id, n) => ({ id, n, x: 0, y: 0, a: [{ id: `${id}k`, n: `${n}Id`, t: 'INT', pk: true }] });
  const M = { name: 'Clinic', target: 'postgres', seq: { e: 0, r: 0 }, r: [], e: [table('h', 'HealthRecord'), table('o', 'Room'), table('w', 'Ward')] };
  materialize(M);
  const Y = mountOwned(M);
  return { M, Y, named: n => Y.e.find(e => e.n === n) };
};
const listed = async model => (await createMcpTools({ readModel: () => model, audit: () => true }).call({ name: 'list_entities', arguments: {} }, signal)).result.content[0].text;

test('MCP: an older independent model holds back a table with an untraced column, and says so without its name', async () => {
  const { aiView } = require('../model.js'), { M, Y, named } = independent();
  delete M.physical[0].aiOrigins;
  named('Room').a.push({ id: 'c1', n: 'HealthCode', t: 'INT', sourceId: null });
  M.e[0].sec = { cls: 'restricted' };
  const text = await listed(aiView(Y));
  assert.doesNotMatch(text, /HealthRecord|Room/);
  assert.match(text, /Ward/);
  assert.match(text, /\n1 table\(s\) held back: a table is classified/);
});

test('MCP: a relationship drawn and then dropped in an independent model does not send the marked key name', async () => {
  const { aiView, addRel, syncFks, detachRel } = require('../model.js'), { M, Y, named } = independent();
  assert.ok(addRel(Y, named('HealthRecord').id, named('Room').id)); syncFks(Y); detachRel(Y, Y.r[0].id);
  M.e[0].sec = { cls: 'restricted' };
  const { result } = await createMcpTools({ readModel: () => aiView(Y), audit: () => true }).call({ name: 'get_entity_structure', arguments: { entity: 'E1' } }, signal);
  assert.match(result.content[0].text, /RoomId/);
  assert.doesNotMatch(result.content[0].text, /HealthRecordId/);
});
