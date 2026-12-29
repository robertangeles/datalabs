'use strict';
// Trusted app side only. Never pass the session bus or keyring into the QA namespace.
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
  const [qaPin, review] = process.argv.slice(2);
  if (process.argv.length !== 4 || !publicPin(qaPin) || !/^[a-f0-9]{64}$/.test(review) ||
      !process.send || process.env.DBUS_SESSION_BUS_ADDRESS) process.exit(2);
  if (Object.keys(require('node:os').networkInterfaces()).length) process.exit(2);
  const id = crypto.randomBytes(16).toString('hex');
  process.stderr.write(`OpenAI ${id} bind ${qaPin} ${review}\n`);
  const input = Buffer.alloc(256);
  const n = require('node:fs').readSync(0, input);
  if (input.toString('utf8', 0, n) !== `approve ${id} bind ${qaPin} ${review}\n`) process.exit(2);
  process.on('disconnect', () => process.exit(1));
  // Serialize lookups so a late reply can never satisfy a different request.
  let last = Promise.resolve();
  const run = () => (last = last.then(() => new Promise(resolve => {
    process.once('message', resolve);
    process.send('lookup');
  })));
  process.umask(0o077);
  run().then(({ code, stdout }) => {
    if (code !== 0 || typeof stdout !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(stdout)) process.exit(2);
    return createBroker({ run, qaPin, approve: approvals(process.stdin, process.stderr) }).serve('/run/qa/slot');
  }).catch(() => process.exit(1));
}
module.exports = { approvals };
