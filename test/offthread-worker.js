const { workerData } = require('node:worker_threads');

if (workerData === 'hang') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
if (workerData === 'throw') throw null;
if (workerData === 'oom') {
  const held = [];
  for (;;) held.push(new Array(8192).fill(1));
}