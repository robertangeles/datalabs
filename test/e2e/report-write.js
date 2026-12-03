// main.js report:write (Generate Reports, Compare scripts, logs) gets the sql:write / rdf:write policy: the default Reports folder, a folder chosen in the folder dialog, or a typed folder the person approves in a native
// question the page cannot answer. A file that was not chosen is never replaced ('wx'), links are never followed, and a file the page just wrote is only opened after a native question and never when it could run.
// Reproduces the security review's M2 (poc_ipc.js 1a-1d, poc_nav.js 1c).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');

const ask = (app, response) => app.evaluate(({ dialog }, r) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push([o.message, o.detail]); return { response: r }; }; }, response);
const asked = app => app.evaluate(() => globalThis.__asked);

module.exports = test => {
  test('reportwrite1: the page cannot write report files anywhere but the default folder, a chosen folder or a typed folder the person approves; nothing is replaced or followed unless chosen', async () => {
    const { app, page } = await launch(tmp()), out = tmp();
    const write = (dir, files, extra = {}) => page.evaluate(([d, f, x]) => window.api.reportWrite({ dir: d, files: f, ...x }), [dir, files, extra]);
    const one = (name, text = 'new') => [{ path: name, text }];
    // a typed folder: the question names it; Cancel writes nothing (not even the folder)
    const typed = path.join(out, 'typed'); await ask(app, 1);
    assert.deepStrictEqual(await write(typed, one('a.htm')), { canceled: true }); assert.strictEqual((await asked(app)).length, 1); assert.ok(String((await asked(app))[0][1]).includes(typed), 'the question names the folder');
    assert.ok(!fs.existsSync(typed), 'nothing was written');
    // the poc: an existing file elsewhere, overwrite:true, no question at all, is not replaced when the person says Cancel
    const victim = tmp(); fs.writeFileSync(path.join(victim, 'authorized_keys'), 'ORIGINAL');
    assert.deepStrictEqual(await write(victim, one('authorized_keys', 'ATTACKER'), { overwrite: true }), { canceled: true }); assert.strictEqual(fs.readFileSync(path.join(victim, 'authorized_keys'), 'utf8'), 'ORIGINAL');
    // approved: written once; an existing file is never replaced even with overwrite:true
    await ask(app, 0); const okr = await write(typed, one('a.htm')); assert.ok(!okr.error && okr.count === 1, JSON.stringify(okr)); assert.strictEqual(fs.readFileSync(path.join(typed, 'a.htm'), 'utf8'), 'new');
    assert.ok((await write(typed, one('a.htm', 'other'), { overwrite: true })).error, 'a file that was not chosen is not replaced'); assert.strictEqual(fs.readFileSync(path.join(typed, 'a.htm'), 'utf8'), 'new');
    assert.ok((await write(victim, one('authorized_keys', 'ATTACKER'), { overwrite: true })).error); assert.strictEqual(fs.readFileSync(path.join(victim, 'authorized_keys'), 'utf8'), 'ORIGINAL', 'even when approved');
    // names that could run or start something are refused (a report never has one), and so are traversal and odd names
    await ask(app, 0);
    for (const n of ['x.bat', 'x.cmd', 'x.exe', 'x.com', 'x.ps1', 'x.sh', 'evil.desktop', 'x.lnk', 'x.jar', 'x.msi', 'x.scr', 'x.vbs', 'X.BAT']) assert.ok((await write(path.join(out, 'exe'), one(n))).error, n);
    for (const n of ['../x.htm', 'a/b/c.htm', '.hidden', 'a b.htm']) assert.ok((await write(path.join(out, 'odd'), one(n))).error, n);
    assert.ok(!fs.existsSync(path.join(out, 'exe')) && !fs.existsSync(path.join(out, 'odd')), 'nothing created');
    // the default folder needs no question, and an existing file there is not replaced either
    const { dir: def } = await page.evaluate(() => window.api.reportDir()); await ask(app, 1);
    try {
      const d1 = await write(path.join(def, 'reportwrite1-test'), one('i.htm')); assert.ok(!d1.error && !d1.canceled, JSON.stringify(d1)); assert.deepStrictEqual(await asked(app), [], 'the default folder needs no question');
      assert.ok((await write(path.join(def, 'reportwrite1-test'), one('i.htm', 'again'), { overwrite: true })).error, 'not replaced'); assert.strictEqual(fs.readFileSync(path.join(def, 'reportwrite1-test', 'i.htm'), 'utf8'), 'new');
    } finally { fs.rmSync(path.join(def, 'reportwrite1-test'), { recursive: true, force: true }); try { fs.rmdirSync(def); fs.rmdirSync(path.dirname(def)); } catch { /* not empty or not ours */ } }
    // a folder chosen in the folder dialog: files are written as chosen and replaced (the wizard asked), but links are not followed
    const chosen = tmp(), secret = path.join(tmp(), 'secret.txt'); fs.writeFileSync(secret, 'precious'); fs.writeFileSync(path.join(chosen, 'old.htm'), 'old'); await ask(app, 1);
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [chosen] }); assert.deepStrictEqual(await page.evaluate(() => window.api.reportPickDir()), { dir: chosen });
    const pr = await write(chosen, [...one('old.htm'), { path: 'Images/p.png', b64: 'AAAA' }], { overwrite: true }); assert.ok(!pr.error && !pr.canceled, JSON.stringify(pr)); assert.strictEqual(fs.readFileSync(path.join(chosen, 'old.htm'), 'utf8'), 'new'); assert.deepStrictEqual(await asked(app), [], 'a chosen folder needs no question');
    fs.symlinkSync(secret, path.join(chosen, 'link.htm')); assert.ok((await write(chosen, one('link.htm', 'pwned'), { overwrite: true })).error, 'a link is not written through'); assert.strictEqual(fs.readFileSync(secret, 'utf8'), 'precious');
    const real = tmp(); fs.symlinkSync(real, path.join(chosen, 'Content')); assert.ok((await write(chosen, one('Content/x.htm'), { overwrite: true })).error, 'a linked sub folder is not written through'); assert.ok(!fs.existsSync(path.join(real, 'x.htm')));
    // a chosen folder that was swapped for a link afterwards is refused
    const swap = path.join(tmp(), 'swap'); fs.mkdirSync(swap); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [swap] }); await page.evaluate(() => window.api.reportPickDir()); fs.rmdirSync(swap); fs.symlinkSync(real, swap);
    assert.ok((await write(swap, one('s.htm'), { overwrite: true })).error); assert.ok(!fs.existsSync(path.join(real, 's.htm')), 'not written through the swapped link');
    // a typed folder whose parent is a link is refused even when approved
    await ask(app, 0); const lk = path.join(tmp(), 'lk'); fs.symlinkSync(real, lk); assert.ok((await write(path.join(lk, 'sub'), one('l.htm'))).error); assert.ok(!fs.existsSync(path.join(real, 'sub')), 'not created through the link');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('reportwrite2: a file the page just wrote is opened only after a native question, only if it was written in this call, and never when it could run', async () => {
    const { app, page } = await launch(tmp()), out = tmp();
    await app.evaluate(({ shell }) => { globalThis.__opened = []; globalThis.__shown = []; shell.openPath = async p => { globalThis.__opened.push(p); return ''; }; shell.showItemInFolder = p => { globalThis.__shown.push(p); }; });
    const write = (dir, files, extra = {}) => page.evaluate(([d, f, x]) => window.api.reportWrite({ dir: d, files: f, ...x }), [dir, files, extra]);
    const opened = () => app.evaluate(() => globalThis.__opened);
    const d1 = path.join(out, 'one'); await ask(app, 0); // approves the folder, then the opening
    const r = await write(d1, [{ path: 'index.htm', text: 'x' }], { open: 'index.htm' }); assert.ok(!r.error, JSON.stringify(r));
    assert.deepStrictEqual(await opened(), [path.join(d1, 'index.htm')]); assert.ok((await asked(app)).some(q => /open/i.test(q[0])), 'a native question came before opening: ' + JSON.stringify(await asked(app)));
    assert.ok(!(await write(d1, [{ path: 'index.htm', text: 'x' }], { open: 'index.htm', overwrite: true })).error, 'the very same bytes again (view the saved report) is not a replacement'); assert.strictEqual((await opened()).length, 2);
    // Cancel on the opening question: written, not opened
    await app.evaluate(() => { globalThis.__opened = []; }); const d2 = path.join(out, 'two');
    await app.evaluate(({ dialog }) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push([o.message, o.detail]); return { response: /open/i.test(o.message) ? 1 : 0 }; }; });
    assert.ok(!(await write(d2, [{ path: 'index.htm', text: 'x' }], { open: 'index.htm' })).error); assert.ok(fs.existsSync(path.join(d2, 'index.htm'))); assert.deepStrictEqual(await opened(), [], 'declined: not opened');
    // a name that was not written in this call is never opened (the poc opened /usr/bin/xterm this way), whatever the answer
    await ask(app, 0); const d3 = path.join(out, 'three'); fs.mkdirSync(d3); fs.writeFileSync(path.join(d3, 'tool'), '#!/bin/sh\n', { mode: 0o755 });
    await write(d3, [{ path: 'a.txt', text: '' }], { open: 'tool' }); await write('/usr/bin', [{ path: 'a.txt', text: '' }], { open: 'xterm' }); await write(d3, [{ path: 'b.txt', text: '' }], { open: 'a.txt' });
    assert.deepStrictEqual(await opened(), [], 'only a file written by the same call, and only after the question'); try { fs.unlinkSync('/usr/bin/a.txt'); } catch { /* not writable: good */ }
    // the poc: x.bat written and opened
    const d4 = path.join(out, 'four'); await ask(app, 0); const b = await write(d4, [{ path: 'x.bat', text: 'calc.exe' }], { open: 'x.bat', overwrite: true });
    assert.ok(b.error, 'an executable-looking name is refused'); assert.deepStrictEqual(await opened(), []); assert.ok(!fs.existsSync(path.join(d4, 'x.bat')));
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
