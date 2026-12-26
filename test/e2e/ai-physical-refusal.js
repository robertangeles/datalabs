const assert = require('node:assert/strict');
const { launch, stub, tmp, until } = require('../helpers');

module.exports = test => {
  test('ai chat F18: independent physical edits stop before proposal review', async () => {
    const { app, page } = await launch(tmp(), { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable();
        await api.ai.acceptTerms('local');
        applyModel({ ...M, e: [{ id: 't1', n: 'Room', x: 0, y: 0, a: [{ id: 'c1', n: 'RoomCode', t: 'INT', pk: true }] }], r: [] });
      });
      await page.selectOption('#viewmode', 'physical');
      await until(page, () => VIEW === 'physical');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.evaluate(() => CMDS.makeIndependent());
      await until(page, () => isOwned(M));
      await stub(app, 'showMessageBox', { response: 1 });

      // snap() includes both the logical root and the independent physical lists.
      const state = () => page.evaluate(() => ({ bytes: snap(), hist, hi }));
      const before = await state();
      assert.ok(before.hi > 0, 'making the model independent left an undo step');
      await page.keyboard.press('F1');
      await page.click('#ai-ask');
      const chat = page.locator('#ai-chat');
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Mode', { exact: true }).selectOption('propose');
      await chat.getByLabel('Question').fill('Rename Room to Chamber');
      await chat.getByRole('button', { name: 'Preview', exact: true }).click();
      await chat.getByText('Changes can be proposed only for the logical model.', { exact: true }).waitFor();
      assert.equal(await chat.getByRole('button', { name: 'Send', exact: true }).count(), 0);
      assert.equal(await page.locator('#ai-review').count(), 0);
      assert.equal(await page.getByRole('button', { name: /^Accept all/ }).count(), 0);
      assert.deepEqual(await state(), before);
      return `F18: physical rename refused; no Send, candidate or Accept. Logical + physical (${Buffer.byteLength(before.bytes)} bytes) and Undo history unchanged.`;
    } finally { await app.close(); }
  });
};
