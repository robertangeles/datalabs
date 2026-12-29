// #2172: an ordinary hosted question has one approval, main's dialog. Synthetic TLS fake only; the dialog is the stand-in for the user.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, tmp, until, trackAiPreviews } = require('../helpers');
const { answer, status } = require('../ai-fakes/provider');
const { createTlsProvider } = require('../ai-fakes/tls-provider');

module.exports = test => {
  test('ai chat: an ordinary hosted question asks once, in main\'s dialog (#2172)', async () => {
    const ud = tmp(), hosted = await createTlsProvider('trusted'), MODEL = 'gpt-4o-mini';
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), '{}');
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
          if (o.hostname !== 'api.openai.com') throw new Error('Unexpected hosted destination');
          return request({ ...o, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port, ca });
        };
      }, { port: hosted.port, ca: String(hosted.ca) });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openai')), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('openrouter')), { ok: true });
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
      assert.deepEqual(await model.locator('option').evaluateAll(options => options.map(o => o.value)), ['', 'gpt-4o', MODEL, 'gpt-5.4-mini']);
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
      const dialogs = () => app.evaluate(() => process.__dialogs.map(d => d.o));
      const answerDialog = response => app.evaluate((_e, r) => process.__dialogs.shift().resolve({ response: r }), response);
      const sentence = 'Which tables are in the model?', card = chat.getByRole('heading', { name: 'Check before sending' });
      const line = chat.locator('#ai-chat-line'), receipt = line.getByRole('button', { name: 'What was sent' });
      const destination = `${MODEL} · External · OpenAI`;
      const cancelled = said('Not sent. Nothing left this computer.');
      const checkLine = async state => {
        const actual = [], gaps = {};
        for (const [w, h] of [[1280, 800], [800, 600]]) {
          await app.evaluate(({ BrowserWindow }, [w, h]) => {
            const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
          }, [w, h]);
          await until(page, ([width, height]) => innerWidth === width && innerHeight === height, [w, h]);
          if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, `hosted-${state}-${w}.png`) });
          actual.push([await line.innerText(), await receipt.count()]);
          assert.equal(await chat.getByLabel('Exact request').count(), 0);
          assert.equal(await said('Details').count(), 0);
          assert.doesNotMatch(await chat.innerText(), /last sent|You are asking/);
          if (state === 'cancelled') {
            const statusBox = await cancelled.boundingBox(), inputBox = await question.boundingBox();
            assert.ok(statusBox && inputBox, `status and input visible at ${w}×${h}`);
            gaps[`${w}×${h}`] = inputBox.y - (statusBox.y + statusBox.height);
          }
        }
        assert.deepEqual(actual, [[destination, 0], [destination, 0]], `${state}: ${JSON.stringify(actual)}`);
        if (state === 'cancelled') assert.deepEqual(gaps, { '1280×800': 4, '800×600': 4 }, 'status-to-input gap in CSS px');
      };

      // Cancel sends nothing, and the draft comes back. A held Enter opens one dialog and cannot approve it.
      await question.fill(sentence);
      await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter');
      await said('Waiting for your approval. Nothing has been sent.').waitFor();
      assert.equal(await card.count(), 0, 'no panel card before main\'s dialog');
      const [asked, ...extra] = await dialogs();
      assert.equal(extra.length, 0, 'one dialog');
      assert.equal(asked.message, `Send this request to api.openai.com?\nModel: ${MODEL}. Your model will not change.`);
      assert.deepEqual([asked.buttons, asked.defaultId, asked.cancelId], [['Cancel', 'Send'], 0, 0]);
      assert.equal(asked.detail, 'This leaves your computer:\n• your question\n• DataLabs’ instructions to the model\n• nothing from your model: it is empty');
      await answerDialog(0);
      await said('Not sent. Nothing left this computer.').waitFor();
      assert.equal(await question.inputValue(), sentence);
      assert.equal(hosted.count, 0);

      // One approval sends once; the panel says it is waiting for the model only after the request left.
      hosted.script(answer('Synthetic answer.')); hosted.pause();
      await question.press('Enter');
      await said('Waiting for your approval. Nothing has been sent.').waitFor();
      assert.equal(hosted.count, 0);
      await answerDialog(1);
      await said(`Waiting for ${MODEL}…`).waitFor();
      for (let i = 0; i < 100 && !hosted.count; i++) await new Promise(r => setTimeout(r, 50));
      assert.equal(hosted.count, 1);
      hosted.resume();
      await said('Synthetic answer.').waitFor();
      await said(`Assistant · ${MODEL}`).waitFor();
      assert.equal(hosted.count, 1);
      const wire = JSON.parse(hosted.requests[0].body);
      assert.equal(wire.model, MODEL);
      assert.deepEqual(wire.messages.filter(m => m.role === 'user').map(m => m.content), [sentence]);
      assert.equal(await card.count(), 0);
      assert.equal((await dialogs()).length, 0);
      await checkLine('empty-sent');
      assert.equal((await preview()).result.body, hosted.requests[0].body.toString());
      // A named project with no tables still needs the pre-send review.
      await page.evaluate(() => { M.name = 'Synthetic named project'; });
      await question.fill(sentence); await question.press('Enter');
      await card.waitFor();
      assert.match((await preview()).result.body, /Synthetic named project/);
      assert.equal((await dialogs()).length, 0);
      assert.equal(hosted.count, 1);
      await chat.getByRole('button', { name: 'Send', exact: true }).click();
      await said('Waiting for your approval. Nothing has been sent.').waitFor();
      const [withMetadata] = await dialogs();
      assert.match(withMetadata.detail, /project details, such as the model name/);
      assert.match(withMetadata.detail, /2 earlier messages/);
      assert.doesNotMatch(withMetadata.detail, /bytes|0 model objects|it is empty/);
      await answerDialog(0);
      await said('Not sent. Nothing left this computer.').waitFor();
      assert.equal(hosted.count, 1);

      // A real nonempty send uses the reviewed bytes; a later cancelled request sends nothing.
      const send = chat.getByRole('button', { name: 'Send', exact: true });
      await page.evaluate(() => { M.e.push({ id: 't1', n: 'Orders', x: 40, y: 40, a: [] }); commit(); });
      hosted.script(answer('One table.'));
      await question.press('Enter'); await card.waitFor();
      const tableBody = (await preview()).result.body;
      await send.click();
      await said('Waiting for your approval. Nothing has been sent.').waitFor();
      await answerDialog(1); await said('One table.').waitFor();
      assert.equal(hosted.count, 2);
      assert.deepEqual(hosted.requests[1].body, Buffer.from(tableBody));
      await checkLine('table-sent');

      await page.evaluate(() => { M.e.push({ id: 't2', n: 'Customers', x: 300, y: 40, a: [] }); commit(); });
      await question.fill(sentence); await question.press('Enter'); await card.waitFor(); await send.click();
      await said('Waiting for your approval. Nothing has been sent.').waitFor();
      assert.equal(hosted.count, 2);
      await checkLine('awaiting-approval');
      await answerDialog(0); await cancelled.waitFor();
      assert.equal(hosted.count, 2, 'Cancel must not send the second table');
      await checkLine('cancelled');

      await provider.selectOption('openrouter'); await said('No OpenRouter key saved.').waitFor();
      hosted.script(status(200, { data: [{ id: 'gpt-stale' }] })); hosted.pause();
      await provider.selectOption('openai'); await said('Getting models from OpenAI…').waitFor();
      for (let i = 0; i < 100 && hosted.count < 3; i++) await new Promise(r => setTimeout(r, 50));
      assert.equal(hosted.count, 3);
      assert.deepEqual(await page.evaluate(() => api.ai.revokeKey('openai')), { ok: true });
      hosted.resume(); await said('No OpenAI key saved.').waitFor();
      assert.equal(await model.inputValue(), '');
      assert.equal(await chat.getByRole('button', { name: 'Send', exact: true }).isDisabled(), true);
    } finally {
      try { await app?.close(); } finally { await hosted.close(); }
    }
  });
};
