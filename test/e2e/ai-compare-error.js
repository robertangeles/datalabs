const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { status } = require('../ai-fakes/provider');
const { fakeKey } = require('../ai-fakes/fake-key');
const { createTlsProvider } = require('../ai-fakes/tls-provider');

module.exports = test => {
  test('ai compare: E8 provider 401 shows recovery advice and audits only the error class', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const entity = (id, n) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${id}key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const control = entity('harbor', 'FixtureHarbor'), copied = entity('orchard', 'FixtureOrchard');
    const write = (file, e) => fs.writeFileSync(file, JSON.stringify({ name: 'Compare error fixture', target: 'postgres', e, r: [] }));
    write(dest, [control]); write(source, [control, copied]);
    const key = fakeKey(), marker = 'Provider diagnostic E8', response = { error: { message: `${marker}: key ${key} refused` } };
    const fake = await createTlsProvider('trusted');
    let app;
    try {
      fake.script(status(401, response));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app;
      const { page } = started;
      page.setDefaultTimeout(8000);
      await app.evaluate(({ safeStorage }, { port, ca }) => {
        Object.assign(safeStorage, {
          isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
          encryptStringAsync: async text => Buffer.from(text), decryptStringAsync: async buffer => ({ result: String(buffer) }),
        });
        // Keep real TLS validation while replacing the hosted destination with loopback.
        const dns = process.getBuiltinModule('node:dns/promises'), https = process.getBuiltinModule('node:https');
        const request = https.request;
        dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
        https.request = options => {
          if (options.hostname !== 'api.openai.com') throw new Error('Unexpected hosted destination');
          return request({ ...options, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port, ca });
        };
      }, { port: fake.port, ca: String(fake.ca) });

      const command = id => page.evaluate(i => CMDS[i](), id);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await command('open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [control.n]);
      await command('compare');
      await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      assert.ok(await page.evaluate(name => M.e.some(e => e.n === name), copied.n));

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openai')), { ok: true });
      assert.deepEqual(await page.evaluate(k => api.ai.setKey('openai', k), key), { ok: true });
      fake.catalog('gpt-5-mini');
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Provider').selectOption('openai');
      await chat.getByLabel('Model', { exact: true }).selectOption('gpt-5-mini');
      await chat.getByLabel('Question').fill('Describe the compared model');
      await button('Send').click(); await button('Send').waitFor();
      assert.equal(fake.count, 0, 'preview is offline');
      await button('Send').click();
      await chat.getByText('HTTP 401: the provider refused the API key. Check the key in AI Assistant setup.', { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      assert.ok(fake.requests[0].headers.authorization === `Bearer ${key}`, 'the error body echoes the dummy key on the wire');
      assert.equal(fake.requests[0].behaviour, 'status');
      assert.ok(fake.requests[0].body.includes(copied.n), 'the request used the compared model');

      const audit = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8');
      for (const [where, text] of [['UI', await page.locator('body').textContent()], ['audit', audit]]) {
        assert.ok(!text.includes(key) && !text.includes(marker), `${where} must omit the dummy key and provider diagnostic`);
      }
      const events = audit.trim().split('\n').map(line => JSON.parse(line)).filter(row => row.req);
      assert.deepEqual(events.map(row => row.event), ['send', 'error']);
      const [send, { v, ts, app: version, event, req, provider, model, ...detail }] = events;
      assert.equal(req, send.req);
      assert.deepEqual(detail, { error: 'auth', http: 401, bytes_in: Buffer.byteLength(JSON.stringify(response)) });
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e8-provider-401.png') });
      await button('Collapse').click(); await chat.waitFor({ state: 'hidden' });
      console.log('E8: Compare copy reached the loopback provider; recovery advice visible; neither marker nor dummy key in UI/audit; audit error=auth (numeric HTTP status and byte count only).');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
