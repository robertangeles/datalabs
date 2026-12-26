const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare E14: synthetic Accept changes nothing; a double click renames once without touching the restricted copy', async () => {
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
      await accept.dispatchEvent('click');
      assert.equal(await snapshot(), before);
      assert.equal(await page.evaluate(() => hi), steps);
      assert.ok(await review.isVisible());
      await accept.dblclick(); await chat.getByText('Changes applied.').waitFor();
      const after = await snapshot();
      assert.equal(JSON.stringify(JSON.parse(after).e.find(e => e.id === copy.id)), JSON.stringify(copy));
      expected.e.find(e => e.n === 'Orders').n = 'Sales';
      assert.equal(after, JSON.stringify(expected));
      assert.equal(await page.evaluate(() => hi), steps + 1);
      await press('Close'); await page.keyboard.press('Control+z');
      assert.equal(await snapshot(), before);
      assert.equal(await page.evaluate(() => hi), steps);
    } finally { if (app) await app.close(); await fake.close(); }
  });
};
