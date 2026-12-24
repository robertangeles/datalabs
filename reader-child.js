// Unwired; trusted code supplies one static operation. No module/command/config
// selector crosses IPC. This process is not a sandbox. Success has no result.
function serve(operation, { heartbeatMs = 1000 } = {}) {
  const port = process.parentPort;
  const controller = new AbortController();
  let started = false, finished = false, heartbeat;
  const exit = () => process.exit(0);
  const send = (m, cb = () => {}) => {
    try {
      if (port) { port.postMessage(m); cb(); }
      else process.send(m, e => { if (e) exit(); else cb(); });
    } catch { exit(); }
  };
  function finish(code) {
    if (finished) return;
    finished = true; clearInterval(heartbeat);
    send(code ? { t: 'fail', code } : { t: 'done' }, exit);
  }
  const receive = async m => {
    if (!m || Object.keys(m).join() !== 't' || !['start', 'cancel'].includes(m.t)) return finish('FAILED');
    if (m.t === 'cancel') { controller.abort(); if (!started) finish('CANCELLED'); return; }
    if (started || finished) return finish('FAILED');
    started = true; let n = 0;
    heartbeat = setInterval(() => send({ t: 'hb', phase: 'query', n: n++, plain: false }), heartbeatMs);
    try { await operation(controller.signal); finish(controller.signal.aborted ? 'CANCELLED' : undefined); } catch { finish('FAILED'); }
  };
  if (port) { port.on('message', e => receive(e.data)); port.on('close', exit); }
  else { process.on('message', receive); process.on('disconnect', exit); process.on('error', exit); }
  send({ t: 'hello', pid: process.pid, node: process.versions.node });
}
module.exports = { serve };
