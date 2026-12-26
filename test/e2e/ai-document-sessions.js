const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai history: L4 separate document sessions keep chats and provider history isolated', async () => {
    const ud = tmp(), files = ['first.erm', 'second.erm'];
    const questions = ['What tables are in the model? Orchid question.', 'What columns are in the model? Maple question.'];
    const answers = ['Orchid reply from the local fixture.', 'Maple reply from the local fixture.'];
    const followUp = 'What are the primary keys? Maple follow-up.', followUpAnswer = 'Maple follow-up reply.';
    // Matching schema and IDs keep the history policy unchanged: document identity alone must isolate the turns.
    for (const file of files) fs.writeFileSync(path.join(ud, file), JSON.stringify({ name: file, target: 'postgres', r: [],
      e: [{ id: 't1', n: 'FixtureTable', x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] }));
    const fake = await createProvider();
    let app;
    try {
      fake.script(...answers.map(answer), answer(followUpAnswer));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const openChat = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); };
      const send = async (question, reply) => {
        await chat.getByLabel('Question').fill(question);
        await button('Preview').click();
        await button('Send').waitFor();
        const preview = await chat.getByLabel('Exact request').textContent();
        await button('Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        return preview;
      };
      const tabs = page.locator('#doctabs').getByRole('tab');
      for (const [i, file] of files.entries()) {
        const fullPath = path.join(ud, file);
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [fullPath] });
        await cmd(page, 'open'); await until(page, f => cur === f, fullPath);
        assert.equal(await tabs.count(), i + 1);
        await openChat();
        await send(questions[i], answers[i]);
        await button('Close').click();
      }

      for (const [i, file] of files.entries()) {
        const tab = tabs.filter({ hasText: file });
        await tab.locator('.dtl').click();
        assert.equal(await tab.getAttribute('aria-selected'), 'true');
        await openChat();
        const shown = await chat.innerText();
        for (const own of [questions[i], answers[i]]) assert.ok(shown.includes(own), `${file} retains ${own}`);
        for (const other of [questions[1 - i], answers[1 - i]]) assert.ok(!shown.includes(other), `${file} must not display ${other}`);
        console.log(`L4 ${file}: its own question and answer are visible; neither foreign marker is visible`);
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `l4-${file}.png`) });
        if (i === 0) await button('Close').click();
      }

      assert.equal(fake.count, 2, 'switching documents did not send another request');
      const preview = await send(followUp, followUpAnswer);
      assert.equal(fake.count, 3);
      const wire = fake.requests[2].body;
      assert.deepEqual(wire, Buffer.from(preview));
      for (const own of [questions[1], answers[1], followUp]) assert.ok(wire.includes(own), `second document wire retains ${own}`);
      for (const other of [questions[0], answers[0]]) assert.ok(!wire.includes(other), `second document wire must not send ${other}`);
      console.log('L4 second.erm follow-up: provider bytes match preview, retain the Maple turn, and exclude both Orchid markers');
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
