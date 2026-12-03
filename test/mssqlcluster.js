// Throwaway SQL Server for tests: the official image under rootless Podman (MSSQL_PODMAN=1), Developer edition, random SA password, 127.0.0.1 and a random port only. Never touches another container or port 1433.
const { execFileSync, spawn } = require('child_process');
const crypto = require('crypto');

// MSSQL_IMAGE picks another SQL Server (mcr.microsoft.com/mssql/server:2017-latest, :2019-latest): the container name then carries the tag, so one version's container never meets another's.
const DEFAULT = 'er-mssql-test', IMAGE = process.env.MSSQL_IMAGE || 'mcr.microsoft.com/mssql/server:2022-latest';
exports.available = process.env.MSSQL_PODMAN === '1';
exports.image = IMAGE;
exports.containerName = name => (process.env.MSSQL_IMAGE ? `${name}-${IMAGE.split(':').pop().replace(/[^A-Za-z0-9_.-]/g, '')}` : name);

exports.start = async (NAME = DEFAULT) => { // (a second suite names its own container, so it never meets the first)
  if (!exports.available) throw new Error('MSSQL_PODMAN=1 is not set');
  NAME = exports.containerName(NAME);
  const pw = 'Aa1!' + crypto.randomBytes(12).toString('hex'), podman = (...a) => execFileSync('podman', a, { stdio: 'pipe', timeout: 120000 }).toString();
  const stop = () => { try { podman('rm', '-f', '-t', '1', NAME); } catch {} };
  const port = 55500 + Math.floor(Math.random() * 400);
  podman('run', '-d', '--name', NAME, '--memory=3g', '--memory-swap=3g', '-p', `127.0.0.1:${port}:1433`, '-e', 'ACCEPT_EULA=Y', '-e', 'MSSQL_PID=Developer', '-e', 'MSSQL_SA_PASSWORD=' + pw, IMAGE);
  process.once('exit', stop);
  for (let t = 0; t < 90; t++) { // up to 180 s for the server to say it is ready
    if (/SQL Server is now ready for client connections/.test(podman('logs', NAME))) {
      let sqlcmd = '/opt/mssql-tools18/bin/sqlcmd'; try { podman('exec', NAME, 'test', '-x', sqlcmd); } catch { sqlcmd = '/opt/mssql-tools/bin/sqlcmd'; } // (the 2017 image ships sqlcmd 17 only; -C trusts the certificate in both)
      return { port, pw, stop, name: NAME, sqlcmd };
    }
    await new Promise(r => setTimeout(r, 2000));
  }
  stop(); throw new Error('SQL Server did not become ready');
};

// Runs a T-SQL script (GO separators and all) through the sqlcmd inside the container. -b stops at the first error, so a rejected statement rejects with the server's own text ("Msg 547, Level 16 ...").
exports.query = (ms, sql, db = 'master') => new Promise((res, rej) => {
  const p = spawn('podman', ['exec', '-i', '-e', 'SQLCMDPASSWORD=' + ms.pw, ms.name, ms.sqlcmd, '-S', 'localhost', '-U', 'sa', '-C', '-b', '-h', '-1', '-W', '-d', db], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = ''; p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
  p.on('close', code => code ? rej(new Error(out.trim())) : res(out.trim()));
  p.stdin.end('SET NOCOUNT ON\ngo\n' + sql);
});
