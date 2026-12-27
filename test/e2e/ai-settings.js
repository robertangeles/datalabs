// AI Assistant setup controls: key, Local port and Clear log, by mouse and keyboard, in a preview launch only. Synthetic keys.
const assert = require('assert'), fs = require('fs'), http = require('node:http'), path = require('path');
const { launch, tmp, until, cmd } = require('../helpers');

module.exports = test => {
  test('ai settings: fresh Local discovery through the pinned demo endpoint', async () => {
    const requests = []; let models = [], ready = false;
    const server = http.createServer(async (req, res) => {
      const chunks = []; for await (const chunk of req) chunks.push(chunk);
      requests.push([req.method, req.url, req.headers.authorization, Buffer.concat(chunks).toString()]);
      if (req.method === 'POST' && !ready) return res.writeHead(503).end();
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(req.method === 'GET'
        ? { data: models.map(id => ({ id })) } : { choices: [{ message: { reasoning_content: 'Synthetic reasoning', content: '' } }] }));
    });
    await new Promise((resolve, reject) => server.once('error', reject).listen(8888, '127.0.0.1', resolve));
    let app;
    try {
      const ud = tmp(), result = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud }, msgbox: [1, 1] });
      app = result.app; const { page } = result;
      if (process.env.AI_SHOTS) await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(800, 600);
      });
      await page.keyboard.press('F1'); await page.click('#ai-open');
      const setup = page.locator('#ai-dlg'), press = name => setup.getByRole('button', { name, exact: true }).click();
      const shot = name => process.env.AI_SHOTS && setup.screenshot({ path: path.join(process.env.AI_SHOTS, `discovery-${name}.png`) });
      const options = () => page.evaluate(() => api.optionsGet());
      assert.equal((await options())['ai.localPort'], 0);
      await press('Local'); await press('Continue');
      await setup.getByText('No local model found', { exact: true }).waitFor({ timeout: 3000 });
      await setup.getByText(/Start your local model app.*load a model/).waitFor();
      assert.equal(await setup.getByLabel('Local port').isVisible(), false);
      await shot('zero');
      models = ['demo/one', 'demo/one', '/bad']; await press('Try again');
      const one = setup.getByRole('radio', { name: 'demo/one', exact: true });
      await one.waitFor(); assert.equal(await one.isChecked(), true);
      assert.equal(await setup.getByRole('radio').count(), 1);
      assert.ok((await page.evaluate(() => api.ai.useLocalModel('not-advertised'))).error);
      await shot('one');
      await press('Use this model');
      await setup.getByText('demo/one did not answer. Wait for it to finish loading, then try again.', { exact: true }).waitFor();
      assert.equal((await options())['ai.localPort'], 0);
      assert.equal((await options())['ai.localModel'], '');
      models = ['demo/one', 'demo/two']; ready = true; await press('Find models');
      const two = setup.getByRole('radio', { name: 'demo/two', exact: true });
      await two.check(); assert.equal(await setup.getByRole('radio').count(), 2);
      await shot('multiple');
      await press('Use this model');
      const chat = page.locator('#ai-chat'); await chat.waitFor();
      assert.equal(await chat.getByLabel('Model name').inputValue(), 'demo/two');
      assert.equal((await options())['ai.localPort'], 8888);
      assert.deepEqual(requests.map(([method, url, auth]) => [method, url, auth]), [
        ['GET', '/v1/models', undefined], ['GET', '/v1/models', undefined], ['POST', '/v1/chat/completions', undefined],
        ['GET', '/v1/models', undefined], ['POST', '/v1/chat/completions', undefined],
      ]);
      const probe = model => ({ model, messages: [{ role: 'user', content: 'Reply OK.' }], max_tokens: 16, stream: false });
      assert.deepEqual(requests.map(([method, , , body]) => method === 'POST' ? JSON.parse(body) : body),
        ['', '', probe('demo/one'), '', probe('demo/two')]);
    } finally { await app?.close(); await new Promise(resolve => server.close(resolve)); }
  });
  test('ai settings DR-26: Local log disclosure is replaced by Cloud terms', async () => {
    const ud = tmp();
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
    try {
      await cmd(page, 'options');
      const opt = page.locator('#opt');
      const press = name => opt.locator('#opt-page').getByRole('button', { name, exact: true }).click();
      const chooseCloud = async () => {
        await press('Cloud');
        await opt.getByLabel('Provider').selectOption('openrouter');
        const disclosure = opt.getByRole('group', { name: 'Cloud data terms' })
          .getByText(/^OpenRouter routes requests to model providers\./);
        await disclosure.waitFor();
        return (await disclosure.innerText()).split('\n')[0];
      };
      const shot = name => process.env.AI_SHOTS && page.screenshot({ path: path.join(process.env.AI_SHOTS, `dr26-${name}.png`) });
      await chooseCloud();
      await press('Cancel');
      await press('Local');
      const local = opt.getByRole('group', { name: 'Local data terms' });
      await local.waitFor();
      const text = await local.innerText();
      const staysLocal = /DataLabs sends requests only to the server on this computer\./;
      const serverLogs = /That local server may log them or forward them elsewhere\. Check its settings\./;
      assert.match(text, staysLocal, 'Local must explain where DataLabs sends requests');
      assert.match(text, serverLogs, 'Local must tell users to check their server settings for logging and forwarding');
      await shot('local');
      console.log(`DR-26 Cloud → Local: ${text.match(staysLocal)[0]} ${text.match(serverLogs)[0]}`);

      await press('Cancel');
      const hosted = await chooseCloud();
      const cloud = await opt.innerText();
      assert.doesNotMatch(cloud, staysLocal, 'Cloud must not retain the Local-only assurance');
      assert.doesNotMatch(cloud, serverLogs, 'Cloud must not retain the Local server log guidance');
      await shot('cloud');
      console.log(`DR-26 Local → Cloud: ${hosted} Local assurance and log guidance absent.`);
    } finally { await app.close(); }
  });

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
    const status = () => page.evaluate(() => api.ai.status('openrouter'));
    const cloud = async () => { await button('Cloud').click(); await dlg.getByLabel('Provider').selectOption('openrouter'); await button('Continue').click(); };
    const shot = name => process.env.AI_SHOTS && page.screenshot({ path: `${process.env.AI_SHOTS}/ai-${name}-${width}.png` });
    await cloud();
    assert.strictEqual(await port.count(), 0, 'Cloud does not show Local controls');
    await says('No saved API key. Connection not tested.');
    await app.evaluate(({ safeStorage }) => {
      globalThis.testEncrypt = safeStorage.encryptStringAsync;
      safeStorage.encryptStringAsync = async () => { throw new Error('Synthetic keyring lock'); };
    });
    await key.fill('synthetic-locked-ring'); await button('Save key').click();
    await says('The key was not saved. Check your OS keyring and try again.');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), unrelated);
    assert.equal(await key.inputValue(), '');
    await app.evaluate(({ safeStorage }) => { safeStorage.encryptStringAsync = globalThis.testEncrypt; });

    for (const by of ['mouse', 'keyboard']) {
      const press = async name => { if (by === 'mouse') await button(name).click(); else { await button(name).focus(); await page.keyboard.press('Enter'); } };
      await key.fill(`synthetic-key-${by}`); await press('Save key'); await says('Key saved.');
      assert.strictEqual(await key.inputValue(), '');
      assert.strictEqual((await status()).configured, true);
      assert.ok(!(await page.content()).includes('synthetic-key'));
      await says('API key saved. Connection not tested.');
      await press('Remove key'); await says('Key removed.');
      assert.strictEqual((await status()).configured, false);
      assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), unrelated);
      await press('Back'); await press('Local'); await press('Continue');
      await dlg.getByText('Advanced', { exact: true }).click();
      await port.fill(by === 'mouse' ? '8080' : '8081'); await press('Save port'); await says('Local port saved.');
      await press('Clear log'); await says('Log cleared.');
      await press('Back'); await cloud();
    }
    await key.fill('synthetic-key-enter'); await key.press('Enter'); await says('Key saved.');
    await says('API key saved. Connection not tested.');
    await key.press('Enter'); await says('Invalid AI request'); // empty field
    assert.strictEqual((await page.evaluate(() => api.optionsGet()))['ai.localPort'], 8081);
    assert.strictEqual((await app.evaluate(() => globalThis.asked)).filter(m => m === 'Clear the AI log?').length, 2);
    // A typed but unsaved key must not outlive the window, however it is closed.
    for (const close of [() => button('Close').click(), () => page.keyboard.press('Escape')]) {
      await key.fill('synthetic-key-unsaved'); await close();
      await until(page, () => !document.querySelector('#ai-dlg').open && document.querySelector('#ai-dlg input[type=password]').value === '');
      await page.keyboard.press('F1'); await page.click('#ai-open'); await cloud();
    }
    await button('Back').click(); await button('Local').click(); await button('Continue').click();
    await dlg.getByText('Advanced', { exact: true }).click();
    await until(page, () => document.querySelector('#ai-dlg [aria-label="Local port"]')?.value === '8081');
    await port.fill('70000'); await port.press('Enter'); await says('Enter a port from 1 to 65535.');
    // The same setup inside Help > Options. Discovery connects only to the saved loopback port.
    await button('Close').click(); await cmd(page, 'options');
    const opt = page.locator('#opt'), press = name => opt.getByRole('button', { name, exact: true }).click();
    await opt.getByRole('button', { name: 'Local', exact: true }).waitFor(); await shot('paths');
    await press('Cloud'); await opt.getByLabel('Provider').selectOption('openrouter'); await press('Continue'); await shot('cloud');
    await page.locator('#opt input[type=password]').fill('synthetic-key-options'); await page.click('#opt-cancel');
    await until(page, () => !document.querySelector('#opt').open && document.querySelector('#opt input[type=password]').value === '');
    const requests = [];
    const server = http.createServer((req, res) => {
      requests.push([req.method, req.url, req.headers.authorization]);
      if (requests.length > 1) return res.writeHead(302, { location: '/not-followed' }).end();
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: [{ id: 'demo/model' }, { id: 'demo/model' }, { id: '/bad' }] }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      await cmd(page, 'options'); await press('Local'); await press('Continue');
      const localPort = opt.getByLabel('Local port'), localModel = opt.getByLabel('Local model name');
      await opt.getByText('Advanced', { exact: true }).click();
      await localPort.fill(String(server.address().port)); await press('Find models');
      await opt.getByText('Save the local port before checking.').waitFor();
      await press('Save port'); await opt.getByText('Local port saved.').waitFor();
      await press('Find models'); await opt.getByRole('radio', { name: 'demo/model', exact: true }).waitFor(); await shot('local');
      assert.equal(await opt.getByRole('radio').count(), 1);
      await press('Find models'); await opt.getByText('No local model found', { exact: true }).waitFor();
      await localModel.fill('fallback-model'); await localModel.press('Enter'); await opt.getByText('Local model saved.').waitFor();
      assert.ok((await page.evaluate(value => api.ai.localModel(value), `fixture/sk-${'a'.repeat(24)}`)).error);
      assert.deepStrictEqual(requests, [['GET', '/v1/models', undefined], ['GET', '/v1/models', undefined]]);
      await page.click('#opt-cancel'); await page.keyboard.press('F1'); await page.click('#ai-ask');
      assert.strictEqual(await page.locator('#ai-chat').getByLabel('Model name').inputValue(), 'fallback-model');
    } finally { await new Promise(resolve => server.close(resolve)); }
    await app.close();
  });
};