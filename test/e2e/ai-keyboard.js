const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { launch, stub, tmp, until, trackAiPreviews } = require('../helpers');
const { createProvider, answer } = require('../ai-fakes/provider');

module.exports = test => {
  test('ai keyboard: cancel sends nothing; review and accept the previewed rename once', async () => {
    const fake = await createProvider(), ud = tmp();
    let app;
    try {
      fs.writeFileSync(path.join(ud, 'options.json'), JSON.stringify({ 'ai.localPort': fake.port }));
      const started = await launch(ud, { env: { ARCHOS_AI_PREVIEW: '1', HOME: tmp() } });
      app = started.app;
      const preview = await trackAiPreviews(app);
      const { page } = started;
      await stub(app, 'showMessageBox', { response: 1 });
      await until(page, () => !!document.getElementById('ai-ask'));
      await page.evaluate(async () => {
        await api.ai.enable(); await api.ai.acceptTerms('local');
        M.e.push({ id: 'orders', n: 'Orders', x: 0, y: 0, a: [{ id: 'order_id', n: 'order_id', t: 'INT', pk: true }] });
        commit();
      });
      fake.script(answer(JSON.stringify([{ op: 'renameEntity', e: 'E1', n: 'Sales' }])));
      const state = () => page.evaluate(() => ({ model: JSON.parse(snap()), steps: hi }));
      const before = await state();
      const chat = page.locator('#ai-chat'), review = page.locator('#ai-review');
      const button = name => chat.getByRole('button', { name, exact: true });
      const key = k => page.keyboard.press(k);
      const shot = async name => { if (process.env.AI_SHOTS) await page.screenshot({ path: `${process.env.AI_SHOTS}/ai-keyboard-${name}.png` }); };
      // Locate the control without giving it focus: it must be in the real tab order.
      async function tabTo(target, direction = 'Tab') {
        await target.waitFor();
        for (let i = 0; i < 30; i++) {
          if (await target.evaluate(el => el === document.activeElement)) return;
          await key(direction);
        }
        assert.fail(`Cannot tab to ${target}`);
      }
      async function activate(target) { await tabTo(target); await key('Enter'); }
      async function openPreview() {
        assert.equal(await chat.getByRole('heading', { name: 'Check before sending' }).isVisible(), false);
        await activate(button('Send'));
        await chat.getByRole('heading', { name: 'Check before sending' }).waitFor();
        assert.equal(await chat.getByText('Details', { exact: true }).count(), 0);
        assert.equal(await chat.getByLabel('Exact request').count(), 0);
        const { result: { body } } = await preview();
        assert.match(body, /Rename Orders to Sales/);
        await key('Enter'); // Pressing again from the preview's initial focus never confirms it.
        assert.equal(fake.connections.length, 0);
        assert.ok(await chat.getByRole('heading', { name: 'Check before sending' }).isVisible());
        assert.deepEqual(await state(), before);
        return body;
      }
      await key('F1'); await tabTo(page.locator('#ai-ask'), 'Shift+Tab'); await key('Enter');
      await tabTo(chat.getByLabel('Model name')); await key('Control+a'); await page.keyboard.type('synthetic-model');
      await tabTo(chat.getByLabel('Question')); await page.keyboard.type('Rename Orders to Sales');
      const shown = await openPreview();
      await shot('preview');
      await activate(button('Cancel'));
      await chat.getByText('Cancelled. Nothing was sent.').waitFor();
      await shot('cancel');
      assert.equal(fake.connections.length, 0);
      assert.deepEqual(await state(), before);

      assert.equal(await openPreview(), shown);
      await activate(button('Send'));
      await review.waitFor();
      assert.deepEqual(fake.requests.map(r => r.body), [Buffer.from(shown)]);
      assert.match(await review.innerText(), /Orders.*Sales/s);
      await shot('review');
      assert.deepEqual(await state(), before);
      await activate(review.getByRole('button', { name: 'Accept all (one undo step)' }));
      await chat.getByText('Changes applied.').waitFor();
      await shot('accepted');
      const expected = structuredClone(before);
      expected.model.e[0].pn ||= expected.model.e[0].n; expected.model.e[0].n = 'Sales'; expected.steps++;
      assert.deepEqual(await state(), expected);
      await key('Escape'); await chat.waitFor({ state: 'hidden' });
      await key('Control+z');
      assert.deepEqual(await state(), before);
      assert.equal(fake.requests.length, 1);
    } finally { if (app) await app.close(); await fake.close(); }
  });
};
