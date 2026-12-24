const { test } = require('node:test');
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const { createReaderHost } = require('../reader-host');
const nextMessage = child => once(child, 'message', { signal: AbortSignal.timeout(4000) });
function setup(t, mode, timings = {}) {
  const children = [], messages = [], sent = [];
  const host = createReaderHost({ timings: { stallMs: 700, deadlineMs: 2500, graceMs: 150, killMs: 150, ...timings }, spawn() {
    const c = fork(require.resolve('./reader-fixture'), [mode], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], execArgv: [], env: {} });
    children.push(c); c.on('message', m => messages.push(m));
    const send = c.send.bind(c); c.send = (m, cb) => { sent.push(m); return send(m, cb); }; return c;
  } });
  t.after(async () => { for (const c of children) if (c.pid && c.exitCode === null && c.signalCode === null) { const end = once(c, 'exit'); c.kill('SIGKILL'); await end; } });
  return { host, children, messages, sent };
}
test('clean exit, one fixed start, busy slot and reuse', async t => {
  const { host, children, sent } = setup(t, 'ok');
  const result = host.run(); await assert.rejects(host.run(), { code: 'BUSY' });
  assert.equal(await result, undefined); assert.equal(children[0].exitCode, 0);
  assert.deepEqual(sent, [{ t: 'start' }]); await host.run(); assert.equal(children.length, 2);
});
test('tight loop stalls while parent keeps ticking', async t => {
  const { host } = setup(t, 'loop'); let ticks = 0;
  const timer = setInterval(() => ticks++, 20); t.after(() => clearInterval(timer));
  await assert.rejects(host.run(), { code: 'STALL' }); assert.ok(ticks > 5); assert.equal(await host.cancel(), true);
});
test('valid heartbeats cannot extend hard deadline', async t => {
  const { host, messages } = setup(t, 'active', { deadlineMs: 1100 });
  await assert.rejects(host.run(), { code: 'DEADLINE' });
  assert.ok(messages.filter(m => m.t === 'hb').length >= 3); assert.equal(await host.cancel(), true);
});
test('cancel and shutdown reap; stopping rejects work', async t => {
  const { host } = setup(t, 'cancel'); const result = host.run();
  const rejected = assert.rejects(result, { code: 'CANCELLED' });
  const reaped = host.cancel(); await assert.rejects(host.run(), { code: 'STOPPING' });
  await rejected; assert.equal(await reaped, true); assert.equal(await host.shutdown(), true);
  await assert.rejects(host.run(), { code: 'STOPPING' });
});
for (const mode of ['crash', 'fail']) test(mode + ' exposes fixed failure only', async t => {
  const { host } = setup(t, mode); await assert.rejects(host.run(), { code: 'FAILED', message: 'Reader stopped.' });
  assert.equal(await host.cancel(), true);
});

const pause = ms => new Promise(r => setTimeout(r, ms));
function fakeHost(t, extra = {}) {
  const c = new EventEmitter(); c.kill = () => { c.kills++; }; c.kills = 0;
  c.postMessage = m => c.sent.push(m); c.sent = [];
  const host = createReaderHost({ spawn: () => c, timings: { stallMs: 500, deadlineMs: 1000, graceMs: 30, killMs: 30, ...extra } });
  t.after(() => c.emit('exit', 1));
  return { c, host, hello: () => c.emit('message', { t: 'hello', node: '24.0.0', pid: 999999 }) };
}
test('cancellation awaits cooperative operation cleanup', async t => {
  const { host, children, messages } = setup(t, 'cancel');
  const result = host.run(); const rejected = assert.rejects(result, { code: 'CANCELLED' });
  while (!messages.some(m => m.t === 'hb')) await nextMessage(children[0]);
  assert.equal(await host.cancel(), true); await rejected;
  assert.ok(messages.some(m => m.t === 'hb' && m.phase === 'close'));
});
test('late spawn after cancellation still terminates; unconfirmed exit fails closed', async t => {
  const { c, host } = fakeHost(t); const rejected = assert.rejects(host.run(), { code: 'CANCELLED' });
  const reaped = host.shutdown(); await rejected; await pause(40);
  const kills = c.kills; c.emit('spawn'); assert.ok(c.kills > kills);
  assert.equal(await reaped, false); await assert.rejects(host.run(), { code: 'STOPPING' });
});
test('done requires clean exit and silent terminal is bounded', async t => {
  const { c, host, hello } = fakeHost(t); const result = host.run(); hello();
  c.emit('message', { t: 'done' });
  await assert.rejects(host.run(), { code: 'BUSY' });
  await assert.rejects(result, { code: 'FAILED' }); assert.ok(c.kills > 0);
});
for (const messages of [
  [{ t: 'done' }],
  [{ t: 'hello', node: '24.0.0', pid: 1 }, { t: 'hello', node: '24.0.0', pid: 1 }],
  [{ t: 'hello', node: '24.0.0', pid: 1 }, { t: 'done' }, { t: 'done' }],
  [{ t: 'hello', node: '24.0.0', pid: 1 }, { t: 'fail', code: 'secret' }],
  [{ t: 'hello', node: '24.0.0', pid: 1 }, { t: 'hb', phase: 'query', n: -1, plain: false }],
  [{ t: 'hello', node: '24.0.0', pid: 1 }, { t: 'done', json: 'x'.repeat(2000) }],
  [{ t: 'hello', node: '24.0.0', pid: 1 }, ...Array(21).fill({ t: 'hb', phase: 'query', n: 0, plain: false })],
]) test('reject malformed, out of order, duplicate or flooding IPC ' + JSON.stringify(messages).slice(0, 100), async t => {
  const { c, host } = fakeHost(t); const rejected = assert.rejects(host.run(), { code: 'PROTOCOL' });
  for (const m of messages) c.emit('message', m); await rejected; assert.ok(c.kills > 0);
});
test('Node spawn failure closes without exit and releases slot', async () => {
  const host = createReaderHost({ spawn: () => fork(require.resolve('./reader-fixture'), [], { execPath: '/no-such-reader-node', silent: true }) });
  await assert.rejects(host.run(), { code: 'FAILED' }); assert.equal(await host.cancel(), true);
  await assert.rejects(host.run(), { code: 'FAILED' }); assert.equal(await host.shutdown(), true);
});
for (const mode of ['callback', 'throw', 'disconnect']) test('transport failure: ' + mode, async t => {
  const { c, host, hello } = fakeHost(t);
  if (mode === 'callback') { delete c.postMessage; c.send = (m, cb) => cb(new Error('private')); }
  if (mode === 'throw') c.postMessage = () => { throw new Error('private'); };
  const rejected = assert.rejects(host.run(), { code: 'FAILED' }); hello();
  if (mode === 'disconnect') c.emit('disconnect'); await rejected;
});

test('POSIX quit escalates ignored cancel and SIGTERM, then reaps', { skip: process.platform === 'win32' }, async t => {
  const { host, children, messages } = setup(t, 'stubborn');
  const result = host.run(); const rejected = assert.rejects(result, { code: 'CANCELLED' });
  while (!messages.some(m => m.t === 'hb')) await nextMessage(children[0]);
  assert.equal(await host.shutdown(), true); await rejected;
  assert.equal(children[0].signalCode, 'SIGKILL');
  assert.throws(() => process.kill(children[0].pid, 0), { code: 'ESRCH' });
});
test('parent disconnect makes the shared child exit', async t => {
  // Isolate the child's disconnect handler from the host's own termination.
  const c = fork(require.resolve('./reader-fixture'), ['active'], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'], env: {}, execArgv: [] });
  t.after(async () => { if (c.exitCode === null && c.signalCode === null) { const end = once(c, 'exit'); c.kill('SIGKILL'); await end; } });
  await nextMessage(c); c.send({ t: 'start' }); await nextMessage(c);
  const ended = once(c, 'exit'); c.disconnect(); assert.deepEqual(await ended, [0, null]);
});
for (const race of ['changed pid', 'exit']) test('force kill guard: ' + race, async t => {
  const calls = []; t.mock.method(process, 'kill', (...args) => calls.push(args));
  const { c, host, hello } = fakeHost(t); c.pid = 12345;
  const rejected = assert.rejects(host.run(), { code: 'CANCELLED' }); c.emit('spawn'); hello();
  const reaped = host.cancel(); await rejected;
  if (race === 'exit') c.emit('exit', 0); else c.pid++;
  assert.equal(await reaped, race === 'exit'); await pause(100); assert.deepEqual(calls, []);
});
test('done followed by nonzero exit cannot succeed', async t => {
  const { c, host, hello } = fakeHost(t); const rejected = assert.rejects(host.run(), { code: 'FAILED' });
  hello(); c.emit('message', { t: 'done' }); c.emit('exit', 7); await rejected;
});
for (const doneFirst of [false, true]) test(`absolute deadline wins over late ${doneFirst ? 'exit' : 'done'}`, async t => {
  let now = 0; t.mock.method(performance, 'now', () => now);
  const { c, host, hello } = fakeHost(t, { deadlineMs: 100 });
  const rejected = assert.rejects(host.run(), { code: 'DEADLINE' }); hello();
  if (doneFirst) c.emit('message', { t: 'done' });
  now = 101; // The monotonic deadline passed but the timer callback has not run yet.
  if (!doneFirst) c.emit('message', { t: 'done' });
  c.emit('exit', 0); await rejected;
});
test('a fail followed by another terminal reply is a protocol error', async t => {
  const { c, host, hello } = fakeHost(t); const rejected = assert.rejects(host.run(), { code: 'PROTOCOL' });
  hello(); c.emit('message', { t: 'fail', code: 'FAILED' }); c.emit('message', { t: 'done' });
  c.emit('exit', 0); await rejected;
});
test('the child cannot report an unsolicited cancellation', async t => {
  const { c, host, hello } = fakeHost(t); const rejected = assert.rejects(host.run(), { code: 'PROTOCOL' });
  hello(); c.emit('message', { t: 'fail', code: 'CANCELLED' }); c.emit('exit', 0); await rejected;
});
