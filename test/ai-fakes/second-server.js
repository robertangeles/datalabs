// Redirect sink (K-NET-3): a second loopback server that must receive nothing; it counts requests and bytes if the client follows a redirect.
const http = require('http');
async function createSecondServer() {
  const requests = []; let bytes = 0; const sockets = new Set();
  const server = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => { chunks.push(c); bytes += c.length; });
    req.on('end', () => { requests.push({ method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) }); res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"sink":true}'); });
  });
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { port, url: `http://127.0.0.1:${port}`, requests, get count() { return requests.length; }, get bytes() { return bytes; }, close: () => new Promise(r => { sockets.forEach(s => s.destroy()); server.close(() => r()); }) };
}
module.exports = { createSecondServer };
