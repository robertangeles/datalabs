const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { randomUUID } = require('node:crypto');
const { launch, tmp, trackAiPreviews, until, cmd } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');
const { createBroker } = require('../../ai-install-broker');
const { PROVIDER_TERMS } = require('../../ai-providers');
const { disclosureVersion } = require('../../options-store');

const stamp = version => ({ version, ts: new Date().toISOString() });
const retiredTerms = () => ({ anthropic: stamp(2), google: stamp(4), xai: stamp(1) });

module.exports = test => {
  test('ai install picker: legacy mixed terms leave chat without an automatic provider', async () => {
    const home = tmp(), local = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(home, 'options.json'), JSON.stringify({ 'ai.on': true, 'ai.disclosure': stamp(disclosureVersion),
        'ai.terms': { ...retiredTerms(), local: stamp(1), openai: stamp(PROVIDER_TERMS.openai.version) },
        'ai.localPort': local.port, 'ai.localModel': 'legacy-model' }));
      const started = await launch(home, { env: { HOME: home, ARCHOS_AI_PREVIEW: '1', ARCHOS_AI_SINGLE_INSTALL: '0' } });
      app = started.app;
      const { page } = started;
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), picker = chat.getByLabel('Provider');
      await picker.waitFor();
      assert.equal(await picker.inputValue(), '', 'neither stale Local terms nor retired consent can choose a provider');
      assert.equal(await picker.locator('option[value="anthropic"], option[value="google"], option[value="xai"]').count(), 0);
      assert.equal(await picker.locator('option[value="openai"]').count(), 1, 'current OpenAI consent remains eligible');
      await chat.getByLabel('Question').fill('Which tables are in the model?');
      assert.equal(await chat.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);
      assert.equal(local.connections.length, 0);
      for (const id of Object.keys(retiredTerms())) {
        assert.ok((await page.evaluate(id => api.ai.status(id), id)).error);
        assert.ok((await page.evaluate(id => api.ai.revokeKey(id), id)).error);
        assert.ok((await page.evaluate(id => api.ai.hostedModels(id), id)).error);
      }
      await chat.getByText('Your earlier provider is no longer available. Choose a provider.', { exact: true }).waitFor();
      await picker.selectOption('local');
      assert.equal(await picker.inputValue(), 'local');
    } finally { try { await app?.close(); } finally { await local.close(); } }
  });
  if (process.platform !== 'linux') return;
  for (const mode of ['installed', 'ordinary', 'private']) test(`ai install picker: ${mode} provider options`, async () => {
    const installed = mode === 'installed';
    const home = tmp();
    const ids = ['local', 'openai', 'openrouter'];
    fs.writeFileSync(path.join(home, 'options.json'), JSON.stringify({ 'ai.on': true, 'ai.disclosure': stamp(disclosureVersion),
      'ai.terms': { ...retiredTerms(), ...Object.fromEntries(ids.map(id => [id, stamp(PROVIDER_TERMS[id].version)])) } }));
    const { app, page } = await launch(home, { env: { HOME: home, ARCHOS_AI_PREVIEW: '1', ARCHOS_AI_SINGLE_INSTALL: mode === 'ordinary' ? '0' : '1',
      ARCHOS_AI_SINGLE_OPENROUTER: mode === 'private' ? '1' : '0' } });
    try {
      const expected = ['OpenAI', ...(!installed ? ['OpenRouter'] : [])];
      await until(page, () => !!document.getElementById('ai-open'));
      await page.keyboard.press('F1'); await page.click('#ai-open');
      const setup = page.locator('#ai-dlg');
      assert.deepEqual(await setup.locator('.ai-setup-choices button').allTextContents(), ['Local', ...expected]);
      if (process.env.AI_SHOTS) await setup.screenshot({ path: path.join(process.env.AI_SHOTS, `choices-${mode}.png`) });
      await setup.getByRole('button', { name: 'Close', exact: true }).click();
      await page.keyboard.press('F1');
      await page.getByRole('searchbox', { name: 'Search the help' }).fill('set up a provider');
      await page.locator('#help .hc-row').filter({ hasText: 'AI Assistant: set up a provider' }).click();
      const cloudHelp = await page.locator('#hc-body p').filter({ hasText: /^OpenAI.*:/ }).innerText();
      assert.equal(cloudHelp.includes('OpenRouter'), !installed);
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
      const capture = await trackAiPreviews(app);
      await app.evaluate((_, socket) => {
        const fs = process.getBuiltinModule('node:fs'), net = process.getBuiltinModule('node:net');
        const exists = fs.existsSync, connect = net.createConnection;
        fs.existsSync = file => exists(file === '/run/adl/host' ? socket : file);
        net.createConnection = opts => { if (opts?.path !== '/run/adl/host') throw Error('Unexpected app socket'); return connect({ path: socket }); };
      }, socket);
      await until(page, () => !!document.getElementById('ai-open'));
      const options = page.locator('#opt'), button = (area, name) => area.getByRole('button', { name, exact: true });
      const open = async () => { await cmd(page, 'options'); await button(options, 'OpenRouter').click(); await button(options, 'Continue').click(); };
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
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const review = async text => { await question.fill(text); await question.press('Enter'); await card.waitFor(); return (await capture()).result.body; };
      await model.selectOption('fixture/model');
      await app.evaluate(({ dialog }) => {
        globalThis.fixtureConfirmations = [];
        dialog.showMessageBox = async (_win, { message }) => ({ response: globalThis.fixtureConfirmations.push(message) === 1 ? 0 : 1 });
      });
      await review('Describe the schema'); assert.equal(requests.length, 0);
      await question.press('Enter'); assert.equal(requests.length, 0);
      await button(chat, 'Send').click(); await chat.getByText('Not sent. Nothing left this computer.').waitFor();
      assert.equal(requests.length, 0);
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
      assert.equal(requests[1].body, refusedBody);
      assert.deepEqual(await picker.locator('option:not([value=""])').evaluateAll(nodes => nodes.map(node => node.value)), [provider]);
      for (const id of Object.keys(retiredTerms())) assert.deepEqual(
        await page.evaluate(id => api.ai.acceptTerms(id), id), { error: 'This provider is not available.' });
      for (const id of ['openai', 'local']) assert.deepEqual(
        await page.evaluate(id => api.ai.acceptTerms(id), id), { ok: true });
      await page.evaluate(() => CMDS.askAssistant());
      for (const id of ['openai', 'local']) {
        await picker.selectOption(id);
      }
      assert.equal(requests.length, 2, 'switching does not send or retry');
    } finally { await app?.close(); await broker.close(); }
  });
};
