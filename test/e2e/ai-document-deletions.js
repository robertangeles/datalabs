const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai document deletions: confirming six drops in A cannot authorize B (E12/L4)', async () => {
    const ud = tmp(), fake = await createProvider();
    const columns = Array.from({ length: 6 }, (_, i) => `legacy_${i + 1}`);
    const attrs = ['order_id', ...columns].map((n, i) => ({ id: n, n, t: 'INT', pk: i === 0 }));
    const proposal = JSON.stringify(columns.map((_, i) => ({ op: 'delAttr', a: `E1.${i + 2}` })));
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const state = () => page.evaluate(() => ({ doc: curDoc.id, model: snap(), history: JSON.stringify({ hist, hi }) }));
      const before = {};
      for (const name of ['A', 'B']) {
        const file = path.join(ud, `${name}.erm`);
        const orders = { id: 'orders', n: 'Orders', x: 0, y: 0, sec: { cls: 'public' }, a: attrs };
        fs.writeFileSync(file, JSON.stringify({ name, target: 'postgres', r: [], e: [orders] }));
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await page.evaluate(() => CMDS.open()); await until(page, f => cur === f, file);
        before[name] = await state();
        const [table] = JSON.parse(before[name].model).e;
        assert.equal(table.id, 'orders');
        assert.deepEqual(table.a.map(a => a.id), ['order_id', ...columns]);
      }
      assert.notEqual(before.A.doc, before.B.doc);
      fake.script(answer(proposal), answer(proposal));
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      const confirm = review.getByRole('dialog', { name: 'Confirm all changes' });
      for (const name of ['A', 'B']) {
        await page.locator('#doctabs [role=tab]').filter({ hasText: `${name}.erm` }).locator('.dtl').click();
        assert.deepEqual(await state(), before[name], `${name} unchanged on activation`);
        await page.evaluate(() => CMDS.askAssistant());
        await chat.getByLabel('Model name').fill('synthetic-model');
        await chat.getByLabel('Question').fill(`Delete these Orders columns: ${columns.join(', ')}.`);
        for (const label of ['Preview', 'Send']) await chat.getByRole('button', { name: label, exact: true }).click();
        await accept.waitFor();
        assert.deepEqual(await review.locator('tr.destructive th[scope=row]').allTextContents(), columns.map(n => `⚠Drop attribute ${n}`));
        assert.equal(await accept.isEnabled(), false);
        await review.getByRole('checkbox', { name: 'I have reviewed the 6 deletions' }).check();
        await accept.click();
        await confirm.waitFor();
        assert.match(await confirm.innerText(), /6 changes including 6 deletions/);
        assert.deepEqual(await state(), before[name], `${name} must wait for its own confirmation`);
        if (name === 'A') {
          await confirm.getByRole('button', { name: 'Confirm and accept all' }).click();
          await review.waitFor({ state: 'detached' });
          await until(page, () => M.e[0].a.length === 1);
          assert.deepEqual(JSON.parse((await state()).model).e[0].a.map(a => a.id), ['order_id']);
          await chat.getByRole('button', { name: 'Collapse', exact: true }).click();
        } else {
          await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
          await confirm.waitFor({ state: 'detached' });
          assert.ok(await accept.isVisible());
          assert.deepEqual(await state(), before.B, 'Cancel preserves B model and undo history');
        }
      }
      assert.equal(fake.count, 2);
      return 'A kept only order_id; B unchanged after A, at separate confirmation and after Cancel (model and undo)';
    } finally { try { if (app) await app.close(); } finally { await fake.close(); } }
  });
};
