const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), net = require('node:net'), readline = require('node:readline');
const { once } = require('node:events'), { spawn } = require('node:child_process');
const { createMcpServer } = require('../mcp-server');
const { createMcpTools } = require('../mcp-tools');
const { createAudit } = require('../ai-audit');

const init = (name = 'Fixture Client') => ({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name, version: '1.0' } } });
const line = m => JSON.stringify(m) + '\n', request = method => ({ jsonrpc: '2.0', id: 2, method });
const fixture = (t, approve = () => true, tools) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-'));
  const dir = path.join(home, '.datalabs-mcp'), socketPath = path.join(dir, 'rpc.sock');
  const server = createMcpServer({ home, approve, tools: tools?.(home) });
  t.after(async () => { await server.stop(); fs.rmSync(home, { recursive: true, force: true }); });
  const connect = () => net.createConnection({ path: socketPath }).on('error', () => {});
  const command = () => {
    const shim = spawn(process.execPath, [path.join(__dirname, '../datalabs-mcp.js')], { env: { ...process.env, HOME: home } });
    t.after(() => shim.kill());
    return { shim, exited: once(shim, 'exit') };
  };
  return { home, dir, socketPath, server, connect, command };
};
const posix = { skip: process.platform !== 'linux', timeout: 5000 };

test('starts only on request, uses private Unix modes and unlinks on stop', posix, async t => {
  const { dir, socketPath, server, connect } = fixture(t);
  await assert.rejects(once(connect(), 'connect'), { code: 'ENOENT' });
  await server.start();
  assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(socketPath).mode & 0o777, 0o600);
  await server.stop();
  await assert.rejects(once(connect(), 'connect'), { code: 'ENOENT' });
});

test('awaits first-connect approval and refuses concurrent and denied clients', posix, async t => {
  let approve, seen;
  const asked = new Promise(resolve => { seen = resolve; });
  const { server, connect } = fixture(t, (name, signal) => { seen({ name, signal }); return new Promise(resolve => { approve = resolve; }); });
  await server.start();
  const first = connect();
  const pending = readline.createInterface({ input: first })[Symbol.asyncIterator]();
  let replied = false; const reply = pending.next().then(v => { replied = true; return v; });
  first.write(line(init()));
  const { name, signal } = await asked; assert.equal(name, 'Fixture Client');
  const second = connect(); let bytes = 0; second.on('data', b => { bytes += b.length; });
  await new Promise(resolve => second.once('close', resolve));
  assert.equal(bytes, 0); assert.equal(replied, false);
  approve('yes'); // only true is a yes
  assert.equal(JSON.parse((await reply).value).error.code, -32000);
  assert.equal((await pending.next()).done, true); assert.equal(signal.aborted, true);
});

test('shipped stdio command negotiates MCP but cannot call or list any tools', posix, async t => {
  const { server, command } = fixture(t);
  await server.start();
  const { shim, exited } = command();
  const output = readline.createInterface({ input: shim.stdout })[Symbol.asyncIterator]();
  shim.stdin.write(line(init()));
  const { result } = JSON.parse((await output.next()).value);
  assert.equal(result.protocolVersion, '2025-11-25'); assert.equal(result.serverInfo.name, 'datalabs-mcp');
  shim.stdin.write(line({ jsonrpc: '2.0', method: 'notifications/initialized' }) + line(request('tools/list')) + line(request('tools/call')));
  assert.deepEqual(JSON.parse((await output.next()).value).result, { tools: [] });
  assert.equal(JSON.parse((await output.next()).value).error.code, -32601);
  await server.stop(); assert.deepEqual(await exited, [0, null]);
});

test('the stdio command refuses a socket others could open', posix, async t => {
  const { socketPath, server, command } = fixture(t);
  await server.start(); fs.chmodSync(socketPath, 0o666);
  assert.deepEqual(await command().exited, [1, null]);
});

test('refuses non-private directories, stale or occupied socket paths without unlinking them', posix, async t => {
  const { dir, socketPath, server } = fixture(t);
  fs.mkdirSync(dir, { mode: 0o755 }); fs.chmodSync(dir, 0o755);
  await assert.rejects(server.start()); assert.equal(fs.existsSync(socketPath), false);
  fs.chmodSync(dir, 0o700);
  fs.writeFileSync(socketPath, 'fixture');
  await assert.rejects(server.start());
  assert.equal(fs.readFileSync(socketPath, 'utf8'), 'fixture');
});

test('opt-out aborts pending approval and a late Allow cannot reopen the endpoint', posix, async t => {
  let signal, release, asked;
  const pending = new Promise(resolve => { asked = resolve; });
  const { server, connect } = fixture(t, (_name, s) => { signal = s; asked(); return new Promise(resolve => { release = resolve; }); });
  await server.start();
  const client = connect(), closed = new Promise(resolve => client.once('close', resolve));
  let bytes = 0; client.on('data', b => { bytes += b.length; });
  client.write(line(init())); await pending;
  await server.stop(); await closed;
  assert.equal(signal.aborted, true); release(true);
  await assert.rejects(once(connect(), 'connect'), { code: 'ENOENT' });
  assert.equal(bytes, 0);
});

test('never asks for approval on pre-initialize, malformed or oversized input, and answers one discovery probe', posix, async t => {
  let prompts = 0;
  const { server, connect } = fixture(t, () => { prompts++; return true; });
  await server.start();
  const refusal = line({ jsonrpc: '2.0', id: 2, error: { code: -32601, message: 'Method not found' } });
  for (const [input, reply] of [[line(request('tools/list')), ''], [line(init('Fixture\nClient')), ''], ['x'.repeat(32 * 1024), ''], [line(request('server/discover')), refusal]]) {
    const client = connect(), closed = new Promise(resolve => client.once('close', resolve));
    let got = ''; client.on('data', b => { got += b; if (got === refusal) client.write(input); });
    client.write(input); await closed;
    assert.equal(got, reply);
  }
  assert.equal(prompts, 0);
});

test('the 16th refused call closes the connection with one row saying why; a new connection starts at 0', posix, async t => {
  const model = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ai/classified.model'), 'utf8'));
  const { home, server, connect } = fixture(t, () => true, userData => {
    const audit = createAudit({ userData, salt: Buffer.alloc(32) });
    return createMcpTools({ readModel: () => model, audit: row => audit.append({ v: 1, ts: new Date().toISOString(), app: '1.0.0', event: 'mcp_call', ...row }).ok });
  });
  await server.start();
  const call = name => line({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name } });
  const open = async () => {
    const socket = connect(), input = readline.createInterface({ input: socket })[Symbol.asyncIterator]();
    const next = async () => { const { value, done } = await input.next(); return done ? null : JSON.parse(value); };
    socket.write(line(init())); await next();
    socket.write(line({ jsonrpc: '2.0', method: 'notifications/initialized' }));
    return { socket, next, closed: once(socket, 'close') };
  };
  const rows = () => fs.readFileSync(path.join(home, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  for (let round = 1; round <= 2; round++) {
    const { socket, next, closed } = await open();
    for (let i = 0; i < 15; i++) { socket.write(call('apply')); assert.equal((await next()).error.code, -32602); }
    socket.write(call('list_entities')); assert.ok((await next()).result, '15 refusals still get an answer');
    socket.write(call('apply').repeat(40)); // queued calls behind the 16th add no rows
    await closed;
    assert.equal(rows().length, 17 * round);
    assert.deepEqual(rows().filter(r => r.reason).map(r => r.reason), Array(round).fill('refusal_limit'));
    await new Promise(setImmediate);
  }
});
