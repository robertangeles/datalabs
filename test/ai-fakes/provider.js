// Controllable fake AI provider (QA plan section 2, E10 option A): plain http on 127.0.0.1:0, three wire shapes picked by path
// (anthropic /v1/messages, OpenAI chat /v1/chat/completions, gemini /v1beta/models/<m>:generateContent). Test code only; the app has no seam for it.
// Script behaviours per request: p.script(answer('hi'), status(429), ...); p.fallback(b) serves every request after the queue is empty.
const assert = require('node:assert/strict'), http = require('http'), https = require('https');

const answer = text => ({ kind: 'answer', text });
const proposal = ops => ({ kind: 'answer', text: JSON.stringify({ proposal: { ops } }) });   // a proposal is JSON in the answer text
const status = (code, body) => ({ kind: 'status', code, body });
const redirect = (code, to) => ({ kind: 'redirect', code, to });
const echoHeaders = () => ({ kind: 'echoHeaders' });
const echoKeyInBody = () => ({ kind: 'echoKey', enc: s => s });
const echoKeyUrlEncoded = () => ({ kind: 'echoKey', enc: encodeURIComponent });
const huge = bytes => ({ kind: 'huge', bytes });
const slow = (ms, inner = answer('slow')) => ({ kind: 'slow', ms, inner });
const hang = () => ({ kind: 'hang' });
const malformed = () => ({ kind: 'malformed' });
const badContentType = (type = 'text/html') => ({ kind: 'badType', type });
const dropMidBody = text => ({ kind: 'drop', text });

const wireOf = url => /\/messages\b/.test(url) ? 'anthropic' : /\/chat\/completions\b/.test(url) ? 'openai' : /:(stream)?generateContent\b/.test(url) ? 'gemini' : 'unknown';
const shape = (wire, text) => wire === 'anthropic' ? { id: 'msg_fake', type: 'message', role: 'assistant', content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }
  : wire === 'gemini' ? { candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }] }
  : { id: 'chatcmpl-fake', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }] };
// the key the request carried, wherever the wire puts it
const keyOf = (h, url) => (h['x-api-key'] || h['x-goog-api-key'] || (h.authorization || '').replace(/^Bearer\s+/i, '') || new URL(url, 'http://x').searchParams.get('key') || '');

async function createProvider({ tls } = {}) {
  const requests = [], connections = [], sockets = new Set(), timers = new Set(); let queue = [], fb = answer('ok'), paused = null, models;
  const later = (ms, run) => {
    const timer = setTimeout(() => { timers.delete(timer); run(); }, ms);
    timers.add(timer);
  };
  const json = (res, code, obj, type = 'application/json') => { const b = Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj)); res.writeHead(code, { 'content-type': type, 'content-length': b.length }); res.end(b); };
  const serve = (b, req, res, rec) => {
    rec.behaviour = b.kind;
    switch (b.kind) {
      case 'answer': return json(res, 200, shape(rec.wire, b.text));
      case 'status': return json(res, b.code, b.body || { error: { message: 'fake status ' + b.code } });
      case 'redirect': res.writeHead(b.code, { location: b.to, 'content-length': 0 }); return res.end();
      case 'echoHeaders': return json(res, 200, shape(rec.wire, JSON.stringify({ headers: req.headers, url: req.url })));
      case 'echoKey': return json(res, 200, shape(rec.wire, 'you sent key ' + b.enc(keyOf(req.headers, req.url))));
      case 'huge': { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{"pad":"'); let left = b.bytes; rec.bytesSent = 0;
        const pump = () => { while (left > 0 && !res.destroyed) { const n = Math.min(left, 65536); left -= n; rec.bytesSent += n; if (!res.write('x'.repeat(n))) return res.once('drain', pump); } if (!res.destroyed) res.end('"}'); }; return pump(); }
      case 'slow': return later(b.ms, () => { if (!res.destroyed) serve(b.inner, req, res, rec); });
      case 'hang': return;                                     // never answer; close() destroys the socket
      case 'malformed': return json(res, 200, '{"content":[{"type":"text","text":"cut off', 'application/json');
      case 'badType': return json(res, 200, shape(rec.wire, 'wrong type'), b.type);
      case 'stream': {
        const frame = (content, reason = null) => `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: reason }] })}\r\n\r\n`;
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
        const start = () => res.write(frame(b.first), () => b.paused(() => res.end(b.truncated ? '' : frame(b.last, 'stop') + 'data: [DONE]\n\n')));
        if (b.leadingSpace) res.write(frame(' '), () => later(15, start));
        else start();
        return;
      }
      case 'split': {
        const body = JSON.stringify(shape(rec.wire, b.first + b.last));
        const text = JSON.stringify(b.first + b.last);
        const cut = body.indexOf(text) + JSON.stringify(b.first).length - 1;
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
        return res.write(body.slice(0, cut), err => {
          if (!err) b.paused(() => res.end(body.slice(cut)));
        });
      }
      case 'drop': {
        // The received bytes alone are a valid answer, but the advertised HTTP body never completes.
        const body = Buffer.from(JSON.stringify(shape(rec.wire, b.text ?? 'partial answer')));
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': body.length + 1 });
        return res.write(body, err => {
          if (err) return;
          rec.bytesSent = body.length;
          return later(20, () => res.socket?.destroy());
        });
      }
    }
  };
  const handler = (req, res) => {
    if (models && req.method === 'GET' && req.url === '/v1/models') return json(res, 200, { data: models.map(id => ({ id })) });
    const chunks = [], rec = { n: requests.length + 1, method: req.method, url: req.url, wire: wireOf(req.url), headers: req.headers, rawHeaders: req.rawHeaders, remoteAddress: req.socket.remoteAddress, conn: req.socket._fake, at: Date.now(), behaviour: null, body: null };
    requests.push(rec);
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      rec.body = Buffer.concat(chunks);
      const go = () => {
        const behaviour = queue.shift() || fb;
        serve(typeof behaviour === 'function' ? behaviour(rec) : behaviour, req, res, rec);
      };
      if (paused) paused.push(go); else go();
    });
  };
  const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
  server.on('connection', s => { sockets.add(s); s.once('close', () => sockets.delete(s)); });
  server.on(tls ? 'secureConnection' : 'connection', s => { const c = { remoteAddress: s.remoteAddress, remotePort: s.remotePort, raw: [] }; s._fake = c; connections.push(c); s.on('data', d => c.raw.push(d)); });
  server.on('tlsClientError', () => {});
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port, base = `${tls ? 'https' : 'http'}://127.0.0.1:${port}`;
  return {
    port, url: base, host: '127.0.0.1', requests, connections, get count() { return requests.length; },
    catalog: (...ids) => { models = ids; },
    rawBytes: i => Buffer.concat(requests[i].conn.raw),       // everything the request's connection sent, request line included (keep-alive: earlier requests too)
    script: (...b) => { queue.push(...b); }, fallback: b => { fb = b; }, reset: () => { queue = []; fb = answer('ok'); requests.length = 0; },
    pause: () => { paused = paused || []; }, resume: () => { const p = paused || []; paused = null; p.forEach(f => f()); },   // F3: requests arrive and are recorded, answers wait
    close: () => new Promise(r => { timers.forEach(clearTimeout); timers.clear(); paused = null; sockets.forEach(s => s.destroy()); server.close(() => r()); }),
  };
}
function assertOnlyModelDiscovery(fake) {
  assert.equal(fake.connections.length, 1, 'only the discovery connection was opened');
  assert.deepEqual(fake.requests.map(({ method, url, headers, body }) =>
    [method, url, headers.authorization, headers['x-api-key'], headers['x-goog-api-key'], body]),
  [['GET', '/v1/models', undefined, undefined, undefined, Buffer.alloc(0)]], 'only a credential-free, bodyless model lookup is allowed');
}

module.exports = { createProvider, assertOnlyModelDiscovery, answer, proposal, status, redirect, echoHeaders, echoKeyInBody, echoKeyUrlEncoded, huge, slow, hang, malformed, badContentType, dropMidBody, wireOf };
