// Browser tests for several documents in one window (docstate.js, app.js "documents", main.js recovery files and document registry). No menu opens a second document yet:
// the tests call openDoc() / activate() the way the later tab bar will.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { execFileSync } = require('child_process');
const { launch, stub, tmp, until, cmd, titleOf } = require('../helpers');

const addTo = (page, n) => page.evaluate(n => { const e = { id: uid(), n, x: 80, y: 60, a: [] }; M.e.push(e); sel = e.id; commit(n); panel(); draw(); }, n);
const look = page => page.evaluate(() => ({ docs: docs.length, names: M.e.map(e => e.n), sel: sel ? (ent(M, sel) || {}).n || null : null, dirty, zoom: V.s, view: VIEW, hi, hist: hist.length, title: document.title }));
const recFiles = ud => fs.readdirSync(ud).filter(f => /^recovery(-.*)?\.json$/.test(f)).sort();
const quit = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const entModel = n => ({ v: 2, target: 'postgres', views: [], e: [{ id: 'e1', n, x: 80, y: 60, a: [{ id: 'a1', n: n + ' Id', t: 'INTEGER', pk: true }] }], r: [] });

module.exports = test => {
  test('mdi1: two more documents; an edit stays in its document, undo is per document, switching back restores selection, view and dirty flag', async () => {
    const { app, page } = await launch(tmp()), errs = []; page.on('pageerror', e => errs.push(String(e)));
    await addTo(page, 'Alpha'); await page.evaluate(() => { V.s = 1.7; applyView(); VIEW = 'physical'; syncBar(); });
    const a0 = await look(page); assert.deepStrictEqual([a0.names, a0.sel, a0.dirty, a0.zoom, a0.view], [['Alpha'], 'Alpha', true, 1.7, 'physical']);
    await page.evaluate(() => { openDoc(blank(), null); });
    const b0 = await look(page); assert.deepStrictEqual([b0.docs, b0.names, b0.sel, b0.dirty, b0.zoom, b0.view, b0.title], [2, [], null, false, 1, 'logical', 'Untitled – Archos DataLabs'], 'a new document starts empty and clean');
    await addTo(page, 'Beta'); assert.ok((await titleOf(page)).includes('*'));
    await page.evaluate(() => { openDoc(blank(), null); });
    assert.deepStrictEqual((await look(page)).names, [], 'the third document is untouched by the edit in the second');
    // back to the first: exactly as it was left
    assert.ok(await page.evaluate(() => activate(docs[0]))); assert.deepStrictEqual({ ...(await look(page)), docs: 1 }, a0, 'selection, zoom, level, dirty flag, history and title are back');
    assert.deepStrictEqual(await page.evaluate(() => [document.querySelectorAll('#cv [data-e]').length, document.getElementById('zoom').textContent]), [1, '170%'], 'the diagram shows the first document');
    assert.ok(await page.evaluate(() => activate(docs[1]))); const b1 = await look(page); assert.deepStrictEqual([b1.names, b1.sel, b1.dirty, b1.hist], [['Beta'], 'Beta', true, 2]);
    // undo in the second does not touch the first, and the other way round
    await cmd(page, 'undo'); assert.deepStrictEqual([(await look(page)).names, (await look(page)).dirty], [[], false], 'undo took Beta away and the second document is clean again');
    assert.ok(await page.evaluate(() => activate(docs[0]))); assert.deepStrictEqual((await look(page)).names, ['Alpha'], 'the first still has Alpha');
    await cmd(page, 'undo'); assert.deepStrictEqual((await look(page)).names, []);
    assert.ok(await page.evaluate(() => activate(docs[1]))); await cmd(page, 'redo'); assert.deepStrictEqual((await look(page)).names, ['Beta'], 'redo works in the second');
    assert.ok(await page.evaluate(() => activate(docs[0]))); assert.deepStrictEqual((await look(page)).names, [], 'and did not reach the first');
    assert.strictEqual(await page.evaluate(() => new Set(docs.map(d => d.id)).size), 3, 'one id each');
    assert.deepStrictEqual(errs, []); await quit(app);
  });

  test('mdi2: a document does not change while a dialog is open or a command is running', async () => {
    const { app, page } = await launch(tmp());
    await page.evaluate(() => { openDoc(blank(), null); }); assert.strictEqual(await page.evaluate(() => docs.indexOf(curDoc)), 1);
    await page.evaluate(() => document.getElementById('doc').showModal());
    assert.strictEqual(await page.evaluate(() => activate(docs[0])), false, 'refused with a dialog open'); assert.strictEqual(await page.evaluate(() => openDoc(blank(), null)), null, 'a new document too');
    assert.deepStrictEqual(await page.evaluate(() => [docs.indexOf(curDoc), docs.length]), [1, 2]); assert.ok(/dialog/.test(await page.evaluate(() => document.getElementById('toast').textContent)));
    await page.evaluate(() => document.getElementById('doc').close());
    await page.evaluate(() => { window.__run = tracked(() => new Promise(r => { window.__gate = r; }))(); });
    assert.strictEqual(await page.evaluate(() => activate(docs[0])), false, 'refused while a command is in flight'); assert.strictEqual(await page.evaluate(() => docs.indexOf(curDoc)), 1);
    assert.ok(await page.evaluate(() => docs.length === 2 && !!openDoc(blank(), null) && docs.length === 3), 'the command itself may open its document');
    await page.evaluate(async () => { window.__gate(); await window.__run; });
    assert.ok(await page.evaluate(() => activate(docs[0])), 'allowed again once it finished');
    await quit(app);
  });

  test('mdi3: unsaved work is recovered per document; a document that becomes clean drops its file', async () => {
    const ud = tmp(); let { app, page } = await launch(ud);
    await addTo(page, 'Alpha'); await page.evaluate(() => { openDoc(blank(), null); }); await addTo(page, 'Beta'); await page.evaluate(() => { openDoc(blank(), null); }); await addTo(page, 'Gamma');
    await new Promise(r => setTimeout(r, 2200));
    const files = recFiles(ud); assert.strictEqual(files.length, 3, 'one file per dirty document: ' + files); assert.ok(files.every(f => /^recovery-[\w-]+\.json$/.test(f)));
    await cmd(page, 'undo'); await until(page, () => true); await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(recFiles(ud).length, 2, 'the document undone back to clean has no recovery file');
    assert.ok(await page.evaluate(() => activate(docs[0]))); await new Promise(r => setTimeout(r, 2200)); // the one left active: written again, not lost
    const kept = recFiles(ud); assert.strictEqual(kept.length, 2);
    app.process().kill('SIGKILL'); await new Promise(r => setTimeout(r, 500));
    ({ app, page } = await launch(ud, { msgbox: [0] })); // 0 = Restore (asked once for all)
    await until(page, () => docs.length === 2);
    const seen = await page.evaluate(() => docs.map(d => [d === curDoc ? M.e.map(e => e.n) : d.state.M.e.map(e => e.n), d === curDoc ? dirty : d.state.dirty]));
    assert.deepStrictEqual(seen.map(s => s[0].join()).sort(), ['Alpha', 'Beta']); assert.ok(seen.every(s => s[1]), 'restored work is still unsaved');
    await new Promise(r => setTimeout(r, 2200)); assert.deepStrictEqual(recFiles(ud), kept, 'each document keeps its file name');
    await quit(app); assert.deepStrictEqual(recFiles(ud), [], 'Discard on closing clears every recovery file');
  });

  test('mdi4: the recovery.json of an earlier version restores as one document', async () => {
    const ud = tmp(); fs.writeFileSync(path.join(ud, 'recovery.json'), JSON.stringify({ path: null, model: entModel('Legacy') }));
    const { app, page } = await launch(ud, { msgbox: [0] });
    await until(page, () => M.e.length === 1); assert.deepStrictEqual(await page.evaluate(() => [docs.length, M.e[0].n, dirty]), [1, 'Legacy', true]);
    assert.ok(!fs.existsSync(path.join(ud, 'recovery.json')), 'the old file is gone'); assert.strictEqual(recFiles(ud).length, 1, 'it is recovery-<id>.json now: ' + recFiles(ud));
    await quit(app);
    // Discard removes it too
    fs.writeFileSync(path.join(ud, 'recovery.json'), JSON.stringify({ path: null, model: entModel('Legacy') }));
    const g = await launch(ud, { msgbox: [1] }); assert.deepStrictEqual(recFiles(ud), [], 'Discard removes the old file as well'); assert.strictEqual(await g.page.evaluate(() => M.e.length), 0); await quit(g.app);
  });

  test('mdi5: closing asks while ANY document has unsaved work; Save saves each of them', async () => {
    const dir = tmp(), f1 = path.join(dir, 'one.erm'), f2 = path.join(dir, 'two.erm');
    { const { app, page } = await launch(tmp()); await addTo(page, 'Alpha'); await page.evaluate(() => { openDoc(blank(), null); });
      assert.ok(await page.evaluate(() => !dirty), 'the active document is clean; the first one, in the background, is not');
      await stub(app, 'showMessageBox', { response: 2 }); await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await new Promise(r => setTimeout(r, 500));
      assert.strictEqual(await page.evaluate(() => docs.length), 2, 'Cancel keeps the window open'); await quit(app); }
    const { app, page } = await launch(tmp());
    await addTo(page, 'Alpha'); await page.evaluate(() => { openDoc(blank(), null); }); await addTo(page, 'Beta');
    await app.evaluate(({ dialog }, files) => { let i = 0; dialog.showSaveDialog = async () => ({ canceled: false, filePath: files[i++] }); }, [f1, f2]);
    await stub(app, 'showMessageBox', { response: 0 }); const closed = new Promise(res => app.on('close', res));
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); await closed;
    assert.deepStrictEqual([f1, f2].map(f => JSON.parse(fs.readFileSync(f, 'utf8')).e.map(e => e.n).join()).sort(), ['Alpha', 'Beta'], 'both documents were saved');
  });

  test('mdi6: opening a file or project that is already open shows that document', async () => {
    const dir = tmp(), f = path.join(dir, 'm.erm'), link = path.join(dir, 'link.erm'); fs.writeFileSync(f, JSON.stringify(entModel('Shared'))); fs.symlinkSync(f, link);
    const { app, page } = await launch(tmp());
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await cmd(page, 'open'); await until(page, () => M.e.length === 1);
    await page.evaluate(() => { openDoc(blank(), null); }); await addTo(page, 'Other'); await cmd(page, 'undo'); // (clean, so Open does not ask)
    for (const p of [f, link]) { // the same file by its own name and through a link
      await stub(app, 'showOpenDialog', { canceled: false, filePaths: [p] }); await cmd(page, 'open'); await until(page, () => curDoc === docs[0]);
      assert.deepStrictEqual(await page.evaluate(() => [docs.length, M.e.map(e => e.n).join(), docs[1].state.M.e.length]), [2, 'Shared', 0], 'shown, nothing opened, the other document as it was');
      assert.ok(await page.evaluate(() => activate(docs[1])));
    }
    // a project: the folder is the identity
    const gitm = require('../../git.js'), REPO = require('../../repo.js'), pdir = path.join(tmp(), 'proj'); fs.mkdirSync(pdir);
    await gitm.init(pdir); await gitm.commit(pdir, REPO.toFiles(entModel('Proj')), 'Create project', { name: 'T', email: 't@example.com' });
    fs.writeFileSync(path.join(pdir, 'proj.adlproj'), JSON.stringify({ kind: 'project', format: 1 }));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(pdir, 'proj.adlproj')] }); await page.keyboard.press('Control+o'); await until(page, () => !!repo); // (into the clean second document)
    const dirOf = () => page.evaluate(async () => (await api.repoInfo()).dir);
    assert.ok(await dirOf(), 'the project is the repository now'); await page.evaluate(() => { openDoc(blank(), null); }); assert.strictEqual(await dirOf(), null, 'a document without a project has no repository');
    await page.keyboard.press('Control+o'); await until(page, () => !!repo);
    assert.deepStrictEqual(await page.evaluate(() => [docs.length, docs.indexOf(curDoc)]), [3, 1], 'the project document is shown, not opened twice'); assert.ok(await dirOf(), 'and its repository is the active one again');
    assert.ok(await page.evaluate(() => activate(docs[2]))); assert.strictEqual(await dirOf(), null); assert.ok(await page.evaluate(() => activate(docs[1]))); assert.ok(await dirOf());
    await quit(app);
  });
};
