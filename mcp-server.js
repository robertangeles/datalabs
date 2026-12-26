// MCP over one private Unix socket: one client at a time, approved before any reply. ai-mcp.js starts and stops it.
const fs = require('node:fs'), os = require('node:os');
const net = require('node:net');
const { once } = require('node:events');
const { endpoint, privatePath } = require('./datalabs-mcp.js');

const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const FRAME_MAX = 16 * 1024;
const CLIENT_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._@/+()-]{0,79}$/;
const validId = id => Number.isSafeInteger(id) || (typeof id === 'string' && id.length <= 128);

function socketPath(home) {
  const { dir, file, uid } = endpoint(home);
  try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (err) { if (err.code !== 'EEXIST') throw err; }
  privatePath(dir, uid, 0o700, 'isDirectory');
  if (fs.lstatSync(file, { throwIfNoEntry: false })) throw Error('MCP socket path already exists');
  return file;
}

function serve(socket, approve, tools, onReady, onShared) {
  let state = 'await-init', rest = Buffer.alloc(0), discovered = false;
  const abort = new AbortController();
  const deadline = setTimeout(() => socket.destroy(), 60000).unref();
  socket.on('close', () => { clearTimeout(deadline); abort.abort(); });
  const wire = (id, payload) => JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n';
  const reply = (id, payload) => { const sent = socket.write(wire(id, payload)); if (!sent) socket.destroy(); return sent; };
  function message(msg) {
    if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') return socket.destroy();
    const { id, method, params } = msg;
    if (state === 'await-init') {
      if (!discovered && method === 'server/discover' && validId(id)) { // some clients probe once before initialize
        discovered = true;
        return reply(id, { error: { code: -32601, message: 'Method not found' } });
      }
      const name = params?.clientInfo?.name, version = params?.protocolVersion;
      if (method !== 'initialize' || !validId(id) || typeof name !== 'string' || !CLIENT_NAME.test(name) ||
        typeof version !== 'string' || version.length > 32) return socket.destroy();
      state = 'approving';
      void Promise.resolve().then(() => !socket.destroyed && approve(name, abort.signal)).then(allowed => {
        if (socket.destroyed) return;
        if (allowed !== true) {
          state = 'denied';
          abort.abort();
          return socket.end(wire(id, { error: { code: -32000, message: 'MCP client not approved' } }), () => socket.destroy());
        }
        state = 'await-initialized';
        reply(id, { result: { protocolVersion: VERSIONS.includes(version) ? version : VERSIONS[0],
          serverInfo: { name: 'datalabs-mcp', version: '1.0.0' }, capabilities: { tools: {} } } });
      }).catch(() => socket.destroy());
    } else if (state === 'await-initialized' && method === 'notifications/initialized' && !Object.hasOwn(msg, 'id')) {
      state = 'ready'; clearTimeout(deadline); onReady();
    } else if ((state === 'await-initialized' || state === 'ready') && method === 'ping' && validId(id)) {
      reply(id, { result: {} });
    } else if (state === 'ready') {
      if (!Object.hasOwn(msg, 'id')) return;
      if (!validId(id)) return socket.destroy();
      if (method === 'tools/list') reply(id, { result: { tools: tools?.tools ?? [] } });
      else if (method === 'tools/call' && tools) void tools.call(params, abort.signal).then(({ cut, ...out }) => {
        if (cut) { if (!socket.destroyed) socket.end(wire(id, out), () => socket.destroy()); return; }
        // Kept only once handed to the socket, so the view never lists a refused or unsent result.
        if (!socket.destroyed && reply(id, out) && out.result) onShared(params.name, JSON.stringify(out.result));
      }).catch(() => socket.destroy());
      else reply(id, { error: { code: -32601, message: 'Method not found' } });
    } else socket.destroy();
  }
  socket.on('data', chunk => {
    rest = Buffer.concat([rest, chunk]);
    let end;
    while ((end = rest.indexOf(10)) !== -1) {
      if (end > FRAME_MAX) { socket.destroy(); return; }
      const frame = rest.subarray(0, end); rest = rest.subarray(end + 1);
      try { message(JSON.parse(frame.toString('utf8'))); } catch { socket.destroy(); }
      if (socket.destroyed) return;
    }
    if (rest.length > FRAME_MAX || (state === 'approving' && rest.length)) socket.destroy();
  });
}

/** @param {{ home?: string, approve: (name: string, signal: AbortSignal) => boolean | Promise<boolean>, tools?: { tools: object[], call: Function }, changed?: () => void }} config */
function createMcpServer({ home = os.homedir(), approve, tools, changed = () => {} }) {
  let server, client, startup, stopping, connected = false, seq = 0;
  let results = []; // the last five results this connection received, newest first; memory only
  const close = s => new Promise(resolve => s.close(() => resolve()));
  async function start() {
    if (stopping) throw Error('MCP server is stopping');
    if (server) return startup;
    const file = socketPath(home);
    // One answer can be as large as the shared payload limit.
    const s = net.createServer({ highWaterMark: 1_048_576 }, socket => {
      socket.on('error', () => socket.destroy());
      if (client || startup || stopping) { socket.destroy(); return; }
      client = socket;
      socket.once('close', () => { if (client === socket) client = null; if (!client) { connected = false; results = []; changed(); } });
      serve(socket, approve, tools, () => { connected = true; changed(); }, (tool, body) => {
        results = [{ seq: ++seq, tool, bytes: Buffer.byteLength(body), body }, ...results].slice(0, 5); changed();
      });
    });
    s.on('error', () => { if (s.listening) void stop(); });
    server = s;
    startup = (async () => {
      try {
        const listening = once(s, 'listening');
        s.listen({ path: file, backlog: 8 });
        await listening;
        fs.chmodSync(file, 0o600);
      } catch (err) {
        if (s.listening) await close(s);
        server = null;
        throw err;
      } finally { startup = null; }
    })();
    return startup;
  }
  function stop() {
    if (stopping) return stopping;
    if (!server) return Promise.resolve();
    const s = server;
    stopping = (async () => {
      if (startup) { try { await startup; } catch { return; } }
      client?.destroy(); client = null;
      await close(s);
    })().finally(() => { server = null; stopping = null; });
    return stopping;
  }
  return { start, stop, shared: () => ({ connected, results }), get running() { return Boolean(server?.listening && !startup && !stopping); } };
}

module.exports = { createMcpServer };
