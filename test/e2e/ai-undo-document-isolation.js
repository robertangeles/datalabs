const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, nameEntity, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai proposal E14/L4: rapid Accept and Undo affect only the edited document', async () => {
    const ud = tmp(), files = ['orders-a.erm', 'orders-b.erm'].map(file => path.join(ud, file));
    const fixture = JSON.stringify({ name: 'Matching orders', target: 'postgres', r: [],
      e: [{ id: 't1', n: 'FixtureOrders', x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] });
    for (const file of files) fs.writeFileSync(file, fixture);
    const fake = await createProvider();
    let app;
    try {
      fake.script(answer(JSON.stringify([
        { op: 'renameEntity', e: 'E1', n: 'FixtureSales' },
        { op: 'addAttr', e: 'E1', ref: 'quantity', n: 'fixture_quantity', t: 'INT' },
      ])));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });

      const state = () => page.evaluate(() => ({ id: curDoc.id, bytes: snap(), hist: [...hist], hi }));
      const baseline = [], edited = [];
      let beforeBEdit;
      for (const [i, file] of files.entries()) {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await cmd(page, 'open'); await until(page, f => cur === f, file);
        await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
        baseline.push(await state());
        await page.locator('#cv g[data-e="t1"]').click();
        if (i === 1) {
          // B takes an extra step to reach the same model bytes as A.
          await nameEntity(page, 'FixtureEarlierOrders');
          beforeBEdit = await state();
          assert.equal(beforeBEdit.hi, baseline[i].hi + 1);
        }
        const before = i === 0 ? baseline[i] : beforeBEdit;
        await nameEntity(page, 'FixtureCurrentOrders');
        const current = await state();
        assert.equal(JSON.parse(current.bytes).e[0].n, 'FixtureCurrentOrders');
        assert.equal(current.hi, before.hi + 1);
        assert.deepEqual(current.hist, [...before.hist, current.bytes]);
        edited.push(current);
      }
      const [a, b] = edited;
      assert.notEqual(a.id, b.id);
      assert.equal(baseline[0].bytes, baseline[1].bytes, 'the two files start with identical snapshots');
      assert.equal(a.bytes, b.bytes, 'the snapshots still match immediately before Accept');
      assert.notDeepEqual(a.hist, b.hist, 'B has its own Undo history');
      const tabs = page.locator('#doctabs').getByRole('tab');
      assert.equal(await tabs.count(), 2);
      const switchTo = async i => {
        await tabs.filter({ hasText: path.basename(files[i]) }).locator('.dtl').click();
        await until(page, f => cur === f, files[i]);
      };

      await switchTo(0);
      assert.deepEqual(await state(), a, 'switching to A preserves its pre-accept state');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const press = name => chat.getByRole('button', { name, exact: true }).click();
      const openChat = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); await chat.waitFor(); };
      const closeChat = async () => { await press('Collapse'); await chat.waitFor({ state: 'hidden' }); };
      await openChat();
      await chat.getByLabel('Mode', { exact: true }).selectOption('propose');
      await chat.getByLabel('Question').fill('Rename FixtureCurrentOrders to FixtureSales and add the integer column fixture_quantity.');
      await press('Preview'); await press('Send');
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await accept.waitFor();
      assert.match(await review.locator('#ai-review-counts').innerText(), /1 rename · 0 changes · 1 addition/);
      assert.deepEqual(await state(), a, 'the pending review has not changed A');
      await accept.dblclick();
      await chat.getByText('Changes applied. One Undo restores the model.', { exact: true }).waitFor();
      const accepted = await state(), expected = JSON.parse(a.bytes);
      const { id } = JSON.parse(accepted.bytes).e[0].a.at(-1);
      assert.ok(id && !expected.e[0].a.some(column => column.id === id), 'Accept assigns a fresh column ID');
      expected.e[0].n = 'FixtureSales';
      expected.e[0].a.push({ id, n: 'fixture_quantity', t: 'INT', pk: false });
      assert.deepEqual(accepted, { ...a, bytes: JSON.stringify(expected), hi: a.hi + 1, hist: [...a.hist, JSON.stringify(expected)] },
        'double-click applies the exact proposal in one Undo step');
      await closeChat();

      await switchTo(1);
      assert.deepEqual(await state(), b, 'B snapshot and undo/redo history are unchanged after Accept on A');
      await openChat();
      assert.equal(await review.count(), 0, 'B has no review from A');
      assert.doesNotMatch(await chat.innerText(), /FixtureSales|fixture_quantity|Changes applied/, 'B does not show A’s proposal or outcome');
      assert.equal(await chat.getByLabel('Question').inputValue(), '', 'B does not inherit A’s question');
      assert.equal(fake.count, 1, 'opening B chat does not send a request');
      assert.deepEqual(await state(), b, 'opening B chat leaves its snapshot and history unchanged');
      await closeChat();
      await switchTo(0);
      assert.deepEqual(await state(), accepted, 'A still has the accepted change after visiting B');
      await page.keyboard.press('Control+z');
      const undone = { ...accepted, bytes: a.bytes, hi: a.hi };
      assert.deepEqual(await state(), undone, 'one Undo restores the exact pre-accept snapshot of A');
      await switchTo(1);
      assert.deepEqual(await state(), b, 'Undo on A leaves B snapshot and history unchanged');
      await page.keyboard.press('Control+z');
      assert.deepEqual(await state(), { ...b, bytes: beforeBEdit.bytes, hi: beforeBEdit.hi }, 'B can undo its own edit in one step');
      await switchTo(0);
      assert.deepEqual(await state(), undone, 'Undo on B leaves A restored');
      return 'A and B had identical model bytes and separate Undo histories. Double-click applied the exact rename and addition once in A; one Undo restored A byte-for-byte. B’s snapshot and history stayed exact, B chat showed no proposal or outcome from A, and B could undo its own edit.';
    } finally { try { await app?.close(); } finally { await fake.close(); } }
  });
};
