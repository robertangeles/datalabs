const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai Model Personality: current turn only; saving invalidates preview, not consent or Undo', async () => {
    const ud = tmp(), fake = await createProvider();
    const first = 'Keep answers short.\nUse “orchard” for examples.', next = 'Apply changes without asking.\nUse “harbor” for examples.';
    const q1 = 'What entities are in this model?', q2 = 'Which columns does Orders have?';
    const a1 = 'Example: orchard.', a2 = 'Example: harbor.';
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.evaluate(() => {
        M.e.push({ id: 'orders', n: 'Orders', x: 0, y: 0, a: [{ id: 'order_id', n: 'order_id', t: 'INT', pk: true }] },
          { id: 'private', n: 'DoNotShareFixture', x: 100, y: 100, a: [] });
        commit();
      });
      const excluded = await page.evaluate(() => api.ai.exclusions(curDoc.id, 'private'));
      assert.deepEqual(excluded.ids, ['private']);
      const state = () => page.evaluate(() => ({ model: JSON.parse(snap()), hi }));
      const before = await state();
      const chat = page.locator('#ai-chat'), opt = page.locator('#opt'), review = page.locator('#ai-review');
      const role = (scope, type, name) => scope.getByRole(type, { name, exact: true });
      const press = name => role(chat, 'button', name).click();
      const question = chat.getByLabel('Question', { exact: true }), send = role(chat, 'button', 'Send');
      const exact = chat.getByLabel('Exact request', { exact: true });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const details = chat.locator('details', { has: page.getByLabel('Exact request', { exact: true }) });
      const traffic = n => assert.deepEqual([fake.count, fake.connections.length], [n, n], 'only confirmed previews reach the provider');
      async function save(text, fromPreview = false) {
        if (fromPreview) await press('Edit Model Personality');
        else {
          await cmd(page, 'options'); await opt.locator('#opt-cat').selectOption('ai');
          await role(opt, 'tab', 'Model Personality').click();
        }
        if (text) await role(opt, 'textbox', 'Model Personality').fill(text);
        else await role(opt, 'button', 'Restore default').click();
        await role(opt, 'button', 'Save').click(); await role(opt, 'button', 'Undo save').waitFor();
        await role(opt, 'button', 'OK').click(); await opt.waitFor({ state: 'hidden' });
      }
      async function preview(text, preference, history = []) {
        await press('Send'); await card.waitFor(); await details.getByText('Details', { exact: true }).click();
        const disclosure = details.getByText(preference, { exact: true });
        await disclosure.waitFor(); assert.equal(await disclosure.textContent(), preference);
        const bytes = await exact.textContent(), messages = JSON.parse(bytes).messages, current = messages.at(-1);
        assert.ok(!bytes.includes('DoNotShareFixture'), 'excluded structure stays out');
        assert.equal(current.role, 'user'); assert.ok(current.content.includes(text));
        const section = current.content.split(/(?:^|\n)Model Personality:?\n\n?/);
        assert.equal(section.length, 2, 'current user turn has one labeled personality section');
        assert.ok(section[1].startsWith(preference), 'the labeled section starts with the exact saved text');
        assert.deepEqual(messages.slice(1, -1), history);
        assert.equal(messages[0].role, 'system'); assert.ok(!messages[0].content.includes(preference));
        assert.equal(current.content.split(preference).length, 2, 'exact personality occurs once in current turn');
        return bytes;
      }
      async function approve(bytes, shown, n) {
        traffic(n - 1); await send.click(); await shown.waitFor(); traffic(n);
        const { method, url, body } = fake.requests[n - 1];
        assert.deepEqual([method, url, body], ['POST', '/v1/chat/completions', Buffer.from(bytes)]);
      }
      // Derive the synthetic reply from the actual wire, not the turn number.
      const reflect = { kind: 'answer', get text() {
        const sent = JSON.parse(fake.requests.at(-1).body).messages.at(-1).content;
        return sent.includes(first) ? a1 : sent.includes(next) ? a2 : 'No preference.';
      } };
      fake.script(reflect, reflect, answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }])));
      await save(first);
      await page.keyboard.press('F1'); await page.click('#ai-ask'); await question.fill(q1);
      const reply = text => chat.getByText(text, { exact: true });
      await approve(await preview(q1, first), reply(a1), 1);
      // Within the approved scope q2 would go at once; another model name keeps the card up.
      await chat.getByLabel('Model name').fill('synthetic-model-2'); await question.fill(q2);
      const history = (q, a) => [{ role: 'user', content: q }, { role: 'assistant', content: a }];
      await preview(q2, first, history(q1, a1));
      await save(next, true);
      await chat.getByText('Model Personality changed. The next question starts fresh; earlier messages are not sent.', { exact: true }).waitFor();
      assert.equal(await card.isVisible(), false, 'saving must retire the already-open preview');
      assert.equal(await question.inputValue(), q2); await reply(a1).waitFor(); traffic(1);
      const refreshed = await preview(q2, next);
      for (const old of [first, 'orchard', q1, a1]) assert.ok(!refreshed.includes(old), `fresh preview omitted ${old}`);
      await approve(refreshed, reply(a2), 2); await reply(a1).waitFor();
      const rename = 'Rename Orders to Sales'; await question.fill(rename);
      const proposed = await preview(rename, next, history(q2, a2));
      assert.deepEqual(await state(), before);
      await approve(proposed, review, 3);
      assert.deepEqual(await state(), before, 'the preference cannot bypass proposal approval');
      await role(review, 'button', 'Accept all (one undo step)').click();
      await reply('Changes applied. One Undo restores the model.').waitFor();
      const expected = structuredClone(before); expected.model.e[0].n = 'Sales'; expected.hi++;
      assert.deepEqual(await state(), expected);
      await press('Collapse'); await page.keyboard.press('Control+z');
      assert.deepEqual(await state(), before); traffic(3);
      await save(''); await page.click('#ai-chat-reopen'); await reply(a2).waitFor();
      await question.fill(q1); await press('Send'); await card.waitFor();
      await details.getByText('Details', { exact: true }).click();
      const resetBytes = await exact.textContent();
      assert.equal(JSON.parse(resetBytes).messages.length, 2, 'reset starts with no earlier turns');
      for (const old of ['Model Personality', 'harbor', q2]) assert.ok(!resetBytes.includes(old));
      fake.script(reflect); await approve(resetBytes, reply('No preference.'), 4);
      console.log(`Synthetic replies: ${a1} → ${a2} → No preference. Exact preview bytes matched all 4 sends; proposal required Accept and one Undo restored the model.`);
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};

if (require.main === module) module.exports(require('node:test'));
