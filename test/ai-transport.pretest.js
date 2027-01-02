const assert = require('node:assert/strict');
const dns = require('node:dns/promises');
const https = require('node:https');
const { test } = require('node:test');
const { WIRES, TARGETS } = require('../ai-providers');
const { send, hostedModels } = require('../ai-transport');

const request = WIRES.openai.request('synthetic question', [], 'synthetic-model', 'ask');
const key = { provider: 'openai', host: 'api.openai.com', value: 'synthetic-fixture' };

test('OpenRouter sends a namespaced ID to its fixed OpenAI-compatible endpoint with bound auth', async t => {
  const f = fake(t), model = 'qwen/qwen3:free';
  const target = TARGETS.openrouter;
  const wire = WIRES[target.wire].request('synthetic question', [], model, 'ask');
  assert.equal(JSON.parse(wire.body).model, model);
  assert.throws(() => WIRES[target.wire].request('q', [], `fixture/sk-${'a'.repeat(24)}`, 'ask'), /Invalid model name/);
  const binding = { ...key, provider: 'openrouter', host: 'openrouter.ai' };
  assert.equal((await send('openrouter', wire, key)).error.class, 'refused');
  assert.equal((await send('openrouter', wire, binding)).status, 200);
  assert.equal(f.req.options.path, '/api/v1/chat/completions');
  assert.equal(f.req.options.headers.authorization, `Bearer ${key.value}`);
  assert.equal(f.call.mock.callCount(), 1);
});

test('unknown endpoints and mismatched credential bindings never reach DNS or HTTPS', async t => {
  const lookup = t.mock.method(dns, 'lookup', () => assert.fail('unexpected DNS lookup'));
  const connect = t.mock.method(https, 'request', () => assert.fail('unexpected HTTPS request'));
  for (const id of ['evil.example', 'https://user@evil.example/', 'api.openai.com.evil.example', 'xn--openi-3ve.com',
    'api.openai.com.', 'API.OPENAI.COM', '127.0.0.1', '[::1]', 'localhost', 'https://api.openai.com:444',
    'openai:444', 'local', '__proto__', ['openai']]) {
    assert.equal((await send(id, request, key)).error.class, 'refused');
  }
  assert.equal((await send('openai', request, { ...key, provider: 'anthropic' })).error.class, 'refused');
  assert.equal((await send('openai', request, { ...key, host: 'api.openai.com:444' })).error.class, 'refused');
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
});

test('retired providers refuse send and discovery before reaching DNS or HTTPS', async t => {
  const lookup = t.mock.method(dns, 'lookup', () => assert.fail('unexpected DNS lookup'));
  const connect = t.mock.method(https, 'request', () => assert.fail('unexpected HTTPS request'));
  for (const [provider, host, path] of [
    ['anthropic', 'api.anthropic.com', '/v1/messages'],
    ['google', 'generativelanguage.googleapis.com', '/v1beta/models/synthetic-model:generateContent'],
    ['xai', 'api.x.ai', '/v1/chat/completions'],
    ['meta', 'api.meta.ai', '/v1/chat/completions'],
  ]) {
    const binding = { ...key, provider, host };
    assert.equal((await send(provider, { ...request, path }, binding)).error.class, 'refused', provider);
    assert.deepEqual(await hostedModels(provider, binding), { error: 'refused' }, provider);
  }
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(connect.mock.callCount(), 0);
});

const { EventEmitter } = require('node:events');
const publicAnswer = [{ address: '93.184.216.34', family: 4 }];
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
function fake(t, status = 200, type = 'application/json; charset=utf-8', chunks = ['{}'], secure = true) {
  t.mock.method(dns, 'lookup', async () => publicAnswer);
  const socket = new EventEmitter(), response = new EventEmitter(), req = new EventEmitter();
  socket.authorized = true; socket.destroy = () => { socket.destroyed = true; };
  response.statusCode = status; response.headers = { 'content-type': type, location: 'https://sink.invalid/' };
  response.destroy = () => { response.destroyed = true; };
  req.destroy = () => { req.destroyed = true; socket.destroy(); };
  req.end = body => { req.body = body; queueMicrotask(() => {
    if (!chunks) return;
    req.emit('response', response);
    for (const chunk of chunks) response.emit('data', Buffer.from(chunk));
    response.emit('end');
  }); };
  const call = t.mock.method(https, 'request', options => {
    req.options = options; queueMicrotask(() => { req.emit('socket', socket); if (secure) socket.emit('secureConnect'); }); return req;
  });
  return { req, socket, response, call };
}
test('unsafe, malformed and mixed DNS results fail closed before HTTPS', async t => {
  const lookup = t.mock.method(dns, 'lookup');
  const connect = t.mock.method(https, 'request', () => assert.fail('HTTPS reached'));
  for (const address of ['0.0.0.0', '10.1.2.3', '127.1.2.3', '169.254.169.254', '172.16.1.2', '192.168.1.1',
    '100.100.100.200', '168.63.129.16', '198.18.0.1', '192.0.2.1', '224.1.1.1', '240.1.1.1', '::', '::1', 'fc00::1', 'fe80::1',
    '::ffff:8.8.8.8', '::ffff:127.0.0.1', '2001:db8::1', '2002:0808:0808::1', 'not-an-ip']) {
    const answer = { address, family: address.includes(':') ? 6 : 4 };
    for (const answers of [[answer], [...publicAnswer, answer]]) {
      lookup.mock.mockImplementation(async () => answers);
      assert.equal((await send('openai', request, key)).error.class, 'refused', address);
    }
  }
  lookup.mock.mockImplementation(async () => []);
  assert.equal((await send('openai', request, key)).error.class, 'refused'); assert.equal(connect.mock.callCount(), 0);
});
test('path, binding, TLS environment and UTF-8 size validation precede DNS', async t => {
  t.mock.method(dns, 'lookup', () => assert.fail('DNS reached'));
  for (const path of ['https://evil/', '//evil/', '/v1/chat/completions?', '/v1/../v1/chat/completions', '/v1/chat/completions#x'])
    assert.equal((await send('openai', { ...request, path }, key)).error.class, 'refused');
  const size = (await send('openai', { ...request, body: 'é'.repeat(307201) }, key)).error;
  assert.equal(size.class, 'toolarge'); assert.match(size.msg, /614402 bytes.*\[estimated\]/);
  assert.equal((await send('openai', request, { ...key, value: 'x\r\nx: y' })).error.class, 'refused');
  assert.equal((await send('openai', request, key, {})).error.class, 'refused');
  t.mock.property(process, 'env', { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' });
  assert.equal((await send('openai', request, key)).error.class, 'refused');
});
test('all hosted adapters use bound auth, pinned DNS and isolated TLS options', async t => {
  for (const id of ['openai', 'openrouter']) await t.test(id, async t => {
    const f = fake(t), target = TARGETS[id], wire = WIRES[target.wire].request('q', [], 'model:1', 'ask');
    wire.headers = { authorization: 'evil', host: 'evil', cookie: 'evil' };
    assert.deepEqual(await send(id, wire, { ...key, provider: id, host: target.host }), { status: 200, bodyText: '{}' });
    const o = f.req.options;
    assert.equal(o.hostname, target.host); assert.equal(o.servername, target.host); assert.equal(o.port, 443);
    assert.equal(o.rejectUnauthorized, true); assert.equal(o.minVersion, 'TLSv1.2'); assert.equal(o.method, 'POST');
    assert.equal(o.agent.options.keepAlive, false); assert.equal(o.agent.maxCachedSessions, 0); assert.equal(o.agent.options.proxyEnv, undefined);
    assert.deepEqual(o.headers, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(wire.body),
      authorization: `Bearer ${key.value}` });
    o.lookup(target.host, { all: true }, (err, addresses) => { assert.equal(err, null); assert.deepEqual(addresses, publicAnswer); });
    assert.equal(f.req.body, wire.body); assert.ok(f.socket.destroyed);
  });
});
test('OpenRouter catalog preserves validated canonical model aliases only', async t => {
  const architecture = { input_modalities: ['text'], output_modalities: ['text'] };
  const data = ['fixture/canonical', `fixture/${key.value}`, 'invalid / slug'].map((canonical_slug, i) =>
    ({ id: `fixture/model-${i}`, canonical_slug, architecture }));
  fake(t, 200, 'application/json', [JSON.stringify({ data })]);
  assert.deepEqual(await hostedModels('openrouter', { ...key, provider: 'openrouter', host: 'openrouter.ai' }), {
    models: data.map(({ id }, i) => ({ id, name: id, ...(i === 0 && { canonical: 'fixture/canonical' }) })),
  });
});
for (const status of [301, 302, 303, 307, 308]) test(`redirect ${status} returns no body or headers`, async t => {
  const f = fake(t, status); assert.equal((await send('openai', request, key)).error.class, 'redirect');
  assert.equal(f.call.mock.callCount(), 1); assert.ok(f.response.destroyed);
});
test('response media type, raw streaming cap and incomplete responses', async t => {
  for (const [type, chunks, kind] of [['text/plain', ['secret'], 'server'], ['application/jsonx', ['{}'], 'server'],
    ['application/json', [Buffer.alloc(4 * 1024 * 1024), 'x'], 'toolarge']]) await t.test(kind + type, async t => {
    const f = fake(t, 200, type, chunks); assert.equal((await send('openai', request, key)).error.class, kind); assert.ok(f.req.destroyed);
  });
  await t.test('exact cap', async t => { fake(t, 200, 'application/json', [Buffer.alloc(4 * 1024 * 1024)]);
    assert.equal((await send('openai', request, key)).bodyText.length, 4 * 1024 * 1024); });
  await t.test('aborted', async t => { const f = fake(t, 200, 'application/json', null), p = send('openai', request, key);
    await flush(); f.req.emit('response', f.response); f.response.emit('aborted'); assert.equal((await p).error.class, 'server'); });
});
test('deadlines cover DNS, TLS and total response; abort tears down and ignores late DNS', async t => {
  for (const stage of ['dns', 'tls', 'total', 'abort-dns', 'abort-flight', 'pre-abort']) await t.test(stage, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const f = fake(t, 200, 'application/json', null, stage !== 'tls'); let release;
    if (stage.includes('dns')) dns.lookup = () => new Promise(resolve => { release = resolve; });
    const controller = new AbortController(); if (stage === 'pre-abort') controller.abort();
    const p = send('openai', request, key, controller.signal); await flush();
    if (stage.includes('abort')) controller.abort(); else t.mock.timers.tick(stage === 'total' ? 120000 : 10000);
    assert.equal((await p).error.class, stage.includes('abort') ? 'cancelled' : 'timeout');
    if (release) { release(publicAnswer); await flush(); assert.equal(f.call.mock.callCount(), 0); }
    else if (stage !== 'pre-abort') assert.ok(f.socket.destroyed);
  });
});
test('Node failures never expose exception messages', async t => {
  t.mock.method(dns, 'lookup', async () => { throw new Error('SECRET'); });
  assert.deepEqual(await send('openai', request, key), { error: { class: 'dns', msg: 'Provider DNS lookup failed' } });
});

const { spawnSync } = require('node:child_process');
test('native TLS/HTTPS against loopback fakes only', { timeout: 20000 }, async t => {
  const os = require('node:os'), net = require('node:net'), tls = require('node:tls'), http = require('node:http');
  const fs = require('node:fs'), path = require('node:path');
  const { generateKeyPairSync } = require('node:crypto');
  const pem = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-transport-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'fixture.key'), pem, { mode: 0o600 });
  const openssl = (...args) => {
    const result = spawnSync('openssl', args, { cwd: dir, encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 0, result.error?.message || result.stderr); return result.stdout;
  };
  const req = host => ['req', '-new', '-key', 'fixture.key', '-subj', `/CN=${host}`, '-addext', `subjectAltName=DNS:${host}`];
  const good = openssl(...req(key.host), '-x509', '-days', '2');
  const wrong = openssl(...req('wrong.invalid'), '-x509', '-days', '2');
  fs.writeFileSync(path.join(dir, 'fixture.crt'), good);
  fs.writeFileSync(path.join(dir, 'fixture.cnf'), '[ca]\ndefault_ca=fixture\n[fixture]\ndatabase=db\nnew_certs_dir=.\nserial=serial\npolicy=policy\ncopy_extensions=copy\ndefault_md=sha256\n[policy]\ncommonName=supplied\n');
  fs.writeFileSync(path.join(dir, 'db'), '');
  openssl(...req(key.host), '-out', 'fixture.csr');
  const expired = openssl('ca', '-selfsign', '-keyfile', 'fixture.key', '-cert', 'fixture.crt', '-in', 'fixture.csr',
    '-config', 'fixture.cnf', '-batch', '-create_serial', '-startdate', '20200101000000Z', '-enddate', '20200102000000Z', '-notext');
  const originalRoots = tls.getCACertificates('default');
  t.after(() => tls.setDefaultCACertificates(originalRoots));
  const listen = server => new Promise((resolve, reject) => {
    server.once('error', reject); server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
  const servers = [], sockets = new Set();
  const track = server => { servers.push(server); server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); }); return server; };
  t.after(async () => { for (const s of sockets) s.destroy(); await Promise.all(servers.map(s => new Promise(r => s.close(r)))); });
  let mode = 'normal', port, requests = 0, sinkBytes = 0, sinkConnections = 0, proxyBytes = 0, proxyConnections = 0, status = 200;
  const sink = track(net.createServer(s => { sinkConnections++; s.on('data', b => { sinkBytes += b.length; }); }));
  const sinkPort = await listen(sink);
  const proxy = track(net.createServer(s => { proxyConnections++; s.on('data', b => { proxyBytes += b.length; s.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); }); }));
  const proxyPort = await listen(proxy);
  const proxyUrl = `http://127.0.0.1:${proxyPort}`;
  t.mock.property(process, 'env', { ...process.env, HTTPS_PROXY: proxyUrl, https_proxy: proxyUrl,
    HTTP_PROXY: proxyUrl, http_proxy: proxyUrl, NODE_USE_ENV_PROXY: '1', NO_PROXY: '', no_proxy: '' });
  t.after(http.setGlobalProxyFromEnv());
  t.mock.method(dns, 'lookup', async () => publicAnswer);
  const connect = net.Socket.prototype.connect;
  // Route only the expected provider socket to the TLS fake; never dial a real host.
  const dial = t.mock.method(net.Socket.prototype, 'connect', function (...args) {
    const values = Array.isArray(args[0]) ? args[0] : args, o = values[0];
    if (o?.port === 443 && (o.host || o.hostname) === key.host) {
      return connect.call(this, { ...o, host: '127.0.0.1', port }, ...values.slice(1));
    }
    assert.equal(o?.host || o?.hostname, '127.0.0.1');
    assert.ok([proxyPort, sinkPort].includes(Number(o.port)), 'unexpected socket destination');
    return connect.apply(this, args);
  });
  let errors = [];
  const emit = tls.TLSSocket.prototype.emit;
  t.mock.method(tls.TLSSocket.prototype, 'emit', function (event, ...args) {
    if (event === 'error' && !this._tlsOptions.isServer) errors.push(args[0].code);
    return emit.call(this, event, ...args);
  });
  for (const [name, certificate, roots, version, expected] of [
    ['untrusted', good, originalRoots, 'TLSv1.2', 'DEPTH_ZERO_SELF_SIGNED_CERT'],
    ['expired', expired, [expired], 'TLSv1.2', 'CERT_HAS_EXPIRED'],
    ['wrong-host', wrong, [wrong], 'TLSv1.2', 'ERR_TLS_CERT_ALTNAME_INVALID'],
    ['TLS1.0', good, [good], 'TLSv1', 'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION'],
    ['TLS1.1', good, [good], 'TLSv1.1', 'ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION'],
  ]) await t.test(name, async () => {
    tls.setDefaultCACertificates(roots); errors = []; let payload = 0;
    const server = track(https.createServer({ key: pem, cert: certificate, minVersion: version, maxVersion: version }, () => payload++));
    server.on('secureConnection', s => s.on('data', b => { payload += b.length; }));
    port = await listen(server);
    assert.equal((await send('openai', request, key)).error.class, 'tls');
    assert.ok(errors.includes(expected), JSON.stringify(errors)); assert.equal(payload, 0);
  });
  tls.setDefaultCACertificates([good]);
  const seen = new Set();
  const atLimit = 'é'.repeat(307200), expectedBody = Buffer.from(atLimit);
  let echo, receivedBody;
  const server = track(https.createServer({ key: pem, cert: good }, (req, res) => {
    res.on('error', () => {}); requests++; seen.add(req.socket);
    if (Number(req.headers['content-length']) === expectedBody.length) {
      // An early reply can close the client's TLS socket while the upload is still in flight.
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.once('end', () => {
        receivedBody = Buffer.concat(chunks);
        res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}');
      });
      return;
    }
    req.resume();
    if (echo) {
      res.writeHead(429, { 'content-type': 'application/json' });
      return res.end(JSON.stringify(echo(req.headers.authorization)));
    }
    if (mode === 'hold') return;
    if (mode === 'type') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('secret'); }
    if (mode === 'large') {
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.write(Buffer.alloc(2 * 1024 * 1024), () => res.end(Buffer.alloc(2 * 1024 * 1024 + 1)));
    }
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', location: `http://127.0.0.1:${sinkPort}/` }); res.end('{}');
  }));
  port = await listen(server);
  for (let i = 0; i < 2; i++) assert.deepEqual(await send('openai', request, key), { status: 200, bodyText: '{}' });
  assert.equal(seen.size, 2);
  for (status of [301, 302, 303, 307, 308]) assert.equal((await send('openai', request, key)).error.class, 'redirect');
  assert.equal(requests, 7); assert.equal(sinkConnections, 0); assert.equal(sinkBytes, 0);
  assert.equal(proxyConnections, 0); assert.equal(proxyBytes, 0);
  mode = 'type'; assert.equal((await send('openai', request, key)).error.class, 'server');
  mode = 'large'; assert.equal((await send('openai', request, key)).error.class, 'toolarge');
  const before = requests, beforeDials = dial.mock.callCount();
  assert.equal((await send('openai', { ...request, body: 'é'.repeat(307201) }, key)).error.class, 'toolarge');
  assert.equal(requests, before);
  assert.equal(dial.mock.callCount(), beforeDials, 'oversized request must not dial');
  mode = 'normal'; status = 200;
  const atLimitResult = await send('openai', { ...request, body: atLimit }, key);
  assert.equal(atLimitResult.status, 200, JSON.stringify(atLimitResult.error));
  assert.ok(receivedBody?.equals(expectedBody), `fixture must receive all ${expectedBody.length} exact bytes before success (completed body: ${receivedBody?.length ?? 'none'})`);
  assert.equal(requests, before + 1);
  assert.equal(dial.mock.callCount(), beforeDials + 1, 'accepted request must dial exactly once');
  mode = 'hold'; const abort = new AbortController();
  const arrived = new Promise(resolve => server.once('request', resolve));
  const pending = send('openai', request, key, abort.signal);
  const incoming = await arrived;
  const closed = new Promise(resolve => incoming.socket.once('close', resolve));
  abort.abort();
  assert.equal((await pending).error.class, 'cancelled');
  await closed;
  // Positive control: the environment-configured global HTTPS agent reaches the fake proxy.
  await new Promise(resolve => { const r = https.get(`https://${key.host}/`, res => { res.resume(); resolve(); }); r.on('error', resolve); });
  assert.equal(proxyConnections, 1); assert.ok(proxyBytes > 0);

  await t.test('K-ERR-1: fake hosted echoes do not reach any output sink', async t => {
    const { format } = require('node:util');
    const binding = { ...key, value: 'synthetic/"\\+=echo' };
    const prefix = binding.value.split('/')[0];
    const variants = [value => value, value => JSON.stringify(value).slice(1, -1), encodeURIComponent,
      value => Buffer.from(value).toString('base64')];
    const forms = variants.map(encode => encode(binding.value));
    const audit = [], logs = [], stdout = [], stderr = [];
    for (const level of ['debug', 'info', 'log', 'warn', 'error']) t.mock.method(console, level, (...args) => logs.push(format(...args)));
    t.mock.method(process.stdout, 'write', value => { stdout.push(String(value)); return true; });
    t.mock.method(process.stderr, 'write', value => { stderr.push(String(value)); return true; });
    const cases = [...variants.map(encode => [encode, '[redacted]']),
      [value => `Authorization: Bearer ${value}`, 'Authorization: [redacted]'],
      [value => '.'.repeat(287) + value, '.'.repeat(287) + '[re']];
    for (const [encode, expected] of cases) {
      echo = header => ({ _header: header, rawHeaders: ['Authorization', header],
        error: { message: encode(header.slice('Bearer '.length)), trace: header } });
      const { status, bodyText } = await send('openai', request, binding);
      assert.equal(status, 429);
      assert.equal(JSON.parse(bodyText).error.message, encode(binding.value), 'fake received and echoed the sent credential');
      const result = WIRES.openai.parse(status, bodyText, binding.value);
      assert.deepEqual(result, { error: { class: 'rate', msg: `HTTP 429: ${expected}` } });
      audit.push({ status, class: result.error.class, model: prefix }); // Metadata-only sink stub.
      console.warn(result.error.msg);
      process.stdout.write(result.error.msg);
      process.stderr.write(result.error.msg);
      for (const sink of [logs, stdout, stderr]) assert.equal(sink.at(-1), result.error.msg);
      const visible = [JSON.stringify(result), JSON.stringify(audit), ...logs, stdout.join(''), stderr.join('')];
      for (const form of forms) assert.ok(visible.every(value => !value.includes(form) && !value.includes(JSON.stringify(form).slice(1, -1))));
    }
    assert.equal(audit.length, 6);
  });
});

test('validated path is snapshotted across asynchronous DNS', async t => {
  const f = fake(t), wire = { ...request }, pending = send('openai', wire, key);
  wire.path = '//evil.invalid/';
  await pending; assert.equal(f.req.options.path, request.path);
});

test('QA binding pins one public address without DNS and retains OpenAI TLS identity', async t => {
  const f = fake(t);
  dns.lookup = async () => { throw Error('unexpected DNS'); };
  for (const qaPin of ['', 'localhost', '::1', '127.0.0.1']) {
    assert.equal((await send('openai', request, { ...key, qaPin })).error.class, 'refused');
  }
  for (const qaPin of ['192.0.3.1', '2000::ad1']) {
    assert.equal((await send('openai', request, { ...key, qaPin })).status, 200);
    assert.equal(f.req.options.socketPath, '/run/out/egress.sock');
    assert.equal(f.req.options.servername, key.host);
    f.req.options.lookup(key.host, { all: true }, (_, rows) => assert.deepEqual(rows.map(r => r.address), [qaPin]));
  }
});

test('connection fallback receives all validated DNS addresses without another lookup', async t => {
  const f = fake(t), answers = [{ address: '2001:4860:4860::8888', family: 6 }, ...publicAnswer];
  dns.lookup = async () => answers;
  assert.equal((await send('openai', request, key)).status, 200);
  assert.equal(f.req.options.autoSelectFamily, true);
  f.req.options.lookup(key.host, { all: true }, (err, pinned) => { assert.equal(err, null); assert.deepEqual(pinned, answers); });
});

test('public IPv6 and exact UTF-8 request limit succeed; encoded responses are refused', async t => {
  const f = fake(t); dns.lookup = async () => [{ address: '2001:4860:4860::8888', family: 6 }];
  assert.equal((await send('openai', { ...request, body: 'é'.repeat(307200) }, key)).status, 200);
  f.response.headers['content-encoding'] = 'gzip';
  assert.equal((await send('openai', request, key)).error.class, 'server');
});
