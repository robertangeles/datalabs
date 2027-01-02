const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until, cmd, trackAiPreviews } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

// These preview surfaces have solid colours. Check the first opaque background
// behind transparent text containers and buttons, not the page behind the modal.
function luminance(rgb) {
  const channels = rgb.match(/\d+/g).map(n => Number(n) / 255);
  return channels.slice(0, 3).reduce((sum, n, i) => sum + [0.2126, 0.7152, 0.0722][i] *
    (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4), 0);
}

async function checkText(locator, label) {
  await locator.waitFor();
  const { fg, bg, opaque, unobscured, geometry } = await locator.evaluate(el => {
    let bg = 'rgba(0, 0, 0, 0)', opaque = true;
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (bg === 'rgba(0, 0, 0, 0)') bg = style.backgroundColor;
      opaque &&= style.opacity === '1';
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const rects = [...range.getClientRects()].filter(r => r.width && r.height);
    const pane = el.closest('.ai-chat-content');
    const viewport = (pane || document.documentElement).getBoundingClientRect();
    const limit = { top: Math.max(0, viewport.top), left: Math.max(0, viewport.left),
      bottom: Math.min(innerHeight, viewport.bottom), right: Math.min(innerWidth, viewport.right) };
    const unobscured = rects.length > 0 && rects.every(r => {
      const hit = el.contains(document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2));
      return hit && r.top >= limit.top - 1 && r.left >= limit.left - 1 && r.bottom <= limit.bottom + 1 && r.right <= limit.right + 1;
    });
    return { fg: getComputedStyle(el).color, bg, opaque, unobscured, geometry: { rects: rects.map(r => r.toJSON()), limit } };
  });
  assert.ok(unobscured, `${label}: text is clipped or covered ${JSON.stringify(geometry)}`);
  assert.ok(opaque, `${label}: text is faded or invisible`);
  assert.match(fg, /^rgb\(/, `${label}: expected opaque text`);
  assert.match(bg, /^rgb\(/, `${label}: expected a solid background`);
  const a = luminance(fg), b = luminance(bg), ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= 4.5, `${label}: ${ratio.toFixed(2)}:1 contrast`);
  return ratio;
}

module.exports = test => {
  for (const [width, height] of [[1280, 800], [800, 600]]) for (const theme of ['light', 'dark'])
    test(`ai options focus contrast: ${theme} at ${width}x${height}`, async () => {
      const ud = tmp();
      const { app, page } = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud }, panel: false });
      try {
        await app.evaluate(({ BrowserWindow }, [w, h]) => {
          const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setMinimumSize(w, h); win.setContentSize(w, h);
        }, [width, height]);
        await until(page, ([w, h]) => innerWidth === w && innerHeight === h, [width, height]);
        await page.emulateMedia({ colorScheme: theme });
        assert.ok(await page.evaluate(scheme => matchMedia(`(prefers-color-scheme: ${scheme})`).matches, theme));
        await cmd(page, 'options');
        const opt = page.locator('#opt');
        const category = opt.getByRole('combobox', { name: 'Page', exact: true });
        await category.selectOption({ label: 'AI Assistant' });
        const local = opt.getByRole('button', { name: 'Local', exact: true });
        await local.waitFor();
        await category.focus();
        for (let i = 0; i < 10; i++) {
          await page.keyboard.press('Tab');
          if (await local.evaluate(el => el === document.activeElement)) break;
        }
        const { focused, color, style, width: outlineWidth, bg } = await local.evaluate(el => {
          const outline = getComputedStyle(el);
          let ancestor = el.parentElement;
          while (ancestor && getComputedStyle(ancestor).backgroundColor === 'rgba(0, 0, 0, 0)') ancestor = ancestor.parentElement;
          return { focused: el.matches(':focus-visible'), color: outline.outlineColor, style: outline.outlineStyle,
            width: outline.outlineWidth, bg: ancestor && getComputedStyle(ancestor).backgroundColor };
        });
        assert.ok(focused, 'Tab reaches Local with keyboard focus');
        if (process.env.AI_SHOTS) await opt.screenshot({ path: path.join(process.env.AI_SHOTS, `options-focus-${theme}-${width}.png`) });
        assert.equal(style, 'solid');
        assert.ok(parseFloat(outlineWidth) > 0);
        assert.match(color, /^rgb\(/, 'focus outline must be opaque');
        assert.match(bg, /^rgb\(/, 'expected a solid background next to the outline');
        const a = luminance(color), b = luminance(bg);
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        assert.ok(ratio >= 3, `focus outline: ${ratio.toFixed(2)}:1 contrast`);
        console.log(`Options > AI Assistant (${theme}, ${width}x${height}): ${color} on ${bg}, ${ratio.toFixed(2)}:1`);
      } finally { await app.close(); }
    });

  for (const theme of ['light', 'dark']) test(`ai preview themes: ${theme} review and Cancel`, async () => {
    const ud = tmp(), fake = await createProvider();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: ud }, args: ['--force-device-scale-factor=1'] });
      app = started.app;
      const preview = await trackAiPreviews(app);
      const { page } = started;
      page.setDefaultTimeout(8000);
      await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0]; win.unmaximize(); win.setContentSize(1280, 800);
      });
      await page.emulateMedia({ colorScheme: theme });
      assert.ok(await page.evaluate(scheme => matchMedia(`(prefers-color-scheme: ${scheme})`).matches, theme));
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      assert.deepEqual(await page.evaluate(() => api.ai.enable()), { ok: true });
      assert.deepEqual(await page.evaluate(() => api.ai.acceptTerms('local')), { ok: true });
      await page.evaluate(() => { M.e.push({ id: 't1', n: 'ThemeInventory', x: 0, y: 0, a: [] }); });
      await page.keyboard.press('F1'); await page.click('#ai-ask');
      const chat = page.getByRole('dialog', { name: 'Metis' });
      const card = chat.getByRole('heading', { name: 'Check before sending' });
      const exact = text => chat.getByText(text, { exact: true });
      const button = name => chat.getByRole('button', { name, exact: true });
      const question = chat.getByLabel('Question');
      const cancelledQuestion = 'What is in the synthetic inventory?';
      await require('../helpers').chooseLocal(chat, 'synthetic-model');
      await preview({ descriptions: true });
      await question.fill(cancelledQuestion);
      await button('Send').click();
      await card.waitFor();
      await page.mouse.move(0, 0);
      const surface = await chat.evaluate(el => getComputedStyle(el).backgroundColor);
      assert.ok(luminance(surface) >= 0.5, `${theme}: preview must match the app’s light surface (${surface})`);
      const destination = 'To: synthetic-model, on this computer';
      assert.doesNotMatch(await chat.innerText(), /127\.0\.0\.1:/);
      const first = await preview();
      assert.equal(first.request.mode, 'ask');
      assert.equal(first.result.localEndpoint, `127.0.0.1:${fake.port}`);
      assert.match(first.result.body, /ThemeInventory/);
      assert.ok(first.result.body.includes(cancelledQuestion));
      const checks = [['destination', exact(destination)], ['sharing heading', exact('Check before sending')],
        ['sharing disclosure', exact('Included without classification (1 table): ThemeInventory')],
        ['Send', button('Send')], ['Cancel', button('Cancel')]];
      const ratios = [];
      const inspect = async (label, locator) => { await locator.evaluate(el => el.scrollIntoView({ block: 'start' })); ratios.push(`${label} ${(await checkText(locator, `${theme} ${label}`)).toFixed(2)}:1`); };
      for (const [label, locator] of checks) await inspect(label, locator);
      assert.equal(await exact('Details').count(), 0);
      assert.equal(await chat.getByLabel('Exact request').count(), 0);
      assert.doesNotMatch(await chat.innerText(), /You are asking|bytes, about .* tokens/);
      if (process.env.AI_SHOTS) await page.screenshot({ path: path.join(process.env.AI_SHOTS, `preview-${theme}.png`) });
      assert.equal(fake.connections.length, 0, 'opening preview must not connect');
      await button('Cancel').click();
      await exact('Cancelled. Nothing was sent.').waitFor();
      assert.equal(await card.count(), 0);
      assert.equal(fake.connections.length, 0, 'Cancel must not connect');
      assert.equal(fake.count, 0, 'Cancel must not send');

      // Positive control: this same provider must see a subsequent explicit Send,
      // and receive only the new preview, not a delayed/cancelled request.
      fake.script(answer('Synthetic control reply.'));
      await question.fill('Which tables should I review?');
      await button('Send').click();
      await card.waitFor();
      const shown = (await preview()).result.body;
      fake.pause();
      await button('Send').click();
      await exact('Waiting for synthetic-model…').waitFor();
      assert.equal(await card.count(), 0);
      assert.equal(await button('What was sent').count(), 0);
      assert.doesNotMatch(await chat.innerText(), /Check before sending|Nothing is sent|will be sent|last sent/);
      if (process.env.AI_SHOTS) await chat.screenshot({ path: path.join(process.env.AI_SHOTS, `waiting-${theme}.png`) });
      fake.resume();
      await exact('Synthetic control reply.').waitFor();
      assert.equal(await chat.locator('.ai-answer header').innerText(), 'Metis');
      assert.equal(fake.count, 1, 'only the explicitly sent control reached the provider');
      assert.deepEqual(fake.requests[0].body, Buffer.from(shown));
      assert.ok(!fake.requests[0].body.includes(cancelledQuestion));
      console.log(`L4 ${theme}: review text unobscured (${ratios.join(', ')}); Cancel 0 connections/0 requests; Send control 1 exact request`);
    } finally {
      try { await app?.close(); } finally { await fake.close(); }
    }
  });
};
