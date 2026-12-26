const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai chat: L4 complete answer appears once after the final bytes', async () => {
    const ud = tmp(), fake = await createProvider();
    const first = 'Orchid has a key', last = ' named GardenId.';
    let app, finish;
    try {
      fake.script({ kind: 'split', first, last, paused: resume => { finish = resume; } });
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), answers = chat.locator('.ai-answer');
      const button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Question').fill('What are the primary keys?');
      await button('Preview').click(); await button('Send').click();
      for (let i = 0; i < 160 && !finish; i++) await new Promise(r => setTimeout(r, 50));
      assert.ok(finish, 'provider flushed the answer prefix');
      assert.equal(JSON.parse(fake.requests[0].body).stream, false);
      // Keep the body open across paints; catch a transient prefix even if later replaced.
      await chat.evaluate(async (panel, prefix) => {
        const partial = () => panel.textContent.includes(prefix) || panel.querySelector('.ai-answer');
        let seen = !!partial();
        const observer = new MutationObserver(() => { if (partial()) seen = true; });
        observer.observe(panel, { childList: true, subtree: true, characterData: true });
        await new Promise(resolve => setTimeout(resolve, 300));
        observer.disconnect();
        if (seen) throw new Error('Assistant displayed an unfinished answer');
      }, first);
      assert.match(await chat.innerText(), /Waiting for the answer/);
      console.log('L4 paused: stream=false, waiting, no answer or prefix');
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'l4-paused.png') });
      finish();
      await answers.getByText(first + last, { exact: true }).waitFor();
      assert.equal(await answers.count(), 1);
      assert.deepEqual(await answers.locator('p').allTextContents(), [first + last]);
      assert.equal(fake.count, 1);
      console.log('L4 finished: one request, one visible answer matching both parts exactly');
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'l4-finished.png') });
    } finally {
      try { if (app) await app.close(); } finally { await fake.close(); }
    }
  });
};
