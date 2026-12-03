// Browser tests: referential actions per platform on the Trigger tab and in the script, MySQL has no views (tools off, confirmed deletion on a target change), an unnamed CHECK.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

const model = (target, extra = {}) => ({ v: 2, target, name: 'Shop', e: [{ id: 'p', n: 'Cust', x: 80, y: 60, a: [{ id: 'p1', n: 'Cust Id', t: 'CHAR(10)', pk: true }] }, { id: 'c', n: 'OrdC', x: 440, y: 140, a: [{ id: 'c1', n: 'OrdC Id', t: 'CHAR(10)', pk: true }] }], r: [], ...extra });
const open = async (page, m) => { await page.evaluate(x => { load(x, null, true); }, m); await page.evaluate(() => { const r = M.r[0]; if (!r) addRel(M, 'p', 'c', {}); }); };

module.exports = test => {
  test('ri-views: the Trigger tab names the actions the platform writes and the script follows them', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('oracle')); await page.evaluate(() => { M.r[0].trg = { p: { u: 'C', d: 'C' } }; commit(); }); await page.selectOption('#viewmode', 'physical');
    for (const [target, hint, clause] of [['oracle', 'ON DELETE Cascade, Set Null; ON UPDATE none', 'ON DELETE CASCADE\n'], ['sqlserver', 'ON DELETE Cascade, Set Null; ON UPDATE Cascade', 'ON DELETE CASCADE ON UPDATE CASCADE\n'], ['databricks', 'ON DELETE none; ON UPDATE none', 'REFERENCES Cust\n'], ['postgres', 'ON DELETE Restrict, Cascade, Set Null, Set Default', 'ON DELETE CASCADE ON UPDATE CASCADE\n']]) {
      await page.evaluate(t => { M.target = t; commit(); }, target);
      await page.evaluate(() => openRe(M.r[0].id)); await until(page, () => document.getElementById('re').open);
      await page.click('#re-tabs [data-rt=trg]');
      const text = await page.textContent('#re .hint'); assert.ok(text.includes(hint), `${target}: ${text}`);
      await page.click('#re-cancel'); await until(page, () => !document.getElementById('re').open);
      const sql = await page.evaluate(() => sql(M, M.target)); assert.ok(sql.includes(clause), `${target}: ${sql}`);
    }
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('ri-views: MySQL has no views: the View tools are off, a target change asks before deleting the views and Cancel keeps them', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('postgres', { views: [{ id: 'v', n: 'V1', sql: 'SELECT 1', x: 300, y: 300 }] }));
    await page.selectOption('#viewmode', 'physical');
    const off = () => page.evaluate(() => { draw(); return document.querySelector('#bar [data-cmd=addV]').disabled; });
    assert.strictEqual(await off(), false, 'PostgreSQL: the View tool is on');
    await stub(app, 'showMessageBox', { response: 1 }); // Cancel
    await page.selectOption('#target', 'mysql'); await until(page, () => document.getElementById('target').value === 'postgres');
    assert.deepStrictEqual(await page.evaluate(() => [M.target, M.views.length]), ['postgres', 1], 'Cancel keeps the target and the view');
    await stub(app, 'showMessageBox', { response: 0 }); // Delete views
    await page.selectOption('#target', 'mysql'); await until(page, () => M.target === 'mysql');
    assert.strictEqual(await page.evaluate(() => (M.views || []).length), 0, 'the views are gone once confirmed');
    assert.strictEqual(await off(), true, 'MySQL: the View tool is grey');
    assert.ok(!(await page.evaluate(() => sql(M, 'mysql'))).includes('CREATE VIEW'));
    await page.evaluate(() => CMDS.addV()); assert.ok(/no views/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'the command refuses with a reason');
    assert.strictEqual(await page.evaluate(() => mode), null);
    await page.evaluate(() => CMDS.undo()); await until(page, () => M.target === 'postgres'); assert.strictEqual(await page.evaluate(() => M.views.length), 1, 'Undo brings the view back');
    // a target without views to lose changes without asking
    await page.evaluate(() => { M.views = []; commit(); }); await stub(app, 'showMessageBox', { response: 1 });
    await page.selectOption('#target', 'mysql'); await until(page, () => M.target === 'mysql');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('ri-views: an unnamed CHECK stays unnamed in the Entity Editor, the model file and the script', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page, model('postgres')); await page.evaluate(() => { VIEW = 'physical'; openEe('c'); }); await until(page, () => document.getElementById('ee').open);
    await page.click('#ee [data-et=cons]'); await page.click('#ee [data-ladd=ck]');
    await page.fill('#ee [data-l=ck][data-k=n]', ''); await page.fill('#ee [data-l=ck][data-k=x]', '"OrdC Id" <> \'\'');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[1].ck.map(c => c.n)), [''], 'the empty name is kept');
    const sql = await page.evaluate(() => sql(M, 'postgres', { tableCheck: true })); assert.ok(/\n {4}CHECK \("OrdC Id" <> ''\)/.test(sql) && !/ck_/.test(sql), sql);
    assert.strictEqual(await page.evaluate(() => validate(M)), null);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
