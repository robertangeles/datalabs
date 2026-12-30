const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  for (const queued of [false, true]) test(`ai L4 close document: discards ${queued ? 'queued proposal' : 'paused answer'} and accepts a fresh request`, async () => {
    const ud = tmp(), file = path.join(ud, 'reopen.erm'), channel = 'ai:send';
    const original = JSON.stringify({ name: 'Reopen fixture', target: 'postgres', e: [
      { id: 'orders', n: 'FixtureOrders', pn: 'FixtureOrders', x: 0, y: 0, sec: { cls: 'public' }, a: [{ id: 'key', n: 'fixture_key', t: 'INT', pk: true }] },
    ], r: [] });
    fs.writeFileSync(file, original);
    const fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud, ER_TEST_IPC_DELAY: JSON.stringify(queued ? { [channel]: 'gate' } : {}) } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      const openFile = async () => { await cmd(page, 'open'); await until(page, f => cur === f, file); };
      await openFile();
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      const id = await page.evaluate(() => curDoc.id);
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review'), answers = chat.locator('.ai-answer');
      const button = name => chat.getByRole('button', { name, exact: true });
      const question = chat.getByLabel('Question'), openChat = () => page.evaluate(() => CMDS.askAssistant());
      const preview = async text => {
        await chat.getByLabel('Model name').fill('synthetic-model'); await question.fill(text);
        if (text === oldPrompt && queued) { await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor(); }
      };
      const snapshot = () => page.evaluate(() => ({ model: snap(), undo: hist, index: hi, dirty }));
      const oldPrompt = queued ? 'Rename FixtureOrders to FixtureRetired' : 'Describe the old fixture';
      const oldAnswer = 'Obsolete fixture answer', fresh = 'Fresh fixture answer';
      const other = path.join(ud, 'maple.erm'), maple = 'Describe Maple tables', reply = 'Maple has one table';
      if (!queued) {
        fs.writeFileSync(other, original.replaceAll('FixtureOrders', 'MapleOrders'));
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [other] });
        await cmd(page, 'open'); await until(page, f => cur === f, other);
        fake.script(answer(reply));
        await openChat(); await preview(maple); await button('Send').click();
        await chat.getByText(reply, { exact: true }).waitFor();
        await button('Collapse').click();
        await page.locator('#doctabs .dtl').filter({ hasText: 'reopen.erm' }).click();
        await until(page, oldId => curDoc.id === oldId, id);
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      }
      const index = queued ? 0 : 1;
      assert.equal(fake.count, index);
      const mapleKeys = 'Maple has one key';
      fake.script(answer(queued ? JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'FixtureRetired' }]) : oldAnswer), answer(queued ? fresh : mapleKeys));
      fake.pause();
      await openChat(); await preview(oldPrompt);
      const send = await button('Send').elementHandle();
      await send.evaluate(el => { const run = el.onclick; el.onclick = event => { el.onclick = run; el.pending = run(event); }; });
      await button('Send').click();
      for (let i = 0; i < 160 && !fake.requests[index]?.body; i++) await page.waitForTimeout(50);
      assert.equal(fake.count, index + 1);
      const pending = fake.requests[index];
      assert.ok(pending.body?.includes(oldPrompt), 'provider received the original request');
      assert.equal(pending.behaviour, null, 'provider reply paused');
      if (queued) {
        fake.resume();
        const held = () => app.evaluate((_, ch) => process.__ipcHeld[ch], channel);
        for (let i = 0; i < 160 && !await held(); i++) await page.waitForTimeout(50);
        assert.equal(await held(), 1, 'proposal waiting for renderer delivery');
        const events = fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
        assert.equal(events.at(-1).event, 'proposal', 'main actually prepared a proposal');
      }

      // Invoke File > Close directly: closing the modal chat first would cancel the request.
      await page.evaluate(() => CMDS.closeModel());
      await until(page, oldId => !docs.some(d => d.id === oldId), id);
      if (queued) {
        assert.equal(await app.evaluate((_, ch) => process.__ipcRelease(ch), channel), 1);
        await app.evaluate((_, ch) => process.__ipcGate(ch, false), channel);
      } else fake.resume();
      assert.equal(pending.behaviour, 'answer');
      await send.evaluate(el => el.pending.then(() => true));
      assert.equal(await answers.count(), 0, 'no late answer while closed');
      assert.equal(await review.isVisible(), false, 'no late proposal while closed');
      assert.equal(await chat.isVisible(), false, 'closing the document also closes its dock');
      if (!queued) {
        assert.equal(await page.evaluate(() => cur), other);
        await openChat();
        const checkMaple = text => {
          for (const own of [maple, reply]) assert.ok(text.includes(own), `missing ${own}`);
          for (const foreign of [oldPrompt, oldAnswer]) assert.ok(!text.includes(foreign), `unexpected ${foreign}`);
        };
        await chat.getByText(reply, { exact: true }).waitFor();
        checkMaple(await chat.innerText());
        const followUp = 'List Maple keys';
        await question.fill(followUp);
        await button('Send').click(); // Maple's scope is approved: one press sends
        await chat.getByText(mapleKeys, { exact: true }).waitFor();
        const exact = (await capture()).result.body;
        assert.equal(fake.count, 3);
        const wire = fake.requests[2].body.toString();
        assert.equal(wire, exact);
        assert.ok(wire.includes(followUp));
        checkMaple(wire);
        console.log('L4 paused close: Maple retained its turn on screen and in the exact follow-up request; neither contained the closed question or late answer');
        await button('Collapse').click();
        fake.script(answer(fresh));
      }
      await openFile();
      assert.notEqual(await page.evaluate(() => curDoc.id), id, 'same file opened as a new document');
      const before = await snapshot();
      assert.equal(JSON.parse(before.model).e[0].n, 'FixtureOrders');
      assert.equal(before.dirty, false);
      await openChat();
      assert.equal(await answers.count(), 0, 'no late answer after reopen');
      assert.equal(await review.isVisible(), false, 'no late proposal after reopen');
      assert.equal(await question.inputValue(), '');
      console.log(`L4 ${queued ? 'queued proposal' : 'paused answer'}: close → deliver → reopen same file; zero answers, no proposal, model clean`);

      await preview('Describe the reopened fixture');
      await button('Send').click();
      await answers.getByText(fresh, { exact: true }).waitFor();
      assert.equal(await answers.count(), 1);
      assert.equal(await review.isVisible(), false);
      assert.equal(fake.count, queued ? 2 : 4);
      assert.doesNotMatch(fake.requests.at(-1).body.toString(), /Describe the old fixture|Obsolete fixture answer|FixtureRetired|Maple/);
      assert.deepEqual(await snapshot(), before);
      assert.equal(fs.readFileSync(file, 'utf8'), original);
      assert.deepEqual(errors, []);
      console.log('L4 fresh request: one visible fresh answer, no stale history in request, file unchanged, no renderer errors');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
