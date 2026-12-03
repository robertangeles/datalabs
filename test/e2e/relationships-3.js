// Browser tests: relationship counters, menu labels and line-menu rules.
const assert = require('assert');
const { launch, stub, tmp, until, relTool } = require('../helpers');
const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('p', 'Parent', 60, 60), E('c', 'Child', 360, 60)] });
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');

module.exports = test => {
  test('rel3-1: a CANCELLED Duplicate Relationship dialog still uses up a relationship number (the next foreign key is RefEntity33, not 32)', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false });
    await page.evaluate(x => { load(x, null, true); addRel(M, 'p', 'c'); commit(); draw(); }, MODEL());
    assert.strictEqual(await page.evaluate(() => M.r[0].no), 1);
    await relTool(page, 'nonid'); await hdr(page, 'Parent').click({ position: { x: 6, y: 6 } }); await hdr(page, 'Child').click({ position: { x: 6, y: 6 } });
    await until(page, () => document.getElementById('fkdlg').open); assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship');
    await page.click('#fk-cancel'); await until(page, () => !document.getElementById('fkdlg').open);
    assert.strictEqual(await page.evaluate(() => M.r.length), 1, 'nothing was created'); assert.strictEqual(await page.evaluate(() => M.seq.r), 2, 'the number was used up');
    await page.evaluate(() => { addRel(M, 'p', 'c', { resolve: Object.fromEntries(fkItems('p', 'c').map(i => [i.id, { action: 'role', name: 'again_id' }])) }); numberObjects(M); }); assert.strictEqual(await page.evaluate(() => M.r[1].no), 3, 'the next relationship is number 3');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });


  test('rel3-3: the line menu enables Reset To Default Docking Position, Remove All Bends and Set Verb Position To Default on a plain line; Remove Bend only on a bend handle', async () => {
    const { app, page } = await launch(tmp());
    await page.evaluate(x => { load(x, null, true); addRel(M, 'p', 'c'); commit(); draw(); }, MODEL());
    const at = await page.evaluate(() => { const p = document.querySelector('#cv g[data-r] path.rel'), q = p.getPointAtLength(p.getTotalLength() * 0.15), m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; });
    await page.mouse.click(at.x, at.y, { button: 'right' }); await until(page, () => !!document.querySelector('.menu .mi'));
    const st = await page.locator('.menu .mi').evaluateAll(l => Object.fromEntries(l.map(x => [x.textContent.replace(/\s+/g, ' ').trim().replace(/…$/, ''), x.classList.contains('off')])));
    for (const k of ['Reset To Default Docking Position', 'Remove All Bends', 'Set Verb Position To Default']) assert.strictEqual(st[k], false, k + ' is enabled'); assert.strictEqual(st['Remove Bend'], true, 'Remove Bend is off away from a bend');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
