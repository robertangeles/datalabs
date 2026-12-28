// run: node --test test/ai-claim.pretest.js: propose, review and the one-time claim. No sockets.
const test = require('node:test'), assert = require('node:assert/strict');
const { createAiAdmission } = require('../ai-admission.js'), { createAiSessions } = require('../ai-sessions.js');
const { syncFks, syncConcepts, syncPhysical } = require('../model');

const KEY = 'synthetic/key-fixture', rename = [{ op: 'renameEntity', e: 'E1', n: 'Renamed' }];
const answer = text => JSON.stringify({ choices: [{ message: { content: text } }] });
function M() {
  const table = id => ({ id, n: `Table_${id}`, x: 0, y: 0, a: [{ id: `${id}_c`, n: `col_${id}`, t: 'int', pk: true }] });
  const model = { name: 'Shop', target: 'postgres', r: [], e: [table('t1'), table('t2')] };
  syncFks(model); syncConcepts(model); syncPhysical(model);
  return model;
}
function rig() {
  const r = { sends: 0, rows: [], reply: answer(JSON.stringify(rename)) };
  const audit = { append: async row => { r.rows.push(row); return { ok: true }; } };
  const admission = createAiAdmission({ app: '1.0.0', audit, binding: async provider => ({ provider, host: 'api.openai.com', value: KEY }),
    send: async () => { r.sends++; return { status: 200, bodyText: r.reply }; } });
  r.api = createAiSessions({ admission, audit, app: '1.0.0', confirmSend: async () => true });
  r.preview = extra => r.api.preview('doc', { model: M(), provider: 'openai', modelName: 'synthetic-model', mode: 'propose', namespace: 'logical', question: 'Rename it', ...extra });
  r.propose = async (reply, extra) => { if (reply !== undefined) r.reply = answer(reply); return r.api.send('doc', (await r.preview(extra)).previewId); };
  return r;
}

test('the review holds no model; one matching claim returns it, a second or a wrong one finds nothing', async () => {
  const r = rig(), review = await r.propose(), { proposalId } = review;
  assert.deepEqual(Object.keys(review).sort(), ['counts', 'groups', 'proposalId']);
  assert.deepEqual(review.groups.flatMap(g => g.rows).map(x => [x.path, x.before, x.after]), [['/e/t1/n', 'Table_t1', 'Renamed']]);
  assert.ok((await r.api.claim('other', { proposalId, model: M() })).error);
  assert.ok((await r.api.claim('doc', { proposalId: 'wrong', model: M() })).error);
  const [first, second] = await Promise.all([1, 2].map(() => r.api.claim('doc', { proposalId, model: M() })));
  const expected = M(); Object.assign(expected.e[0], { n: 'Renamed', pn: 'Table_t1' });
  assert.deepEqual(first, { model: expected });
  assert.match(second.error, /can no longer be used/); assert.equal(second.model, undefined);
  assert.equal(r.sends, 1);
  assert.deepEqual(r.rows.map(x => x.event), ['send', 'answer', 'proposal', 'accepted']);
  assert.deepEqual(r.rows[2].changes, { add: 0, modify: 0, rename: 1, delete: 0 });
});

test('a claim after the model changed is refused, logged and uses the proposal up', async () => {
  const r = rig(), { proposalId } = await r.propose(), changed = M();
  changed.e[1].n = 'Edited';
  for (const model of [changed, M()]) { // even going back to the reviewed model does not revive it
    const out = await r.api.claim('doc', { proposalId, model });
    assert.ok(out.error); assert.equal(out.model, undefined);
  }
  assert.ok((await r.api.claim('doc', { proposalId: (await r.propose()).proposalId })).error, 'a claim without the model');
  assert.deepEqual(r.rows.filter(x => x.event === 'refused_stale').map(x => x.reason), ['stale', 'stale']);
});

test('a new preview, cancel, close and switching off each discard a waiting proposal', async () => {
  for (const discard of [r => r.preview(), r => r.preview({ mode: 'ask' }), r => r.api.cancel('doc'), r => r.api.close('doc'), r => r.api.off()]) {
    const r = rig(), { proposalId } = await r.propose();
    assert.ok(proposalId);
    await discard(r);
    assert.ok((await r.api.claim('doc', { proposalId, model: M() })).error);
  }
});

test('cancel while the worker checks the reply leaves nothing to claim', async () => {
  const r = rig(), { previewId } = await r.preview(), flight = r.api.send('doc', previewId);
  while (!r.rows.some(x => x.event === 'answer')) await new Promise(done => setImmediate(done));
  r.api.cancel('doc');
  assert.deepEqual(await flight, { error: 'Cancelled.' });
  assert.equal(r.rows.some(x => x.event === 'proposal'), false);
});

test('an MCP offer changes nothing by itself; one claim of the same snapshot returns it, and stopping proposals voids it', async () => {
  const base = JSON.stringify(M()), signal = new AbortController().signal;
  let on = true;
  const offer = (r, ops, model = base) => r.api.offer('doc', { base: model, opsText: JSON.stringify(ops), live: () => on }, signal);
  const r = rig(), review = await offer(r, rename);
  assert.deepEqual(Object.keys(review).sort(), ['counts', 'groups', 'proposalId']);
  const expected = M(); expected.e[0].n = 'Renamed';
  assert.deepEqual(await r.api.claim('doc', { proposalId: review.proposalId, model: base }), { model: expected });
  assert.ok((await r.api.claim('doc', { proposalId: review.proposalId, model: base })).error);
  assert.equal(r.sends, 0);
  assert.deepEqual(r.rows.map(({ event, route, provider }) => [event, route, provider]), [['proposal', 'mcp', undefined], ['accepted', 'mcp', undefined]]);
  const again = await offer(r, rename); on = false;
  assert.ok((await r.api.claim('doc', { proposalId: again.proposalId, model: base })).error); on = true;
  // Refused, empty, or an excluded name: nothing to review and no reason given.
  const hidden = M(); hidden.e[1].sec = { cls: 'restricted' };
  for (const [ops, model] of [[[]], [[{ op: 'renameEntity', e: 'E9', n: 'X' }]], [[{ op: 'renameEntity', e: 'E1', n: 'Table_t2' }], JSON.stringify(hidden)]]) assert.equal(await offer(r, ops, model), undefined);
  await r.preview();
  assert.equal(await offer(r, rename), undefined, 'a chat request waiting for Send is not replaced');
});

test('hostile replies are refused without a retry, and Object.prototype is untouched', async () => {
  const r = rig(), keys = Reflect.ownKeys(Object.prototype), add = { op: 'addEntity', ref: 'new', n: 'New' };
  const escaped = `[{"op":"renameEntity","e":"E1","n":"${KEY.replace('/', '\\/').replace('s', '\\u0073')}"}]`;
  const bad = ['not JSON', '{}', ...['__proto__', 'constructor', 'prototype', '\\u005f_proto__'].map(k => `[{"op":"delEntity","e":"E1","${k}":{"polluted":1}}]`),
    '['.repeat(10_000) + ']'.repeat(10_000), JSON.stringify(Array(501).fill(rename[0])), '[]' + ' '.repeat(2 * 1024 * 1024),
    JSON.stringify([{ op: 'renameEntity', e: 't1', n: 'Raw id' }]), JSON.stringify([{ ...add, d: 'GO' }]), JSON.stringify([{ ...add, sec: {} }]),
    JSON.stringify([{ ...add, n: KEY }]), escaped];
  for (const [i, text] of bad.entries()) {
    const out = await r.propose(text);
    assert.match(out.error, /refused|not usable/, `${i}: ${text.slice(0, 60)}`);
    assert.equal(out.proposalId, undefined);
    assert.ok(!JSON.stringify(out).includes(KEY));
    assert.equal(r.sends, i + 1);
  }
  assert.deepEqual(Reflect.ownKeys(Object.prototype), keys);
  assert.ok((await r.propose(JSON.stringify(rename))).proposalId, 'a good proposal still works');
});

test('deleting something with a description says why', async () => {
  const r = rig(), withDesc = pick => { const model = M(); pick(model.e[0]).d = 'Private'; return { model }; };
  for (const [pick, op] of [[e => e, { op: 'delEntity', e: 'E1' }], [e => e.a[0], { op: 'delAttr', a: 'E1.1' }], [e => e.a[0], { op: 'delEntity', e: 'E1' }]]) {
    const out = await r.propose(JSON.stringify([op]), withDesc(pick));
    assert.match(out.error, /has a description.*Delete it yourself/, JSON.stringify(op));
  }
});

test('a reply with extra text says to ask again', async () => {
  const r = rig();
  for (const text of [`Here you go: ${JSON.stringify(rename)}`, `${JSON.stringify(rename)} Done.`, '```json\n[]\n```\nDone.'])
    assert.match((await r.propose(text)).error, /not usable.*has not changed.*Ask again/, text);
});

test('only the logical model can be changed, and a proposal is not remembered as a turn', async () => {
  const r = rig();
  for (const namespace of [undefined, 'physical']) {
    assert.deepEqual(await r.preview({ namespace }), { error: 'Changes can be proposed only for the logical model.' });
  }
  await r.propose();
  assert.doesNotMatch((await r.preview({ mode: 'ask', question: 'Next' })).body, /Renamed|Rename it/);
});

test('a change to an existing primary key is refused with a message that says why', async () => {
  const r = rig();
  assert.match((await r.propose(JSON.stringify([{ op: 'addAttr', e: 'E1', ref: 'k', n: 'more', t: 'int', pk: true }]))).error, /primary key.*has not changed/);
});
