// Data dictionary tree: indentation, double-click, copy/paste, Receive Parent Modifications, duplicate names, Case Shift.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

module.exports = test => {
  const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
  const seed = (page, fn) => page.evaluate(`(${fn})(); commit(); panel(); draw(); SH.exRender();`);
  const dict = page => page.click('#explorer [data-extab=dict]');
  const pad = (page, sel) => page.locator(sel).first().evaluate(el => parseInt(el.style.paddingLeft, 10));

  test('dictionary tree: double-click opens the editor; folder > domain > subdomain nest one level each; duplicate names are refused', async () => {
    const { app, page } = await launch(tmp()); await dict(page);
    await seed(page, () => { const f = DDO.add(M, 'folder', { n: 'F1' }), a = DDO.add(M, 'domain', { n: 'D1', an: 'a', cn: 'c', fo: f.id }); DDO.add(M, 'domain', { n: 'D2', an: 'a', cn: 'c', fo: f.id, par: a.id }); DDO.add(M, 'domain', { n: 'D0', an: 'a', cn: 'c' }); });
    const [f, d1, d2] = [await pad(page, '[data-dd^="folder:"]'), await pad(page, '[data-dd^="domain:"]:has-text("D1")'), await pad(page, '[data-dd^="domain:"]:has-text("D2")')];
    assert.deepStrictEqual([d1 - f, d2 - d1], [14, 14], 'one level each');
    await page.dblclick('#explorer [data-dd^="domain:"]:has-text("D1")'); await until(page, () => document.getElementById('dd').open);
    assert.strictEqual(await page.inputValue('#dd [data-d=n]'), 'D1'); await page.fill('#dd [data-d=n]', 'd0'); await page.click('#dd-ok');
    assert.match(await page.textContent('#dd-err'), /Duplicate Name/); assert.strictEqual(await page.evaluate(() => document.getElementById('dd').open), true, 'the editor stays open');
    await page.fill('#dd [data-d=n]', 'D1'); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    await close(app);
  });

  test('dictionary tree: Receive Parent Modifications leaves what a child changed; copy and paste copies the subtree into the target', async () => {
    const { app, page } = await launch(tmp()); await dict(page);
    await seed(page, () => { const p = DDO.add(M, 'domain', { n: 'D1', an: 'a', cn: 'c', t: 'CHAR(10)' }); DDO.add(M, 'domain', { n: 'D2', an: 'a', cn: 'c', t: 'CHAR(5)', par: p.id }); DDO.add(M, 'folder', { n: 'F2' }); });
    await page.dblclick('#explorer [data-dd^="domain:"]:has-text("D1")'); await until(page, () => document.getElementById('dd').open);
    await page.evaluate(() => { ddO().t = 'CHAR(30)'; }); // (the datatype is set on the open editor's copy)
     await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.deepStrictEqual(await page.evaluate(() => M.domains.map(d => d.t)), ['CHAR(30)', 'CHAR(5)'], 'the child keeps its own width');
    await page.click('#explorer [data-dd^="domain:"]:has-text("D1")', { button: 'right' }); await page.locator('.menu .mi:has-text("Copy Dictionary Object(s)")').click();
    await page.click('#explorer [data-dd^="folder:"]', { button: 'right' }); await page.locator('.menu .mi:has-text("Paste Dictionary Object(s)")').click();
    await until(page, () => M.domains.length === 4);
    assert.deepStrictEqual(await page.evaluate(() => { const f = M.dfolders[0].id, a = M.domains.find(d => d.n === 'D1_1'), b = M.domains.find(d => d.n === 'D2_1'); return [a.fo === f, !a.par, b.par === a.id]; }), [true, true, true]);
    await page.click('#explorer [data-ddn=defaults]', { button: 'right' }); assert.strictEqual(await page.locator('.menu .mi:has-text("Paste Dictionary Object(s)")').first().evaluate(el => el.classList.contains('off') || el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true'), true, 'a domain cannot be pasted on Defaults');
    await close(app);
  });

  test('dictionary tree: Model Options keeps the Case Shift choice', async () => {
    const { app, page } = await launch(tmp());
    await page.evaluate(() => CMDS.modelOptions()); await until(page, () => document.getElementById('dd').open);
    await page.locator('#dd [data-mo="cs:upper"]').check(); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.strictEqual(await page.evaluate(() => M.opt.caseShift), 'upper');
    await page.evaluate(() => CMDS.modelOptions()); await until(page, () => document.getElementById('dd').open); assert.strictEqual(await page.locator('#dd [data-mo="cs:upper"]').isChecked(), true);
    await page.locator('#dd [data-mo="cs:"]').check(); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open); assert.strictEqual(await page.evaluate(() => M.opt), undefined);
    await close(app);
  });
};
