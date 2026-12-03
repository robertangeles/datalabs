// The live SQL pane (read-only: the selection's or the whole model's script, kept up to date, the last good script kept when the generator refuses),
// workspaces (presets of the tab, the explorer tab and the right-hand panels; remembered; a damaged value is Design) and F6 between the parts of the window.
const assert = require('assert');
const { launch, tmp, stub, cmd, until } = require('../helpers');

const MODEL = { v: 2, target: 'postgres', views: [], r: [{ id: 'r1', p: 'e1', c: 'e2', k: 'nonid' }], e: [{ id: 'e1', n: 'Customer', x: 120, y: 140, a: [{ id: 'a1', n: 'Id', t: 'INTEGER', pk: true }] }, { id: 'e2', n: 'Order', x: 420, y: 320, a: [{ id: 'a2', n: 'Id', t: 'INTEGER', pk: true }] }] };
const open = (page, m = MODEL) => page.evaluate(m => { load(JSON.parse(JSON.stringify(m)), null, true); draw(); }, m);
const pre = page => page.locator('#sqlp pre').textContent();
const note = page => page.evaluate(() => { const n = document.querySelector('#sqlp .sqlp-note'); return n.hidden ? '' : n.textContent; });
const pick = (page, id) => page.evaluate(id => { multi.clear(); sel = id; panel(); draw(); }, id);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('sqlpane: shows the selection\'s or the whole model\'s script, follows edits and the database, keeps the last good script, copies it, and shows names as text', async () => {
    const dir = tmp(); let { app, page } = await launch(dir, { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page);
    assert.ok(await page.locator('#sqlp').isHidden(), 'off by default'); await cmd(page, 'toggleSqlPane'); assert.ok(await page.locator('#sqlp').isVisible(), 'Arrange > Show > SQL Pane');
    await until(page, () => /Select a table or view/.test(document.querySelector('#sqlp .sqlp-note').textContent)); assert.strictEqual(await pre(page), '', 'nothing selected: nothing shown, and it says why');
    // the selection: the same text as the Entity Editor's DDL tab
    await pick(page, 'e1'); await until(page, () => document.querySelector('#sqlp pre').textContent.includes('CREATE TABLE'));
    assert.strictEqual(await pre(page), await page.evaluate(() => tableDdl(M, 'e1', tgt(), M.gen)));
    // an edit shows up a moment later; undo too
    await page.evaluate(() => { ent(M, 'e1').n = 'Client'; commit(); draw(); }); await until(page, () => document.querySelector('#sqlp pre').textContent.includes('"Client"'));
    await page.keyboard.press('Control+z'); await until(page, () => document.querySelector('#sqlp pre').textContent.includes('"Customer"'));
    // the whole model: Build Database Script's text, for the model's database; the choice is remembered
    await page.click('#sqlp input[value=model]'); await until(page, () => document.querySelector('#sqlp pre').textContent.includes('"Order"'));
    assert.strictEqual(await pre(page), await page.evaluate(() => sql(M, tgt(), M.gen)));
    await page.selectOption('#target', 'sqlserver'); await until(page, () => /SQL Server/.test(document.querySelector('#sqlp .sqlp-db').textContent));
    assert.strictEqual(await pre(page), await page.evaluate(() => sql(M, 'sqlserver', M.gen)), 'follows the database');
    // Copy puts the script on the clipboard
    await page.click('#sqlp [data-sq=copy]'); await until(page, () => !document.getElementById('toast').hidden); assert.strictEqual(await page.textContent('#toast'), 'SQL copied.');
    assert.strictEqual((await app.evaluate(({ clipboard }) => clipboard.readText())).replace(/\r\n/g, '\n'), await pre(page)); // (the Windows clipboard ends lines with \r\n)
    // a script the generator refuses: the last good one stays, with the reason
    const before = await pre(page); await page.evaluate(() => { window.__sql = sql; }); // (sql is a const: break the generator one level down instead)
    await page.evaluate(() => { window.__emit = emit; emit = () => { throw new Error('test failure'); }; ent(M, 'e2').n = 'Orders'; commit(); draw(); });
    await until(page, () => /could not be made \(test failure\)/.test(document.querySelector('#sqlp .sqlp-note').textContent)); assert.strictEqual(await pre(page), before, 'the last good script stays');
    await page.evaluate(() => { emit = window.__emit; commit(); draw(); }); await until(page, () => document.querySelector('#sqlp pre').textContent.includes('Orders')); assert.strictEqual(await note(page), '');
    // a name is text, never markup
    await page.evaluate(() => { ent(M, 'e1').n = '</pre><img src=x onerror="window.__x=1">'; commit(); draw(); }); await until(page, () => document.querySelector('#sqlp pre').textContent.includes('__x=1')); // (SQL Server shortens the physical name)
    assert.strictEqual(await page.locator('#sqlp img').count(), 0); assert.strictEqual(await page.evaluate(() => window.__x), undefined);
    // remembered after a restart: the pane and its scope; a damaged scope is Selection
    await close(app); ({ app, page } = await launch(dir, { panel: false })); page.on('pageerror', e => errs.push(String(e)));
    assert.ok(await page.locator('#sqlp').isVisible() && await page.locator('#sqlp input[value=model]').isChecked(), 'still shown, Whole model');
    await page.evaluate(() => localStorage.setItem('er.sqlp.scope', '{junk')); await page.reload(); await page.waitForLoadState('load');
    assert.ok(await page.locator('#sqlp input[value=sel]').isChecked(), 'a damaged scope reads as Selection');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });

  test('workspaces: each sets the tab, the explorer tab and the panels; the choice is remembered, a damaged one is Design, and the toggles still work after it', async () => {
    const dir = tmp(); let { app, page } = await launch(dir, { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page);
    const choose = async (page, label) => { await page.click('#wsp'); await page.locator('.menu .mi', { hasText: label }).first().click(); };
    const state = () => page.evaluate(() => ({ w: document.getElementById('wsp').dataset.w, label: document.querySelector('#wsp b').textContent, tab: document.querySelector('#rtabs .rt.on').dataset.tab, ex: SH.X.tab, insp: !document.getElementById('insp').hidden, sqlp: !document.getElementById('sqlp').hidden, scope: document.querySelector('#sqlp input:checked').value }));
    assert.strictEqual((await state()).w, 'design', 'Design to start with');
    await choose(page, 'Generate'); assert.deepStrictEqual(await state(), { w: 'generate', label: 'Generate', tab: 'database', ex: 'model', insp: false, sqlp: true, scope: 'model' });
    await choose(page, 'Automate'); assert.deepStrictEqual(await state(), { w: 'automate', label: 'Automate', tab: 'team', ex: 'macros', insp: false, sqlp: false, scope: 'model' });
    await choose(page, 'Document'); assert.deepStrictEqual((({ tab, ex }) => ({ tab, ex }))(await state()), { tab: 'govern', ex: 'dict' });
    await choose(page, 'Design'); assert.deepStrictEqual((({ tab, ex, insp, sqlp }) => ({ tab, ex, insp, sqlp }))(await state()), { tab: 'design', ex: 'model', insp: true, sqlp: false });
    await cmd(page, 'toggleSqlPane'); assert.ok((await state()).sqlp, 'a toggle still changes a panel after a workspace');
    await choose(page, 'Compare'); await close(app); ({ app, page } = await launch(dir, { panel: false })); page.on('pageerror', e => errs.push(String(e)));
    assert.strictEqual((await state()).w, 'compare', 'remembered');
    await page.evaluate(() => localStorage.setItem('er.workspace', 'junk')); await page.reload(); await page.waitForLoadState('load'); assert.strictEqual((await state()).w, 'design', 'a damaged value is Design');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });

  test('F6: moves through the shown parts of the window and back with Shift+F6, passing over hidden ones', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page); await pick(page, 'e1'); await cmd(page, 'toggleInspector'); await cmd(page, 'toggleSqlPane');
    const where = () => page.evaluate(() => { const a = document.activeElement; return ['rtabs', 'explorer', 'panes', 'insp', 'sqlp'].find(id => document.getElementById(id).contains(a)) || a.id || a.tagName; });
    await page.evaluate(() => document.activeElement.blur()); const seen = []; for (let i = 0; i < 6; i++) { await page.keyboard.press('F6'); seen.push(await where()); }
    assert.deepStrictEqual(seen, ['rtabs', 'explorer', 'panes', 'insp', 'sqlp', 'rtabs'], 'the properties panel is hidden: passed over');
    await page.keyboard.press('Shift+F6'); assert.strictEqual(await where(), 'sqlp', 'Shift+F6 goes back');
    await page.evaluate(() => CMDS.toggleInspector()); await page.keyboard.press('Shift+F6'); assert.strictEqual(await where(), 'panes', 'the inspector, now hidden, is passed over');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });
};
