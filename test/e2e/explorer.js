// Browser tests: the Explorer tree has the Model top, Attributes, Keys, Users and Roles folders, and a double-click on an entity opens the Entity Editor.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');
const model = () => ({ v: 2, target: 'postgres', name: 'Shop', views: [], r: [], dbusers: [{ id: 'u1', n: 'Report User', login: 'rl' }], dbroles: [{ id: 'r1', n: 'Writers' }, { id: 'r2', n: 'Readers' }],
  e: [{ id: 'cu', n: 'Customer', x: 0, y: 0, a: [{ id: 'cu_0', n: 'Customer Id', t: 'CHAR(10)', pk: true }, { id: 'cu_1', n: 'Age', t: 'INTEGER' }], ak: [{ id: 'k1', n: 'AK1', cols: ['cu_1'] }] }, { id: 'or', n: 'Orders', x: 300, y: 0, a: [{ id: 'or_0', n: 'Order Id', t: 'CHAR(10)', pk: true }] }] });

module.exports = test => {
  test('explorer1: the tree starts with Model, has Attributes and Keys folders (collapsed, with counts) and Users and Roles folders', async () => {
    const { app, page } = await launch(tmp()); await page.evaluate(x => { load(x, null); }, model());
    assert.strictEqual((await page.locator('#explorer .ex-top').textContent()).trim(), 'Model');
    assert.deepStrictEqual(await page.locator('#explorer .ex-h').evaluateAll(l => l.map(x => x.textContent.replace(/\s+/g, ' ').trim())).then(l => l.filter(t => /(Users|Roles) \d/.test(t))), ['▸Users 1', '▸Roles 2']);
    const sub = n => page.locator(`#explorer .ex-subf[data-subsec$=":${n}"]`);
    assert.strictEqual((await sub('attrs').textContent()).replace(/\s+/g, ' ').trim(), '▸Attributes 3'); assert.strictEqual((await sub('keys').textContent()).replace(/\s+/g, ' ').trim(), '▸Keys 3', 'PK1, AK1 and PK2');
    assert.strictEqual(await page.locator('#explorer .ex-row.col').count(), 0, 'closed folders list nothing');
    await sub('keys').click(); assert.deepStrictEqual(await page.locator('#explorer .ex-row.col').allTextContents().then(l => l.map(t => t.trim())), ['PK1.Customer', 'AK1.Customer', 'PK2.Orders']);
    await sub('attrs').click(); assert.strictEqual(await page.locator('#explorer .ex-row.col').count(), 6);
    await page.click('#explorer .ex-h[data-sec=roles]', { button: 'right' }); assert.ok(await page.locator('.menu .mi:has-text("New Database Role")').count());
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('explorer2: a double-click on an entity in the Explorer opens the Entity Editor (the twisty still shows the columns)', async () => {
    const { app, page } = await launch(tmp()); await page.evaluate(x => { load(x, null); }, model());
    const row = page.locator('#explorer .ex-row.ent', { hasText: 'Customer' }).first();
    await row.locator('.tw').click(); assert.ok(await page.locator('#explorer .ex-row.col', { hasText: 'Age' }).count() > 0, 'the twisty shows the columns'); assert.ok(!(await page.evaluate(() => document.getElementById('ee').open)));
    await row.dblclick(); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => eeId), 'cu');
    await page.evaluate(() => document.getElementById('ee').close()); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
