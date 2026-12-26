const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare large deletions: six permitted deletions need a second confirmation; Cancel preserves exact model bytes', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm');
    const columns = Array.from({ length: 6 }, (_, i) => `legacy_${i + 1}`);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.evaluate(names => {
        M.e.push({ id: 'orders', n: 'Orders', x: 0, y: 0, sec: { cls: 'public' }, a: [
          { id: 'order_id', n: 'order_id', t: 'INT', pk: true },
          ...names.map(n => ({ id: n, n, t: 'INT' })),
        ] });
        commit();
      }, columns.slice(0, -1));
      const snapshot = () => page.evaluate(() => snap());
      const sourceModel = JSON.parse(await snapshot());
      const copied = columns.at(-1);
      sourceModel.e[0].a.push({ id: copied, n: copied, t: 'INT' });
      fs.writeFileSync(source, JSON.stringify(sourceModel));

      await page.evaluate(() => CMDS.compare());
      await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next();
      await page.locator('#cw tr[data-rid]').filter({ hasText: copied }).getByLabel('Resolution').selectOption('toCurrent');
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      const before = await snapshot();
      assert.deepEqual(JSON.parse(before).e[0].a.map(a => a.n), ['order_id', ...columns]);
      const history = () => page.evaluate(() => JSON.stringify({ hist, hi }));
      const beforeHistory = await history();

      fake.script(answer(JSON.stringify(columns.map((_, i) => ({ op: 'delAttr', a: `E1.${i + 2}` })))));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill(`Delete these Orders columns: ${columns.join(', ')}.`);
      for (const name of ['Preview', 'Send']) await chat.getByRole('button', { name, exact: true }).click();
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await accept.waitFor();
      assert.deepEqual(await review.locator('tr.destructive th[scope=row]').allTextContents(), columns.map(n => `⚠Drop attribute ${n}`));
      assert.equal(await accept.isEnabled(), false, 'review acknowledgement is required');
      await review.getByRole('checkbox', { name: 'I have reviewed the 6 deletions' }).check();
      await accept.click();
      assert.equal(await snapshot(), before, 'first Accept must not change the post-Compare model');
      const confirm = review.getByRole('dialog', { name: 'Confirm all changes' });
      await confirm.getByRole('button', { name: 'Confirm and accept all' }).waitFor();
      assert.match(await confirm.textContent(), /6 changes including 6 deletions/);
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
      await confirm.waitFor({ state: 'detached' });
      assert.ok(await accept.isVisible(), 'Cancel returns to the proposal review');
      assert.equal(await snapshot(), before, 'Cancel leaves the post-Compare snapshot byte-identical');
      assert.equal(await history(), beforeHistory, 'Cancel does not add an undo step');
      assert.equal(fake.count, 1);
    } finally { try { if (app) await app.close(); } finally { await fake.close(); } }
  });
};
