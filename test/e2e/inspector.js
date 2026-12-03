// The inspector (right panel: every action for the selection, the same list as its right-click menu) and the context toolbar (a few of them above the
// selection on the diagram): what they list, that they run the real commands, mixed selections, the keyboard, hostile names, and when the toolbar hides.
const assert = require('assert');
const { launch, tmp, stub, cmd, until } = require('../helpers');

const MODEL = { v: 2, target: 'postgres', views: [], r: [{ id: 'r1', p: 'e1', c: 'e2', k: 'nonid' }], e: [{ id: 'e1', n: 'Customer', x: 150, y: 160, a: [{ id: 'a1', n: 'Id', t: 'INTEGER', pk: true }] }, { id: 'e2', n: 'Order', x: 420, y: 320, a: [{ id: 'a2', n: 'Id', t: 'INTEGER', pk: true }] }, { id: 'e3', n: 'Product', x: 150, y: 420, a: [{ id: 'a3', n: 'Id', t: 'INTEGER', pk: true }] }] };
const open = (page, m = MODEL) => page.evaluate(m => { load(JSON.parse(JSON.stringify(m)), null, true); draw(); }, m);
const box = (page, id) => page.locator(`#cv [data-e="${id}"]`).first().boundingBox();
const clickEnt = async (page, id, mods = []) => { const b = await box(page, id); for (const k of mods) await page.keyboard.down(k); await page.mouse.click(b.x + b.width / 2, b.y + 12); for (const k of mods) await page.keyboard.up(k); await page.waitForTimeout(450); }; // (two presses on one entity within 400 ms are a double-click: the Entity Editor)
const rows = page => page.locator('#insp .insp-i').evaluateAll(l => l.map(b => ({ label: b.querySelector('span').textContent, off: b.disabled, sub: b.getAttribute('aria-haspopup') === 'true' })));
const menuLabels = page => page.locator('.menu[data-level="0"] .mi').evaluateAll(l => l.map(m => m.querySelector('.ml').textContent));
const barBtns = page => page.locator('#ctxbar button').evaluateAll(l => l.map(b => b.querySelector('span').textContent));
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('inspector: lists what the right-click menu lists, runs it, shares only common actions for a mixed selection, and works by keyboard', async () => {
    const dir = tmp(); let { app, page } = await launch(dir, { panel: false, ctxbar: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page);
    assert.ok(await page.locator('#insp').isHidden(), 'off by default');
    await cmd(page, 'toggleInspector'); assert.ok(await page.locator('#insp').isVisible(), 'Arrange > Show > Inspector shows it');
    // nothing selected: the model's actions, not the explorer's Expand/Collapse
    let r = await rows(page); assert.match(await page.textContent('#insp .insp-h'), /nothing selected/);
    assert.ok(r.some(x => x.label === 'Model Properties…') && !r.some(x => /^(Expand|Collapse)$/.test(x.label)), JSON.stringify(r.map(x => x.label)));
    // one entity: the same actions, in the same order, as its right-click menu
    await clickEnt(page, 'e1'); assert.match(await page.textContent('#insp .insp-h'), /^Customer\s*entity$/);
    r = await rows(page);
    const b = await box(page, 'e1'); await page.mouse.click(b.x + b.width / 2, b.y + 12, { button: 'right' }); const menu = await menuLabels(page); await page.keyboard.press('Escape');
    assert.deepStrictEqual(r.map(x => x.label), menu, 'the inspector and the menu agree');
    assert.ok(r.find(x => x.label === 'Remove from This Diagram').off, 'grey where the menu is grey');
    // a row runs the real command; a row with a submenu opens it under the row
    const n = await page.evaluate(() => ent(M, 'e1').a.length); await page.click('#insp .insp-i[data-label="Add Attribute"]');
    await until(page, n => ee.open && eeD.a.length === n + 1, n); await page.click('#ee-cancel'); await page.click('#reldel-yes'); await until(page, () => !ee.open); // the Entity Editor with a new attribute row
    await clickEnt(page, 'e1'); await page.click('#insp .insp-i[data-label="Align Entities"]'); assert.strictEqual(await page.locator('.menu').count(), 1, 'Align Entities opens its submenu'); await page.keyboard.press('Escape');
    // several entities: "3 entities", Align is live; an entity and a relationship share only what both menus have
    await clickEnt(page, 'e2', ['Shift']); await clickEnt(page, 'e3', ['Shift']);
    assert.match(await page.textContent('#insp .insp-h'), /^3 entities/); assert.ok(!(await rows(page)).find(x => x.label === 'Align Entities').off);
    await page.evaluate(() => { multi.clear(); multi.add('e1'); multi.add('r1'); sel = 'e1'; panel(); draw(); });
    const mixed = (await rows(page)).map(x => x.label), [eL, rL] = await page.evaluate(() => [SH.itemsFor(['e1']), SH.itemsFor(['r1'])].map(l => l.filter(i => !i.sep).map(i => i.label)));
    assert.ok(mixed.length && mixed.every(l => eL.includes(l) && rL.includes(l)), 'only shared actions: ' + mixed); assert.ok(!mixed.includes('Add Attribute'));
    assert.match(await page.textContent('#insp .insp-h'), /2 objects.*entities, relationships/);
    // the keyboard: Down moves through the live actions, Enter runs
    await page.evaluate(() => { multi.clear(); sel = 'e1'; panel(); draw(); }); await page.locator('#insp .insp-i:not(:disabled)').first().focus(); await page.keyboard.press('ArrowDown');
    assert.strictEqual(await page.evaluate(() => document.activeElement.dataset.label), 'Add Attribute');
    const n2 = await page.evaluate(() => ent(M, 'e1').a.length); await page.keyboard.press('Enter'); await until(page, n => ee.open && eeD.a.length === n + 1, n2); await page.click('#ee-cancel'); await page.click('#reldel-yes'); await until(page, () => !ee.open);
    // remembered after a restart
    await close(app); ({ app, page } = await launch(dir, { panel: false, ctxbar: true })); page.on('pageerror', e => errs.push(String(e)));
    assert.ok(await page.locator('#insp').isVisible(), 'still shown after a restart'); await cmd(page, 'toggleInspector'); assert.ok(await page.locator('#insp').isHidden());
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });

  test('inspector: a name is shown as text, never as markup', async () => {
    const { app, page } = await launch(tmp(), { panel: false, ctxbar: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const bad = '<img src=x onerror="window.__x=1">"&\'';
    await open(page, { ...MODEL, e: [{ ...MODEL.e[0], n: bad }], r: [] }); await cmd(page, 'toggleInspector'); await clickEnt(page, 'e1');
    assert.strictEqual(await page.locator('#insp img, #ctxbar img').count(), 0); assert.ok((await page.textContent('#insp .insp-h')).startsWith(bad));
    assert.strictEqual(await page.evaluate(() => window.__x), undefined);
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });

  test('context toolbar: above the selection, runs its actions, docks at the top edge, and hides while a tool, a drag or the setting says so', async () => {
    const { app, page } = await launch(tmp(), { panel: false, ctxbar: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await open(page);
    assert.ok(await page.locator('#ctxbar').isHidden(), 'nothing selected: hidden');
    await clickEnt(page, 'e1'); assert.ok(await page.locator('#ctxbar').isVisible(), 'on by default');
    assert.deepStrictEqual(await barBtns(page), ['Edit', 'Attribute', 'Relate', 'Color', 'Usages', 'Delete']);
    const bb = await page.locator('#ctxbar').boundingBox(), eb = await box(page, 'e1');
    assert.ok(bb.y + bb.height <= eb.y && bb.y + bb.height >= eb.y - 20, `just above the entity (${bb.y + bb.height} vs ${eb.y})`);
    // Attribute runs Add Attribute; Relate then a click on another entity draws a relationship from this one
    const n = await page.evaluate(() => ent(M, 'e1').a.length); await page.click('#ctxbar button[aria-label="Add Attribute"]'); await until(page, n => ee.open && eeD.a.length === n + 1, n);
    await page.click('#ee-cancel'); await page.click('#reldel-yes'); await until(page, () => !ee.open);
    await clickEnt(page, 'e1'); await page.click('#ctxbar button:has-text("Relate")'); assert.ok(await page.locator('#ctxbar').isHidden(), 'hidden while the relationship tool is armed');
    await clickEnt(page, 'e3'); assert.ok(await page.evaluate(() => M.r.some(r => r.p === 'e1' && r.c === 'e3')), 'Customer -> Product drawn');
    await page.keyboard.press('Escape'); await page.evaluate(() => { mode = null; pend = null; hint(); });
    // a relationship: Edit, Straighten, Delete
    await page.evaluate(() => { multi.clear(); sel = 'r1'; panel(); draw(); }); assert.deepStrictEqual(await barBtns(page), ['Edit', 'Straighten', 'Delete']);
    // several: Align and Delete (one undo step brings both back)
    await clickEnt(page, 'e2'); await clickEnt(page, 'e3', ['Shift']); assert.deepStrictEqual(await barBtns(page), ['Align', 'Delete']);
    await page.click('#ctxbar button:has-text("Delete")');
    for (let i = 0; i < 4 && await page.evaluate(() => !!ent(M, 'e2') || !!ent(M, 'e3')); i++) { await until(page, () => document.getElementById('reldel').open); await page.click('#reldel-yes'); } // "Are you sure you want to delete the entity ...?" for each
    await until(page, () => !ent(M, 'e2') && !ent(M, 'e3'));
    await page.keyboard.press('Control+z'); await until(page, () => !!ent(M, 'e2') && !!ent(M, 'e3'));
    // an entity at the top edge: the toolbar goes below it; one taller than the diagram: docked at the top, inside the diagram
    await page.evaluate(() => { const e = ent(M, 'e1'); V.ty = -e.y * V.s + 2; applyView(); multi.clear(); sel = 'e1'; panel(); draw(); });
    const e1top = await box(page, 'e1'), bl = await page.locator('#ctxbar').boundingBox();
    assert.ok(bl.y >= e1top.y + e1top.height, `below the entity (${bl.y} vs ${e1top.y + e1top.height})`);
    await page.evaluate(() => { const e = ent(M, 'e1'); V.s = 25; V.tx = -e.x * V.s; V.ty = -e.y * V.s - 100; applyView(); draw(); });
    const cvTop = (await page.locator('#cv').boundingBox()).y, d = await page.locator('#ctxbar').boundingBox();
    assert.ok(await page.evaluate(() => document.getElementById('ctxbar').classList.contains('docked')) && d.y >= cvTop, `docked inside the diagram (${d.y} vs ${cvTop})`);
    await page.evaluate(() => { V.s = 1; V.tx = 0; V.ty = 0; applyView(); draw(); });
    // a press on the diagram hides it until the drag ends
    const e1 = await box(page, 'e1');
    await page.mouse.move(e1.x + 40, e1.y + 12); await page.mouse.down(); await page.mouse.move(e1.x + 80, e1.y + 40, { steps: 4 });
    assert.ok(await page.locator('#ctxbar').isHidden(), 'hidden during a drag'); await page.mouse.up(); await page.waitForTimeout(400);
    assert.ok(await page.locator('#ctxbar').isVisible(), 'back after the drag');
    // the setting turns it off
    await cmd(page, 'toggleCtxBar'); assert.ok(await page.locator('#ctxbar').isHidden(), 'Arrange > Show > Context Toolbar turns it off'); await cmd(page, 'toggleCtxBar');
    assert.strictEqual(errs.length, 0, errs.join('\n')); await close(app);
  });
};
