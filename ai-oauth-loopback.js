const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
// eslint-disable-next-line no-restricted-syntax -- loopback OAuth callback server, listens only
const { createServer } = require('node:http');

// S7-92 offline scaffold only. A reserved host and no app entry point keep
// DR-25 in force; do not wire up a provider until the callback design is cleared.
const AUTHORIZE = 'https://oauth.invalid/authorize';
const LOOPBACK = '127.0.0.1';
const CALLBACK_TIMEOUT_MS = 120_000;
const TIMED_OUT = 'Sign-in callback timed out.';
const random = bytes => randomBytes(bytes).toString('base64url');

function authorizeOffline({ shell = require('electron').shell, timeoutMs = CALLBACK_TIMEOUT_MS, signal } = {}) {
  const cancelled = 'Sign-in callback cancelled.';
  if (signal?.aborted) return Promise.reject(new Error(cancelled));
  const verifier = random(32);
  const state = random(16);
  const expected = Buffer.from(state);
  const path = `/${random(16)}`;
  const lifetime = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, CALLBACK_TIMEOUT_MS) : CALLBACK_TIMEOUT_MS;
  const deadline = performance.now() + lifetime;
  return new Promise((resolve, reject) => {
    let settled = false;
    let redirectUri;
    const finish = (error, code, response) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      server.close();
      if (response) response.once('close', () => server.closeAllConnections());
      else server.closeAllConnections();
      if (error) reject(new Error(error));
      else resolve({ code, verifier, redirectUri });
    };
    const abort = () => finish(cancelled);
    const server = createServer((req, res) => {
      const reply = (status, text) => res.writeHead(status, {
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', Connection: 'close',
      }).end(text);
      if (settled) return reply(410, 'Sign-in callback closed.');
      if (performance.now() >= deadline) {
        finish(TIMED_OUT, null, res);
        return reply(410, TIMED_OUT);
      }
      if (req.socket.remoteAddress !== LOOPBACK) return reply(403, 'Loopback required.');
      if (req.url.split('?', 1)[0] !== path) return reply(404, 'Not found.');
      if (req.method !== 'GET') return reply(405, 'GET required.');
      const params = new URLSearchParams(req.url.slice(path.length));
      const states = params.getAll('state');
      const received = Buffer.from(states[0] ?? '');
      const validState = states.length === 1 && received.length === expected.length && timingSafeEqual(received, expected);
      const codes = validState ? params.getAll('code') : [];
      const code = !params.has('error') && codes.length === 1 && codes[0];
      finish(code ? null : 'Sign-in callback refused.', code, res);
      reply(code ? 200 : 400, code ? 'You can close this tab.' : 'Sign-in callback refused.');
    });
    const timer = setTimeout(() => finish(TIMED_OUT), lifetime);
    signal?.addEventListener('abort', abort, { once: true });
    server.on('error', () => finish('Could not listen for sign-in callback.'));
    server.listen(0, LOOPBACK, () => {
      if (settled) return;
      if (performance.now() >= deadline) return finish(TIMED_OUT);
      redirectUri = `http://${LOOPBACK}:${server.address().port}${path}`;
      const url = new URL(AUTHORIZE);
      url.search = new URLSearchParams({
        response_type: 'code', client_id: 'offline-public-client', redirect_uri: redirectUri,
        state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
      });
      Promise.resolve().then(() => { if (!settled) return shell.openExternal(url.href); }).catch(() => finish('Could not open system browser.'));
    });
  });
}

module.exports = { authorizeOffline };
