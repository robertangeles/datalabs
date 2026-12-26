const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  const proposal = (name, reject) => test(`ai compare proposal: ${name}`, async () => {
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
      fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }])));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('Rename Orders to Sales');
      await press('Preview'); await press('Send');
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)' });
      await accept.waitFor();
      const request = fake.requests[0].body.toString();
      assert.match(request, /Orders/); assert.doesNotMatch(request, /held_lab/i);
      assert.equal(await snapshot(), before);
      if (reject) {
        assert.match(await review.textContent(), /Orders.*Sales/s);
        await review.getByRole('button', { name: 'Reject' }).click();
        await chat.getByText('Rejected. Your model has not changed.').waitFor();
        assert.equal(await snapshot(), before);
        await press('Close'); await chat.waitFor({ state: 'hidden' });
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        await chat.getByRole('button', { name: 'Preview', exact: true }).waitFor();
        assert.equal(await review.count(), 0);
        assert.equal(await chat.getByRole('button', { name: 'Send', exact: true }).count(), 0);
        assert.equal(fake.requests.length, 1);
        assert.equal(await snapshot(), before);
        return;
      }
      await accept.click(); await chat.getByText('Changes applied.').waitFor();
      const after = await snapshot();
      assert.equal(JSON.stringify(JSON.parse(after).e.find(e => e.id === copy.id)), JSON.stringify(copy));
      expected.e.find(e => e.n === 'Orders').n = 'Sales';
      assert.equal(after, JSON.stringify(expected));
      assert.equal(await page.evaluate(() => hi), steps + 1);
      await press('Close'); await page.keyboard.press('Control+z');
      assert.equal(await snapshot(), before);
    } finally { if (app) await app.close(); await fake.close(); }
  });
  proposal('accepting a public rename preserves a restricted copy and one Undo restores the model', false);
  proposal('rejecting a public rename leaves no pending change after reopening', true);
};
