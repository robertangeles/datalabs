// main.js sql:write (the Build Database Script file box) writes only a file chosen in the save dialog, a plain .sql name in the default folder, or a typed path the person approves in a native question the page cannot answer. It never replaces a file it did not pick, and never follows a link.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');

const ask = (app, response) => app.evaluate(({ dialog }, r) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push([o.message, o.detail]); return { response: r }; }; }, response);
const asked = app => app.evaluate(() => globalThis.__asked);

module.exports = test => {
  test('sqlwrite1: the page cannot write a .sql anywhere but the default folder (plain names), a file chosen in the save dialog, or a typed path the person approves; links are refused and unpicked files never replaced', async () => {
    const { app, page } = await launch(tmp()), out = tmp();
    const write = (p, text = 'SELECT 1;\n') => page.evaluate(([p, t]) => window.api.sqlWrite({ path: p, text: t }), [p, text]);
    const { dir } = await page.evaluate(() => window.api.sqlDefault({ name: 'x.sql' }));
    fs.mkdirSync(dir, { recursive: true });
    // outside the default folder: the question; Cancel writes nothing
    const stray = path.join(out, 'stray.sql'); await ask(app, 1);
    assert.deepStrictEqual(await write(stray), { canceled: true }); assert.deepStrictEqual(await asked(app), [['Save the script here?', stray]]); assert.ok(!fs.existsSync(stray));
    // an odd or hidden name, a sub folder or an escape from the default folder: also the question
    for (const p of [path.join(dir, '..', 'escape.sql'), path.join(dir, 'sub', 'x.sql'), path.join(dir, '.hidden.sql')]) { await ask(app, 1); assert.deepStrictEqual(await write(p), { canceled: true }, p); assert.strictEqual((await asked(app)).length, 1, 'only a plain name skips the question: ' + p); }
    // approved: written once, never replaced
    await ask(app, 0); assert.ok(!(await write(stray)).error); assert.ok((await write(stray, 'other')).error, 'an unpicked file is never replaced'); assert.strictEqual(fs.readFileSync(stray, 'utf8'), 'SELECT 1;\n');
    // the default folder needs no question; a link planted there is not written through
    await ask(app, 1); const name = 'sqlwrite1-test.sql', def = path.join(dir, name);
    const ok = await write(def); assert.ok(!ok.error && !ok.canceled, JSON.stringify(ok)); assert.deepStrictEqual(await asked(app), []); fs.rmSync(def);
    const victim = path.join(out, 'victim.txt'); fs.writeFileSync(victim, 'precious'); fs.symlinkSync(victim, def);
    assert.ok((await write(def, 'pwned')).error, 'a planted symlink in the default folder is refused'); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'precious'); fs.rmSync(def);
    // picked: a normal file is replaced (the dialog asked), a symlink is refused
    const picked = path.join(out, 'chosen.sql'); fs.writeFileSync(picked, 'old'); await stub(app, 'showSaveDialog', { canceled: false, filePath: picked });
    assert.deepStrictEqual(await page.evaluate(() => window.api.sqlPick({})), { path: picked }); assert.ok(!(await write(picked)).error); assert.strictEqual(fs.readFileSync(picked, 'utf8'), 'SELECT 1;\n');
    const link = path.join(out, 'link.sql'); fs.symlinkSync(victim, link); await stub(app, 'showSaveDialog', { canceled: false, filePath: link });
    await page.evaluate(() => window.api.sqlPick({})); assert.ok((await write(link, 'pwned')).error, 'a picked symlink is refused'); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'precious');
    // a path that is not a .sql, not absolute, or not text
    for (const p of [path.join(out, 'x.txt'), 'rel.sql']) assert.ok((await write(p)).error, p);
    // several files (one per object): a link inside the chosen folder is not written through
    const many = tmp(); fs.mkdirSync(path.join(many, 'Tables')); fs.symlinkSync(victim, path.join(many, 'Header.sql'));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [many] });
    const r = await page.evaluate(() => window.api.exportMany({ files: [{ name: 'Tables/A.sql', text: 'a' }, { name: 'Header.sql', text: 'pwned' }] })); assert.ok(r.error, JSON.stringify(r)); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'precious'); assert.ok(!fs.existsSync(path.join(many, 'Tables', 'A.sql')), 'nothing is written when one target is a link');
    try { fs.rmdirSync(dir); } catch { /* not empty or not ours */ }
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
