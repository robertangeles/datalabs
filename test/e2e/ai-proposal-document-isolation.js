const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai proposal: pending rename stays with its original document', async () => {
    const ud = tmp(), files = ['original.erm', 'copy.erm'].map(file => path.join(ud, file));
    const fixture = JSON.stringify({ name: 'Identical model', target: 'postgres', r: [],
      e: [{ id: 't1', n: 'FixtureOrders', x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] });
    for (const file of files) fs.writeFileSync(file, fixture);
    const fake = await createProvider();
    let app;
    try {
      const proposal = answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'FixtureSales' }]));
      fake.script(proposal, proposal);
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      for (const file of files) {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await cmd(page, 'open'); await until(page, f => cur === f, file);
        await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      }
      const tabs = page.locator('#doctabs').getByRole('tab');
      assert.equal(await tabs.count(), 2);
      const switchTo = async file => {
        await tabs.filter({ hasText: path.basename(file) }).locator('.dtl').click();
        await until(page, f => cur === f, file);
      };
      const state = () => page.evaluate(() => ({ id: curDoc.id, view: VIEW, bytes: snap(), undo: JSON.stringify({ hist, hi }) }));
      const copy = await state();
      await switchTo(files[0]);
      // Give A a distinct redo entry without changing the current model bytes.
      await page.evaluate(() => { M.e[0].n = 'FixtureEarlierEdit'; commit(); CMDS.undo(); });
      const original = await state();
      assert.notEqual(original.id, copy.id);
      assert.equal(original.view, 'logical');
      assert.equal(copy.view, 'logical');
      assert.equal(original.bytes, copy.bytes, 'matching snapshots make document identity decisive');
      assert.notEqual(original.undo, copy.undo, 'the histories must independently survive refusal');

      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const review = page.locator('#ai-review'), accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      const requestRename = async () => {
        await chat.getByLabel('Mode', { exact: true }).selectOption('propose');
        await chat.getByLabel('Question').fill('Rename FixtureOrders to FixtureSales');
        await button('Preview').click(); await button('Send').click();
        await accept.waitFor();
        assert.ok(await accept.isEnabled());
        assert.match(await review.innerText(), /FixtureOrders.*FixtureSales/s);
      };
      await requestRename();
      assert.deepEqual(await state(), original, 'review is pending, not applied');
      // The modal normally blocks tab changes. Exercise a stale review using the real document transition below that guard.
      assert.equal(await page.evaluate(() => activate(docs.find(d => d.id !== curDoc.id))), false);
      await page.evaluate(() => { const other = docs.find(d => d.id !== curDoc.id); leave(); enter(other); });
      assert.deepEqual(await state(), copy, 'the matching copy is active before the click');
      await accept.click();
      const outcome = chat.getByText(/The model changed after this proposal was made|Changes applied/);
      await outcome.waitFor();
      assert.deepEqual(await state(), copy, 'B snapshot, undo and redo are unchanged');
      assert.equal(await outcome.textContent(), 'The model changed after this proposal was made. Ask again.');
      await button('Close').click();
      await switchTo(files[0]);
      assert.deepEqual(await state(), original, 'A snapshot, undo and redo are unchanged');
      console.log('K-APPLY-4 / L4: Accept refused with the identical copy active; both snapshots and undo/redo histories unchanged.');

      await page.keyboard.press('F1'); await page.click('#ai-ask');
      await requestRename(); await accept.click();
      await chat.getByText('Changes applied. One Undo restores the model.', { exact: true }).waitFor();
      assert.equal(await page.evaluate(() => M.e[0].n), 'FixtureSales');
      assert.equal(fake.count, 2);
      console.log('Control: a fresh proposal on its original document applied the rename.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
