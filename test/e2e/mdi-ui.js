// Browser tests for the document tab strip, New / Open into documents, closing and the empty frame (stage 3 of the multi-document work). The Window group is in mdi-windows.js.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd } = require('../helpers');

const addTo = (page, n) => page.evaluate(n => { const e = { id: uid(), n, x: 80, y: 60, a: [] }; M.e.push(e); sel = e.id; commit(n); panel(); draw(); }, n);
const tabs = page => page.evaluate(() => [...document.querySelectorAll('#doctabs .dtab')].map(t => ({ text: t.querySelector('.dtl').textContent, on: t.classList.contains('on') })));
const labels = async page => (await tabs(page)).map(t => t.text);
const newDoc = async (page, name) => { await cmd(page, 'new'); await until(page, () => !!document.querySelector('#doctabs .dtab.on')); if (name) await addTo(page, name); };
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
// native questions: answers in order; what was asked is kept in the main process
const answers = (app, list) => app.evaluate(({ dialog }, a) => { global.__asked = []; global.__ans = a.slice(); dialog.showMessageBox = async (_w, o) => { global.__asked.push([o.message, o.buttons.join('/')]); return { response: global.__ans.length ? global.__ans.shift() : 1 }; }; }, list);
const asked = app => app.evaluate(() => global.__asked);
const entModel = n => ({ v: 2, target: 'postgres', views: [], e: [{ id: 'e1', n, x: 80, y: 60, a: [{ id: 'a1', n: n + ' Id', t: 'INTEGER', pk: true }] }], r: [] });

module.exports = test => {
  test('mdiui1: the tab strip names every document, marks unsaved ones, New opens a second document (and a third), the active tab stands out', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    assert.deepStrictEqual(await tabs(page), [{ text: 'Model1 - Logical Model View', on: true }], 'always there, one tab at the start');
    await addTo(page, 'A'); assert.deepStrictEqual(await labels(page), ['Model1 - Logical Model View *'], 'a dirty mark');
    await answers(app, []); await cmd(page, 'new'); await cmd(page, 'new'); // Home > New Model keeps the first document and adds one each time; nothing is asked
    assert.deepStrictEqual(await tabs(page), [{ text: 'Model1 - Logical Model View *', on: false }, { text: 'Model2 - Logical Model View', on: false }, { text: 'Model3 - Logical Model View', on: true }]);
    assert.deepStrictEqual(await asked(app), [], 'no Discard question: nothing is replaced');
    assert.deepStrictEqual(await page.evaluate(() => [docs.length, M.e.length]), [3, 0]);
    const st = await page.evaluate(() => { const on = document.querySelector('#doctabs .dtab.on'), off = document.querySelector('#doctabs .dtab:not(.on)'); return [getComputedStyle(on).fontWeight, getComputedStyle(off).fontWeight, on.getAttribute('aria-selected'), off.getAttribute('aria-selected')]; });
    assert.deepStrictEqual([+st[0] > +st[1], st[2], st[3]], [true, 'true', 'false'], 'the active tab is bolder');
    await page.click('#doctabs .dtab >> nth=0'); assert.deepStrictEqual(await page.evaluate(() => [M.e.map(e => e.n), docs.indexOf(curDoc)]), [['A'], 0], 'a click on a tab shows that document');
    await page.evaluate(() => { VIEW = 'physical'; syncBar(); }); assert.strictEqual((await labels(page))[0], 'Model1 - Physical Model View *', 'the level the document shows');
    await page.evaluate(() => { VIEW = 'logical'; syncBar(); });
    await cmd(page, 'undo'); assert.strictEqual((await labels(page))[0], 'Model1 - Logical Model View', 'clean again');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('mdiui2: Open of a file that is already open shows it; opening never asks to discard and keeps the unsaved document', async () => {
    const dir = tmp(), f = path.join(dir, 'one.erm'), g = path.join(dir, 'two.erm'); fs.writeFileSync(f, JSON.stringify(entModel('One'))); fs.writeFileSync(g, JSON.stringify(entModel('Two')));
    const { app, page } = await launch(tmp());
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [docs.length, docs.indexOf(curDoc)]), [1, 0], 'the untouched blank document is the one the file opens in');
    assert.deepStrictEqual(await labels(page), ['one.erm - Logical Model View']);
    await addTo(page, 'Extra'); await answers(app, []);
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [g] }); await app.evaluate(({ dialog }) => { const o = dialog.showOpenDialog; dialog.showOpenDialog = o; }); await cmd(page, 'open'); await until(page, () => docs.length === 2);
    assert.deepStrictEqual(await labels(page), ['one.erm - Logical Model View *', 'two.erm - Logical Model View'], 'the dirty document stays, the file is a second one');
    assert.deepStrictEqual(await asked(app), [], 'nothing asked');
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => docs.indexOf(curDoc) === 0);
    assert.deepStrictEqual(await page.evaluate(() => [docs.length, M.e.map(e => e.n).join()]), [2, 'One,Extra'], 'shown, not opened twice, the unsaved edit is still there');
    assert.deepStrictEqual(await asked(app), []);
    await quit(app);
  });

  test('mdiui3: Home > Close Model asks "Save changes to <name>?" with Yes / No / Cancel; Cancel keeps the document; No closes it; the last one leaves an empty frame', async () => {
    const { app, page } = await launch(tmp());
    await addTo(page, 'A'); await newDoc(page, 'B'); await answers(app, [2]); await cmd(page, 'closeModel'); await new Promise(r => setTimeout(r, 300));
    assert.deepStrictEqual(await asked(app), [['Save changes to Model2?', 'Yes/No/Cancel']]); assert.strictEqual(await page.evaluate(() => docs.length), 2, 'Cancel closes nothing');
    await answers(app, [1]); await cmd(page, 'closeModel'); await until(page, () => docs.length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [M.e.map(e => e.n).join(), docs.indexOf(curDoc)]), ['A', 0], 'the other document is the active one now');
    await answers(app, [1]); await cmd(page, 'closeModel'); await until(page, () => docs.length === 0);
    assert.deepStrictEqual(await asked(app), [['Save changes to Model1?', 'Yes/No/Cancel']]);
    // the empty frame: no tab strip, no model, the rest of the app still there
    assert.strictEqual(await page.locator('#doctabs').isVisible(), false); assert.strictEqual(await page.locator('#panes').isVisible(), false); assert.strictEqual(await page.locator('#emptyframe').isVisible(), true);
    await page.click('#rtabs [data-tab=home]');
    const off = await page.evaluate(() => Object.fromEntries(['new', 'open', 'save', 'saveAs', 'closeModel', 'print', 'exit'].map(c => [c, document.querySelector(`#bar [data-cmd=${c}]`).disabled])));
    assert.deepStrictEqual(off, { new: false, open: false, save: true, saveAs: true, closeModel: true, print: true, exit: false });
    assert.strictEqual(await page.evaluate(() => { CMDS.save(); return docs.length; }), 0, 'a command that needs a model does nothing'); assert.strictEqual(await page.title(), 'Archos DataLabs');
    await cmd(page, 'new'); await until(page, () => docs.length === 1); assert.strictEqual(await page.locator('#doctabs').isVisible(), true, 'New brings the strip back');
    assert.deepStrictEqual(await labels(page), ['Model3 - Logical Model View'], 'numbers count up for the session; a closed one is not given again'); await quit(app);
  });

  test('mdiui4: Close All asks per unsaved document in tab order; Cancel at any question closes nothing; No, No closes all; Home > Exit does the same', async () => {
    const { app, page } = await launch(tmp());
    await addTo(page, 'A'); await newDoc(page, 'B'); await newDoc(page); await page.click('#doctabs .dtab >> nth=1'); // A dirty, B dirty (active), C clean
    await answers(app, [1, 2]); await page.evaluate(() => CMDS.winCloseAll()); await new Promise(r => setTimeout(r, 400));
    assert.deepStrictEqual((await asked(app)).map(a => a[0]), ['Save changes to Model1?', 'Save changes to Model2?'], 'tab order, the active B second, the clean C not asked');
    assert.deepStrictEqual(await page.evaluate(() => [docs.length, docs.map(d => d === curDoc ? dirty : d.state.dirty)]), [3, [true, true, false]], 'Cancel on the second: nothing closed, nothing lost');
    await answers(app, [2]); await page.evaluate(() => CMDS.winCloseAll()); await new Promise(r => setTimeout(r, 300)); assert.strictEqual((await asked(app)).length, 1); assert.strictEqual(await page.evaluate(() => docs.length), 3, 'Cancel on the first');
    await answers(app, [1, 1]); await page.evaluate(() => CMDS.winCloseAll()); await until(page, () => docs.length === 0);
    assert.strictEqual(await page.locator('#emptyframe').isVisible(), true); await quit(app);
  });

  test('mdiui5: closing the window asks per unsaved document in tab order; Cancel keeps everything open; No, No quits; Yes saves that document', async () => {
    const dir = tmp(), f1 = path.join(dir, 'a.erm'); let { app, page } = await launch(tmp());
    await addTo(page, 'A'); await newDoc(page, 'B'); await newDoc(page); await page.click('#doctabs .dtab >> nth=1');
    await answers(app, [1, 2]); await page.evaluate(() => CMDS.exit()); await new Promise(r => setTimeout(r, 500));
    assert.deepStrictEqual((await asked(app)).map(a => a[0]), ['Save changes to Model1?', 'Save changes to Model2?']); assert.deepStrictEqual(await page.evaluate(() => docs.length), 3, 'the application stays, all three documents open');
    await answers(app, [0, 1]); await app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, f1);
    const closed = new Promise(res => app.on('close', res)); await page.evaluate(() => CMDS.exit()); await closed;
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(f1, 'utf8')).e.map(e => e.n), ['A'], 'Yes saved the first document, No dropped the second');
  });

  test('mdiui9: Ctrl+F6 and Ctrl+Tab go to the next window in use, with Shift the other way, like the Switch Windows order', async () => {
    const { app, page } = await launch(tmp());
    await addTo(page, 'A'); await newDoc(page, 'B'); await newDoc(page, 'C'); // used: C, B, A
    const at = () => page.evaluate(() => M.e[0].n);
    for (const [keys, want] of [['Control+F6', 'BAC'], ['Control+Shift+F6', 'ABC'], ['Control+Tab', 'BAC'], ['Control+Shift+Tab', 'ABC']]) {
      const got = []; for (let i = 0; i < 3; i++) { await page.keyboard.press(keys); got.push(await at()); } assert.strictEqual(got.join(''), want, keys); }
    await page.evaluate(() => { document.getElementById('doc').showModal(); }); const was = await at(); await page.keyboard.press('Control+F6'); assert.strictEqual(await at(), was, 'not while a dialog is open'); await page.evaluate(() => document.getElementById('doc').close());
    await quit(app);
  });

  test('mdiui6: a hostile file name stays text in the tab', async () => {
    const dir = tmp(), hostile = process.platform === 'win32' ? '&lt;img src=x onerror=window.__pwn=1&gt;' : '<img src=x onerror=window.__pwn=1>', f = path.join(dir, hostile + '.erm'); fs.writeFileSync(f, JSON.stringify(entModel('Hostile')));
    const { app, page } = await launch(tmp()); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 1);
    await newDoc(page); await new Promise(r => setTimeout(r, 200));
    assert.deepStrictEqual(await page.evaluate(h => [document.querySelectorAll('#doctabs img').length, window.__pwn || 0, document.querySelector('#doctabs .dtl').textContent.startsWith(h)], hostile.slice(0, 5)), [0, 0, true]); await quit(app);
  });
};
module.exports.helpers = { addTo, tabs, labels, newDoc, quit, answers, asked, entModel };
