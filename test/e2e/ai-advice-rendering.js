const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai chat: prefaced advice never exposes plan bytes while streaming or after completion', async () => {
    const ud = tmp(), fake = await createProvider(), file = path.join(ud, 'sales.erm');
    let app, finish;
    try {
      fs.writeFileSync(file, JSON.stringify({ name: 'Sales', target: 'postgres', r: [], e: [
        { id: 'sales', n: 'Sales', x: 0, y: 0, a: [{ id: 'sid', n: 'sale_id', t: 'INT', pk: true }] },
      ] }));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      const capture = await trackAiPreviews(app);
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
      await cmd(page, 'open'); await until(page, f => cur === f, file);
      await page.selectOption('#viewmode', 'logical'); await until(page, () => VIEW === 'logical');
      await stub(app, 'showMessageBox', { response: 1 });
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), send = chat.getByRole('button', { name: 'Send', exact: true });
      const question = chat.getByLabel('Question'), answers = chat.locator('.ai-answer');
      const snapshot = () => page.evaluate(() => snap());
      const before = await snapshot(), intro = 'Here are my recommendations:';
      const add = { op: 'addAttr', e: 'E1', ref: 'rec', n: 'recorded_on', t: 'DATE', nn: false };
      const json = JSON.stringify({ recommendations: [{ requires: [], operations: [add] }] });
      const split = json.indexOf('recorded_on');
      fake.script({ kind: 'stream', first: `${intro}\n${json.slice(0, split)}`, last: json.slice(split), paused: resume => { finish = resume; } });
      await question.fill('What improvements would you recommend?');
      await chat.evaluate(node => {
        node.dataset.rawPlanSeen = 'false';
        const scan = text => { if (text?.includes('"recommendations"') || text?.includes('"addAttr"')) node.dataset.rawPlanSeen = 'true'; };
        const observer = new MutationObserver(records => {
          scan(node.textContent);
          for (const record of records) for (const added of record.addedNodes) scan(added.textContent);
        });
        observer.observe(node, { childList: true, subtree: true });
      });
      await send.click();
      await answers.filter({ hasText: intro }).waitFor();
      assert.ok(finish, 'provider has not sent the end of the plan');
      assert.equal(await chat.getAttribute('data-raw-plan-seen'), 'false', 'the streaming prefix must hide every plan byte');
      assert.deepEqual(fake.requests[0].body, Buffer.from((await capture()).result.body));
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(800, 600);
      });
      if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, 'advice-stream-800.png') });
      finish();
      await answers.getByText('The recommendations could not be read. Your model has not changed. Ask again.', { exact: true }).waitFor();
      assert.equal(await chat.getAttribute('data-raw-plan-seen'), 'false');
      assert.equal(fake.count, 1, 'an unreadable reply must not retry');
      assert.equal(await snapshot(), before);
      assert.equal(await page.locator('#ai-review').isVisible(), false);
      if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, 'advice-unreadable-800.png') });
      fake.script(answer(JSON.stringify([add])));
      await question.fill('Update the model as per your recommendations.');
      await send.click();
      await send.waitFor();
      assert.equal(await page.locator('#ai-review').isVisible(), false, 'unreadable advice cannot ground a follow-up review');
      assert.equal(await snapshot(), before);
      assert.ok(fake.count <= 2, 'only the user can send another request');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
