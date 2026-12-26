// AI Assistant in the page: setup, decline then Turn off, and Help over the setup dialog, in a preview launch only.
const assert = require('assert');
const fs = require('fs');
const { launch, stub, tmp, until, cmd } = require('../helpers');

module.exports = test => {
  test('ai ui: a normal launch shows nothing about AI', async () => {
    delete process.env.ARCHOS_AI_PREVIEW;
    const { app, page } = await launch(tmp());
    await page.keyboard.press('F1');
    assert.strictEqual(await page.locator('#ai-open, #ai-dlg, script[src^="ai-"]').count(), 0);
    assert.doesNotMatch(await page.locator('#hc-body').textContent(), /AI Assistant/);
    await page.click('#hc-close'); await cmd(page, 'options');
    assert.doesNotMatch(await page.locator('#opt').textContent(), /AI Assistant/);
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
    await press('Cloud'); await dlg.getByRole('combobox').selectOption('openai');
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
    assert.strictEqual(await dlg.getByRole('button', { name: 'Save key', exact: true }).count(), 0, 'Local setup must not show Cloud keys');
    await press('Close'); await page.keyboard.press('Escape');

    // Help > Options lists AI Assistant first and opens on it; Local warns that its server may forward data
    await cmd(page, 'options');
    const opt = page.locator('#opt');
    assert.strictEqual(await opt.locator('#opt-nav button').first().textContent(), 'AI Assistant');
    await opt.getByRole('button', { name: 'Cloud', exact: true }).waitFor();
    await opt.getByRole('button', { name: 'Local', exact: true }).click();
    await opt.getByText('may log them or forward them elsewhere').waitFor();
    await opt.getByRole('button', { name: 'Continue', exact: true }).scrollIntoViewIfNeeded();
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-options-${width}.png` });
    await opt.getByRole('button', { name: 'Cancel', exact: true }).first().click();
    // Help over Options offers AI setup again: it returns to the page underneath, never a second setup
    await page.click('#opt-help'); await page.click('#ai-open');
    await page.locator('#hc-dialog').waitFor({ state: 'hidden' });
    await page.waitForTimeout(300); // opening is async
    assert.strictEqual(await dlg.isVisible(), false);
    assert.ok(await opt.isVisible());
    assert.ok(await page.evaluate(() => document.getElementById('opt').contains(document.activeElement)), 'focus stays in Options');
    await page.click('#opt-cancel'); await page.keyboard.press('F1'); await page.click('#ai-open'); // reopened: from the saved ai.on
    // a Turn off that cannot be saved: off in this run, said so on reopening, and retryable
    const dir = await app.evaluate(({ app }) => app.getPath('userData')), get = () => page.evaluate(() => api.optionsGet());
    fs.chmodSync(dir, 0o500);
    try {
      await press('Turn off');
      await says(/could not be saved/);
      assert.strictEqual((await get())['ai.on'], false);
      await press('Close'); await page.keyboard.press('F1'); await page.click('#ai-open');
      await says(/could not be saved/);
    } finally { fs.chmodSync(dir, 0o700); }
    await press('Turn off');
    await says('AI Assistant is off.');
    assert.strictEqual((await get())['ai.unsaved'], undefined);
    await app.close();
  });
};
