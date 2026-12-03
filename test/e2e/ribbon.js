// The ribbon by task: tab and group ids, the Exchange and Govern tabs, the Edit commands on Home and the drawing tools on Design, the Select drop-down
// with Select All Objects of Selected Types, Import File / Export File drop-downs (Generate Reports is grey while the model has nothing in it).
const assert = require('assert');
const { launch, tmp, until, stub } = require('../helpers');

module.exports = test => {
  test('ribbon: Edit group, Select drop-down, Select All Objects of Selected Types, Import File and Export File, Tools group', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    // tabs and groups have ids apart from their labels: unique, on the page, and an unknown tab id (a remembered tab that no longer exists) falls back to the first tab
    const ids = await page.evaluate(() => ({ tabs: SH.RIBBON.map(t => t[0]), groups: SH.RIBBON.flatMap(t => t[2].map(g => g[0])), shown: [...document.querySelectorAll('#bar .rg')].map(g => g.dataset.g) }));
    assert.strictEqual(new Set(ids.tabs).size, ids.tabs.length, 'tab ids are unique'); assert.strictEqual(new Set(ids.groups).size, ids.groups.length, 'group ids are unique'); assert.deepStrictEqual(ids.shown, ids.groups, 'every group is on the page by its id');
    await page.evaluate(() => SH.showTab('no such tab')); assert.strictEqual(await page.locator('#bar .rp.on').getAttribute('data-tab'), ids.tabs[0]);
    await page.click('#rtabs [data-tab=exchange]');
    const tools = await page.locator('#bar .rp.on').textContent();
    for (const w of ['Reverse Engineer', 'Import File', 'Import Data Dictionary', 'Build Database Script', 'SQL Script', 'Export File', 'Export Image', 'Generate Reports', 'Compare / Merge']) assert.ok(tools.includes(w), w);
    assert.deepStrictEqual(await page.locator('#bar [data-g="govern.glossary"] .lb').allTextContents(), ['Business Glossary', 'Entity Groups', 'Data Dictionary', 'Datatype Mapping Editor'], 'the dictionary tools sit with the glossary'); assert.deepStrictEqual(await page.locator('#bar [data-g="govern.naming"] .lb').allTextContents(), ['Apply Naming Convention', 'Find and Replace Names', 'Naming Convention Editor']);
    assert.strictEqual(await page.locator('#bar [data-cmd=reports]').count(), 1, 'one Generate Reports button'); assert.strictEqual(await page.locator('#bar [data-drop=image]').count(), 1, 'one Export Image button');
    assert.ok(await page.locator('#bar .rp.on [data-cmd=reports]').isDisabled(), 'Generate Reports is grey on an empty model');
    await page.click('#bar .rp.on [data-drop=importFile]'); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['From a SQL File…', 'From a JSON File…', 'From a Descriptions (CSV) File…']); await page.keyboard.press('Escape');
    await page.click('#bar .rp.on [data-drop=exportFile]'); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Export Diagram Metadata', 'Export SQL…', 'XML File', 'Export RDF (Turtle)…'] /* the XML File submenu holds the XSD wizard */ ); await page.keyboard.press('Escape');
    await page.click('#rtabs [data-tab=govern]'); assert.strictEqual(await page.locator('#bar .rp.on [data-cmd=typeMap]').count(), 1, 'the Datatype Mapping Editor is on the Govern tab');
    // Edit: Cut, Copy, Paste, Undo, Redo on Home; Select v and Move with the drawing tools; Pan is in the Zoom group; no Delete or Select All button
    assert.deepStrictEqual(await page.locator('#bar [data-g="home.clipboard"] .lb').allTextContents(), ['Cut', 'Copy', 'Paste', 'Undo', 'Redo']);
    const edit = await page.locator('#bar [data-g="design.draw"] .lb').allTextContents();
    assert.deepStrictEqual(edit.slice(0, 2), ['Select', 'Move'], 'the drawing tools start with Select and Move ' + JSON.stringify(edit));
    assert.strictEqual(await page.locator('#bar [data-g="arrange.zoom"] [data-cmd=panTool]').count(), 1); assert.strictEqual(await page.locator('#bar [data-cmd=delete], #bar [data-cmd=selectAll]').count(), 0);
    await page.click('#rtabs [data-tab=design]');
    // Select v: Select, Select All, Select All Objects of Selected Types (grey until something is selected)
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [1, 2, 3].map(i => ({ id: 'e' + i, n: 'E' + i, x: i * 150, y: 60, a: [{ id: 'a' + i, n: 'Id', t: 'CHAR(10)', pk: true }] })), draw: [{ id: 's1', k: 'shape', x: 10, y: 300, st: 'rect', n: 'Shape1' }, { id: 's2', k: 'shape', x: 150, y: 300, st: 'rect', n: 'Shape2' }] }, null, true); sel = null; multi.clear(); panel(); draw(); });
    await page.click('#bar .rp.on [data-drop=select]'); assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Select', 'Select All', 'Select All Objects of Selected Types']);
    assert.ok(await page.locator('.menu .mi:has-text("Selected Types")').evaluate(m => m.classList.contains('off')), 'grey with nothing selected'); await page.keyboard.press('Escape');
    await page.evaluate(() => { sel = 'e2'; multi.clear(); panel(); draw(); }); await page.click('#bar .rp.on [data-drop=select]'); await page.locator('.menu .mi:has-text("Selected Types")').click();
    assert.deepStrictEqual(await page.evaluate(() => [...multi].sort()), ['e1', 'e2', 'e3'], 'every entity, and only the entities');
    await page.evaluate(() => { sel = 's1'; multi.clear(); panel(); draw(); }); await page.click('#bar .rp.on [data-drop=select]'); await page.locator('.menu .mi:has-text("Selected Types")').click();
    assert.deepStrictEqual(await page.evaluate(() => [...multi].sort()), ['s1', 's2'], 'the shapes are one type');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
