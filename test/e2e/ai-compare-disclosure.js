const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, assertOnlyModelDiscovery, status } = require('../ai-fakes/provider');
const { disclosureVersion } = require('../../options-store');

module.exports = test => {
  const verifyDisclosure = async prior => {
    const scenario = prior ? 'T-19 renewal' : 'E2';
    const ud = tmp(), target = path.join(ud, 'canal.erm'), source = path.join(ud, 'lock.erm');
    const entity = n => ({ id: n, n, pn: n, x: 0, y: 0, a: [{ id: `${n}_key`, n: 'id', t: 'INT', pk: true }] });
    const write = (file, names) => fs.writeFileSync(file, JSON.stringify({ name: 'E2 synthetic canal', target: 'postgres', e: names.map(entity), r: [] }));
    write(target, ['Canal']); write(source, ['Canal', 'Lock']);
    const fake = await createProvider(), optionsFile = path.join(ud, 'options.json');
    let app;
    try {
      fs.writeFileSync(optionsFile, JSON.stringify({ 'ai.localPort': fake.port, 'ai.on': !!prior, 'ai.disclosure': prior }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const cmd = id => page.evaluate(i => CMDS[i](), id);
      const openTarget = async () => {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [target] });
        await cmd('open'); await until(page, file => cur === file, target);
        await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      };
      const entities = () => page.evaluate(() => M.e.map(e => e.n).sort());
      await openTarget();
      assert.deepEqual(await entities(), ['Canal']);
      await cmd('compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
      await cmd('closeModel'); await until(page, file => !docs.some(d => d.path === file), target);
      await openTarget();
      assert.deepEqual(await entities(), ['Canal', 'Lock'], 'the reopened model contains the Compare merge');

      const settings = () => page.evaluate(() => api.optionsGet());
      const assertOff = async () => {
        const o = await settings();
        assert.equal(o['ai.on'], false, 'prior-version consent must not keep Assistant on');
        assert.deepEqual(o['ai.disclosure'], prior, 'the saved acknowledgement must remain readable');
        assert.deepEqual(o['ai.terms'], {});
      };
      const assertOffline = () => {
        assert.equal(fake.count, 0, 'no provider requests');
        assert.equal(fake.connections.length, 0, 'no provider connections');
      };
      const openHelp = async id => {
        await until(page, button => !!document.getElementById(button), id);
        await page.keyboard.press('F1'); await page.click(`#${id}`);
      };
      await assertOff();
      const before = fs.readFileSync(optionsFile);
      // Drive the real setup UI; only substitute the OS-native message box. Capture exactly what main would display.
      await app.evaluate(({ dialog }) => {
        globalThis.disclosures = [];
        globalThis.acknowledge = false;
        dialog.showMessageBox = async (_win, { message, detail, buttons, defaultId, cancelId }) => {
          globalThis.disclosures.push({ message, detail, buttons, defaultId, cancelId });
          return { response: globalThis.acknowledge ? 1 : cancelId };
        };
      });
      const dialogs = () => app.evaluate(() => globalThis.disclosures);
      await openHelp('ai-open');
      const setup = page.locator('#ai-dlg'), press = name => setup.getByRole('button', { name, exact: true }).click();
      const continueLocal = async () => { await press('Local'); await press('Continue'); };
      await continueLocal();
      await setup.getByText('AI Assistant was not turned on.', { exact: true }).waitFor();
      await assertOff();
      const dismissed = await dialogs();
      assert.deepEqual(dismissed.map(d => d.message), ['Turn on AI Assistant?'], 'setup must stop before provider terms');
      await press('Close');
      await setup.waitFor({ state: 'hidden' });
      assert.deepEqual(fs.readFileSync(optionsFile), before, 'closing setup after dismissal must not write consent');
      const chat = page.locator('#ai-chat');
      if (prior) {
        await page.keyboard.press('F1');
        await page.locator('#ai-open').waitFor();
        assert.equal(await page.getByRole('button', { name: 'Ask AI Assistant', exact: true }).count(), 0);
        await page.evaluate(() => CMDS.askAssistant());
        assert.equal(await chat.isVisible(), false, 'stale consent must not open chat');
        await page.keyboard.press('Escape');
      } else {
        await openHelp('ai-ask');
        await chat.getByText('Set up a provider first: Help, then AI Assistant setup.', { exact: true }).waitFor();
        assert.equal(await chat.getByRole('button', { name: 'Preview', exact: true }).isDisabled(), true);
        await chat.getByRole('button', { name: 'Collapse', exact: true }).click();
      }
      assert.deepEqual(await page.evaluate(() => api.ai.preview({ docId: curDoc.id, model: M, provider: 'local', modelName: 'synthetic-model', question: 'List the tables.' })), { error: 'off' });
      assertOffline();
      console.log(`${scenario} dismissal: merged model reopened, Assistant off, consent ${JSON.stringify(prior)} unchanged, ${prior ? 'chat unavailable' : 'Preview disabled'}, 0 provider connections and requests.`);

      await app.evaluate(() => { globalThis.acknowledge = true; });
      fake.script(status(200, { data: [] }));
      await openHelp('ai-open');
      const acknowledgedAfter = Date.now();
      await continueLocal();
      await setup.getByText('Data terms accepted for the local model.', { exact: true }).waitFor();
      const shown = await dialogs(), disclosure = shown[1];
      assert.deepEqual(shown.map(d => d.message), ['Turn on AI Assistant?', 'Turn on AI Assistant?', 'Accept the data terms for local?']);
      assert.deepEqual(disclosure, dismissed[0]);
      assert.deepEqual(disclosure.buttons, ['Cancel', 'Turn on']);
      assert.equal(disclosure.defaultId, 0);
      assert.equal(disclosure.cancelId, 0);
      assert.match(disclosure.detail, /By default.*question and model structure.*excluding restricted classifications/i);
      assert.match(disclosure.detail, /does not extract database rows or sample values.*saved credentials.*governance or security records.*local paths and connection details/i);
      assert.match(disclosure.detail, /directly from this computer to the provider you choose.*your own account agreement.*Archos receives nothing/i);
      assert.match(disclosure.detail, /must have the right to share the model with that provider.*belongs to a client/i);
      const disk = JSON.parse(fs.readFileSync(optionsFile, 'utf8')), ack = disk['ai.disclosure'];
      assert.equal(disk['ai.on'], true);
      assert.deepEqual(ack, { version: disclosureVersion, ts: new Date(ack.ts).toISOString() });
      assert.ok(Date.parse(ack.ts) >= acknowledgedAfter && Date.parse(ack.ts) <= Date.now(), 'timestamp must come from this acknowledgement');
      assert.deepEqual((await settings())['ai.disclosure'], ack);
      await setup.getByText('No local model found', { exact: true }).waitFor();
      assertOnlyModelDiscovery(fake);
      console.log(`${scenario} acknowledgement: all three disclosure parts presented, stored version=${ack.version} ts=${ack.ts}, exactly one bodyless model lookup and no Send.`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  };
  test('ai compare: E2 first-use disclosure gates setup after reopening the merged model', () => verifyDisclosure(null));
  test('ai compare: T-19 renewed disclosure gates setup after reopening the merged model', () => verifyDisclosure({ version: disclosureVersion - 1, ts: '2025-01-01T00:00:00.000Z' }));
};
