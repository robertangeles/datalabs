const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai history: K-NET-4 oversized request leaves the other document usable', async () => {
    const ud = tmp(), fake = await createProvider();
    const aQuestion = 'What is in the Orchid model?', aAnswer = 'Orchid has one table.';
    const bQuestion = 'What is in the Maple model?', bAnswer = 'Maple has one table.';
    const followUp = 'What columns does it have?', followUpAnswer = 'Maple has one column.';
    let app;
    try {
      fake.script(answer(bAnswer), answer(aAnswer), answer(followUpAnswer));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });

      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const question = chat.getByLabel('Question'), exact = chat.getByLabel('Exact request');
      const tabs = page.locator('#doctabs').getByRole('tab');
      const files = ['Orchid', 'Maple'].map(name => {
        const file = path.join(ud, `${name}.erm`);
        // Same IDs across documents make a history leak detectable even if all objects are still eligible.
        fs.writeFileSync(file, JSON.stringify({ name, target: 'postgres', r: [], e: [{ id: 't1', n: `${name}Table`, x: 0, y: 0,
          a: [{ id: 'c1', n: `${name}Id`, t: 'INT', pk: true }] }] }));
        return file;
      });
      for (const file of files) {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await cmd(page, 'open'); await until(page, f => cur === f, file);
      }
      assert.equal(await tabs.count(), 2);
      const openChat = async file => {
        await tabs.filter({ hasText: path.basename(file) }).locator('.dtl').click();
        await until(page, f => cur === f, file);
        await page.keyboard.press('F1'); await page.click('#ai-ask'); await chat.waitFor();
        assert.equal(await chat.getByLabel('Provider').inputValue(), 'local');
      };
      const send = async (prompt, reply, count) => {
        await question.fill(prompt);
        await button('Preview').click(); await button('Send').waitFor();
        const preview = await exact.textContent();
        assert.equal(fake.count, count, 'no request before Send');
        assert.equal(fake.connections.length, count, 'no connection before Send');
        await button('Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        assert.equal(fake.count, count + 1);
        assert.equal(fake.connections.length, count + 1);
        assert.deepEqual(fake.requests[count].body, Buffer.from(preview));
        return preview;
      };

      await openChat(files[1]);
      await send(bQuestion, bAnswer, 0);
      await button('Close').click();
      await openChat(files[0]);
      const initial = JSON.parse(await send(aQuestion, aAnswer, 1));
      const oversized = `Explain Orchid padding: ${'é '.repeat(200_000)}OrchidTail.`;
      const current = initial.messages.pop();
      assert.ok(current.content.endsWith(aQuestion));
      initial.messages.push({ role: 'user', content: aQuestion }, { role: 'assistant', content: aAnswer },
        { role: 'user', content: current.content.slice(0, -aQuestion.length) + oversized });
      const full = JSON.stringify(initial), bytes = Buffer.byteLength(full), cap = 600_000;
      assert.ok(full.length < cap && bytes > cap, 'exceed the UTF-8 byte cap, not the character count');

      await question.fill(oversized);
      await button('Preview').click();
      const refusal = chat.getByRole('status').filter({ hasText: /^Request is \d+ bytes/ });
      await refusal.or(button('Send')).waitFor();
      assert.equal(await button('Send').isVisible(), false, 'no sendable (including truncated) preview');
      assert.equal(await refusal.textContent(), `Request is ${bytes} bytes, about ${Math.ceil(bytes / 3.5)} tokens [estimated]; limit ${cap} bytes. Narrow the scope.`);
      assert.equal((await question.inputValue()) === oversized, true, 'draft was not truncated');
      assert.equal(fake.connections.length, 2, 'A refusal opened no provider socket');
      assert.equal(fake.count, 2, 'A refusal sent no request');
      console.log(`K-NET-4 A: ${await refusal.textContent()} No Send, 0 additional connections or requests; full draft retained.`);

      await button('Close').click();
      await openChat(files[1]);
      await chat.getByText(bAnswer, { exact: true }).waitFor();
      const wire = await send(followUp, followUpAnswer, 2);
      const messages = JSON.parse(wire).messages;
      assert.deepEqual(messages.map(m => m.role), ['system', 'user', 'assistant', 'user']);
      assert.deepEqual(messages.slice(1, 3), [{ role: 'user', content: bQuestion }, { role: 'assistant', content: bAnswer }]);
      assert.ok(messages[3].content.endsWith(followUp));
      assert.match(wire, /MapleTable/);
      assert.doesNotMatch(wire, /Orchid/);
      console.log(`K-NET-4 B: ${Buffer.byteLength(wire)} approved bytes received exactly once, with only Maple's prior question and answer; follow-up answered.`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
