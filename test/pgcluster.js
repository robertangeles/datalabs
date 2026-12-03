// Throwaway Postgres cluster for tests: own temp dir, own port, localhost only, trust auth. Never touches another instance.
const { execFileSync } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path');
const { Client } = require('pg');

// ER_PG_VERSION=16 selects /usr/lib/postgresql/16 and nothing else (a version that is not installed is "no server binaries", never another version); unset: the newest installed. start() returns the major version it ran (asked of the server).
const BIN = (process.env.ER_PG_VERSION ? [process.env.ER_PG_VERSION] : ['18', '17', '16', '15', '14']).map(v => `/usr/lib/postgresql/${v}/bin`).find(b => fs.existsSync(b + '/initdb'));
exports.available = !!BIN;

exports.start = async () => {
  if (!BIN) throw new Error('no postgres server binaries found');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'er-pg-')), data = path.join(dir, 'data');
  const run = (cmd, args) => execFileSync(path.join(BIN, cmd), args, { stdio: 'pipe', env: { ...process.env, LC_ALL: 'C' } });
  run('initdb', ['-D', data, '--auth=trust', '-U', 'ertest', '--no-sync']);
  for (let i = 0; i < 20; i++) { // pick a free port by trying
    const port = 54300 + Math.floor(Math.random() * 600);
    try {
      run('pg_ctl', ['-D', data, '-w', '-t', '30', '-l', path.join(dir, 'log'), '-o', `-p ${port} -c listen_addresses=127.0.0.1 -c unix_socket_directories=${dir} -c fsync=off`, 'start']);
      const stop = () => { try { run('pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']); } catch {} fs.rmSync(dir, { recursive: true, force: true }); };
      process.once('exit', stop);
      const config = { host: '127.0.0.1', port, user: 'ertest', database: 'postgres' }, c = new Client(config); await c.connect();
      const version = Math.floor(Number((await c.query('SHOW server_version_num')).rows[0].server_version_num) / 10000); await c.end();
      if (process.env.ER_PG_VERSION && String(version) !== process.env.ER_PG_VERSION.split('.')[0]) { stop(); throw Object.assign(new Error(`ER_PG_VERSION=${process.env.ER_PG_VERSION} but the server is PostgreSQL ${version}`), { fatal: true }); }
      return { port, stop, version, config };
    } catch (e) { if (e.fatal || i === 19) throw e; }
  }
};
exports.client = async cfg => { const c = new Client(cfg); await c.connect(); return c; };
