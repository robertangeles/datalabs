const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T-7: unclassified warning tracks the tables sent after exclusion', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, a: [{ id: `${n}_key`, n: `${n}_id`, t: 'INT', pk: true }] });
    const names = ['FixtureHarbor', 'FixtureShip', 'FixturePier'];
    const held = { ...table('FixtureVault'), sec: { cls: 'restricted' } };
    const model = e => JSON.stringify({ name: 'T-7 fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model(names.map(table)));
    fs.writeFileSync(source, model([...names.map(table), held]));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      assert.equal(await page.evaluate(n => M.e.find(e => e.n === n)?.aiUnknown, held.n), true);

      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const preview = async expected => {
        await capture({ descriptions: true }); // Classification warnings on disclosure review.
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        await require('../helpers').chooseLocal(chat, 'synthetic-model');
        await chat.getByLabel('Question').fill('What tables are in the model?');
        await button('Send').click(); await button('Send').waitFor();
        const group = chat.locator('#ai-unclassified');
        await group.waitFor();
        const warning = await group.innerText();
        assert.equal(warning, `Included without classification (${expected.length} tables): ${expected.join(', ')}`);
        assert.equal(fake.count, 0);
        const body = (await capture()).result.body;
        assert.ok(!body.includes(held.n));
        console.log(`T-7: ${warning}`);
        return body;
      };
      await preview(names);
      await button('Cancel').click(); await button('Collapse').click();
      await page.evaluate(id => openEe(id, 'sec'), names[1]);
      await page.selectOption('#ee [data-p="sec.cls"]', 'restricted');
      await page.click('#ee-ok'); await page.locator('#ee').waitFor({ state: 'hidden' });
      const remaining = [names[0], names[2]];
      const renewed = await preview(remaining);
      fake.script(answer('Model summary.'));
      await button('Send').click(); await chat.getByText('Model summary.', { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body;
      assert.deepEqual(wire, Buffer.from(renewed));
      assert.ok(!wire.includes(names[1]));
      const content = JSON.parse(wire).messages.at(-1).content;
      const catalog = JSON.parse(content.match(/<untrusted_data>\n(.*)\n<\/untrusted_data>/)[1]);
      const sent = catalog.e.map(e => e.n);
      assert.deepEqual(sent, remaining);
      console.log(`T-7: offline request matched renewed preview byte for byte; sent ${sent.join(', ')}`);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
