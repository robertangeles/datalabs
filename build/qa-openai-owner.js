'use strict';
// Trusted app process only. The slot child gets neither a bus nor a network interface.
const { spawn } = require('node:child_process');
const { publicPin } = require('./qa-openai-gateway');
const { bindOpenAI } = require('../ai-install-broker');
const [dir, pin, review] = process.argv.slice(2);
if (!publicPin(pin) || !/^[a-f0-9]{64}$/.test(review) || !process.env.DBUS_SESSION_BUS_ADDRESS) process.exit(2);
const id = require('node:crypto').randomBytes(16).toString('hex');
process.stderr.write(`OpenAI ${id} bind ${pin} ${review}\n`);
const input = Buffer.alloc(256);
const fs = require('node:fs');
const n = fs.readSync(0, input);
if (input.toString('utf8', 0, n) !== `approve ${id} bind ${pin} ${review}\n`) process.exit(2);
if (Object.keys(require('node:os').networkInterfaces()).length) process.exit(2);
fs.mkdirSync(`${dir}/qa`, { mode: 0o700 });
const child = spawn('/usr/bin/bwrap', [
  // Stay in the owner's empty network namespace (even loopback is down).
  '--unshare-all', '--share-net', '--cap-drop', 'ALL', '--die-with-parent', '--new-session', '--clearenv',
  '--ro-bind', '/usr', '/usr', '--symlink', 'usr/lib', '/lib', '--symlink', 'usr/lib', '/lib64',
  '--proc', '/proc', '--dev', '/dev', '--ro-bind', require('node:path').dirname(__dirname), '/app',
  '--bind', `${dir}/qa`, '/run/qa', '--ro-bind', `${dir}/out`, '/run/out',
  '--ro-bind', '/etc/ssl/certs/ca-certificates.crt', '/ca.pem', '--setenv', 'SSL_CERT_FILE', '/ca.pem',
  '--setenv', 'NODE_CHANNEL_FD', '3', '--', '/usr/bin/node', '--use-openssl-ca', '/app/build/qa-openai-slot.js', pin,
], { env: {}, stdio: ['inherit', 'ignore', 'inherit', 'ipc'] });
bindOpenAI(child);
child.on('exit', () => process.exit(1));
