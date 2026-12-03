// Browser tests for relationship and submodel options.
const assert = require('assert');
const { launch, tmp, until, cmd, relTool } = require('../helpers');

const E = (id, n, x, y, key) => ({ id, n, x, y, a: key === false ? [] : [{ id: id + '_k', n: key || n + ' Id', t: 'CHAR(10)', pk: true }, ...(key === false ? [] : [{ id: id + '_v', n: 'Note', t: 'CHAR(10)', pk: false }])] });
const MODEL = target => ({ v: 2, target: target || 'postgres', views: [], r: [], e: [E('p', 'Parent', 60, 60), E('c', 'Child', 360, 60), E('g', 'Grand', 660, 60)] });
const set = (page, m) => page.evaluate(x => { load(x, null, true); commit(); }, m);
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');

module.exports = test => {
  test('relopt-1: the bar at the mandatory parent end is drawn (no page id repeats a marker id); recursive identifying is refused', async () => {
    const { page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await set(page, MODEL());
    await page.evaluate(() => { addRel(M, 'p', 'c'); commit(); draw(); });
    const ids = await page.evaluate(() => [...document.querySelectorAll('[id]')].map(e => e.id)); assert.strictEqual(new Set(ids).size, ids.length, 'every id in the page is unique: ' + ids.filter((x, i) => ids.indexOf(x) !== i));
    const ends = await page.evaluate(() => [...document.querySelectorAll('#cv g[data-r] path.rel')].map(p => [p.getAttribute('marker-start'), p.getAttribute('marker-end')]));
    for (const [s, e] of ends) for (const u of [s, e]) if (u) { const id = u.slice(5, -1); assert.strictEqual(await page.evaluate(i => { const el = document.getElementById(i); return el ? el.tagName : null; }, id), 'marker', `${u} resolves to its own marker`); }
    assert.strictEqual(ends[0][0], 'url(#mk-bar)', 'the mandatory parent end uses the bar');
    // identifying recursive: the second click on the same entity creates nothing and opens no dialog, with the forbidden cursor on it
    await relTool(page, 'ident'); await hdr(page, 'Grand').click({ position: { x: 6, y: 6 } }); await hdr(page, 'Grand').hover({ position: { x: 8, y: 8 } });
    assert.strictEqual(await page.evaluate(() => document.getElementById('cv').style.cursor), 'not-allowed', 'the forbidden cursor');
    await hdr(page, 'Grand').click({ position: { x: 6, y: 6 } }); assert.deepStrictEqual(await page.evaluate(() => [M.r.length, document.getElementById('fkdlg').open]), [1, false], 'nothing created, no dialog');
    assert.deepStrictEqual(errs, []);
  });

  test('relopt-2: the physical relationship editor: Physical Only / Do Not Generate, NOCHECK and Not For Replication only on SQL Server; Edit/Delete Foreign Key', async () => {
    const { page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await set(page, MODEL('sqlserver')); await page.evaluate(() => { addRel(M, 'p', 'c'); commit(); });
    const box = id => page.locator('#re-' + id), vis = async () => page.evaluate(() => ['lo', 'po', 'dng', 'nck', 'nfr'].map(k => !document.getElementById('re-' + k).hidden));
    const rid = await page.evaluate(() => M.r[0].id);
    await page.evaluate(id => openRe(id), rid); assert.deepStrictEqual(await vis(), [true, false, false, false, false], 'logical: Logical Only only'); assert.strictEqual(await page.locator('#re-title').textContent(), 'Edit Relationship'); await page.click('#re-cancel');
    await page.selectOption('#viewmode', 'physical'); await page.evaluate(id => openRe(id), rid);
    assert.deepStrictEqual(await vis(), [false, true, true, true, true], 'SQL Server physical: Physical Only, Do Not Generate, NOCHECK, Not For Replication'); assert.strictEqual(await page.locator('#re-title').textContent(), 'Edit Foreign Key');
    await box('po').locator('input').check(); await box('nck').locator('input').check(); await box('nfr').locator('input').check(); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.r[0].po, M.r[0].nck, M.r[0].nfr]), [true, true, true]);
    await page.evaluate(() => { M.target = 'postgres'; }); await page.evaluate(id => openRe(id), rid); assert.deepStrictEqual(await vis(), [false, true, true, false, false], 'PostgreSQL physical: no NOCHECK / Not For Replication'); await page.click('#re-cancel');
    // the menu names
    await page.evaluate(id => { sel = id; }, rid);
    await page.locator('#cv g[data-r] path.hit, #cv g[data-r] path.rel').first().click({ button: 'right', force: true });
    const items = await page.locator('.menu .mi .ml').allTextContents(); assert.ok(items.includes('Edit Foreign Key…') && items.includes('Delete Foreign Key') && !items.includes('Edit Relationship…'), items.join('|'));
    await page.keyboard.press('Escape'); assert.deepStrictEqual(errs, []);
  });

  test('relopt-3: Model Options: Notation, Auto Rolename Prefix and FK Column Definition/Note Synchronization', async () => {
    const { page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await set(page, MODEL()); await cmd(page, 'modelOptions'); await until(page, () => document.getElementById('dd').open);
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#dd [data-mo^="notation:"]')].map(r => [r.dataset.mo, r.checked])), [['notation:idef1x', false], ['notation:martin', false], ['notation:filtered', false], ['notation:ie', true]], 'IE (Crow\'s Feet) by default');
    assert.strictEqual(await page.locator('#dd [data-mo="fkSync:partial"]').isChecked(), true, 'Partial by default');
    await page.locator('#dd [data-mo="notation:idef1x"]').check(); await page.locator('#dd [data-mo="fkSync:none"]').check(); await page.fill('#dd [data-mo=prefix]', 'Ref '); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.notation, M.opt]), ['idef1x', { rolePrefix: 'Ref', fkSync: 'none' }]);
    await cmd(page, 'modelOptions'); await until(page, () => document.getElementById('dd').open); await page.locator('#dd [data-mo="notation:ie"]').check(); await page.locator('#dd [data-mo="fkSync:partial"]').check(); await page.fill('#dd [data-mo=prefix]', ''); await page.click('#dd-ok'); await until(page, () => !document.getElementById('dd').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.notation, M.opt]), [undefined, undefined], 'back to the defaults stores nothing'); assert.deepStrictEqual(errs, []);
  });

  test('relopt-4: Create Submodel is one name box with Edit Submodel; the editor has Edit Submodel / Attributes / Definition; submodels nest; Attributes hides with an ellipsis', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await set(page, MODEL()); await page.evaluate(() => { addRel(M, 'p', 'c'); commit(); multi.clear(); ['p', 'c'].forEach(i => multi.add(i)); sel = 'c'; panel(); draw(); });
    await cmd(page, 'smCreate'); await until(page, () => document.getElementById('smq').open); await page.fill('#smq-name', 'Top'); await page.click('#smq-ok'); await until(page, () => (M.diagrams || []).length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [M.diagrams[0].n, M.diagrams[0].objs.map(o => o.id).sort(), M.diagrams[0].par]), ['Top', ['c', 'p'], undefined]);
    // inside Top, Create makes a nested one; the list offers only what Top holds
    await page.evaluate(() => { multi.clear(); sel = 'c'; panel(); draw(); }); await cmd(page, 'smCreate'); await until(page, () => document.getElementById('smq').open); await page.fill('#smq-name', 'Kid'); await page.click('#smq-edit'); await until(page, () => document.getElementById('sm').open);
    assert.deepStrictEqual(await page.locator('#sm-list [data-sm]').evaluateAll(l => l.map(x => x.dataset.sm).sort()), ['c', 'p'], 'only the parent\'s objects are offered');
    assert.deepStrictEqual(await page.locator('#sm-tabs [data-st]').allTextContents(), ['Edit Submodel', 'Attributes', 'Definition', 'Properties', 'Custom Property Bindings', 'Security Information']);
    await page.click('#sm-tabs [data-st=attrs]'); await page.locator('#sm-attrs [data-sa="c:c_v"]').uncheck();
    await page.click('#sm-tabs [data-st=def]'); await page.fill('#sm-desc', 'nested'); await page.click('#sm-ok'); await until(page, () => (M.diagrams || []).length === 2);
    const kid = await page.evaluate(() => { const d = M.diagrams.find(x => x.n === 'Kid'); return [d.par === M.diagrams.find(x => x.n === 'Top').id, d.ha, d.d]; }); assert.deepStrictEqual(kid, [true, { c: ['c_v'] }, 'nested']);
    const svg = await page.locator('#cv g[data-e]').filter({ hasText: 'Child' }).innerHTML(); assert.ok(!svg.includes('Note') && svg.includes('>…<'), 'the hidden attribute is left out and an ellipsis shows');
    await until(page, () => [...document.querySelectorAll('#explorer [data-dgsel]')].some(r => r.textContent.includes('Kid') && r.style.marginLeft === '14px')); // nested in the Explorer
    // Delete the parent: a second question, and the nested one goes too
    await page.evaluate(() => showDiagram(M.diagrams.find(x => x.n === 'Top').id)); await app.evaluate(({ dialog }) => { global.__asked = []; dialog.showMessageBox = async (_w, o) => { global.__asked.push(o.message); return { response: 0 }; }; });
    await cmd(page, 'smDelete'); await until(page, () => (M.diagrams || []).length === 0); const asked = await app.evaluate(() => global.__asked); assert.strictEqual(asked.length, 2, 'the sub model question, then the nested one: ' + asked.join(' | ')); assert.ok(/nested/.test(asked[1]));
    assert.strictEqual(await page.evaluate(() => M.e.length), 3, 'the entities stay'); assert.deepStrictEqual(errs, []);
  });
};
