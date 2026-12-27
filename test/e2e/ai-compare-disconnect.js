const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, dropMidBody, badContentType, answer } = require('../ai-fakes/provider');

module.exports = test => {
  const partial = 'Interrupted orchard answer';
  for (const [scenario, response, rejected] of [
    ['dropped response', dropMidBody(partial), partial],
    ['wrong Content-Type', badContentType('text/html'), 'wrong type'],
  ]) test(`ai compare: E8 ${scenario} shows no answer and allows manual retry`, async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const control = table('FixtureHarbor'), copied = table('FixtureOrchard');
    const model = e => JSON.stringify({ name: 'Compare disconnect fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([control])); fs.writeFileSync(source, model([control, copied]));
    const complete = 'Complete orchard answer after retry.';
    const fake = await createProvider();
    let app;
    try {
      fake.script(response, answer(complete));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [control.n]);
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [control.n, copied.n]);

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const question = chat.getByLabel('Question'), prompt = 'Describe the compared model';
      const answers = chat.locator('.ai-answer');
      const audit = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse).filter(row => row.req);
      const prefix = response.kind === 'drop' ? 'disconnect' : 'content-type';
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `e8-${prefix}-${name}.png`) }); };
      await chat.getByLabel('Model name').fill('synthetic-model'); await question.fill(prompt);
      await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
      const reviewed = (await capture()).result.body;
      assert.ok(reviewed.includes(copied.n), 'preview includes the Compare copy');
      assert.equal(fake.connections.length, 0, 'preview did not connect');
      await button('Send').click();
      const error = chat.getByText('HTTP request failed', { exact: true });
      await error.waitFor();
      assert.equal(await answers.count(), 0);
      assert.equal(await page.locator('#ai-review').isVisible(), false);
      assert.ok(!(await chat.textContent()).includes(rejected), 'rejected answer text is not shown');
      assert.equal(await question.inputValue(), prompt, 'retry retains the question');
      assert.ok(await button('Send').isEnabled());
      assert.equal(fake.count, 1, 'no automatic retry');
      const [first] = fake.requests;
      assert.equal(first.behaviour, response.kind);
      if (response.kind === 'drop') assert.ok(first.bytesSent > Buffer.byteLength(partial), 'an answer body was sent before the disconnect');
      assert.deepEqual(first.body, Buffer.from(reviewed));
      const failed = audit();
      assert.deepEqual(failed.map(row => row.event), ['send', 'error']);
      assert.equal(failed[1].req, failed[0].req);
      assert.equal(failed[1].error, 'server');
      await shot('error');
      console.log(`E8: Compare copy sent to loopback; ${scenario} (${response.type || first.bytesSent + ' bytes'}), zero answers or proposals, one correlated audit error=server.`);

      assert.equal(fake.count, 1, 'no resend before the user presses Send');
      await button('Send').click(); // same approved destination and content: one press sends once
      await answers.getByText(complete, { exact: true }).waitFor();
      assert.equal((await capture()).result.body, reviewed, 'failed turn did not enter history');
      assert.equal(await answers.count(), 1);
      assert.ok(!(await chat.textContent()).includes(rejected));
      assert.equal(await page.locator('#ai-review').isVisible(), false);
      assert.equal(await error.count(), 0);
      assert.equal(fake.count, 2);
      assert.equal(fake.requests[1].behaviour, 'answer');
      assert.deepEqual(fake.requests[1].body, Buffer.from(reviewed));
      const retried = audit();
      assert.deepEqual(retried.map(row => row.event), ['send', 'error', 'send', 'answer']);
      assert.notEqual(retried[2].req, failed[0].req);
      assert.equal(retried[3].req, retried[2].req);
      await shot('retry');
      console.log('E8: one manual Send made exactly one new request; only the complete retry answer appeared and audit recorded a separate successful turn.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
