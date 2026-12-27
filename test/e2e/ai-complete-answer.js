const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  for (const action of ['complete', 'read-up', 'personality-reset', 'stop', 'truncate']) test(`ai chat: local stream ${action}`, () => splitReply(false, action));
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
        const act = button('Turn into model changes');
        assert.equal(await act.count(), 0, 'unfinished advice cannot become a proposal');
        if (action === 'personality-reset') {
          const original = page.locator('#doctabs [role=tab]').first();
          await button('Collapse').click();
          await cmd(page, 'options');
          const opt = page.locator('#opt');
          await opt.locator('#opt-cat').selectOption('ai');
          await opt.getByRole('tab', { name: 'Model Personality', exact: true }).click();
          await opt.getByRole('textbox', { name: 'Model Personality', exact: true }).fill('Keep answers short.');
          await opt.getByRole('button', { name: 'Save', exact: true }).click();
          await opt.getByRole('button', { name: 'Undo save', exact: true }).waitFor();
          await opt.getByRole('button', { name: 'OK', exact: true }).click();
          await page.click('#ai-chat-reopen');
          await chat.getByText('The next question starts fresh', { exact: false }).waitFor();
          await button('Collapse').click(); await cmd(page, 'new');
          assert.equal(await original.getAttribute('aria-selected'), 'false');
          await cmd(page, 'askAssistant');
          finish();
          const next = 'Which tables have foreign keys?', fresh = 'Fresh reply only.';
          await chat.getByLabel('Question').fill(next);
          await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
          const bytes = await chat.getByLabel('Exact request').textContent();
          assert.deepEqual(JSON.parse(bytes).messages.map(m => m.role), ['system', 'user']);
          assert.ok(!bytes.includes(question) && !bytes.includes(first));
          fake.script(answer(fresh));
          await button('Send').click(); await answers.filter({ hasText: fresh }).waitFor();
          assert.deepEqual(fake.requests[1].body, Buffer.from(bytes));
          assert.doesNotMatch(await chat.innerText(), /Orchid|GardenId/);
          const nextReply = answers.filter({ hasText: fresh });
          assert.equal(await nextReply.count(), 1, 'the next reply belongs in the new document');
          assert.equal(await nextReply.evaluate(e => e.previousElementSibling?.textContent), `You: ${next}`);
          await button('Collapse').click(); await original.locator('.dtl').click();
          await cmd(page, 'askAssistant');
          assert.equal(await partial.count(), 1, 'the next reply must not replace the original partial');
          assert.equal(await nextReply.count(), 0, 'the next reply must not appear in the original document');
          assert.doesNotMatch(await chat.innerText(), /GardenId/);
          return;
        }
        if (action === 'complete' || action === 'read-up') {
          await checkPartial();
          const pane = chat.locator('.ai-chat-content');
          if (action === 'read-up') {
            assert.ok(await pane.evaluate(e => e.scrollTop > 24), 'the partial reply was following before scrolling up');
            await pane.evaluate(e => { e.scrollTop = 0; });
          }
          finish();
          await answers.getByText(first + last).waitFor();
          assert.equal(await answers.count(), 1);
          assert.equal(await asked.count(), 1);
          await act.waitFor();
          await button('Send').waitFor();
          if (action === 'read-up') {
            assert.equal(await pane.evaluate(e => e.scrollTop), 0, 'completing a reply preserves the reader’s scroll');
            return;
          }
          const { top, bottom } = await act.evaluate(e => {
            const box = e.getBoundingClientRect(), viewport = e.closest('.ai-chat-content').getBoundingClientRect();
            return { top: box.top - viewport.top, bottom: box.bottom - viewport.bottom };
          });
          if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, 'stream-done.png') });
          assert.ok(top >= 0 && bottom <= 0, `follow-up button is clipped: top offset ${top}, bottom offset ${bottom}`);
          console.log(`800×600 follow-up: ${bottom}px beyond pane bottom`);
          const draft = 'my unfinished draft', questionBox = chat.getByLabel('Question');
          const modelState = () => page.evaluate(() => [M.e.map(e => e.n), hi]);
          const before = await modelState();
          await questionBox.fill(draft);
          await act.click();
          await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
          const request = await chat.getByLabel('Exact request').textContent();
          assert.ok(request.includes(first + last) && request.includes('Make the change you suggested.'));
          assert.equal(fake.count, 1, 'preview does not send');
          fake.script(answer(JSON.stringify([{ op: 'addEntity', ref: 't', n: 'StreamFollowUp' },
            { op: 'addAttr', e: 't', ref: 'id', n: 'id', t: 'INT', pk: true }])));
          await button('Send').click();
          const accept = page.locator('#ai-review').getByRole('button', { name: 'Accept all (one undo step)' });
          await accept.waitFor().catch(async error => { throw new Error(await chat.locator(':scope > [role=status]').textContent(), { cause: error }); });
          assert.deepEqual(fake.requests[1].body, Buffer.from(request));
          assert.deepEqual(await modelState(), before, 'review has not applied the proposal');
          await accept.click();
          await chat.getByText('Proposed changes: applied.').waitFor();
          assert.deepEqual(await modelState(), [[...before[0], 'StreamFollowUp'], before[1] + 1]);
          assert.equal(await questionBox.inputValue(), draft);
          await page.locator('#qat').getByRole('button', { name: 'Undo' }).click();
          assert.deepEqual(await modelState(), before);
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
