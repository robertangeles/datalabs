// Guide me: one step at a time beside the diagram, with Next, Skip, Stop and Back. Preview launch only.
const assert = require('assert');
const { launch, tmp, until } = require('../helpers');

module.exports = test => {
  test('ai guide: a normal launch has no Guide me', async () => {
    const { app, page } = await launch(tmp());
    await page.keyboard.press('F1');
    assert.strictEqual(await page.locator('#ai-guide').count(), 0);
    await app.close();
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai guide: next, skip, stop and resume at ${width}x${height}`, async () => {
    const { app, page } = await launch(tmp(), { env: { ARCHOS_AI_PREVIEW: '1' } });
    await app.evaluate(({ BrowserWindow }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
    }, [width, height]);
    await until(page, () => !!document.getElementById('ai-guide'));
    const body = page.locator('#hc-body'), press = name => body.getByRole('button', { name, exact: true }).click();
    const step = n => body.getByText(`Guide me: step ${n} of 7`).waitFor();
    await page.keyboard.press('F1'); await page.click('#ai-guide'); await step(1);
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-guide-${width}.png` });
    assert.ok(await body.getByRole('button', { name: 'Back', exact: true }).isDisabled());
    await press('Next'); await body.getByText('Add at least two entities.').waitFor();
    const before = await page.evaluate(() => {
      M.e.push({ id: 't1', n: '<i id="bad">Customer</i>', a: [], x: 0, y: 0 }, { id: 't2', n: 'Book Order', a: [], x: 300, y: 0 }); return JSON.stringify(M);
    });
    await press('Next'); await step(2);
    await press('Next'); await body.getByText('No key yet: <i id="bad">Customer</i>, Book Order.').waitFor();
    assert.strictEqual(await page.locator('#hc-body #bad').count(), 0);
    await press('Stop'); assert.ok(await page.locator('#help').isHidden());
    await page.keyboard.press('F1'); await page.click('#ai-guide'); await step(2);
    await press('Back'); await step(1); await press('Next');
    for (let n = 2; n <= 7; n++) { await step(n); await press('Skip'); }
    await body.getByText('You reached the end of the guide').waitFor();
    await press('Start again'); await step(1);
    // The Help article starts it too, and the guide itself never changes the model.
    await page.click('#hc-back'); await body.getByRole('button', { name: /Guide me, step by step/ }).click();
    await press('Start or continue'); await step(1);
    assert.strictEqual(await page.evaluate(() => JSON.stringify(M)), before);
    await app.close();
  });
};
