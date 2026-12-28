const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T-16: name each forbidden field and reject the entire mixed proposal', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = (n, cls) => ({ id: n, n, x: 0, y: 0, sec: { cls }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const orders = table('FixtureOrders', 'public'), copied = table('FixtureHeld', 'restricted');
    const model = e => JSON.stringify({ name: 'T-16 fixture', target: 'postgres', e, r: [] });
    fs.writeFileSync(dest, model([orders])); fs.writeFileSync(source, model([orders, copied]));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await cmd(page, 'open'); await until(page, file => cur === file, dest);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [orders.n]);
      await cmd(page, 'compare'); await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next(); await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      await stub(app, 'showMessageBox', { response: 1 });
      const state = () => page.evaluate(() => ({ bytes: snap(), hi, hist }));
      const before = await state(), expected = JSON.parse(before.bytes);
      assert.deepEqual(expected.e.map(e => e.n), [orders.n, copied.n]);

      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      const rename = { op: 'renameEntity', e: 'E1', n: 'FixtureSales' };
      const send = async (ops, result) => {
        const count = fake.count;
        fake.script(answer(JSON.stringify(ops)));
        await chat.getByLabel('Question').fill('Rename FixtureOrders to FixtureSales.');
        await press('Send');
        // Only the first request shows the check card; later ones go on that one press.
        if (!count) {
          await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
          assert.equal(fake.count, count, 'preview never sends');
          await press('Send');
        }
        await result.waitFor();
        assert.equal(fake.count, count + 1);
        const preview = (await capture()).result.body;
        assert.match(preview, /FixtureOrders/);
        assert.doesNotMatch(preview, /FixtureHeld/);
        assert.deepEqual(fake.requests.at(-1).body, Buffer.from(preview));
      };

      for (const [field, value] of [
        ['e.sec', { cls: 'restricted' }], ['steward', 'fixture role'], ['gr', ['fixture role']],
        ['cmt', ['fixture comment']], ['att', [{ n: 'fixture attachment' }]], ['tags', ['fixture tag']],
        ['dng', 'fixture display name'], ['a.def', '42'], ['e.ck', [{ x: '1=1' }]], ['v.sql', 'SELECT 1'],
        ['M.procs', [{ sql: 'SELECT 1' }]], ['e.pre', 'SELECT 1'], ['M.systems', [{ n: 'fixture system' }]],
        ['M.au', 'fixture author'], ['fixturePrivateLabel', 'fixture value'],
      ]) {
        const extra = field === 'a.def' ? { op: 'renameAttr', a: 'E1.1', n: 'other_key' } : rename;
        const message = field === 'fixturePrivateLabel' ? 'The proposed change was refused. Your model has not changed.'
          : `The proposed change was refused: ${field} is not allowed. Your model has not changed.`;
        await send([rename, { ...extra, [field.split('.').at(-1)]: value }], chat.getByRole('status').getByText(message, { exact: true }));
        assert.equal(await review.count(), 0, `${field}: no partial proposal to accept`);
        assert.deepEqual(await state(), before, `${field}: exact Compare snapshot and undo history unchanged`);
        console.log(`T-16 ${field}: ${message} No review; snapshot and history unchanged.`);
        if (process.env.AI_SHOTS && field === 'e.sec') await page.screenshot({ path: path.join(process.env.AI_SHOTS, 't16-refused.png') });
      }

      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await send([rename], accept);
      assert.deepEqual(await state(), before, 'review has not applied the rename');
      await accept.click();
      await chat.getByText('Changes applied. One Undo restores the model.', { exact: true }).waitFor();
      expected.e[0].pn ||= expected.e[0].n; expected.e[0].n = rename.n;
      const bytes = JSON.stringify(expected);
      assert.deepEqual(await state(), { bytes, hi: before.hi + 1, hist: [...before.hist, bytes] });
      return 'T-16 Accept: exactly the intended table name changed, in one undo step.';
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};
