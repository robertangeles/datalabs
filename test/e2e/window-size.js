// The smallest window: 1024 x 700 (or the screen's work area, if smaller), and at that size every tab leaves the canvas room and the page never scrolls.
const assert = require('assert');
const { launch, tmp, stub } = require('../helpers');

module.exports = test => {
  test('window-size: the window keeps 1024 x 700 at least, and at that size no tab scrolls the page or squeezes the canvas', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const sz = await app.evaluate(({ BrowserWindow, screen }) => { const w = BrowserWindow.getAllWindows().find(x => x.isVisible()), wa = screen.getPrimaryDisplay().workAreaSize; w.setSize(800, 500); return { wa, min: w.getMinimumSize(), small: w.getSize() }; });
    assert.deepStrictEqual(sz.min, [Math.min(1024, sz.wa.width), Math.min(700, sz.wa.height)], 'the minimum is clamped to the work area');
    assert.ok(sz.small[0] >= sz.min[0] && sz.small[1] >= sz.min[1], 'the window refuses to shrink below the minimum: ' + sz.small);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(x => x.isVisible()).setSize(1024, 700)); await page.waitForTimeout(400);
    const heights = new Set();
    for (const t of await page.evaluate(() => SH.RIBBON.map(r => r[0]))) {
      await page.click(`#rtabs [data-tab=${t}]`);
      const m = await page.evaluate(() => { const h = id => document.getElementById(id).getBoundingClientRect(); return { iw: innerWidth, ih: innerHeight, sw: document.documentElement.scrollWidth, sh: document.documentElement.scrollHeight, cv: h('cv').height, status: h('status').bottom }; });
      assert.ok(m.sw <= m.iw && m.sh <= m.ih, `${t}: the page scrolls (${m.sw}x${m.sh} in ${m.iw}x${m.ih})`);
      assert.ok(m.cv >= 300, `${t}: the canvas is ${m.cv}px tall`); assert.ok(m.status <= m.ih + 0.5, `${t}: the status bar is below the window`);
      // every control is on screen, either in its group or behind its folded group's button
      const c = await page.evaluate(() => { const p = document.querySelector('#bar .rp.on'), on = b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5; };
        return { off: [...p.querySelectorAll('.rg:not(.fold) .rgb button')].filter(b => !on(b)).map(b => b.getAttribute('aria-label')), folds: [...p.querySelectorAll('.rg.fold')].map(g => [g.dataset.g, on(g.querySelector('.rgf'))]), barH: Math.round(document.getElementById('bar').getBoundingClientRect().height) }; });
      assert.deepStrictEqual(c.off, [], `${t}: controls outside the window`); assert.ok(c.folds.every(f => f[1]), `${t}: a folded group's button is off screen: ${JSON.stringify(c.folds)}`);
      heights.add(c.barH);
      // a big drop-down's arrow sits under its label, never on it
      const lap = await page.evaluate(() => [...document.querySelectorAll('#bar .rp.on .rgb .rb.big[data-drop]')].filter(b => b.querySelector('.car').getBoundingClientRect().top < b.querySelector('.lb').getBoundingClientRect().bottom - 1).map(b => b.getAttribute('aria-label')));
      assert.deepStrictEqual(lap, [], `${t}: a drop-down arrow overlaps its label`);
      for (const [g] of c.folds) {
        await page.click(`#bar [data-g="${g}"] .rgf`);
        const o = await page.evaluate(g => [...document.querySelectorAll(`#bar [data-g="${g}"] .rgb button`)].map(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight; }), g);
        assert.ok(o.length && o.every(Boolean), `${t}: the open ${g} group shows all its buttons on screen`);
        await page.keyboard.press('Escape'); assert.strictEqual(await page.locator('#bar .rg.open').count(), 0, 'Escape folds it back');
      }
    }
    assert.strictEqual(heights.size, 1, 'the ribbon is the same height on every tab: ' + [...heights]);
    // what folds at 1024 depends on the system font, so the rest narrows the command bar until Arrange's right-hand groups fold
    const narrow = w => page.evaluate(w => { document.getElementById('bar').style.maxWidth = w; dispatchEvent(new Event('resize')); }, w);
    await page.click('#rtabs [data-tab=arrange]'); await narrow('600px');
    // a command inside a folded group runs and the group folds back: Arrange > Show > Status Bar
    assert.ok(await page.locator('#bar [data-g="arrange.display"]').evaluate(g => g.classList.contains('fold')), 'Show is folded');
    const st = await page.locator('#status').isVisible(); await page.click('#bar [data-g="arrange.display"] .rgf'); await page.click('#bar [data-g="arrange.display"] [data-cmd=toggleStatus]');
    assert.strictEqual(await page.locator('#status').isVisible(), !st, 'Status Bar ran'); assert.strictEqual(await page.locator('#bar .rg.open').count(), 0, 'the group folded back');
    await page.click('#bar [data-g="arrange.display"] .rgf'); await page.click('#bar [data-g="arrange.display"] [data-cmd=toggleStatus]');
    // a drop-down inside a folded group opens its menu where the button is
    await page.click('#bar [data-g="arrange.window"] .rgf'); await page.click('#bar [data-g="arrange.window"] [data-drop=winctl]');
    const mb = await page.evaluate(() => { const m = document.querySelector('.menu').getBoundingClientRect(), b = document.querySelector('#bar [data-drop=winctl]').getBoundingClientRect(); return [Math.round(m.top - b.bottom), m.left <= b.left + 0.5 && m.right >= b.left && m.right <= innerWidth]; });
    assert.ok(mb[0] === 0 && mb[1], "the menu opens under its button, on screen: " + mb); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // a folded group folds back when the window loses focus, or when Tab leaves it
    const open = () => page.locator('#bar .rg.open').count();
    await page.click('#bar [data-g="arrange.window"] .rgf'); await page.evaluate(() => dispatchEvent(new Event('blur'))); assert.strictEqual(await open(), 0, 'switching windows folds it back');
    await page.click('#bar [data-g="arrange.window"] .rgf'); await page.locator('#bar [data-g="arrange.window"] .rgb button:not(:disabled)').last().focus(); await page.keyboard.press('Tab');
    assert.strictEqual(await open(), 0, 'Tab out of it folds it back');
    // with the ribbon collapsed: one Esc folds the group back and leaves the ribbon shown, the next Esc folds the ribbon away
    await page.keyboard.press('Control+F1'); await page.click('#rtabs [data-tab=arrange]'); await page.click('#bar [data-g="arrange.window"] .rgf'); assert.strictEqual(await open(), 1);
    const peekBar = () => page.evaluate(() => document.body.classList.contains('peek-bar'));
    await page.keyboard.press('Escape'); assert.ok(await open() === 0 && await peekBar(), 'the first Esc folds the group only');
    await page.keyboard.press('Escape'); assert.ok(!(await peekBar()), 'the second Esc folds the ribbon away'); await page.keyboard.press('Control+F1');
    // back at full width and 1280 nothing is folded
    await narrow(''); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(x => x.isVisible()).setSize(1280, 1000)); await page.waitForTimeout(400);
    assert.strictEqual(await page.locator('#bar .rg.fold').count(), 0, 'nothing folded at 1280');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
