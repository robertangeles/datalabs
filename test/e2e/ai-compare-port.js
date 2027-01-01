const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare: E16 changed local port requires fresh confirmation and preserves edits when unreachable', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const control = table('FixtureHarbor'), copied = table('FixtureOrchard');
    const model = e => JSON.stringify({ name: 'Compare port fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([control])); fs.writeFileSync(source, model([control, copied]));
    const disk = fs.readFileSync(dest), first = await createProvider();
    let app, second;
    try {
      second = await createProvider();
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': first.port }));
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
      const state = () => page.evaluate(() => ({ bytes: snap(), dirty: document.title.includes('*'), path: cur }));
      const before = await state();
      assert.deepEqual(JSON.parse(before.bytes).e.map(e => e.n), [control.n, copied.n]);
      assert.equal(before.dirty, true);

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await chat.getByLabel('Question').fill('Describe the compared model');
      await capture({ descriptions: true }); // Exercise the remaining disclosure review.
      const preview = async port => {
        await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        const { result } = await capture();
        assert.equal(result.localEndpoint, `127.0.0.1:${port}`);
        assert.ok(result.body.includes(copied.n));
      };
      const offline = () => assert.deepEqual([first.connections.length, second.connections.length, second.count], [0, 0, 0]);
      await preview(first.port);
      assert.deepEqual(await page.evaluate(port => api.ai.port(port), second.port), { ok: true });
      await button('Send').click();
      await chat.getByText('Not sent. Send it again.', { exact: true }).waitFor();
      offline();
      // For Local, the destination preview's Send/Cancel controls are the confirmation.
      await preview(second.port); await button('Cancel').click();
      await chat.getByText('Cancelled. Nothing was sent.', { exact: true }).waitFor();
      offline();
      console.log('E16: stale Send refused; preview targeted the changed loopback port; Cancel left both fakes at zero connections and the new fake at zero requests.');

      await preview(second.port); offline();
      await second.close();
      await button('Send').click();
      await chat.getByText('Provider is unreachable', { exact: true }).waitFor();
      assert.equal(await chat.locator('.ai-answer').count(), 0);
      assert.deepEqual(await state(), before);
      assert.deepEqual(fs.readFileSync(dest), disk);
      offline();
      console.log('E16: Send to closed port showed Provider is unreachable; no answer; unsaved Compare snapshot, dirty flag, path and file unchanged.');
    } finally {
      try { await app?.close(); } finally { await Promise.all([first.close(), second?.close()]); }
    }
  });
};
