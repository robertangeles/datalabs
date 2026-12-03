// Browser tests: Model Options > General Options holds its groups.
const assert = require('assert');
const { launch, stub, tmp, until, cmd } = require('../helpers');
const optsOpen = async page => { await cmd(page, 'modelOptions'); await until(page, () => document.getElementById('dd').open); };
const okClose = async page => { await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open); };

module.exports = test => {
  test('modelopts1: Model Options (logical) has Default Datatype, PK Indexes, View Parser, Model Notation and Containment; the Default Datatype is used by a new attribute', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'c', n: 'Cust', x: 30, y: 40, a: [{ id: 'ck', n: 'K', t: 'CHAR(10)', pk: true, nn: true }] }] }, null, true); fit(); });
    await optsOpen(page);
    assert.strictEqual(await page.locator('#dd-title').textContent(), 'Logical Model Options');
    assert.deepStrictEqual(await page.locator('#dd-body legend').allTextContents(), ['Naming Rules', 'Default Datatype', 'PK Indexes', 'Attribute Order', 'Miscellaneous', 'Notation', 'View Parser', 'Model Notation', 'Containment']);
    assert.ok(await page.locator('#dd-body button', { hasText: 'Update Datatype Mapping' }).isDisabled(), 'nothing to update here: disabled with a reason');
    assert.strictEqual(await page.locator('#dd-body [data-mo=dt]').inputValue(), 'CHAR'); assert.strictEqual(await page.locator('#dd-body [data-mo=dw]').inputValue(), '10'); assert.ok(await page.locator('#dd-body [data-mo=ds]').isDisabled(), 'CHAR has no scale');
    assert.ok(await page.locator('#dd-body [data-mo="dn:yes"]').isChecked()); assert.ok(await page.locator('#dd-body [data-mo="pk:auto"]').isChecked()); assert.ok(await page.locator('#dd-body [data-mo=contain]').isChecked());
    assert.strictEqual(await page.locator('#dd-body [data-mo=vp] option').allTextContents().then(l => l.join()), 'ANSI SQL');
    assert.ok(await page.locator('input[name=mo-mn]').nth(0).isChecked() && await page.locator('input[name=mo-mn]').nth(1).isDisabled(), 'Relational; Dimensional is not built');
    await page.selectOption('#dd-body [data-mo=dt]', 'DECIMAL'); await page.fill('#dd-body [data-mo=dw]', '12'); await page.fill('#dd-body [data-mo=ds]', '2'); await page.check('#dd-body [data-mo="dn:no"]'); await page.check('#dd-body [data-mo="pk:man"]'); await page.uncheck('#dd-body [data-mo=contain]');
    await okClose(page);
    assert.deepStrictEqual(await page.evaluate(() => M.opt), { dtype: 'DECIMAL', dwidth: 12, dscale: 2, dnull: 'no', pkSeq: 'man', noContain: true });
    await page.evaluate(() => eeAddAttr('c')); await until(page, () => document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => { const a = eeD.a[eeD.a.length - 1]; return [a.t, !!a.nn]; }), ['DECIMAL(12,2)', true], 'the new attribute starts with the model default');
    await page.evaluate(() => document.getElementById('ee').close());
    await optsOpen(page); assert.strictEqual(await page.locator('#dd-body [data-mo=dt]').inputValue(), 'DECIMAL'); assert.strictEqual(await page.locator('#dd-body [data-mo=ds]').inputValue(), '2'); assert.ok(await page.locator('#dd-body [data-mo="pk:man"]').isChecked()); assert.ok(!(await page.locator('#dd-body [data-mo=contain]').isChecked()));
    await page.selectOption('#dd-body [data-mo=dt]', 'CHAR'); await page.fill('#dd-body [data-mo=dw]', '10'); await page.check('#dd-body [data-mo="dn:yes"]'); await page.check('#dd-body [data-mo="pk:auto"]'); await page.check('#dd-body [data-mo=contain]'); await okClose(page);
    assert.strictEqual(JSON.stringify(await page.evaluate(() => M.opt)), undefined, 'back at the defaults: nothing is stored');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('modelopts2: the physical model keeps Naming Rules, Default Datatype, Miscellaneous, Notation and Model Notation (no PK Indexes, View Parser or Containment)', async () => {
    const { app, page } = await launch(tmp());
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'c', n: 'Cust', x: 30, y: 40, a: [{ id: 'ck', n: 'K', t: 'CHAR(10)', pk: true, nn: true }] }] }, null, true); fit(); const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); });
    await until(page, () => VIEW === 'physical'); await optsOpen(page);
    assert.deepStrictEqual(await page.locator('#dd-body legend').allTextContents(), ['Naming Rules', 'Default Datatype', 'Miscellaneous', 'Notation', 'Model Notation']);
    await okClose(page); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
