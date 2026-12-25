// AI Assistant chat panel: preview, send, cancel, refusal and restart notice, in a preview launch only. Loopback server, synthetic data.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until } = require('../helpers');
const { createProvider, answer, hang } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai chat: a normal launch has no panel', async () => {
    const { app, page } = await launch(tmp());
    await page.keyboard.press('F1');
    assert.strictEqual(await page.locator('#ai-ask, #ai-chat, script[src^="ai-"]').count(), 0);
    await app.close();
  });

  for (const [width, height] of [[1280, 800], [800, 600]]) test(`ai chat: preview, send, cancel, refusal and restart at ${width}x${height}`, async () => {
    const fake = await createProvider(), ud = tmp();
    fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
    const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      await stub(app, 'showMessageBox', { response: 1 });
      await app.evaluate(({ BrowserWindow }, [w, h]) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
      }, [width, height]);
      const dlg = page.locator('#ai-chat'), button = name => dlg.getByRole('button', { name, exact: true }), press = name => button(name).click();
      const says = text => dlg.getByText(text).waitFor(), body = dlg.getByLabel('Exact request'), question = dlg.getByLabel('Question');
      const open = async () => { await page.keyboard.press('F1'); await page.click('#ai-ask'); };
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-chat-${name}-${width}.png` }); };
      await until(page, () => !!document.getElementById('ai-ask'));

      await open(); await says('Set up a provider first');
      assert.ok(await button('Preview').isDisabled());
      await press('Close');
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local'); await api.ai.acceptTerms('openai');
        M.e.push({ id: 't1', n: 'Orders', a: [{ id: 'c1', n: 'order_id', pk: true }], x: 0, y: 0 });
      });
      await open();
      await press('Preview'); await says('Type the model name first.');
      await dlg.getByLabel('Model name').fill('synthetic-model');
      await press('Preview'); await says('Type a question first.');

      // Preview shows the request and sends nothing, even on Enter; Cancel and closing drop it
      await question.fill('First question');
      await press('Preview'); await button('Send').waitFor();
      assert.match(await body.textContent(), /Orders.*First question/);
      assert.ok(await question.isDisabled());
      await page.keyboard.press('Enter'); await shot('preview');
      await press('Cancel'); await says('Cancelled. Nothing was sent.');
      await press('Preview'); await button('Send').waitFor(); await page.keyboard.press('Escape');
      await open(); assert.strictEqual(await button('Send').count(), 0);
      assert.strictEqual(fake.connections.length, 0);

      // Send: the bytes shown are the bytes received; the answer is plain text
      fake.script(answer('<b id="bad">First</b> answer'));
      await press('Preview'); await button('Send').waitFor();
      const shown = await body.textContent();
      await press('Send'); await says('<b id="bad">First</b> answer');
      assert.deepStrictEqual(fake.requests[0].body, Buffer.from(shown));
      assert.strictEqual(await page.locator('#bad').count(), 0);
      await shot('answer');

      // Cancel while waiting
      fake.reset(); fake.script(hang());
      await question.fill('Slow question'); await press('Preview'); await press('Send');
      for (let i = 0; i < 160 && !fake.count; i++) await new Promise(r => setTimeout(r, 50));
      assert.strictEqual(fake.count, 1);
      await press('Cancel'); await says('may already have reached the provider');

      // Back from the chat's own Help: a review keeps Send, a request in flight keeps Cancel, and Close still stops it
      const viaHelp = async () => { await press('Help'); await page.click('#ai-ask'); await page.locator('#hc').waitFor({ state: 'hidden' }); };
      const errors = () => fs.readFileSync(path.join(ud, 'ai-audit.jsonl'), 'utf8').trim().split('\n').filter(line => JSON.parse(line).event === 'error').length;
      fake.reset(); fake.script(hang());
      await press('Preview'); await button('Send').waitFor(); await viaHelp();
      assert.ok(await button('Send').isVisible() && await button('Cancel').isVisible() && await question.isDisabled());
      await press('Send');
      for (let i = 0; i < 160 && !fake.count; i++) await new Promise(r => setTimeout(r, 50));
      assert.strictEqual(fake.count, 1);
      await viaHelp(); await shot('help-in-flight');
      assert.ok(await button('Cancel').isVisible() && await question.isDisabled());
      const before = errors();
      await press('Close');
      for (let i = 0; i < 100 && errors() === before; i++) await new Promise(r => setTimeout(r, 50));
      assert.strictEqual(errors(), before + 1);
      await open(); await press('Preview'); await button('Send').waitFor(); await press('Cancel');

      // Another provider: the page says the conversation restarted; with no key main refuses the send
      await dlg.getByLabel('Provider').selectOption('openai');
      await question.fill('Third question'); await press('Preview');
      await says('Conversation restarted: what may be sent changed. Earlier turns will no longer be sent.');
      assert.doesNotMatch(await body.textContent(), /First question|answer/);
      await shot('restart');
      await press('Send'); await says('Not sent. Preview the request again.');
      assert.strictEqual(await question.inputValue(), 'Third question');
      assert.strictEqual(fake.count, 1);
    } finally { await app.close(); await fake.close(); }
  });
};
