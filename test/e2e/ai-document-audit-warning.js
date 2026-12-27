const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai history: T-29/L4 audit warnings reach both document chats', async () => {
    const ud = tmp(), log = path.join(ud, 'ai-audit.jsonl');
    const docs = ['Orchid', 'Maple'].map(name => ({ name, file: path.join(ud, `${name}.erm`),
      question: `What tables are in the ${name} model?`, reply: `${name} synthetic reply.` }));
    for (const { name, file } of docs) fs.writeFileSync(file, JSON.stringify({ name, target: 'postgres', r: [],
      e: [{ id: 't1', n: `${name}Table`, x: 0, y: 0, a: [{ id: 'c1', n: 'FixtureKey', t: 'INT', pk: true }] }] }));
    const fake = await createProvider();
    let app;
    try {
      fake.script(...docs.map(d => answer(d.reply)));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      for (const { file } of docs) {
        await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
        await cmd(page, 'open'); await until(page, f => cur === f, file);
      }
      const tabs = page.locator('#doctabs').getByRole('tab');
      assert.equal(await tabs.count(), 2);
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const warning = chat.getByRole('status').filter({ hasText: /^The answer arrived, but the AI log could not be updated\.$/ });
      const open = async ({ name, file }) => {
        await tabs.filter({ hasText: `${name}.erm` }).locator('.dtl').click();
        await until(page, f => cur === f, file);
        await page.keyboard.press('F1'); await page.click('#ai-ask');
      };
      const replyText = text => chat.getByText(text, { exact: true });
      const readLog = () => fs.readFileSync(log);
      let previous = fs.existsSync(log) ? readLog() : Buffer.alloc(0);
      for (const [i, doc] of docs.entries()) {
        await open(doc);
        await chat.getByLabel('Question').fill(doc.question);
        await button('Send').click();
        await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        fake.pause();
        await button('Send').click();
        for (let n = 0; n < 160 && !fake.requests[i]?.body; n++) await page.waitForTimeout(50);
        assert.equal(fake.count, i + 1);
        assert.equal(fake.requests[i].behaviour, null, 'reply is still held');
        assert.ok(fake.requests[i].body?.includes(doc.question), `${doc.name} sent its question`);
        const before = readLog();
        assert.deepEqual(before.subarray(0, previous.length), previous, 'another send leaves prior audit bytes intact');
        const added = before.subarray(previous.length).toString().trim().split('\n').map(JSON.parse);
        assert.deepEqual(added.map(row => row.event), ['send']);
        // Admission requires a writable log. Fail the answer append only after Send is recorded.
        fs.chmodSync(log, 0o400);
        try {
          assert.throws(() => fs.accessSync(log, fs.constants.W_OK), { code: 'EACCES' });
          fake.resume();
          await replyText(doc.reply).waitFor();
          await button('Send').waitFor();
          assert.equal(await warning.isVisible(), true, `${doc.name} shows the audit failure warning`);
          assert.equal(await replyText(docs[1 - i].reply).count(), 0, `${doc.name} must not display the other reply`);
          assert.deepEqual(readLog(), before, `${doc.name} read-only audit bytes are unchanged`);
          console.log(`T-29/L4 ${doc.name}: own reply and warning visible; no foreign reply; all ${before.length} audit bytes unchanged while read-only.`);
          if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `t29-${doc.name}.png`) });
        } finally {
          fs.chmodSync(log, 0o600);
        }
        previous = before;
        await button('Collapse').click();
      }
      for (const [i, doc] of docs.entries()) {
        await open(doc);
        await replyText(doc.reply).waitFor();
        assert.equal(await replyText(docs[1 - i].reply).count(), 0, `${doc.name} must not restore the other reply`);
        await button('Collapse').click();
      }
      assert.deepEqual(readLog(), previous, 'switching tabs does not change the audit');
      assert.equal(fake.count, 2);
      console.log('T-29/L4: both chats reopened with only their own replies; two loopback requests, no answer rows appended.');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};