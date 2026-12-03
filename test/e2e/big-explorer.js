// The Model Explorer lists EVERY object of a model of real size (no cap of 400 rows), fast: a synthetic model of 90 entities, 510 relationships and 3000 attributes.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers'), { bigModel } = require('../bigmodel');

module.exports = test => {
  test('big-explorer: the 500th relationship is in the explorer and can be selected; filter, scroll, Home and End work; each step stays fast', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(30000);
    await page.evaluate(m => { load(m, null, true); }, bigModel());
    if (!(await page.locator('#explorer [data-kind=rel]').count())) await page.click('#explorer [data-aw="area:"]');
    assert.strictEqual(await page.locator('#explorer [data-kind=rel]').count(), 510, 'every relationship, not the first 400');
    assert.strictEqual(await page.locator('#explorer [data-kind=entity]').count(), 90); assert.strictEqual(await page.locator('#explorer .ex-more').count(), 0, 'no "more: use the filter" line');
    // select the 500th relationship from the explorer
    const ms = await page.evaluate(() => { const row = document.querySelectorAll('#explorer [data-kind=rel]')[499], a = performance.now(); row.click(); return [performance.now() - a, sel === M.r[499].id]; });
    assert.ok(ms[1], 'the 500th row selects the 500th relationship'); assert.ok(ms[0] < 300, `selecting took ${Math.round(ms[0])} ms`);
    // scroll to the end: the last row is there
    await page.evaluate(() => { const b = document.querySelector('#explorer .ex-body'); b.scrollTop = b.scrollHeight; });
    assert.ok(await page.evaluate(() => { const rows = document.querySelectorAll('#explorer [data-kind=rel]'), last = rows[rows.length - 1], b = document.querySelector('#explorer .ex-body').getBoundingClientRect(), r = last.getBoundingClientRect(); return r.bottom <= b.bottom + 2 && r.top >= b.top - 2; }), 'the last relationship is reachable by scrolling');
    // the filter narrows without losing the rest of a long result
    await page.fill('#ex-filter', 'table'); assert.ok(await page.locator('#explorer [data-kind=rel]').count() >= 510, 'a filter that matches everything still lists everything (the subject areas open too)');
    await page.fill('#ex-filter', 'table 05'); const some = await page.locator('#explorer [data-kind=rel]').count(); assert.ok(some > 0 && some < 510, String(some)); await page.fill('#ex-filter', '');
    assert.ok(await page.locator('#explorer [data-kind=rel]').count() >= 510);
    // keyboard: End goes to the last row, Home to the first
    await page.locator('#explorer [data-kind=rel]').nth(10).focus(); await page.keyboard.press('End');
    assert.ok(await page.evaluate(() => { const rows = [...document.querySelectorAll('#explorer .ex-row[tabindex],#explorer .ex-h')]; return document.activeElement === rows[rows.length - 1]; }), 'End: the last row');
    await page.keyboard.press('Home'); assert.ok(await page.evaluate(() => document.activeElement === [...document.querySelectorAll('#explorer .ex-row[tabindex],#explorer .ex-h')][0]), 'Home: the first row');
    // with every entity opened to its columns (about 5000 rows) a re-render and a selection are still quick
    const open = await page.evaluate(() => { const f = document.getElementById('ex-filter'), a = performance.now(); f.value = 'attribute'; f.dispatchEvent(new Event('input', { bubbles: true })); return [performance.now() - a, document.querySelectorAll('#explorer .ex-row').length]; });
    assert.ok(open[1] > 3000 && open[0] < 600, `${open[1]} rows in ${Math.round(open[0])} ms`);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
