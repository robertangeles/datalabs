// Browser tests for Home > New Model, the Create a New Model dialog, and the main process's bounded wait for a page that does not answer the close request.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until } = require('../helpers');

const addTo = (page, n) => page.evaluate(n => { const e = { id: uid(), n, x: 80, y: 60, a: [] }; M.e.push(e); sel = e.id; commit(n); panel(); draw(); }, n);
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const askNew = async page => { await page.click('#rtabs [data-tab=home]'); await page.click('#bar .rp.on [data-cmd=new]'); await until(page, () => document.getElementById('nm').open); };
const docCount = page => page.evaluate(() => docs.length);
const answers = (app, list) => app.evaluate(({ dialog }, a) => { global.__asked = []; global.__ans = a.slice(); dialog.showMessageBox = async (_w, o) => { global.__asked.push([o.message, o.buttons.join('/')]); return { response: global.__ans.length ? global.__ans.shift() : 1 }; }; }, list);
const asked = app => app.evaluate(() => global.__asked);

module.exports = test => {
  test('newmodel1: Home > New Model shows Create a New Model with its choices; OK on Draw adds a second document and keeps the first', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    await addTo(page, 'A'); await askNew(page);
    assert.strictEqual(await page.locator('#nm h3').textContent(), 'Create a New Model');
    assert.deepStrictEqual(await page.locator('#nm .nm-choices label').allTextContents().then(t => t.map(x => x.replace(/\s+/g, ' ').trim())), ['Draw a new data model RelationalDimensional', 'Reverse-engineer an existing database', 'Import Model From ERX FileExternal MetadataSQL FileJSON File', 'Generate Using AI']);
    assert.deepStrictEqual(await page.locator('#nm .nm-btns button').allTextContents(), ['OK', 'Cancel', 'Help']);
    assert.strictEqual(await page.locator('#nm input[name=nm-k]:checked').getAttribute('value'), 'draw', 'Draw a new data model is chosen first');
    assert.deepStrictEqual(await page.evaluate(() => [$('nm-draw').disabled, $('nm-imp').disabled, $('nm-draw').value]), [false, true, 'relational'], 'only the chosen row\'s combo is live');
    await page.click('#nm-ok'); await until(page, () => docs.length === 2 && !document.getElementById('nm').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.e.length, docs[0].state.M.e.map(e => e.n).join()]), [0, 'A'], 'a blank second document; the first keeps its content');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('newmodel2: the OK label follows the choice; what is not built is disabled with its reason', async () => {
    const { app, page } = await launch(tmp()); await askNew(page);
    const ok = () => page.locator('#nm-ok').textContent();
    await page.check('#nm input[value=imp]'); assert.strictEqual(await ok(), 'Import ...'); assert.deepStrictEqual(await page.evaluate(() => [$('nm-draw').disabled, $('nm-imp').disabled]), [true, false]);
    await page.check('#nm input[value=re]'); assert.strictEqual(await ok(), 'Login ...'); assert.deepStrictEqual(await page.evaluate(() => [$('nm-draw').disabled, $('nm-imp').disabled]), [true, true]);
    await page.check('#nm input[value=draw]'); assert.strictEqual(await ok(), 'OK');
    const off = await page.evaluate(() => [...document.querySelectorAll('#nm [disabled]')].filter(e => e.tagName !== 'SELECT').map(e => [e.textContent.trim() || e.closest('label').textContent.trim(), e.title]));
    assert.deepStrictEqual(off.map(x => x[0]), ['Dimensional', 'ERX File', 'External Metadata', 'Generate Using AI']);
    assert.ok(off.every(x => /^Not available: /.test(x[1]) && x[1].length > 30), 'every disabled choice says why: ' + JSON.stringify(off));
    assert.strictEqual(await page.evaluate(() => $('nm-imp').value), 'sql', 'the first choice that is built');
    assert.strictEqual(await page.locator('#nm input[value=ai]').isDisabled(), true); assert.strictEqual(await page.locator('#nm .nm-why li').count(), 3, 'the reasons are also written in the dialog');
    await page.click('#nm-cancel'); await quit(app);
  });

  test('newmodel3: Cancel and Escape add nothing; Help opens the Help Centre', async () => {
    const { app, page } = await launch(tmp());
    await askNew(page); await page.click('#nm-cancel'); assert.deepStrictEqual(await page.evaluate(() => [docs.length, document.getElementById('nm').open]), [1, false]);
    await askNew(page); await page.keyboard.press('Escape'); assert.deepStrictEqual(await page.evaluate(() => [docs.length, document.getElementById('nm').open]), [1, false]);
    await askNew(page); await page.click('#nm-help'); assert.strictEqual(await page.evaluate(() => [!document.getElementById('help').hidden, hcId].join()), 'true,first-model', 'Draw: the first-model guide');
    await page.evaluate(() => { document.getElementById('help').hidden = true; }); await page.check('#nm input[value=imp]'); await page.click('#nm-help');
    assert.strictEqual(await page.evaluate(() => [!document.getElementById('help').hidden, hcId].join()), 'true,import', 'an import or reverse engineering: the guide about them');
    assert.strictEqual(await page.evaluate(() => document.getElementById('nm').open), true, 'Help leaves the dialog open'); assert.strictEqual(await docCount(page), 1);
    await page.click('#nm-cancel'); await quit(app);
  });

  test('newmodel4: Reverse-engineer, SQL File and JSON File lead to the existing flows and open a new document (nothing is added by choosing alone)', async () => {
    const { app, page } = await launch(tmp()); await addTo(page, 'A');
    await askNew(page); await page.check('#nm input[value=re]'); await page.click('#nm-ok');
    await until(page, () => document.getElementById('imp').open && !document.getElementById('nm').open); assert.strictEqual(await docCount(page), 1); await page.click('#imp-cancel');
    await askNew(page); await page.check('#nm input[value=imp]'); await page.selectOption('#nm-imp', 'sql'); await page.click('#nm-ok');
    await until(page, () => document.getElementById('isql').open); assert.strictEqual(await docCount(page), 1); await page.click('#isql-cancel');
    const file = path.join(tmp(), 'model.json'); fs.writeFileSync(file, JSON.stringify(require('../fixtures').modelJson()));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
    await askNew(page); await page.check('#nm input[value=imp]'); await page.selectOption('#nm-imp', 'json'); await page.click('#nm-ok');
    await until(page, () => document.getElementById('info').open); assert.deepStrictEqual(await page.evaluate(() => [docs.length, docs[0].state.M.e.map(e => e.n).join(), M.e.length > 0]), [2, 'A', true], 'the JSON model is a new document; the first stays');
    await quit(app);
  });

  test('newmodel5: Ctrl+Shift+N opens the dialog; from an empty frame OK on Draw brings a document back', async () => {
    const { app, page } = await launch(tmp());
    await page.keyboard.press('Control+Shift+N'); await until(page, () => document.getElementById('nm').open); await page.click('#nm-cancel'); assert.strictEqual(await docCount(page), 1);
    await page.evaluate(() => closeDocs(docs.slice())); await until(page, () => docs.length === 0);
    await page.keyboard.press('Control+Shift+N'); await until(page, () => document.getElementById('nm').open); assert.strictEqual(await docCount(page), 0, 'the empty frame stays empty until OK');
    await page.click('#nm-ok'); await until(page, () => docs.length === 1 && !document.getElementById('nm').open);
    assert.strictEqual(await page.locator('#doctabs').isVisible(), true); await quit(app);
  });

  test('closewait1: a page that never answers the close request cannot keep the window open: after the bounded wait the main process asks once; Cancel keeps the window, the other answer closes it', async () => {
    const { app, page } = await launch(tmp(), { env: { ER_CLOSE_WAIT_MS: '1500' } });
    await addTo(page, 'A'); await until(page, () => dirty); await new Promise(r => setTimeout(r, 300)); // the main process has been told the document is dirty
    await answers(app, [1, 0]); // Cancel, then Close without saving
    page.evaluate(() => { for (;;); }).catch(() => null); await new Promise(r => setTimeout(r, 500)); // the page is now stuck
    const gone = new Promise(res => app.on('close', res));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    const t0 = Date.now(); while (!(await asked(app)).length && Date.now() - t0 < 6000) await new Promise(r => setTimeout(r, 100));
    assert.deepStrictEqual(await asked(app), [['Save changes before closing?', 'Close without saving/Cancel']], 'asked once, with the old single question');
    assert.ok(Date.now() - t0 >= 1000, 'not before the wait is over');
    await new Promise(r => setTimeout(r, 400)); assert.strictEqual(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), 1, 'Cancel keeps the window');
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); // a second try: waits and asks again (Cancel released the lock), and this answer closes the stuck window
    await gone;
  });

  test('closewait2: the wait measures the page\'s silence only: a user still answering the page\'s own Save question after 4 s (wait 1.5 s) gets no second question', async () => {
    const { app, page } = await launch(tmp(), { env: { ER_CLOSE_WAIT_MS: '1500' } });
    await addTo(page, 'A'); await until(page, () => dirty); await new Promise(r => setTimeout(r, 300));
    await app.evaluate(({ dialog }) => { global.__asked = []; dialog.showMessageBox = async (_w, o) => { global.__asked.push([o.message, o.buttons.join('/')]); await new Promise(r => setTimeout(r, 4000)); return { response: 1 }; }; }); // No, after 4 s
    const gone = new Promise(res => app.on('close', res));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await new Promise(r => setTimeout(r, 3500)); assert.deepStrictEqual(await asked(app), [['Save changes to Model1?', 'Yes/No/Cancel']], 'only the page\'s own question, still open after more than twice the wait');
    await gone; // the answer arrives and the page closes the window
  });

  test('closewait3: the wait ends with the window closing, no question, when nothing is unsaved any more by then', async () => {
    const { app, page } = await launch(tmp(), { env: { ER_CLOSE_WAIT_MS: '1500' } });
    await addTo(page, 'A'); await until(page, () => dirty); await new Promise(r => setTimeout(r, 300));
    await answers(app, []); const gone = new Promise(res => app.on('close', res));
    // a stuck page that reports the document clean (the IPC is sent at once even though the page keeps spinning) while the close request waits unanswered
    page.evaluate(() => { const t0 = Date.now(); while (Date.now() - t0 < 1200); api.setDirty({ id: curDoc.id, dirty: false, path: null, dir: null }); while (Date.now() - t0 < 6000); }).catch(() => null);
    await new Promise(r => setTimeout(r, 300)); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
    await gone; // closed by the main process after the silence, without asking
  });
};
