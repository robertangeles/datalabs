'use strict';
// Trusted app side only. Never pass the session bus or keyring into the QA namespace.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { publicPin } = require('./qa-openai-gateway');
const { createBroker } = require('../ai-install-broker');

// Only the host supplies the digest of the independently reviewed bytes. Never echo the body or expected digest.
function approvals(input, output) {
  const lines = require('node:readline').createInterface({ input, terminal: false });
  let pending;
  lines.on('line', line => pending?.(line));
  lines.on('close', () => pending?.());
  return (op, body, signal) => new Promise(resolve => {
    if (pending || lines.closed || signal.aborted) return resolve(false);
    const id = crypto.randomBytes(16).toString('hex');
    const expected = `approve ${id} ${op}` + (op === 'send' ? ` ${crypto.createHash('sha256').update(body).digest('hex')}` : '');
    const cancel = () => pending();
    pending = line => {
      signal.removeEventListener('abort', cancel);
      pending = undefined;
      resolve(line === expected);
    };
    signal.addEventListener('abort', cancel, { once: true });
    output.write(`OpenAI ${id} ${op}\n`);
  });
}

if (require.main === module) {
  const [socket, qaPin] = process.argv.slice(2);
  if (process.argv.length !== 4 || !publicPin(qaPin) || !path.isAbsolute(socket) || !process.env.DBUS_SESSION_BUS_ADDRESS) process.exit(2);
  const dir = path.dirname(socket), info = fs.statSync(dir);
  if (fs.realpathSync(dir) !== dir || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700) process.exit(2);
  process.umask(0o077);
  createBroker({ qaPin, approve: approvals(process.stdin, process.stderr) }).serve(socket).catch(() => process.exit(1));
}
module.exports = { approvals };
