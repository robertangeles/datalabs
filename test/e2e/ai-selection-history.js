const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T15 selection: narrowing restarts chat and removes the copied table', () => run(true));
  test('ai compare T15 selection: widening retains both sides of the exchange', () => run(false));

  async function run(narrow) {
    const ud = tmp(), fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await until(page, () => !!document.getElementById('ai-ask'));
      const ids = await page.evaluate(() => {
        const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' },
          a: [{ id: n + '_key', n: n + '_id', t: 'INT', pk: true }] });
        M.e.push(table('FixtureHarbor'));
        const source = { target: 'postgres', e: [table('FixtureHarbor'), table('FixtureOrchard')], r: [] };
        const schema = m => physicalSchema(m, null, 'postgres', undefined, true);
        const { rows } = CMP.compareModels(schema(M), schema(source), 'postgres');
        const add = rows.find(row => row.b?.ops.some(o => o.op === 'createTable'));
        CMP.setResolution(rows, add.id, 'toCurrent');
        CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); commit();
        return ['FixtureHarbor', 'FixtureOrchard'].map(n => M.e.find(e => e.n === n).id);
      });
      // The panel has no picker yet. Supply only scope at the preview IPC boundary.
      const one = [ids[0]];
      await app.evaluate(({ ipcMain }, scopes) => {
        const preview = ipcMain._invokeHandlers.get('ai:preview');
        ipcMain.removeHandler('ai:preview');
        ipcMain.handle('ai:preview', (event, request) => preview(event, { ...request, scope: scopes.shift() }));
      }, narrow ? [ids, one] : [one, ids]);
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const notice = chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.' });
      await chat.getByLabel('Model name').fill('synthetic-model');
      const turn = async (both, question, reply, restarted) => {
        fake.script(answer(reply));
        await chat.getByLabel('Question').fill(question);
        await button('Preview').click(); await button('Send').waitFor();
        assert.equal(await notice.isVisible(), restarted);
        const preview = await chat.getByLabel('Exact request').textContent();
        await button('Send').click(); await chat.getByText(reply, { exact: true }).waitFor();
        const wire = fake.requests.at(-1).body;
        assert.deepEqual(wire, Buffer.from(preview));
        for (const marker of ['FixtureHarbor', question]) assert.ok(wire.includes(marker), marker);
        for (const marker of ['FixtureOrchard', 'FixtureOrchard_id']) assert.equal(wire.includes(marker), both, marker);
        return wire;
      };
      const name = narrow ? 'FixtureOrchard' : 'FixtureHarbor';
      const question = `What identifies ${name}?`, reply = `The key is ${name}_id.`;
      await turn(narrow, question, reply, false);
      const second = await turn(!narrow, 'List the current tables.', 'Here is the table summary.', narrow);
      assert.equal(fake.count, 2);
      for (const marker of [question, reply]) assert.equal(second.includes(marker), !narrow, marker);
      assert.deepEqual(JSON.parse(second).messages.map(m => m.role), narrow ? ['system', 'user'] : ['system', 'user', 'assistant', 'user']);
      const rows = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
      const drops = rows.filter(r => r.event === 'history_dropped').map(r => r.reason);
      assert.deepEqual(drops, narrow ? ['selection_narrowed'] : []);
      console.log('T15: both sends matched preview;', narrow ? '2→1: restart shown, copied markers and chat absent' : '1→2: prior question and reply retained', { drops });
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  }
};
