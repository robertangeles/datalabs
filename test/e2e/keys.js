// Browser tests for keyboard shortcuts and Straighten Lines.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

const ENT = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '1', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
// A is left of B (a horizontal relationship); C is below A (a vertical one); a third line from B to C joins two others, so Ctrl+Shift+A has something to add.
const MODEL = () => ({ v: 2, name: 'Keys', target: 'postgres', views: [], e: [ENT('a', 'A', 80, 60), ENT('b', 'B', 480, 60), ENT('c', 'C', 80, 360)],
  r: [{ id: 'rh', p: 'a', c: 'b', ident: false, card: '1:N', opt: false }, { id: 'rv', p: 'a', c: 'c', ident: false, card: '1:N', opt: false }, { id: 'rx', p: 'b', c: 'c', ident: false, card: '1:N', opt: false }] });
const fresh = async () => { const r = await launch(tmp(), { panel: false }); await r.page.evaluate(m => { load(m, null, true); }, MODEL()); return r; };
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const focusCanvas = async page => { await page.evaluate(() => { document.activeElement && document.activeElement.blur && document.activeElement.blur(); }); };
const view = page => page.evaluate(() => ({ tx: V.tx, ty: V.ty, s: V.s }));
const pickRel = (page, id) => page.evaluate(i => { multi.clear(); sel = i; panel(); draw(); }, id);
const dk = (page, id) => page.evaluate(i => (M.r.find(r => r.id === i).dk || {}).o || null, id);
const ls = (page, id) => page.evaluate(i => M.r.find(r => r.id === i).ls || null, id);

module.exports = test => {
  test('keys1: Enter on a selected entity opens the Entity Editor; with nothing or a line selected it does nothing', async () => {
    const { app, page } = await fresh();
    await focusCanvas(page); await page.keyboard.press('Enter'); assert.strictEqual(await page.evaluate(() => document.getElementById('ee').open), false, 'nothing selected');
    await pickRel(page, 'rh'); await page.keyboard.press('Enter'); assert.strictEqual(await page.evaluate(() => document.getElementById('ee').open), false, 'a line is not an entity');
    await page.evaluate(() => { multi.clear(); sel = 'a'; panel(); draw(); }); await page.keyboard.press('Enter');
    await until(page, () => document.getElementById('ee').open); assert.ok(await page.evaluate(() => document.getElementById('ee').textContent.includes('A')), 'the editor of the entity');
    await page.evaluate(() => { multi.clear(); sel = 'a'; panel(); draw(); }); await page.evaluate(() => document.getElementById('ee').close());
    await page.evaluate(() => { const i = document.createElement('input'); i.id = 'inl'; document.body.append(i); i.addEventListener('keydown', () => i.remove()); i.focus(); }); // an in-place editor that closes on Enter (a rename): the key ends the edit, it does not open the editor
    await page.keyboard.press('Enter'); assert.strictEqual(await page.evaluate(() => document.getElementById('ee').open), false, 'Enter that ended an in-place edit');
    await quit(app);
  });

  test('keys2: arrows scroll one line, Page Up / Down one screen, Ctrl+Home to the upper left, - zooms out one step; typing in a field is left alone', async () => {
    const { app, page } = await fresh();
    await focusCanvas(page); const v0 = await view(page), h = await page.evaluate(() => cv.clientHeight);
    await page.keyboard.press('ArrowDown'); let v = await view(page); assert.ok(v.ty < v0.ty && v.tx === v0.tx, 'Down scrolls the diagram down (its content moves up)');
    await page.keyboard.press('ArrowUp'); v = await view(page); assert.ok(Math.abs(v.ty - v0.ty) < 1e-6, 'Up undoes it');
    await page.keyboard.press('ArrowRight'); v = await view(page); assert.ok(v.tx < v0.tx && v.ty === v0.ty, 'Right scrolls right'); await page.keyboard.press('ArrowLeft'); assert.strictEqual((await view(page)).tx, v0.tx, 'Left undoes it');
    await page.keyboard.press('PageDown'); v = await view(page); assert.strictEqual(v.ty, v0.ty - h, 'Page Down scrolls one screen'); await page.keyboard.press('PageUp'); assert.ok(Math.abs((await view(page)).ty - v0.ty) < 1e-6, 'Page Up brings it back');
    await page.evaluate(() => { V.tx = -900; V.ty = -700; applyView(); }); await page.keyboard.press('Control+Home'); v = await view(page); assert.ok(v.tx >= 0 && v.ty >= 0 && v.tx <= 1 && v.ty <= 1, 'Ctrl+Home: the upper left of the model is in the corner');
    await page.keyboard.press('Minus'); v = await view(page); assert.ok(v.s < v0.s, '- zooms out one step');
    await page.evaluate(() => { V.tx = 0; V.ty = 0; applyView(); }); await page.keyboard.press('Control+0');
    await page.click('#rtabs [data-tab=design]'); await page.evaluate(() => { document.getElementById('ex-filter').focus(); }); const before = await view(page);
    await page.keyboard.press('ArrowDown'); await page.keyboard.press('Minus'); assert.deepStrictEqual(await view(page), before, 'focus in the explorer filter: the diagram does not move');
    await quit(app);
  });

  test('keys3: Ctrl+Shift+A selects every relationship line, but only once a line is selected', async () => {
    const { app, page } = await fresh();
    await page.evaluate(() => { multi.clear(); sel = 'a'; panel(); draw(); }); await focusCanvas(page); await page.keyboard.press('Control+Shift+A');
    assert.strictEqual(await page.evaluate(() => multi.size), 0, 'an entity is selected: nothing happens');
    await pickRel(page, 'rh'); await page.keyboard.press('Control+Shift+A');
    assert.deepStrictEqual(await page.evaluate(() => [...multi].sort()), ['rh', 'rv', 'rx'], 'all three lines');
    assert.strictEqual(await page.locator('#cv g[data-r].sel').count(), 3, 'drawn selected');
    await page.keyboard.press('Delete'); await until(page, () => document.getElementById('reldel').open); // Delete on a set of lines asks once (test/e2e/lines-explorer-rdf.js has the answers); the earlier guard that did nothing is gone
    await page.click('#reldel-no'); assert.strictEqual(await page.evaluate(() => M.r.length), 3, 'No leaves the lines alone');
    await quit(app);
  });

  test('keys4: Ctrl+H straightens the selected horizontal lines, Ctrl+L the vertical ones; Straighten Lines > Horizontal / Vertical do the same', async () => {
    const { app, page } = await fresh();
    await page.evaluate(() => { for (const r of M.r) r.ls = 'elbow'; draw(); });
    await pickRel(page, 'rh'); await focusCanvas(page); await page.keyboard.press('Control+L'); assert.strictEqual(await ls(page, 'rh'), 'elbow', 'Ctrl+L leaves a horizontal line');
    await page.keyboard.press('Control+H'); assert.strictEqual(await ls(page, 'rh'), 'straight', 'Ctrl+H straightens it');
    await pickRel(page, 'rv'); await page.keyboard.press('Control+H'); assert.strictEqual(await ls(page, 'rv'), 'elbow', 'Ctrl+H leaves a vertical line');
    await page.keyboard.press('Control+L'); assert.strictEqual(await dk(page, 'rv'), 'v', 'Ctrl+L straightens it: one vertical segment (the line was only drawn straight before)');
    await page.evaluate(() => { for (const r of M.r) r.ls = 'elbow'; draw(); });
    await page.click('#rtabs [data-tab=arrange]'); await pickRel(page, 'rh');
    await page.click('#bar .rp.on [data-drop=disposition]');
    assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Central', 'Vertical', 'Horizontal', 'Reset to Natural Docking Side(s)'], 'the menu (Central is there too)');
    await page.locator('.menu .mi', { hasText: 'Horizontal' }).click(); assert.strictEqual(await ls(page, 'rh'), 'straight', 'Horizontal');
    await pickRel(page, 'rv'); await page.click('#bar .rp.on [data-drop=disposition]'); await page.locator('.menu .mi', { hasText: 'Vertical' }).click(); assert.strictEqual(await dk(page, 'rv'), 'v', 'Vertical');
    await page.evaluate(() => { const r = M.r.find(x => x.id === 'rv'); r.dk = { s: 'r' }; r.bd = [{ x: 1, y: 2 }]; draw(); });
    await page.click('#bar .rp.on [data-drop=disposition]'); await page.locator('.menu .mi', { hasText: 'Reset to Natural Docking' }).click();
    assert.deepStrictEqual(await page.evaluate(() => { const r = M.r.find(x => x.id === 'rv'); return [r.dk && r.dk.s, r.dk && r.dk.o, r.bd]; }), [undefined, 'v', undefined], 'Reset: the docked side and the bends are gone; the boxes overlap on x, so the line is the one straight segment');
    await page.evaluate(() => { multi.clear(); sel = 'a'; panel(); draw(); }); await page.click('#bar .rp.on [data-drop=disposition]');
    assert.strictEqual(await page.locator('.menu .mi.dis, .menu .mi[aria-disabled=true], .menu .mi:disabled').count(), 4, 'greyed out without a relationship');
    await quit(app);
  });

  test('keys5: Shift+F8 freezes the open Zoom window on its point while the diagram is scrolled, and unfreezes it', async () => {
    const { app, page } = await fresh();
    assert.ok((await page.evaluate(() => document.querySelector('#zoomwin .fh').textContent)).startsWith('Zoom Window (Shift + F8 to Freeze/Unfreeze)'), 'the title');
    await page.keyboard.press('F8'); assert.strictEqual(await page.evaluate(() => document.getElementById('zoomwin').hidden), false);
    const content = () => page.evaluate(() => document.querySelector('#zw-svg g').getAttribute('transform'));
    await page.mouse.move(500, 450); await page.mouse.move(520, 460); const live = await content(); await page.mouse.move(800, 600); assert.notStrictEqual(await content(), live, 'before freezing it follows the pointer');
    await page.keyboard.press('Shift+F8'); const frozen = await content();
    await page.mouse.move(500, 450); assert.strictEqual(await content(), frozen, 'frozen: the pointer no longer moves the Zoom window');
    await page.keyboard.press('ArrowDown'); assert.notStrictEqual(await content(), frozen, 'scrolling the diagram carries the frozen point with it (it stays on the same object)');
    await page.keyboard.press('Shift+F8'); await page.mouse.move(600, 500); const unf = await content(); await page.mouse.move(850, 650); assert.notStrictEqual(await content(), unf, 'unfrozen: it follows the pointer again');
    await page.keyboard.press('F8'); await page.keyboard.press('Shift+F8'); assert.strictEqual(await page.evaluate(() => document.getElementById('zoomwin').hidden), true, 'closed again; Shift+F8 with it closed does nothing');
    await quit(app);
  });
};
