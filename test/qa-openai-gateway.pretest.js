'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { once } = require('node:events');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('QA gateway verifies both TLS legs and forwards only OpenAI API requests', { skip: process.platform !== 'linux' }, async t => {
  const { gateway, publicPin } = require('../build/qa-openai-gateway');
  for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '169.254.169.254', '192.168.1.1', 'fe80::1', 'api.openai.com']) {
    assert.equal(publicPin(address), false);
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'adl-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  function identity(name) {
    const key = path.join(dir, `${name}.key`), cert = path.join(dir, `${name}.crt`);
    execFileSync('openssl', ['req', '-config', '/dev/null', '-x509', '-newkey', 'rsa:2048', '-noenc', '-days', '1',
      '-subj', `/CN=${name}`, '-addext', `subjectAltName=DNS:${name}`, '-keyout', key, '-out', cert], { stdio: 'ignore' });
    return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
  }
  const host = 'api.openai.com', ingress = identity(host), upstream = identity(host + '.fixture');
  const requests = [];
  const server = https.createServer(upstream, async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push([req.headers.host, req.url, req.method, Buffer.concat(chunks).toString()]);
    res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  for (const name of [host, host + '.fixture']) {
    const socket = path.join(dir, name + '.sock');
    const proxy = gateway(ingress, { hostname: '127.0.0.1', servername: name, port: server.address().port, ca: upstream.cert });
    t.after(() => proxy.close());
    proxy.listen(socket);
    await once(proxy, 'listening');
    const request = (options, body) => new Promise((resolve, reject) => {
      https.request({ socketPath: socket, servername: host, ca: ingress.cert, headers: { host }, path: '/v1/models', ...options }, res => {
        res.resume(); res.on('end', () => resolve(res.statusCode));
      }).on('error', reject).end(body);
    });
    if (name === host) { assert.equal(await request({}), 502); continue; }
    assert.equal(await request({}), 200);
    assert.equal(await request({ method: 'POST', path: '/v1/chat/completions',
      headers: { host, 'content-type': 'application/json', 'content-length': 2 } }, '{}'), 200);
    assert.equal(await request({ path: '/v1/models?unexpected=1' }), 403);
    assert.equal(await request({ headers: { host: 'not-openai.invalid' } }), 403);
    await assert.rejects(request({ servername: 'not-openai.invalid' }));
  }
  assert.deepEqual(requests, [[host, '/v1/models', 'GET', ''], [host, '/v1/chat/completions', 'POST', '{}']]);
});
