// main.js rdf:write writes only a file chosen in the save dialog, a plain .ttl name in the default RDF folder, or a typed path the person approves in a native question the page cannot answer. It never replaces a file it did not pick.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp } = require('../helpers');

const ask = (app, response) => app.evaluate(({ dialog }, r) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push([o.message, o.detail]); return { response: r }; }; }, response);
const asked = app => app.evaluate(() => globalThis.__asked);

module.exports = test => {
  test('rdfwrite1: the page cannot write a .ttl anywhere but the default RDF folder, a file chosen in the save dialog, or a typed path the person approves', async () => {
    const { app, page } = await launch(tmp()), out = tmp();
    const write = (p, text = '@prefix : <x> .\n') => page.evaluate(([p, t]) => window.api.rdfWrite({ path: p, text: t }), [p, text]);
    const stray = path.join(out, 'stray.ttl');
    await ask(app, 1); // Cancel
    assert.deepStrictEqual(await write(stray), { canceled: true });
    assert.deepStrictEqual(await asked(app), [['Save the RDF file here?', stray]], 'the native question names the path');
    assert.ok(!fs.existsSync(stray), 'nothing was written');
    const { dir } = await page.evaluate(() => window.api.rdfDir());
    for (const p of [path.join(dir, '..', 'escape.ttl'), path.join(dir, 'sub', 'x.ttl'), path.join(dir, '.hidden.ttl')]) { await ask(app, 1); assert.deepStrictEqual(await write(p), { canceled: true }, p); assert.strictEqual((await asked(app)).length, 1, 'only a plain name in the default folder skips the question: ' + p); }
    await ask(app, 0); // Save
    const ok = await write(stray); assert.ok(!ok.error, JSON.stringify(ok)); assert.ok(fs.existsSync(stray), 'approved, written');
    assert.ok((await write(stray)).error, 'an approved typed path never replaces a file'); assert.ok(fs.readFileSync(stray, 'utf8').startsWith('@prefix'));
    await ask(app, 1);
    const def = await write(path.join(dir, 'rdfwrite1-test.ttl')); assert.ok(!def.error && !def.canceled, JSON.stringify(def)); assert.deepStrictEqual(await asked(app), [], 'the default folder needs no question'); fs.rmSync(def.path);
    const picked = path.join(out, 'chosen.ttl'); fs.writeFileSync(picked, 'old');
    await stub(app, 'showSaveDialog', { canceled: false, filePath: picked });
    assert.deepStrictEqual(await page.evaluate(() => window.api.rdfPick({})), { path: picked });
    assert.ok(!(await write(picked)).error, 'a file chosen in the dialog is written (the dialog already asked about replacing it)');
    assert.strictEqual(fs.readFileSync(picked, 'utf8'), '@prefix : <x> .\n');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  // review L2: rdf:write lacked sql:write's link checks. Reproduces poc_ipc.js 3b.
  test('rdfwrite2: a default RDF folder that is a link, a linked parent and a picked file that is a link are not written through', async () => {
    const home = tmp(), { app, page } = await launch(tmp(), { env: { HOME: home, XDG_CONFIG_HOME: home } }), out = tmp(), real = tmp(), secret = path.join(tmp(), 'secret.ttl'); fs.writeFileSync(secret, 'precious');
    const write = (p, text = '@prefix : <x> .\n') => page.evaluate(([p, t]) => window.api.rdfWrite({ path: p, text: t }), [p, text]);
    const { dir } = await page.evaluate(() => window.api.rdfDir()); fs.mkdirSync(path.dirname(dir), { recursive: true });
    await ask(app, 1); if (process.platform === 'win32' && fs.existsSync(dir)) fs.rmdirSync(dir); // Windows names the default folder by the account's real Documents, not by HOME: an empty leftover is replaced by the link (rmdir never deletes content)
    fs.symlinkSync(real, dir);
    const viaDef = await write(path.join(dir, 'viaLink.ttl')); assert.ok(viaDef.error && /link/.test(viaDef.error), JSON.stringify(viaDef)); assert.ok(!fs.existsSync(path.join(real, 'viaLink.ttl')), 'not written through the linked default folder'); if (process.platform === 'win32') { try { fs.unlinkSync(dir); } catch { fs.rmdirSync(dir); } } // leave the account's Documents as it was
    await ask(app, 0); fs.mkdirSync(path.join(out, 'real')); fs.symlinkSync(path.join(out, 'real'), path.join(out, 'link'));
    const viaParent = await write(path.join(out, 'link', 'x.ttl')); assert.ok(viaParent.error && /link/.test(viaParent.error), JSON.stringify(viaParent)); assert.ok(!fs.existsSync(path.join(out, 'real', 'x.ttl')), 'an approved typed path under a link is refused too');
    const link = path.join(out, 'chosen.ttl'); fs.symlinkSync(secret, link); await stub(app, 'showSaveDialog', { canceled: false, filePath: link }); await page.evaluate(() => window.api.rdfPick({}));
    const viaFile = await write(link, 'pwned'); assert.ok(viaFile.error, JSON.stringify(viaFile)); assert.strictEqual(fs.readFileSync(secret, 'utf8'), 'precious', 'a picked file that is a link is not replaced');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
