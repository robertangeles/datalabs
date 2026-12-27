const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai compare E9: editing during a request discards the late reply and allows a fresh answer', async () => {
    const ud = tmp(), source = path.join(ud, 'source.erm'), dest = path.join(ud, 'destination.erm');
    const table = n => ({ id: n, n, pn: n, x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: `${n}_key`, n: 'fixture_key', t: 'INT', pk: true }] });
    const model = e => JSON.stringify({ name: 'E9 fixture', target: 'postgres', e, r: [] });
    const orders = table('FixtureOrders'), copied = table('FixtureOrchard');
    fs.writeFileSync(dest, model([orders])); fs.writeFileSync(source, model([orders, copied]));
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const channel = 'ai:send';
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud, ER_TEST_IPC_DELAY: JSON.stringify({ [channel]: 'gate' }) } });
      app = started.app; const { page } = started;
      await app.evaluate((_, ch) => process.__ipcGate(ch, false), channel);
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
      assert.deepEqual(await page.evaluate(() => M.e.map(e => e.n)), [orders.n, copied.n]);

      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const review = page.locator('#ai-review');
      const state = () => page.evaluate(() => ({ bytes: snap(), undo: JSON.stringify({ hist, hi }) }));
      await chat.getByLabel('Model name').fill('synthetic-model');
      const late = 'Obsolete fixture answer';
      const rename = 'Rename FixtureOrders to FixtureSales', proposal = JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'FixtureSales' }]);
      // card: the first request and the first change request are checked before they go; later ones go on one press.
      const sendPaused = async (question, reply, card = false) => {
        const i = fake.count;
        fake.pause(); fake.script(answer(reply));
        await chat.getByLabel('Question').fill(question);
        if (card) {
          await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
          assert.equal(fake.count, i, 'the card has not sent');
        }
        const send = await button('Send').elementHandle();
        await send.evaluate(button => {
          const run = button.onclick;
          button.onclick = event => { button.onclick = run; button.pending = run(event); };
        });
        await button('Send').click();
        for (let n = 0; n < 160 && !fake.requests[i]?.body; n++) await page.waitForTimeout(50);
        const request = fake.requests[i];
        assert.ok(request?.body?.includes(copied.n), 'the paused request includes the Compare copy');
        assert.equal(request.behaviour, null, 'no reply reached the app yet');
        return { request, send };
      };
      const accept = review.getByRole('button', { name: 'Accept all (one undo step)', exact: true });
      for (const [i, question, reply] of [
        [0, 'Describe the original compared model', late],
        [1, rename, proposal],
        [2, rename, proposal],
        [3, 'Describe the now obsolete model', 'Obsolete queued answer'],
        [4, 'Describe the model before undo', 'Obsolete restored-by-undo answer'],
      ]) {
        const queued = i >= 2;
        if (queued) await app.evaluate((_, ch) => process.__ipcGate(ch, true), channel);
        const { request, send } = await sendPaused(question, reply, i < 2);
        if (queued) {
          fake.resume();
          const held = () => app.evaluate((_, ch) => process.__ipcHeld[ch], channel);
          for (let n = 0; n < 160 && !await held(); n++) await page.waitForTimeout(50);
          assert.equal(await held(), 1, 'main finished; the reply is waiting for renderer delivery');
          if (i === 2) assert.equal(JSON.parse(fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').at(-1)).event, 'proposal');
        }
        const before = await state();
        // Commit through the normal model edit path while the modal chat is waiting.
        await page.evaluate(([id, name]) => { M.e.find(e => e.id === id).n = name; commit(); }, [copied.id, `${copied.n}Edited${i}`]);
        if (i === 4) await page.evaluate(() => CMDS.undo()); // The modal blocks clicks on the Undo toolbar.
        const edited = await state();
        assert.notEqual(edited.undo, before.undo);
        if (i === 4) assert.equal(edited.bytes, before.bytes, 'Undo restores bytes, not the editor revision');
        else assert.equal(JSON.parse(edited.bytes).e.find(e => e.id === copied.id).n, `${copied.n}Edited${i}`);
        if (queued) {
          assert.equal(await app.evaluate((_, ch) => process.__ipcRelease(ch), channel), 1);
          await app.evaluate((_, ch) => process.__ipcGate(ch, false), channel);
        } else fake.resume();
        assert.equal(request.behaviour, 'answer');
        await send.evaluate(button => button.pending.then(() => true));
        assert.equal(fake.count, i + 1, 'one request per action');
        assert.equal(await chat.locator('.ai-answer').count(), 0, 'obsolete answers must not appear');
        assert.equal(await review.isVisible(), false, 'obsolete proposals must not be offered for Accept');
        assert.equal(await accept.count(), 0);
        const reason = 'The model changed. Send it again.';
        assert.ok(await chat.getByText(reason).isVisible());
        if (reply === proposal) console.log(`K-APPLY-4: ${reason} No review or Accept action.`);
        assert.deepEqual(await state(), edited, 'exact edited model and undo history survive the late reply');
        if (i === 3 && process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'e9-stale-reply.png') });
        console.log(`E9 ${['provider answer', 'provider proposal', 'queued proposal IPC', 'queued answer IPC', 'queued answer after Undo'][i]}: discarded; ${Buffer.byteLength(edited.bytes)} model bytes and undo history preserved`);
      }
      const edited = await state(), current = 'Current fixture answer';
      fake.script(answer(current));
      await chat.getByLabel('Question').fill('Describe the updated compared model');
      await button('Send').click();
      await chat.getByText(current, { exact: true }).waitFor();
      assert.equal(fake.count, 6);
      const wire = fake.requests[5].body.toString();
      assert.match(wire, /FixtureOrchardEdited3/);
      assert.doesNotMatch(wire, /Obsolete fixture answer|Describe the original compared model|Obsolete queued answer|Describe the now obsolete model|Obsolete restored-by-undo answer|Describe the model before undo/);
      assert.deepEqual(await state(), edited);
      console.log('E9 retry: current answer visible; wire includes the edit and excludes the obsolete turn');

      const { request, send } = await sendPaused(rename, proposal);
      assert.deepEqual(await state(), edited);
      fake.resume();
      await send.evaluate(button => button.pending.then(() => true));
      assert.equal(request.behaviour, 'answer');
      await accept.waitFor();
      assert.ok(await accept.isEnabled());
      assert.match(await review.innerText(), /FixtureOrders.*FixtureSales/s);
      assert.deepEqual(await state(), edited, 'review must not apply the rename or change undo history');
      console.log('K-APPLY-4: no intervening edit; identical rename reached review with Accept enabled, model and undo history unchanged');

      await review.getByRole('button', { name: 'Reject', exact: true }).click();
      const movedReply = 'The answer still describes the diagram before the move.';
      await sendPaused('Describe the diagram before the layout move', movedReply);
      const box = await page.locator('#cv g[data-e]').first().boundingBox(), beforeMove = await state();
      await page.mouse.move(box.x + 18, box.y + 12); await page.mouse.down();
      await page.mouse.move(box.x + 58, box.y + 43, { steps: 5 }); await page.mouse.up();
      assert.notEqual((await state()).bytes, beforeMove.bytes, 'the drag committed a movement');
      await button('Collapse').click(); fake.resume();
      const tab = page.getByRole('button', { name: 'AI Assistant · reply ready', exact: true });
      await tab.click(); await chat.getByText(movedReply, { exact: true }).waitFor();
      await chat.getByText('The model changed after you asked.', { exact: true }).waitFor();
      const sent = fake.count, now = 'The diagram has two tables.';
      fake.script(answer(now));
      await chat.getByLabel('Question').fill('What is in the diagram now?'); await button('Send').click();
      await chat.getByText(now, { exact: true }).waitFor();
      assert.equal(fake.count, sent + 1, 'one press, one request');
      await button('What was sent').click();
      const newBytes = await chat.getByLabel('Exact request').textContent();
      assert.deepEqual(fake.requests.at(-1).body, Buffer.from(newBytes));
      assert.match(newBytes, /What is in the diagram now/);
      assert.doesNotMatch(newBytes, /before the layout move|still describes the diagram/);
      console.log('Dock: a real drag kept its warned reply on screen only; it was not replayed into the next request.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
