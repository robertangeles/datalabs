// run: node test/ai-fakes.pretest.js — self-test of the AI test harness (test/ai-fakes/*): drives each fake behaviour once and asserts what it recorded.
// Loopback only; the socket spy is installed first and must show no external host at the end.
const assert = require('assert'), http = require('http'), https = require('https');
const { execFileSync } = require('child_process'), path = require('path');
const { setTimeout: delay } = require('timers/promises');
const { once } = require('events'), net = require('net');
const spyMod = require('./ai-fakes/socket-spy'), P = require('./ai-fakes/provider');
const { createSecondServer } = require('./ai-fakes/second-server'), { createTlsProvider } = require('./ai-fakes/tls-provider');
const { createSafeStorage } = require('./ai-fakes/safestorage'), { fakeKey } = require('./ai-fakes/fake-key');

const spy = spyMod.install();
const call = (url, { method = 'POST', headers = {}, body = '', tls } = {}) => new Promise(resolve => {
  const r = (url.startsWith('https') ? https : http).request(url, { method, headers, ...tls }, res => { const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c), complete: res.complete })); res.on('error', e => resolve({ error: e })); });
  r.on('error', e => resolve({ error: e })); r.end(body);
});
const text = r => JSON.parse(r.body);
const WIRES = { anthropic: ['/v1/messages', j => j.content[0].text], openai: ['/v1/chat/completions', j => j.choices[0].message.content], gemini: ['/v1beta/models/m:generateContent', j => j.candidates[0].content.parts[0].text] };
const watchdog = setTimeout(() => { console.error('ai-fakes self-test timed out'); process.exit(1); }, 30000).unref();
const waitFor = async (ready, message) => {
  const deadline = performance.now() + 5000;
  while (!ready() && performance.now() < deadline) await delay(10);
  assert.ok(ready(), message);
};

(async () => {
  const key = fakeKey(); assert.match(key, /^sk-ZZFAKE-[0-9a-f]{24}$/); assert.notStrictEqual(key, fakeKey(), 'new key every call');
  const p = await P.createProvider(), sink = await createSecondServer();
  assert.strictEqual(p.host, '127.0.0.1'); assert.ok(p.port > 0);

  // three wires + answer + recording of raw bytes, headers, remote address, count
  for (const [w, [path, pick]] of Object.entries(WIRES)) {
    p.reset(); p.script(P.answer('hello ' + w));
    const r = await call(p.url + path, { headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: '{"q":1}' });
    assert.strictEqual(r.status, 200); assert.strictEqual(pick(text(r)), 'hello ' + w);
    assert.strictEqual(p.count, 1); assert.strictEqual(p.requests[0].wire, w); assert.strictEqual(p.requests[0].headers['x-api-key'], key);
    assert.strictEqual(String(p.requests[0].body), '{"q":1}'); assert.strictEqual(p.requests[0].remoteAddress, '127.0.0.1');
    assert.ok(p.rawBytes(0).toString().includes('POST ' + path + ' HTTP/1.1\r\n') && p.rawBytes(0).includes(key), 'raw bytes keep request line and key');
  }
  const A = '/v1/messages';
  p.reset(); p.script(P.proposal([{ op: 'rename', id: 'e1', name: 'X' }]));
  assert.deepStrictEqual(JSON.parse(text(await call(p.url + A)).content[0].text), { proposal: { ops: [{ op: 'rename', id: 'e1', name: 'X' }] } });
  p.script(P.status(429)); let r = await call(p.url + A); assert.strictEqual(r.status, 429); assert.ok(text(r).error);
  p.script(P.redirect(302, sink.url + '/steal')); r = await call(p.url + A, { headers: { authorization: 'Bearer ' + key }, body: 'secret-body' });
  assert.strictEqual(r.status, 302); assert.strictEqual(r.headers.location, sink.url + '/steal'); assert.strictEqual(sink.count, 0, 'the fake itself never follows; a client that does shows in the sink');
  await call(sink.url + '/steal', { body: 'abc' }); assert.strictEqual(sink.count, 1); assert.strictEqual(sink.bytes, 3); assert.strictEqual(String(sink.requests[0].body), 'abc');
  p.script(P.echoHeaders()); r = await call(p.url + A, { headers: { 'x-api-key': key, 'x-probe': 'yes' } });
  assert.strictEqual(JSON.parse(text(r).content[0].text).headers['x-probe'], 'yes');
  const odd = key + '+/ ?&'; p.script(P.echoKeyInBody()); assert.ok(String(text(await call(p.url + A, { headers: { authorization: 'Bearer ' + odd } })).content[0].text).endsWith(odd));
  p.script(P.echoKeyUrlEncoded()); assert.ok(text(await call(p.url + A, { headers: { authorization: 'Bearer ' + odd } })).content[0].text.endsWith(encodeURIComponent(odd)));
  p.script(P.echoKeyInBody()); assert.ok(text(await call(p.url + '/v1beta/models/m:generateContent?key=' + key)).candidates[0].content.parts[0].text.endsWith(key), 'gemini key in the query is echoed too');

  p.script(P.huge(3e6)); r = await call(p.url + A); assert.strictEqual(r.status, 200); assert.strictEqual(r.body.length, 3e6 + 10); assert.strictEqual(p.requests.at(-1).bytesSent, 3e6);
  p.script(P.slow(150)); const t0 = Date.now(); r = await call(p.url + A); assert.ok(Date.now() - t0 >= 140 && r.status === 200, 'slow');
  p.script(P.malformed()); r = await call(p.url + A); assert.throws(() => JSON.parse(r.body)); assert.strictEqual(r.status, 200);
  p.script(P.badContentType('text/html')); r = await call(p.url + A); assert.strictEqual(r.headers['content-type'], 'text/html');
  p.script(P.dropMidBody()); r = await call(p.url + A); assert.ok(r.error || r.complete === false, 'mid-body drop is visible to the client'); assert.ok(r.error ? true : r.body.length < 1000);

  // pause/resume: the request is recorded at once, the answer waits
  p.pause(); const before = p.count; const pending = call(p.url + A, { body: 'held' });
  let done = false; pending.then(() => { done = true; });
  await waitFor(() => p.requests[before]?.body != null, 'paused request body was not recorded');
  assert.strictEqual(p.count, before + 1); assert.strictEqual(String(p.requests.at(-1).body), 'held'); await delay(50); assert.ok(!done, 'held while paused');
  p.resume(); assert.strictEqual((await pending).status, 200);
  // hang: recorded, never answered; the client gives up, close() reaps the socket
  p.script(P.hang()); const h = http.request(p.url + A, { method: 'POST' }, () => assert.fail('a hung request must not answer')); h.on('error', () => {}); h.end('x');
  await waitFor(() => p.requests.at(-1)?.behaviour === 'hang', 'hung request was not recorded'); await delay(150); h.destroy();

  // TLS fake: untrusted by default, trusted with its own CA, expired and wrong-host refused
  for (const [mode, want] of [['selfsigned', /self.signed|SELF_SIGNED/i], ['expired', /expired/i], ['wronghost', /altnames|ERR_TLS_CERT_ALTNAME_INVALID|hostname/i]]) {
    const t = await createTlsProvider(mode); r = await call(t.url + A, { tls: { ca: mode === 'selfsigned' ? undefined : t.ca } });
    assert.ok(r.error && want.test(r.error.message + r.error.code), mode + ': ' + (r.error && r.error.message)); await t.close();
  }
  const t = await createTlsProvider('trusted'); r = await call(t.url + A, { tls: { ca: t.ca } }); assert.strictEqual(r.status, 200); assert.strictEqual(t.count, 1); await t.close();

  // A plain TCP client has not completed a TLS handshake; teardown must still release it.
  const idleTls = await createTlsProvider('trusted');
  const idle = net.connect(idleTls.port, idleTls.host);
  try {
    await once(idle, 'connect');
    const closed = once(idle, 'close');
    await Promise.race([
      Promise.all([idleTls.close(), closed]),
      delay(2000, undefined, { ref: false }).then(() => assert.fail('TLS teardown left a TCP socket open')),
    ]);
  } finally { idle.destroy(); }

  // safeStorage stub
  const s = createSafeStorage('ok'); assert.ok(s.isEncryptionAvailable()); const c = s.encryptString(key); assert.ok(!c.includes(key) && s.decryptString(c) === key && s.getSelectedStorageBackend() === 'gnome_libsecret');
  s.setMode('basic_text'); assert.ok(s.isEncryptionAvailable() && s.getSelectedStorageBackend() === 'basic_text' && s.decryptString(s.encryptString(key)) === key && s.lastCipher.includes(key), 'basic_text is plain: what the app must refuse to store');
  s.setMode('unavailable'); assert.ok(!s.isEncryptionAvailable()); assert.throws(() => s.encryptString(key), /not available/); assert.throws(() => s.setMode('x'), /unknown/); assert.strictEqual(s.calls.encrypt, 3);

  // Teardown must release the actual child process despite a long pending response.
  assert.match(execFileSync(process.execPath, [path.join(__dirname, 'ai-fakes', 'teardown-child.js')],
    { encoding: 'utf8', timeout: 5000 }), /closed with a slow response pending/);

  // spy: refuses and logs anything that is not loopback; the harness's own traffic stayed on loopback
  assert.deepStrictEqual(spy.external(), [], 'no external host was contacted by the self-test'); spy.clear();
  const dnsErr = await new Promise(res => require('dns').lookup('real-host.example.invalid', e => res(e))); assert.strictEqual(dnsErr.code, 'ESPYBLOCKED');
  r = await call('http://203.0.113.9:81/x'); assert.strictEqual(r.error.code, 'ESPYBLOCKED'); await assert.rejects(fetch('https://api.example.invalid/v1'), e => /ESPYBLOCKED|spy/.test(e.message + (e.cause ? e.cause.code : '')));
  assert.deepStrictEqual(spy.external().map(e => e.host).sort(), ['203.0.113.9', '203.0.113.9', 'api.example.invalid', 'api.example.invalid', 'real-host.example.invalid'].sort(), 'every attempt logged, none connected');
  // Electron uses its own network stack; verify that refusal never reaches it.
  let electronCalls = 0;
  const electronNet = { request: () => ++electronCalls, fetch: async () => ++electronCalls };
  spy.wrapElectronNet(electronNet);
  assert.strictEqual(electronNet.request({ hostname: p.host, port: p.port }), 1);
  assert.strictEqual(await electronNet.fetch(new URL(p.url)), 2);
  assert.strictEqual(electronNet.request({ host: '::1', port: p.port }), 3);
  assert.deepStrictEqual(spy.log.at(-1), { api: 'electron.net.request', host: '::1', port: p.port, loopback: true });
  assert.throws(() => electronNet.request('https://electron.example.invalid'), { code: 'ESPYBLOCKED' });
  await assert.rejects(electronNet.fetch('https://electron.example.invalid'), { code: 'ESPYBLOCKED' });
  assert.strictEqual(electronCalls, 3);
  assert.deepStrictEqual(spy.external().slice(-2).map(e => e.api), ['electron.net.request', 'electron.net.fetch']);
  console.log('spy log (attempted, all refused):', spy.hosts().filter(h => !spyMod.isLoopback(h.replace(/:\d+$/, ''))).join(', '));
  const recorded = p.requests.length; spy.uninstall(); await p.close(); await sink.close(); clearTimeout(watchdog);
  console.log(`ai-fakes self-test passed (${recorded} provider requests recorded, spy log shown above)`);
})().catch(e => { console.error(e); process.exit(1); });
