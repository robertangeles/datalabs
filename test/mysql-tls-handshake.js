// Called serially by db-mysql.test.js; use only ephemeral certificates and loopback sockets.
// Real mysql2 + Node TLS, synthetic loopback server, empty password. Never retain or print authentication data.
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const net = require('net'), tls = require('tls'), dns = require('dns');
const { execFileSync, spawnSync } = require('child_process');
const db = require('../db.js');

const packet = (body, sequence) => {
  const header = Buffer.alloc(4); header.writeUIntLE(body.length, 0, 3); header[3] = sequence;
  return Buffer.concat([header, body]);
};
const greeting = () => {
  // Protocol 10: PROTOCOL_41, SSL, SECURE_CONNECTION, PLUGIN_AUTH, CONNECT_WITH_DB, LONG_PASSWORD.
  const caps = 0x00088a09, fields = Buffer.alloc(18);
  fields.writeUInt16LE(caps & 0xffff); fields[2] = 45; fields.writeUInt16LE(2, 3);
  fields.writeUInt16LE(caps >>> 16, 5); fields[7] = 21;
  return packet(Buffer.concat([Buffer.from('\x0a8.4.0\0'), Buffer.from([1, 0, 0, 0]),
    Buffer.from('12345678\0'), fields, Buffer.from('abcdefghijkl\0mysql_native_password\0')]), 0);
};
const stop = packet(Buffer.concat([Buffer.from([0xff, 0x15, 0x04]), Buffer.from('#28000fixture-auth-stop')]), 3);

// Node can verify an IP SAN without SNI when given the IP as its TLS host. mysql2 does not pass that host.
async function nodeIpSan(key, cert) {
  const sockets = new Set(), names = []; let connections = 0;
  const server = tls.createServer({ key, cert }, s => { names.push(s.servername); s.end(); });
  server.on('connection', s => { connections++; sockets.add(s); s.on('close', () => sockets.delete(s)); });
  try {
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    const port = server.address().port;
    for (const [host, ssl] of [['127.0.0.1', true], ['0.0.0.0', false]]) {
      const cfg = db.parseConn({ kind: 'mysql', host, port, user: 'fixture', database: 'fixture', ssl });
      await assert.rejects(db.introspectMysql(cfg), { code: 'MYSQL_TLS_IP_IDENTITY_UNAVAILABLE' });
    }
    assert.strictEqual(connections, 0, 'verified MySQL IP configurations fail before dialing');
    const check = host => new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1');
      const secure = tls.connect({ socket, host, rejectUnauthorized: true });
      secure.on('error', reject);
      secure.on('end', resolve); // Only the authorized server-side handshake sends the end above.
      secure.setTimeout(5000, () => secure.destroy(new Error('IP SAN fixture timed out')));
    });
    await check('127.0.0.1');
    await assert.rejects(check('127.0.0.2'), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
    assert.deepStrictEqual(names, [false], 'matching IP SAN only, no SNI');
  } finally {
    for (const s of sockets) s.destroy();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
}

module.exports = async function mysqlTlsHandshake() {
  assert.strictEqual(typeof tls.setDefaultCACertificates, 'function', 'Node 24 with isolated default CA support is required');
  const candidates = ['openssl'];
  if (process.platform === 'win32') {
    const git = spawnSync('where.exe', ['git.exe'], { encoding: 'utf8' });
    for (const bin of (git.stdout || '').trim().split(/\r?\n/).filter(Boolean)) candidates.push(path.resolve(path.dirname(bin), '../usr/bin/openssl.exe'));
    for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean))
      candidates.push(path.join(root, 'Git', 'usr', 'bin', 'openssl.exe'));
  }
  const openssl = candidates.find(bin => spawnSync(bin, ['version'], { stdio: 'ignore' }).status === 0);
  assert.ok(openssl, 'Install OpenSSL (Git for Windows usr/bin/openssl.exe is also checked)');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mysql-tls-'));
  const lookup = dns.lookup, roots = tls.getCACertificates('default'), id = require.resolve('mysql2/promise'), cached = require.cache[id];
  const run = (...args) => execFileSync(openssl, args, { cwd: dir, stdio: 'ignore', timeout: 30000 });
  const read = name => fs.readFileSync(path.join(dir, name));
  try {
    // Fresh test-only authorities and leaves; no checked-in keys, no dependence on machine trust.
    fs.writeFileSync(path.join(dir, 'leaf.ext'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=DNS:mysql.fixture.test,IP:127.0.0.1\n');
    for (const name of ['trusted', 'unknown']) {
      run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=' + name,
        '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', name + '.key', '-out', name + '.pem');
      run('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=mysql.fixture.test', '-keyout', name + '-leaf.key', '-out', name + '.csr');
      run('x509', '-req', '-in', name + '.csr', '-CA', name + '.pem', '-CAkey', name + '.key', '-set_serial', '1',
        '-days', '1', '-extfile', 'leaf.ext', '-out', name + '-leaf.pem');
    }
    tls.setDefaultCACertificates([read('trusted.pem').toString()]);
    await nodeIpSan(read('trusted-leaf.key'), read('trusted-leaf.pem'));
    delete require.cache[id]; require('mysql2/promise'); // The parent uses a fake; this fixture always loads the real driver.
    dns.lookup = (host, options, callback) => {
      if (typeof options === 'function') { callback = options; options = {}; }
      if (!['127.0.0.1', 'mysql.fixture.test', 'wrong.fixture.test'].includes(host))
        return process.nextTick(callback, Object.assign(new Error('Fixture DNS refused'), { code: 'ENOTFOUND' }));
      process.nextTick(() => options && options.all ? callback(null, [{ address: '127.0.0.1', family: 4 }]) : callback(null, '127.0.0.1', 4));
    };
    for (const ssl of [false, true]) for (const [host, issuer, reason] of [
      ['mysql.fixture.test', 'trusted', null],
      ['wrong.fixture.test', 'trusted', /Hostname\/IP does not match certificate/],
      ['mysql.fixture.test', 'unknown', /unable to verify the first certificate|unable to get local issuer certificate/],
    ]) {
      const context = tls.createSecureContext({ key: read(issuer + '-leaf.key'), cert: read(issuer + '-leaf.pem') });
      const sockets = new Set(); let connections = 0, authBytes = 0, plainAuthBytes = 0, requests = 0, fixtureError;
      const server = net.createServer(socket => {
        connections++; sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
        if (socket.remoteAddress !== '127.0.0.1') { fixtureError = 'non-loopback peer'; socket.destroy(); return; }
        // Retain only the fixed 36-byte SSLRequest, never the following authentication packet.
        const request = Buffer.alloc(36); let received = 0;
        const onRequest = chunk => {
          const n = Math.min(chunk.length, 36 - received); chunk.copy(request, received, 0, n); received += n;
          if (received !== 36) return;
          socket.removeListener('data', onRequest);
          const tail = chunk.subarray(n);
          if (request.readUIntLE(0, 3) !== 32 || request[3] !== 1 || !(request.readUInt32LE(4) & 0x800)) {
            plainAuthBytes += received + tail.length; fixtureError = 'expected SSLRequest first'; socket.destroy(); return;
          }
          requests++;
          // The ClientHello may share the TCP chunk with SSLRequest. Put it back for TLS to read.
          socket.pause();
          if (tail.length) socket.unshift(tail);
          const secure = new tls.TLSSocket(socket, { isServer: true, secureContext: context });
          sockets.add(secure); secure.on('close', () => sockets.delete(secure)); secure.on('error', () => {});
          let replied = false;
          secure.on('data', chunk => { authBytes += chunk.length; if (!replied) { replied = true; secure.end(stop); } });
        };
        socket.on('data', onRequest); socket.write(greeting());
      });
      let timer;
      try {
        await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
        const cfg = db.parseConn({ kind: 'mysql', host, port: server.address().port, user: 'fixture', password: '', database: 'fixture', ssl });
        const err = await Promise.race([db.introspectMysql(cfg).then(() => null, e => e),
          new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('MySQL TLS fixture timed out')), 15000); })]);
        await new Promise(resolve => setImmediate(resolve));
        const label = `${ssl ? 'Use TLS' : 'auto'} / ${host} / ${issuer}`;
        assert.strictEqual(fixtureError, undefined, label); assert.strictEqual(connections, 1, label + ': no retry');
        assert.strictEqual(requests, 1, label + ': SSLRequest'); assert.strictEqual(plainAuthBytes, 0, label);
        assert.ok(err, label);
        if (!reason) {
          assert.strictEqual(err.code, 'ER_ACCESS_DENIED_ERROR', label);
          assert.ok(err.message.includes('fixture-auth-stop'), label + ': known benign auth outcome'); assert.ok(authBytes > 0, label + ': reached auth');
        } else {
          assert.strictEqual(err.code, 'HANDSHAKE_SSL_ERROR', label);
          assert.match(err.message, reason, label);
          assert.strictEqual(authBytes, 0, label + ': verification precedes authentication');
        }
      } finally {
        clearTimeout(timer); for (const socket of sockets) socket.destroy();
        if (server.listening) await new Promise(resolve => server.close(resolve));
      }
    }
  } finally {
    dns.lookup = lookup; tls.setDefaultCACertificates(roots);
    if (cached) require.cache[id] = cached; else delete require.cache[id];
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
