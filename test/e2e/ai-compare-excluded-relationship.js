const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T-18: refuse an FK to an excluded table; accept an unclassified new table', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = (id, n, cls) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls }, a: [{ id: `${id}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const orders = table('fixture_orders', 'FixtureOrders', 'public');
    const held = table('fixture_held', 'FixtureRestricted', 'restricted');
    const model = e => JSON.stringify({ name: 'T-18 fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([orders]));
    fs.writeFileSync(source, model([orders, held]));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });

      const state = () => page.evaluate(() => ({ bytes: snap(), hi, hist }));
      const before = await state(), compared = JSON.parse(before.bytes);
      assert.deepEqual(compared.e.map(e => e.n), [orders.n, held.n]);
      const copy = compared.e[1];
      assert.ok(copy.id && copy.a.some(a => a.pk), 'the Compare copy is a real FK target with a primary key');
      assert.equal(copy.aiUnknown, true, 'Compare preserved the restriction on the copy');
      assert.deepEqual(compared.r, []);
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      const send = async (question, ops) => {
        fake.script(answer(JSON.stringify(ops)));
        await chat.getByLabel('Question').fill(question);
        await press('Preview'); await press('Send');
        const wire = fake.requests.at(-1).body.toString();
        assert.match(wire, /FixtureOrders/);
        assert.ok(!wire.includes(copy.n) && !wire.includes(copy.id), 'the excluded table name and ID stay off the wire');
      };

      await send('Add a foreign key to FixtureOrders.', [{ op: 'addRel', p: copy.id, c: 'E1' }]);
      const refusal = 'The proposed change was refused. Your model has not changed.';
      await chat.getByRole('status').getByText(refusal, { exact: true }).waitFor();
      assert.equal(await review.count(), 0, 'the refused link cannot be accepted');
      assert.deepEqual(await state(), before, 'refusal preserves every model byte and the undo history');
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 't18-refused.png') });
      console.log(`T-18 FK: ${refusal} No review; ${Buffer.byteLength(before.bytes)} model bytes and undo history unchanged.`);

      await send('Create a new FixtureLabels table with an integer primary key.', [
        { op: 'addEntity', ref: 'labels', n: 'FixtureLabels' },
        { op: 'addAttr', e: 'labels', ref: 'label_key', n: 'label_id', t: 'INT', pk: true },
      ]);
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await accept.waitFor();
      assert.match(await review.textContent(), /FixtureLabels/);
      assert.deepEqual(await state(), before, 'review does not apply the new table');
      await accept.click();
      await chat.getByText('Changes applied. One Undo restores the model.', { exact: true }).waitFor();
      const after = await state(), accepted = JSON.parse(after.bytes);
      const added = accepted.e.find(e => e.n === 'FixtureLabels');
      assert.ok(added);
      assert.equal(Object.hasOwn(added, 'sec'), false, 'a new table has no security classification field');
      assert.deepEqual(added.a.map(a => [a.n, a.t, a.pk]), [['label_id', 'INT', true]]);
      assert.equal(JSON.stringify(accepted.e.find(e => e.id === copy.id)), JSON.stringify(copy), 'the excluded copy is byte-identical');
      accepted.e = accepted.e.filter(e => e !== added);
      compared.seq.e += 1; // The new table consumes one entity number.
      assert.equal(JSON.stringify(accepted), JSON.stringify(compared), 'only the new table and its sequence number changed');
      assert.equal(after.hi, before.hi + 1);
      assert.deepEqual(after.hist, [...before.hist, after.bytes]);
      assert.equal(fake.count, 2);
      return 'T-18 Accept: added FixtureLabels with no sec field; every pre-existing model byte preserved; one undo step.';
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};
