const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cmd, launch, tmp, until } = require('../helpers');

module.exports = test => {
  test('ai settings: Model Personality editing and persistence', async () => {
    const ud = tmp(), saved = 'Use singular entity names.\nExplain trade-offs.';
    const file = path.join(ud, 'ai-personality.json');
    const withPersonality = async (check, enable = false) => {
      const { app, page } = await launch(ud, { msgbox: [1], env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      try {
        if (enable) assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
        await cmd(page, 'options');
        const opt = page.locator('#opt'), role = (kind, name) => opt.getByRole(kind, { name, exact: true });
        await role('tab', 'AI Assistant').click();
        const tab = role('tab', 'Model Personality'), box = role('textbox', 'Model Personality');
        await tab.click({ timeout: 5000 });
        await box.and(page.locator(':enabled')).waitFor();
        if (enable && process.env.AI_SHOTS) for (const [width, height] of [[1280, 800], [800, 600]]) {
          await app.evaluate(({ BrowserWindow }, [w, h]) => {
            const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
          }, [width, height]);
          await opt.screenshot({ path: path.join(process.env.AI_SHOTS, `personality-${width}.png`) });
        }
        await check({ page, tab, box, button: name => role('button', name),
          focused: () => box.and(page.locator(':focus')).waitFor({ timeout: 3000 }),
          status: async (text, error = false) => {
            const message = opt.getByText(text, { exact: true });
            await message.waitFor();
            assert.equal(await message.evaluate(el => el.classList.contains('err')), error, text);
          }, ok: () => opt.locator('#opt-ok').click() });
      } finally { await app.close(); }
    };
    await withPersonality(async ({ page, tab, box, button, focused, status, ok }) => {
      const save = button('Save'), discard = button('Discard changes');
      assert.equal(await box.inputValue(), '');
      assert.ok(await save.isDisabled()); assert.ok(await discard.isDisabled());
      await box.fill(saved); await discard.press('Enter'); await focused();
      await box.fill(saved); await ok();
      await status('Save or discard your changes first.', true);
      assert.equal(await tab.getAttribute('aria-selected'), 'true');
      assert.equal(await box.inputValue(), saved);
      const tooLong = 'x'.repeat(2001);
      await box.fill(tooLong); await status('Keep it to 2000 characters or fewer.', true);
      assert.ok(await page.getByText('2001 / 2000', { exact: true }).evaluate(el => el.classList.contains('err')));
      assert.equal(await box.inputValue(), tooLong); assert.ok(await save.isDisabled());
      await discard.click(); assert.equal(await box.inputValue(), '');
      await status('Not set. Nothing extra is sent.');
      await box.fill(saved); await save.press('Enter'); await status('Saved.'); await button('Undo save').waitFor(); await focused();
    }, true);
    await withPersonality(async ({ page, box, button, focused, status }) => {
      assert.equal(await box.inputValue(), saved);
      const restore = button('Restore default'), undo = button('Undo save');
      assert.equal(await undo.count(), 0, 'Undo save must not survive closing Options');
      await restore.click(); await status('Default restored in the box. Save to apply.');
      assert.equal(await box.inputValue(), '');
      await button('Discard changes').click(); assert.equal(await box.inputValue(), saved);
      await restore.click(); await button('Save').click(); await undo.press('Enter');
      await until(page, ([el, expected]) => el.value === expected, [await box.elementHandle(), saved]);
      await focused();
    });
    await withPersonality(async ({ box, button, status }) => {
      assert.equal(await box.inputValue(), saved);
      await box.fill('password: fixture-only-125'); await button('Save').click();
      await status('Remove the key or password, then save.', true);
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')), saved);
      await button('Discard changes').click(); assert.equal(await box.inputValue(), saved);
      fs.renameSync(file, file + '.previous'); fs.mkdirSync(file);
      try {
        await box.fill('Use a different voice.'); await button('Save').click();
        await status('Could not save. Your last saved version is still in use.', true);
        await button('Discard changes').click(); assert.equal(await box.inputValue(), saved);
      } finally { fs.rmdirSync(file); fs.renameSync(file + '.previous', file); }
      await button('Restore default').click(); await button('Save').click(); await button('Undo save').waitFor();
    });
    await withPersonality(async ({ box }) => assert.equal(await box.inputValue(), ''));
    fs.writeFileSync(file, '{');
    await withPersonality(async ({ box, button, status }) => {
      assert.equal(await box.inputValue(), '');
      await status('Your saved Model Personality could not be read. It is not being sent.', true);
      await button('Restore default').click(); await button('Save').click(); await status('Saved.');
      assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')), '');
    });
  });
};