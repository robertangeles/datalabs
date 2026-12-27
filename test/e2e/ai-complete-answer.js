const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  for (const action of ['complete', 'stop', 'truncate']) test(`ai chat: local stream ${action}`, () => splitReply(false, action));
  test('ai chat: L4 complete answer appears once after the final bytes', () => splitReply(false));
  test('ai chat: E9 cancelled partial answer stays out of follow-ups', () => splitReply(true));

  async function splitReply(cancel, action) {
    const ud = tmp(), fake = await createProvider();
    const first = 'Orchid has a key', key = 'GardenId', last = ` named ${key}.`;
    const question = 'What are the primary keys?';
    let app, finish;
    try {
      const prefix = action ? `## Keys\n**Orchid** uses \`id\`.\n${'A row.\n'.repeat(20)}sk-${'synthetic'.repeat(3)}\n${first}` : first;
      fake.script({ kind: action ? 'stream' : 'split', first: prefix, last, leadingSpace: action === 'stop',
        truncated: action === 'truncate', paused: resume => { finish = resume; } });
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port, 'ai.localModel': 'synthetic-model' }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      if (action) await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(800, 600);
      });
      const chat = page.locator('#ai-chat'), answers = chat.locator('.ai-answer');
      const button = name => chat.getByRole('button', { name, exact: true });
      await chat.getByLabel('Question').fill(question);
      await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor(); await button('Send').click();
      for (let i = 0; i < 160 && !finish; i++) await new Promise(r => setTimeout(r, 50));
      assert.ok(finish, 'provider flushed the answer prefix');
      assert.equal(JSON.parse(fake.requests[0].body).stream, true);
      if (action) {
        const partial = chat.locator('article').filter({ hasText: first });
        await partial.waitFor();
        const asked = chat.getByText(`You: ${question}`, { exact: true });
        const checkPartial = async () => {
          assert.equal(await partial.getByText('[redacted]', { exact: true }).count(), 1);
          assert.deepEqual(await partial.locator('small,h4,strong,code').allTextContents(),
            ['AI-generated, unverified · the local model · synthetic-model', 'Keys', 'Orchid', 'id']);
          assert.equal(await partial.evaluate(a => a.previousElementSibling?.textContent), `You: ${question}`);
        };
        if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, `stream-${action}.png`) });
        if (action === 'complete') {
          await checkPartial();
          finish();
          await answers.getByText(first + last).waitFor();
          assert.equal(await answers.count(), 1);
          assert.equal(fake.count, 1);
        } else {
          if (action === 'stop') await button('Stop').click();
          finish();
          await button('Try again').waitFor();
          if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, `${action}.png`) });
          const marker = partial.getByText(action === 'stop' ? 'Stopped' : 'Cut off', { exact: true });
          await marker.waitFor();
          assert.ok(await marker.evaluate(e => {
            const pane = e.closest('.ai-chat-content').getBoundingClientRect(), box = e.getBoundingClientRect();
            return e.closest('.ai-chat-content').scrollTop > 0 && box.top >= pane.top && box.bottom <= pane.bottom;
          }));
          await checkPartial();
          assert.ok(await chat.getByLabel('Question').evaluate(e => e === document.activeElement));
          if (action === 'truncate') assert.equal(await chat.locator(':scope > [role=status]').textContent(),
            'The reply was cut off. This partial reply won’t be sent as history.');
          await button('Try again').click();
          assert.equal(fake.count, 1);
          fake.script(answer('Fresh reply only.'));
          await button('Send').click();
          await answers.getByText('Fresh reply only.').waitFor();
          assert.equal(fake.count, 2);
          assert.deepEqual(fake.requests[1].body, fake.requests[0].body);
          assert.ok(!(await chat.innerText()).includes(key));
        }
        assert.equal(await asked.count(), 1);
        return;
      }
      // Keep the body open across paints; catch a transient prefix even if later replaced.
      const markers = [first, key];
      const watch = await chat.evaluateHandle(async (panel, discarded) => {
        const leaked = () => discarded.some(text => panel.textContent.includes(text));
        let seen = leaked(), waiting = true;
        const observer = new MutationObserver(() => {
          if (leaked() || (waiting && panel.querySelector('.ai-answer'))) seen = true;
        });
        observer.observe(panel, { childList: true, subtree: true, characterData: true });
        await new Promise(resolve => setTimeout(resolve, 300));
        if (seen || panel.querySelector('.ai-answer')) throw new Error('Assistant displayed an unfinished answer');
        waiting = false;
        return () => { observer.disconnect(); return seen || leaked(); };
      }, markers);
      assert.match(await chat.innerText(), /Waiting for synthetic-model…/);
      console.log('L4 paused: JSON fallback, waiting, no answer or prefix');
      if (cancel) {
        await button('Stop').click();
        await chat.getByText(/Stopped\. The request may already have reached the provider/).waitFor();
        finish();
        assert.equal(await answers.count(), 0);
        const next = 'What tables have foreign keys?';
        await chat.getByLabel('Question').fill(next);
        fake.script(answer('Fresh reply only.'));
        await button('Send').click(); // approved scope: one press sends
        await answers.getByText('Fresh reply only.', { exact: true }).waitFor();
        await button('What was sent').click();
        const request = chat.getByLabel('Exact request');
        await chat.getByText('Details', { exact: true }).click();
        await request.waitFor();
        const preview = await request.textContent();
        for (const text of [...markers, question]) assert.ok(!preview.includes(text), `request retained ${text}`);
        const { messages } = JSON.parse(preview);
        assert.deepEqual(messages.map(m => m.role), ['system', 'user']);
        assert.equal(messages[1].content.split(next).length - 1, 1);
        assert.equal(fake.count, 2);
        assert.deepEqual(fake.requests[1].body, Buffer.from(preview));
        assert.equal(await watch.evaluate(stop => stop()), false, 'discarded text appeared in chat');
        assert.deepEqual(await answers.locator('p').allTextContents(), ['Fresh reply only.']);
        console.log('E9 cancelled before final bytes: no discarded text in chat; shown request = sent bytes, one fresh question, one fresh answer');
        return;
      }
      assert.equal(await watch.evaluate(stop => stop()), false);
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
  }
};
