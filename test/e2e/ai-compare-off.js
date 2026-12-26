const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');

module.exports = test => {
  test('ai compare: E1 fresh profile stays off through Compare and reopen', async () => {
    const ud = tmp(), fixtures = tmp(), dest = path.join(fixtures, 'destination.erm'), source = path.join(fixtures, 'source.erm');
    const model = names => JSON.stringify({ name: 'Compare E1 fixture', target: 'postgres', r: [], e: names.map(n => ({ id: n, n, pn: n, x: 0, y: 0, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] })) });
    fs.writeFileSync(dest, model(['FixtureHarbor']));
    fs.writeFileSync(source, model(['FixtureHarbor', 'FixtureOrchard']));
    assert.deepEqual(fs.readdirSync(ud), [], 'no saved options, providers or consent');
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '0', ER_TEST_COUNT_CLIENT_SOCKETS: '1', HOME: ud } });
    const open = async () => {
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
    };
    const entities = () => page.evaluate(() => M.e.map(e => e.n));
    const off = async stage => {
      assert.equal((await page.evaluate(() => api.optionsGet()))['ai.on'], false, stage);
      assert.equal(await page.locator('#ai-open, #ai-ask, #ai-dlg, #ai-chat, script[src^="ai-"]').count(), 0, stage);
      await page.keyboard.press('F1'); await page.locator('#hc-body').waitFor();
      assert.doesNotMatch(await page.locator('#hc-body').textContent(), /AI Assistant/, stage);
      await page.click('#hc-close'); await cmd(page, 'options');
      assert.doesNotMatch(await page.locator('#opt').textContent(), /AI Assistant/, stage);
      await page.click('#opt-cancel');
      await assert.rejects(page.evaluate(() => api.ai.status('local')), /No handler registered for 'ai:status'/);
      await assert.rejects(page.evaluate(() => api.ai.send(curDoc.id, 'e1')), /No handler registered for 'ai:send'/);
      assert.equal(await app.evaluate(() => process.__clientSockets), 0, `${stage}: main created a network client socket`);
      console.log(`E1 ${stage}: ai.on=false; no Assistant UI; status/send IPC unregistered; 0 main-process network client sockets`);
    };
    try {
      await open(); await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.deepEqual(await entities(), ['FixtureHarbor']);
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      const compared = ['FixtureHarbor', 'FixtureOrchard'];
      assert.deepEqual(await entities(), compared);
      await off('after Compare');

      await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
      await cmd(page, 'closeModel'); await until(page, file => !docs.some(d => d.path === file), dest);
      await open(); assert.deepEqual(await entities(), compared);
      await off('after reopening saved model');
    } finally { await app.close(); }
  });
};