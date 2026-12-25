const assert = require('node:assert/strict');
const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { once, EventEmitter } = require('node:events');
const { test } = require('node:test');
const { WIRES } = require('../ai-providers');
const { send } = require('../ai-transport');

const path = '/v1/chat/completions';
const wire = WIRES.chat.request('test local model', [], 'local-model', 'ask');
const options = (host = '127.0.0.1', port = 11434, listenerPorts = []) => ({ host, port, listenerPorts });
const local = (config, request = wire, signal) => send('local', request, undefined, signal, config);
const forbid = (t, object, method) => t.mock.method(object, method, () => assert.fail(`Unexpected ${method}`));
const listen = async (t, server, host) => {
  server.listen(0, host); await once(server, 'listening');
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return server.address().port;
};

test('K-NET-5: literal IPv4 and IPv6 send the fixed POST without credentials, DNS or socket reuse', async t => {
  for (const host of ['127.0.0.1', '::1']) await t.test(host, { timeout: 3000 }, async t => {
    const received = [], sockets = new Set();
    const port = await listen(t, http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      sockets.add(req.socket);
      received.push([req.method, req.url, req.headers, req.socket.remoteAddress, Buffer.concat(chunks).toString()]);
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
    }), host);
    const lookup = forbid(t, dns, 'lookup'), asyncLookup = forbid(t, dns.promises, 'lookup');
    const request = { ...wire, host: 'localhost', port: 9, url: 'http://localhost:9', method: 'GET',
      headers: { authorization: 'synthetic-bearer', 'x-api-key': 'synthetic-header', 'x-goog-api-key': 'synthetic-google' } };
    for (let i = 0; i < 2; i++) assert.deepEqual(await local(options(host, port), request), { status: 200, bodyText: '{}' });
    assert.equal(received.length, 2); assert.equal(sockets.size, 2);
    for (const [method, url, headers, address, body] of received) {
      assert.equal(method, 'POST'); assert.equal(url, path); assert.equal(body, wire.body); assert.equal(address, host);
      assert.equal(headers.host, `${host === '::1' ? '[::1]' : host}:${port}`);
      assert.equal(headers.connection, 'close');
      for (const name of Object.keys(request.headers)) assert.equal(headers[name], undefined, name);
    }
    assert.equal(lookup.mock.callCount() + asyncLookup.mock.callCount(), 0);
  });
});

test('K-NET-5: invalid endpoints and provider bindings never reach DNS or connect', async t => {
  const spies = [forbid(t, dns, 'lookup'), forbid(t, dns.promises, 'lookup'), forbid(t, net.Socket.prototype, 'connect'),
    forbid(t, http, 'request'), forbid(t, https, 'request')];
  const refuse = async (config, label) => assert.equal((await local(config)).error?.class, 'refused', label);
  for (const host of ['localhost', 'localhost.', 'loopback.invalid', '127.0.0.2', '0.0.0.0', '::', '[::1]',
    '::ffff:127.0.0.1', '[::ffff:127.0.0.1]', '0:0:0:0:0:0:0:1', '2130706433', '0177.0.0.1', '0x7f.1', '127.1',
    'user@127.0.0.1', 'http://user@127.0.0.1:11434/', 'https://127.0.0.1:11434/', '127.0.0.1\n', '10.0.0.5', '8.8.8.8'])
    await refuse(options(host), host);
  for (const port of [null, 0, 1023, 65536, 1024.5, '11434']) await refuse(options('127.0.0.1', port), String(port));
  await refuse(options('127.0.0.1', 11434, [11434]), 'DataLabs listener');
  await refuse({ host: '127.0.0.1', port: 11434 }, 'missing listener inventory');
  assert.equal((await local(undefined, { ...wire, host: '127.0.0.1', port: 11434 })).error.class, 'refused');
  assert.equal((await local(options(), { ...wire, path: `${path}?port=11434` })).error.class, 'refused');
  const binding = { provider: 'openai', host: 'api.openai.com', value: 'synthetic-fixture' };
  assert.equal((await send('local', wire, binding, undefined, options())).error.class, 'refused');
  t.mock.property(process, 'env', { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0' });
  await refuse(options(), 'TLS verification disabled globally');
  assert.deepEqual(spies.map(spy => spy.mock.callCount()), [0, 0, 0, 0, 0]);
});

test('K-NET-5: a connected socket stub reporting 10.0.0.5 is closed before any HTTP bytes', { timeout: 3000 }, async t => {
  let bytes = 0;
  const server = net.createServer(s => s.on('data', chunk => { bytes += chunk.length; s.destroy(); }));
  const port = await listen(t, server, '127.0.0.1');
  const connected = once(server, 'connection');
  const connect = net.Socket.prototype.connect;
  const stub = t.mock.method(net.Socket.prototype, 'connect', function (...args) {
    Object.defineProperty(this, 'remoteAddress', { value: '10.0.0.5' });
    return connect.apply(this, args);
  });
  const pending = local(options('127.0.0.1', port));
  const [socket] = await connected;
  await once(socket, 'close');
  assert.equal(bytes, 0);
  assert.equal((await pending).error.class, 'refused');
  assert.equal(stub.mock.callCount(), 1);
});

test('loopback ignores an active environment proxy and never connects to a redirect sink', { timeout: 3000 }, async t => {
  let proxyHits = 0, sinkHits = 0, status = 301;
  const proxyServer = http.createServer((req, res) => { req.resume(); res.writeHead(502).end(); });
  proxyServer.on('connection', () => proxyHits++);
  const proxy = await listen(t, proxyServer, '127.0.0.1');
  const sink = await listen(t, http.createServer(), '127.0.0.1');
  const fake = http.createServer((req, res) => {
    req.resume(); res.writeHead(status, { location: `http://127.0.0.1:${sink}/`, 'content-type': 'application/json' }).end('{}');
  });
  const port = await listen(t, fake, '127.0.0.1');
  const socketConnect = net.Socket.prototype.connect;
  t.mock.method(net.Socket.prototype, 'connect', function (...args) {
    const [opts] = Array.isArray(args[0]) ? args[0] : args;
    assert.equal(opts.host || opts.hostname, '127.0.0.1');
    assert.ok([port, sink, proxy].includes(Number(opts.port)));
    if (Number(opts.port) === sink) { sinkHits++; throw new Error('Unexpected redirect connection'); }
    return socketConnect.apply(this, args);
  });
  const proxyUrl = `http://127.0.0.1:${proxy}`;
  t.mock.property(process, 'env', { ...process.env, HTTP_PROXY: proxyUrl, http_proxy: proxyUrl, HTTPS_PROXY: proxyUrl,
    https_proxy: proxyUrl, NO_PROXY: '', no_proxy: '', NODE_USE_ENV_PROXY: '1' });
  t.after(http.setGlobalProxyFromEnv());
  for (status of [301, 302, 303, 307, 308]) assert.equal((await local(options('127.0.0.1', port))).error.class, 'redirect');
  assert.deepEqual([proxyHits, sinkHits], [0, 0]);
  await new Promise((resolve, reject) => http.get(`http://127.0.0.1:${port}/`, res => {
    res.resume(); resolve();
  }).on('error', reject));
  assert.equal(proxyHits, 1);
});

test('loopback allows both port limits and waits up to 600 seconds total', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const req = new EventEmitter(), socket = new EventEmitter();
  socket.remoteAddress = '127.0.0.1';
  socket.destroy = t.mock.fn(); req.destroy = t.mock.fn(); req.end = t.mock.fn();
  const request = t.mock.method(http, 'request', () => req);
  for (const [port, connect, timeout] of [[1024, false, 10_000], [65535, true, 600_000]]) {
    const pending = local(options('127.0.0.1', port));
    const call = request.mock.calls.at(-1);
    assert.equal(call.arguments[0].port, port);
    call.arguments[0].lookup('unwanted.invalid', {}, err => assert.ok(err));
    req.emit('socket', socket);
    if (connect) socket.emit('connect');
    t.mock.timers.tick(timeout - 1);
    assert.equal(socket.destroy.mock.callCount(), connect ? 1 : 0);
    t.mock.timers.tick(1);
    assert.equal((await pending).error.class, 'timeout');
    req.removeAllListeners(); socket.removeAllListeners();
  }
  assert.equal(req.end.mock.callCount(), 1);
  assert.equal(socket.destroy.mock.callCount(), 2);
});
