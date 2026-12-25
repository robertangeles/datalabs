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
