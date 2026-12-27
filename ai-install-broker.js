'use strict';
// Host side of the single-install profile: node ai-install-broker.js SOCKET. It serves a private Unix socket (never TCP) and
// relays only fixed operations: app-owned keyring slots and generation sends through the normal
// ai-transport send (fixed host and path, public DNS pinning, TLS, no redirects, size and time bounds).
// One request per connection. A send may emit a write receipt before the final JSON reply. Never log keys.
const net = require('node:net');
const { execFile } = require('node:child_process');
const { send, hostedModels } = require('./ai-transport.js');
const { TARGETS } = require('./ai-providers.js');

const APP = 'archos-datalabs-single-install', PROVIDERS = new Set(['anthropic', 'openai', 'google', 'xai']);
const SECRET_TOOL = '/usr/bin/secret-tool', MAX_REQUEST = 2 * 1024 * 1024, TOOL_MS = 5000;
const FIELDS = { available: [], get: ['provider'], set: ['provider', 'key'], clear: ['provider'], send: ['provider', 'key', 'path', 'body'], catalog: ['provider', 'key'] };
const FAIL = { error: 'failed' };

// secret-tool, fixed binary, argument list only; the key travels on stdin and never in argv.
const runTool = (args, input, signal) => new Promise(resolve => {
  const child = execFile(SECRET_TOOL, args, { signal, timeout: TOOL_MS, killSignal: 'SIGKILL', maxBuffer: 4096, encoding: 'utf8' },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});

// A request is exactly { op, ...FIELDS[op] } with the right types, or nothing happens.
function parse(line, openRouter) {
  let q;
  try { q = JSON.parse(line); } catch { return null; }
  if (!q || Object.getPrototypeOf(q) !== Object.prototype || typeof q.op !== 'string' || !Object.hasOwn(FIELDS, q.op)) return null;
  const keys = Object.keys(q);
  if (keys.length !== FIELDS[q.op].length + 1 || !FIELDS[q.op].every(k => typeof q[k] === 'string' && Object.hasOwn(q, k))) return null;
  if ('provider' in q && !PROVIDERS.has(q.provider) && !(openRouter && q.provider === 'openrouter')) return null;
  if ('key' in q && !/^[\x21-\x7e]{8,512}$/.test(q.key)) return null;
  return q;
}

function createBroker({ run = runTool, send: sendRequest = send, catalog = hostedModels, readMs = 10_000, maxConnections = 4, openRouter = false } = {}) {
  const attr = provider => ['app', APP, 'provider', provider];
  // Exit 1 with no stderr is "no such item"; anything else (no D-Bus, locked, timeout) is a keyring failure.
  const miss = r => r.code === 1 && !r.stderr;
  const lookup = async (provider, signal) => {
    const r = await run(['lookup', ...attr(provider)], undefined, signal);
    return r.code === 0 && r.stdout ? r.stdout : miss(r) ? null : undefined;
  };
  const handlers = {
    async available(_q, signal) { const r = await run(['lookup', ...attr('anthropic')], undefined, signal); return { available: r.code === 0 || miss(r) }; },
    async get({ provider }, signal) { const value = await lookup(provider, signal); return value === undefined ? FAIL : { value }; },
    async set({ provider, key }, signal) { return (await run(['store', '--label=Archos DataLabs AI key', ...attr(provider)], key, signal)).code === 0 ? { ok: true } : FAIL; },
    async clear({ provider }, signal) { const r = await run(['clear', ...attr(provider)], undefined, signal); return r.code === 0 || miss(r) ? { ok: true } : FAIL; },
    async catalog({ provider, key }, signal) {
      const value = await lookup(provider, signal);
      return { result: value === key ? await catalog(provider, { provider, host: TARGETS[provider].host, value }, signal) : { error: 'changed' } };
    },
    async send({ provider, key, path, body }, signal, onSent) {
      if (provider === 'openrouter' && path !== TARGETS.openrouter.path) return { result: { error: { class: 'refused', msg: 'HTTPS request refused' } } };
      const value = await lookup(provider, signal);
      if (value === undefined) return FAIL;
      // Refuse a changed key: the app redacts the reply using the previously bound key.
      const result = value !== key ? { error: { class: 'refused', msg: 'HTTPS request refused' } }
        : await sendRequest(provider, { path, body, onSent }, { provider, host: TARGETS[provider].host, value }, signal);
      return { result };
    },
  };

  const sockets = new Set();
  const server = net.createServer(socket => {
    if (sockets.size >= maxConnections) return socket.destroy();
    sockets.add(socket);
    const abort = new AbortController(), chunks = [];
    let size = 0, started = false, timer = setTimeout(() => socket.destroy(), readMs);
    socket.on('error', () => {});
    socket.on('close', () => { sockets.delete(socket); clearTimeout(timer); abort.abort(); });
    socket.on('data', chunk => {
      if (started) return socket.destroy();
      size += chunk.length; chunks.push(chunk);
      if (size > MAX_REQUEST) return socket.destroy();
      const end = chunk.indexOf(10);
      if (end < 0) return;
      started = true; clearTimeout(timer);
      const q = end === chunk.length - 1 && parse(Buffer.concat(chunks, size - 1).toString('utf8'), openRouter);
      chunks.length = 0;
      if (!q) return socket.end(`${JSON.stringify({ error: 'invalid' })}\n`);
      timer = setTimeout(() => socket.destroy(), q.op === 'send' ? 130_000 : 15_000);
      const onSent = () => { if (socket.writable) socket.write('{"sent":true}\n'); };
      handlers[q.op](q, abort.signal, onSent).catch(() => FAIL).then(reply => { if (!socket.destroyed) socket.end(`${JSON.stringify(reply)}\n`); });
    });
  });
  server.on('error', () => {});
  return {
    serve: file => new Promise((resolve, reject) => {
      server.once('error', reject); server.once('listening', resolve);
      server.listen({ path: file, backlog: 8 });
    }),
    close: () => new Promise(resolve => { server.close(resolve); for (const socket of sockets) socket.destroy(); }),
  };
}

if (require.main === module) {
  process.umask(0o077);
  const file = process.argv[2];
  if (process.argv.length !== 3 || typeof file !== 'string' || !file.startsWith('/')) process.exit(2);
  createBroker({ openRouter: process.env.ARCHOS_AI_SINGLE_OPENROUTER === '1' }).serve(file).catch(() => process.exit(1));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
module.exports = { createBroker };
