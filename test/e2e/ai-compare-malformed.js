const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, malformed, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare: E8 malformed JSON shows recovery advice and allows a valid retry without edits', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const control = table('FixtureHarbor'), copied = table('FixtureOrchard');
    const model = e => JSON.stringify({ name: 'Compare retry fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([control])); fs.writeFileSync(source, model([control, copied]));
    const diskBefore = fs.readFileSync(dest);
    const reply = 'The compared model has two tables.';
    const fake = await createProvider();
    let app;
    try {
      fake.script(malformed(), answer(reply));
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
      const modelState = () => page.evaluate(() => ({ bytes: snap(), dirty: document.title.includes('*'), path: cur }));
      const before = await modelState();
      assert.deepEqual(JSON.parse(before.bytes).e.map(e => e.n), [control.n, copied.n]);
      assert.equal(before.dirty, true, 'Compare left an unsaved edit');

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('Describe the compared model');
      await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
      const preview = (await capture()).result.body;
      assert.ok(preview.includes(copied.n), 'preview includes the Compare copy');
      assert.equal(fake.count, 0, 'preview does not transmit');
      await button('Send').click();
      const message = chat.getByRole('status').filter({ hasText: /malformed JSON/ });
      await message.waitFor();
      const displayed = await message.textContent();
      assert.match(displayed, /Preview and send again/i);
      assert.ok(displayed.length <= 300);
      assert.doesNotMatch(await chat.textContent(), /cut off/);
      assert.equal(fake.count, 1, 'no automatic retry');
      assert.equal(fake.requests[0].behaviour, 'malformed');
      assert.deepEqual(fake.requests[0].body, Buffer.from(preview));
      assert.deepEqual(await modelState(), before);
      const events = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line)).filter(row => row.req);
      const failed = events();
      assert.deepEqual(failed.map(row => row.event), ['send', 'error']);
      assert.equal(failed[1].req, failed[0].req);
      assert.equal(failed[1].error, 'server');
      assert.equal(failed[1].http, 200);
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e8-malformed.png') });

      await button('Send').click(); // same approved destination and content: one press sends once
      await chat.getByText(reply, { exact: true }).waitFor();
      assert.equal(fake.count, 2);
      assert.equal((await capture()).result.body, preview, 'retry holds the same model and prompt');
      assert.deepEqual(fake.requests[1].body, Buffer.from(preview));
      assert.deepEqual(events().map(row => row.event), ['send', 'error', 'send', 'answer']);
      assert.deepEqual(await modelState(), before);
      assert.deepEqual(fs.readFileSync(dest), diskBefore);
      console.log(`E8: HTTP 200, audit error=server, ${displayed.length} characters: ${displayed} Retry displayed: ${reply} Snapshot, unsaved state and disk bytes unchanged.`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
