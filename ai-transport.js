'use strict';
const https = require('node:https');
const dns = require('node:dns/promises');
const net = require('node:net');
const { addAbortListener } = require('node:events');
const { TARGETS } = require('./ai-providers');
const failure = (kind, msg) => ({ error: { class: kind, msg } });
const refused = () => failure('refused', 'HTTPS request refused');
const failed = () => failure('server', 'HTTPS request failed');
const tlsFailed = () => failure('tls', 'Provider TLS verification failed');
const CONNECT_MS = 10_000, TOTAL_MS = 120_000, REQUEST_MAX = 600 * 1024, RESPONSE_MAX = 4 * 1024 * 1024;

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
function requestError({ code } = {}) {
  if (/^(?:ERR_(?:TLS|SSL)_|CERT_|DEPTH_ZERO_|SELF_SIGNED_|UNABLE_TO_VERIFY_|UNABLE_TO_GET_)/.test(code || '')) return tlsFailed();
  if (/^(?:ECONNREFUSED|ENETUNREACH|EHOSTUNREACH|ENETDOWN)$/.test(code || '')) return failure('offline', 'Provider is unreachable');
  return code === 'ETIMEDOUT' ? failure('timeout', 'HTTPS request timed out') : failed();
}
function validPath(target, path) {
  if (typeof path !== 'string') return false;
  if (target.wire !== 'gemini') return path === target.path;
  const match = /^\/v1beta\/models\/([^/]+):generateContent$/.exec(path);
  if (!match) return false;
  try {
    const model = decodeURIComponent(match[1]);
    return /^[\w.:-]{1,100}$/.test(model) && model !== '.' && !model.includes('..') && encodeURIComponent(model) === match[1];
  } catch { return false; }
}

async function send(targetId, wireRequest, binding, signal) {
  // Main must supply a binding from the provider's own credential slot, never from IPC data.
  let target, body, headers, path;
  try {
    path = wireRequest?.path; body = wireRequest?.body;
    target = typeof targetId === 'string' && TARGETS[targetId];
    const value = binding?.value;
    // Meta's destination is not independently verified for credentialed traffic.
    if (targetId === 'meta' || !target?.enabled || target.port !== 443 || binding?.provider !== targetId || binding.host !== target.host
      || typeof value !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(value) || (signal != null && !(signal instanceof AbortSignal))
      || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || !validPath(target, path)
      || typeof body !== 'string') return refused();
    const bytes = Buffer.byteLength(body);
    if (bytes > REQUEST_MAX) return failure('toolarge', `Request is ${bytes} bytes (${Math.ceil(bytes / 3.5)} tokens [estimated]); limit is 600 KiB`);
    headers = { 'content-type': 'application/json', 'content-length': bytes,
      ...(target.auth === 'bearer' ? { authorization: `Bearer ${value}` } : { 'x-goog-api-key': value }),
      ...(target.wire === 'anthropic' ? { 'anthropic-version': '2026-10-21' } : {}) };
  } catch { return refused(); }
  return new Promise(resolve => {
    let done = false, req, socket, response, agent, connectTimer, totalTimer, abortListener;
    const finish = result => {
      if (done) return;
      done = true;
      clearTimeout(connectTimer); clearTimeout(totalTimer);
      abortListener?.[Symbol.dispose]();
      response?.destroy(); req?.destroy(); socket?.destroy(); agent?.destroy();
      resolve(result);
    };
    const cancel = () => finish(failure('cancelled', 'HTTPS request cancelled'));
    const timeout = () => finish(failure('timeout', 'HTTPS request timed out'));
    try {
      if (signal?.aborted) return cancel();
      if (signal) abortListener = addAbortListener(signal, cancel);
      connectTimer = setTimeout(timeout, CONNECT_MS); totalTimer = setTimeout(timeout, TOTAL_MS);
      dns.lookup(target.host, { all: true, order: 'verbatim' }).then(answers => {
        if (done) return;
        if (process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0' || !answers.length || !answers.every(publicAddress)) return finish(refused());
        const { address, family } = answers[0];
        // Fresh, direct agent; omit proxyEnv. Pin validated addresses without changing the TLS identity.
        agent = new https.Agent({ keepAlive: false, maxCachedSessions: 0 });
        req = https.request({ hostname: target.host, servername: target.host, port: 443, method: 'POST',
          path, headers, agent, rejectUnauthorized: true, minVersion: 'TLSv1.2', autoSelectFamily: true,
          lookup: (_host, options, cb) => options.all ? cb(null, answers) : cb(null, address, family),
        });
        req.on('error', error => finish(requestError(error)));
        req.on('socket', connected => {
          socket = connected;
          if (done) return socket.destroy();
          socket.once('secureConnect', () => {
            if (done) return;
            if (!socket.authorized) return finish(tlsFailed());
            clearTimeout(connectTimer);
            req.end(body);
          });
        });
        req.on('response', incoming => {
          response = incoming;
          if (done) return response.destroy();
          const status = response.statusCode;
          response.on('error', () => finish(failed()));
          response.on('aborted', () => finish(failed()));
          if (status >= 300 && status < 400) return finish(failure('redirect', `HTTP ${status} redirect refused`));
          if (!/^application\/json(?:\s*;[^\r\n]*)?$/i.test(response.headers['content-type'] || '')
            || (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity')) return finish(failed());
          let size = 0; const chunks = [];
          response.on('data', chunk => {
            if (done) return;
            size += chunk.length;
            if (size > RESPONSE_MAX) return finish(failure('toolarge', 'Response exceeds 4 MiB'));
            chunks.push(chunk);
          });
          response.on('end', () => finish({ status, bodyText: Buffer.concat(chunks).toString('utf8') }));
          response.on('close', () => { if (!done) finish(failed()); });
        });
      }, () => finish(failure('dns', 'Provider DNS lookup failed'))).catch(() => finish(failed()));
    } catch { finish(failed()); }
  });
}
module.exports = { send };
