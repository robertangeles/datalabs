const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, trackAiPreviews, until } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai preview window: Send and Cancel work at the minimum and after expansion', async () => {
    const fake = await createProvider(), ud = tmp();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { panel: false, env: { ARCHOS_AI_PREVIEW: '1', HOME: tmp() }, args: ['--force-device-scale-factor=1'] });
      app = started.app; const { page } = started;
      const previews = await trackAiPreviews(app);
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => { await api.ai.enable(); await api.ai.acceptTerms('local'); });
      const resize = async expanded => {
        const { outer, display } = await app.evaluate(({ BrowserWindow, screen }, expanded) => {
          const win = BrowserWindow.getAllWindows()[0], { size, workAreaSize } = screen.getPrimaryDisplay();
          const outer = expanded ? [Math.min(3840, workAreaSize.width), Math.min(2160, workAreaSize.height)] : win.getMinimumSize();
          win.setBounds({ x: 0, y: 0, width: outer[0], height: outer[1] });
          return { outer, display: [size.width, size.height] };
        }, expanded);
        const { actual, content } = await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          return { actual: win.getSize(), content: win.getContentSize() };
        });
        // X11 can reserve one pixel at the edge of the work area.
        assert.ok(actual.every((n, i) => Math.abs(n - outer[i]) <= (expanded ? 1 : 0)),
          `expected window ${outer.join('x')}, got ${actual.join('x')}; display ${display.join('x')}`);
        await until(page, ([w, h]) => innerWidth === w && innerHeight === h, content);
        return `${actual.join('x')} window on ${display.join('x')} display (${content.join('x')} viewport)`;
      };
      const small = await resize(false);
      await page.evaluate(() => { M.name = 'Window test'; });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.locator('#ai-chat'), button = name => chat.getByRole('button', { name, exact: true });
      const send = button('Send'), cancel = button('Cancel');
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await previews({ descriptions: true });
      const preview = async () => {
        await chat.getByLabel('Question').fill('What tables are in the model?');
        const before = fake.connections.length;
        await button('Send').click(); await card.waitFor();
        assert.equal(fake.connections.length, before, 'Preview opens no provider connection');
      };
      const checkControls = async (label, capture) => {
        const [a, b] = await Promise.all([send.boundingBox(), cancel.boundingBox()]);
        const [w, h] = await page.evaluate(() => [innerWidth, innerHeight]);
        for (const [name, box] of [['Send', a], ['Cancel', b]]) {
          assert.ok(box && box.width > 0 && box.height > 0 && box.x >= 0 && box.y >= 0 &&
            box.x + box.width <= w && box.y + box.height <= h, `${label}: ${name} clipped: ${JSON.stringify(box)}`);
        }
        assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
          `${label}: Send and Cancel overlap`);
        for (const control of [send, cancel]) assert.ok(await control.evaluate(el => {
          const r = el.getBoundingClientRect();
          return !el.disabled && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        }), `${label}: preview control cannot be clicked`);
        if (capture && process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `ai-preview-${capture}.png`) });
        console.log(`${label}: Send ${JSON.stringify(a)}; Cancel ${JSON.stringify(b)}; neither clipped nor overlapped`);
      };
      const cancelThenPreview = async () => {
        const before = fake.connections.length;
        await cancel.click(); await chat.getByText('Cancelled. Nothing was sent.', { exact: true }).waitFor();
        await card.waitFor({ state: 'hidden' });
        assert.equal(fake.connections.length, before, 'Cancel opens no provider connection');
        await preview();
      };
      const approve = async reply => {
        const wire = (await previews()).result.body, before = fake.count;
        fake.script(answer(reply));
        await send.click();
        await chat.locator('.ai-answer').getByText(reply, { exact: true }).waitFor();
        await button('Send').waitFor();
        assert.equal(fake.count, before + 1);
        assert.deepEqual(fake.requests[before].body, Buffer.from(wire), 'Send transmits exactly the previewed request');
      };

      await preview(); await checkControls(small, 'minimum');
      await cancelThenPreview(); await approve('Synthetic answer at minimum size.');
      console.log(`${small}: Cancel sent nothing; Send received a loopback answer for the exact preview bytes`);
      // The first model name is approved now; a new name legitimately needs the check card again.
      await require('../helpers').chooseLocal(chat, 'synthetic-model-2');
      await preview(); // Keep an active preview on screen during the resize.
      const expanded = await resize(true);
      await checkControls(expanded, 'expanded');
      await cancelThenPreview(); await approve('Synthetic answer after expansion.');
      console.log(`${expanded}: Cancel sent nothing; Send received a loopback answer for the exact preview bytes`);
    } finally { if (app) await app.close(); await fake.close(); }
  });
};
