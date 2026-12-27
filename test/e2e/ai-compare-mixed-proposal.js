const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare E10: accept a rename and an addition together, then undo both once', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = (n, cls) => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const model = e => JSON.stringify({ name: 'E10 fixture', target: 'postgres', e, r: [] });
    const orders = table('FixtureOrders', 'public'), held = table('HeldCompareTable', 'restricted');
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
      await page.locator('#cw-setall').selectOption('toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      await stub(app, 'showMessageBox', { response: 1 });

      const state = () => page.evaluate(() => ({ bytes: snap(), hi, hist }));
      const before = await state(), expected = JSON.parse(before.bytes);
      assert.deepEqual(expected.e.map(e => e.n), [orders.n, held.n]);
      const copy = expected.e.find(e => e.n === held.n);
      assert.equal(copy.aiUnknown, true, 'Compare carried the exclusion into the copy');
      const copyBytes = JSON.stringify(copy);
      const assertCopy = (bytes, stage) => assert.equal(JSON.stringify(JSON.parse(bytes).e.find(e => e.id === copy.id)), copyBytes, stage);
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      fake.script(answer(JSON.stringify([
        { op: 'renameEntity', e: 'E1', n: 'FixtureSales' },
        { op: 'addAttr', e: 'E1', ref: 'quantity', n: 'fixture_quantity', t: 'INT' },
      ])));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      await chat.getByLabel('Model name').fill('synthetic-model');
      await chat.getByLabel('Question').fill('Rename FixtureOrders to FixtureSales and add an integer fixture_quantity column.');
      await press('Preview'); await press('Send');
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await accept.waitFor();
      const counts = await review.locator('#ai-review-counts').innerText();
      assert.equal(counts, '0 deletions · 1 rename · 0 changes · 1 addition · 0 descriptions');
      const rows = async label => {
        const group = review.getByRole('button', { name: `${label} (1)`, exact: true });
        const table = review.locator(`#${await group.getAttribute('aria-controls')}`);
        assert.ok(await table.isVisible());
        return table.locator('tr.lvl3 td').allTextContents();
      };
      assert.deepEqual(await rows('Renames'), ['FixtureOrders', 'FixtureSales']);
      assert.deepEqual(await rows('Additions'), ['—', 'fixture_quantity\ntype: INT\nprimary key: false']);
      assert.equal(fake.count, 1);
      const wire = fake.requests[0].body.toString();
      assert.match(wire, /FixtureOrders/);
      assert.doesNotMatch(wire, /HeldCompareTable/i);
      const reviewing = await state();
      assertCopy(reviewing.bytes, 'excluded copy during review');
      assert.deepEqual(reviewing, before, 'review does not change the model or history');

      await accept.click();
      await chat.getByText('Changes applied. One Undo restores the model.', { exact: true }).waitFor();
      const accepted = await state();
      assertCopy(accepted.bytes, 'excluded copy after Accept');
      const changed = expected.e.find(e => e.id === orders.id);
      const newId = JSON.parse(accepted.bytes).e.find(e => e.id === orders.id).a.at(-1).id;
      assert.match(newId, /^[\w-]+$/);
      assert.ok(!expected.e.some(e => e.id === newId || e.a.some(a => a.id === newId)), 'assigned ID must be fresh');
      changed.n = 'FixtureSales';
      changed.a.push({ id: newId, n: 'fixture_quantity', t: 'INT', pk: false });
      assert.equal(accepted.bytes, JSON.stringify(expected), 'Accept installs exactly the reviewed rename and addition');
      assert.equal(accepted.hi, before.hi + 1);
      assert.deepEqual(accepted.hist, [...before.hist, accepted.bytes], 'one history entry contains both changes');

      await press('Collapse'); await chat.waitFor({ state: 'hidden' });
      await page.keyboard.press('Control+z');
      const undone = await state();
      assertCopy(undone.bytes, 'excluded copy after Undo');
      assert.equal(undone.bytes, before.bytes, 'one Undo restores the exact post-Compare model');
      assert.equal(undone.hi, before.hi);
      return `${counts}; Accept matched the expected snapshot and added one history entry; one Undo restored the exact Compare snapshot; excluded copy bytes unchanged.`;
    } finally { try { if (app) await app.close(); } finally { await fake.close(); } }
  });
};
