const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare E14 and E9: Cancel drops late replies; synthetic Accept changes nothing; a double click renames once', async () => {
    const fake = await createProvider(), ud = tmp();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: tmp() } });
      app = started.app; const { page } = started;
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        const table = n => ({ id: n, n, x: 0, y: 0, a: [{ id: n + '_key', n: n + '_id', t: 'INT', pk: true }] });
        M.e.push(table('Orders'));
        const source = { target: 'postgres', e: [{ ...table('held_lab'), sec: { cls: 'restricted' } }], r: [] };
        const schema = m => physicalSchema(m, null, 'postgres', undefined, true);
        const { rows } = CMP.compareModels(schema(M), schema(source), 'postgres');
        const add = rows.find(row => row.b?.ops.some(o => o.op === 'createTable'));
        CMP.setResolution(rows, add.id, 'toCurrent');
        CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); commit();
      });
      const snapshot = () => page.evaluate(() => snap());
      const before = await snapshot(), expected = JSON.parse(before);
      const copy = expected.e.find(e => e.n === 'held_lab');
      assert.equal(copy?.aiUnknown, true, 'Compare must carry the restriction into the destination');
      const steps = await page.evaluate(() => hi);
      const rename = answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }]));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      const change = 'Rename Orders to Sales';
      for (const [question, reply] of [['What tables are in the model?', answer('Late answer')], [change, rename]]) {
        fake.reset(); fake.pause(); fake.script(reply);
        await chat.getByLabel('Question').fill(question);
        const card = chat.getByRole('heading', { name: 'Check before sending' });
        if (question !== change) {
          await press('Send'); await card.waitFor();
          assert.equal(fake.count, 0, 'first project approval is still required');
        }
        // Wait for the actual Send handler to finish, not an arbitrary delay after Cancel.
        const send = await chat.getByRole('button', { name: 'Send', exact: true }).elementHandle();
        await send.evaluate(button => {
          const run = button.onclick;
          button.onclick = event => { button.onclick = run; button.pending = run(event); };
        });
        await press('Send');
        for (let i = 0; i < 160 && !fake.requests[0]?.body; i++) await page.waitForTimeout(50);
        assert.ok(fake.requests[0]?.body);
        assert.ok(await card.isHidden());
        assert.equal(fake.requests[0].behaviour, null);
        await press('Stop');
        fake.resume();
        assert.equal(fake.requests[0].behaviour, 'answer');
        await send.evaluate(button => button.pending.then(() => true));
        assert.equal(await chat.locator('.ai-answer').count(), 0);
        assert.equal(await review.isVisible(), false);
        assert.ok(await chat.getByText('may already have reached the provider').isVisible());
        assert.equal(await snapshot(), before);
        assert.equal(await page.evaluate(() => hi), steps);
        console.log(`E9 cancelled "${question}": no answer or review; ${Buffer.byteLength(before)} model bytes and undo position unchanged`);
      }
      fake.script(rename);
      await chat.getByLabel('Question').fill(change);
      await press('Send'); // this change request was approved above: one press sends once
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      await accept.waitFor();
      assert.equal(fake.count, 2, 'one request for this press, after the cancelled one');
      await accept.dispatchEvent('click');
      assert.equal(await snapshot(), before);
      assert.equal(await page.evaluate(() => hi), steps);
      assert.ok(await review.isVisible());
      await accept.dblclick(); await chat.getByText('Changes applied.').waitFor();
      const after = await snapshot();
      assert.equal(JSON.stringify(JSON.parse(after).e.find(e => e.id === copy.id)), JSON.stringify(copy));
      const orders = expected.e.find(e => e.n === 'Orders'); orders.pn ||= orders.n; orders.n = 'Sales';
      assert.equal(after, JSON.stringify(expected));
      assert.equal(await page.evaluate(() => hi), steps + 1);
      await press('Collapse'); await page.keyboard.press('Control+z');
      assert.equal(await snapshot(), before);
      assert.equal(await page.evaluate(() => hi), steps);
    } finally { if (app) await app.close(); await fake.close(); }
  });
};
