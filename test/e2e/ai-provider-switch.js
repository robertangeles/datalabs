const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');
const { createTlsProvider } = require('../ai-fakes/tls-provider');

module.exports = test => {
  test('ai history: E15 provider switch shows new terms and drops earlier turns on the wire', () => run(false));
  test('ai compare E15: switching providers restarts chat and keeps earlier turns local', () => run(true));
  test('ai compare E15: same-provider model change keeps earlier turns exactly once', () => run(true, 'synthetic-alternate'));

  async function run(afterCompare, newModel) {
    const ud = tmp(), local = await createProvider();
    let hosted, app;
    try {
      hosted = await createTlsProvider('trusted');
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': local.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app;
      const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await app.evaluate(({ safeStorage }, { port, ca }) => {
        Object.assign(safeStorage, {
          isAsyncEncryptionAvailable: async () => true, getSelectedStorageBackend: () => 'gnome_libsecret',
          encryptStringAsync: async t => Buffer.from(t), decryptStringAsync: async b => ({ result: String(b) }),
        });
        // Replace the destination only. The hosted request still crosses the real TLS transport.
        const dns = process.getBuiltinModule('node:dns/promises'), https = process.getBuiltinModule('node:https');
        const request = https.request;
        dns.lookup = async () => [{ address: '93.184.216.34', family: 4 }];
        https.request = o => {
          if (o.hostname !== 'api.openai.com') throw new Error('Unexpected hosted destination');
          return request({ ...o, lookup: undefined, hostname: '127.0.0.1', servername: 'localhost', port, ca });
        };
      }, { port: hosted.port, ca: String(hosted.ca) });
      await until(page, () => !!document.getElementById('ai-ask'));
      if (afterCompare) {
        await page.evaluate(() => {
          const table = n => ({ id: n, n, x: 0, y: 0, a: [{ id: n + '_key', n: n + '_id', t: 'INT', pk: true }] });
          M.e.push(table('Harvest'));
          const source = { target: 'postgres', e: [{ ...table('HeldCrop'), sec: { cls: 'restricted' } }], r: [] };
          const schema = m => physicalSchema(m, null, 'postgres', undefined, true);
          const { rows } = CMP.compareModels(schema(M), schema(source), 'postgres');
          const add = rows.find(row => row.b?.ops.some(o => o.op === 'createTable'));
          CMP.setResolution(rows, add.id, 'toCurrent');
          CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); commit();
        });
        assert.equal(await page.evaluate(() => M.e.find(e => e.n === 'HeldCrop')?.aiUnknown), true,
          'Compare must add the restricted table before the first turn');
      }
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const open = async id => { await page.keyboard.press('F1'); await page.click(id); };
      const chat = page.locator('#ai-chat'), setup = page.locator('#ai-dlg');
      const button = (dialog, name) => dialog.getByRole('button', { name, exact: true });
      const pick = chat.getByLabel('Provider');
      const notice = chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.' });
      const audit = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      const preview = async question => {
        await chat.getByLabel('Question').fill(question);
        await button(chat, 'Preview').click();
        await button(chat, 'Send').waitFor();
        return chat.getByLabel('Exact request').textContent();
      };
      const firstQuestion = 'What does the Spring Orchard model represent?';
      const firstAnswer = 'The Spring Orchard model represents fruit inventory.';
      const nextQuestion = 'Which tables are in the model?';
      const nextAnswer = 'Here is the model summary from the second provider.';
      local.script(answer(firstAnswer)); hosted.script(answer(nextAnswer));
      await open('#ai-ask');
      assert.equal(await pick.inputValue(), 'local');
      assert.equal(await pick.locator('option[value=openai]').count(), 0, 'OpenAI is not eligible before terms');
      await chat.getByLabel('Model name').fill('synthetic-model');
      const first = await preview(firstQuestion);
      await button(chat, 'Send').click();
      await chat.getByText(firstAnswer, { exact: true }).waitFor();
      assert.deepEqual(local.requests.map(r => r.body), [Buffer.from(first)]);
      assert.ok(local.requests[0].body.includes(firstQuestion));
      if (newModel) {
        const reply = 'Here is the summary from the alternate local model.';
        assert.equal(JSON.parse(local.requests[0].body).model, 'synthetic-model');
        await chat.getByLabel('Model name').fill(newModel);
        assert.equal(await pick.inputValue(), 'local');
        const second = await preview(nextQuestion);
        assert.equal(await notice.count(), 0, 'changing only the model must not show a restart in preview');
        assert.deepEqual([local.count, hosted.count], [1, 0], 'preview sends nothing');
        local.script(answer(reply));
        await button(chat, 'Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        assert.deepEqual([local.count, hosted.count], [2, 0]);
        const { body: wire, url } = local.requests[1];
        assert.equal(url, '/v1/chat/completions');
        assert.deepEqual(wire, Buffer.from(second));
        const { model, messages } = JSON.parse(wire);
        assert.equal(model, newModel, 'follow-up wire must target the alternate model');
        assert.deepEqual(messages.map(m => m.role), ['system', 'user', 'assistant', 'user'], 'one prior turn must precede the follow-up');
        assert.deepEqual(messages.slice(1, 3).map(m => m.content), [firstQuestion, firstAnswer]);
        assert.ok(messages[3].content.endsWith(nextQuestion));
        for (const turn of [firstQuestion, firstAnswer]) assert.equal(wire.toString().split(turn).length - 1, 1, `one occurrence: ${turn}`);
        assert.equal(await notice.count(), 0, 'no restart notice after the alternate model replies');
        assert.deepEqual(audit().map(r => r.event), ['send', 'answer', 'send', 'answer'], 'no history_dropped audit entry');
        console.log(`DR-15: Local synthetic-model → ${model}; exact preview on wire; prior question and answer once each; no restart notice or history_dropped audit; 2 loopback requests`);
        return;
      }
      const replay = await preview(nextQuestion);
      for (const turn of [firstQuestion, firstAnswer]) assert.ok(replay.includes(turn), `same provider retains: ${turn}`);
      assert.equal(await notice.count(), 0);
      await button(chat, 'Cancel').click(); await button(chat, 'Close').click();

      await open('#ai-open');
      await button(setup, 'Cloud').click();
      await setup.getByLabel('Provider', { exact: true }).selectOption('openai');
      const terms = setup.getByText('OpenAI does not train on API inputs or outputs', { exact: false });
      await terms.waitFor();
      assert.match(await terms.textContent(), /Abuse monitoring logs are normally retained for up to 30 days/);
      assert.equal(hosted.count, 0);
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e15-openai-terms.png') });
      await button(setup, 'Continue').click();
      await setup.getByText('Data terms accepted for OpenAI. No connection was made.', { exact: true }).waitFor();
      await setup.getByLabel('API key', { exact: true }).fill('k'.repeat(16));
      await button(setup, 'Save key').click();
      await setup.getByText('Key saved.', { exact: true }).waitFor();
      await button(setup, 'Close').click();

      await open('#ai-ask');
      await chat.getByText(firstAnswer, { exact: true }).waitFor();
      await pick.selectOption('openai');
      const second = await preview(nextQuestion);
      await notice.waitFor();
      assert.deepEqual([local.count, hosted.count], [1, 0], 'preview and consent send nothing');
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e15-history-dropped.png') });
      await button(chat, 'Send').click();
      await chat.getByText(nextAnswer, { exact: true }).waitFor();
      assert.deepEqual([local.count, hosted.count], [1, 1]);
      const wire = hosted.requests[0].body;
      assert.equal(hosted.requests[0].url, '/v1/chat/completions');
      assert.deepEqual(wire, Buffer.from(second));
      for (const marker of ['Spring Orchard', firstQuestion, firstAnswer]) assert.ok(!wire.includes(marker), `second provider must not receive: ${marker}`);
      assert.ok(wire.includes(nextQuestion));
      assert.deepEqual(JSON.parse(wire).messages.map(m => m.role), ['system', 'user']);
      assert.deepEqual(audit().filter(r => r.event === 'history_dropped').map(r => r.reason), ['provider_changed']);
      console.log('E15: OpenAI terms and restart notice shown; 1 request per fake; second wire equals preview with 0 earlier turns; audit: provider_changed');
    } finally {
      try { await app?.close(); } finally { await Promise.all([local.close(), hosted?.close()]); }
    }
  }
};
