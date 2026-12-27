const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer, status } = require('../ai-fakes/provider');
const { createTlsProvider } = require('../ai-fakes/tls-provider');

module.exports = test => {
  test('ai history: E15 provider switch shows new terms and drops earlier turns on the wire', () => run());
  test('ai history: E15 L4 provider switch across documents shows new terms and drops earlier turns on the wire', () => run({ revisit: true }));
  test('ai compare E15: switching providers restarts chat and keeps earlier turns local', () => run({ afterCompare: true }));
  test('ai compare E15: same-provider model change keeps earlier turns exactly once', () => run({ afterCompare: true, newModel: 'synthetic-alternate' }));

  test('ai history: E15 L4 same-provider model change isolates alternating documents', () => run({ revisit: true, newModel: 'synthetic-alternate' }));
  test('ai chat: Use this model replaces an unsent Cloud preview but leaves a sent request alone', () => run({ localChoice: true }));

  async function run({ afterCompare, newModel, revisit, localChoice } = {}) {
    const ud = tmp(), local = await createProvider();
    let hosted, app;
    try {
      hosted = await createTlsProvider('trusted');
      hosted.catalog('gpt-5-mini');
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': local.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app;
      const capture = await trackAiPreviews(app);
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
      // The dock collapses; provider setup still has its own Close button.
      const button = (dialog, name) => dialog.getByRole('button', { name: dialog === chat && name === 'Close' ? 'Collapse' : name, exact: true });
      const pick = chat.getByLabel('Provider');
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const notice = chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.' });
      const audit = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      const preview = async question => {
        await chat.getByLabel('Question').fill(question);
        await button(chat, 'Send').click();
        await card.waitFor();
        return (await capture()).result.body;
      };
      const firstQuestion = 'What does the Spring Orchard model represent?';
      const firstAnswer = 'The Spring Orchard model represents fruit inventory.';
      const nextQuestion = 'Which tables are in the model?';
      const nextAnswer = 'Here is the model summary from the second provider.';
      local.script(answer(firstAnswer)); hosted.script(answer(nextAnswer));
      const tabs = page.locator('#doctabs').getByRole('tab');
      const switchTo = async file => {
        const tab = tabs.filter({ hasText: file });
        await tab.locator('.dtl').click();
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
      };
      if (revisit) {
        for (const name of ['first.erm', 'second.erm']) {
          const file = path.join(ud, name);
          fs.writeFileSync(file, JSON.stringify({ name, target: 'postgres', r: [],
            e: [{ id: 't1', n: 'FixtureTable', x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] }));
          await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
          await cmd(page, 'open'); await until(page, f => cur === f, file);
        }
        assert.equal(await tabs.count(), 2);
        await switchTo('first.erm');
      } else await page.evaluate(() => { M.name = 'Provider test'; });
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
        const cedarQuestion = 'What does the Cedar Grove model represent?', cedarAnswer = 'Cedar Grove tracks timber.';
        const visit = async file => {
          await button(chat, 'Close').click();
          await switchTo(file);
          await open('#ai-ask');
        };
        assert.equal(JSON.parse(local.requests[0].body).model, 'synthetic-model');
        if (revisit) {
          assert.ok(!first.includes('Cedar Grove'));
          await visit('second.erm');
          local.script(answer(cedarAnswer));
          const cedar = await preview(cedarQuestion);
          assert.equal(local.count, 1);
          await button(chat, 'Send').click();
          await chat.getByText(cedarAnswer, { exact: true }).waitFor();
          assert.deepEqual(local.requests[1].body, Buffer.from(cedar));
          assert.equal(JSON.parse(cedar).model, 'synthetic-model');
          assert.ok(cedar.includes(cedarQuestion) && !cedar.includes('Spring Orchard'));
          await visit('first.erm');
        }
        await chat.getByLabel('Model name').fill(newModel);
        const followUp = async (index, question, reply, prior, foreign) => {
          assert.equal(await pick.inputValue(), 'local');
          const exact = await preview(question);
          assert.equal(await notice.count(), 0, 'changing only the model must not show a restart in preview');
          assert.deepEqual([local.count, hosted.count], [index, 0], 'preview sends nothing');
          local.script(answer(reply));
          await button(chat, 'Send').click();
          await chat.getByText(reply, { exact: true }).waitFor();
          assert.deepEqual([local.count, hosted.count], [index + 1, 0]);
          const { body: wire, url } = local.requests[index];
          assert.equal(url, '/v1/chat/completions');
          assert.deepEqual(wire, Buffer.from(exact));
          const { model, messages } = JSON.parse(wire);
          assert.equal(model, newModel, 'follow-up wire must target the alternate model');
          assert.deepEqual(messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
          assert.deepEqual(messages.slice(1, 3).map(m => m.content), prior);
          assert.ok(messages[3].content.endsWith(question));
          for (const turn of prior) assert.equal(exact.split(turn).length - 1, 1, `one occurrence: ${turn}`);
          assert.ok(!wire.includes(foreign), `unexpected marker: ${foreign}`);
          assert.equal(await notice.count(), 0, 'no restart notice after the alternate model replies');
          console.log(`DR-15: ${model}; ${question} wire matches preview; prior question and answer once each; no ${foreign}`);
        };
        await followUp(revisit ? 2 : 1, 'Which tables are in Spring Orchard?', 'Spring Orchard summary.', [firstQuestion, firstAnswer], 'Cedar Grove');
        if (revisit) {
          await visit('second.erm');
          await followUp(3, 'Which tables are in Cedar Grove?', 'Cedar Grove summary.', [cedarQuestion, cedarAnswer], 'Spring Orchard');
        }
        assert.deepEqual(audit().map(r => r.event), local.requests.flatMap(() => ['send', 'answer']), 'no history_dropped audit entry');
        return;
      }
      // Another model name on the same provider needs the check card, and keeps the history.
      await chat.getByLabel('Model name').fill('synthetic-alternate');
      const replay = await preview(nextQuestion);
      for (const turn of [firstQuestion, firstAnswer]) assert.ok(replay.includes(turn), `same provider retains: ${turn}`);
      assert.equal(await notice.count(), 0);
      await button(chat, 'Cancel').click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      await button(chat, 'Collapse').click();

      const terms = setup.getByText('OpenAI does not train on API inputs or outputs', { exact: false });
      const reviewTerms = async () => {
        await open('#ai-open');
        await button(setup, 'Cloud').click();
        await setup.getByLabel('Provider', { exact: true }).selectOption('openai');
        await terms.waitFor();
        assert.match(await terms.textContent(), /Abuse monitoring logs are normally retained for up to 30 days/);
      };
      const localTurns = revisit ? 2 : 1;
      if (revisit) {
        await switchTo('second.erm');
        await open('#ai-ask');
        const question = 'What does the Cedar Grove model represent?', reply = 'Willow Creek inventory.';
        local.script(answer(reply));
        const other = await preview(question);
        assert.ok(other.includes(question));
        await button(chat, 'Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        assert.deepEqual(local.requests[1].body, Buffer.from(other));
        await button(chat, 'Collapse').click();
        await reviewTerms();
        await button(setup, 'Cancel').click();
        await setup.getByText('Cancelled. Nothing was changed.', { exact: true }).waitFor();
        await button(setup, 'Close').click();
        await switchTo('first.erm');
        await open('#ai-ask');
        await chat.getByText(firstAnswer, { exact: true }).waitFor();
        assert.equal(await pick.locator('option[value=openai]').count(), 0, 'cancel must not enable OpenAI on revisit');
        assert.deepEqual([local.count, hosted.count], [2, 0]);
        await button(chat, 'Collapse').click();
        console.log('E15 L4: cancelled OpenAI terms in second.erm; first.erm still excludes OpenAI; 2 local, 0 hosted requests');
      }
      await reviewTerms();
      assert.equal(hosted.count, 0);
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e15-openai-terms.png') });
      await button(setup, 'Continue').click();
      await setup.getByText('Data terms accepted for OpenAI. No connection was made.', { exact: true }).waitFor();
      await setup.getByLabel('API key', { exact: true }).fill('k'.repeat(16));
      await button(setup, 'Save key').click();
      await setup.getByText('Key saved.', { exact: true }).waitFor();
      await button(setup, 'Close').click();

      if (revisit) {
        await switchTo('second.erm');
        await open('#ai-ask');
        await chat.getByText('Willow Creek inventory.', { exact: true }).waitFor();
        await pick.selectOption('openai');
        await button(chat, 'Collapse').click();
        await switchTo('first.erm');
      }
      await open('#ai-ask');
      await chat.getByText(firstAnswer, { exact: true }).waitFor();
      if (revisit) assert.equal(await pick.inputValue(), 'openai');
      else await pick.selectOption('openai');
      const second = await preview(nextQuestion);
      await notice.waitFor();
      await chat.getByText('To: gpt-5-mini, OpenAI (external service)', { exact: true }).waitFor();
      assert.deepEqual([local.count, hosted.count], [localTurns, 0], 'preview and consent send nothing');
      if (localChoice) {
        const localModel = 'demo/chosen', question = chat.getByLabel('Question'), model = chat.getByLabel('Model name');
        const shot = name => process.env.AI_SHOTS && chat.screenshot({ path: path.join(process.env.AI_SHOTS, `local-choice-${name}.png`) });
        const useLocal = async () => {
          local.script(status(200, { data: [{ id: localModel }] }), answer('OK'));
          await button(chat, 'Collapse').click();
          await open('#ai-open');
          await button(setup, 'Local').click();
          await button(setup, 'Continue').click();
          await setup.getByRole('radio', { name: localModel, exact: true }).waitFor();
          await button(setup, 'Use this model').click();
          await chat.waitFor();
        };
        await button(chat, 'Collapse').click();
        await open('#ai-ask');
        await card.waitFor();
        assert.equal((await capture()).result.body, second, 'ordinary reopen preserves the preview');
        await shot('before');
        await useLocal();
        assert.equal(await pick.inputValue(), 'local', 'the explicit Local choice replaces the waiting Cloud preview');
        await chat.getByText('Cancelled. Nothing was sent.', { exact: true }).waitFor();
        assert.equal(await model.inputValue(), localModel);
        assert.equal(await question.inputValue(), nextQuestion);
        assert.equal(await card.isVisible(), false);
        assert.deepEqual([local.count, hosted.count], [localTurns + 2, 0], 'only discovery and the fixed Local probe ran');
        assert.deepEqual(JSON.parse(local.requests.at(-1).body).messages, [{ role: 'user', content: 'Reply OK.' }]);
        await shot('after');

        await pick.selectOption('openai');
        await chat.getByLabel('Model', { exact: true }).selectOption('gpt-5-mini');
        await preview(nextQuestion);
        hosted.pause();
        await button(chat, 'Send').click();
        await chat.getByText('Waiting for gpt-5-mini…', { exact: true }).waitFor();
        await useLocal();
        assert.equal(await pick.inputValue(), 'openai', 'the in-flight request still belongs to OpenAI');
        await chat.getByText('Waiting for gpt-5-mini…', { exact: true }).waitFor();
        assert.equal(hosted.count, 1);
        hosted.resume();
        await chat.getByText(nextAnswer, { exact: true }).waitFor();
        return;
      }
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e15-history-dropped.png') });
      await button(chat, 'Send').click();
      await chat.getByText(nextAnswer, { exact: true }).waitFor();
      assert.deepEqual([local.count, hosted.count], [localTurns, 1]);
      const wire = hosted.requests[0].body;
      assert.equal(hosted.requests[0].url, '/v1/chat/completions');
      assert.deepEqual(wire, Buffer.from(second));
      for (const marker of ['Spring Orchard', 'Cedar Grove', 'Willow Creek', firstQuestion, firstAnswer]) assert.ok(!wire.includes(marker), `second provider must not receive: ${marker}`);
      assert.ok(wire.includes(nextQuestion));
      assert.deepEqual(JSON.parse(wire).messages.map(m => m.role), ['system', 'user']);
      assert.deepEqual(audit().filter(r => r.event === 'history_dropped').map(r => r.reason), ['provider_changed']);
      console.log(`E15: OpenAI terms and restart notice shown; ${localTurns} local, 1 hosted; hosted wire equals preview with 0 earlier turns; audit: provider_changed`);
    } finally {
      try { await app?.close(); } finally { await Promise.all([local.close(), hosted?.close()]); }
    }
  }
};
