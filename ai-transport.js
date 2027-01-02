'use strict';
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns/promises');
const net = require('node:net');
const { addAbortListener } = require('node:events');
const { TARGETS, selectableModel } = require('./ai-providers');
const { redactQuestion } = require('./ai-redact');
const failure = (kind, msg) => ({ error: { class: kind, msg } });
const tlsFailed = () => failure('tls', 'Provider TLS verification failed');
const CONNECT_MS = 10_000, TOTAL_MS = 120_000, LOCAL_TOTAL_MS = 600_000;
const REQUEST_MAX = 600 * 1024, RESPONSE_MAX = 4 * 1024 * 1024;
const validPort = port => Number.isInteger(port) && port >= 1024 && port <= 65535;
const CATALOG = { __proto__: null, openai: '/v1/models', openrouter: '/api/v1/models/user', local: '/v1/models' };

// Special-use, non-unicast, transition and cloud platform addresses are not hosted destinations.
const blocked = new net.BlockList(), globalV6 = new net.BlockList();
for (const [ip, prefix] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['168.63.129.16', 32], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3]]) blocked.addSubnet(ip, prefix);
for (const [ip, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3ffe::', 16], ['3fff::', 20]])
  blocked.addSubnet(ip, prefix, 'ipv6');
globalV6.addSubnet('2000::', 3, 'ipv6');
function publicAddress(answer) {
  const { address, family } = answer || {};
  if (net.isIP(address) !== family) return false;
  if (family === 4) return !blocked.check(address);
  return family === 6 && !address.includes('%') && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}
// Local OpenAI-compatible SSE. Only a complete stream goes through the normal answer parser.
function localStream(partial) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let tail = '', data = '', content = '', stopped = false, ended = false, next = 0, timer;
  function flush() {
    timer = undefined;
    next = Date.now() + 60;
    partial(content);
  }
  function event(value) {
    if (ended) throw Error();
    if (value === '[DONE]' && stopped) { ended = true; return; }
    const { choices, error } = JSON.parse(value);
    if (error || !Array.isArray(choices)) throw Error();
    if (!choices.length) return; // usage
    const [{ delta, finish_reason: reason, index }] = choices;
    if (stopped || choices.length !== 1 || (index != null && index !== 0) || !delta || delta.refusal || delta.tool_calls || delta.function_call) throw Error();
    if (reason != null && reason !== 'stop') throw Error();
    if (delta.content != null && typeof delta.content !== 'string') throw Error();
    content += delta.content ?? '';
    stopped = reason === 'stop';
  }
  return {
    push(chunk) {
      const lines = (tail + decoder.decode(chunk, { stream: true })).split(/\r?\n/);
      tail = lines.pop();
      if (tail.length > 256 * 1024) throw Error();
      const before = content.length;
      for (const line of lines) {
        if (line.startsWith(':')) continue;
        if (line.startsWith('data:')) data += line.slice(5).trimStart() + '\n';
        else if (!line && data) { event(data.trim()); data = ''; }
        else if (line && !/^(id|event|retry):/.test(line)) throw Error();
      }
      if (content.length > before && !timer) {
        const delay = next - Date.now();
        if (delay <= 0) flush();
        else timer = setTimeout(flush, delay);
      }
    },
    close() { clearTimeout(timer); },
    result() {
      if (decoder.decode() || tail.trim() || data || !ended) throw Error();
      return JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    },
  };
}

async function send(targetId, wireRequest, binding, signal, localConfig, discovery = false, offlineOpenAiCa) {
  // Main supplies the hosted credential binding OR current user options and its listener ports.
  // Never populate localConfig from a model, imported text or send IPC arguments.
  const local = targetId === 'local', protocol = local ? 'HTTP' : 'HTTPS';
  const qaOpenRouter = binding != null && Object.hasOwn(binding, 'qaOpenRouter');
  const refused = () => failure('refused', `${protocol} request refused`);
  const failed = () => failure('server', `${protocol} request failed`);
  const timedOut = () => failure('timeout', `${protocol} request timed out. Preview and send again.`);
  let target, body, headers, path, host, port;
  const routingDiagnostics = targetId === 'openrouter' && !discovery && wireRequest?.routingDiagnostics === true;
  try {
    path = wireRequest?.path; body = wireRequest?.body;
    target = typeof targetId === 'string' && TARGETS[targetId];
    if (!target?.enabled || (signal != null && !(signal instanceof AbortSignal))
      || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || !(discovery ? CATALOG[targetId] === path && body === '' : path === target.path)
      || typeof body !== 'string') return refused();
    if (qaOpenRouter && (binding.qaOpenRouter !== true || targetId !== 'openrouter' || discovery || Object.hasOwn(binding, 'qaPin'))) return refused();
    let auth;
    if (local) {
      const { host: literal, port: selectedPort, listenerPorts } = localConfig || {};
      if (binding != null || (literal !== '127.0.0.1' && literal !== '::1') || !validPort(selectedPort)
        || !Array.isArray(listenerPorts) || listenerPorts.includes(selectedPort)) return refused();
      host = literal; port = selectedPort;
    } else {
      const value = binding?.value;
      if (target.port !== 443 || binding?.provider !== targetId || binding.host !== target.host
        || typeof value !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(value)) return refused();
      host = target.host; port = target.port;
      auth = { authorization: `Bearer ${value}` };
    }
    const bytes = Buffer.byteLength(body);
    if (bytes > REQUEST_MAX) return failure('toolarge', `Request is ${bytes} bytes (${Math.ceil(bytes / 3.5)} tokens [estimated]); limit is 600 KiB`);
    headers = discovery ? { accept: 'application/json', ...auth } : { 'content-type': 'application/json', 'content-length': bytes, ...auth };
    if (routingDiagnostics) headers['X-OpenRouter-Metadata'] = 'enabled';
  } catch { return refused(); }
  return new Promise(resolve => {
    let done = false, req, socket, response, agent, connectTimer, totalTimer, abortListener, stream;
    const finish = result => {
      if (done) return;
      done = true;
      stream?.close();
      clearTimeout(connectTimer); clearTimeout(totalTimer);
      abortListener?.[Symbol.dispose]();
      response?.destroy(); req?.destroy(); socket?.destroy(); agent?.destroy();
      resolve(result);
    };
    const cancel = () => finish(failure('cancelled', `${protocol} request cancelled`));
    const timeout = () => finish(timedOut());
    const start = options => {
      if (done) return;
      req = (local ? http : https).request({ hostname: host, port, method: discovery ? 'GET' : 'POST', path, headers, ...options });
      req.on('error', ({ code }) => {
        if (!local && /^(?:ERR_(?:TLS|SSL)_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_)/.test(code || '')) return finish(tlsFailed());
        if ((offlineOpenAiCa && code === 'ENOENT') || /^(?:ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ENETDOWN)$/.test(code || '')) return finish(failure('offline', 'Provider is unreachable'));
        finish(code === 'ETIMEDOUT' ? timedOut() : failed());
      });
      req.on('socket', connected => {
        socket = connected;
        if (done) return socket.destroy();
        // Neither headers nor body may be flushed until the appropriate connection check passes.
        socket.once(local ? 'connect' : 'secureConnect', () => {
          if (done) return;
          if (local ? socket.remoteAddress !== host : !socket.authorized) return finish(local ? refused() : tlsFailed());
          clearTimeout(connectTimer);
          if (wireRequest.onSent) req.once('finish', wireRequest.onSent);
          req.end(discovery ? undefined : body);
        });
      });
      req.on('response', incoming => {
        response = incoming;
        if (done) return response.destroy();
        const status = response.statusCode;
        response.on('error', () => finish(failed()));
        response.on('aborted', () => finish(failed()));
        if (qaOpenRouter && status !== 200) return finish({ status });
        if (status >= 300 && status < 400) return finish(failure('redirect', `HTTP ${status} redirect refused`));
        const routingFailure = routingDiagnostics && status === 404;
        const result = { status };
        if (local && !discovery && status === 200 && wireRequest.partial &&
          /^text\/event-stream(?:\s*;[^\r\n]*)?$/i.test(response.headers['content-type'] || '')) {
          stream = localStream(text => { try { wireRequest.partial(text); } catch { finish(failed()); } });
        }
        if ((!stream && !/^application\/json(?:\s*;[^\r\n]*)?$/i.test(response.headers['content-type'] || ''))
          || (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) return finish(routingFailure ? result : failed());
        let size = 0; const chunks = [];
        response.on('data', chunk => {
          if (done) return;
          size += chunk.length;
          if (size > (discovery ? (local ? 256 : 2048) * 1024 : RESPONSE_MAX)) return finish(failure('toolarge',
            discovery ? 'Model list too large' : 'Response exceeds 4 MiB. Ask for a shorter answer and send it again.'));
          if (!stream) chunks.push(chunk);
          else try { stream.push(chunk); } catch { finish(failed()); }
        });
        response.on('end', () => {
          if (!stream) return finish({ ...result, bodyText: Buffer.concat(chunks).toString('utf8') });
          try { finish({ status, bodyText: stream.result(), streamBytes: size }); } catch { finish(failed()); }
        });
        response.on('close', () => { if (!done) finish(failed()); });
      });
    };
    try {
      if (signal?.aborted) return cancel();
      if (signal) abortListener = addAbortListener(signal, cancel);
      connectTimer = setTimeout(timeout, CONNECT_MS); totalTimer = setTimeout(timeout, discovery ? 6500 : local ? LOCAL_TOTAL_MS : TOTAL_MS);
      if (local) {
        // A fresh direct connection. Node bypasses lookup for IP literals; fail closed if it ever asks.
        return start({ agent: false, lookup: (_host, _options, cb) => cb(new Error('Loopback DNS disabled')) });
      }
      if (offlineOpenAiCa) {
        // The measured offline worker's private relay. No IP, DNS, proxy or alternate destination.
        agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 });
        return start({ servername: host, agent, socketPath: '../openai.sock', ca: offlineOpenAiCa,
          rejectUnauthorized: true, minVersion: 'TLSv1.2' });
      }
      if (qaOpenRouter) {
        // An absent isolated egress socket never becomes a connection to public DNS or an ordinary route.
        agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 });
        // Only the disconnected worker's measured stage can select this fixture CA and private relay.
        const ca = binding.offlineRouter === true && require('node:fs').existsSync('router.pem')
          ? require('node:fs').readFileSync('router.pem') : undefined;
        if (binding.offlineRouter && !ca?.length) agent.createConnection = () => { throw Error('Offline QA'); };
        return start({ servername: host, agent, ...(ca?.length ? { ca, socketPath: '../router.sock' } : { socketPath: '/run/out/openrouter.sock' }),
          rejectUnauthorized: true, minVersion: 'TLSv1.2' });
      }
      const addresses = Object.hasOwn(binding, 'qaPin')
        ? Promise.resolve([{ address: binding.qaPin, family: net.isIP(binding.qaPin) }])
        : dns.lookup(host, { all: true, order: 'verbatim' });
      addresses.then(answers => {
        if (done) return;
        if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || !answers.length || !answers.every(publicAddress)) return finish(refused());
        const { address, family } = answers[0];
        // Fresh, direct agent; omit proxyEnv. Pin validated addresses without changing the TLS identity.
        agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 });
        start({ servername: host, agent, rejectUnauthorized: true, minVersion: 'TLSv1.2', autoSelectFamily: true,
          ...(Object.hasOwn(binding, 'qaPin') && { socketPath: '/run/out/egress.sock' }),
          lookup: (_host, options, cb) => options.all ? cb(null, answers) : cb(null, address, family),
        });
      }, () => finish(failure('dns', 'Provider DNS lookup failed'))).catch(() => finish(failed()));
    } catch { finish(failed()); }
  });
}
async function localModels(config, signal) {
  const result = await send('local', { path: '/v1/models', body: '' }, undefined, signal, config, true);
  if (result.status !== 200) return { error: 'Could not read models from the configured local server.' };
  try {
    const { data } = JSON.parse(result.bodyText);
    if (!Array.isArray(data)) throw new Error();
    return { models: [...new Set(data.map(row => row?.id).filter(selectableModel))].slice(0, 100) };
  } catch { return { error: 'The local server did not return an OpenAI-compatible model list.' }; }
}
async function testLocalModel(config, model, signal) {
  const body = JSON.stringify({ model, messages: [{ role: 'user', content: 'Reply OK.' }], max_tokens: 16, stream: false });
  const reply = await send('local', { path: TARGETS.local.path, body }, undefined, signal, config);
  try {
    const message = JSON.parse(reply.bodyText).choices?.[0]?.message;
    // A reasoning model can spend the entire short probe budget before emitting visible content.
    return reply.status === 200 && [message?.content, message?.reasoning_content].some(text => typeof text === 'string' && !!text.trim());
  } catch { return false; }
}

async function hostedModels(provider, binding, signal) {
  if (provider === 'local' || !CATALOG[provider]) return { error: 'refused' };
  const reply = await send(provider, { path: CATALOG[provider], body: '' }, binding, signal, undefined, true);
  if (reply.error) return { error: reply.error.class };
  if (reply.status === 401 || reply.status === 403) return { error: 'auth' };
  if (reply.status !== 200) return { error: 'server' };
  try {
    const data = JSON.parse(reply.bodyText), rows = data.data ?? data.models, result = new Map();
    if (!Array.isArray(rows) || rows.length > 2048) return { error: 'server' };
    // shortcut: one bounded catalog page, add cursor support when a supported provider outgrows it.
    for (const m of rows) {
      const id = m?.id;
      if (!selectableModel(id) || id.includes(binding.value) || (provider !== 'openrouter' && id.includes('/'))) continue;
      if (provider === 'openai' && (!/^(?:gpt-(?:4o|[345])|o[134])(?:\b|_)/.test(id) || /(?:audio|realtime|transcribe|tts|image|search|instruct|sora|deep-research|codex|moderation|embedding|-pro(?:-|$))/i.test(id))) continue;
      if (provider === 'openrouter' && (!Array.isArray(m.architecture?.input_modalities) || !m.architecture.input_modalities.includes('text') ||
          !Array.isArray(m.architecture.output_modalities) || !m.architecture.output_modalities.includes('text'))) continue;
      const name = provider === 'openrouter' ? m.name : m.display_name ?? m.displayName;
      const canonical = provider === 'openrouter' && selectableModel(m.canonical_slug) && !m.canonical_slug.includes(binding.value) ? m.canonical_slug : undefined;
      result.set(id, { id, name: typeof name === 'string' && /^[^\p{C}]{1,100}$/u.test(name) && !name.includes(binding.value) && redactQuestion(name) === name ? name : id,
        ...(canonical && canonical !== id && { canonical }) });
    }
    return { models: [...result.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) };
  } catch { return { error: 'server' }; }
}

// Single-install profile client. The app may only reach the host broker's fixed Unix socket: one request per connection,
// explicit operations, a provider ID and (for send) the wire path and body. On catalog/send the legacy
// `key` field carries the opaque broker binding, not the stored secret. The file argument is for synthetic fixtures.
const BROKER_SOCKET = '/run/adl/host', BROKER_REPLY_MAX = RESPONSE_MAX * 6 + 64 * 1024; // JSON envelope may escape each byte
const profileAvailable = () => require('node:fs').existsSync(BROKER_SOCKET);
const profileCatalog = file => async (provider, binding, signal) => {
  const reply = await brokerCall({ op: 'catalog', provider, key: binding.value }, signal, file);
  return reply.result ?? { error: reply.error === 'unreachable' ? 'offline' : 'server' };
};
function brokerCall(request, signal, file = BROKER_SOCKET, onSent) {
  return new Promise(resolve => {
    let done = false, cancelled = false, size = 0, abortListener;
    const chunks = [], socket = net.createConnection({ path: file });
    const finish = reply => {
      if (done) return;
      done = true; clearTimeout(timer); abortListener?.[Symbol.dispose](); socket.destroy();
      resolve(cancelled ? { error: 'cancelled' } : reply);
    };
    let timer = setTimeout(() => finish({ error: 'timeout' }), request?.op === 'send' ? TOTAL_MS + 10_000 : 15_000);
    if (signal) abortListener = addAbortListener(signal, () => {
      cancelled = true;
      if (request?.op !== 'send' || socket.connecting) return finish();
      // Half-close stops the broker, but a write receipt already on its way must still be read.
      clearTimeout(timer); timer = setTimeout(finish, 1000);
      socket.end();
    });
    socket.on('error', () => finish({ error: 'unreachable' }));
    socket.on('close', () => finish({ error: 'failed' }));
    socket.on('data', chunk => {
      size += chunk.length; chunks.push(chunk);
      if (size > BROKER_REPLY_MAX) return finish({ error: 'toolarge' });
      if (!chunk.includes(10)) return;
      // The write receipt and final reply can share a chunk or arrive in fragments.
      let bytes = Buffer.concat(chunks);
      chunks.length = 0;
      const receipt = '{"sent":true}\n';
      if (request?.op === 'send' && bytes.toString('utf8', 0, receipt.length) === receipt) {
        onSent?.(); onSent = undefined;
        bytes = bytes.subarray(receipt.length);
        if (!bytes.includes(10)) { chunks.push(bytes); return; }
      }
      try { finish(JSON.parse(bytes.toString('utf8'))); } catch { finish({ error: 'failed' }); }
    });
    socket.on('connect', () => socket.write(`${JSON.stringify(request)}\n`));
  });
}
const BROKER_FAILURE = { unreachable: ['offline', 'Provider is unreachable'], cancelled: ['cancelled', 'HTTPS request cancelled'], timeout: ['timeout', 'HTTPS request timed out. Preview and send again.'] };
// A hosted send goes to the broker (which holds the key and the real transport); local keeps the normal transport.
const profileSend = (file) => async (targetId, wireRequest, binding, signal, localConfig, discovery) => {
  if (targetId === 'local') return send(targetId, wireRequest, binding, signal, localConfig, discovery);
  const reply = await brokerCall({ op: 'send', provider: targetId, key: binding?.value, path: wireRequest?.path, body: wireRequest?.body }, signal, file, wireRequest?.onSent);
  const [kind, msg] = BROKER_FAILURE[reply.error] || ['server', 'HTTPS request failed'];
  return reply.result ?? failure(kind, msg);
};
// Credential slots ('ai:<provider>') as the hooks ai-credentials expects; reads return opaque bindings.
const profileKeys = file => {
  const ask = (op, slot, key) => brokerCall({ op, provider: slot.slice(3), ...(key && { key }) }, undefined, file);
  return {
    keyring: async () => (await brokerCall({ op: 'available' }, undefined, file)).available === true,
    getSecret: async slot => {
      const { value } = await ask('get', slot);
      if (value !== null && typeof value !== 'string') throw Error('Could not read secure storage');
      return value;
    },
    setSecret: async (slot, key) => { const r = await ask('set', slot, key); return r.ok === true ? { ok: true } : { error: 'failed' }; },
    revokeSecret: async slot => { const r = await ask('clear', slot); return r.ok === true ? { ok: true } : { error: 'failed' }; },
  };
};
function sendOfflineOpenAi(request, binding, signal, ca) {
  if (!ca?.length || process.platform !== 'linux') return Promise.resolve(failure('offline', 'Private OpenAI relay is unavailable'));
  return send('openai', request, binding, signal, undefined, false, ca);
}

module.exports = { send, sendOfflineOpenAi, localModels, hostedModels, testLocalModel, brokerCall, profileAvailable, profileSend, profileKeys, profileCatalog };
