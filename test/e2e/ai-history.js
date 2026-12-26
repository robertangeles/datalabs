const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai history: excluding a public entity copied by Compare drops earlier turns', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const copied = 'FixtureOrchard', detail = 'orchard_fixture_key', control = 'FixtureHarbor';
    const entity = (id, n, column) => ({ id, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${id}key`, n: column, pn: column, t: 'INT', pk: true }] });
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
      const preview = async question => {
        await chat.getByLabel('Question').fill(question);
        await button('Preview').click();
        await button('Send').waitFor().catch(async error => {
          throw new Error(`No sendable preview: ${(await chat.getByRole('status').allTextContents()).filter(Boolean).join(' ')}`, { cause: error });
        });
        return chat.getByLabel('Exact request').textContent();
      };
      const firstQuestion = `What are the columns in ${copied}?`;
      const firstAnswer = `${copied} has ${detail}.`;
      const nextQuestion = 'What tables are in the model?';
      const nextAnswer = 'Here is the current model summary.';
      fake.script(answer(firstAnswer), answer(nextAnswer));
      await chat.getByLabel('Model name').fill('synthetic-model');
      const first = await preview(firstQuestion);
      await button('Send').click(); await chat.getByText(firstAnswer, { exact: true }).waitFor();
      assert.equal(fake.count, 1);
      assert.deepEqual(fake.requests[0].body, Buffer.from(first));
      for (const marker of [copied, detail, firstQuestion]) assert.ok(first.includes(marker), `turn one includes ${marker}`);

      const replay = await preview(nextQuestion);
      for (const marker of [firstQuestion, firstAnswer]) assert.ok(replay.includes(marker), `unchanged policy replays ${marker}`);
      assert.equal(await notice.count(), 0);
      await button('Cancel').click(); await button('Close').click();
      assert.equal(fake.count, 1, 'the replay preview never sent');

      await page.evaluate(id => openEe(id, 'sec'), copy.id);
      await page.selectOption('#ee [data-p="sec.cls"]', 'restricted');
      await page.click('#ee-ok'); await page.locator('#ee').waitFor({ state: 'hidden' });
      assert.deepEqual(await page.evaluate(id => {
        const e = M.e.find(e => e.id === id); return [e.n, e.sec.cls];
      }, copy.id), [copied, 'restricted']);
      await openChat();
      const second = await preview(nextQuestion);
      await notice.waitFor();
      await button('Send').click(); await chat.getByText(nextAnswer, { exact: true }).waitFor();
      assert.equal(fake.count, 2);
      const wire = fake.requests[1].body;
      assert.deepEqual(wire, Buffer.from(second));
      for (const marker of [copied, detail, firstQuestion, firstAnswer]) {
        assert.ok(!wire.includes(marker), `turn two must not send ${marker}`);
      }
      assert.ok(wire.includes(control) && wire.includes(nextQuestion));
      assert.deepEqual(JSON.parse(wire).messages.map(m => m.role), ['system', 'user']);
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
