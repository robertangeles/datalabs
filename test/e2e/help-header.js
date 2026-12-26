const assert = require('node:assert/strict');
const path = require('node:path');
const { launch, tmp, until } = require('../helpers');

module.exports = test => {
  for (const width of ['desktop', 407, 'minimum window']) test(`help header: layout and keyboard destinations at ${width}`, async () => {
    const { app, page } = await launch(tmp(), { env: { ARCHOS_AI_PREVIEW: '1' } });
    try {
      const help = page.locator('#help'), search = page.getByRole('searchbox', { name: 'Search the help' });
      const shots = process.env.HELP_HEADER_SHOTS;
      const screenshot = async state => {
        if (shots) await help.screenshot({ path: path.join(shots, `${width}-${state}.png`) });
      };
      await until(page, () => !!document.getElementById('ai-guide') && !document.documentElement.hasAttribute('data-ai-chat-off'));
      // Test the panel width, independent of the Electron window's minimum size.
      if (width === 407) await help.evaluate(el => { el.style.boxSizing = 'border-box'; el.style.width = '407px'; });
      if (width === 'minimum window') {
        await app.evaluate(({ BrowserWindow }) => {
          const win = BrowserWindow.getAllWindows()[0];
          win.unmaximize(); win.setContentSize(...win.getMinimumSize());
        });
        await until(page, () => innerWidth <= 1100);
      }
      await page.keyboard.press('F1');
      await screenshot('home');
      await search.pressSequentially('foreign key');
      assert.ok(await help.locator('.hc-row').count() >= 2);
      await screenshot('search');

      const geometry = await help.evaluate(panel => {
        const box = el => el.getBoundingClientRect().toJSON();
        const rect = id => box(document.getElementById(id));
        const title = panel.querySelector('header b');
        const lines = el => { const range = document.createRange(); range.selectNodeContents(el); return range.getClientRects().length; };
        const actions = ['ai-guide', 'ai-open', 'ai-ask'].map(id => ({ ...rect(id), lines: lines(document.getElementById(id)) }));
        return { panel: box(panel), title: box(title), lines: lines(title), close: rect('hc-close'), contents: rect('hc-back'), search: rect('hc-q'), actions };
      });
      const { panel, title, close, contents, actions, search: field } = geometry;
      if (width === 407) assert.equal(panel.width, 407);
      assert.equal(geometry.lines, 1, 'Help Centre must fit on one line, including when Contents is visible');
      const centerY = r => r.y + r.height / 2;
      const near = (a, b) => Math.abs(a - b) < 1;
      const inset = title.left - panel.left;
      assert.ok(inset > 0 && near(centerY(title), centerY(close)) && near(centerY(close), centerY(contents)) && near(panel.right - close.right, inset), 'Close anchors the title row at the right inset');
      assert.ok(actions.every(action => action.lines === 1 && action.top > close.bottom && action.bottom < field.top && action.right <= close.right), 'Assistant buttons fit between the title row and search');
      assert.ok(near(actions[0].left - panel.left, inset), 'the action group shares the title inset');
      if (width !== 'minimum window') {
        assert.ok(actions.every(action => near(action.top, actions[0].top)), 'Assistant buttons share a row');
        const gap = actions[1].left - actions[0].right;
        assert.ok(gap > 0 && near(gap, actions[2].left - actions[1].right), 'Assistant buttons use even spacing');
      }
      assert.ok(near(field.left - panel.left, inset) && near(panel.right - field.right, inset), 'search keeps both insets without clipping');

      const focus = async id => {
        const control = page.locator(`#${id}`);
        assert.ok(await control.evaluate(el => el === document.activeElement && el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'), `${id} has a visible keyboard focus ring`);
        const [target, frame] = await Promise.all([control.boundingBox(), help.boundingBox()]);
        assert.ok(target.x > frame.x && target.x + target.width < frame.x + frame.width && target.y > frame.y && target.y + target.height < frame.y + frame.height, `${id} is not clipped`);
      };
      for (const id of ['ai-ask', 'ai-open', 'ai-guide', 'hc-close', 'hc-back']) {
        await page.keyboard.press('Shift+Tab');
        await focus(id);
      }
      await page.keyboard.press('Enter');
      assert.equal(await search.inputValue(), '');
      assert.ok(await help.getByText('New to data modelling?').isVisible());
      for (const [id, destination] of [['ai-ask', '#ai-chat'], ['ai-open', '#ai-dlg'], ['ai-guide', '#hc-body']]) {
        for (const action of ['ai-ask', 'ai-open', 'ai-guide']) {
          await page.keyboard.press('Shift+Tab');
          if (action === id) break;
        }
        await focus(id);
        await screenshot(`focus-${id}`);
        await page.keyboard.press('Enter');
        const view = page.locator(destination);
        await view.waitFor();
        if (id === 'ai-guide') {
          await view.getByText('Guide me: step 1 of 7').waitFor();
        } else {
          assert.ok(await help.isHidden());
          await page.keyboard.press('Escape');
          await view.waitFor({ state: 'hidden' });
          await page.keyboard.press('F1');
        }
      }
      await page.keyboard.press('Escape');
      assert.ok(await help.isHidden());
    } finally { await app.close(); }
  });
};
