// AI Assistant in the page: setup, decline then Turn off, and Help over the setup dialog, in a preview launch only.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

module.exports = test => {
  test('ai ui: a normal launch shows nothing about AI', async () => {
    delete process.env.ARCHOS_AI_PREVIEW;
    const { app, page } = await launch(tmp());
    await page.keyboard.press('F1');
    assert.strictEqual(await page.locator('#ai-open, #ai-dlg, script[src^="ai-"]').count(), 0);
    assert.doesNotMatch(await page.locator('#hc-body').textContent(), /AI Assistant/);
    await app.close();
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai ui: setup, decline, Turn off and Help at ${width}x${height}`, async () => {
    process.env.ARCHOS_AI_PREVIEW = '1';
    const { app, page } = await launch(tmp()).finally(() => delete process.env.ARCHOS_AI_PREVIEW);
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
    }, [width, height]);
    const ready = async () => { await until(page, () => !!document.getElementById('ai-open')); await page.keyboard.press('F1'); };
    const dlg = page.locator('#ai-dlg'), press = name => dlg.getByRole('button', { name, exact: true }).click();
    const says = text => dlg.getByText(text).waitFor();
    await ready();
    assert.match(await page.locator('#hc-body').textContent(), /AI Assistant: set up a provider/);
    await page.click('#ai-open');

    // accept "Turn on", decline the terms, then turn it off
    await app.evaluate(({ dialog }) => { let n = 0; dialog.showMessageBox = async () => ({ response: n++ ? 0 : 1 }); });
    await press('Hosted'); await dlg.getByRole('combobox').selectOption('openai');
    await press('Help'); // Help opens over the setup, which keeps the choice
    assert.match(await page.locator('#hc-dialog[open] #hc-body h3').textContent(), /set up a provider/);
    await page.click('#hc-close');
    assert.strictEqual(await dlg.getByRole('combobox').inputValue(), 'openai');
    await press('Continue');
    await says('AI Assistant is on, but the data terms for OpenAI were not accepted.');
    await stub(app, 'showMessageBox', { response: 1 });
    await press('Turn off');
    await says('AI Assistant is off.');
    await press('Local'); await press('Continue');
    await says('Data terms accepted for the local model. No connection was made.');
    await dlg.getByRole('button', { name: 'Turn off', exact: true }).waitFor();
    await press('Close'); await page.keyboard.press('F1'); await page.click('#ai-open'); // reopened: from the saved ai.on
    await press('Turn off');
    await says('AI Assistant is off.');
    await app.close();
  });
};
