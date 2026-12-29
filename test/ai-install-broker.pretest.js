// run: node --test test/ai-install-broker.pretest.js: host broker and profile client over a private Unix socket in a temp dir.
// Synthetic fixtures only: a fake secret-tool runner and a fake send. No keyring, DNS, provider or TCP.
const nodeTest = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net');
const { createBroker } = require('../ai-install-broker.js'), T = require('../ai-transport.js');
const test = (name, fn) => nodeTest(name, { skip: process.platform !== 'linux' }, fn);

const KEY = 'fixture42', ATTR = ['app', 'archos-datalabs-single-install'];
async function rig(t, { send = async () => ({ status: 200, bodyText: '{}' }), ...opts } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adl-broker-')), file = path.join(dir, 'host'), calls = [], store = new Map();
  const run = async (args, input) => {
    calls.push([args, input]);
    const [verb, ...rest] = args, p = rest[rest.indexOf('provider') + 1];
    if (verb === 'store') { store.set(p, input); return { code: 0, stdout: '', stderr: '' }; }
    if (verb === 'clear') { store.delete(p); return { code: 0, stdout: '', stderr: '' }; }
    return store.has(p) ? { code: 0, stdout: store.get(p), stderr: '' } : { code: 1, stdout: '', stderr: '' };
  };
  const broker = createBroker({ run, send, ...opts });
  await broker.serve(file);
  t.after(async () => { await broker.close(); fs.rmSync(dir, { recursive: true }); });
  return { file, calls, store, broker, call: (req, signal) => T.brokerCall(req, signal, file) };
}
const raw = (file, text) => new Promise(resolve => { // a hostile client: whatever bytes, then whatever comes back
  const s = net.createConnection({ path: file }), out = [];
  s.on('data', d => out.push(d)); s.on('close', () => resolve(Buffer.concat(out).toString())); s.on('error', () => {});
  s.write(text);
});

const completion = text => require('../ai-providers').WIRES.openai.request(text, [], 'synthetic-model', 'ask').body;

test('the old ambient bus slot entry cannot serve a socket', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
  try {
    const result = require('node:child_process').spawnSync(process.execPath,
      [require.resolve('../build/qa-openai-slot'), path.join(dir, 'slot'), '192.0.3.1'],
      { env: { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent' }, timeout: 1500 });
    assert.equal(result.status, 2);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('slot owner refuses a missing app session, local pin, EOF or stale approval before creating the channel', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
  const bus = { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent' };
  const pin = '192.0.3.1', review = '1'.repeat(64);
  try {
    for (const [ip, env, input, challenge] of [[pin, {}, '', false], ['127.0.0.1', bus, '', false],
      [pin, bus, '', true], [pin, bus, `approve stale bind ${pin} ${review}\n`, true]]) {
      const result = require('node:child_process').spawnSync(process.execPath,
        [require.resolve('../build/qa-openai-owner'), dir, ip, review], { env, input, timeout: 3000 });
      assert.equal(result.status, 2);
      assert.equal(result.stderr.toString().includes(` bind ${pin} ${review}`), challenge);
      assert.deepEqual(fs.readdirSync(dir), []);
    }
  } finally { fs.rmSync(dir, { recursive: true }); }
});

test('app IPC permits only the fixed lookup, never arbitrary operations or diagnostic output', async () => {
  const { EventEmitter, once } = require('node:events');
  const child = new EventEmitter(), calls = [];
  child.connected = true;
  child.kill = () => { child.connected = false; };
  child.send = result => child.emit('reply', result);
  require('../ai-install-broker').bindOpenAI(child, async args => {
    calls.push(args);
    return { code: 1, stdout: KEY, stderr: 'diagnostic' };
  });
  const reply = once(child, 'reply');
  child.emit('message', 'lookup');
  assert.deepEqual(await reply, [{ code: 2 }]);
  child.emit('message', { op: 'lookup', provider: 'openrouter' });
  assert.equal(child.connected, false);
  assert.deepEqual(calls, [['lookup', ...ATTR, 'provider', 'openai']]);
});

test('QA host refuses a valid completion without trusted approval', async t => {
  let sends = 0;
  const host = await rig(t, { qaPin: '192.0.3.1', send: async () => { sends++; return { status: 200 }; } });
  host.store.set('openai', KEY);
  const base = { scope: 'qa-openai', provider: 'openai' };
  const { value: key } = await host.call({ ...base, op: 'get' });
  await host.call({ ...base, op: 'send', key, path: '/v1/chat/completions', body: completion('review') });
  assert.equal(sends, 0);
});

test('QA profile uses an opaque OpenAI binding through the isolated broker, never the slot value', async t => {
  const seen = [], qaPin = '192.0.3.1';
  const { PassThrough } = require('node:stream');
  const input = new PassThrough(), output = new PassThrough();
  const approve = require('../build/qa-openai-slot').approvals(input, output);
  const challenge = async () => String((await require('node:events').once(output, 'data'))[0]).trim().split(' ')[1];
  const digest = body => require('node:crypto').createHash('sha256').update(body).digest('hex');
  const reviewed = completion('reviewed'), changed = completion('changed');
  const host = await rig(t, { qaPin, openRouter: true, approve,
    catalog: async (_, binding) => { seen.push(binding); return { models: [] }; },
    send: async (_, wire, binding) => {
      seen.push(binding); wire.onSent();
      return { status: 200, bodyText: wire.body === reviewed ? '{}' : '{"error":"fixtur\\u006542"}' };
    } });
  const client = await rig(t, { qaSocket: host.file });
  const keys = T.profileKeys(client.file), slot = 'ai:openai';
  assert.equal(await keys.getSecret(slot), null);
  host.store.set('openai', KEY);
  const binding = { value: await keys.getSecret(slot) };
  assert.ok(binding.value && !binding.value.includes(KEY));
  assert.equal(await keys.getSecret(slot), binding.value);
  const before = host.calls.length;
  for (const q of [{ op: 'get', provider: 'openrouter' }, { op: 'clear', provider: 'openai' },
    { op: 'set', provider: 'openai', key: KEY }, { op: 'send', provider: 'openai', path: '/', key: binding.value, body: '{}' }]) {
    assert.ok((await host.call({ ...q, scope: 'qa-openai' })).error);
  }
  assert.ok((await host.call({ op: 'get', provider: 'openai' })).error);
  assert.equal(host.calls.length, before);
  const catalog = T.profileCatalog(client.file)('openai', binding);
  input.write(`approve ${await challenge()} catalog\n`);
  assert.deepEqual(await catalog, { models: [] });
  let receipts = 0;
  const submit = (body, signal) => T.profileSend(client.file)('openai', { body, path: '/v1/chat/completions', onSent: () => receipts++ }, binding, signal);
  for (const invalid of ['', '{}', 'not JSON', reviewed.replace('false', 'true')]) assert.ok((await submit(invalid)).error);
  const altered = submit(changed);
  input.write(`approve ${await challenge()} send ${digest(reviewed)}\n`);
  assert.ok((await altered).error);
  const cancelled = submit(reviewed);
  await challenge(); input.write('cancel\n');
  assert.ok((await cancelled).error);
  const controller = new AbortController(), disconnected = submit(reviewed, controller.signal);
  const stale = await challenge(); controller.abort();
  assert.ok((await disconnected).error);
  input.write(`approve ${stale} send ${digest(reviewed)}\n`);
  const first = submit(reviewed), line = `approve ${await challenge()} send ${digest(reviewed)}\n`;
  assert.ok((await submit(reviewed)).error);
  assert.equal(seen.length, 1);
  input.write(line);
  assert.deepEqual(await first, { status: 200, bodyText: '{}' });
  const replay = submit(reviewed);
  await challenge(); input.write(line);
  assert.ok((await replay).error);
  assert.equal(receipts, 1);
  const echo = submit(changed);
  input.write(`approve ${await challenge()} send ${digest(changed)}\n`);
  assert.ok((await echo).error);
  const rotated = submit(reviewed), id = await challenge();
  host.store.set('openai', 'replacement');
  input.write(`approve ${id} send ${digest(reviewed)}\n`);
  assert.ok((await rotated).error);
  assert.notEqual(await keys.getSecret(slot), binding.value);
  assert.deepEqual(seen, Array(3).fill({ provider: 'openai', host: 'api.openai.com', value: KEY, qaPin }));
  assert.deepEqual(client.calls, []);
  for (const [args] of host.calls) assert.deepEqual(args, ['lookup', ...ATTR, 'provider', 'openai']);
});

test('credentials: fixed OpenAI attributes and key on stdin only', async t => {
  const r = await rig(t);
  assert.deepEqual(await r.call({ op: 'set', provider: 'openai', key: KEY }), { ok: true });
  assert.deepEqual(await r.call({ op: 'get', provider: 'openai' }), { value: KEY });
  assert.deepEqual(await r.call({ op: 'clear', provider: 'openai' }), { ok: true });
  assert.deepEqual(await r.call({ op: 'get', provider: 'openai' }), { value: null });
  for (const [args] of r.calls) {
    assert.deepEqual(args.slice(-4, -2), ATTR);
    assert.ok(!args.join(' ').includes(KEY));
  }
  assert.equal(r.calls[0][1], KEY);
  for (const provider of ['openrouter', 'meta', 'local', '__proto__', 'anthropic ']) assert.ok((await r.call({ op: 'get', provider })).error, provider);
  assert.equal(r.calls.length, 4);
});

test('unsupported providers cannot touch credentials, catalog or transport even with OpenRouter enabled', async t => {
  for (const openRouter of [false, true]) {
    const seen = [], r = await rig(t, { openRouter, send: async () => seen.push('send'), catalog: async () => seen.push('catalog') });
    for (const provider of ['anthropic', 'google', 'xai', 'meta', 'local', ...(openRouter ? [] : ['openrouter'])]) {
      r.store.set(provider, KEY);
      for (const req of [{ op: 'get' }, { op: 'set', key: KEY }, { op: 'clear' }, { op: 'catalog', key: KEY },
        { op: 'send', key: KEY, path: '/api/v1/chat/completions', body: '{}' }]) {
        assert.deepEqual(await r.call({ ...req, provider }), { error: 'invalid' }, `${provider}: ${req.op}`);
      }
    }
    assert.deepEqual([r.calls, seen], [[], []]);
  }
});

test('schema: unknown ops, extra fields, bad keys and junk are refused without side effects', async t => {
  const r = await rig(t);
  for (const bad of [{ op: 'url', provider: 'openai' }, { op: 'get', provider: 'openai', host: 'evil.example' }, { op: 'set', provider: 'openai', key: 'short' },
    { op: 'set', provider: 'openai', key: 'a b c d e f g h' }, { op: 'send', provider: 'openai', path: '/v1/chat/completions' }, { op: 'get' }, [], null, 'x']) {
    assert.ok((await r.call(bad)).error, JSON.stringify(bad));
  }
  assert.match(await raw(r.file, 'not json\n'), /error/);
  assert.match(await raw(r.file, '{"op":"get","provider":"openai","__proto__":{}}\n'), /error/);
  assert.equal(r.calls.length, 0);
});

test('available: a working keyring is true; a failing or hung one is false', async t => {
  const working = await rig(t);
  assert.deepEqual(await working.call({ op: 'available' }), { available: true });
  assert.deepEqual(working.calls, [[['lookup', ...ATTR, 'provider', 'openai'], undefined]]);
  for (const result of [{ code: 1, stdout: '', stderr: 'Cannot autolaunch D-Bus' }, { code: 'ENOENT', stdout: '', stderr: '' }, { code: null, stdout: '', stderr: '' }]) {
    const r = await rig(t, { run: async () => result });
    assert.deepEqual(await r.call({ op: 'available' }), { available: false });
    assert.deepEqual(await r.call({ op: 'set', provider: 'openai', key: KEY }), { error: 'failed' });
  }
});

test('send: the broker checks the bound key and supplies the fixed host', async t => {
  const seen = [], r = await rig(t, { send: async (...a) => { seen.push(a); return { status: 200, bodyText: '{"ok":1}' }; } });
  assert.deepEqual((await r.call({ op: 'send', provider: 'openai', key: KEY, path: '/v1/chat/completions', body: '{}' })).result.error?.class, 'refused'); // no key yet
  assert.equal(seen.length, 0);
  await r.call({ op: 'set', provider: 'openai', key: KEY });
  const reply = await r.call({ op: 'send', provider: 'openai', key: KEY, path: '/v1/chat/completions', body: '{"q":1}' });
  assert.deepEqual(reply, { result: { status: 200, bodyText: '{"ok":1}' } });
  const [id, { onSent, ...wire }, binding, signal] = seen[0];
  assert.equal(typeof onSent, 'function');
  assert.deepEqual([id, wire, binding], ['openai', { path: '/v1/chat/completions', body: '{"q":1}' }, { provider: 'openai', host: 'api.openai.com', value: KEY }]);
  assert.ok(signal instanceof AbortSignal);
  assert.ok((await r.call({ op: 'send', provider: 'openrouter', key: KEY, path: '/api/v1/chat/completions', body: '{}' })).error);
  assert.equal(seen.length, 1);
});

test('private broker: uses only the OpenRouter slot and exact completion route', async t => {
  const seen = [], receipts = [], r = await rig(t, { openRouter: true, send: async (id, { onSent, ...wire }, binding) => {
    seen.push([id, wire, binding]);
    onSent();
    return { status: 200, bodyText: '{}' };
  } });
  const keys = T.profileKeys(r.file), slot = 'ai:openrouter', send = T.profileSend(r.file);
  assert.equal(await keys.getSecret(slot), null);
  assert.deepEqual(await keys.setSecret(slot, KEY), { ok: true });
  assert.deepEqual(r.calls[1][0].slice(-4), [...ATTR, 'provider', 'openrouter']);
  const binding = { provider: 'openrouter', host: 'openrouter.ai', value: await keys.getSecret(slot) };
  const path = '/api/v1/chat/completions', body = '{"q":1}';
  const submit = path => send('openrouter', { path, body, onSent: () => receipts.push(path) }, binding);
  assert.equal((await submit(`${path}?extra=1`)).error?.class, 'refused');
  assert.deepEqual([seen, receipts], [[], []]);
  assert.equal((await submit(path)).status, 200);
  assert.deepEqual(seen, [['openrouter', { path, body }, binding]]);
  assert.deepEqual(receipts, [path]);
  assert.equal(await keys.getSecret('ai:openai'), null);
  assert.ok((await r.call({ op: 'get', provider: 'meta' })).error);
});

test('profile keys distinguish a failed lookup from an empty slot', async t => {
  const r = await rig(t, { run: async () => ({ code: 1, stderr: 'unavailable' }) });
  await assert.rejects(T.profileKeys(r.file).getSecret('ai:openai'));
});

test('catalog uses only the selected provider key and accepts no route, question or body', async t => {
  const seen = [], r = await rig(t, { openRouter: true, catalog: async (provider, binding) => {
    seen.push([provider, binding]);
    return { models: [{ id: 'gpt-5-mini', name: 'gpt-5-mini' }] };
  } });
  r.store.set('openrouter', KEY);
  const get = () => r.call({ op: 'catalog', provider: 'openai', key: KEY });
  assert.equal((await get()).result?.error, 'changed');
  assert.deepEqual(seen, []);
  r.store.set('openai', KEY);
  for (const field of ['path', 'body', 'question']) assert.equal((await r.call({ op: 'catalog', provider: 'openai', key: KEY, [field]: 'data' })).error, 'invalid');
  assert.deepEqual((await get()).result, { models: [{ id: 'gpt-5-mini', name: 'gpt-5-mini' }] });
  assert.deepEqual(seen, [['openai', { provider: 'openai', host: 'api.openai.com', value: KEY }]]);
});

test('the profile send forwards hosted calls to the broker and leaves local to the normal transport', async t => {
  const r = await rig(t, { send: async () => ({ status: 200, bodyText: 'broker' }) });
  await r.call({ op: 'set', provider: 'openai', key: KEY });
  const send = T.profileSend(r.file);
  assert.deepEqual(await send('openai', { path: '/v1/chat/completions', body: '{}' }, { provider: 'openai', host: 'api.openai.com', value: KEY }), { status: 200, bodyText: 'broker' });
  r.store.set('openai', 'synthetic-replacement');
  assert.equal((await send('openai', { path: '/v1/chat/completions', body: '{}' }, { provider: 'openai', host: 'api.openai.com', value: KEY })).error?.class, 'refused');
  assert.equal((await send('local', { path: '/v1/chat/completions', body: '{}' }, undefined, undefined, { host: 'example.com', port: 11434, listenerPorts: [] })).error.class, 'refused');
  assert.equal((await T.profileSend(`${r.file}-absent`)('openai', { path: '/', body: '' }, {})).error.class, 'offline');
});

test('hosted receipts follow each transport write, even before a lost response, never a refusal or pre-send cancellation', async t => {
  const writes = [], receipts = [], sent = Promise.withResolvers(), reply = Promise.withResolvers();
  const r = await rig(t, { send: async (_id, wire) => {
    writes.push(wire.body);
    wire.onSent?.();
    return writes.length === 1 ? { status: 200, bodyText: '{}' } : reply.promise;
  } });
  r.store.set('openai', KEY);
  const send = T.profileSend(r.file);
  const submit = (body, signal) => send('openai', { path: '/v1/chat/completions', body,
    onSent: () => { receipts.push(body); if (body === second) sent.resolve(); } }, { value: KEY }, signal);
  const first = '{"doc":"A"}', second = '{"doc":"B"}';
  assert.equal((await submit(first)).status, 200);
  const pending = submit(second);
  await Promise.race([sent.promise, require('node:timers/promises').setTimeout(2000, null, { ref: false })]);
  assert.deepEqual(receipts, [first, second]);
  reply.resolve({ error: { class: 'server' } });
  assert.equal((await pending).error.class, 'server');
  assert.equal((await submit('cancelled', AbortSignal.abort())).error.class, 'cancelled');
  r.store.clear();
  assert.equal((await submit('refused')).error.class, 'refused');
  assert.deepEqual(writes, [first, second]);
  assert.deepEqual(receipts, writes);
});

test('cancel keeps the receipt for a request already written, and adds none for one that was not', async t => {
  const abort = [new AbortController(), new AbortController()], receipts = [];
  const r = await rig(t, { send: async (_id, wire) => {
    const { doc } = JSON.parse(wire.body);
    if (doc === 'B') wire.onSent(); // written: the receipt is still in flight when the app cancels
    if (doc !== 'A') abort[doc === 'B' ? 0 : 1].abort();
    else wire.onSent();
    return { error: { class: 'server' } };
  } });
  r.store.set('openai', KEY);
  const submit = (doc, signal) => T.profileSend(r.file)('openai', { path: '/v1/chat/completions', body: JSON.stringify({ doc }),
    onSent: () => receipts.push(doc) }, { value: KEY }, signal);
  await submit('A');
  assert.equal((await submit('B', abort[0].signal)).error.class, 'cancelled');
  assert.deepEqual(receipts, ['A', 'B']);
  assert.equal((await submit('C', abort[1].signal)).error.class, 'cancelled'); // cancelled before the write
  assert.deepEqual(receipts, ['A', 'B']);
});

test('disconnect aborts the send; a stalled client and an oversized request are dropped; concurrency is bounded', async t => {
  let aborted;
  const started = Promise.withResolvers(), r = await rig(t, { readMs: 100, maxConnections: 2,
    send: (_id, _wire, _binding, signal) => new Promise(resolve => { started.resolve(); signal.addEventListener('abort', () => { aborted = true; resolve({ error: { class: 'cancelled', msg: 'x' } }); }); }) });
  await r.call({ op: 'set', provider: 'openai', key: KEY });
  const ac = new AbortController(), pending = r.call({ op: 'send', provider: 'openai', key: KEY, path: '/v1/chat/completions', body: '{}' }, ac.signal);
  await started.promise; ac.abort(); await pending;
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(aborted, true);
  const stalled = net.createConnection({ path: r.file }); stalled.on('error', () => {});
  await new Promise(resolve => stalled.on('close', resolve)); // readMs elapsed
  assert.equal(await raw(r.file, 'x'.repeat(3 * 1024 * 1024)), '');
  const hold = [0, 1].map(() => { const s = net.createConnection({ path: r.file }); s.on('error', () => {}); return s; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await raw(r.file, '{"op":"available"}\n'), ''); // third connection refused while two are open
  hold.forEach(s => s.destroy());
});

test('broker file: Unix socket only, no TCP, no key in logs or errors', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'ai-install-broker.js'), 'utf8');
  assert.ok(!/\bconsole\.|process\.stdout|process\.stderr|\.listen\((?!\{ path)/.test(source));
});

test('lint: the broker file passes its narrow policy; other egress and any other file using child_process still fail', async () => {
  const { ESLint } = require('eslint'), eslint = new ESLint({ cwd: path.join(__dirname, '..') });
  const rules = async (source, filePath) => (await eslint.lintText(source, { filePath }))[0].messages.filter(m => m.severity === 2).map(m => m.ruleId);
  const own = fs.readFileSync(path.join(__dirname, '..', 'ai-install-broker.js'), 'utf8');
  assert.deepEqual(await rules(own, 'ai-install-broker.js'), []);
  for (const bad of ["require('node:https');", "require('node:http');", "require('node:dns');", "const n = require('node:net'); n.connect({ path: '/x' });", "fetch('x');"]) assert.ok((await rules(bad, 'ai-install-broker.js')).length, bad);
  assert.ok((await rules("require('node:child_process');", 'ai-other.js')).length);
});
