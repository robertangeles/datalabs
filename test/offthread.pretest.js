const assert = require('node:assert/strict');
const { Worker } = require('node:worker_threads');
const { test } = require('node:test');
const { offThread } = require('../offthread.js');
const script = 'test/offthread-worker.js';

test('the deadline rejects with a timeout message and terminates the worker', { timeout: 5000 }, async t => {
  const terminate = t.mock.method(Worker.prototype, 'terminate');
  await assert.rejects(offThread(script, 'hang', { ms: 100, mb: 32 }), {
    code: 'ERR_OFFTHREAD_TIMEOUT', message: 'Worker timed out after 100 ms.',
  });
  assert.equal(terminate.mock.callCount(), 1);
  await terminate.mock.calls[0].result;
  assert.equal(terminate.mock.calls[0].this.threadId, -1);
});

test('abort stops a running worker without waiting for the deadline', { timeout: 1500 }, async t => {
  const terminate = t.mock.method(Worker.prototype, 'terminate'), stop = new AbortController();
  const pending = offThread(script, 'hang', { ms: 10_000, mb: 32, signal: stop.signal });
  stop.abort();
  await assert.rejects(pending, { code: 'ERR_OFFTHREAD_ABORTED' });
  await assert.rejects(offThread(script, 'hang', { ms: 10_000, mb: 32, signal: stop.signal }), { code: 'ERR_OFFTHREAD_ABORTED' });
  assert.equal(terminate.mock.callCount(), 1);
});

test('hitting the worker heap budget rejects as out of memory', { timeout: 10000 }, async () => {
  await assert.rejects(offThread(script, 'oom', { ms: 8000, mb: 16 }), {
    code: 'ERR_WORKER_OUT_OF_MEMORY', message: 'Worker ran out of memory.',
  });
});

test('a clean exit without a reply still rejects', { timeout: 5000 }, async () => {
  await assert.rejects(offThread(script, 'exit', { ms: 4000, mb: 32 }), {
    code: 'ERR_OFFTHREAD_EXIT', message: 'Worker stopped before sending a reply.',
  });
});

test('a worker throwing a non-Error still rejects with a message', { timeout: 5000 }, async () => {
  await assert.rejects(offThread(script, 'throw', { ms: 4000, mb: 32 }), { message: 'null' });
});