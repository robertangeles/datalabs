'use strict';
const https = require('node:https');
const { BlockList, isIP } = require('node:net');
const fs = require('node:fs');
const HOST = 'api.openai.com';
const blocked = new BlockList();
for (const cidr of ['0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '168.63.129.16/32',
  '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3ffe::/16', '3fff::/20']) {
  const [addr, bits] = cidr.split('/');
  blocked.addSubnet(addr, Number(bits), isIP(addr) === 6 ? 'ipv6' : 'ipv4');
}
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
function publicPin(ip) {
  return isIP(ip) === 4 && !blocked.check(ip) || isIP(ip) === 6 && !ip.includes('%') &&
    globalV6.check(ip, 'ipv6') && !blocked.check(ip, 'ipv6');
}

function gateway(identity, upstream) {
  const server = https.createServer({ ...identity, minVersion: 'TLSv1.2', headersTimeout: 5000, requestTimeout: 10000 }, async (req, res) => {
    const post = req.method === 'POST' && req.url === '/v1/chat/completions';
    const len = Number(req.headers['content-length'] ?? 0);
    const deny = status => res.writeHead(status, { connection: 'close' }).end();
    if (req.socket.servername !== HOST || req.headers.host !== HOST || req.headers['transfer-encoding'] ||
        !(post ? len > 0 && len <= 600 * 1024 && req.headers['content-type'] === 'application/json' :
          req.method === 'GET' && req.url === '/v1/models' && len === 0)) return deny(403);
    const auth = req.headers.authorization;
    if (auth != null && !/^Bearer [\x21-\x7e]{8,512}$/.test(auth)) return deny(403);
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      if (res.destroyed) return;
      const headers = { host: HOST, ...(auth && { authorization: auth }),
        ...(post && { 'content-type': 'application/json', 'content-length': len }) };
      const outbound = https.request({ ...upstream, minVersion: 'TLSv1.2', rejectUnauthorized: true,
        agent: false, method: req.method, path: req.url, headers }, reply => {
        reply.on('error', () => res.destroy());
        const accepted = ['content-type', 'content-encoding'].filter(h => reply.headers[h] !== undefined);
        res.writeHead(reply.statusCode, Object.fromEntries(accepted.map(h => [h, reply.headers[h]])));
        reply.pipe(res);
      });
      const timer = setTimeout(() => outbound.destroy(), 120_000);
      res.on('close', () => { clearTimeout(timer); outbound.destroy(); });
      outbound.on('error', () => { if (!res.headersSent && !res.destroyed) deny(502); else res.destroy(); });
      outbound.end(post ? Buffer.concat(chunks) : undefined);
    } catch { res.destroy(); }
  });
  server.maxConnections = 8;
  server.setTimeout(125_000, socket => socket.destroy());
  server.on('connect', (_req, socket) => socket.destroy());
  server.on('upgrade', (_req, socket) => socket.destroy());
  return server;
}

if (require.main === module) {
  const [socket, cert, key, pin] = process.argv.slice(2);
  if (process.argv.length !== 6 || !publicPin(pin) || !socket.startsWith('/') ||
      fs.statSync(require('node:path').dirname(socket)).mode % 512 !== 0o700) process.exit(2);
  process.umask(0o077);
  gateway({ cert: fs.readFileSync(cert), key: fs.readFileSync(key) }, { hostname: pin, servername: HOST, port: 443 }).listen(socket);
}
module.exports = { gateway, publicPin };
