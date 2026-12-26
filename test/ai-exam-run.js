// Puts every exam question to the assistant and saves each answer beside its key entry, for a person or QA to score.
// run: node test/ai-exam-run.js local <model> <out.json>        a server on 127.0.0.1, port EXAM_PORT (default 8888)
//      node test/ai-exam-run.js openrouter <model> <out.json>   key read from OPENROUTER_API_KEY, never saved or printed
// Run the same command again to resume: only unanswered questions, or ones whose request changed, are sent.
const fs = require('node:fs'), path = require('node:path'), { createHash } = require('node:crypto');
const m = require('../model.js'), { send } = require('../ai-transport.js');
const { createAiAdmission } = require('../ai-admission.js'), { createAiSessions } = require('../ai-sessions.js');
const read = f => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/ai/exam', f), 'utf8'));

// The app has no OpenRouter provider. The app's own chat request goes out unchanged except for the model name, which the app would refuse for its "/".
const openRouter = (model, key) => async (_provider, { body }, _binding, signal) => {
  const r = await fetch('https://openrouter.ai/api/v1/chat/completions', { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(300_000)]),
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ ...JSON.parse(body), model }) });
  return { status: r.status, bodyText: await r.text() };
};

async function run({ route, model, out, port = 8888, key, log = console.log }) {
  if (!['local', 'openrouter'].includes(route) || !model || !out) throw new Error('Usage: node test/ai-exam-run.js local|openrouter <model> <out.json>');
  if (route === 'openrouter' && !key) throw new Error('OPENROUTER_API_KEY is not set.');
  const audit = { append: async () => ({ ok: true }) }; // synthetic models: nothing to log
  const localServer = () => ({ host: '127.0.0.1', port, listenerPorts: [] });
  const sessions = createAiSessions({ audit, app: 'exam', admission: createAiAdmission({ audit, app: 'exam', localServer,
    binding: async () => ({ ...localServer(), value: key }), send: route === 'local' ? send : openRouter(model, key) }) });
  const saved = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : { route, model, results: [] };
  if (saved.route !== route || saved.model !== model) throw new Error(`${out} holds answers from ${saved.route} ${saved.model}. Use another file.`);
  const { questions } = read('key.json');
  let failed = 0;
  for (const q of questions) {
    const M = read(q.model + '.model');
    m.syncFks(M); // as when the app opens the file
    // One document per question, so no answer sees an earlier one. Only the model and the ask text go in.
    const p = await sessions.preview(q.topic, { model: M, provider: 'local', modelName: model.replaceAll('/', ':'), mode: 'ask', question: q.ask });
    const request = p.body && createHash('sha256').update(p.body).digest('hex');
    const old = saved.results.find(r => r.topic === q.topic);
    if (old && old.request === request) { log(`${q.topic}: already answered`); continue; }
    const start = Date.now(), r = p.previewId ? await sessions.send(q.topic, p.previewId) : p;
    if (typeof r.answer !== 'string') { failed++; log(`${q.topic}: FAILED ${r.error}`); continue; }
    saved.results = [...saved.results.filter(x => x !== old), { ...q, request, seconds: Math.round((Date.now() - start) / 1000), answer: r.answer }];
    fs.writeFileSync(out + '.tmp', JSON.stringify(saved, null, 1)); fs.renameSync(out + '.tmp', out); // a stop mid-write keeps the earlier answers
    log(`${q.topic}: answered`);
  }
  log(`${questions.length - failed} of ${questions.length} answered: ${out}`);
  return failed;
}

module.exports = { run };
if (require.main === module) {
  const [route, model, out] = process.argv.slice(2);
  run({ route, model, out, port: Number(process.env.EXAM_PORT || 8888), key: route === 'openrouter' ? process.env.OPENROUTER_API_KEY : undefined })
    .then(failed => { process.exitCode = failed ? 1 : 0; }, e => { console.error(e.message); process.exitCode = 1; });
}
