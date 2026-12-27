const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { cmd, launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

// An offscreen node can still pass Playwright's visibility check. Measure the text against the scrollport.
function readable(line) {
  const range = document.createRange();
  range.selectNodeContents(line);
  const r = range.getBoundingClientRect();
  const pane = line.closest('article').parentElement.parentElement.getBoundingClientRect();
  const content = line.closest('.ai-chat-content').getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.top >= Math.max(0, pane.top, content.top) &&
    r.bottom <= Math.min(innerHeight, pane.bottom, content.bottom) && r.left >= Math.max(0, pane.left) &&
    r.right <= Math.min(innerWidth, pane.right);
}

module.exports = test => {
  for (const [width, height] of [[1280, 800], [1024, 700]]) test(`ai long answer: scroll and send a follow-up at ${width}x${height}`, async () => {
    const ud = tmp(), fake = await createProvider();
    let app;
    try {
      const end = 'End of the synthetic answer.', reply = 'The follow-up answer is visible.';
      // Long enough to overflow the transcript, well below the 4 MiB response limit and small enough to replay.
      const lines = Array.from({ length: 1024 }, (_, i) => `Synthetic finding ${i + 1}: inventory data for review.`);
      const long = [...lines, end].join('\n');
      const switchDocs = width === 1280, ask = 'What findings are in this model?';
      const maple = 'List Maple tables.', mapleReply = 'Maple has one table.', keys = 'List Maple keys.';
      if (switchDocs) fake.script(answer(mapleReply), answer(long), answer('Maple has one key.'), answer(reply));
      else fake.script(answer(long), answer(reply));
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud } });
      app = started.app; const { page } = started;
      page.setDefaultTimeout(8000);
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(w, h);
      }, [width, height]);
      await page.waitForFunction(([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      const chat = page.getByRole('dialog', { name: 'AI Assistant' });
      const question = chat.getByRole('textbox', { name: 'Question' });
      const button = name => chat.getByRole('button', { name, exact: true });
      // The first send of a document shows the card; later ones in the same scope go on one press.
      const send = async () => { await button('Send').click(); await chat.getByRole('heading', { name: 'Check before sending' }).waitFor(); await button('Send').click(); };
      const open = async name => {
        if (name) await page.locator('#doctabs [role=tab]').filter({ hasText: `${name}.erm` }).locator('.dtl').click();
        await page.keyboard.press('F1'); await page.click('#ai-ask');
        await chat.getByLabel('Model name').fill('synthetic-model');
      };
      if (switchDocs) {
        for (const name of ['Orchid', 'Maple']) {
          const file = path.join(ud, `${name}.erm`);
          fs.writeFileSync(file, JSON.stringify({ name, target: 'postgres', r: [],
            e: [{ id: 't1', n: `${name}Table`, x: 0, y: 0, a: [{ id: 'c1', n: 'Id', t: 'INT', pk: true }] }] }));
          await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
          await cmd(page, 'open'); await until(page, f => cur === f, file);
        }
        await open('Maple');
        await question.fill(maple); await send();
        await chat.getByText(mapleReply, { exact: true }).waitFor();
        await button('Collapse').click();
      }
      await open(switchDocs ? 'Orchid' : null);
      await button('Send').click();
      await chat.getByText('Type a question first.', { exact: true }).waitFor();
      assert.equal(fake.count, switchDocs ? 1 : 0, 'an empty composer must not send');
      await question.fill(ask);
      await send();

      const marker = chat.getByText(end, { exact: true });
      await marker.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Question');
      if (switchDocs) {
        await button('Collapse').click(); await open('Maple');
        const onlyMaple = text => {
          assert.ok(text.includes(maple) && text.includes(mapleReply));
          for (const token of ['OrchidTable', ask, 'Synthetic finding', end]) assert.ok(!text.includes(token), `unexpected ${token} in Maple`);
        };
        onlyMaple(await chat.innerText());
        await question.fill(keys); await button('Send').click();
        await chat.getByText('Maple has one key.', { exact: true }).waitFor();
        const wire = fake.requests.at(-1).body.toString();
        onlyMaple(wire);
        assert.ok(wire.includes(keys) && wire.includes('MapleTable'));
        console.log('L4 Maple: original turn retained on screen and in follow-up request; no Orchid question, findings or final marker');
        await button('Collapse').click(); await open('Orchid');
        await marker.waitFor();
        assert.doesNotMatch(await chat.innerText(), /Maple/);
      }
      const transcript = chat.getByLabel('Assistant conversation');
      assert.equal(await transcript.locator('article p').count(), lines.length + 1);
      const keyboard = width === 1024, press = key => page.keyboard.press(key);
      const tabTo = async (locator, key) => {
        for (let i = 0; i < 12; i++) {
          if (await locator.evaluate(el => el === document.activeElement)) return;
          await press(key);
        }
        assert.fail(`Could not focus ${locator} with ${key}`);
      };
      if (keyboard) {
        await tabTo(transcript, 'Shift+Tab');
        await press('Home');
      } else {
        await transcript.hover();
        await page.mouse.wheel(0, -600);
      }
      const pane = await transcript.elementHandle();
      await page.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop > el.clientHeight, pane);
      assert.equal(await marker.evaluate(readable), false, 'the final line starts outside the scrolled-up viewport');
      if (keyboard) await press('End');
      else await page.mouse.wheel(0, await transcript.evaluate(el => el.scrollHeight));
      await page.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1, pane);
      assert.equal(await marker.evaluate(readable), true, 'the complete final line must fit in the visible transcript');
      const shot = async name => {
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `long-answer-${name}-${width}.png`) });
      };
      await shot('end');
      console.log(`L4 ${width}x${height}: ${lines.length + 1} lines / ${Buffer.byteLength(long)} bytes; ${keyboard ? 'keyboard' : 'wheel'} scrolling revealed the complete final marker`);

      const pinned = async text => chat.getByText(text, { exact: false }).evaluate(el => {
        const r = el.getBoundingClientRect(); return !el.closest('.ai-chat-content') && r.top >= 0 && r.bottom <= innerHeight;
      });
      await question.fill('fix it'); await button('Send').click();
      assert.ok(await pinned('Do you want an answer, or a change to your model?'), 'clarification stays outside the long transcript'); await question.fill('');
      const followUp = 'Which finding should I review first?';
      if (keyboard) await tabTo(question, 'Tab');
      else await question.click();
      await page.keyboard.type(followUp);
      assert.equal(await question.inputValue(), followUp);
      const index = fake.count;
      fake.pause();
      if (keyboard) {
        await tabTo(button('Send'), 'Tab'); await press('Enter');
      } else await button('Send').click();
      const followUpReply = chat.getByText(reply, { exact: true });
      assert.ok(await pinned('Waiting for synthetic-model…'), 'waiting stays outside the long transcript');
      for (let i = 0; i < 100 && !fake.requests[index]?.body; i++) await page.waitForTimeout(50);
      const request = fake.requests[index];
      assert.ok(request?.body?.includes(followUp), 'the provider received the follow-up');
      if (switchDocs) {
        assert.ok(request.body.includes('OrchidTable') && request.body.includes(ask) && request.body.includes(end));
        assert.doesNotMatch(request.body.toString(), /Maple/);
        console.log('L4 Orchid: follow-up contains the original question and final marker, not Maple');
      }
      assert.equal(request.behaviour, null, 'the provider has not served the held reply');
      assert.equal(await question.isEditable(), false);
      assert.equal(await followUpReply.count(), 0, 'the held reply must not be visible yet');
      fake.resume();
      await followUpReply.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Question');
      assert.equal(await followUpReply.evaluate(readable), true, 'the follow-up reply must be readable without extra scrolling');
      assert.equal(await question.isEditable(), true);
      assert.equal(await question.inputValue(), '');
      assert.equal(fake.count, switchDocs ? 4 : 2);
      await shot('follow-up');
      console.log(`L4 ${width}x${height}: delayed reply readable without scrolling; composer cleared, re-enabled and focused; ${fake.count} loopback requests`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
