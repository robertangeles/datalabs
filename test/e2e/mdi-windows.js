// Browser tests for the Window group: the document windows, Tile Horizontal / Vertical, Cascade, Window Control, Switch Windows (stage 4 of the multi-document work).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, openDrop } = require('../helpers');
const { addTo, labels, newDoc, quit, answers, asked, entModel } = require('./mdi-ui.js').helpers;
const rects = page => page.evaluate(() => { const a = document.getElementById('panes').getBoundingClientRect(); return [...document.querySelectorAll('#mdi .mdiw')].map(w => { const r = w.getBoundingClientRect(); return { id: w.dataset.doc, name: w.querySelector('.mdin').textContent, x: Math.round(r.left - a.left), y: Math.round(r.top - a.top), w: Math.round(r.width), h: Math.round(r.height), min: w.classList.contains('min'), on: w.classList.contains('on'), z: +w.style.zIndex }; }); });
const area = page => page.evaluate(() => { const a = document.getElementById('panes'); return { W: a.clientWidth, H: a.clientHeight }; });
const menuItems = async (page, drop) => { await openDrop(page, drop); const l = await page.evaluate(() => [...document.querySelectorAll('.menu .mi')].map(m => ({ text: m.querySelector('.ml').textContent, checked: m.getAttribute('aria-checked') === 'true' || m.querySelector('.mk').textContent === '✓', off: m.classList.contains('off') }))); return l; };
const pick = async (page, drop, text) => { await openDrop(page, drop); await page.locator('.menu .mi', { hasText: text }).first().click(); };
const near = (a, b, d = 2) => Math.abs(a - b) <= d;

module.exports = test => {
  test('mdiwin1: Switch Windows lists the documents numbered by recent use with a check on the active one; a dirty one has the asterisk', async () => {
    const { app, page } = await launch(tmp());
    assert.deepStrictEqual(await menuItems(page, 'windows'), [{ text: '1 Model1 - Logical Model View', checked: true, off: false }]); await page.keyboard.press('Escape');
    await addTo(page, 'A'); await newDoc(page); await newDoc(page, 'C'); // tab order 1, 2, 3; used: 3, 2, 1
    await page.keyboard.press('Escape'); assert.deepStrictEqual((await menuItems(page, 'windows')).map(i => [i.text, i.checked]), [['1 Model3 - Logical Model View *', true], ['2 Model2 - Logical Model View', false], ['3 Model1 - Logical Model View *', false]]);
    await page.locator('.menu .mi', { hasText: '3 Model1' }).click(); assert.deepStrictEqual(await page.evaluate(() => docs.indexOf(curDoc)), 0);
    assert.deepStrictEqual((await menuItems(page, 'windows')).map(i => [i.text, i.checked]), [['1 Model1 - Logical Model View *', true], ['2 Model3 - Logical Model View *', false], ['3 Model2 - Logical Model View', false]], 'the one used now is 1; the tabs keep their order');
    assert.deepStrictEqual(await labels(page), ['Model1 - Logical Model View *', 'Model2 - Logical Model View', 'Model3 - Logical Model View *']); await quit(app);
  });

  test('mdiwin2: Tile Horizontal / Vertical measure 2 equal rows or columns, 3 equal, 4 a 2 x 2 grid; Cascade steps 29 px; closing a window does not re-tile', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    await addTo(page, 'A'); await newDoc(page, 'B');
    assert.strictEqual(await page.locator('#mdi').isVisible(), false, 'maximised: no windows, no title bars'); assert.strictEqual(await page.locator('#mdi .mdit').count(), 0);
    await cmd(page, 'tileH'); const { W, H } = await area(page); let r = await rects(page); assert.strictEqual(r.length, 2);
    assert.ok(r.every(x => x.x === 0 && x.w === W && near(x.h, H / 2, 1)) && near(r[0].y + r[0].h, r[1].y, 0) || near(r[1].y + r[1].h, r[0].y, 0), 'two full-width rows of equal height: ' + JSON.stringify(r));
    assert.ok(await page.locator('#mdi .mdit').first().isVisible(), 'a restored window has a title bar');
    assert.deepStrictEqual((await rects(page)).map(x => x.name), ['Model1 - Logical Model View *', 'Model2 - Logical Model View *'], 'the title bar says what the tab says');
    await cmd(page, 'tileV'); r = await rects(page); assert.ok(r.every(x => x.y === 0 && x.h === H && near(x.w, W / 2, 1)) && (r[0].x === 0 ? r[1].x : r[0].x) === Math.round(W / 2), 'two full-height columns: ' + JSON.stringify(r));
    // what is shown: the active window's diagram is live in #cv, the other one is a drawing of its document
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#mdi .mdiw')].map(w => [w.classList.contains('on'), w.querySelectorAll('g[data-e]').length])), [[false, 1], [true, 1]]);
    await newDoc(page, 'C'); await cmd(page, 'tileH'); r = await rects(page); assert.ok(r.length === 3 && r.every(x => x.x === 0 && x.w === W && near(x.h, H / 3, 1)), 'three equal rows: ' + JSON.stringify(r));
    await cmd(page, 'tileV'); r = await rects(page); assert.ok(r.every(x => x.y === 0 && x.h === H && near(x.w, W / 3, 1)), 'three equal columns');
    await newDoc(page, 'D'); for (const c of ['tileH', 'tileV']) { await cmd(page, c); r = await rects(page); assert.strictEqual(r.length, 4);
      assert.deepStrictEqual([...new Set(r.map(x => x.x))].length + '/' + [...new Set(r.map(x => x.y))].length, '2/2', c + ': a 2 x 2 grid'); assert.ok(r.every(x => near(x.w, W / 2, 1) && near(x.h, H / 2, 1))); }
    // the one used last is the first cell
    r = await rects(page); const act = r.find(x => x.on); assert.deepStrictEqual([act.x, act.y], [0, 0], 'the active window takes the first cell');
    await cmd(page, 'cascade'); r = (await rects(page)).sort((a, b) => a.z - b.z); // back to front
    assert.ok(r.every(x => x.w === r[0].w && x.h === r[0].h), 'one size'); r.forEach((x, i) => { assert.deepStrictEqual([x.x, x.y], [29 * i, 29 * i], 'window ' + i + ' of the cascade'); }); assert.strictEqual(r[3].on, true, 'the active window is in front');
    await cmd(page, 'tileV'); const before = (await rects(page)).filter(x => !x.on); await answers(app, [1]); await page.click('#mdi .mdiw.on [data-wcls]'); await until(page, () => docs.length === 3);
    const after = await rects(page);
    assert.ok(after.every(x => { const b = before.find(y => y.id === x.id); return b && b.x === x.x && b.y === x.y && b.w === x.w && b.h === x.h; }), 'closing a window does not re-tile the rest');
    assert.strictEqual(await page.locator('#mdi .mdiw.on').count(), 1, 'another window became active');
    // a title bar: double-click maximises (the caption goes away)
    await page.locator('#mdi .mdiw.on .mdit').dblclick(); assert.strictEqual(await page.locator('#mdi').isVisible(), false); assert.strictEqual(await page.locator('#mdi .mdit').count(), 0); assert.strictEqual(await page.locator('#doctabs .dtab').count(), 3);
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('mdiwin3: Minimize makes a 160 px icon at the bottom left, the tab still activates it (it stays an icon); Restore, Restore All and Minimize All grey; Close is per window', async () => {
    const { app, page } = await launch(tmp());
    await addTo(page, 'A'); await newDoc(page, 'B'); await cmd(page, 'tileV'); const { W, H } = await area(page);
    const grey = async () => Object.fromEntries((await menuItems(page, 'winctl')).map(i => [i.text, i.off])); // (the menu is left open: Escape closes it)
    let g = await grey(); await page.keyboard.press('Escape'); assert.deepStrictEqual(g, { Minimize: false, Restore: false, Close: false, 'Minimize All': false, 'Restore All': true, 'Close All': false }, 'tiled, nothing minimised');
    await pick(page, 'winctl', 'Minimize'); let r = await rects(page); const m = r.filter(x => x.min); assert.strictEqual(m.length, 1); assert.deepStrictEqual([m[0].x, m[0].w], [0, 160]); assert.strictEqual(m[0].y + m[0].h, H, 'at the bottom left');
    assert.strictEqual(r.filter(x => x.on).length, 1); assert.strictEqual(r.find(x => x.on).min, false, 'the next window became active');
    g = await grey(); await page.keyboard.press('Escape'); assert.deepStrictEqual([g['Restore All'], g['Minimize All']], [false, false], 'one icon: nothing greyed');
    await pick(page, 'winctl', 'Minimize'); r = await rects(page); assert.ok(r.every(x => x.min), 'both are icons'); assert.deepStrictEqual(r.map(x => x.x).sort((a, b) => a - b), [0, 160]);
    g = await grey(); await page.keyboard.press('Escape'); assert.deepStrictEqual([g['Restore All'], g['Minimize All']], [false, true], 'all minimised: Minimize All is grey');
    // the tab of an icon: active, still an icon
    await page.click('#doctabs .dtab:not(.on)'); r = await rects(page); assert.deepStrictEqual([r.filter(x => x.on).length, r.every(x => x.min)], [1, true]);
    await pick(page, 'winctl', 'Restore All'); r = await rects(page); assert.ok(r.every(x => !x.min), 'Restore All'); assert.ok(r.every(x => x.y === 0 && x.h === H && near(x.w, W / 2, 1)), 'back in their tiles');
    g = await grey(); await page.keyboard.press('Escape'); assert.strictEqual(g['Restore All'], true);
    await page.locator('#mdi .mdiw.on [data-wmin]').click(); r = await rects(page); assert.strictEqual(r.filter(x => x.min).length, 1, 'the caption button minimises too');
    await page.locator('#mdi .mdiw.min [data-wrest]').click(); assert.strictEqual((await rects(page)).filter(x => x.min).length, 0, 'the icon restores');
    await pick(page, 'winctl', 'Minimize All'); await pick(page, 'winctl', 'Restore'); r = await rects(page); assert.strictEqual(r.filter(x => !x.min).length, 1, 'Restore brings back the active window only');
    await answers(app, [1, 1]); await pick(page, 'winctl', 'Close All'); await until(page, () => docs.length === 0); assert.strictEqual(await page.locator('#emptyframe').isVisible(), true, 'Close All (asked per unsaved document) leaves the empty frame');
    await quit(app);
  });

  test('mdiwin4: showing documents together leaks nothing; a click into another window only activates it; the clipboard is shared, explorer and undo are per document', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    await addTo(page, 'Alpha'); await addTo(page, 'AlphaB'); await page.evaluate(() => { V.s = 1.6; applyView(); sel = null; draw(); }); await newDoc(page, 'Beta');
    const snap = () => page.evaluate(() => JSON.stringify({ live: [M, sel, [...multi], V, hist.length, hi, dirty, cur, VIEW, curDg, active, paneLayout, mode, repo], z: document.getElementById('zoom').textContent, others: docs.filter(d => d !== curDoc).map(d => d.state && [d.state.M, d.state.sel, d.state.V, d.state.hist.length, d.state.dirty, d.state.VIEW]) }));
    const before = await snap(); await cmd(page, 'tileV'); await cmd(page, 'cascade'); await cmd(page, 'tileH'); await page.evaluate(() => { mdiRender({ fit: false }); });
    const after = JSON.parse(await snap()), b = JSON.parse(before); const noV = a => a.filter((_, i) => i !== 3); assert.deepStrictEqual(noV(after.live), noV(b.live), 'the active document is as it was (but for its zoom and pan: Tile fits it to its window)'); assert.deepStrictEqual(after.others[0].slice(0, 2).concat(after.others[0].slice(3)), b.others[0].slice(0, 2).concat(b.others[0].slice(3)), 'and the other document: model, selection, history, dirty flag, level');
    // a click into the other window's drawing: it becomes active, and that click selects nothing
    const other = page.locator('#mdi .mdiw:not(.on) g[data-e] .hd').first(); await other.click({ position: { x: 6, y: 6 }, force: true }); // (the drawing takes no pointer events: the window does)
    assert.deepStrictEqual(await page.evaluate(() => [docs.indexOf(curDoc), (ent(M, sel) || {}).n || null]), [0, null], 'activated, and that click selected nothing');
    // explorer and undo belong to the document
    await until(page, () => /Entities 2/.test(document.getElementById('explorer').textContent)); await page.click('#doctabs .dtab >> nth=1'); await until(page, () => /Entities 1/.test(document.getElementById('explorer').textContent)); await page.click('#doctabs .dtab >> nth=0'); // each document has its own explorer
    await page.evaluate(() => { sel = ent(M, M.e[0].id).id; CMDS.copy(); }); await page.click('#doctabs .dtab >> nth=1'); await page.evaluate(() => CMDS.paste());
    await until(page, () => M.e.length === 2); assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['Beta', 'Alpha'], 'the clipboard is shared between windows');
    await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => M.e.length), 1); await page.click('#doctabs .dtab >> nth=0'); assert.strictEqual(await page.evaluate(() => M.e.length), 2, 'undo in one did not reach the other');
    // each window shows its own diagram, edits show at once in the live one
    await page.evaluate(() => { const e = M.e[0]; e.n = 'Alpha2'; commit('x'); });
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#mdi .mdiw')].map(w => [...w.querySelectorAll('g[data-e] .t')].map(t => t.textContent).join())), ['Alpha2,AlphaB', 'Beta']);
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('mdiwin5: a hostile file name stays text in the tab, the title bar and the menu', async () => {
    const dir = tmp(), hostile = process.platform === 'win32' ? '&lt;img src=x onerror=window.__pwn=1&gt;' : '<img src=x onerror=window.__pwn=1>', f = path.join(dir, hostile + '.erm'); fs.writeFileSync(f, JSON.stringify(entModel('Hostile')));
    const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 1);
    await newDoc(page); await cmd(page, 'tileV'); await new Promise(r => setTimeout(r, 200));
    assert.deepStrictEqual(await page.evaluate(h => [document.querySelectorAll('#doctabs img, #mdi img, .menu img').length, window.__pwn || 0, document.querySelector('#doctabs .dtl').textContent.startsWith(h)], hostile.slice(0, 5)), [0, 0, true]);
    await menuItems(page, 'windows'); assert.strictEqual(await page.evaluate(() => document.querySelectorAll('.menu img').length), 0); await quit(app);
  });

  test('mdiwin6: with no document open the Window group is off except Switch Windows', async () => {
    const { app, page } = await launch(tmp()); await answers(app, [1]); await page.evaluate(() => CMDS.closeModel()); await until(page, () => docs.length === 0);
    await page.click('#rtabs [data-tab=arrange]');
    assert.deepStrictEqual(await page.evaluate(() => ['tileV', 'tileH', 'cascade'].map(c => document.querySelector(`#bar [data-cmd=${c}]`).disabled)), [true, true, true]);
    assert.deepStrictEqual(await page.evaluate(() => ['winctl', 'windows'].map(c => document.querySelector(`#bar [data-drop=${c}]`).disabled)), [true, false], 'Window Control is off, Switch Windows stays on');
    assert.deepStrictEqual((await menuItems(page, 'windows')).map(i => [i.text, i.off]), [['No document is open', true]], 'there is no Welcome Page to list'); await page.keyboard.press('Escape'); await quit(app);
  });
};
