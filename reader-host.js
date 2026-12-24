// Unwired lifecycle primitive: process containment, not a sandbox.
// Trusted spawn() returns an EventEmitter: spawn/message/exit/error, optional
// Node close/disconnect; pid, kill(), and postMessage(m) OR send(m, callback).
// Events must be asynchronous; exit (or Node close) confirms reaping. Never use
// hello.pid for signals. Timings are trusted constructor inputs, never job data.
// cancel/shutdown resolve false if exit is unconfirmed; the slot stays locked.
const error = code => Object.assign(new Error('Reader stopped.'), { code });
function createReaderHost({ spawn, timings = {} }) {
  const time = { stallMs: 10000, deadlineMs: 900000, graceMs: 2000, killMs: 1000, ...timings };
  for (const n of Object.values(time)) if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw error('CONFIG');
  let slot, closing = false;
  function run() {
    if (closing || slot) return Promise.reject(error(closing || slot.stopping ? 'STOPPING' : 'BUSY'));
    // Count startup against the deadline. IPC and timer scheduling cannot move it.
    const deadlineAt = performance.now() + time.deadlineMs;
    let resolve, reject, reap;
    const result = new Promise((a, b) => { resolve = a; reject = b; });
    const s = slot = { stopping: false, ended: false, settled: false };
    s.reaped = new Promise(r => { reap = r; });
    const timers = new Set();
    const later = (fn, ms) => { const id = setTimeout(fn, ms); timers.add(id); return id; };
    let child, pid, hello = false, terminal = false, stall, grace, killing = false, rates = [];
    const settle = code => { if (!s.settled) { s.settled = true; code ? reject(error(code)) : resolve(); } };
    const finish = (code, signal) => {
      if (s.ended) return;
      s.ended = true; for (const id of timers) clearTimeout(id);
      const clean = terminal === 'done' && code === 0 && !signal;
      settle(performance.now() >= deadlineAt ? 'DEADLINE' : clean ? null : 'FAILED');
      if (slot === s) slot = null; reap(true);
    };
    const terminate = () => {
      if (s.ended || killing || !child) return;
      killing = true;
      try { child.kill(); } catch { /* Exit still requires confirmation. */ }
      later(() => {
        if (s.ended) return;
        if (process.platform !== 'win32' && Number.isInteger(pid) && pid > 0 && child.pid === pid) {
          try { process.kill(pid, 'SIGKILL'); } catch { /* ESRCH is not a reap event. */ }
        }
        later(() => { if (!s.ended) reap(false); }, time.killMs);
      }, time.killMs);
    };
    const send = m => {
      try {
        if (child.postMessage) child.postMessage(m);
        else child.send(m, e => { if (e && !s.ended) stop('FAILED', false); });
      } catch { stop('FAILED', false); }
    };
    function stop(code, polite) {
      if (s.ended) return;
      if (s.stopping) { if (code === 'DEADLINE') terminate(); return; }
      s.stopping = true;
      clearTimeout(stall); clearTimeout(grace);
      settle(code);
      if (polite && child && !terminal) { send({ t: 'cancel' }); grace = later(terminate, time.graceMs); }
      else terminate();
    }
    s.stop = () => stop('CANCELLED', true);
    const resetStall = () => { clearTimeout(stall); timers.delete(stall); stall = later(() => stop('STALL', false), time.stallMs); };
    later(() => stop('DEADLINE', false), time.deadlineMs); resetStall();
    try { child = spawn(); } catch { settle('FAILED'); finish(); return result; }
    child.on('spawn', () => {
      pid = child.pid;
      if (s.stopping) { killing = false; terminate(); }
    });
    child.on('error', () => stop('FAILED', false));
    child.on('exit', finish);
    child.on('close', finish); // Node spawn error can emit close without exit.
    child.on('disconnect', () => { if (!terminal) stop('FAILED', false); });
    child.on('message', m => {
      if (s.ended || s.stopping) return;
      const now = performance.now();
      if (now >= deadlineAt) return stop('DEADLINE', false);
      rates = rates.filter(t => now - t < 1000); rates.push(now);
      if (rates.length > 20 || terminal || !m || Object.getPrototypeOf(m) !== Object.prototype) return stop('PROTOCOL', false);
      const count = Object.keys(m).length;
      const keys = (...names) => names.length === count && names.every(name => Object.hasOwn(m, name));
      const valid =
        (m.t === 'hello' && keys('t', 'node', 'pid') && Number.isSafeInteger(m.pid) && m.pid > 0 && typeof m.node === 'string' && m.node.length < 40 && /^\d+\.\d+\.\d+$/.test(m.node)) ||
        (m.t === 'hb' && keys('t', 'n', 'phase', 'plain') && ['connect', 'query', 'close'].includes(m.phase) && Number.isSafeInteger(m.n) && m.n >= 0 && typeof m.plain === 'boolean') ||
        (m.t === 'done' && keys('t')) || (m.t === 'fail' && keys('t', 'code') && m.code === 'FAILED');
      if (!valid || hello === (m.t === 'hello')) return stop('PROTOCOL', false);
      if (m.t === 'hello') { hello = true; send({ t: 'start' }); }
      else if (m.t === 'hb') resetStall();
      else {
        terminal = m.t; clearTimeout(stall);
        // Wait for exit to catch a second reply or a crash; bound the wait.
        grace = later(() => stop('FAILED', false), time.graceMs);
      }
    });
    return result;
  }
  const cancel = () => { if (!slot) return Promise.resolve(true); slot.stop(); return slot.reaped; };
  return { run, cancel, shutdown() { closing = true; return cancel(); } };
}
module.exports = { createReaderHost };
