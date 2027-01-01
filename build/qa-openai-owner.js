'use strict';
// Called only by the trusted app with an already authorised, read-only slot.
const { fork, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const OFFLINE_FILES = Object.freeze(['ai-admission.js', 'ai-qa-admission.js', 'ai-redact.js', 'ai-transport.js', 'ai-providers.js', 'ai-payload.js',
  'build/qa-openai-offline.js', 'build/qa-openai-owner.js']);
function measureOfflineApp(stage) {
  const root = fs.realpathSync(stage);
  const manifest = [];
  const scan = dir => {
    for (const name of fs.readdirSync(path.join(root, dir)).sort()) {
      const file = path.posix.join(dir, name), target = path.join(root, file), entry = fs.lstatSync(target);
      if (entry.isDirectory()) scan(file);
      else if (entry.isFile()) manifest.push([file, createHash('sha256').update(fs.readFileSync(target)).digest('hex')]);
      else throw Error('QA stage refused');
    }
  };
  scan('');
  if (!OFFLINE_FILES.every(file => manifest.some(([found]) => found === file))) throw Error('QA stage refused');
  return createHash('sha256').update(JSON.stringify(manifest)).digest('hex');
}

// Trusted owner only; stage must stay immutable through process lifetime. No live slot or host broker socket.
function launchOffline({ stage, appDigest, issuerKey, execPath = process.execPath }) {
  require('../ai-qa-admission').createQaProofVerifier(issuerKey);
  const root = fs.realpathSync(stage);
  if (measureOfflineApp(root) !== appDigest) throw Error('QA stage refused');
  const child = fork(path.join(root, 'build/qa-openai-offline.js'), [], {
    cwd: root, env: {}, execPath, execArgv: ['--permission', `--allow-fs-read=${root}`], stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  child.send({ appDigest, issuerKey });
  return child;
}

function launch(stage, sha, review, pin, lookup) {
  if (typeof lookup !== 'function') throw Error('Missing app slot');
  const child = spawn('/usr/bin/bash', [require.resolve('./qa-openai-launch.sh'), stage, sha, review, pin, '--slot'], {
    env: { PATH: '/usr/bin' }, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  });
  require('../ai-install-broker').bindOpenAI(child, lookup);
  return child;
}

// Product owner entry for an already authenticated private offline bootstrap; no arguments or env select authority.
if (require.main === module) {
  if (!process.send || process.argv.length !== 2) process.exit(2);
  let child;
  process.on('disconnect', () => {
    if (child) child.kill(); // The worker's exit handler finishes the owner shutdown.
    else process.exit(1);
  });
  const timeout = setTimeout(() => process.exit(2), 2000);
  process.once('message', config => {
    clearTimeout(timeout);
    try { child = launchOffline(config); } catch { process.exit(2); }
    child.on('error', () => process.exit(2));
    child.on('exit', () => process.exit(1));
    child.on('message', reply => { if (process.connected) process.send(reply); });
    process.on('message', request => { if (child.connected) child.send(request); });
  });
}
module.exports = { launch, launchOffline, measureOfflineApp, OFFLINE_FILES };