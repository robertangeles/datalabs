// Real Electron with a synthetic TLS provider. No live provider calls.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, tmp, until, trackAiPreviews } = require('../helpers');
const { answer, createProvider, status } = require('../ai-fakes/provider');
const { createTlsProvider } = require('../ai-fakes/tls-provider');

module.exports = test => {
  test('ai chat: one action sends an ordinary hosted question', async () => {
    const ud = tmp(), hosted = await createTlsProvider('trusted'), local = await createProvider(), MODEL = 'gpt-4.1-mini';
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': local.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', ARCHOS_AI_SINGLE_INSTALL: '0', HOME: ud } });
      app = started.app;
      const preview = await trackAiPreviews(app);
      const { page } = started;
      page.setDefaultTimeout(8000);
      await app.evaluate(({ dialog, safeStorage }, { port, ca }) => {
        process.__dialogs = [];
        // Only the send dialog waits for the test; terms and setup dialogs are accepted.
        dialog.showMessageBox = (_w, o) => o.message.startsWith('Send this request') ? new Promise(resolve => process.__dialogs.push({ o, resolve })) : { response: 1 };
        Object.assign(safeStorage, {
          isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
          encryptStringAsync: async t => Buffer.from(t), decryptStringAsync: async b => ({ result: String(b) }),
        });
        // Only the destination changes; the request still crosses the real TLS transport.
        const dns = process.getBuiltinModule('node:dns/promises'), https = process.getBuiltinModule('node:https'), request = https.request;
        let offline = true;
        dns.lookup = async () => {
          if (offline) { offline = false; throw new Error('Synthetic DNS failure'); }
          return [{ address: '93.184.216.34', family: 4 }];
        };
        https.request = o => {
          if (!['api.openai.com', 'openrouter.ai'].includes(o.hostname)) throw new Error('Unexpected hosted destination');
          process.__destinations ??= [];
          process.__destinations.push(o.hostname);
          return request({ ...o, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port, ca });
        };
      }, { port: hosted.port, ca: String(hosted.ca) });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openai')), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openrouter')), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      assert.deepEqual(await page.evaluate(k => api.ai.setKey('openai', k), 'k'.repeat(16)), { ok: true });
      hosted.script(status(401), status(200, { data: [{ id: 'text-embedding-3-small' }] }),
        status(200, { data: [MODEL, 'gpt-4o', 'gpt-5.4-mini', 'gpt-4o-realtime-preview'].map(id => ({ id })) }));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), question = chat.getByLabel('Question'), said = text => chat.getByText(text, { exact: true });
      const provider = chat.getByLabel('Provider');
      const model = chat.getByLabel('Model', { exact: true });
      await said('Could not reach OpenAI. Check your connection.').waitFor();
      assert.equal(hosted.count, 0);
      assert.equal(await model.isDisabled(), true);
      await chat.getByRole('button', { name: 'Try again', exact: true }).click();
      await said('OpenAI refused the saved key.').waitFor();
      assert.equal(await chat.getByRole('button', { name: 'Replace key' }).isVisible(), true);
      await provider.selectOption('openrouter');
      await said('No OpenRouter key saved.').waitFor();
      assert.equal(await provider.locator('option:checked').textContent(), 'OpenRouter (no key)');
      assert.equal(hosted.count, 1, 'missing key never probes with another provider key');
      await provider.selectOption('openai');
      await said('OpenAI listed no models that DataLabs can use.').waitFor();
      await chat.getByRole('button', { name: 'Try again', exact: true }).click();
      await model.locator(`option[value="${MODEL}"]`).waitFor({ state: 'attached' });
      assert.equal(await said('Models listed by OpenAI. Not tested until you send.').count(), 0);
      assert.deepEqual(await model.locator('option').evaluateAll(options => options.map(o => o.value)), ['', MODEL, 'gpt-4o', 'gpt-5.4-mini']);
      await model.selectOption(MODEL);
      assert.deepEqual(hosted.requests.map(({ method, url, body }) => [method, url, body.length]), Array(3).fill(['GET', '/v1/models', 0]));
      hosted.reset();
      await provider.selectOption('openrouter');
      await said('No OpenRouter key saved.').waitFor();
      hosted.script(status(200, { data: [MODEL, 'gpt-4o'].map(id => ({ id })) }));
      await provider.selectOption('openai');
      await model.locator(`option[value="${MODEL}"]`).waitFor({ state: 'attached' });
      assert.equal(await model.inputValue(), MODEL, 'retain the explicit choice before sending');
      hosted.reset();
      const unbound = await page.evaluate(modelName => api.ai.preview({ docId: curDoc.id, model: aiView(M), provider: 'openai',
        mode: 'ask', modelName, question: 'Which tables are in the model?' }), MODEL);
      assert.equal(unbound.error, 'Model list changed. Choose the provider and model again.');
      assert.equal(hosted.count, 0);
      const sentence = 'Which tables are in the model?', card = chat.getByRole('heading', { name: 'Check before sending' });
      const send = chat.getByRole('button', { name: 'Send', exact: true });
      const checkSend = async (fake, modelId, url, reply, action) => {
        const count = fake.count;
        fake.script(answer(reply));
        await action(); await said(reply).waitFor();
        assert.equal(fake.count, count + 1, 'one request per gesture');
        const wire = fake.requests[count];
        assert.deepEqual([wire.method, wire.url, JSON.parse(wire.body).model], ['POST', url, modelId]);
        assert.deepEqual(wire.body, Buffer.from((await preview()).result.body));
        assert.equal(await card.count(), 0);
        assert.equal(await app.evaluate(() => process.__dialogs.length), 0);
        return wire.body.toString();
      };
      const openai = (reply, action) => checkSend(hosted, MODEL, '/v1/chat/completions', reply, action);
      await question.fill(sentence);
      await question.press('Shift+Enter');
      assert.equal(await question.inputValue(), `${sentence}\n`);
      await question.evaluate(el => el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
      await send.evaluate(el => el.click());
      assert.equal(await page.evaluate(() => api.ai.beginSend()), undefined);
      assert.equal(hosted.count, 0);
      const empty = await openai('Synthetic blank answer.', () => question.press('Enter'));
      assert.match(empty, /Which tables are in the model/);

      const names = ['Address', 'Customer', 'Ledger', 'Order Line', 'Sales Order'];
      await page.evaluate(names => {
        for (const [i, n] of names.entries()) M.e.push({ id: `t${i}`, n, x: i * 200, y: 40, a: [] });
        commit();
      }, names);
      await question.fill(sentence);
      const populated = await openai('Five synthetic tables.', async () => {
        await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
      });
      for (const name of names) assert.ok(populated.includes(name), name);
      await question.fill('Which has the shortest name?');
      assert.match(await openai('Synthetic follow-up.', () => send.dblclick()), /Five synthetic tables/);
      assert.equal(await chat.locator('#ai-chat-line').innerText(), `${MODEL} · External · OpenAI`);
      const last = await preview();
      const scripted = await page.evaluate(async ({ request }) => {
        const draft = await api.ai.preview(request);
        return [draft, await api.ai.send(request.docId, draft.previewId), await api.ai.send(request.docId, draft.previewId, 'direct')];
      }, last);
      assert.ok(scripted[0].previewId && !scripted[0].direct);
      for (const result of scripted.slice(1)) assert.equal(result.error, 'Not sent. Use Send in the Assistant.');
      assert.equal(hosted.count, 3);
      assert.deepEqual(await page.evaluate(() => api.ai.exclusions(curDoc.id, 't0')), { ids: ['t0'] });
      await question.fill('Tell me about Address'); await question.press('Enter');
      await said('Not sent. Your question names an excluded object. Remove the name and send again.').waitFor();
      assert.equal(await question.inputValue(), 'Tell me about Address');
      assert.equal(hosted.count, 3);

      await provider.selectOption('local');
      await chat.getByLabel('Model name').fill('synthetic-local');
      await question.fill(sentence);
      assert.doesNotMatch(await checkSend(local, 'synthetic-local', '/v1/chat/completions', 'Synthetic local answer.', () => send.click()), /Address|Five synthetic tables/);
      assert.equal(hosted.count, 3);
      const routedModel = 'synthetic/route';
      assert.deepEqual(await page.evaluate(() => api.ai.setKey('openrouter', 'r'.repeat(16))), { ok: true });
      hosted.script(status(200, { data: [{ id: routedModel, architecture: { input_modalities: ['text'], output_modalities: ['text'] } }] }));
      await provider.selectOption('openrouter');
      await model.selectOption(routedModel);
      await question.fill(sentence);
      await checkSend(hosted, routedModel, '/api/v1/chat/completions', 'Synthetic routed answer.', () => question.press('Enter'));
      assert.equal(await app.evaluate(() => process.__destinations.at(-1)), 'openrouter.ai');

      const beforeCatalog = hosted.count;
      hosted.script(status(200, { data: [{ id: 'gpt-stale' }] })); hosted.pause();
      await provider.selectOption('openai'); await said('Getting models from OpenAI…').waitFor();
      for (let i = 0; i < 100 && hosted.count === beforeCatalog; i++) await new Promise(r => setTimeout(r, 50));
      assert.equal(hosted.count, beforeCatalog + 1);
      assert.deepEqual(await page.evaluate(() => api.ai.revokeKey('openai')), { ok: true });
      hosted.resume(); await said('No OpenAI key saved.').waitFor();
      assert.equal(await model.inputValue(), '');
      assert.equal(await chat.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);
    } finally {
      try { await app?.close(); } finally { await Promise.all([hosted.close(), local.close()]); }
    }
  });
};
