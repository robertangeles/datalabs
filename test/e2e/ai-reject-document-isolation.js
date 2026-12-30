const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, nameEntity, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai proposal E11/L4: rejected rename stays dismissed across document switches', async () => {
    const ud = tmp(), files = ['orders.erm', 'products.erm'];
    for (const file of files) fs.writeFileSync(path.join(ud, file), JSON.stringify({ name: file, target: 'postgres', r: [],
      e: [{ id: 't1', n: 'FixtureTable', x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] }));
    const fake = await createProvider();
    let app;
    try {
      const bQuestion = 'Which columns belong to FixtureProducts?', bAnswer = 'Products have a FixtureKey.';
      const aQuestion = 'Rename FixtureOrders to FixtureSales.';
      fake.script(answer(bAnswer), answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'FixtureSales' }])));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });

      const state = () => page.evaluate(() => ({ id: curDoc.id, bytes: snap(), hist: [...hist], hi }));
      const baseline = [];
      for (const [i, file] of files.entries()) {
        const fullPath = path.join(ud, file);
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [fullPath] });
        await cmd(page, 'open'); await until(page, f => cur === f, fullPath);
        await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
        const before = await state();
        await page.locator('#cv g[data-e="t1"]').click();
        await nameEntity(page, i === 0 ? 'FixtureOrders' : 'FixtureProducts');
        const edited = await state();
        assert.equal(edited.hi, before.hi + 1, `${file} must have a real Undo entry`);
        baseline.push(edited);
      }
      const [a, b] = baseline;
      assert.notEqual(a.id, b.id);
      assert.notDeepEqual(a.hist, b.hist);
      const switchTo = async i => {
        await page.locator('#doctabs').getByRole('tab').filter({ hasText: files[i] }).locator('.dtl').click();
        await until(page, f => cur === f, path.join(ud, files[i]));
        assert.deepEqual(await state(), baseline[i], `${files[i]}: exact snapshot, Undo history and cursor`);
      };
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      const openChat = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); await chat.waitFor(); };
      const closeChat = async () => { await press('Collapse'); await chat.waitFor({ state: 'hidden' }); };
      const send = async question => {
        await chat.getByLabel('Question').fill(question);
        await press('Send');
      };
      const conversation = () => chat.locator('p').filter({ hasText: /^You: / }).or(chat.locator('article.ai-answer')).allTextContents();
      await openChat(); await send(bQuestion);
      await chat.getByText(bAnswer, { exact: true }).waitFor();
      const bConversation = await conversation();
      assert.equal(bConversation.length, 2);
      assert.equal(bConversation[0], `You: ${bQuestion}`);
      assert.ok(bConversation[1].includes(bAnswer));
      await closeChat();

      await switchTo(0); await openChat(); await send(aQuestion);
      await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
      assert.equal(fake.count, 1, 'only Products sent before confirming the Orders edit');
      await press('Send');
      await review.waitFor();
      assert.match(await review.innerText(), /FixtureOrders.*FixtureSales/s);
      await review.getByRole('button', { name: 'Reject', exact: true }).click();
      await chat.getByText('Rejected. Your model has not changed.', { exact: true }).waitFor();
      await closeChat();

      for (const i of [1, 0]) {
        await switchTo(i); await openChat();
        assert.equal(await review.count(), 0, `${files[i]}: no pending proposal after reopening chat`);
        assert.equal(await chat.getByRole('heading', { name: 'Check before sending' }).count(), 0, `${files[i]}: no pending send`);
        assert.equal(await chat.getByRole('button', { name: /^(Cancel|Stop)$/ }).count(), 0, `${files[i]}: nothing to cancel`);
        const shown = await conversation();
        if (i === 1) assert.deepEqual(shown, bConversation, 'B retains exactly its own conversation');
        else assert.ok(shown.every(turn => !turn.includes(bQuestion) && !turn.includes(bAnswer)), 'A does not show B’s conversation');
        assert.deepEqual(await state(), baseline[i], `${files[i]}: opening chat leaves snapshot and Undo unchanged`);
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `e11-${files[i]}.png`) });
        await closeChat();
      }
      assert.equal(fake.count, 2, 'reopening either chat sends no request');
      return 'Rejected the rename in A and closed chat; B → A showed no pending review or check card. Both exact snapshots, Undo histories and cursors were unchanged. B retained its exact conversation, with no B turn in A and only the two explicit requests.';
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};
