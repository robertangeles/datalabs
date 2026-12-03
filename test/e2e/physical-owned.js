// Browser tests: Make Physical Model Independent (model.js withOwned, ddl.js materialize). Stage 2: the independent physical model reads like the derived one; stage 3 (physical-owned-edit.js) edits it.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, tmp, until, cmd, stub } = require('../helpers');

const E = (id, n, x, y, cols = []) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + '_' + c.replace(/\W/g, ''), n: c, t: 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 40, 40, ['Email']), E('or', 'Order', 300, 40, ['Total']), E('pr', 'Product', 40, 220), E('li', 'Order Line', 300, 220)] });
const setup = async (page, physical = true) => {
  await page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); addRel(M, 'or', 'li', { ident: true }); addRel(M, 'pr', 'li', { ident: true }); commit(); }, MODEL());
  if (physical) await toPhysical(page);
};
const toPhysical = async page => { await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); fit(); }); await until(page, () => VIEW === 'physical'); };
const toLogical = async page => { await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'logical'; v.dispatchEvent(new Event('change')); fit(); }); await until(page, () => VIEW === 'logical'); };
const answer = (app, yes) => app.evaluate(({ dialog }, y) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push(o.message); return { response: y ? 0 : 1 }; }; }, yes);
const asked = app => app.evaluate(() => globalThis.__asked);
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
const names = page => page.locator('#cv g[data-e] text.t').allTextContents();
const state = (page, c) => page.evaluate(x => { const b = document.querySelector(`#bar [data-cmd=${x}]`); return { off: b.disabled, tip: b.title }; }, c);

module.exports = test => {
  test('po1: Make Independent asks first, is one undo step, freezes the script byte for byte, and is grey once done', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); const sql0 = await page.evaluate(() => sql(M, 'postgres')), h0 = await page.evaluate(() => hi);
    await answer(app, false); await cmd(page, 'makeIndependent'); await page.waitForTimeout(300);
    assert.ok(!(await page.evaluate(() => isOwned(M))), 'Cancel changes nothing'); assert.strictEqual(await page.evaluate(() => hi), h0);
    await answer(app, true); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    const msg = (await asked(app)).join('\n'); assert.match(msg, /does not follow|do not reach it/); assert.match(msg, /Undo/); assert.match(msg, /nothing you change there reaches the logical model/);
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step');
    assert.strictEqual(await page.evaluate(() => sql(M, 'postgres')), sql0, 'the script is the same, byte for byte');
    assert.ok(await page.evaluate(() => { const R = rootOf(M); return R.physical[0].owned.entities.every(e => !R.e.some(l => l.id === e.id) && R.e.some(l => l.id === e.sourceId)); }), 'its own ids, each knowing its logical source'); // (rootOf: the file's model; M is the independent model's working model on the physical level)
    const s = await state(page, 'makeIndependent'); assert.ok(s.off && /already independent/.test(s.tip), 'grey, and says why: ' + s.tip);
    await cmd(page, 'undo'); await until(page, () => !isOwned(M)); assert.ok(!(await page.evaluate(() => (M.physical || []).some(p => p.owned))), 'undo takes it away entirely');
    assert.strictEqual(await page.evaluate(() => sql(M, 'postgres')), sql0); await cmd(page, 'redo'); await until(page, () => isOwned(M)); assert.strictEqual(await page.evaluate(() => sql(M, 'postgres')), sql0, 'redo brings it back');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('po2: the Physical Models dialog offers it for the selected model and marks the independent one', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page, false); await page.evaluate(() => { addPhysical(M, 'Second'); commit(); }); await answer(app, true);
    await page.evaluate(() => CMDS.physicalModels()); await until(page, () => document.getElementById('pm').open);
    await page.click('#pm-list tr[data-pm] >> nth=1'); assert.ok(await page.isEnabled('#pm-own'), 'enabled for a derived model');
    await page.click('#pm-own'); await until(page, () => M.physical[1].owned); assert.ok(!(await page.evaluate(() => 'owned' in M.physical[0])), 'only the selected one');
    assert.match(await page.locator('#pm-list').textContent(), /Second\s*independent/); assert.ok(await page.isDisabled('#pm-own')); assert.match(await page.getAttribute('#pm-own', 'title'), /already independent/);
    assert.ok(!(await page.evaluate(() => isOwned(M))), 'the active (first) model is still derived');
    const s0 = await page.evaluate(() => sql(M, 'postgres')); assert.ok(s0.includes('CREATE TABLE'));
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('po3: an independent physical model on screen is edited like any model; what does not apply to it is grey with the reason; the logical model keeps working', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await answer(app, true); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    assert.deepStrictEqual((await names(page)).sort(), ['Customer', 'Order', 'Order Line', 'Product'], 'the physical diagram draws its own tables');
    await page.click('#rtabs [data-tab=design]');
    for (const c of ['dnRollup', 'dnHsplit', 'dnMerge', 'dnColmap']) { const s = await state(page, c); assert.ok(s.off && /independent/.test(s.tip) && /edited directly/.test(s.tip), `${c} is grey and says why: ${s.tip}`); } // (the mappings are baked in)
    for (const c of ['addE', 'addV']) assert.ok(!(await state(page, c)).off, `${c} is live: a table can be added`);
    // the table is selectable and its panel is the table's own; a double-click opens the Table Editor, which edits the independent copy
    await hdr(page, 'Order').click({ position: { x: 6, y: 6 } }); assert.ok(await page.locator('#pn #ee-open').count(), 'the panel offers the editor');
    await page.evaluate(() => (document.getElementById('toast').hidden = true)); { const b = await hdr(page, 'Order').boundingBox(); await page.mouse.dblclick(b.x + 60, b.y + 10); } await until(page, () => document.getElementById('ee').open);
    await page.fill('#ee [data-p=n]', 'Purchase'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.ok((await names(page)).includes('Purchase'), 'the rename shows on its diagram');
    // the logical model: its tools work, and its changes do not reach the independent one (nor the other way round)
    await toLogical(page); assert.ok((await names(page)).includes('Order') && !(await names(page)).includes('Purchase'), 'the logical diagram still has Order');
    await page.evaluate(() => { const e = M.e.find(x => x.n === 'Customer'); e.n = 'Client'; e.a.push({ id: 'cx1', n: 'Phone', t: 'CHAR(10)', pk: false }); commit(); });
    { const b = await hdr(page, 'Client').boundingBox(); await page.mouse.click(b.x + 60, b.y + 10); } await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.evaluate(() => document.getElementById('ee').close());
    await toPhysical(page); assert.ok((await names(page)).includes('Customer') && !(await names(page)).includes('Client'), 'the physical diagram still has Customer'); assert.ok(!(await page.evaluate(() => sql(M, 'postgres').includes('Phone'))), 'and its script has no new column');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('po4: it is saved with the file and the project folder, and a hostile file is refused', async () => {
    const dir = tmp(), file = path.join(dir, 'm.erm'), { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await answer(app, true); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    const sql0 = await page.evaluate(() => sql(M, 'postgres'));
    await stub(app, 'showSaveDialog', { canceled: false, filePath: file }); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'));
    const saved = JSON.parse(fs.readFileSync(file, 'utf8')); assert.ok(saved.physical[0].owned.entities.length === 4, 'in the file');
    await cmd(page, 'new'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await cmd(page, 'open'); await until(page, () => M.e.length === 4);
    assert.ok(await page.evaluate(() => isOwned(M)), 'reopened independent'); assert.strictEqual(await page.evaluate(() => sql(M, 'postgres')), sql0);
    await toPhysical(page); assert.strictEqual((await names(page)).length, 4);
    // an old file (no owned) opens unchanged
    const old = JSON.parse(JSON.stringify(saved)); delete old.physical[0].owned; fs.writeFileSync(path.join(dir, 'old.erm'), JSON.stringify(old));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir, 'old.erm')] }); await cmd(page, 'open'); await until(page, () => !isOwned(M) && M.e.length === 4);
    // a file whose independent model reuses a logical id, or carries a hostile id, is refused with a message and loads nothing
    for (const [name, f] of [['reuse', o => { o.physical[0].owned.entities[0].id = o.e[0].id; }], ['hostile', o => { o.physical[0].owned.entities[0].id = 'x" onload="1'; }]]) {
      const bad = JSON.parse(JSON.stringify(saved)); f(bad); fs.writeFileSync(path.join(dir, name + '.erm'), JSON.stringify(bad));
      await page.evaluate(() => (document.getElementById('toast').hidden = true)); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(dir, name + '.erm')] }); await cmd(page, 'open');
      await until(page, () => !document.getElementById('toast').hidden); assert.match(await page.locator('#toast').textContent(), /Cannot read|physical model/, name);
    }
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
