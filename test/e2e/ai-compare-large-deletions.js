const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare large deletions: five shown in review; one Accept removes all five', run(5));
  test('ai compare large deletions: six permitted deletions need a second confirmation; Cancel preserves exact model bytes', run(6));
  test('ai compare large deletions: mixed review shows removals first and Reject preserves model and undo', run(1, true));
};

function run(count, mixed = false) {
  return async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm');
    const columns = Array.from({ length: 6 }, (_, i) => `legacy_${i + 1}`);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.evaluate(names => {
        M.e.push({ id: 'orders', n: 'Orders', x: 0, y: 0, sec: { cls: 'public' }, a: [
          { id: 'order_id', n: 'order_id', t: 'INT', pk: true },
          ...names.map(n => ({ id: n, n, t: 'INT' })),
        ] });
        commit();
      }, columns.slice(0, -1));
      const snapshot = () => page.evaluate(() => snap());
      const sourceModel = JSON.parse(await snapshot());
      const copied = columns.at(-1);
      sourceModel.e[0].a.push({ id: copied, n: copied, t: 'INT' });
      fs.writeFileSync(source, JSON.stringify(sourceModel));

      await page.evaluate(() => CMDS.compare());
      await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next();
      await page.locator('#cw tr[data-rid]').filter({ hasText: copied }).getByLabel('Resolution').selectOption('toCurrent');
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      const before = await snapshot();
      assert.deepEqual(JSON.parse(before).e[0].a.map(a => a.n), ['order_id', ...columns]);
      const history = () => page.evaluate(() => JSON.stringify({ hist, hi }));
      const beforeHistory = await history();

      const deleted = columns.slice(0, count);
      const drops = deleted.map((_, i) => ({ op: 'delAttr', a: `E1.${i + 2}` }));
      // Send the mixed proposal in the opposite order to the expected review.
      const ops = mixed ? [
        { op: 'addAttr', e: 'E1', ref: 'new_column', n: 'new_column', t: 'INT' },
        { op: 'addAttr', e: 'E1', ref: 'second_column', n: 'second_column', t: 'INT' },
        { op: 'renameAttr', a: 'E1.3', n: 'renamed_column' },
        ...drops,
      ] : drops;
      fake.script(answer(JSON.stringify(ops)));
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      await chat.getByLabel('Model name').fill('synthetic-model');
      const request = `Delete these Orders columns: ${deleted.join(', ')}.`;
      await chat.getByLabel('Question').fill(mixed ? `${request} Rename legacy_2 to renamed_column and add new_column INT and second_column INT.` : request);
      for (const name of ['Preview', 'Send']) await chat.getByRole('button', { name, exact: true }).click();
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      await accept.waitFor();
      const deletionLabel = `${count} deletion${count === 1 ? '' : 's'}`;
      const counts = await review.locator('#ai-review-counts').innerText();
      assert.equal(counts.split(' · ')[0], deletionLabel);
      assert.deepEqual(await review.locator('tr.destructive th[scope=row]').allTextContents(), deleted.map(n => `⚠Drop attribute ${n}`));
      assert.equal(fake.count, 1);
      if (mixed) {
        const headings = await review.getByRole('heading', { level: 4 }).allTextContents();
        assert.deepEqual(headings, ['Deletions (1)', 'Renames (1)', 'Additions (2)'], 'Review puts deletions and renames before additions');
        assert.equal(counts, '1 deletion · 1 rename · 0 changes · 2 additions · 0 descriptions', 'Review totals match the proposal');
        const rows = await review.locator('tr.lvl3:visible').allTextContents();
        assert.equal(rows.length, 4);
        assert.match(rows[0], /Drop attribute legacy_1/);
        assert.match(rows[1], /legacy_2.*renamed_column/);
        assert.deepEqual(rows.slice(2).map(row => row.match(/Add attribute (\w+)/)?.[1]).sort(), ['new_column', 'second_column']);
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'mixed-proposal-review.png') });
        await review.getByRole('button', { name: 'Reject', exact: true }).click();
        await review.waitFor({ state: 'detached' });
        await chat.getByText('Rejected. Your model has not changed.', { exact: true }).waitFor();
        assert.equal(await snapshot(), before, 'Reject preserves the exact post-Compare snapshot');
        assert.equal(await history(), beforeHistory, 'Reject preserves the Undo history and cursor');
        return `${headings.join(' → ')}; ${counts}; Reject preserved exact model and undo history.`;
      }
      assert.equal(await accept.isEnabled(), false, 'review acknowledgement is required');
      await review.getByRole('checkbox', { name: `I have reviewed the ${deletionLabel}`, exact: true }).check();
      await accept.click();
      if (count === 5) {
        await review.waitFor({ state: 'detached' });
        await until(page, saved => snap() !== saved, before);
        assert.deepEqual(JSON.parse(await snapshot()).e[0].a.map(a => a.n), ['order_id', ...columns.slice(count)]);
        return;
      }
      const confirm = review.getByRole('dialog', { name: 'Confirm all changes' });
      await confirm.getByRole('button', { name: 'Confirm and accept all' }).waitFor();
      assert.match(await confirm.textContent(), /6 changes including 6 deletions/);
      assert.equal(await snapshot(), before, 'first Accept must not change the post-Compare model');
      assert.equal(await history(), beforeHistory, 'waiting for confirmation does not add an undo step');
      await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
      await confirm.waitFor({ state: 'detached' });
      assert.ok(await accept.isVisible(), 'Cancel returns to the proposal review');
      assert.equal(await snapshot(), before, 'Cancel leaves the post-Compare snapshot byte-identical');
      assert.equal(await history(), beforeHistory, 'Cancel does not add an undo step');
    } finally { try { if (app) await app.close(); } finally { await fake.close(); } }
  };
}
