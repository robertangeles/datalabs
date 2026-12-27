const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until, cmd, addE } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai document consent T-8: sharing stays with one of two open models', async () => {
    const ud = tmp(), sql = path.join(ud, 'orchard.sql');
    fs.writeFileSync(sql, 'CREATE TABLE orchard (tree_id INTEGER PRIMARY KEY);');
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const describe = d => page.evaluate(d => {
        const e = M.e[0]; e.d = d; markTyped(e); commit('description');
        return { id: curDoc.id, name: e.n, d };
      }, d);
      await addE(page, 'dock_id');
      const built = await describe('Harbor arrival schedule');
      await cmd(page, 'importSql'); await page.selectOption('#isql-platform', 'postgres');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [sql] });
      await page.click('#isql-choose'); await until(page, () => $('isql-path').value);
      await page.click('#isql-ok'); await page.click('#isql-close');
      // A description written after import must be eligible, not filtered by provenance.
      const imported = await describe('Orchard harvest schedule');
      assert.match(imported.name, /orchard/i);
      assert.notEqual(built.id, imported.id);
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const share = chat.getByLabel('Send table and column descriptions typed in DataLabs');
      const switchTab = () => page.click('#doctabs .dtab:not(.on)');
      const preview = async (doc, expected, optIn = false) => {
        assert.equal(await page.evaluate(() => curDoc.id), doc.id);
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        assert.equal(await share.isChecked(), expected);
        if (optIn) await share.check();
        await chat.getByLabel('Model name').fill('synthetic-model');
        await chat.getByLabel('Question').fill('Describe this model.');
        await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        const body = await chat.getByLabel('Exact request').textContent();
        assert.ok(body.includes(doc.name));
        for (const model of [built, imported]) {
          assert.equal(body.includes(model.d), model === doc && (expected || optIn), model.d);
        }
        console.log(`${doc.name}: sharing ${expected}${optIn ? ' -> true' : ''}; own description ${body.includes(doc.d)}, other absent`);
        await button('Cancel').click(); await button('Collapse').click();
      };
      await preview(imported, false);
      await switchTab(); await preview(built, false, true);
      await switchTab(); await preview(imported, false);
      await switchTab(); await preview(built, true);
      // Positive control: the missing marker was withheld by consent, not import rules.
      await switchTab(); await preview(imported, false, true);
      assert.equal(fake.connections.length, 0);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
