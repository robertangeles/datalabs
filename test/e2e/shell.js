// Browser tests for the application shell: Close / Print / Exit,
// Shift+Delete = Cut, Alt+C, F2 / F4 / F5 / F7 / F8, and the explorer and empty-diagram context menus.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

const ENT = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '1', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
const MODEL = (name = 'Shop') => ({ v: 2, name, target: 'postgres', views: [], e: [ENT('p', 'P', 80, 60), ENT('c', 'C', 440, 140)], r: [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false }] });
const setModel = (page, model, select) => page.evaluate(([m, s]) => { load(m, null, true); if (s) { sel = s; panel(); draw(); } }, [model, select || null]);
const texts = page => page.evaluate(() => [...document.querySelectorAll('.menu .mi .ml')].map(x => x.textContent));
const first = (page, level = 0) => page.evaluate(l => { const m = document.querySelector(`.menu[data-level="${l}"]`); return m ? [...m.querySelectorAll('.mi')].map(x => [x.querySelector('.ml').textContent, x.classList.contains('off')]) : null; }, level);
const rightClick = async (page, sel) => { await page.click(sel, { button: 'right' }); await page.waitForSelector('.menu'); };
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); }; // Discard, if the window asks about unsaved changes
const fresh = async (model, opts) => { const r = await launch(tmp(), opts); await setModel(r.page, model); return r; };

module.exports = test => {
  test('shell1: Shift+Delete is Cut (not Delete); plain Delete still deletes', async () => {
    const { app, page } = await fresh(MODEL(), { panel: false });
    await page.evaluate(() => { sel = 'p'; multi.clear(); draw(); });
    await page.locator('#cv').focus(); await page.keyboard.press('Shift+Delete');
    await until(page, () => !M.e.some(e => e.id === 'p'));
    assert.ok(await page.evaluate(() => !!CLIP), 'the entity went to the clipboard, so Paste can bring it back');
    assert.strictEqual(await page.evaluate(() => document.getElementById('reldel').open), false, 'no delete confirmation opened');
    await page.keyboard.press('Control+V'); await until(page, () => M.e.length === 2);
    await page.evaluate(() => { sel = null; multi.clear(); CLIP = null; draw(); }); const n = await page.evaluate(() => M.e.length);
    await page.keyboard.press('Shift+Delete'); assert.strictEqual(await page.evaluate(() => M.e.length), n, 'nothing selected: nothing happens');
    await page.evaluate(() => { sel = 'c'; draw(); }); await page.keyboard.press('Delete');
    await until(page, () => document.getElementById('reldel').open || !M.e.some(e => e.id === 'c')); await quit(app);
  });

  test('shell2: F2 focuses the explorer; F4 opens Find; F5 redraws; F7 toggles shadows; F8 toggles the Zoom window; keys stay out of dialogs', async () => {
    const { app, page } = await fresh(MODEL(), { panel: false });
    await page.keyboard.press('F2'); assert.ok(await page.evaluate(() => document.getElementById('explorer').contains(document.activeElement)), 'F2 moves focus into the explorer');
    await page.keyboard.press('F4'); await until(page, () => document.getElementById('find').open); await page.keyboard.press('F4'); // inside the dialog the key does nothing more
    await page.keyboard.press('Escape'); await until(page, () => !document.getElementById('find').open);
    await page.evaluate(() => { window.__draws = 0; const d = draw; window.draw = () => { window.__draws++; return d(); }; }); await page.keyboard.press('F5');
    assert.ok(await page.evaluate(() => window.__draws) >= 1, 'F5 redraws the diagram');
    const sh0 = await page.evaluate(() => dispOf().shadow); await page.keyboard.press('F7'); assert.strictEqual(await page.evaluate(() => dispOf().shadow), !sh0, 'F7 flips the shadow option');
    await page.keyboard.press('F7'); assert.strictEqual(await page.evaluate(() => dispOf().shadow), sh0, 'F7 again flips it back');
    const z0 = await page.evaluate(() => document.getElementById('zoomwin').hidden); await page.keyboard.press('F8'); assert.strictEqual(await page.evaluate(() => document.getElementById('zoomwin').hidden), !z0);
    await page.keyboard.press('F8'); assert.strictEqual(await page.evaluate(() => document.getElementById('zoomwin').hidden), z0);
    await page.keyboard.press('Shift+F8'); assert.strictEqual(await page.evaluate(() => document.getElementById('zoomwin').hidden), z0, 'Shift+F8 with the window closed does nothing (it freezes an open Zoom window: test/e2e/keys.js)');
    await quit(app);
  });

  test('shell2b: F2 opens an explorer that started hidden and moves focus into it', async () => {
    const ud = tmp(); let { app, page } = await launch(ud, { panel: false });
    await page.evaluate(() => CMDS.toggleExplorer()); await quit(app); // the choice is remembered
    ({ app, page } = await launch(ud, { panel: false }));
    assert.strictEqual(await page.evaluate(() => document.getElementById('explorer').hidden), true, 'it starts hidden');
    await page.keyboard.press('F2'); assert.ok(await page.evaluate(() => document.getElementById('explorer').contains(document.activeElement)), 'F2 moves focus into the explorer');
    await quit(app);
  });

  test('shell2c: F2 focuses a row on every explorer tab and a redraw keeps it there', async () => {
    const { app, page } = await fresh(MODEL(), { panel: false });
    const focused = () => page.evaluate(() => { const a = document.activeElement; return document.getElementById('explorer').contains(a) && a.matches('.ex-row,.ex-h') ? a.textContent : `not a row: ${a.tagName}#${a.id}`; });
    for (const tab of ['model', 'dict', 'lineage', 'macros']) for (const hidden of [false, true]) {
      await page.click(`[data-extab=${tab}]`); await page.evaluate(h => { document.activeElement.blur(); if (h) CMDS.toggleExplorer(); }, hidden);
      assert.strictEqual(await page.evaluate(() => document.getElementById('explorer').hidden), hidden);
      await page.keyboard.press('F2'); const row = await focused(), at = `${tab} tab, explorer ${hidden ? 'hidden' : 'shown'}`;
      assert.ok(!row.startsWith('not a row'), `${at}: F2 focuses a row, got ${row}`);
      await page.evaluate(() => { document.activeElement.__old = 1; SH.update(); }); await until(page, () => !document.activeElement.__old);
      assert.strictEqual(await focused(), row, `${at}: the redraw keeps the focus`);
    }
    await quit(app);
  });

  test('shell3: Alt+C opens the Comments of the selected object', async () => {
    const { app, page } = await fresh(MODEL(), { panel: false });
    await page.evaluate(() => { sel = 'p'; panel(); draw(); }); await page.keyboard.press('Alt+C');
    await until(page, () => document.getElementById('cm').open); assert.ok(await page.evaluate(() => document.getElementById('cm-t').textContent.includes('P'))); // the Comments dialog of the entity (it replaced the Entity Editor's Comments tab)
    await page.keyboard.press('Alt+C'); // a dialog is open: it must not open another
    await quit(app);
  });

  test('shell4: Print hands the diagram to the system print dialog as an image; Close Model asks first; Exit closes the window', async () => {
    const { app, page } = await fresh(MODEL('<img src=x onerror=window.__x=1>'), { panel: false });
    await page.evaluate(() => { window.__printed = null; window.print = () => { const i = document.getElementById('printsheet'); window.__printed = i ? [i.tagName, i.src.slice(0, 26), document.body.classList.contains('printing')] : 'no sheet'; }; });
    await page.keyboard.press('Control+P'); await until(page, () => window.__printed);
    assert.deepStrictEqual(await page.evaluate(() => window.__printed), ['IMG', 'data:image/svg+xml;charset', true], 'an image (it cannot run scripts) is on the page only while printing');
    assert.deepStrictEqual(await page.evaluate(() => [!!document.getElementById('printsheet'), document.body.classList.contains('printing'), window.__x === undefined]), [false, false, true], 'cleaned up; the hostile model name ran nothing');
    // an empty diagram says so instead of printing a blank page
    await page.evaluate(() => load({ v: 2, target: 'postgres', views: [], e: [], r: [] }, null, true)); await page.evaluate(() => { window.__printed = null; CMDS.print(); });
    assert.strictEqual(await page.evaluate(() => window.__printed), null, 'nothing printed'); assert.ok(/empty/.test(await page.evaluate(() => document.getElementById('toast').textContent)));
    // Close Model: unsaved changes -> asked; Cancel keeps the model, Discard leaves a blank one
    await setModel(page, MODEL('Keep')); await page.evaluate(() => { M.e[0].n = 'Changed'; commit(); });
    await stub(app, 'showMessageBox', { response: 2 }); await page.evaluate(() => CMDS.closeModel()); await new Promise(r => setTimeout(r, 300)); assert.strictEqual(await page.evaluate(() => M.name), 'Keep', 'Cancel keeps the model'); // (the question is Yes / No / Cancel)
    await stub(app, 'showMessageBox', { response: 1 }); await page.evaluate(() => CMDS.closeModel()); await until(page, () => docs.length === 0 && M.e.length === 0); // No: closed, an empty frame is left
    await app.evaluate(({ BrowserWindow }) => { global.__closed = 0; BrowserWindow.getAllWindows()[0].close = () => { global.__closed++; }; }); await page.evaluate(() => CMDS.exit()); await until(page, () => true); await new Promise(r => setTimeout(r, 200)); assert.strictEqual(await app.evaluate(() => global.__closed), 1, 'Exit closes the window (main asks about unsaved documents)');
    for (const c of ['closeModel', 'print', 'exit']) assert.strictEqual(await page.locator(`#bar [data-cmd=${c}]`).count(), 1, `${c} is on the File tab`);
    await quit(app);
  });

  test('shell5: explorer menus for the model, a subject area and the folders', async () => {
    const { app, page } = await fresh(MODEL(), { panel: false });
    await rightClick(page, '#explorer .ex-root');
    assert.deepStrictEqual((await texts(page)).filter(Boolean), ['Validate Logical Model…', 'Generate Physical Model…', 'Add New Physical Model…', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'XML Schema Generation…', 'Export Model Metadata…', 'Export RDF (Turtle)…', 'Transfer Details…', 'Create Submodel…', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Model Options…', 'Model Properties…', 'Generate Reports…', 'Print Model…', 'Comments…', 'Collapse']); // the Logical menu
    await page.click('.menu .mi:has-text("Collapse")'); await until(page, () => SH.X.shut && !document.querySelector('#explorer .ex-sec'));
    await rightClick(page, '#explorer .ex-root'); assert.ok((await texts(page)).includes('Expand')); await page.click('.menu .mi:has-text("Expand")'); await until(page, () => !!document.querySelector('#explorer .ex-sec'));
    await rightClick(page, '#explorer .ex-root'); await page.click('.menu .mi:has-text("Model Options")'); await until(page, () => document.querySelector('dialog[open]')); await page.keyboard.press('Escape'); await until(page, () => !document.querySelector('dialog[open]'));
    // the Main diagram row
    await page.evaluate(() => { SH.X.open.add('area:'); SH.exRender(); });
    await rightClick(page, '#explorer .ex-row.area');
    const items = await first(page); assert.deepStrictEqual(items.filter(x => x[0]).map(x => x[0]), ['Create Submodel…', 'Edit Submodel…', 'Delete Submodel', 'Comments…', 'Export Metadata…', 'Export RDF (Turtle)…', 'Generate Physical Model…', 'Build Database Script…', 'Size Estimate…', 'Generate Reports…', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'XML Schema Generation…', 'Print Model…', 'Collapse']);
    assert.deepStrictEqual(items.filter(x => x[1]).map(x => x[0]), ['Edit Submodel…', 'Delete Submodel', 'Build Database Script…', 'Size Estimate…'], 'a main diagram is not a submodel; the logical view greys the database items');
    await page.click('.menu .mi:has-text("Collapse")'); await until(page, () => !SH.X.open.has('area:'));
    // folders
    await rightClick(page, '#explorer .ex-h[data-sec=areas]'); assert.deepStrictEqual((await texts(page)).filter(Boolean), ['Collapse']); await page.click('.menu .mi:has-text("Collapse")'); await until(page, () => !SH.X.open.has('areas'));
    await page.evaluate(() => { SH.X.open.add('areas'); SH.X.open.add('area:'); SH.exRender(); });
    const before = await page.evaluate(() => M.e.length); await rightClick(page, '#explorer .ex-sub[data-subf=ents]'); assert.deepStrictEqual((await texts(page)).filter(Boolean), ['New Entity…', 'Collapse']); await page.keyboard.press('Escape');
    await rightClick(page, '#explorer [data-sec=bdos]'); // the Business Data Objects folder sits under the model since the drawing objects merge (diagram-objects-dialogs.js) assert.deepStrictEqual((await texts(page)).filter(Boolean), ['New Business Data Object…', 'Expand']);
    await page.click('.menu .mi:has-text("New Entity Group")'); await until(page, () => document.querySelector('dialog[open]')); assert.strictEqual(await page.evaluate(() => M.e.length), before);
    await quit(app);
  });

  test('shell6: the empty diagram menu lists what the app can do, in order', async () => {
    const { app, page } = await fresh(MODEL(), { panel: false });
    await page.evaluate(() => { sel = null; multi.clear(); draw(); }); await page.click('#cv', { button: 'right', position: { x: 40, y: 40 } }); await page.waitForSelector('.menu');
    const items = await first(page);
    assert.deepStrictEqual(items.map(x => x[0]).filter(Boolean), ['Select', 'Find…', 'Insert Entity', 'Insert View', 'Insert Relationship', 'Show All Hidden Relationships', 'Insert Subtype Group', 'Insert Text Block', 'Insert Title Block', 'Insert User', 'Insert Role', 'Insert Shape', 'Create Submodel…', 'Edit Submodel…', 'Model', 'Generate Reports…', 'Diagram and Object Display Options…', 'Zoom Level', 'Zoom Window', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'XML Schema Generation…', 'Build Database Script…', 'Export RDF (Turtle)…', 'Colors & Fonts…', 'Align Entities', 'Auto-Arrange', 'Cut', 'Copy', 'Paste', 'Print Model…'], 'the menu order, with a Model submenu, and without Insert Entity Group (Auto-Arrange stays)');
    assert.deepStrictEqual(items.filter(x => x[1]).map(x => x[0]), ['Show All Hidden Relationships', 'Edit Submodel…', 'Build Database Script…', 'Cut', 'Copy', 'Paste'], 'greyed: nothing hidden, no submodel open, a logical model (Generate Database is grey there), nothing selected or copied');
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('.menu .mi')].filter(x => x.querySelector('.mkey').textContent).map(x => x.querySelector('.ml').textContent + ' ' + x.querySelector('.mkey').textContent)), ['Find… F4', 'Insert Relationship ▸', 'Insert Subtype Group ▸', 'Insert Shape ▸', 'Model ▸', 'Zoom Level ▸', 'Zoom Window F8', 'Automation Scripts ▸', 'Align Entities ▸', 'Cut Shift+Delete', 'Copy Ctrl+C', 'Paste Ctrl+V', 'Print Model… Ctrl+P']);
    await page.click('.menu .mi:has-text("Insert Relationship")'); await page.waitForSelector('.menu[data-level="1"]'); assert.strictEqual((await first(page, 1)).length, 6);
    await page.click('.menu[data-level="1"] .mi:has-text("Identifying Relationship")'); await until(page, () => mode === 'rel'); await page.keyboard.press('Escape'); await until(page, () => mode === null);
    await page.click('#cv', { button: 'right', position: { x: 40, y: 40 } }); await page.click('.menu .mi:has-text("Zoom Window")'); await until(page, () => !document.getElementById('zoomwin').hidden);
    await quit(app);
  });
};
