// Case Shift (Model Options > General: Preserve / Lower / Upper) is applied to the entity and attribute names typed in the side panel, on the diagram and in the Entity Editor (typed names only).
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

const model = cs => ({ v: 2, target: 'postgres', views: [], ...(cs ? { opt: { caseShift: cs } } : {}), e: [{ id: 'e1', n: 'Customer', x: 80, y: 60, a: [{ id: 'a1', n: 'Id', t: 'INTEGER', pk: true }, { id: 'a2', n: 'Other', t: 'VARCHAR(20)' }] }], r: [] });
const open = (page, m) => page.evaluate(m => { load(m, null); sel = 'e1'; panel(); draw(); }, m);
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  // the side panel no longer holds an entity or attribute name box (the Entity Editor does), so there is nothing to shift there
  test('caseshift1: the name typed over a new box on the diagram is shifted', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('upper'));
    await page.evaluate(() => inlineName('e1')); await until(page, () => !!document.getElementById('inl'));
    await page.fill('#inl', 'invoice header'); await page.keyboard.press('Enter');
    await until(page, () => M.e[0].n === 'INVOICE HEADER');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('caseshift2: Entity Editor OK shifts the names that were typed, and leaves the names that were not touched', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('upper'));
    await page.evaluate(() => openEe('e1')); await until(page, () => document.getElementById('ee').open);
    await page.fill('#ee [data-p=n]', 'order line');
    await page.click('#ee [data-et=attrs]'); await page.locator('#ee tr.attr').nth(1).locator('input').first().fill('line total');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].n, M.e[0].a.map(a => a.n)]), ['ORDER LINE', ['Id', 'LINE TOTAL']], 'the typed names are shifted, "Id" was not touched and stays');
    await open(page, model(undefined));
    await page.evaluate(() => openEe('e1')); await until(page, () => document.getElementById('ee').open);
    await page.fill('#ee [data-p=n]', 'order line'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e[0].n), 'order line', 'Preserve keeps what was typed');
    assert.deepStrictEqual(errs, []); await quit(app);
  });
};
