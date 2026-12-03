// Browser tests: the Move tool. The drop-position hit rule is the row under the pointer.
const assert = require('assert');
const { launch, tmp, until, cmd, stub } = require('../helpers');

const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [
  { id: 'src', n: 'Src', x: 30, y: 40, a: [{ id: 'sid', n: 'SId', t: 'INTEGER', pk: true }, { id: 'sname', n: 'SName', t: 'VARCHAR(20)' }, { id: 'snote', n: 'SNote', t: 'VARCHAR(40)' }] },
  { id: 'dst', n: 'Dst', x: 330, y: 40, a: [{ id: 'did', n: 'DId', t: 'INTEGER', pk: true }, { id: 'dname', n: 'DName', t: 'VARCHAR(20)' }, { id: 'dsname', n: 'SName', t: 'VARCHAR(20)' }, { id: 'dnote', n: 'DNote', t: 'VARCHAR(40)' }] },
  { id: 'third', n: 'Third', x: 630, y: 40, a: [{ id: 'tid', n: 'TId', t: 'INTEGER', pk: true }] }] });
const setup = async (page, phys) => {
  await page.evaluate(m => { load(m, null, true); addRel(M, 'dst', 'src', { ident: false, opt: false }); commit(); fit(); }, MODEL());
  if (phys) { await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); fit(); }); await until(page, () => VIEW === 'physical'); }
  await page.click('#rtabs [data-tab=design]');
};
// the screen point of an attribute row (or the header: attr = null; or the gap under the last row: 'end') of an entity
const at = (page, ent, attr) => page.evaluate(([ent, attr]) => {
  const e = M.e.find(x => x.n === ent), box = document.querySelector(`#cv g[data-e="${e.id}"] .box`).getBoundingClientRect(), s = V.s, HEAD = 28, ROW = 20;
  const ks = e.a.filter(a => a.pk), os = e.a.filter(a => !a.pk), i = e.a.findIndex(a => a.n === attr);
  let ly = 14; if (attr === 'end') ly = HEAD + ks.length * ROW + (ks.length ? 9 : 3) + os.length * ROW + 3; else if (attr) { const a = e.a[i]; ly = a.pk ? HEAD + ks.indexOf(a) * ROW + 3 + 10 : HEAD + ks.length * ROW + (ks.length ? 9 : 3) + os.indexOf(a) * ROW + 10; }
  return { x: box.left + 70 * s, y: box.top + ly * s };
}, [ent, attr]);
const drag = async (page, from, to, o = {}) => {
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 }); await page.mouse.move(to.x, to.y, { steps: 4 });
  if (o.mid) await o.mid();
  if (o.ctrl) await page.keyboard.down('Control'); await page.mouse.up(); if (o.ctrl) await page.keyboard.up('Control');
};
const names = (page, ent, pk) => page.evaluate(([n, pk]) => M.e.find(e => e.n === n).a.filter(a => pk === undefined || !!a.pk === pk).map(a => a.n), [ent, pk]);
const moveOn = page => page.evaluate(() => document.querySelector('#bar [data-cmd=moveTool]').classList.contains('on') && mode === 'move');

module.exports = test => {
  test('mv1: the Move button is with the drawing tools with its tooltip, stays pressed after a drop, and a plain drag moves a non-key attribute after the dropped-on row, in one undo step', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); const b = page.locator('#bar .rp.on [data-cmd=moveTool]');
    assert.strictEqual(await b.locator('xpath=ancestor::div[@data-g]').getAttribute('data-g'), 'design.draw', 'with the drawing tools');
    assert.strictEqual(await b.getAttribute('title'), 'Copy or Move Attribute\nSelect an attribute to move to another entity. Hold the Ctrl key to copy the attribute.', 'the tooltip (typos corrected)');
    assert.strictEqual(await b.locator('.lb').textContent(), 'Move');
    await b.click(); assert.ok(await moveOn(page), 'pressed'); const h0 = await page.evaluate(() => hi);
    await drag(page, await at(page, 'Src', 'SNote'), await at(page, 'Dst', 'DNote'), { mid: async () => { assert.ok(await page.locator('#cv .mvsrc').count() === 1, 'the source row is painted grey while dragging'); assert.ok(await page.locator('#cv .mvline').count() === 1, 'a line under the drop row'); } });
    assert.deepStrictEqual(await names(page, 'Src'), ['SId', 'SName', 'DId'], 'gone from Src'); assert.deepStrictEqual(await names(page, 'Dst'), ['DId', 'DName', 'SName', 'DNote', 'SNote'], 'appended after DNote');
    assert.ok(await moveOn(page), 'the tool stays pressed after a drop'); assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step'); assert.strictEqual(await page.locator('#cv .mvline').count(), 0, 'the line is gone after the drop'); assert.strictEqual(await page.locator('#cv .mvsrc').count(), 1, 'the moved attribute stays grey, selected');
    await cmd(page, 'undo'); assert.deepStrictEqual(await names(page, 'Src'), ['SId', 'SName', 'SNote', 'DId']); assert.deepStrictEqual(await names(page, 'Dst'), ['DId', 'DName', 'SName', 'DNote'], 'one Undo restores both');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('mv2: Ctrl at the drop copies; a clash gives SName_1; the Select button leaves the tool; a drop on empty canvas does nothing', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await cmd(page, 'moveTool');
    await drag(page, await at(page, 'Src', 'SNote'), await at(page, 'Third', 'TId'), { ctrl: true });
    assert.ok((await names(page, 'Src')).includes('SNote'), 'Ctrl: it stays'); assert.deepStrictEqual(await names(page, 'Third'), ['TId', 'SNote']);
    await drag(page, await at(page, 'Src', 'SName'), await at(page, 'Dst', 'DName'));
    assert.deepStrictEqual(await names(page, 'Dst'), ['DId', 'DName', 'SName_1', 'SName', 'DNote'], 'a plain move into a clash is named SName_1, inserted after the dropped-on row');
    const h = await page.evaluate(() => hi), before = await page.evaluate(() => JSON.stringify(M.e));
    const r = await page.evaluate(() => document.getElementById('cv').getBoundingClientRect().toJSON()); await drag(page, await at(page, 'Dst', 'DNote'), { x: r.left + 60, y: r.bottom - 25 });
    assert.strictEqual(await page.evaluate(() => JSON.stringify(M.e)), before, 'a drop on empty canvas changes nothing'); assert.strictEqual(await page.evaluate(() => hi), h, 'and makes no undo step');
    await cmd(page, 'selectTool'); assert.ok(!(await moveOn(page)), 'Select leaves the tool');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('mv3: key semantics: a PK dropped on the non-key area stops being a key; dropped on the name area it becomes the first key and migrates; moving a PK out removes the migrated FK; an FK attribute stays in its child', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await cmd(page, 'moveTool');
    await drag(page, await at(page, 'Dst', 'DNote'), await at(page, 'Dst', null)); // the name area
    assert.deepStrictEqual(await names(page, 'Dst', true), ['DNote', 'DId'], 'the first key attribute'); assert.ok(await page.evaluate(() => M.e.find(e => e.n === 'Src').a.some(a => a.n === 'DNote' && a.fk)), 'DNote (FK) migrated to the child');
    await drag(page, await at(page, 'Dst', 'DNote'), await at(page, 'Third', 'TId'), { }); // key dropped on the key row of Third: stays a key
    assert.deepStrictEqual(await names(page, 'Third', true), ['TId', 'DNote'], 'a PK dropped in the key area stays a key'); assert.ok(!(await page.evaluate(() => M.e.find(e => e.n === 'Src').a.some(a => a.n === 'DNote'))), 'moving a PK out removes the migrated FK from the child');
    await drag(page, await at(page, 'Third', 'DNote'), await at(page, 'Dst', 'DName')); const a = await page.evaluate(() => M.e.find(e => e.n === 'Dst').a.find(a => a.n === 'DNote')); assert.ok(a && !a.pk, 'dropped in the non-key area: no longer a key');
    await drag(page, await at(page, 'Src', 'DId'), await at(page, 'Dst', 'DName')); // the FK DId of Src, onto a non-key row of Dst (the second DId: DId_1 is the clash name)
    assert.ok(await page.evaluate(() => M.e.find(e => e.n === 'Src').a.some(a => a.n === 'DId' && a.fk)), 'the FK stays in Src'); assert.ok(await page.evaluate(() => M.e.find(e => e.n === 'Dst').a.some(a => a.n === 'DId_1' && !a.fk && !a.pk)), 'a plain non-key DId_1 in Dst');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('mv4: Ctrl+C on an attribute then Ctrl+V on an entity copies it to the end of the non-key attributes (clash rule), and it works in the physical view', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page, true); await cmd(page, 'moveTool');
    await page.mouse.click((await at(page, 'Src', 'SNote')).x, (await at(page, 'Src', 'SNote')).y); await page.keyboard.press('Control+c');
    await page.locator('#cv g[data-e="dst"] .hd').click({ position: { x: 6, y: 6 } }); await page.keyboard.press('Control+v');
    assert.deepStrictEqual(await names(page, 'Dst'), ['DId', 'DName', 'SName', 'DNote', 'SNote'], 'a copy at the end'); assert.ok((await names(page, 'Src')).includes('SNote'));
    await page.keyboard.press('Control+v'); assert.deepStrictEqual((await names(page, 'Dst')).slice(-2), ['SNote', 'SNote_1'], 'the next paste is SNote_1');
    await drag(page, await at(page, 'Src', 'SName'), await at(page, 'Third', 'TId')); assert.deepStrictEqual(await names(page, 'Third'), ['TId', 'SName'], 'a drag works between tables of the physical model');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
