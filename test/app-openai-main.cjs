'use strict';
// Synthetic Electron entry for the disconnected transport replay, never a product switch.
const { spawnSync } = require('node:child_process');
const net = require('node:net');
const main = process.type === 'browser';
if (main) {
  const child = spawnSync('/usr/bin/node', [__filename], { stdio: 'inherit', timeout: 4000 });
  if (child.status !== 0) process.exit(1);
  console.log('child refused');
}
const socket = net.connect('\0archos-openai');
const message = main ? 'main fixture' : 'child fixture';
let connected = false;
let reply = '';
socket.setTimeout(5000, () => process.exit(2));
socket.on('connect', () => { connected = true; socket.write(message); });
socket.on('error', () => {});
socket.on('data', bytes => { reply += bytes; socket.destroy(); });
socket.on('close', () => {
  if (!connected || (reply && (!main || reply !== message))) process.exit(3);
  if (main) console.log(reply ? 'verified echo' : 'no echo');
  process.exit(0);
});
