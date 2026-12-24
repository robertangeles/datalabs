// Throwaway MySQL server for tests, from an extracted MySQL Community tarball (MYSQL_HOME): own temp dir, own port, localhost only, no password. Never touches another instance.
const { execFileSync, spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');

const HOME = process.env.MYSQL_HOME;
exports.available = !!HOME && fs.existsSync(path.join(HOME, 'bin', 'mysqld'));

exports.start = async (extra = [], verifiedTls = false) => { // extra: more mysqld options (--tls-version= : a server that offers no TLS)
  if (!exports.available) throw new Error('MYSQL_HOME does not hold bin/mysqld');
  const bin = n => path.join(HOME, 'bin', n), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-my-')), data = path.join(dir, 'data'), sock = path.join(dir, 's'); // (a socket path is limited to ~107 bytes)
  const run = (cmd, args, input) => execFileSync(bin(cmd), args, { stdio: 'pipe', input, timeout: 120000 });
  let child; // the mysqld being started: stopped too when the process ends before the server ever answered (a round that timed out)
  const stop = () => { try { run('mysqladmin', ['--no-defaults', '-S', sock, '-uroot', 'shutdown']); } catch { try { if (child) child.kill('SIGTERM'); } catch { /* gone */ } } fs.rmSync(dir, { recursive: true, force: true }); };
  process.once('exit', stop); // (from here on: the server is stopped and its directory removed whenever the process ends)
  const cert = verifiedTls ? path.join(dir, 'localhost.pem') : undefined;
  if (cert) {
    const key = path.join(dir, 'localhost-key.pem');
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'pipe', timeout: 15000 });
    extra = [...extra, `--ssl-cert=${cert}`, `--ssl-key=${key}`];
  }
  run('mysqld', ['--no-defaults', '--initialize-insecure', `--datadir=${data}`, `--basedir=${HOME}`]);
  for (let i = 0; i < 20; i++) { // pick a free port by trying
    const port = 54900 + Math.floor(Math.random() * 600), log = path.join(dir, 'log');
    const p = spawn(bin('mysqld'), ['--no-defaults', `--datadir=${data}`, `--basedir=${HOME}`, `--socket=${sock}`, `--pid-file=${path.join(dir, 'pid')}`, '--bind-address=127.0.0.1', `--port=${port}`,
      '--mysqlx=OFF', '--performance_schema=OFF', '--innodb_buffer_pool_size=128M', '--max_connections=20', `--log-error=${log}.err`, ...extra], { stdio: 'ignore' });
    child = p; let dead = false; p.once('exit', () => { dead = true; });
    for (let t = 0; t < 120 && !dead; t++) { // up to 60 s for the server to answer
      try { run('mysqladmin', ['--no-defaults', '-S', sock, '-uroot', 'ping']); return { port, stop, sock, bin, dir, cert }; } catch { await new Promise(r => setTimeout(r, 500)); }
    }
    if (!dead) { const why = fs.readFileSync(log + '.err', 'utf8').slice(-500); stop(); throw new Error('mysqld did not answer: ' + why); }
    if (i === 19 || !/already in use|Do you already have another mysqld/i.test(fs.readFileSync(log + '.err', 'utf8'))) { const why = fs.readFileSync(log + '.err', 'utf8').slice(-500); stop(); throw new Error('mysqld did not start: ' + why); }
  }
};

// Runs SQL through the tarball's mysql client (stdin); resolves to {out} or rejects with the server's error text. --force would hide errors, so the first one stops the script.
exports.query = (my, sql, db = '') => new Promise((res, rej) => {
  const p = spawn(my.bin('mysql'), ['--no-defaults', '-S', my.sock, '-uroot', '--batch', '--raw', '--skip-column-names', ...(db ? [db] : [])], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', err = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => err += d);
  p.on('close', code => code ? rej(new Error(err.trim())) : res(out.trim()));
  p.stdin.end(sql);
});
