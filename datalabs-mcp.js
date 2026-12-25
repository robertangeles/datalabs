#!/usr/bin/env node
// Stdio bridge an MCP client runs: it copies stdin and stdout to DataLabs' private socket. mcp-server.js shares its path checks.
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const net = require('node:net');

function endpoint(home = os.homedir()) {
  if (process.platform !== 'linux') throw Error('Linux Unix socket required');
  home = fs.realpathSync(home);
  const stat = fs.statSync(home), uid = process.getuid();
  if (!stat.isDirectory() || stat.uid !== uid || (stat.mode & 0o022)) throw Error('Unsafe MCP home directory');
  const dir = path.join(home, '.datalabs-mcp'), file = path.join(dir, 'rpc.sock');
  if (Buffer.byteLength(file) > 103) throw Error('MCP socket path is too long');
  return { dir, file, uid };
}
function privatePath(file, uid, mode, isType) {
  const st = fs.lstatSync(file);
  if (!st[isType]() || st.uid !== uid || (st.mode & 0o7777) !== mode) throw Error('MCP IPC permissions refused');
}

if (require.main === module) {
  const unavailable = () => {
    process.exitCode = 1;
    process.stderr.write('DataLabs MCP socket unavailable. Start MCP server in DataLabs.\n');
  };
  try {
    const { dir, file, uid } = endpoint();
    privatePath(dir, uid, 0o700, 'isDirectory');
    privatePath(file, uid, 0o600, 'isSocket');
    const client = net.createConnection({ path: file });
    client.on('error', unavailable).on('close', () => process.stdin.destroy());
    process.stdin.on('error', () => client.destroy());
    process.stdout.on('error', () => client.destroy());
    process.stdin.pipe(client).pipe(process.stdout);
  } catch { unavailable(); }
}
module.exports = { endpoint, privatePath };
