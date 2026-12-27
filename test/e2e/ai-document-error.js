const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer, status } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai history: E8/L4 isolates provider errors and explicit retry by document', async () => {
    const ud = tmp(), files = ['orchid.erm', 'maple.erm'].map(name => path.join(ud, name));
    const [a, b] = files;
    const orchid = 'What tables are in this model? Orchid question.';
    const maple = 'What columns does this model have? Maple question.';
    const mapleAnswer = 'Maple answer from the loopback provider.';
    const orchidAnswer = 'Orchid recovered answer from the loopback provider.';
    const recovery = /^HTTP 500: Server error\. Wait a moment and send it again\./;
    for (const file of files) fs.writeFileSync(file, JSON.stringify({ name: path.basename(file), target: 'postgres', r: [],
      e: [{ id: 't1', n: 'FixtureTable', x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] }));
    const disk = files.map(file => fs.readFileSync(file));
    const fake = await createProvider();
    let app;
    try {
      fake.script(answer(mapleAnswer), status(500), answer(orchidAnswer));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });

      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const question = chat.getByLabel('Question'), answers = chat.locator('.ai-answer');
      const error = chat.getByRole('status').filter({ hasText: /^HTTP 500/ });
      const openChat = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); await chat.waitFor(); };
      const closeChat = async () => { await button('Collapse').click(); await chat.waitFor({ state: 'hidden' }); };
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, name) }); };
      const tabs = page.locator('#doctabs').getByRole('tab');
      const select = async file => {
        await tabs.filter({ hasText: path.basename(file) }).locator('.dtl').click();
        await until(page, f => cur === f, file);
      };
      const state = () => page.evaluate(() => ({ id: curDoc.id, bytes: snap(), undo: JSON.stringify({ hist, hi }), dirty }));
      const before = new Map();
      for (const file of files) {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await cmd(page, 'open'); await until(page, f => cur === f, file);
        before.set(file, await state());
      }
      assert.equal(await tabs.count(), 2);
      assert.notEqual(before.get(a).id, before.get(b).id);
      const unchanged = async file => assert.deepEqual(await state(), before.get(file), `${path.basename(file)} model and undo unchanged`);
      const preview = async (text, count) => {
        await question.fill(text);
        await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        const wire = await chat.getByLabel('Exact request').textContent();
        assert.ok(wire.includes(text));
        assert.equal(fake.count, count, 'Preview alone must not send');
        return wire;
      };
      const ownTurn = async (prompt, reply) => {
        await answers.getByText(reply, { exact: true }).waitFor();
        assert.equal(await answers.count(), 1, 'exactly one answer in this document');
        await chat.getByText(`You: ${prompt}`, { exact: true }).waitFor();
        await button('Send').waitFor();
      };

      // Complete B first so it has a visible turn to protect from A's failure and recovery.
      await openChat();
      await preview(maple, 0); await button('Send').click();
      await ownTurn(maple, mapleAnswer);
      const bChat = await chat.innerText();
      await closeChat();
      await select(a); await openChat();
      const original = await preview(orchid, 1);
      assert.ok(!original.includes(maple) && !original.includes(mapleAnswer), 'A sends none of B’s history');
      await button('Send').click(); await error.waitFor();
      assert.match(await error.textContent(), recovery);
      assert.equal(await question.inputValue(), orchid);
      assert.equal(await button('Send').isEnabled(), true);
      assert.equal(await button('Send').isVisible(), true);
      assert.equal(await chat.getByRole('heading', { name: 'Check before sending' }).isVisible(), false);
      assert.equal(await answers.count(), 0, 'A has no answer after HTTP 500');
      assert.equal(fake.count, 2, 'A sent once before the recovery action');
      assert.equal(fake.requests[1].behaviour, 'status');
      assert.deepEqual(fake.requests[1].body, Buffer.from(original));
      await unchanged(a);
      await shot('e8-l4-orchid-http-500.png');

      const checkB = async screenshot => {
        await select(b); await openChat();
        assert.equal(await chat.innerText(), bChat, 'B retains only its original transcript and no A error or answer');
        assert.equal(await question.inputValue(), '', 'B does not inherit A’s draft');
        await unchanged(b);
        if (screenshot) await shot(screenshot);
        await closeChat();
      };
      await closeChat(); await checkB();
      assert.equal(fake.count, 2, 'opening B after the failure did not resend');
      console.log('E8/L4 failure: A showed HTTP 500 and Preview guidance; B kept its completed turn. Two requests total (one per document), no automatic resend.');

      await select(a); await openChat();
      // Changing documents clears the editable draft, so re-enter A’s original question. The scope is approved: one press retries.
      await question.fill(orchid);
      assert.equal(fake.count, 2, 'typing alone must not send');
      await button('Send').click();
      await ownTurn(orchid, orchidAnswer);
      assert.equal(fake.count, 3, 'one press, one request');
      assert.equal(await error.isVisible(), false);
      const shown = await chat.innerText();
      assert.ok(!shown.includes(maple) && !shown.includes(mapleAnswer), 'A does not show B’s turn');
      assert.deepEqual(fake.requests[2].body, Buffer.from(original), 'retry sends the original bytes again');
      await button('What was sent').click();
      assert.equal(await chat.getByLabel('Exact request').textContent(), original);
      await unchanged(a);
      await shot('e8-l4-orchid-recovered.png');
      await closeChat(); await checkB('e8-l4-maple-after-retry.png');
      assert.equal(fake.count, 3, 'only the explicit retry sent the third request');
      assert.deepEqual(files.map(file => fs.readFileSync(file)), disk, 'both model files unchanged');
      console.log('E8/L4 retry: exactly one confirmed resend; only A showed its recovered turn. B’s chat and both model snapshots, undo histories and disk files were unchanged.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
