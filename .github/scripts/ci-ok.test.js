'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { reconcile } = require('./ci-ok.js');

const sha = 'a'.repeat(40);
const newer = 'b'.repeat(40);
const pr = {
  number: 17, state: 'open', base: { ref: 'main', repo: { id: 1478761325 } },
  head: { sha, ref: 'topic', repo: { id: 1478761325 } },
};

function fixture(overrides = {}, listed = [pr]) {
  const writes = [];
  const options = {
    eventName: 'status', event: { context: 'qa-pass', sha }, trustedSha: 'c'.repeat(40),
    decide: async () => ({ lint: 'success', 'qa-pass': 'success' }),
    request: async (path, query, body) => {
      if (path === '/pulls') return listed;
      if (path === '/pulls/17') return listed[0];
      if (path === '/check-runs') { writes.push(body); return body; }
      assert.fail('Unexpected API path');
    },
    ...overrides,
  };
  return { run: () => reconcile(options), writes, options };
}

test('late status event publishes only on its exact current PR head', async () => {
  const { run, writes } = fixture();
  await run();
  assert.deepEqual(writes.map(x => [x.name, x.head_sha, x.status, x.conclusion]), [['ci-ok', sha, 'completed', 'success']]);
});

test('non-green inputs or a head shared by two PRs report failure', async () => {
  for (const [eventName, event] of [
    ['pull_request_target', { pull_request: { head: { sha } } }],
    ['workflow_run', { workflow_run: { head_sha: sha, event: 'pull_request' } }],
  ]) {
    const { run, writes } = fixture({ eventName, event, decide: async () => ({ audit: 'failure' }) });
    await run();
    assert.equal(writes[0].conclusion, 'failure');
  }
  const shared = fixture({ decide: () => assert.fail('Should not evaluate') }, [pr, { ...pr, number: 18 }]);
  await shared.run();
  assert.deepEqual(shared.writes.map(x => x.conclusion), ['failure']);
});

test('head SHA or ref changing during evaluation prevents any stale publish', async () => {
  for (const change of [{ sha: newer }, { ref: 'renamed' }]) {
    const { run, writes, options } = fixture();
    const request = options.request;
    let reads = 0;
    options.request = async (...args) => args[0] === '/pulls/17' && ++reads === 2
      ? { ...pr, head: { ...pr.head, ...change } } : request(...args);
    await run();
    assert.deepEqual([reads, writes], [2, []]);
  }
});

test('irrelevant events and foreign base repositories publish nothing', async () => {
  for (const event of [{ context: 'elsewhere', sha }, { context: 'qa-pass', sha: 'main' }]) {
    await fixture({ event, request: () => assert.fail('Should not call the API') }).run();
  }
  const foreign = fixture({}, [{ ...pr, base: { ...pr.base, repo: { id: 1 } } }]);
  await foreign.run();
  assert.deepEqual(foreign.writes, []);
});

test('paused workflow has no automatic trigger and a manual run publishes nothing', async () => {
  const workflow = readFileSync(`${__dirname}/../workflows/ci-ok.yml`, 'utf8');
  assert.match(workflow, /^on: workflow_dispatch$/m);
  assert.doesNotMatch(workflow, /^ {2}(pull_request_target|workflow_run|status):/m);
  await fixture({ eventName: 'workflow_dispatch', event: {}, request: () => assert.fail('Should not call the API') }).run();
});
