// E17 / K-UI-4: explicitly turning off a preview must survive a restart with a saved key.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, tmp } = require('../helpers');

module.exports = test => {
  test('ai preview: E17 Turn off survives restart with a saved key', async () => {
    const ud = tmp(), secrets = path.join(ud, 'secrets.json');
    const start = () => launch(ud, { msgbox: [1], env: { ARCHOS_AI_PREVIEW: '1', ER_TEST_COUNT_CLIENT_SOCKETS: '1', HOME: ud } });
    const first = await start();
    let stored;
    try {
      const { app, page } = first;
      await app.evaluate(({ safeStorage }) => Object.assign(safeStorage, {
        isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
        encryptStringAsync: async s => Buffer.from(s).reverse(),
        decryptStringAsync: async b => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false }),
      }));
      const key = 'synthetic-restart-2468';
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openai')), { ok: true });
      assert.deepEqual(await page.evaluate(k => api.ai.setKey('openai', k), key), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.status('openai')), { configured: true, lastFour: '2468' });
      stored = fs.readFileSync(secrets);
      await page.keyboard.press('F1');
      await page.locator('#ai-ask').waitFor();
      await page.click('#ai-open');
      const setup = page.locator('#ai-dlg');
      await setup.getByRole('button', { name: 'Turn off', exact: true }).click();
      await setup.getByText('AI Assistant is off.').waitFor();
      assert.ok(stored.equals(fs.readFileSync(secrets)), 'Turn off must preserve the saved key');
      assert.equal(await app.evaluate(() => process.__clientSockets), 0, 'first process opened a client socket');
    } finally { await first.app.close(); }

    const { app, page } = await start();
    try {
      assert.equal((await page.evaluate(() => api.optionsGet()))['ai.on'], false);
      assert.ok(stored.equals(fs.readFileSync(secrets)), 'restart must preserve the saved key without enabling AI');
      assert.deepEqual(await page.evaluate(() => api.ai.status('openai')), { error: 'off' });
      assert.deepEqual(await page.evaluate(() => api.ai.preview({ docId: curDoc.id, model: JSON.parse(snap()), provider: 'openai', modelName: 'fixture-model', mode: 'ask', question: 'Describe the model' })), { error: 'off' });
      assert.deepEqual(await page.evaluate(() => api.ai.send(curDoc.id, 'fixture-preview')), { error: 'off' });
      await page.keyboard.press('F1');
      await page.locator('#ai-open').waitFor(); // setup is still reachable; the preview is not simply missing
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-off-restart.png` });
      assert.equal(await page.getByRole('button', { name: 'Ask AI Assistant', exact: true }).count(), 0, 'Help exposes a chat entry after restart');
      await page.click('#ai-guide');
      assert.equal(await page.getByRole('button', { name: 'Ask about this step' }).count(), 0, 'Guide me exposes a chat entry');
      await page.getByRole('button', { name: 'Stop', exact: true }).click();
      await cmd(page, 'reviewModel');
      assert.equal(await page.getByRole('button', { name: 'Ask the AI', exact: true }).count(), 0, 'model review exposes a chat entry');
      await page.keyboard.press('Escape');
      await page.evaluate(() => CMDS.askAssistant());
      assert.equal(await page.locator('#ai-chat').isVisible(), false);
      assert.equal(await page.getByRole('button', { name: 'Send', exact: true }).count(), 0);
      assert.equal(await app.evaluate(() => process.__clientSockets), 0, 'restarted process opened a client socket');
      return 'same profile: off; no chat or Send entry; stub store unchanged; 0 client sockets on both launches';
    } finally { await app.close(); }
  });
};
