'use strict';
// Called only by the trusted app with an already authorised, read-only slot.
const { spawn } = require('node:child_process');
const { bindOpenAI } = require('../ai-install-broker');

function launch(stage, sha, review, pin, lookup) {
  if (typeof lookup !== 'function') throw Error('Missing app slot');
  const child = spawn('/usr/bin/bash', [require.resolve('./qa-openai-launch.sh'), stage, sha, review, pin, '--slot'], {
    env: { PATH: '/usr/bin' }, stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
  });
  bindOpenAI(child, lookup);
  return child;
}
module.exports = { launch };