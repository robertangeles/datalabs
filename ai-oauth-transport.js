// eslint-disable-next-line no-restricted-syntax -- fixed-destination OAuth token transport
const https = require('node:https');

// No DNS, proxy, or provider wiring: this scaffold can only reach a local
// HTTPS fake. SNI and certificate verification still bind it to oauth.invalid.
const HOST = 'oauth.invalid';
function createOfflinePost({ port, ca, tokenUrl, revokeUrl, timeoutMs = 2000 }) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid offline OAuth port.');
  const origin = new URL(`https://${HOST}:${port}`).origin;
  const limit = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? Math.min(timeoutMs, 2000) : 2000;
  return async (endpoint, fields, signal) => {
    const failed = () => new Error('OAuth request failed.');
    if (endpoint !== 'revoke' && endpoint !== 'token') throw failed();
    if (endpoint === 'revoke' && revokeUrl === null) return;
    const expected = `${origin}/${endpoint}`;
    const url = (endpoint === 'token' ? tokenUrl : revokeUrl) ?? expected;
    if (url !== expected || process.env.NODE_TLS_REJECT_UNAUTHORIZED === '0') throw failed();
    try {
      const body = new URLSearchParams(fields).toString();
      const deadline = AbortSignal.timeout(limit);
      return await new Promise((resolve, reject) => {
        const req = https.request({ hostname: '127.0.0.1', port, servername: HOST, path: `/${endpoint}`,
          method: 'POST', ca, agent: false, minVersion: 'TLSv1.2', rejectUnauthorized: true,
          signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
          headers: { Host: new URL(origin).host, 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
        }, res => {
          res.on('error', reject);
          if (res.statusCode < 200 || res.statusCode >= 300) { reject(failed()); res.destroy(); return; }
          if (endpoint === 'revoke') { resolve(); res.destroy(); return; }
          const chunks = [];
          let bytes = 0;
          res.on('data', chunk => {
            bytes += chunk.length;
            if (bytes > 65536) { reject(failed()); res.destroy(); }
            else chunks.push(chunk);
          });
          res.on('end', () => {
            try {
              const { access_token, refresh_token, expires_in } = JSON.parse(Buffer.concat(chunks).toString());
              resolve({ access_token, refresh_token, expires_in });
            } catch { reject(failed()); }
          });
        });
        req.on('error', reject);
        req.end(body);
      });
    } catch { throw failed(); }
  };
}

module.exports = { createOfflinePost };
