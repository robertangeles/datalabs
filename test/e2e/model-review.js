// Review My Model: the preview button lists planted faults worst first; a normal launch has no button.
const assert = require('assert');
const fs = require('fs'), path = require('path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('review model: planted faults are listed worst first, for the model and a selection', async () => {
    process.env.ARCHOS_AI_PREVIEW = '1';
    const { app, page } = await launch(tmp()).finally(() => delete process.env.ARCHOS_AI_PREVIEW);
    await page.waitForFunction(() => !!CMDS.reviewModel);
    await page.evaluate(() => {
      const col = (id, n, pk) => ({ id, n, t: 'INTEGER', pk });
      M.e.push({ id: 'a', n: 'Orders', x: 40, y: 40, a: [col('a1', 'id', true)] }, { id: 'b', n: 'Orders', x: 300, y: 40, a: [col('b1', 'id', true)] },
        { id: 'c', n: 'Loose', x: 560, y: 40, a: [col('c1', 'note', false)] });
      commit(); draw(); document.querySelector('#bar [data-cmd=reviewModel]').click();
    });
    const rows = () => page.locator('#review-dlg li > p:first-child').allTextContents();
    let got = await rows();
    assert.ok(/^Error · Checked fact: Two entities map to table/.test(got[0]), JSON.stringify(got));
    assert.ok(got.some(x => /^Warning .*Loose has no primary key/.test(x)), JSON.stringify(got));
    assert.ok(/Why: .*\n?/.test(await page.locator('#review-dlg li').first().textContent()));
    await page.screenshot({ path: process.env.REVIEW_SHOT || require('path').join(tmp(), 'review.png') });
    await page.evaluate(() => { document.getElementById('review-dlg').close(); sel = 'c'; CMDS.reviewModel(); });
    got = await rows();
    assert.ok(got.length && got.every(x => x.includes('Loose')), JSON.stringify(got));
    await page.evaluate(() => {
      const col = (id, n, pk) => ({ id, n, t: 'INTEGER', pk });
      document.getElementById('review-dlg').close();
      M.e.push({ id: 'o', n: 'Order', x: 40, y: 300, a: [col('o1', 'id', true)] }, { id: 'oi', n: 'Order Item', x: 300, y: 300, a: [col('oi1', 'note', false)] },
        { id: 'n', n: 'Note', x: 560, y: 300, a: [col('n1', 'id', true)] });
      M.naming = { style: 'snake', requireTerms: true };
      commit(); draw(); sel = 'o'; multi.clear?.(); CMDS.reviewModel();
    });
    got = await rows();
    assert.ok(got.length === 3 && got.every(x => /Order\b/.test(x) && !x.includes('Order Item')), JSON.stringify(got));
    await page.evaluate(() => { document.getElementById('review-dlg').close(); sel = 'n'; CMDS.reviewModel(); });
    got = await rows();
    assert.ok(got.length && got.every(x => !x.includes('Order Item')), JSON.stringify(got));
    // the test changed the model, so closing asks to save; answer "discard"
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await app.close();
  });

  test('review model: AI opinion is listed below the checked facts, one fix is accepted and undone', async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!CMDS.reviewModel);
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        const col = (id, n, pk) => ({ id, n, t: 'INTEGER', pk });
        M.e.push({ id: 'a', n: 'Orders', x: 40, y: 40, a: [col('a1', 'id', true)] }, { id: 'c', n: 'Stuff', x: 300, y: 40, a: [col('c1', 'note', false)] });
        commit(); draw(); CMDS.reviewModel();
      });
      const review = page.locator('#review-dlg'), chat = page.locator('#ai-chat'), press = (where, name) => where.getByRole('button', { name, exact: true }).click();
      const names = () => page.evaluate(() => M.e.map(e => e.n));
      await press(review, 'Ask the AI');
      const question = chat.getByLabel('Question'), draft = await question.inputValue();
      await press(chat, 'Collapse'); await chat.waitFor({ state: 'hidden' });
      await page.locator('#ai-chat-reopen').click();
      assert.strictEqual(await question.inputValue(), draft);
      await chat.getByLabel('Model name').fill('synthetic-model');
      await press(chat, 'Send');
      await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
      assert.strictEqual(fake.requests.length, 0); // shown before anything is sent
      // One opinion per problem, also when the AI puts Why and Fix on lines of their own
      fake.script(answer('Stuff is a vague name.\nWhy: nobody knows what it holds.\nFix: rename it to Note.\n\n2. **Orders has no date**\n\n   - **Why:** nobody can sort them.\n   - **Fix**:\n     add a date.\nOrders has no customer. Why: nobody knows who paid. Fix: add one.'));
      await press(chat, 'Send');
      await review.getByText('AI opinion: Stuff is a vague name').waitFor();
      const text = await review.textContent();
      assert.ok(text.indexOf('Checked fact') < text.indexOf('AI opinion'), text);
      if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/review-opinions.png` });
      assert.deepStrictEqual(await review.locator('li', { hasText: 'AI opinion: ' }).locator('p').allTextContents(), ['Stuff is a vague name. Why: nobody knows what it holds. Fix: rename it to Note.',
        '2. **Orders has no date** **Why:** nobody can sort them. **Fix**: add a date.', 'Orders has no customer. Why: nobody knows who paid. Fix: add one.'].map(x => `AI opinion: ${x}`));
      assert.strictEqual(await review.getByRole('button', { name: 'Fix this one' }).count(), 3);
      await review.getByRole('button', { name: 'Fix this one' }).first().click();
      assert.match(await chat.getByLabel('Question').inputValue(), /: Stuff is a vague name\. Why: nobody knows what it holds\. Fix: rename it to Note\.$/);
      fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E2', n: 'Note' }])));
      await press(chat, 'Send'); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor(); await press(chat, 'Send');
      await page.locator('#ai-review').getByRole('button', { name: 'Accept all (one undo step)' }).click();
      await chat.getByText('Changes applied.').waitFor();
      assert.deepStrictEqual(await names(), ['Orders', 'Note']);
      await press(chat, 'Collapse');
      await page.evaluate(() => CMDS.undo());
      assert.deepStrictEqual(await names(), ['Orders', 'Stuff']);
    } finally {
      await stub(app, 'showMessageBox', { response: 1 });
      await app.close(); await fake.close();
    }
  });
};
