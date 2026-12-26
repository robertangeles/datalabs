// AI Assistant setup controls: key, Local port and Clear log, by mouse and keyboard, in a preview launch only. Synthetic keys.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, tmp, until, cmd } = require('../helpers');

module.exports = test => {
  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai settings: key, port and Clear log at ${width}x${height}`, async () => {
    process.env.ARCHOS_AI_PREVIEW = '1';
    const ud = tmp(), file = path.join(ud, 'secrets.json');
    const unrelated = { 'ai:openai': 'fixture-other', 'db:fixture': 'fixture-db' };
    fs.writeFileSync(file, JSON.stringify(unrelated), { mode: 0o600 });
    const { app, page } = await launch(ud).finally(() => delete process.env.ARCHOS_AI_PREVIEW);
    // Every main dialog is accepted and recorded; the keyring is a stand-in, as CI has none.
    await app.evaluate(({ BrowserWindow, dialog, safeStorage }, [w, h]) => {
      const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      globalThis.asked = [];
      dialog.showMessageBox = async (_win, o) => { globalThis.asked.push(o.message); return { response: 1 }; };
      safeStorage.isAsyncEncryptionAvailable = async () => true;
      safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
      safeStorage.encryptStringAsync = async s => Buffer.from(s).reverse();
      safeStorage.decryptStringAsync = async b => ({ result: Buffer.from(b).reverse().toString(), shouldReEncrypt: false });
    }, [width, height]);
    await until(page, () => !!document.getElementById('ai-open'));
    await page.keyboard.press('F1'); await page.click('#ai-open');
    const dlg = page.locator('#ai-dlg'), button = name => dlg.getByRole('button', { name, exact: true });
    const says = text => dlg.getByText(text, { exact: true }).waitFor();
    const key = dlg.getByLabel('API key'), port = dlg.getByLabel('Local port');
    const status = () => page.evaluate(() => api.ai.status('anthropic'));
    

    await button('Local').click(); await button('Continue').click();

    for (const by of ['mouse', 'keyboard']) {
      const press = async name => { if (by === 'mouse') await button(name).click(); else { await button(name).focus(); await page.keyboard.press('Enter'); } };
      await key.fill(`synthetic-key-${by}`); await press('Save key'); await says('Key saved.');
      assert.strictEqual(await key.inputValue(), '');
      assert.strictEqual((await status()).configured, true);
      assert.ok(!(await page.content()).includes('synthetic-key'));
      await press('Remove key'); await says('Key removed.');
      assert.strictEqual((await status()).configured, false);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), unrelated);
      await port.fill(by === 'mouse' ? '8080' : '8081'); await press('Save port'); await says('Local port saved.');
      await press('Clear log'); await says('Log cleared.');
    }
    await key.fill('synthetic-key-enter'); await key.press('Enter'); await says('Key saved.');
    await port.fill('70000'); await port.press('Enter'); await says('Enter a port from 1 to 65535.');
    await key.press('Enter'); await says('Invalid AI request'); // empty field
    assert.strictEqual((await page.evaluate(() => api.optionsGet()))['ai.localPort'], 8081);
    assert.strictEqual((await app.evaluate(() => globalThis.asked)).filter(m => m === 'Clear the AI log?').length, 2);
    // A typed but unsaved key must not outlive the window, however it is closed.
    for (const close of [() => button('Close').click(), () => page.keyboard.press('Escape')]) {
      await key.fill('synthetic-key-unsaved'); await close();
      await until(page, () => !document.querySelector('#ai-dlg').open && document.querySelector('#ai-dlg input[type=password]').value === '');
      await page.keyboard.press('F1'); await page.click('#ai-open');
    }
    await until(page, () => document.querySelector('#ai-dlg [aria-label="Local port"]')?.value === '8081');
    // The same setup inside Help > Options.
    await button('Close').click(); await cmd(page, 'options');
    await page.locator('#opt input[type=password]').fill('synthetic-key-options'); await page.click('#opt-cancel');
    await until(page, () => !document.querySelector('#opt').open && document.querySelector('#opt input[type=password]').value === '');
    await page.keyboard.press('F1'); await page.click('#ai-open');
    if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-settings-${width}.png` });
    await app.close();
  });
};
