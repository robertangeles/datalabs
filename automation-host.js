// Runs inside the sandboxed macro window. main.js calls __runMacro({code, model}) and gets the returned JSON text back directly,
// so no API is exposed to the macro itself. Whatever comes back is untrusted: main.js parses and validates it.
const __stringify = JSON.stringify.bind(JSON); // taken before any macro code runs
window.__runMacro = job => {
  try { const r = MACRO.run(job.code, job.model); return __stringify({ ok: true, model: r.model, log: r.log, out: r.out, view: r.view }); }
  catch (e) { return __stringify({ ok: false, error: String((e && e.message) || e).slice(0, 500) }); }
};
