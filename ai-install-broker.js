'use strict';
// Host side of the single-install profile: node ai-install-broker.js SOCKET. It serves a private Unix socket (never TCP) and
// relays only fixed operations: app-owned keyring slots and generation sends through the normal
// ai-transport send (fixed host and path, public DNS pinning, TLS, no redirects, size and time bounds).
// One request per connection. A send may emit a write receipt before the final JSON reply. Never log keys.
const net = require('node:net');
const { performance } = require('node:perf_hooks');
const { execFile } = require('node:child_process');
const { send, hostedModels, brokerCall } = require('./ai-transport.js');
const { TARGETS } = require('./ai-providers.js');
const { checkRequestBody, OPENAI_PROPOSAL_FORMAT, DEEPSEEK_MODEL } = require('./ai-payload.js');
const { redact } = require('./ai-redact.js');

const APP = 'archos-datalabs-single-install';
const SECRET_TOOL = '/usr/bin/secret-tool', MAX_REQUEST = 2 * 1024 * 1024, TOOL_MS = 5000;
const FIELDS = { available: [], get: ['provider'], set: ['provider', 'key'], clear: ['provider'], send: ['provider', 'key', 'path', 'body'], catalog: ['provider', 'key'] };
const FAIL = { error: 'failed' };
const REFUSED = { result: { error: { class: 'refused', msg: 'HTTPS request refused' } } };
const QA_CONSENT_MS = 30_000;
// OpenRouter's catalog identifies these two slugs as the same 1214 checkpoint.
const DEEPSEEK_CANONICAL = 'deepseek/deepseek-v4.1-flash-20261214';

// secret-tool, fixed binary, argument list only; the key travels on stdin and never in argv.
const runTool = (args, input, signal) => new Promise(resolve => {
  const child = execFile(SECRET_TOOL, args, { signal, timeout: TOOL_MS, killSignal: 'SIGKILL', maxBuffer: 4096, encoding: 'utf8' },
    (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr }));
  child.stdin.on('error', () => {});
  child.stdin.end(input);
});

// A request is exactly { op, ...FIELDS[op] } with the right types, or nothing happens.
function parse(line, openRouter, scope) {
  let q;
  try { q = JSON.parse(line); } catch { return null; }
  if (!q || Object.getPrototypeOf(q) !== Object.prototype || typeof q.op !== 'string' || !Object.hasOwn(FIELDS, q.op)) return null;
  if (scope) {
    if (q.scope !== scope) return null;
    delete q.scope;
  }
  const keys = Object.keys(q);
  if (keys.length !== FIELDS[q.op].length + 1 || !FIELDS[q.op].every(k => typeof q[k] === 'string' && Object.hasOwn(q, k))) return null;
  if ('provider' in q && q.provider !== 'openai' && !(openRouter && q.provider === 'openrouter')) return null;
  if ('key' in q && !/^[\x21-\x7e]{8,512}$/.test(q.key)) return null;
  return q;
}

function validCompletion(body, exactModel, allowResponseFormat = !exactModel) {
  const { model, stream, messages, response_format } = JSON.parse(checkRequestBody(body, new Set()).payload);
  if ((exactModel && model !== exactModel) || (!allowResponseFormat && response_format !== undefined)) return false;
  if (!require('./ai-providers').selectableModel(model) || stream !== false || !Array.isArray(messages) ||
      messages.length < 2 || messages.length % 2 || !messages.every(({ role, content }, i) =>
        role === (i === 0 ? 'system' : i % 2 ? 'user' : 'assistant') && typeof content === 'string' && content.length)) return false;
  return body === JSON.stringify({ model, stream, messages: messages.map(({ role, content }) => ({ role, content })),
    response_format: response_format === undefined ? undefined : OPENAI_PROPOSAL_FORMAT });
}

// Screen both wire bytes and decoded strings (including a JSON proposal inside reply text).
function safeJson(text, value, suffix) {
  const safe = field => redact(field, value) === field && (!suffix || !field.includes(suffix));
  const unsafe = field => !safe(field) || (field.includes('\\') && !safe(field.replace(/\\(?:u([\da-f]{4})|([/"\\]))/gi,
    (_, hex, char) => hex ? String.fromCharCode(parseInt(hex, 16)) : char)));
  if (unsafe(text)) return false;
  try {
    JSON.parse(text, (key, field) => {
      if (unsafe(key) || (typeof field === 'string' && unsafe(field))) throw Error('Unsafe JSON');
      return field;
    });
    return true;
  } catch { return false; }
}

function openRouterReply(bodyText, value, model, canonical) {
  if (typeof bodyText !== 'string' || !safeJson(bodyText, value)) return;
  const reply = JSON.parse(bodyText);
  // OpenRouter can report generation errors with HTTP 200; withhold details and partial output.
  if (!reply || typeof reply !== 'object' || Array.isArray(reply) || reply.error != null ||
    (Array.isArray(reply.choices) && reply.choices.some(choice => choice?.error != null || choice?.finish_reason === 'error'))) return;
  const alias = model === DEEPSEEK_MODEL ? DEEPSEEK_CANONICAL : model === DEEPSEEK_CANONICAL ? DEEPSEEK_MODEL : canonical;
  if (Object.hasOwn(reply, 'model') && reply.model !== model && reply.model !== alias) return;
  if (!Object.hasOwn(reply, 'openrouter_metadata')) return bodyText;
  delete reply.openrouter_metadata;
  return JSON.stringify(reply);
}

function routing404(metadata, model) {
  const available = metadata?.endpoints?.available;
  if (metadata?.requested !== model || !Array.isArray(available) ||
      !available.every(endpoint => endpoint?.selected === false)) return;
  const { attempt, attempts } = metadata;
  if (attempts === undefined || (Array.isArray(attempts) && attempts.length === 0)) {
    if (attempt === 0) return 'OpenRouter reported no provider attempts.';
    // The counter alone isn't proof: a pre-provider guardrail can increment it.
    if (attempt === 1) return 'OpenRouter reported one routing attempt but did not confirm that it contacted a provider.';
  }
  if (attempt === 1 && Array.isArray(attempts) && attempts.length === 1) {
    const tried = attempts[0];
    if (typeof tried?.provider === 'string' && tried.provider.trim() && tried.model === model &&
        Number.isInteger(tried.status) && tried.status >= 400 && tried.status < 600) {
      return 'OpenRouter reported one provider attempt that did not return an answer.';
    }
  }
}

function openRouter404({ bodyText }, model) {
  let envelope;
  if (typeof bodyText === 'string' && Buffer.byteLength(bodyText) <= 64 * 1024) {
    try { envelope = JSON.parse(bodyText); } catch { /* Unknown response shape. */ }
  }
  const error = envelope?.error;
  // Keep only fixed categories from known messages; never relay their dynamic fields.
  let reason, routing;
  if (error?.code === 404) {
    switch (error.message) {
      case 'No endpoints available matching your guardrail restrictions and data policy. Configure: https://openrouter.ai/settings/privacy':
      case 'No endpoints found matching your data policy (Zero data retention). Configure: https://openrouter.ai/settings/privacy':
        reason = 'OpenRouter found no route that meets the current access and privacy rules. Ask your OpenRouter administrator to check which routes are allowed.';
        break;
      case `No endpoints found for ${model}`:
      case `No endpoints found for ${model}.`:
        reason = 'OpenRouter found no available endpoint for this request. Check whether this model is currently available on OpenRouter.';
        break;
      default:
        // OpenRouter documents this template in its Router Metadata 404 example.
        if (typeof error.message === 'string' && /^No allowed providers are available for the selected model\.(?:$| Providers serving )/.test(error.message)) {
          reason = 'OpenRouter found no allowed provider for this model. Ask your OpenRouter administrator to check which routes are allowed.';
        }
    }
    routing = routing404(envelope.openrouter_metadata, model);
  }
  const message = reason ? [routing, reason].filter(Boolean).join(' ') :
    `${routing ?? 'OpenRouter returned an error without a recognised reason.'} Ask your OpenRouter administrator to check the failed request.`;
  return JSON.stringify({ error: { message } });
}

function createBroker({ run = runTool, send: sendRequest = send, catalog = hostedModels, readMs = 10_000, maxConnections = 4, openRouter = false,
  qaPin, qaSocket, approve, qaOpenRouter, qaOpenRouterSocket, offlineRouter = false } = {}) {
  // Constructor-only bindings; the CLI never selects this route or supplies a downstream.
  const routerQA = qaOpenRouter !== undefined || qaOpenRouterSocket !== undefined;
  if (routerQA && (qaPin !== undefined || qaSocket !== undefined || (qaOpenRouter !== undefined && qaOpenRouterSocket !== undefined))) {
    throw Error('Conflicting isolated broker bindings');
  }
  const qa = routerQA || qaPin !== undefined || qaSocket !== undefined;
  const qaProvider = routerQA ? 'openrouter' : 'openai', scope = `qa-${qaProvider}`;
  const relay = routerQA ? qaOpenRouterSocket : qaSocket;
  const { lookup: routerLookup, approve: routerApprove } = qaOpenRouter ?? {};
  const routerBound = qaOpenRouter && Object.keys(qaOpenRouter).length === 2 &&
    ['lookup', 'approve'].every(k => Object.hasOwn(qaOpenRouter, k) && typeof qaOpenRouter[k] === 'function');
  const crypto = require('node:crypto');
  const session = crypto.randomBytes(32);
  // Ordinary app clients get only a broker-session, provider-bound fingerprint, never the key.
  const fingerprint = (provider, value) => value === null ? null :
    typeof value === 'string' && /^[\x21-\x7e]{8,512}$/.test(value)
      ? crypto.createHmac('sha256', session).update(provider).update('\0').update(value).digest('hex') : undefined;
  const attr = provider => ['app', APP, 'provider', provider];
  // Exit 1 with no stderr is "no such item"; anything else (no D-Bus, locked, timeout) is a keyring failure.
  const miss = r => r.code === 1 && !r.stderr;
  const lookup = async (provider, signal) => {
    const r = await run(['lookup', ...attr(provider)], undefined, signal);
    return r.code === 0 && r.stdout ? r.stdout : miss(r) ? null : undefined;
  };
  let routerCatalog;
  const handlers = {
    async available(_q, signal) { const r = await run(['lookup', ...attr('openai')], undefined, signal); return { available: r.code === 0 || miss(r) }; },
    async get({ provider }, signal) {
      const value = fingerprint(provider, await lookup(provider, signal));
      return value === undefined ? FAIL : { value };
    },
    async set({ provider, key }, signal) { return (await run(['store', '--label=Archos DataLabs AI key', ...attr(provider)], key, signal)).code === 0 ? { ok: true } : FAIL; },
    async clear({ provider }, signal) { const r = await run(['clear', ...attr(provider)], undefined, signal); return r.code === 0 || miss(r) ? { ok: true } : FAIL; },
    async catalog({ provider, key }, signal) {
      const value = await lookup(provider, signal);
      if (fingerprint(provider, value) !== key) return { result: { error: 'changed' } };
      const result = await catalog(provider, { provider, host: TARGETS[provider].host, value }, signal);
      if (!safeJson(JSON.stringify(result), value)) return FAIL;
      if (provider === 'openrouter' && Array.isArray(result.models)) {
        routerCatalog = { key, aliases: new Map(result.models.map(({ id, canonical }) => [id, canonical])) };
      }
      return { result };
    },
    async send({ provider, key, path, body }, signal, onSent) {
      if (path !== TARGETS[provider].path) return REFUSED;
      const value = await lookup(provider, signal);
      if (value === undefined) return FAIL;
      if (signal.aborted || fingerprint(provider, value) !== key || !safeJson(body, value)) return REFUSED;
      const openRouter = provider === 'openrouter';
      if (openRouter && !validCompletion(body, undefined, false)) return REFUSED;
      const model = openRouter ? JSON.parse(body).model : undefined;
      const canonical = routerCatalog?.key === key ? routerCatalog.aliases.get(model) : undefined;
      const diagnostics = model === DEEPSEEK_MODEL;
      const result = await sendRequest(provider, { path, body, onSent, ...(diagnostics && { routingDiagnostics: true }) },
        { provider, host: TARGETS[provider].host, value }, signal);
      const { status, bodyText } = result;
      const httpFailure = Number.isInteger(status) && status >= 400 && status <= 599;
      if (diagnostics && httpFailure) return { result: { status, bodyText: status === 404 ? openRouter404(result, DEEPSEEK_MODEL) : '' } };
      if (openRouter && status !== undefined && !httpFailure) {
        const reply = status === 200 && openRouterReply(bodyText, value, model, canonical);
        return reply ? { result: { status, bodyText: reply } } : FAIL;
      }
      if ((bodyText === undefined || safeJson(bodyText, value, httpFailure ? value.slice(-4) : undefined)) &&
          safeJson(JSON.stringify(result), value)) return { result };
      // Keep HTTP failure classification, but never return its unsafe detail.
      return httpFailure ? { result: { status, bodyText: '' } } : FAIL;
    },
  };

  // Only an opaque, per-process handle crosses into QA. Recheck the slot on each use.
  async function isolated(q, signal, onSent, previewOnly = false) {
    if (!['available', 'get', 'catalog', 'send'].includes(q.op) ||
        (q.provider !== undefined && q.provider !== qaProvider) ||
        (q.op === 'send' && (q.path !== TARGETS[qaProvider].path || !q.body))) return { error: 'invalid' };
    if (relay !== undefined) return brokerCall({ ...q, scope }, signal, relay, onSent);
    if (routerQA) {
      if (!routerBound || signal.aborted) return FAIL;
      const value = await routerLookup(signal), handle = fingerprint(qaProvider, value);
      if (q.op === 'available') return { available: handle !== undefined };
      if (q.op === 'get') return handle === undefined ? FAIL : { value: handle };
      if (!handle || q.key !== handle || signal.aborted) return FAIL;
      const body = q.op === 'send' ? q.body : undefined;
      if (body !== undefined && (!validCompletion(body, DEEPSEEK_MODEL) || !safeJson(body, value))) return FAIL;
      // A permit belongs to this invocation only.
      const request = Object.freeze({ op: q.op, provider: qaProvider, model: DEEPSEEK_MODEL,
        path: q.path, body, preview: q.body, slot: handle });
      if (offlineRouter && previewOnly) return request;
      const permit = Symbol(), expires = performance.now() + QA_CONSENT_MS;
      if (await routerApprove(request, permit, signal) !== permit || signal.aborted ||
          await routerLookup(signal) !== value || signal.aborted) return FAIL;
      if (performance.now() >= expires) return FAIL;
      if (q.op === 'catalog') return { result: { models: [{ id: DEEPSEEK_MODEL, name: DEEPSEEK_MODEL }] } };
      const result = await send(qaProvider, { path: q.path, body, onSent },
        { provider: qaProvider, host: TARGETS[qaProvider].host, value, qaOpenRouter: true, offlineRouter }, signal);
      if (result.status !== 200) return Number.isInteger(result.status) ? { result: { status: result.status } } : FAIL;
      const reply = openRouterReply(result.bodyText, value, DEEPSEEK_MODEL);
      return reply ? { result: { status: result.status, bodyText: reply } } : FAIL;
    }
    const value = await lookup('openai', signal);
    if (q.op === 'available') return { available: value !== undefined };
    if (value === null && q.op === 'get') return { value: null };
    if (!value || !/^[\x21-\x7e]{8,512}$/.test(value)) return FAIL;
    const handle = crypto.createHmac('sha256', session).update(value).digest('hex');
    if (q.op === 'get') return { value: handle };
    if (q.key !== handle) return FAIL;
    if (signal.aborted || (q.op === 'send' && !validCompletion(q.body)) ||
        await approve?.(q.op, q.body, signal) !== true || signal.aborted ||
        await lookup('openai', signal) !== value || signal.aborted) return FAIL;
    const binding = { provider: 'openai', host: TARGETS.openai.host, value, qaPin };
    const result = q.op === 'catalog' ? await catalog('openai', binding, signal)
      : await sendRequest('openai', { path: q.path, body: q.body, onSent }, binding, signal);
    // QA cannot redact with the real key. Reject malformed JSON and raw or escaped echoes here.
    if (result.bodyText !== undefined) {
      JSON.parse(result.bodyText, (k, v) => {
        if (k.includes(value) || (typeof v === 'string' && v.includes(value))) throw Error('Unsafe reply');
        return v;
      });
    }
    return JSON.stringify(result).includes(value) ? FAIL : { result };
  }

  if (offlineRouter && routerBound) return { isolated, preview: (q, signal) => isolated(q, signal, undefined, true) };
  const sockets = new Set();
  const server = net.createServer(socket => {
    if (sockets.size >= maxConnections) return socket.destroy();
    sockets.add(socket);
    const abort = new AbortController(), chunks = [];
    let size = 0, started = false, timer = setTimeout(() => socket.destroy(), readMs);
    socket.on('error', () => {});
    if (qa) socket.on('end', () => abort.abort());
    socket.on('close', () => { sockets.delete(socket); clearTimeout(timer); abort.abort(); });
    socket.on('data', chunk => {
      if (started) return socket.destroy();
      size += chunk.length; chunks.push(chunk);
      if (size > MAX_REQUEST) return socket.destroy();
      const end = chunk.indexOf(10);
      if (end < 0) return;
      started = true; clearTimeout(timer);
      const q = end === chunk.length - 1 && parse(Buffer.concat(chunks, size - 1).toString('utf8'), routerQA || (!qa && openRouter),
        qaPin !== undefined || qaOpenRouter !== undefined ? scope : undefined);
      chunks.length = 0;
      if (!q) return socket.end(`${JSON.stringify({ error: 'invalid' })}\n`);
      timer = setTimeout(() => socket.destroy(), q.op === 'send' ? 130_000 : 15_000);
      const onSent = () => { if (socket.writable) socket.write('{"sent":true}\n'); };
      const handle = qa ? isolated : handlers[q.op];
      handle(q, abort.signal, onSent).catch(() => FAIL).then(reply => { if (!socket.destroyed) socket.end(`${JSON.stringify(reply)}\n`); });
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

if (require.main === module && process.send && process.argv.length === 2) {
  if (!process.permission || process.permission.has('fs.write') || process.permission.has('child')) process.exit(2);
  process.on('disconnect', () => process.exit(1));
  const timeout = setTimeout(() => process.exit(2), 2000);
  process.once('message', config => {
    clearTimeout(timeout);
    try { require('./build/qa-openrouter').start(config, createBroker); } catch { process.exit(2); }
  });
} else if (require.main === module) {
  process.umask(0o077);
  const file = process.argv[2];
  if (process.argv.length !== 3 || typeof file !== 'string' || !file.startsWith('/')) process.exit(2);
  const socket = '/review/openai.sock';
  const options = __dirname.startsWith('/stage/versions/') && require('node:fs').existsSync(socket)
    ? { qaSocket: socket } : { openRouter: process.env.ARCHOS_AI_SINGLE_OPENROUTER === '1' };
  createBroker(options).serve(file).catch(() => process.exit(1));
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
}
// Private IPC to the app's own isolated child only. No caller-supplied attributes or verbs.
function bindOpenAI(child, run) {
  if (typeof run !== 'function') throw Error('Missing app slot');
  child.on('message', async op => {
    if (op !== 'lookup') return child.kill();
    let r;
    try { r = await run(['lookup', 'app', APP, 'provider', 'openai']); }
    catch { return child.kill(); }
    if (child.connected) child.send(r?.code === 0 && typeof r.stdout === 'string' && /^[\x21-\x7e]{8,512}$/.test(r.stdout)
      ? { code: 0, stdout: r.stdout } : { code: 2 });
  });
}
module.exports = { createBroker, bindOpenAI };
