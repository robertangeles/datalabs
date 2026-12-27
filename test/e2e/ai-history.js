const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai history: Compare edits refresh context; excluding the copy drops earlier turns', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const copied = 'FixtureOrchard', detail = 'orchard_fixture_key', control = 'FixtureHarbor';
    const entity = (id, n, column) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${id}key`, n: column, pn: 'shared_db_key', t: 'INT', pk: true }] });
    const write = (file, e) => fs.writeFileSync(file, JSON.stringify({ name: 'Compare history fixture', target: 'postgres', e, r: [] }));
    write(dest, [entity('harbor', control, 'harbor_key')]);
    write(source, [entity('harbor', control, 'harbor_key'), entity('orchard', copied, detail)]);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      const command = id => page.evaluate(i => CMDS[i](), id);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dest] });
      await command('open'); await until(page, f => cur === f, dest);
      await page.selectOption('#viewmode', 'logical');
      await until(page, () => VIEW === 'logical');
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [control]);

      await command('compare');
      await page.check('#cw-body input[value=file]');
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [source] });
      const next = () => page.click('#cw-next');
      await next(); await page.locator('#cw-body input[name=cw-model]').first().check();
      await next(); await next(); await next();
      await until(page, () => cw.page === 'results');
      await page.selectOption('#cw-setall', 'toCurrent');
      await stub(app, 'showMessageBox', { response: 0 });
      await page.click('#cw-finish'); await page.locator('#cw').waitFor({ state: 'hidden' });
      const copy = await page.evaluate(n => M.e.find(e => e.n === n), copied);
      assert.equal(copy?.sec?.cls, 'public');
      assert.ok(copy.a.some(a => a.n === detail));

      await until(page, () => !!document.getElementById('ai-ask'));
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const openChat = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); };
      await openChat();
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const notice = chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.' });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const preview = async question => {
        await chat.getByLabel('Question').fill(question);
        await button('Send').click();
        await card.waitFor().catch(async error => {
          throw new Error(`No sendable preview: ${(await chat.getByRole('status').allTextContents()).filter(Boolean).join(' ')}`, { cause: error });
        });
        return chat.getByLabel('Exact request').textContent();
      };
      const firstQuestion = `What are the columns in ${copied}?`;
      const firstAnswer = `${copied} has one column.`;
      const nextQuestion = 'Describe the updated model.';
      const nextAnswer = 'Here is the current model summary.';
      const finalQuestion = 'What tables are in the model?';
      const finalAnswer = 'Here is the shareable model summary.';
      fake.script(answer(firstAnswer), answer(nextAnswer), answer(finalAnswer));
      await chat.getByLabel('Model name').fill('synthetic-model');
      const first = await preview(firstQuestion);
      await button('Send').click(); await chat.getByText(firstAnswer, { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      assert.deepEqual(fake.requests[0].body, Buffer.from(first));
      for (const marker of [copied, detail, firstQuestion]) assert.ok(first.includes(marker), `turn one includes ${marker}`);

      await button('Collapse').click();
      const renamed = 'orchard_stock_ref';
      await page.evaluate(id => openEe(id, 'attrs'), copy.id);
      await page.click('#ee [data-ae="0"]');
      await page.fill('#ae [data-ap=n]', renamed);
      await page.click('#ae-ok');
      await page.click('#ee-ok'); await page.locator('#ee').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(id => {
        const e = M.e.find(e => e.id === id); return [e.a[0].id, e.a[0].n, e.sec.cls];
      }, copy.id), [copy.a[0].id, renamed, 'public']);

      await openChat();
      const second = await preview(nextQuestion);
      assert.equal(fake.count, 1, 'the same column ID does not approve a new name');
      await button('Send').click(); await chat.getByText(nextAnswer, { exact: true }).waitFor();
      assert.equal(await card.count(), 0);
      assert.equal(await notice.count(), 0);
      assert.equal(fake.count, 2, 'confirmation sends exactly once');
      await button('What was sent').click();
      assert.equal(await chat.getByLabel('Exact request').textContent(), second);
      const updated = fake.requests[1].body;
      assert.deepEqual(updated, Buffer.from(second));
      const messages = JSON.parse(updated).messages;
      assert.equal(messages.length, 4, 'one instruction, one prior turn and one current model');
      assert.deepEqual(messages.slice(1, -1), [
        { role: 'user', content: firstQuestion }, { role: 'assistant', content: firstAnswer },
      ]);
      assert.equal(messages.at(-1).role, 'user');
      assert.ok(messages.at(-1).content.includes(renamed), 'the current model contains the renamed field');
      assert.ok(updated.includes(nextQuestion), 'the request includes the second question');
      assert.ok(!updated.includes(detail), 'the old field marker is absent from the entire request');
      console.log(`T-14: approved wire equals preview; ${renamed} present, ${detail} absent; one prior question and reply retained verbatim, one model context`);
      await button('Collapse').click();

      await page.evaluate(id => openEe(id, 'sec'), copy.id);
      await page.selectOption('#ee [data-p="sec.cls"]', 'restricted');
      await page.click('#ee-ok'); await page.locator('#ee').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(id => {
        const e = M.e.find(e => e.id === id); return [e.n, e.sec.cls];
      }, copy.id), [copied, 'restricted']);
      await openChat();
      const refusal = chat.getByRole('status').filter({ hasText: 'Request mentions an excluded object' });
      for (const name of [copied, renamed]) {
        await chat.getByLabel('Question').fill(`What is [${name.toUpperCase()}]?`);
        await button('Send').click();
        await refusal.waitFor();
        assert.ok(!(await refusal.textContent()).toLowerCase().includes(name.toLowerCase()));
        assert.equal(await card.count(), 0);
        assert.equal(await button('Cancel').count(), 0);
        assert.equal(fake.count, 2);
      }
      // A column name shared with the public table is advisory, not an R15 refusal.
      const warning = chat.getByRole('status').filter({ hasText: 'Your question mentions a name used by an excluded object' });
      await preview('What is shared_db_key?');
      assert.ok(await warning.isVisible(), 'warn about the shared name before confirmation');
      assert.ok(await button('Send').isEnabled());
      await button('Cancel').click();
      const third = await preview(finalQuestion);
      assert.equal(await warning.count(), 0);
      assert.equal(await refusal.count(), 0);
      assert.equal(fake.count, 2);
      await notice.waitFor();
      await button('Send').click(); await chat.getByText(finalAnswer, { exact: true }).waitFor();
      assert.equal(fake.count, 3);
      const wire = fake.requests[2].body;
      assert.deepEqual(wire, Buffer.from(third));
      for (const marker of [copied, detail, renamed, firstQuestion, firstAnswer, nextQuestion, nextAnswer]) {
        assert.ok(!wire.includes(marker), `turn three must not send ${marker}`);
      }
      assert.ok(wire.includes(control) && wire.includes(finalQuestion));
      assert.deepEqual(JSON.parse(wire).messages.map(m => m.role), ['system', 'user']);
      console.log('T-15a: table and unique column refused; shared column warned with Send enabled; correction cleared warning, only approved bytes reached fake without restricted context');
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
