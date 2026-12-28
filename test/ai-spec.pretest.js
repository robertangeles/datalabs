const test = require('node:test'), assert = require('node:assert/strict');
const { createAiAdmission } = require('../ai-admission'), { createAiSessions } = require('../ai-sessions');
const spec = { text: 'A Reef has a code.\nCodes are unique.', thread: [], id: 'one' };
const model = { name: 'Sea', target: 'postgres', e: [], r: [] };
const { syncFks, syncConcepts, syncPhysical } = require('../model');
syncFks(model); syncConcepts(model); syncPhysical(model);
const request = { provider: 'local', modelName: 'test', mode: 'propose', namespace: 'logical', question: 'Build it', model, spec };
function setup(reply) {
  const rows = [], calls = [], server = { host: '127.0.0.1', port: 8888 };
  const audit = { append: async row => { rows.push(row); return { ok: true }; } };
  const admission = createAiAdmission({ audit, localServer: () => server, binding: async () => server,
    send: async (_, wire) => { calls.push(wire.body); return { status: 200, bodyText: JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply || [
      { why: [{ line: 1, reason: 'Use Reef for the site' }, { line: 99, reason: 'Synthetic key' }], gaps: [{ line: 2, reason: 'Unique rule' }] },
      { op: 'addEntity', ref: 'reef', n: 'Reef' }, { op: 'addAttr', e: 'reef', ref: 'id', n: 'id', t: 'int', pk: true },
    ]) } }] }) }; } });
  const api = createAiSessions({ admission, audit });
  return { api, calls, rows, server, preview: extra => api.preview('doc', { ...request, ...extra }) };
}
test('a document is not ordinary Local consent; bind source and destination, no source history or log', async () => {
  const { api, calls, rows, preview, server } = setup();
  const blank = await preview({ spec: undefined, mode: 'ask' });
  await api.send('doc', blank.previewId);
  const p = await preview();
  assert.match(p.body, /A Reef has a code/); assert.ok(!p.approved && !p.firstLocal);
  const review = await api.send('doc', p.previewId);
  assert.equal(calls[1], p.body); assert.ok(review.proposalId, review.error);
  assert.match(review.trace, /Line 1: A Reef has a code/); assert.match(review.trace, /Assumption: Synthetic key/);
  assert.match(review.trace, /Not added to the model[\s\S]*Line 2: Codes are unique/);
  assert.ok((await preview()).approved); assert.ok(!(await preview({ spec: { ...spec, text: 'Changed.' } })).approved);
  assert.doesNotMatch((await preview({ provider: 'openai', spec: undefined })).body, /Reef|Synthetic key/);
  assert.doesNotMatch(JSON.stringify(rows), /Reef|Synthetic key/);
  const pending = await preview(); server.port++;
  assert.ok((await api.send('doc', pending.previewId)).error); assert.equal(calls.length, 2);
  server.host = '192.0.2.1'; assert.ok((await preview()).error);
});
test('no hosted, malformed, empty, binary or oversized specification', async () => {
  const { preview } = setup();
  assert.ok((await preview({ provider: 'openai' })).error);
  for (const text of ['', '  ', 'a\0b', '\ud800', 'é'.repeat(16385)]) assert.ok((await preview({ spec: { ...spec, text } })).error);
});

test('a conflict or why question cannot smuggle operations into review', async () => {
  for (const question of ['Which key?', '']) {
    const { api, preview } = setup([{ why: [{ line: 1, reason: 'Reef' }], question }, { op: 'addEntity', ref: 'r', n: 'Reef' }]);
    const p = await preview({ question: question ? 'Build it' : 'Why use Reef?' });
    const response = await api.send('doc', p.previewId);
    assert.ok(!response.proposalId); assert.match(response.trace, /Lines not cited: 2/);
  }
});
