const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T-18: refuse excluded IDs and names; review permitted references', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = (id, n, cls) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls }, a: [{ id: `${id}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const orders = table('fixture_orders', 'FixtureOrders', 'public');
    const held = table('fixture_held', 'FixtureRestricted', 'restricted');
    held.a[0].n = 'fixture_restricted_key';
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
      const [column] = copy.a;
      assert.equal(column.n, held.a[0].n);
      assert.ok(!compared.e[0].a.some(a => a.n === column.n), 'the copied column name is exclusive');
      assert.notEqual(copy.n, copy.id);
      assert.notEqual(column.n, column.id);
      assert.deepEqual(compared.r, []);
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      const send = async (question, ops, outcome) => {
        const count = fake.count;
        fake.script(answer(JSON.stringify(ops)));
        await chat.getByLabel('Question').fill(question);
        await press('Send');
        if (!count) await press('Send'); // only the first change request shows the check card
        await outcome.waitFor();
        assert.equal(fake.count, count + 1, 'each proposal must come from a fresh provider response');
        const wire = fake.requests.at(-1).body.toString();
        assert.match(wire, /FixtureOrders/);
        for (const token of [copy.n, copy.id, column.n, column.id]) {
          assert.ok(!wire.includes(token), `excluded token ${token} stays off the wire`);
        }
      };

      const refusal = chat.getByRole('status').getByText('The proposed change was refused. Your model has not changed.', { exact: true });
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      const rename = { op: 'renameEntity', e: 'E1', n: 'FixtureSales' };
      const renameKey = { op: 'renameAttr', a: 'E1.1', n: 'sales_key' };
      const question = 'Rename FixtureOrders to FixtureSales and rename fixture_key to sales_key.';
      for (const [label, op] of [
        ['FK endpoint ID', { op: 'addRel', p: copy.id, c: 'E1' }],
        ['table name as target', { ...rename, e: copy.n, n: 'RenamedRestricted' }],
        ['column name as target', { ...renameKey, a: column.n }],
        ['table name reused as column name', { ...renameKey, n: copy.n }],
        ['exclusive column name reused', { ...renameKey, n: column.n }],
      ]) {
        await send(question, [rename, op], refusal.or(accept));
        assert.ok(await refusal.isVisible(), `${label}: expected whole-proposal refusal`);
        assert.equal(await review.count(), 0, `${label}: no partial proposal to accept`);
        assert.deepEqual(await state(), before, `${label}: model bytes and undo history unchanged`);
        console.log(`T-18 ${label}: refused the whole proposal; model bytes and undo history unchanged.`);
      }
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 't18-refused.png') });

      await send(question, [rename, renameKey], accept);
      assert.match(await review.textContent(), /FixtureSales[\s\S]*sales_key/);
      assert.deepEqual(await state(), before, 'permitted aliases reach review without edits');
      await review.getByRole('button', { name: 'Reject', exact: true }).click();
      await chat.getByText('Rejected. Your model has not changed.', { exact: true }).waitFor();
      assert.deepEqual(await state(), before);
      console.log('T-18 permitted table and column aliases: both changes reached review; Reject left model and undo history unchanged.');

      await send('Create a new FixtureLabels table with an integer primary key.', [
        { op: 'addEntity', ref: 'labels', n: 'FixtureLabels' },
        { op: 'addAttr', e: 'labels', ref: 'label_key', n: 'label_id', t: 'INT', pk: true },
      ], accept);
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
      return 'T-18 Accept: added FixtureLabels with no sec field; every pre-existing model byte preserved; one undo step.';
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};
