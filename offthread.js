// @ts-check
const { Worker } = require('worker_threads');
const { addAbortListener } = require('node:events');
const path = require('path');

const failure = (code, message) => Object.assign(new Error(message), { code });

// Workers answer with { ok: true, reply } or { ok: false, error }.
/** @param {string} script @param {unknown} job @param {{ms: number, mb: number, signal?: AbortSignal}} limits */
function offThread(script, job, { ms, mb, signal }) {
  return new Promise((resolve, reject) => {
    let w, listener, done = false;
    const end = (fn, value) => { if (done) return; done = true; clearTimeout(timer); listener?.[Symbol.dispose](); if (w) w.terminate(); fn(value); };
    const timer = setTimeout(() => end(reject, failure('ERR_OFFTHREAD_TIMEOUT', `Worker timed out after ${ms} ms.`)), ms);
    const abort = () => end(reject, failure('ERR_OFFTHREAD_ABORTED', 'Worker cancelled.'));
    // The packaging test checks the literal script passed at each offThread call site.
    try {
      if (signal?.aborted) return abort();
      if (signal) listener = addAbortListener(signal, abort);
      const file = path.join(__dirname, script);
      w = new Worker(file, { workerData: job, resourceLimits: { maxOldGenerationSizeMb: mb } });
    } catch (e) { return end(reject, e); }
    w.once('message', m => {
      if (m && m.ok) end(resolve, m.reply);
      else end(reject, m && m.error ? new Error(m.error) : failure('ERR_OFFTHREAD_REPLY', 'Worker did not send a result or error.'));
    });
    w.once('error', e => end(reject, e?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? failure(e.code, 'Worker ran out of memory.') : new Error(String(e?.message || e))));
    w.once('exit', () => end(reject, failure('ERR_OFFTHREAD_EXIT', 'Worker stopped before sending a reply.')));
  });
}

module.exports = { offThread };