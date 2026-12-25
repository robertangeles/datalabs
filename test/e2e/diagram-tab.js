// The Arrange tab: group membership and order, the Zoom drop-down, Refresh, the Alignment labels, and a tab that fits a 1440 px window.
const assert = require('assert');
const { launch, tmp, until, stub } = require('../helpers');

module.exports = test => {
  const closeMenu = page => page.evaluate(() => document.querySelector('[data-drop][aria-expanded=true]')?.click());
  test('diagram tab: groups, Zoom drop-down with presets and Interactive Zoom, Refresh, Alignment labels, fits 1440 px', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900)); await page.waitForTimeout(300);
    await page.click('#rtabs [data-tab=arrange]');
    const groups = await page.evaluate(() => [...document.querySelectorAll('#bar .rp.on .rg')].map(g => [g.querySelector('.rgt').textContent, [...g.querySelectorAll('.rgb .rb')].map(b => b.getAttribute('aria-label'))]));
    const by = Object.fromEntries(groups);
    assert.deepStrictEqual(by.Layout, ['Layout', 'Alignment', 'Resize', 'Straighten Lines', 'Line Style', 'Show Hidden Relationships'], 'Layout: placing objects and lines, no Auto-Arrange button');
    assert.deepStrictEqual(by.Styles, ['Diagram Styles', 'Selection Style'], 'colours and fonts have their own group');
    assert.deepStrictEqual(by.Zoom, ['Zoom', 'Pan', 'Navigate Relationships', 'Refresh'], 'Zoom group');
    assert.doesNotMatch(require('fs').readFileSync(require.resolve('../../help.js'), 'utf8'), /\(Diagram tab\)/, 'help names the Arrange tab');
    assert.deepStrictEqual(by.Window.slice(0, 5), ['Cascade', 'Tile Horizontal', 'Tile Vertical', 'Window Control', 'Switch Windows']);
    const w = await page.evaluate(() => { const p = document.querySelector('#bar .rp.on'); return [p.scrollWidth, p.clientWidth]; }); assert.ok(w[0] <= w[1], 'the Arrange tab needs no horizontal scroll at 1440 px: ' + w);
    // Refresh: button, tooltip, redraws
    assert.strictEqual(await page.locator('#bar .rp.on [data-cmd=redraw]').getAttribute('title'), 'Refresh Model (F5)\nRefresh the active window');
    // Resize: grey with no selection; the Alignment items
    assert.ok(await page.locator('#bar .rp.on [data-cmd=resize]').isDisabled(), 'Resize is grey with nothing selected');
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [1, 2, 3].map(i => ({ id: 'e' + i, n: 'E' + i, x: i * 200, y: 60, a: [{ id: 'a' + i, n: 'Id', t: 'CHAR(10)', pk: true }] })) }); fit(); });
    await page.click('#bar .rp.on [data-drop=align]'); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Left', 'Top', 'Right', 'Bottom', 'Centre Vertically', 'Centre Horizontally', 'Space Vertically', 'Space Horizontally']);
    assert.strictEqual(await page.locator('.menu .mi.off').count(), 8, 'all grey with nothing selected'); await closeMenu(page);
    await page.evaluate(() => { multi.clear(); ['e1', 'e2'].forEach(i => multi.add(i)); sel = 'e2'; panel(); draw(); });
    await page.click('#bar .rp.on [data-drop=align]'); assert.deepStrictEqual(await page.locator('.menu .mi').evaluateAll(l => l.map(x => x.classList.contains('off'))), [false, false, false, false, false, false, true, true], 'two objects enable the first six; Space needs three'); await closeMenu(page);
    assert.ok(await page.locator('#bar .rp.on [data-cmd=resize]').isEnabled(), 'Resize with a selection');
    // Zoom drop-down
    await page.click('#bar .rp.on [data-drop=zoom] .car');
    assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['400%', '300%', '200%', '100%', '75%', '67%', '50%', '33%', '25%', '20%', 'Fit Model', 'Fit WorkSpace', 'Zoom In', 'Interactive Zoom'], 'the Zoom menu');
    await page.locator('.menu .mi .ml', { hasText: /^50%$/ }).click(); assert.strictEqual(await page.evaluate(() => Math.round(V.s * 100)), 50);
    await page.click('#bar .rp.on [data-drop=zoom] .car'); assert.deepStrictEqual(await page.locator('.menu .mi[aria-checked=true] .ml').allTextContents(), ['50%'], 'the current size is checked');
    await page.locator('.menu .mi .ml', { hasText: /^400%$/ }).click(); assert.strictEqual(await page.evaluate(() => Math.round(V.s * 100)), 400, '400% is reachable');
    await page.click('#bar .rp.on [data-drop=zoom] .car'); await page.locator('.menu .mi .ml', { hasText: /^100%$/ }).click(); assert.strictEqual(await page.evaluate(() => Math.round(V.s * 100)), 100);
    // Interactive Zoom: armed, dragging up zooms in about the point pressed
    await page.click('#bar .rp.on [data-drop=zoom] .car'); await page.locator('.menu .mi .ml', { hasText: /^Interactive Zoom$/ }).click(); assert.strictEqual(await page.evaluate(() => mode), 'zoomi');
    await page.evaluate(() => { mode = null; }); await page.click('#bar .rp.on [data-drop=zoom] .lb'); assert.strictEqual(await page.evaluate(() => mode), 'zoomi', 'a plain click on Zoom arms interactive zoom (the arrow opens the menu)'); assert.strictEqual(await page.locator('.menu .mi').count(), 0, 'and opens no menu');
    const b = await page.locator('#cv').boundingBox(), x = b.x + 300, y = b.y + 300; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y - 100, { steps: 4 }); await page.mouse.up();
    assert.ok((await page.evaluate(() => V.s)) > 1.5, 'dragging up zooms in'); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 200, { steps: 4 }); await page.mouse.up();
    assert.ok((await page.evaluate(() => V.s)) < 1, 'dragging down zooms out'); await page.keyboard.press('Escape'); assert.strictEqual(await page.evaluate(() => mode), null);
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  test('diagram tab: Find Usages nodes expand to Owner and Definition; opened from a physical model, the Entity Group row sits under that model and the logical node shows the entity', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], bdo: [], e: [{ id: 'e1', n: 'Alpha', sc: 'shop', d: 'The alpha', x: 60, y: 60, a: [{ id: 'a1', n: 'Id', t: 'CHAR(10)', pk: true }] }] }); sel = 'e1'; $('viewmode').value = 'physical'; $('viewmode').dispatchEvent(new Event('change')); panel(); draw(); });
    await page.evaluate(() => CMDS.whereUsed()); await until(page, () => document.getElementById('where').open);
    const tree = await page.locator('#where-tree').innerText(); assert.ok(tree.includes('Entity Name: Alpha') && (await page.locator('#where-tree li.cur').innerText()).includes('Entity Group: [None]'), 'the entity under Logical, the group row under the model it was opened from: ' + tree);
    assert.ok(!(await page.locator('#where-tree li:has(> details)').first().innerText()).includes('Entity Group') && !tree.includes('Table Name: Alpha'), 'no Entity Group row under Logical, no Table Name row under the own model: ' + tree);
    await page.locator('#where-tree summary:has-text("Entity Name: Alpha")').click(); const t2 = await page.locator('#where-tree').innerText(); assert.ok(t2.includes('Owner: shop') && t2.includes('Definition: The alpha'), 'the node expands to Owner and Definition: ' + t2);
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  test('diagram tab: Find Usages is a tree of the models (Find Usages > Logical > Entity Group, each physical model > Table Name), with the submodel filter and OK / Cancel / Help', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], bdo: [{ id: 'g1', n: 'Orders Group', ents: ['e2'] }], diagrams: [{ id: 'd1', n: 'Sub One', objs: [{ id: 'e1' }] }, { id: 'd2', n: 'Sub Two', objs: [{ id: 'e2' }] }], e: [1, 2].map(i => ({ id: 'e' + i, n: 'E' + i, x: i * 200, y: 60, a: [{ id: 'a' + i, n: 'Id', t: 'CHAR(10)', pk: true }] })) }); sel = 'e1'; panel(); draw(); });
    await page.evaluate(() => CMDS.whereUsed()); await until(page, () => document.getElementById('where').open);
    const tree = await page.locator('#where-tree').innerText(); for (const t of ['Find Usages', 'Logical', 'Entity Group: [None]', 'Submodel: Sub One', 'Submodel: Sub Two', 'Table Name: E1']) assert.ok(tree.includes(t), t + ' in ' + tree);
    await page.check('#where-subonly'); const t2 = await page.locator('#where-tree').innerText(); assert.ok(t2.includes('Submodel: Sub One') && !t2.includes('Submodel: Sub Two'), 'only the submodels that use it: ' + t2);
    assert.deepStrictEqual(await page.locator('#where menu button').allTextContents(), ['OK', 'Cancel', 'Help']); await page.click('#where-cancel'); assert.strictEqual(await page.evaluate(() => document.getElementById('where').open), false);
    await page.evaluate(() => { sel = 'e2'; CMDS.whereUsed(); }); assert.ok((await page.locator('#where-tree').innerText()).includes('Entity Group: Orders Group'), 'the group that holds it');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
