// run: node --test test/ai-exam-run.pretest.js: the exam runner on the fake provider. Loopback only.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { run } = require('./ai-exam-run.js'), { createProvider, answer, status } = require('./ai-fakes/provider'), { fakeKey } = require('./ai-fakes/fake-key');
const key = require('./fixtures/ai/exam/key.json'), N = key.questions.length;

test('every question is sent without the key, answers are saved beside it, and a second run resumes', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-')), out = path.join(dir, 'a.json'), p = await createProvider();
  t.after(async () => { await p.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const go = extra => run({ route: 'local', model: 'fake', out, port: p.port, log: () => {}, ...extra });
  const saved = () => JSON.parse(fs.readFileSync(out, 'utf8')).results;

  p.script(answer('first'), status(500)); p.fallback(answer('later'));
  assert.equal(await go(), 1, 'the refused question is reported');
  assert.equal(p.requests.length, N); assert.equal(saved().length, N - 1);
  key.questions.forEach((q, i) => {
    const body = p.requests[i].body.toString(), { messages } = JSON.parse(body);
    assert.equal(messages.length, 2, 'no earlier turn');
    assert.ok(messages[1].content.endsWith(q.ask), q.topic);
    for (const secret of [q.fault, q.pass]) assert.ok(!messages.some(x => x.content.includes(secret)), q.topic + ' leaks the key');
  });

  assert.equal(await go(), 0);
  assert.equal(p.requests.length, N + 1, 'only the unanswered question is sent again');
  const first = saved().find(r => r.topic === key.questions[0].topic);
  assert.equal(first.answer, 'first'); assert.equal(first.pass, key.questions[0].pass);

  const stale = JSON.parse(fs.readFileSync(out, 'utf8')); stale.results[0].request = 'old brief';
  fs.writeFileSync(out, JSON.stringify(stale));
  assert.equal(await go(), 0);
  assert.equal(p.requests.length, N + 2, 'a changed request is asked again'); assert.equal(saved().length, N);
  await assert.rejects(go({ model: 'other' }), /Use another file/);
});

test('OpenRouter gets the real model name; its key reaches only the header', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'exam-')), out = path.join(dir, 'a.json'), secret = fakeKey(), sent = [], lines = [];
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  t.mock.method(globalThis, 'fetch', async (url, o) => { sent.push({ url, ...o }); return new Response(JSON.stringify({ choices: [{ message: { content: `echo ${secret}` } }] })); });
  assert.equal(await run({ route: 'openrouter', model: 'maker/strong', out, key: secret, log: x => lines.push(x) }), 0);
  assert.equal(sent.length, N);
  assert.equal(sent[0].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(JSON.parse(sent[0].body).model, 'maker/strong'); assert.equal(sent[0].headers.authorization, `Bearer ${secret}`);
  assert.ok(!(fs.readFileSync(out, 'utf8') + lines + sent.map(s => s.body)).includes(secret));
  await assert.rejects(run({ route: 'openrouter', model: 'maker/strong', out }), /OPENROUTER_API_KEY is not set/);
});
