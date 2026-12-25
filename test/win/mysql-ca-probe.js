// Packaged-app MySQL private CA probe. Synthetic loopback only; ephemeral keys; no hosts-file or trust-store change.
// node probe.js <packaged exe> <node_modules dir with playwright-core> <mode>
// mode: untrusted | extra-ca (NODE_EXTRA_CA_CERTS) | ssl-cert-file (Linux only, SSL_CERT_FILE) | os-store (Windows: the caller imports <CERT_DIR>/ca.pem first)
// CERT_DIR=<dir> reuses certificates; `node probe.js --certs <dir>` only makes them.
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), tls = require('tls');
const { execFileSync, spawn } = require('child_process');
const openssl = process.env.OPENSSL || 'openssl';

function certs(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const run = (...a) => execFileSync(openssl, a, { cwd: dir, stdio: 'ignore', timeout: 30000 });
  run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=DataLabs QA synthetic CA', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', 'ca.key', '-out', 'ca.pem');
  for (const [name, dns] of [['good', 'localhost'], ['wrong', 'other.fixture.test']]) {
    fs.writeFileSync(path.join(dir, name + '.ext'), `basicConstraints=critical,CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:${dns}\n`);
    run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=' + dns, '-keyout', name + '.key', '-out', name + '.csr');
    run('x509', '-req', '-in', name + '.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-set_serial', name === 'good' ? '1' : '2', '-days', '1', '-extfile', name + '.ext', '-out', name + '.pem');
  }
}

const packet = (body, seq) => { const h = Buffer.alloc(4); h.writeUIntLE(body.length, 0, 3); h[3] = seq; return Buffer.concat([h, body]); };
function greeting() { // same synthetic greeting as test/mysql-tls-handshake.js
  const caps = 0x00088a09, f = Buffer.alloc(18);
  f.writeUInt16LE(caps & 0xffff); f[2] = 45; f.writeUInt16LE(2, 3); f.writeUInt16LE(caps >>> 16, 5); f[7] = 21;
  return packet(Buffer.concat([Buffer.from('\x0a8.4.0\0'), Buffer.from([1, 0, 0, 0]), Buffer.from('12345678\0'), f, Buffer.from('abcdefghijkl\0mysql_native_password\0')]), 0);
}
const stop = packet(Buffer.concat([Buffer.from([0xff, 0x15, 0x04]), Buffer.from('#28000fixture-auth-stop')]), 3);

function serve(dir, name) { // SSLRequest, TLS, then a benign auth refusal: reaching it means the certificate was accepted
  const ctx = tls.createSecureContext({ key: fs.readFileSync(path.join(dir, name + '.key')), cert: fs.readFileSync(path.join(dir, name + '.pem')) });
  const stat = { connections: 0, authBytes: 0 };
  const server = net.createServer(s => {
    stat.connections++; s.on('error', () => {});
    let got = Buffer.alloc(0);
    const on = c => {
      got = Buffer.concat([got, c]); if (got.length < 36) return;
      s.removeListener('data', on); s.pause();
      if (got.length > 36) s.unshift(got.subarray(36));
      const t = new tls.TLSSocket(s, { isServer: true, secureContext: ctx });
      t.on('error', () => {}); t.on('data', d => { if (!stat.authBytes) t.end(stop); stat.authBytes += d.length; });
    };
    s.on('data', on); s.write(greeting());
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(0, '127.0.0.1', () => ok({ server, stat, port: server.address().port })); });
}

async function main() {
  if (process.argv[2] === '--certs') return certs(path.resolve(process.argv[3]));
  const [exe, modules, mode] = process.argv.slice(2);
  const { chromium } = require(path.join(path.resolve(modules), 'playwright-core'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ca-probe-')), dir = process.env.CERT_DIR ? path.resolve(process.env.CERT_DIR) : path.join(tmp, 'certs');
  if (!fs.existsSync(path.join(dir, 'ca.pem'))) certs(dir);
  const env = { ...process.env, ER_USER_DATA: path.join(tmp, 'user') };
  for (const k of ['NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR', 'NODE_OPTIONS', 'ELECTRON_RUN_AS_NODE']) delete env[k];
  if (mode === 'extra-ca') env.NODE_EXTRA_CA_CERTS = path.join(dir, 'ca.pem');
  if (mode === 'ssl-cert-file') env.SSL_CERT_FILE = path.join(dir, 'ca.pem');
  const cdp = 9400 + Math.floor(Math.random() * 400);
  const args = ['--remote-debugging-port=' + cdp, '--disable-gpu', ...(process.platform === 'linux' ? ['--ozone-platform=x11', '--no-sandbox'] : [])];
  const app = spawn(exe, args, { env, stdio: 'ignore' });
  const servers = [];
  try {
    let b; for (let i = 0; i < 60 && !b; i++) { await new Promise(r => setTimeout(r, 500)); b = await chromium.connectOverCDP('http://127.0.0.1:' + cdp).catch(() => null); }
    if (!b) throw new Error('the packaged app did not open its debugging port');
    const page = b.contexts()[0].pages()[0] || await b.contexts()[0].waitForEvent('page');
    await page.waitForSelector('#about-v', { state: 'attached' });
    console.log(JSON.stringify({ mode, app: await page.locator('#about-v').textContent(), chromium: b.version(), platform: `${os.platform()} ${os.release()}` }));
    for (const name of ['good', 'wrong']) {
      const f = await serve(dir, name); servers.push(f.server);
      const res = await page.evaluate(c => window.api.reverseDb(c), { kind: 'mysql', host: 'localhost', port: f.port, user: 'fixture', password: '', database: 'fixture', ssl: true });
      console.log(JSON.stringify({ mode, cert: name, accepted: f.stat.authBytes > 0, connections: f.stat.connections, error: res && res.error }));
    }
  } finally {
    app.kill(); for (const s of servers) s.close();
    await new Promise(r => setTimeout(r, 500));
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* the app may still hold its profile */ }
  }
  process.exit(0);
}
main().catch(e => { console.error(e.message); process.exit(1); });
