// run: node --test test/ai-install-broker.pretest.js: host broker and profile client over a private Unix socket in a temp dir.
// Synthetic fixtures only: no real keyring, DNS, provider or TCP.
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

test('installed app handlers use both saved slots without receiving or returning the stored key', async t => {
  t.mock.property(process, 'env', { ...process.env, ARCHOS_AI_SINGLE_INSTALL: '1', ARCHOS_AI_SINGLE_OPENROUTER: '1' });
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-30T00:00:00Z') });
  const { TARGETS, OPENROUTER_ROUTING_NOTICE } = require('../ai-providers'), { createAiHandlers } = require('../ai-main');
  const marker = 'synthetic"saved-fixture', calls = [], requests = [], replies = [], receipts = [], dialogs = [];
  const deepseek = 'deepseek/deepseek-v4.1-flash-1214';
  let response = 'ok', upstream, incident, replyModel;
  const { EventEmitter } = require('node:events');
  t.mock.method(require('node:dns/promises'), 'lookup', async () => [{ address: '93.184.216.34', family: 4 }]);
  let metadataHeader;
  t.mock.method(require('node:https'), 'request', ({ hostname, path, method, headers }) => {
    const req = new EventEmitter(), socket = new EventEmitter(), reply = new EventEmitter();
    req.destroy = socket.destroy = reply.destroy = () => {};
    socket.authorized = true;
    req.end = body => {
      calls.push({ host: hostname, path, method, body });
      metadataHeader = headers['X-OpenRouter-Metadata'];
      req.emit('finish');
      const answer = JSON.stringify({ model: replyModel, provider: upstream, choices: [{ message: { content: response } }],
        ...(metadataHeader && { openrouter_metadata: { summary: 'private-router-metadata' } }) });
      reply.statusCode = incident ? incident.status ?? 404 : response === 'refused' ? 401 : 200;
      reply.headers = { 'content-type': 'application/json', ...incident?.headers };
      req.emit('response', reply);
      const text = incident ? incident.body : response === 'refused' ? JSON.stringify({ error: { message: marker } })
        : response === 'echo' ? answer.replace('echo', marker.replace('"', '\\u0022')) : answer;
      reply.emit('data', Buffer.from(text));
      reply.emit('end');
    };
    queueMicrotask(() => { req.emit('socket', socket); socket.emit('secureConnect'); });
    return req;
  });
  const r = await rig(t, { openRouter: true,
    catalog: async (id, { value }) => {
      assert.ok(value === marker);
      return { models: id === 'openrouter' ? [{ id, name: id, canonical: 'fixture/openrouter-canonical' }, { id: deepseek, name: deepseek }]
        : [{ id, name: id }] };
    },
    send: T.send,
  });
  const connect = net.createConnection, exists = fs.existsSync;
  t.mock.method(fs, 'existsSync', file => file === '/run/adl/host' ? true : exists(file));
  t.mock.method(net, 'createConnection', ({ path: file }) => {
    assert.equal(file, '/run/adl/host');
    const socket = connect({ path: r.file }), write = socket.write;
    socket.write = function (chunk, ...args) { requests.push(chunk.toString()); return write.call(this, chunk, ...args); };
    socket.on('data', chunk => replies.push(chunk));
    return socket;
  });
  let opts = { 'ai.terms': { openrouter: { version: 1 } } };
  const model = { name: 'Sales', target: 'postgres', e: [{ id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] }], r: [] }, docId = 'fixture';
  const { syncFks, syncConcepts, syncPhysical } = require('../model');
  syncFks(model); syncConcepts(model); syncPhysical(model);
  const editor = JSON.stringify([docId, 'logical', 0, JSON.stringify(model)]);
  const app = new EventEmitter(); app.getVersion = () => '1.0.0';
  const win = { isDestroyed: () => false, webContents: {
    mainFrame: { executeJavaScript: async script => script.includes('aiView') ? `${editor.slice(0, -1)},${JSON.stringify(model)}]` : editor },
    send: (...args) => receipts.push(args),
  } };
  const { handlers: h } = createAiHandlers({ app, dialog: { showMessageBox: async (_win, options) => { dialogs.push(options); return { response: 1 }; } },
    window: () => win, userData: path.dirname(r.file), openDocs: new Map([[docId, {}]]), read: () => opts, write: next => { opts = next; } });
  assert.deepEqual(await h['ai:enable'](), { ok: true });
  for (const provider of ['openai', 'openrouter']) r.store.set(provider, marker);
  for (const provider of ['openai', 'openrouter']) {
    assert.deepEqual(await h['ai:hostedModels'](provider), { error: 'unavailable' });
    assert.deepEqual(await h['ai:acceptTerms'](provider), { ok: true });
    assert.equal(dialogs.at(-1).detail.includes(OPENROUTER_ROUTING_NOTICE), provider === 'openrouter');
    const status = await h['ai:status']({ provider });
    const catalog = await h['ai:hostedModels'](provider);
    assert.ok(!Buffer.concat(replies).toString().includes(JSON.stringify(marker).slice(1, -1)), 'broker must not return the stored key');
    assert.deepEqual(status, { configured: true });
    assert.deepEqual(catalog.models.map(m => m.id), provider === 'openrouter' ? [provider, deepseek] : [provider]);
    const preview = (question, modelName = provider, mode = 'ask') => h['ai:preview']({ docId, provider, modelName, model, mode,
      namespace: 'logical', question, catalogId: catalog.catalogId, composerState: editor });
    const submit = p => h['ai:send']({ docId, previewId: p.previewId, intent: 'direct' });
    const p = await preview('Describe the schema.'), count = calls.length;
    assert.equal(p.direct, true, p.error);
    replyModel = provider === 'openrouter' ? 'fixture/openrouter-canonical' : undefined;
    assert.deepEqual(await submit(p), { answer: 'ok' });
    replyModel = undefined;
    assert.equal(metadataHeader, undefined);
    assert.ok((await submit(p)).error);
    assert.deepEqual(calls.slice(count), [{ method: 'POST', host: TARGETS[provider].host, path: TARGETS[provider].path, body: p.body }]);
    assert.deepEqual(receipts.at(-1), ['ai:sent', p.previewId]);
    response = 'refused';
    assert.match((await submit(await preview('What is a key?'))).error, /provider refused the API key/);
    response = 'echo';
    assert.ok((await submit(await preview('What is a table?'))).error);
    response = 'ok';
    if (provider === 'openrouter') {
      upstream = 'Another inference provider';
      const sendSales = async (question, mode) => {
        const before = calls.length, p = await preview(question, deepseek, mode);
        assert.ok(p.previewId, p.error);
        assert.equal(calls.length, before, 'preview must not send');
        const reply = await submit(p);
        assert.equal(metadataHeader, 'enabled');
        assert.equal(calls.length, before + 1);
        const { body, ...route } = calls.at(-1);
        assert.deepEqual(route, { method: 'POST', host: 'openrouter.ai', path: '/api/v1/chat/completions' });
        assert.deepEqual(Buffer.from(body), Buffer.from(p.body), 'the approved preview must equal HTTPS bytes');
        assert.equal(p.bytes, Buffer.byteLength(body));
        const wire = JSON.parse(p.body);
        assert.equal(wire.model, deepseek);
        assert.equal(wire.provider, undefined);
        assert.equal(wire.models, undefined);
        const row = fs.readFileSync(path.join(path.dirname(r.file), 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
          .find(row => row.event === 'send' && row.req === p.previewId);
        assert.equal(row.bytes_out, p.bytes);
        assert.equal(row.sha256_out, require('node:crypto').createHash('sha256').update(body).digest('hex'));
        assert.ok((await submit(p)).error, 'preview cannot be replayed');
        assert.equal(calls.length, before + 1);
        return { p, reply };
      };
      response = 'Sales has 1 entity.';
      for (const model of [undefined, deepseek, 'deepseek/deepseek-v4.1-flash-20261214']) {
        incident = { status: 200, body: JSON.stringify({ model, provider: upstream, choices: [{ message: { content: response } }] }) };
        assert.equal((await sendSales('How many entities are in Sales?')).reply.answer, response);
      }
      for (const model of ['fixture/other', 'deepseek/deepseek-v4.1-flash-1017', `${deepseek}-other`, null]) {
        incident = { status: 200, body: JSON.stringify({ model, provider: upstream, choices: [{ message: { content: response } }] }) };
        const offset = replies.length;
        const { reply } = await sendSales('How many entities are in Sales?');
        assert.ok(reply.error, `conflicting model ${model} must be refused`);
        assert.equal(reply.answer, undefined);
        assert.doesNotMatch(Buffer.concat(replies.slice(offset)).toString(), /Sales has 1 entity/);
      }
      incident = undefined;
      const add = { op: 'addAttr', e: 'E1', ref: 'recorded', n: 'recorded_on', t: 'DATE', nn: false };
      response = JSON.stringify({ recommendations: [{ operations: [add], requires: [] }] });
      const advice = await sendSales('How can we improve this model?');
      assert.match(advice.reply.answer, /C1: Add nullable recorded_on DATE to Sales/);
      assert.deepEqual(await h['ai:acknowledge']({ docId, previewId: advice.p.previewId }), { ok: true });
      response = '[{"apply":["C1"]}]';
      const apply = () => sendSales('Update the model as per your recommendations.', 'propose');
      const applied = await apply();
      assert.ok(applied.reply.proposalId, JSON.stringify(applied.reply));
      for (const status of [200, 202, 206]) {
        incident = { status, body: JSON.stringify({ model: deepseek, choices: [{ finish_reason: 'error', message: { content: response } }] }) };
        const offset = replies.length;
        const failed = (await apply()).reply;
        assert.ok(failed.error, `HTTP ${status} must refuse partial generation output`);
        assert.equal(failed.proposalId, undefined);
        assert.doesNotMatch(Buffer.concat(replies.slice(offset)).toString(), /finish_reason/);
      }
      const generation = 'gen-1798849718-OfflineExample4242';
      const unknown = /without a recognised reason/;
      const prefix = 'No allowed providers are available for the selected model.';
      const reported = /reported one routing attempt but did not confirm that it contacted a provider/;
      const attempted = /reported one provider attempt that did not return an answer/;
      const endpoint = { provider: 'DeepSeek', model: deepseek, selected: false };
      const metadata = (attempt, attempts) => ({ requested: deepseek, attempt, attempts,
        endpoints: { total: 1, available: [endpoint] }, summary: 'private-router-metadata' });
      const envelope = (message, code, evidence) => JSON.stringify({ error: { code, message, metadata: { raw: marker } },
        id: generation, openrouter_metadata: evidence });
      for (const [msg, code, headers, category, evidence] of [
        [`${prefix} Providers serving ${deepseek}: ${marker}, but your request's provider.only preference permits only: deepseek.`,
          404, { 'x-generation-id': generation }, /no allowed provider/],
        ['Route missing', 404, {}, /reported no provider attempts/, metadata(0)],
        ['Route missing', 404, {}, attempted, metadata(1, [{ ...endpoint, status: 503 }])],
        ['Route missing', 404, {}, reported, metadata(1)],
        ['Route missing', 404, {}, reported, metadata(1, [])],
        ['Route missing', 404, {}, attempted, metadata(1, [{ ...endpoint, provider: 'Other', status: 503 }])],
        ['Route missing', 404, {}, unknown, metadata(1, [{ ...endpoint, model: 'fixture/other', status: 503 }])],
        ['Route missing', 404, {}, unknown, metadata(0, [{ ...endpoint, status: 503 }])],
        ['Route missing', 404, {}, unknown, { ...metadata(0), endpoints: { total: 1, available: [{ ...endpoint, selected: true }] } }],
        ['No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy',
          404, {}, /no provider attempts.*current access and privacy rules/, metadata(0)],
        [`No endpoints found for ${deepseek}`, 404, {}, /no provider attempts.*available on OpenRouter/, metadata(0)],
        [prefix, 404, {}, /reported one routing attempt.*no allowed provider/, metadata(1)],
        [prefix, '404', {}, unknown, metadata(0)],
        [marker, 404, { 'content-type': 'text/html' }, unknown, metadata(0)],
      ]) {
        const offset = replies.length;
        incident = { body: envelope(msg, code, evidence), headers: { ...headers, 'set-cookie': marker } };
        const { reply } = await sendSales('Describe the Sales schema.');
        assert.match(reply.error, category);
        assert.ok(!reply.error.includes(generation));
        assert.equal(reply.answer, undefined);
        assert.equal(reply.proposalId, undefined);
        const brokerBytes = Buffer.concat(replies.slice(offset)).toString();
        assert.ok(!brokerBytes.includes(generation) && !brokerBytes.includes('private-router-metadata'));
        assert.ok(!brokerBytes.includes('saved-fixture') && !brokerBytes.includes('Providers serving') && !brokerBytes.includes('set-cookie'));
      }
      assert.ok(!Buffer.concat(replies).toString().includes('private-router-metadata'));
      incident = undefined;
      response = 'ok';
      upstream = undefined;
      assert.equal((await sendSales('Describe the Sales schema.')).reply.answer, 'ok');
    }
    const stale = await preview('Will a rotated key send?'), before = calls.length;
    r.store.set(provider, 'synthetic-rotated-fixture');
    assert.ok((await submit(stale)).error);
    assert.equal(calls.length, before);
  }
  assert.ok(!requests.some(line => line.includes(JSON.stringify(marker).slice(1, -1))));
  assert.ok(!Buffer.concat(replies).toString().includes('saved-fixture'));
});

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

test('slot refuses missing IPC even with a bus; relay requires default-drop', () => {
  const pin = '192.0.3.1', review = '1'.repeat(64);
  for (const env of [{}, { DBUS_SESSION_BUS_ADDRESS: 'unix:path=/nonexistent' }]) {
    const result = require('node:child_process').spawnSync(process.execPath,
      [require.resolve('../build/qa-openai-slot'), pin, review], { env, input: '', timeout: 3000 });
    assert.equal(result.status, 2);
    assert.equal(result.stderr.length, 0);
  }
  const launcher = fs.readFileSync(require.resolve('../build/qa-openai-launch.sh'), 'utf8');
  assert.doesNotMatch(launcher, /DBUS_SESSION_BUS_ADDRESS=|secret-tool/);
  assert.match(launcher, /policy drop;.*tcp dport 443 accept/);
});

test('app IPC permits only the fixed lookup, never arbitrary operations or diagnostic output', async () => {
  const { EventEmitter, once } = require('node:events');
  const child = new EventEmitter(), calls = [];
  assert.throws(() => require('../build/qa-openai-owner').launch(), /slot/);
  assert.throws(() => require('../ai-install-broker').bindOpenAI(child), /slot/);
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

test('OpenRouter QA requires its own downstream, scope, binding and approval', async t => {
  const model = 'deepseek/deepseek-v4.1-flash-1214';
  const target = require('../ai-providers').TARGETS.openrouter;
  const exact = require('../ai-providers').WIRES.openrouter.request('Fixture', [], model, 'ask').body;
  const sent = [];
  let now = 0;
  t.mock.method(require('node:perf_hooks').performance, 'now', () => now);
  const routedReply = '{"provider":"Another inference provider","choices":[{"message":{"content":"Synthetic answer"},"finish_reason":"stop"}]}';
  let slot = KEY, approve = () => false, status = 200, bodyText = routedReply;
  t.after(require('./fake-openrouter-qa')((options, body) => {
    sent.push({ path: options.path, auth: options.headers.authorization, body });
    return { status, bodyText, type: status === 503 ? 'text/plain' : 'application/json' };
  }));
  const body = exact;
  const route = { lookup: async () => slot, approve: (...args) => approve(...args) };
  const host = await rig(t, { qaOpenRouter: route });
  const client = await rig(t, { qaOpenRouterSocket: host.file });
  const direct = { op: 'get', provider: 'openrouter' };
  assert.deepEqual(await host.call(direct), { error: 'invalid' });
  assert.deepEqual(await host.call({ ...direct, scope: 'qa-openai' }), { error: 'invalid' });
  const { value: key } = await client.call(direct);
  assert.match(key, /^[a-f0-9]{64}$/);
  assert.notEqual(key, KEY);
  const submit = { op: 'send', provider: 'openrouter', path: target.path, body: exact, key };
  for (const denial of [{ key: KEY }, { provider: 'openai' }, { path: '/elsewhere' }, { body: exact.replace(model, 'fixture/other') },
    { body: `${body.slice(0, -1)},"provider":{"allow_fallbacks":false}}` },
    { body: `${body.slice(0, -1)},"models":["fixture/other"]}` }, {}]) {
    assert.ok((await client.call({ ...submit, ...denial })).error);
  }
  assert.deepEqual(sent, []);
  let reused;
  const both = Promise.withResolvers();
  approve = async (request, permit) => {
    assert.deepEqual(request, { op: 'send', provider: 'openrouter', model, path: target.path, body, preview: exact, slot: key });
    if (reused) both.resolve();
    reused ??= permit;
    await both.promise;
    return reused;
  };
  const success = { result: { status: 200, bodyText: routedReply } };
  const replies = await Promise.all([client.call(submit), client.call(submit)]);
  assert.equal(replies.filter(r => r.result?.status === 200).length, 1);
  assert.equal(replies.filter(r => r.error).length, 1);
  approve = () => reused;
  assert.ok((await client.call(submit)).error, 'no replay without fresh approval');
  assert.ok((await client.call({ ...submit, body: exact.replace('Fixture', 'Different') })).error);
  approve = () => true;
  assert.ok((await client.call(submit)).error, 'a boolean is not a request-bound approval');
  approve = (_request, permit) => { now += 60_000; return permit; };
  assert.ok((await client.call(submit)).error, 'expired approval');
  approve = (_request, permit) => { slot = 'synthetic-replacement'; return permit; };
  assert.ok((await client.call(submit)).error, 'approval cannot outlive the bound slot');
  const outgoing = { path: target.path, auth: `Bearer ${KEY}`, body };
  assert.deepEqual(sent, [outgoing]);
  slot = KEY; approve = (_request, permit) => permit;
  for (status of [302, 401, 429, 503]) {
    bodyText = JSON.stringify({ error: { message: `masked…${KEY.slice(-4)}; private upstream detail` } });
    assert.deepEqual(await client.call(submit), { result: { status } });
  }
  status = 200;
  for (bodyText of ['null', '[]']) assert.ok((await client.call(submit)).error);
  const appSend = T.profileSend(client.file), wire = { path: target.path, body: exact };
  const partial = { message: { content: 'Synthetic partial output' } };
  const error = { message: 'Synthetic upstream diagnostic' };
  const failures = [
    { error, choices: [partial] },
    { choices: [partial, { ...partial, error, finish_reason: 'error' }] },
    { choices: [{ ...partial, error }] },
    { choices: [{ ...partial, finish_reason: 'error' }] },
  ];
  const results = [];
  for (const failure of failures) {
    bodyText = JSON.stringify({ provider: 'Another inference provider', ...failure });
    results.push(await appSend('openrouter', wire, { value: key }));
  }
  assert.deepEqual(results, failures.map(() => ({ error: { class: 'server', msg: 'HTTPS request failed' } })));
  bodyText = routedReply;
  assert.deepEqual(await appSend('openrouter', wire, { value: key }), success.result);
  approve = (request, permit) => {
    assert.equal(request.preview, body);
    assert.equal(request.body, body);
    return permit;
  };
  assert.deepEqual(await appSend('openrouter', { ...wire, body }, { value: key }), success.result);
  assert.deepEqual(sent, Array(9 + failures.length).fill(outgoing));
  const unapproved = await rig(t, { qaOpenRouter: { ...route, downstream: 'unknown' }, openRouter: true });
  assert.ok((await unapproved.call({ ...direct, scope: 'qa-openrouter' })).error);
  const gone = await rig(t, { qaOpenRouterSocket: `${host.file}-absent`, openRouter: true });
  assert.ok((await gone.call(direct)).error);
  const ordinary = await rig(t, { openRouter: true });
  const wrong = await rig(t, { qaOpenRouterSocket: ordinary.file });
  assert.ok((await wrong.call(direct)).error);
  const openAI = await rig(t, { qaSocket: host.file, openRouter: true });
  assert.ok((await openAI.call(direct)).error, 'OpenAI proxy cannot dispatch OpenRouter even with the ordinary flag');
  assert.throws(() => createBroker({ qaSocket: host.file, qaOpenRouter: route }), /Conflicting isolated/);
  assert.deepEqual([host, client, unapproved, gone, ordinary, wrong, openAI].flatMap(r => r.calls), [], 'no ordinary keyring fallback');
});

test('credentials: fixed OpenAI attributes and key on stdin only', async t => {
  const r = await rig(t);
  assert.deepEqual(await r.call({ op: 'set', provider: 'openai', key: KEY }), { ok: true });
  assert.match((await r.call({ op: 'get', provider: 'openai' })).value, /^[a-f0-9]{64}$/);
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
  const key = await T.profileKeys(r.file).getSecret('ai:openai');
  const submit = (key, body) => r.call({ op: 'send', provider: 'openai', key, path: '/v1/chat/completions', body });
  assert.equal((await submit(KEY, '{}')).result.error.class, 'refused');
  assert.equal((await submit(key, '{"q":"\\u0066ixture42"}')).result.error.class, 'refused');
  assert.equal(seen.length, 0);
  const reply = await submit(key, '{"q":1}');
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
  const path = '/api/v1/chat/completions', body = completion('Synthetic prompt');
  const submit = path => send('openrouter', { path, body, onSent: () => receipts.push(path) }, binding);
  assert.equal((await submit(`${path}?extra=1`)).error?.class, 'refused');
  assert.deepEqual([seen, receipts], [[], []]);
  assert.equal((await submit(path)).status, 200);
  assert.deepEqual(seen, [['openrouter', { path, body }, { ...binding, value: KEY }]]);
  assert.deepEqual(receipts, [path]);
  assert.equal(await keys.getSecret('ai:openai'), null);
  assert.ok((await r.call({ op: 'get', provider: 'meta' })).error);
});

test('ordinary OpenRouter broker refuses provider overrides and model fallback without transport', async t => {
  let writes = 0;
  const r = await rig(t, { openRouter: true, send: async () => { writes++; return { status: 200, bodyText: '{"provider":"DeepSeek"}' }; } });
  r.store.set('openrouter', KEY);
  const key = await T.profileKeys(r.file).getSecret('ai:openrouter');
  const model = 'deepseek/deepseek-v4.1-flash-1214';
  const bare = require('../ai-providers').WIRES.openrouter.request('Fixture', [], model, 'ask').body;
  for (const extra of ['"provider":{"only":["deepseek"],"allow_fallbacks":false}', '"provider":{"data_collection":"allow"}',
    '"models":["fixture/other"]', '"route":"fallback"', '"model":"fixture/other"']) {
    const body = `${bare.slice(0, -1)},${extra}}`;
    const reply = await r.call({ op: 'send', provider: 'openrouter', path: '/api/v1/chat/completions', key, body });
    assert.equal(reply.result?.error?.class, 'refused');
  }
  assert.equal(writes, 0);
});

test('OpenRouter 404s expose only fixed diagnostics without resending', async t => {
  const { WIRES, TARGETS } = require('../ai-providers');
  const { DEEPSEEK_MODEL } = require('../ai-payload');
  const body = WIRES.openrouter.request('synthetic model prompt', [], DEEPSEEK_MODEL, 'ask').body;
  const { path } = TARGETS.openrouter;
  const sent = [], logged = [];
  for (const method of ['log', 'warn', 'error']) t.mock.method(console, method, (...args) => logged.push(args));
  let status = 404, bodyText;
  const r = await rig(t, { openRouter: true, send: async (provider, wire) => {
    sent.push([provider, wire.path, wire.body]);
    return { status, bodyText, id: 'private-request-id' };
  } });
  r.store.set('openrouter', KEY);
  const key = await T.profileKeys(r.file).getSecret('ai:openrouter');
  const submit = () => r.call({ op: 'send', provider: 'openrouter', path, key, body });
  const policy = 'No endpoints available matching your guardrail restrictions and data policy. Configure: https://openrouter.ai/settings/privacy';
  const retention = 'No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy';
  const unavailable = `No endpoints found for ${DEEPSEEK_MODEL}`;
  const envelope = (message, code = 404) => JSON.stringify({ error: { code, message, metadata: { raw: `${KEY}: synthetic model prompt`, id: 'private-request-id' } } });
  const policyCopy = 'OpenRouter found no route that meets the current access and privacy rules. Ask your OpenRouter administrator to check which routes are allowed.';
  const unavailableCopy = 'OpenRouter found no available endpoint for this request. Check whether this model is currently available on OpenRouter.';
  const unknownCopy = 'OpenRouter returned an error without a recognised reason. Ask your OpenRouter administrator to check the failed request.';
  for (const [raw, expected] of [[envelope(policy), policyCopy], [envelope(retention), policyCopy],
    [envelope(unavailable), unavailableCopy], [envelope(`${unavailable}.`), unavailableCopy],
    [envelope(`${policy} ${KEY}`), unknownCopy], [envelope('not found'), unknownCopy],
    [envelope(unavailable, '404'), unknownCopy], [policy, unknownCopy], [undefined, unknownCopy],
    [`${envelope(policy)}${' '.repeat(64 * 1024)}`, unknownCopy]]) {
    bodyText = raw;
    const writes = sent.length;
    const { result } = await submit();
    assert.deepEqual(result, { status: 404, bodyText: JSON.stringify({ error: { message: expected } }) });
    assert.equal(WIRES.openrouter.parse(result.status, result.bodyText, key, 'ask').error.msg, `HTTP 404: ${expected}`);
    assert.deepEqual(sent.slice(writes), [['openrouter', path, body]]);
  }
  status = 429; bodyText = envelope(policy);
  assert.deepEqual(await submit(), { result: { status, bodyText: '' } });
  assert.deepEqual(logged, []);
  assert.ok(r.calls.every(([args]) => args[0] === 'lookup' && args.at(-1) === 'openrouter'));
});

test('only the selected model is exempt from excluded-name checks, not request text or routing fields', () => {
  const { checkRequestBody } = require('../ai-payload');
  const body = JSON.stringify({ model: 'deepseek/deepseek-v4.1-flash-1214' });
  const denied = new Set(['deepseek']);
  assert.equal(checkRequestBody(body, denied).payload, body);
  assert.throws(() => checkRequestBody(body.replace(/}$/, ',"provider":{"only":["deepseek"]}}'), denied), { code: 'EXCLUDED_NAME' });
  assert.throws(() => checkRequestBody(body.replace(/}$/, ',"messages":[{"role":"user","content":"deepseek"}]}'), denied), { code: 'EXCLUDED_NAME' });
});

for (const [provider, path] of [['openai', '/v1/chat/completions'], ['openrouter', '/api/v1/chat/completions']]) {
  test(`${provider}: ordinary broker screens credential echoes before transport and before IPC`, async t => {
    const marker = 'offline->fixture/"X4', bytes = Buffer.from(marker);
    const base64 = bytes.toString('base64'), url = encodeURIComponent(marker).replace(/%[\dA-F]{2}/g, escape => escape.toLowerCase());
    const json = text => JSON.stringify({ text });
    const escaped = text => `\\u${text.charCodeAt(0).toString(16).padStart(4, '0')}${text.slice(1)}`;
    let response = { status: 200, bodyText: '{}' }, catalogName, writes = 0;
    const r = await rig(t, { openRouter: true, send: async () => { writes++; return response; },
      catalog: async () => ({ models: [{ id: 'gpt-5-mini', name: catalogName }] }) });
    r.store.set(provider, marker);
    const key = await T.profileKeys(r.file).getSecret(`ai:${provider}`);
    const submit = (body = completion('Synthetic prompt')) => r.call({ op: 'send', provider, path, key, body });
    const getCatalog = () => r.call({ op: 'catalog', provider, key });

    const variants = [base64, base64.replace(/=+$/, ''), bytes.toString('base64url'), url, escaped(base64)];
    for (const encoded of variants) {
      const wire = json(encoded);
      assert.equal((await submit(completion(encoded))).result?.error?.class, 'refused', 'credential echo must not be sent');
      response = { status: 200, bodyText: wire };
      assert.ok((await submit()).error === 'failed', 'credential echo in successful reply must be withheld');
      catalogName = encoded;
      assert.ok((await getCatalog()).error === 'failed', 'credential echo in catalog must be withheld');
    }
    assert.equal(writes, variants.length, 'only the clean requests reached transport');

    const suffix = marker.slice(-4);
    for (const [status, bodyText] of [[401, json(base64)], [429, json(escaped(suffix))], [503, 'plain non-JSON failure']]) {
      response = { status, bodyText };
      const reply = await submit();
      assert.ok(reply.result?.status === status && reply.result.bodyText === '',
        'unsafe or malformed error detail must not cross IPC, but the status must');
    }
    response = { status: 429, bodyText: '{"error":{"message":"Try again later"}}' };
    assert.deepEqual(await submit(), { result: response });
    catalogName = 'Synthetic model';
    assert.deepEqual(await getCatalog(), { result: { models: [{ id: 'gpt-5-mini', name: catalogName }] } });
  });
}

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
  const get = key => r.call({ op: 'catalog', provider: 'openai', key });
  assert.equal((await get(KEY)).result?.error, 'changed');
  assert.deepEqual(seen, []);
  r.store.set('openai', KEY);
  for (const field of ['path', 'body', 'question']) assert.equal((await r.call({ op: 'catalog', provider: 'openai', key: KEY, [field]: 'data' })).error, 'invalid');
  const keys = T.profileKeys(r.file), key = await keys.getSecret('ai:openai');
  assert.equal((await get(KEY)).result?.error, 'changed');
  assert.equal((await get(await keys.getSecret('ai:openrouter'))).result?.error, 'changed');
  assert.deepEqual((await get(key)).result, { models: [{ id: 'gpt-5-mini', name: 'gpt-5-mini' }] });
  assert.deepEqual(seen, [['openai', { provider: 'openai', host: 'api.openai.com', value: KEY }]]);
});

test('the profile send forwards hosted calls to the broker and leaves local to the normal transport', async t => {
  const reply = { status: 200, bodyText: '{"text":"broker"}' }, r = await rig(t, { send: async () => reply });
  await r.call({ op: 'set', provider: 'openai', key: KEY });
  const send = T.profileSend(r.file), binding = { value: await T.profileKeys(r.file).getSecret('ai:openai') };
  assert.deepEqual(await send('openai', { path: '/v1/chat/completions', body: '{}' }, binding), reply);
  r.store.set('openai', 'synthetic-replacement');
  assert.equal((await send('openai', { path: '/v1/chat/completions', body: '{}' }, binding)).error?.class, 'refused');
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
  const send = T.profileSend(r.file), binding = { value: await T.profileKeys(r.file).getSecret('ai:openai') };
  const submit = (body, signal) => send('openai', { path: '/v1/chat/completions', body,
    onSent: () => { receipts.push(body); if (body === second) sent.resolve(); } }, binding, signal);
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
  const binding = { value: await T.profileKeys(r.file).getSecret('ai:openai') };
  const submit = (doc, signal) => T.profileSend(r.file)('openai', { path: '/v1/chat/completions', body: JSON.stringify({ doc }),
    onSent: () => receipts.push(doc) }, binding, signal);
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
  const key = await T.profileKeys(r.file).getSecret('ai:openai');
  const ac = new AbortController(), pending = r.call({ op: 'send', provider: 'openai', key, path: '/v1/chat/completions', body: '{}' }, ac.signal);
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
