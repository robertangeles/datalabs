const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until } = require('../helpers');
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
      fake.script(answer(long), answer(reply));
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
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.getByRole('dialog', { name: 'AI Assistant' });
      const question = chat.getByRole('textbox', { name: 'Question' });
      const button = name => chat.getByRole('button', { name, exact: true });
      const send = async () => { await button('Preview').click(); await button('Send').click(); };
      await chat.getByLabel('Model name').fill('synthetic-model');
      await button('Preview').click();
      await chat.getByText('Type a question first.', { exact: true }).waitFor();
      assert.equal(fake.count, 0, 'an empty composer must not send');
      await question.fill('What findings are in this model?');
      await send();

      const marker = chat.getByText(end, { exact: true });
      await marker.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Question');
      const transcript = chat.locator('article.ai-answer').locator('..').locator('..');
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
      else await page.mouse.wheel(0, 1200);
      await page.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1, pane);
      assert.equal(await marker.evaluate(readable), true, 'the complete final line must fit in the visible transcript');
      const shot = async name => {
        if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `long-answer-${name}-${width}.png`) });
      };
      await shot('end');
      console.log(`L4 ${width}x${height}: ${lines.length + 1} lines / ${Buffer.byteLength(long)} bytes; ${keyboard ? 'keyboard' : 'wheel'} scrolling revealed the complete final marker`);

      const followUp = 'Which finding should I review first?';
      if (keyboard) await tabTo(question, 'Tab');
      else await question.click();
      await page.keyboard.type(followUp);
      assert.equal(await question.inputValue(), followUp);
      fake.pause();
      if (keyboard) {
        await tabTo(button('Preview'), 'Tab'); await press('Enter');
        await tabTo(button('Send'), 'Tab'); await press('Enter');
      } else await send();
      const followUpReply = chat.getByText(reply, { exact: true });
      await chat.getByText('Send requested. Waiting for the answer…', { exact: true }).waitFor();
      for (let i = 0; i < 100 && !fake.requests[1]?.body; i++) await page.waitForTimeout(50);
      assert.ok(fake.requests[1]?.body?.includes(followUp), 'the provider received the follow-up');
      assert.equal(fake.requests[1].behaviour, null, 'the provider has not served the held reply');
      assert.equal(await question.isDisabled(), true);
      assert.equal(await followUpReply.count(), 0, 'the held reply must not be visible yet');
      fake.resume();
      await followUpReply.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Question');
      assert.equal(await followUpReply.evaluate(readable), true, 'the follow-up reply must be readable without extra scrolling');
      assert.equal(await question.isEnabled(), true);
      assert.equal(await question.inputValue(), '');
      assert.equal(fake.count, 2);
      await shot('follow-up');
      console.log(`L4 ${width}x${height}: delayed reply readable without scrolling; composer cleared, re-enabled and focused; exactly two loopback requests`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
