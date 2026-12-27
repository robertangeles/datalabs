const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { launch, tmp, until, cmd } = require('../helpers');
const { createBroker } = require('../../ai-install-broker');
const { PROVIDER_TERMS } = require('../../ai-providers');
const { disclosureVersion } = require('../../options-store');

module.exports = test => {
  if (process.platform !== 'linux') return;
  for (const mode of ['installed', 'ordinary', 'private']) test(`ai install picker: ${mode} provider options`, async () => {
    const installed = mode === 'installed';
    const home = tmp(), stamp = version => ({ version, ts: new Date().toISOString() });
    const ids = ['anthropic', 'openai', 'google', 'xai', 'openrouter'];
    fs.writeFileSync(path.join(home, 'options.json'), JSON.stringify({ 'ai.on': true, 'ai.disclosure': stamp(disclosureVersion),
      'ai.terms': Object.fromEntries(ids.map(id => [id, stamp(PROVIDER_TERMS[id].version)])) }));
    const { app, page } = await launch(home, { env: { HOME: home, ARCHOS_AI_PREVIEW: '1', ARCHOS_AI_SINGLE_INSTALL: mode === 'ordinary' ? '0' : '1',
      ARCHOS_AI_SINGLE_OPENROUTER: mode === 'private' ? '1' : '0' } });
    try {
      const expected = ['Anthropic', 'OpenAI', 'Google', 'xAI', ...(!installed ? ['OpenRouter'] : [])];
      await until(page, () => !!document.getElementById('ai-open'));
      await page.keyboard.press('F1'); await page.click('#ai-open');
      const setup = page.locator('#ai-dlg');
      await setup.getByRole('button', { name: 'Cloud', exact: true }).click();
      assert.deepEqual(await setup.getByLabel('Provider').locator('option').allTextContents(), expected);
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      await page.keyboard.press('F1');
      await page.getByRole('searchbox', { name: 'Search the help' }).fill('set up a provider');
      await page.locator('#help .hc-row').filter({ hasText: 'AI Assistant: set up a provider' }).click();
      const cloudHelp = await page.locator('#hc-body p').filter({ hasText: /^Cloud:/ }).innerText();
      assert.match(cloudHelp, /choose a provider, then a model/i);
      await page.keyboard.press('Escape');
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const picker = page.locator('#ai-chat').getByLabel('Provider');
      await picker.waitFor();
      assert.deepEqual(await picker.locator('option:not([value=""])').evaluateAll(options => options.map(o => o.value)), ids.filter(id => !installed || id !== 'openrouter'));
    } finally { await app.close(); }
  });
  test('ai install picker: private broker storage, consent and reply', async () => {
    const home = tmp(), socket = path.join(tmp(), 'host'), requests = [], slots = new Map();
    const provider = 'openrouter', oldKey = randomUUID(), brokerKey = randomUUID();
    let locked = false, readFailed = false, refused = false;
    const broker = createBroker({ openRouter: true, run: async (args, input) => {
      const id = args.at(-1);
      assert.deepEqual(args.slice(-4), ['app', 'archos-datalabs-single-install', 'provider', id]);
      if (locked || (readFailed && id === provider)) return { code: 1, stderr: 'fixture failure' };
      if (args[0] === 'store') { slots.set(id, input); return { code: 0 }; }
      return slots.has(id) ? { code: 0, stdout: slots.get(id) } : { code: 1 };
    }, catalog: async id => ({ models: id === provider ? ['fixture/model', 'fixture/other-model'].map(id => ({ id, name: id })) : [] }), send: async (id, { path, body, onSent }, binding) => {
      requests.push({ id, path, body, host: binding.host, correctKey: binding.value === brokerKey });
      onSent();
      return refused ? { status: 401, bodyText: JSON.stringify({ error: { message: brokerKey } }) }
        : { status: 200, bodyText: JSON.stringify({ choices: [{ message: { content: 'Synthetic answer from OpenRouter.' }, finish_reason: 'stop' }] }) };
    } });
    await broker.serve(socket);
    let app;
    try {
      const env = { HOME: home, DBUS_SESSION_BUS_ADDRESS: `unix:path=${home}/no-bus`, ARCHOS_AI_PREVIEW: '1' };
      const ordinary = await launch(home, { env: { ...env, ARCHOS_AI_SINGLE_INSTALL: '0' }, msgbox: [1] });
      app = ordinary.app;
      await app.evaluate(({ safeStorage }) => {
        process.getBuiltinModule('node:os').networkInterfaces = () => ({ fixture: [{ internal: false }] });
        safeStorage.isAsyncEncryptionAvailable = async () => true;
        safeStorage.getSelectedStorageBackend = () => 'gnome_libsecret';
        safeStorage.encryptStringAsync = async s => Buffer.from(s).reverse();
        safeStorage.decryptStringAsync = async b => ({ result: Buffer.from(b).reverse().toString() });
      });
      await until(ordinary.page, () => !!document.getElementById('ai-open'));
      assert.deepEqual(await ordinary.page.evaluate(async key => { await api.ai.enable(); await api.ai.acceptTerms('openrouter'); return api.ai.setKey('openrouter', key); }, oldKey), { ok: true });
      assert.equal((await ordinary.page.evaluate(() => api.ai.status('openrouter'))).configured, true);
      await app.close(); app = undefined;
      const legacy = path.join(home, 'secrets.json'), before = fs.readFileSync(legacy);
      const { app: preview, page } = await launch(home, { env: { ...env, ARCHOS_AI_SINGLE_INSTALL: '1', ARCHOS_AI_SINGLE_OPENROUTER: '1' }, msgbox: [1] });
      app = preview;
      await app.evaluate((_, socket) => {
        const fs = process.getBuiltinModule('node:fs'), net = process.getBuiltinModule('node:net');
        const exists = fs.existsSync, connect = net.createConnection;
        fs.existsSync = file => exists(file === '/run/adl/host' ? socket : file);
        net.createConnection = opts => { if (opts?.path !== '/run/adl/host') throw Error('Unexpected app socket'); return connect({ path: socket }); };
      }, socket);
      await until(page, () => !!document.getElementById('ai-open'));
      const options = page.locator('#opt'), button = (area, name) => area.getByRole('button', { name, exact: true });
      const open = async () => { await cmd(page, 'options'); await button(options, 'Cloud').click(); await options.getByLabel('Provider').selectOption(provider); await button(options, 'Continue').click(); };
      const close = () => page.click('#opt-cancel');
      await open(); await options.getByText(/^No saved API key/).waitFor();
      assert.deepEqual(fs.readFileSync(legacy), before, 'ordinary preview storage remains untouched');
      const key = options.getByLabel('API key');
      for (const [unavailable, failed, copy] of [[true, false, /Secure storage is unavailable/], [false, true, /Could not check secure storage/]]) {
        await close(); locked = unavailable; readFailed = failed; await open();
        await options.getByText(copy).waitFor(); assert.equal(await key.isDisabled(), true);
        assert.equal(await button(options, 'Save key').isDisabled(), true);
      }
      await close(); readFailed = false;
      slots.set(provider, brokerKey); // Preseed only the authorised broker fixture, never copy the ordinary key.
      await open(); await button(options, 'Replace key').waitFor();
      assert.deepEqual(await page.evaluate(() => api.ai.status('openrouter')), { configured: true });
      assert.equal(await key.inputValue(), ''); assert.equal(requests.length, 0);
      if (process.env.AI_SHOTS) for (const [w, h] of [[1280, 800], [800, 600]]) {
        await app.evaluate(({ BrowserWindow }, [w, h]) => {
          const win = BrowserWindow.getAllWindows()[0]; win.setMinimumSize(w, h); win.setContentSize(w, h);
        }, [w, h]);
        await options.screenshot({ path: path.join(process.env.AI_SHOTS, `openrouter-options-${w}.png`) });
      }
      await close(); await page.keyboard.press('F1'); await page.click('#ai-ask');
      await page.evaluate(() => { M.e.push({ id: 'fixture', n: 'FixtureTable', x: 0, y: 0, a: [] }); commit(); });
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), model = chat.getByLabel('Model', { exact: true });
      const picker = chat.getByLabel('Provider');
      assert.equal(await picker.inputValue(), provider);
      const card = chat.getByRole('heading', { name: 'Check before sending' }), request = chat.getByLabel('Exact request');
      const review = async text => { await question.fill(text); await question.press('Enter'); await card.waitFor(); return request.textContent(); };
      const receipt = button(chat, 'What was sent');
      await model.selectOption('fixture/model');
      await app.evaluate(({ dialog }) => {
        globalThis.fixtureConfirmations = [];
        dialog.showMessageBox = async (_win, { message }) => ({ response: globalThis.fixtureConfirmations.push(message) === 1 ? 0 : 1 });
      });
      await review('Describe the schema'); assert.equal(requests.length, 0);
      await question.press('Enter'); assert.equal(requests.length, 0);
      await button(chat, 'Send').click(); await chat.getByText('Not sent. Nothing left this computer.').waitFor();
      assert.equal(requests.length, 0);
      assert.equal(await receipt.isVisible(), false);
      const body = await review('Describe the schema');
      await button(chat, 'Send').click(); await chat.getByText('Synthetic answer from OpenRouter.').waitFor();
      assert.deepEqual(requests, [{ id: provider, path: '/api/v1/chat/completions', body, host: 'openrouter.ai', correctKey: true }]);
      assert.deepEqual(await app.evaluate(() => globalThis.fixtureConfirmations.map(s => s.split('\n')[0])), ['Send this request to openrouter.ai?', 'Send this request to openrouter.ai?']);
      refused = true;
      await model.selectOption('fixture/other-model'); // A new destination scope needs another check card.
      const refusedBody = await review('What is a primary key?'); await button(chat, 'Send').click();
      await chat.getByText(/provider refused the API key/).waitFor(); assert.equal(requests.length, 2);
      assert.ok(!(await chat.innerText()).includes(brokerKey));
      assert.equal(await question.inputValue(), 'What is a primary key?');
      await receipt.click();
      assert.equal(await request.textContent(), refusedBody, 'a written 401 replaces the prior receipt');
      assert.equal(requests[1].body, refusedBody);
      assert.deepEqual(await picker.locator('option:not([value=""])').evaluateAll(nodes => nodes.map(node => node.value)), [provider]);
      for (const id of ['anthropic', 'openai', 'google', 'xai', 'local']) assert.deepEqual(
        await page.evaluate(id => api.ai.acceptTerms(id), id), { ok: true });
      await page.evaluate(() => CMDS.askAssistant());
      for (const id of ['anthropic', 'openai', 'google', 'xai', 'local']) {
        await picker.selectOption(id);
        assert.equal(await receipt.isVisible(), false);
      }
      assert.equal(requests.length, 2, 'switching does not send or retry');
    } finally { await app?.close(); await broker.close(); }
  });
};
