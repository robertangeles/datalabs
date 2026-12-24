// HTTPS fake provider for K-NET-2: certificate modes selfsigned | expired | wronghost | trusted (valid for 127.0.0.1; pass `ca` to the client).
// Certificates are made per run with the openssl CLI into a private temp dir; nothing is committed. The transport's frozen host table is
// overridden in the test file only (E10): this module never touches app code.
const fs = require('fs'), os = require('os'), path = require('path'), { execFileSync } = require('child_process');
const { createProvider } = require('./provider');

function makeCert(mode) {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || os.tmpdir(), 'aifake-tls-')), f = n => path.join(dir, n);
  const san = mode === 'wronghost' ? 'DNS:wrong.example.invalid' : 'IP:127.0.0.1,DNS:localhost';
  const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe', timeout: 10000 });
  try {
    fs.writeFileSync(f('cert.cnf'), ['[req]', 'distinguished_name = dn', '[dn]', '[leaf]', `subjectAltName = ${san}`,
      '[local_ca]', 'database = index', 'serial = serial', 'new_certs_dir = .', 'default_md = sha256', 'policy = subject',
      '[subject]', 'commonName = supplied', ''].join('\n'));
    const req = ['req', '-config', 'cert.cnf', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', 'k.pem', '-subj', '/CN=aifake'];
    if (mode === 'expired') {
      // `ca` accepts explicit dates on OpenSSL 3.0; `req -x509` only added them in 3.4.
      fs.writeFileSync(f('index'), ''); fs.writeFileSync(f('serial'), '01\n');
      run(...req, '-out', 'r.pem');
      run('ca', '-config', 'cert.cnf', '-name', 'local_ca', '-selfsign', '-keyfile', 'k.pem', '-in', 'r.pem', '-out', 'c.pem',
        '-batch', '-notext', '-extensions', 'leaf', '-startdate', '20200101000000Z', '-enddate', '20200102000000Z');
    } else run(...req, '-x509', '-extensions', 'leaf', '-days', '1', '-out', 'c.pem');
    return { key: fs.readFileSync(f('k.pem')), cert: fs.readFileSync(f('c.pem')) };
  } catch (e) { throw new Error('openssl cannot make the ' + mode + ' certificate: ' + String(e.stderr || e.message).slice(0, 200)); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
async function createTlsProvider(mode = 'selfsigned') {
  if (!['selfsigned', 'expired', 'wronghost', 'trusted'].includes(mode)) throw new Error('unknown cert mode ' + mode);
  const pair = makeCert(mode), p = await createProvider({ tls: pair });
  return Object.assign(p, { mode, ca: pair.cert });
}
module.exports = { createTlsProvider };
