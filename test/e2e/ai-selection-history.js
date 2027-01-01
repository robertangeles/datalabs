const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare T15 selection: narrowing restarts only the affected chat and removes the copied table (L4)', () => run(true));
  test('ai compare T15 selection: widening retains one exchange and withholds the excluded table', () => run(false));

  async function run(narrow) {
    const ud = tmp(), fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await until(page, () => !!document.getElementById('ai-ask'));
      const excluded = 'FixtureWithheld';
      const ids = await page.evaluate(excluded => {
        const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' },
          a: [{ id: n + '_key', n: n + '_id', t: 'INT', pk: true }] });
        M.e.push(table('FixtureHarbor'));
        const source = { target: 'postgres', e: [table('FixtureHarbor'), table('FixtureOrchard')], r: [] };
        const schema = m => physicalSchema(m, null, 'postgres', undefined, true);
        const { rows } = CMP.compareModels(schema(M), schema(source), 'postgres');
        const add = rows.find(row => row.b?.ops.some(o => o.op === 'createTable'));
        CMP.setResolution(rows, add.id, 'toCurrent');
        CMP.applyToModel(M, CMP.chosen(rows).current, 'postgres'); commit();
        if (excluded) { M.e.push(table(excluded)); commit(); }
        return ['FixtureHarbor', 'FixtureOrchard'].map(n => M.e.find(e => e.n === n).id);
      }, narrow ? null : excluded);
      // The panel has no picker yet. Supply only scope at the preview IPC boundary.
      const one = [ids[0]];
      // Keep the third table in the raw scope to exercise the real exclusion filter.
      const scopes = narrow ? [ids, ids, one, ids] : [[...one, excluded], [...ids, excluded]];
      await app.evaluate(({ ipcMain }, scopes) => {
        const preview = ipcMain._invokeHandlers.get('ai:preview');
        ipcMain.removeHandler('ai:preview');
        ipcMain.handle('ai:preview', (event, request) => preview(event, { ...request, scope: scopes.shift() }));
      }, scopes);
      const capture = await trackAiPreviews(app);
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      if (!narrow) {
        assert.deepEqual(await page.evaluate(id => api.ai.exclusions(curDoc.id, id), excluded), { ids: [excluded] });
      }
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const notice = chat.getByRole('status').filter({ hasText: 'Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.' });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const turn = async (question, reply, restarted = false, approved = false) => {
        if (!await chat.isVisible()) {
          await page.keyboard.press('F1'); await page.click('#ai-ask');
          await require('../helpers').chooseLocal(chat, 'synthetic-model');
        }
        fake.script(answer(reply));
        await chat.getByLabel('Question').fill(question);
        const beforeSend = fake.count;
        await button('Send').click();
        if (!approved) {
          await card.waitFor();
          assert.equal(fake.count, beforeSend, 'preview sends nothing');
          assert.equal(await notice.isVisible(), restarted);
          await button('Send').click();
        }
        await chat.getByText(reply, { exact: true }).waitFor();
        if (approved) {
          assert.equal(await card.count(), 0, 'within the approved scope one press sends');
          assert.equal(await notice.isVisible(), restarted);
        }
        const preview = (await capture()).result.body;
        const wire = fake.requests.at(-1).body;
        assert.deepEqual(wire, Buffer.from(preview));
        assert.equal(fake.count, beforeSend + 1);
        if (!narrow) assert.equal(await notice.isVisible(), false, 'no restart after the reply');
        assert.ok(wire.includes(question));
        if (narrow) await button('Collapse').click();
        return wire;
      };
      const checkA = (wire, both) => {
        assert.ok(wire.includes('FixtureHarbor'));
        assert.ok(!wire.includes('Maple'));
        for (const marker of ['FixtureOrchard', 'FixtureOrchard_id']) assert.equal(wire.includes(marker), both, marker);
        if (!narrow) {
          const latest = JSON.parse(wire).messages.at(-1).content;
          const catalog = latest.match(/<untrusted_data>\n(.*)\n<\/untrusted_data>/)?.[1];
          assert.ok(catalog?.includes('FixtureHarbor_id'), 'first table stays in current context');
          assert.equal(catalog.includes('FixtureOrchard_id'), both, 'second eligible table in current context');
          assert.ok(!wire.includes(excluded), 'excluded table and column stay out of preview and request');
        }
      };
      const name = narrow ? 'FixtureOrchard' : 'FixtureHarbor';
      const question = `What identifies ${name}?`, reply = `The key is ${name}_id.`;
      checkA(await turn(question, reply), narrow);
      const tabs = page.locator('#doctabs').getByRole('tab');
      const bQuestion = 'List Maple keys.', bReply = 'Maple answer.';
      const drops = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).filter(r => r.event === 'history_dropped').map(r => r.reason);
      if (narrow) {
        // Reuse A's entity IDs with distinct names to detect cross-document context.
        const file = path.join(ud, 'Maple.erm');
        fs.writeFileSync(file, JSON.stringify({ name: 'Maple', target: 'postgres', r: [],
          e: ids.map((id, i) => ({ id, n: `MapleTable${i}`, x: 0, y: 0, sec: { cls: 'public' },
            a: [{ id: `key${i}`, n: `MapleKey${i}`, t: 'INT', pk: true }] })) }));
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await cmd(page, 'open'); await until(page, f => cur === f, file);
        assert.equal(await tabs.count(), 2);
        const firstB = await turn(bQuestion, bReply);
        for (const marker of [question, reply, 'FixtureHarbor', 'FixtureOrchard']) assert.ok(!firstB.includes(marker), marker);
        for (const marker of ['MapleTable0', 'MapleTable1']) assert.ok(firstB.includes(marker), marker);
        assert.deepEqual(drops(), []);
        await tabs.first().locator('.dtl').click();
      }
      const follow = 'List the current tables.', summary = 'Here is the table summary.';
      const second = await turn(follow, summary, narrow);
      checkA(second, !narrow);
      for (const marker of [question, reply]) assert.equal(second.includes(marker), !narrow, marker);
      const { messages } = JSON.parse(second);
      assert.deepEqual(messages.map(m => m.role), narrow ? ['system', 'user'] : ['system', 'user', 'assistant', 'user']);
      if (!narrow) {
        assert.deepEqual(messages.slice(1, -1).map(m => m.content), [question, reply]);
        for (const turn of [question, reply]) assert.equal(second.toString().split(turn).length - 1, 1, `one occurrence: ${turn}`);
      }
      assert.deepEqual(drops(), narrow ? ['selection_narrowed'] : []);
      if (narrow) {
        await tabs.last().locator('.dtl').click();
        const secondB = await turn('Describe Maple tables.', 'Maple summary.', false, true);
        for (const marker of [bQuestion, bReply, 'MapleTable0', 'MapleTable1']) assert.ok(secondB.includes(marker), marker);
        for (const marker of [question, reply, follow, summary, 'FixtureHarbor', 'FixtureOrchard']) assert.ok(!secondB.includes(marker), marker);
        assert.deepEqual(drops(), ['selection_narrowed']);
      }
      assert.equal(fake.count, narrow ? 4 : 2);
      console.log('T15: all sends matched preview;', narrow ? 'A 2→1: restart shown, copied markers and chat absent; B retained only its own turn without restart' : '1→2: both eligible tables in current context; prior question and reply once each; third table withheld; no restart notice before or after reply', { drops: drops() });
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  }
};
