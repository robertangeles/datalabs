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
  test('ai long answer: scroll to the end and send a follow-up', async () => {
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
      await transcript.hover();
      await page.mouse.wheel(0, -600);
      const pane = await transcript.elementHandle();
      await page.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop > el.clientHeight, pane);
      assert.equal(await marker.evaluate(readable), false, 'the final line starts outside the scrolled-up viewport');
      await page.mouse.wheel(0, 1200);
      await page.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1, pane);
      assert.equal(await marker.evaluate(readable), true, 'the complete final line must fit in the visible transcript');
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'long-answer-end.png') });
      console.log(`L4: ${lines.length + 1} lines / ${Buffer.byteLength(long)} bytes; wheel scrolling revealed the complete final marker`);

      const followUp = 'Which finding should I review first?';
      await question.click();
      await page.keyboard.type(followUp);
      assert.equal(await question.inputValue(), followUp);
      await send();
      const followUpReply = chat.getByText(reply, { exact: true });
      await followUpReply.waitFor();
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Question');
      assert.equal(await followUpReply.evaluate(readable), true, 'the follow-up reply must be readable without extra scrolling');
      assert.equal(await question.inputValue(), '');
      assert.equal(fake.count, 2);
      assert.ok(fake.requests[1].body.includes(followUp));
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, 'long-answer-follow-up.png') });
      console.log('L4: typed a follow-up in the same composer; the reply was readable and the composer cleared; exactly two loopback requests');
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
