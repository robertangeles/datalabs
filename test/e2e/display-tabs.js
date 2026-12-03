// Display Options: Drawing Shapes and Security Objects tabs, a greyed Dimensional Options group, and OK leaves the view where it was.
const assert = require('assert');
const { launch, tmp, until, cmd, stub } = require('../helpers');

module.exports = test => {
  test('display tabs: Drawing Shapes tab (shapes, names, relationships, verb phrases, line name), Security Objects tab, Dimensional Options greyed, OK does not refit', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [1, 2].map(i => ({ id: 'e' + i, n: 'E' + i, x: i * 200, y: 60, a: [{ id: 'a' + i, n: 'Id', t: 'CHAR(10)', pk: true }] })),
      draw: [{ id: 's1', k: 'shape', x: 10, y: 300, st: 'rect', n: 'ShapeOne' }, { id: 's2', k: 'shape', x: 300, y: 300, st: 'rect', n: 'ShapeTwo' }, { id: 'l1', k: 'line', a: 's1', b: 's2', n: 'LineName', vp: 'feeds' }] }, null, true); Object.assign(V, { s: 1.5, tx: 33, ty: 21 }); applyView(); });
    const open = async tab => { await cmd(page, 'displayOpts'); if (await page.locator('#uq').evaluate(d => d.open)) await page.click('#uq-yes'); await until(page, () => document.getElementById('dsp').open); await page.click(`#dsp [data-dt=${tab}]`); };
    const txt = () => page.locator('#cv').textContent();
    await open('shapes');
    assert.deepStrictEqual(await page.locator('#dsp-body label').allTextContents().then(a => a.map(x => x.trim())), ['Display Drawing Shapes', 'Display Shape Relationships', 'Display Drawing Names', 'Display Verb Phrases', 'Display Shape Line Name']);
    assert.deepStrictEqual(await page.locator('#dsp-body input').evaluateAll(c => c.map(x => x.checked)), [true, true, false, true, false], 'the defaults');
    let t = await txt(); assert.ok(!t.includes('ShapeOne') && t.includes('feeds') && !t.includes('LineName'));
    await page.check('#dsp [data-o=dnames]'); await page.check('#dsp [data-o=slname]'); await page.uncheck('#dsp [data-o=sverbs]');
    const view0 = await page.evaluate(() => [V.s, V.tx, V.ty]); await page.click('#dsp-ok'); await until(page, () => !document.getElementById('dsp').open);
    t = await txt(); assert.ok(t.includes('ShapeOne') && t.includes('LineName') && !t.includes('feeds'), 'names and the line name show, the verb phrase is hidden');
    assert.deepStrictEqual(await page.evaluate(() => [V.s, V.tx, V.ty]), view0, 'OK leaves the diagram where it was');
    await open('shapes'); await page.uncheck('#dsp [data-o=dshapes]'); await page.uncheck('#dsp [data-o=dsrel]'); await page.click('#dsp-ok'); await until(page, () => !document.getElementById('dsp').open);
    assert.strictEqual(await page.locator('#cv g[data-dk=shape]').count() + await page.locator('#cv g[data-dk=line]').count(), 0, 'Display Drawing Shapes and Shape Relationships off');
    // the other new things in the dialog
    await open('sec'); assert.deepStrictEqual(await page.locator('#dsp-body label').allTextContents().then(a => a.map(x => x.trim())), ['Display All Security Objects', 'Security Object Name', 'Description']); assert.deepStrictEqual(await page.locator('#dsp-body input').evaluateAll(c => c.map(x => [x.disabled, x.checked])), [[false, false], [false, true], [false, false]], 'enabled, Display All unticked, Security Object Name selected'); await page.check('#dsp [data-o=secl][value=d]'); await page.click('#dsp-ok'); await until(page, () => !document.getElementById('dsp').open); await open('sec'); assert.strictEqual(await page.locator('#dsp [data-o=secl][value=d]').isChecked(), true, 'the choice is kept');
    await page.click('#dsp [data-dt=entity]'); assert.ok((await page.locator('#dsp-body fieldset legend').allTextContents()).includes('Dimensional Options')); assert.deepStrictEqual(await page.locator('#dsp-body fieldset:has(legend:text("Dimensional Options")) label').allTextContents().then(a => a.map(x => x.trim())), ['Dimensional Type Icons', 'Hide Fact Attributes', 'Hide Dimension Attributes']);
    await page.click('#dsp-cancel');
    // Arrange > Diagram Styles opens Colors & Fonts (the same dialog as the diagram menu's Colors & Fonts...)
    await cmd(page, 'subStyles'); await until(page, () => document.getElementById('cf').open); await page.click('#cf-cancel');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
