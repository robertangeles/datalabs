// Browser tests: User-Defined Mappings. Delete is on the row menu, both objects show the mapping, the dialog applies at its own OK.
const assert = require('assert');
const { launch, tmp, until, cmd, stub, toast, cancelEe } = require('../helpers');

const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + 'Id', t: 'INTEGER', pk: true }, { id: id + '_n', n: n + 'Name', t: 'VARCHAR(20)' }] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('src', 'Src', 40, 40), E('dst', 'Dst', 300, 40), E('third', 'Third', 560, 40)] });
const toLevel = async (page, v) => { await page.evaluate(x => { const el = document.getElementById('viewmode'); el.value = x; el.dispatchEvent(new Event('change')); fit(); }, v); await until(page, x => VIEW === x, v); };
const openUsed = async (page, n) => {
  await page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd').click({ position: { x: 6, y: 6 } });
  await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-et=used]');
};
const closeEe = cancelEe;
const map = page => page.evaluate(() => JSON.stringify(M.udm || null));

module.exports = test => {
  test('udm1: Find Usages > pencil row > right-click > Edit Mapping...: the dialog text, tick a table, a definition, OK; the table shows with a pushpin; stored as M.udm', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); commit(); }, MODEL()); await toLevel(page, 'physical'); await openUsed(page, 'Src');
    assert.ok((await page.textContent('#ee-body')).includes('Use "Switch To" on an entity or table listed to edit that object, or click Edit to edit the mapping definition and custom property'), 'the Find Usages text');
    await page.locator('#ee-body [data-udm-group="L"] .udm-row').first().click({ button: 'right' });
    const items = await page.locator('#ee .menu .ml').allTextContents(); assert.deepStrictEqual(items, ['Edit Mapping...', 'Detailed View...', 'Switch To', 'Delete'], 'the group row menu');
    assert.deepStrictEqual(await page.locator('#ee .menu .mi.off .ml').allTextContents(), ['Detailed View...', 'Switch To', 'Delete'], 'only Edit Mapping is live on the pencil row');
    await page.locator('#ee .menu .mi', { hasText: 'Edit Mapping...' }).click(); await until(page, () => document.getElementById('udmd').open);
    assert.strictEqual(await page.textContent('#udmd-text'), 'Select the tables to map to Src. These mappings are for reference only; merging ignores them.');
    assert.deepStrictEqual(await page.locator('#udmd-tree button').allTextContents(), ['Dst', 'Third'], 'the tables of the model');
    await page.check('#udmd [data-udmd-on=third]'); assert.ok(await page.locator('#udmd [data-udmd-text=d]').count() === 1, 'a ticked table shows its Definition'); await page.fill('#udmd [data-udmd-text=d]', 'udm def src-third');
    await page.click('#udmd [data-udmd-tab=nt]'); await page.fill('#udmd [data-udmd-text=nt]', 'a note'); assert.strictEqual(await page.locator('#udmd [role=tab]:disabled').textContent(), 'Custom Property Bindings');
    await page.click('#udmd-ok'); await until(page, () => !document.getElementById('udmd').open);
    assert.strictEqual(await map(page), JSON.stringify([{ a: 'src', b: 'third', d: 'udm def src-third', nt: 'a note' }]), 'a pair with its definition and note');
    const row = page.locator('#ee-body [data-udm-map=third]'); assert.ok(/Table Name: Third/.test(await row.textContent()) && await row.locator('.pin').count() === 1, 'the mapped table with a pushpin');
    await row.click({ button: 'right' }); assert.deepStrictEqual(await page.locator('#ee .menu .mi.off .ml').allTextContents(), ['Edit Mapping...', 'Detailed View...'], 'the mapped row: Switch To is live');
    await page.locator('#ee-body .udm .hint').first().click(); await closeEe(page);
    await toLevel(page, 'logical'); await openUsed(page, 'Third'); assert.ok(/Src/.test(await page.textContent('#ee-body [data-udm-map]')), 'seen from the other object too'); await closeEe(page);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('udm2: Switch To goes to the mapped table; Delete removes the pair; untick in the dialog removes it too; hostile text stays text; one undo step', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); UDM.setFor(M, 'src', [{ id: 'third', d: '<img src=x onerror=alert(1)>', nt: '"; DROP TABLE x; --' }]); commit(); }, MODEL()); await openUsed(page, 'Src');
    assert.strictEqual(await page.locator('#ee-body img').count(), 0, 'a definition is never markup'); const h = await page.evaluate(() => hi);
    await page.locator('#ee-body [data-udm-map=third]').click({ button: 'right' }); await page.locator('#ee .menu .mi', { hasText: 'Delete' }).click(); assert.strictEqual(await map(page), 'null', 'deleted'); assert.strictEqual(await page.evaluate(() => hi), h + 1, 'one undo step'); assert.ok(await page.evaluate(() => !('udm' in M)));
    await cmd(page, 'undo').catch(() => {}); await page.evaluate(() => { UDM.setFor(M, 'src', [{ id: 'dst' }]); commit(); eeRender(); });
    await page.locator('#ee-body [data-udm-map=dst] [data-swt]').click(); await until(page, () => !document.getElementById('ee').open); assert.strictEqual(await page.evaluate(() => sel), 'dst', 'Switch To selects the mapped table');
    await openUsed(page, 'Src'); await page.locator('#ee-body [data-udm-edit=L]').click(); await until(page, () => document.getElementById('udmd').open); await page.uncheck('#udmd [data-udmd-on=dst]'); await page.click('#udmd-ok'); await until(page, () => !document.getElementById('udmd').open);
    assert.strictEqual(await map(page), 'null', 'unticking removes the mapping'); await closeEe(page);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('udm3: Compare > Save Matches > ...: its dialog; Save as User-Defined greys Shape and View (still ticked); Finish writes the matches of the file; Universal writes nothing', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); commit(); }, MODEL()); await stub(app, 'showMessageBox', { response: 0 }); await toLevel(page, 'physical'); await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    const diff = () => page.evaluate(() => { for (const r of cw.rows) { const l = CMP.resolutions(r); r.res = l.includes('toCurrent') ? 'toCurrent' : l.includes('delCurrent') ? 'delCurrent' : 'ignore'; } cwUpdate(); cwRender(); }); // a difference to merge: Finish waits for one
    const toResults = async () => { await page.evaluate(() => { M.e.find(e => e.n === 'Third').a.push({ id: uid(), n: 'Nick', t: 'VARCHAR(10)', sourceId: null }); commit(); }); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); await page.check('#cw-body input[value=thisfile]'); await page.click('#cw-next'); await until(page, () => cw.page === 'model'); await page.locator('#cw-body input[name=cw-model]').first().check(); await page.click('#cw-next'); await page.click('#cw-next'); await page.click('#cw-next'); await until(page, () => cw.page === 'results'); };
    await toResults(); assert.ok(!(await page.isDisabled('#cw-smo')), '... opens the dialog at any time, ticked or not'); await page.check('#cw-sm'); await page.click('#cw-smo'); await until(page, () => document.getElementById('cwsm').open);
    const txt = await page.textContent('#cwsm'); for (const t of ['Save matched objects as mappings, to record how the models relate.', 'Forced matches only, so these objects match on their own next time', 'Replica matches only', 'All matches, including hidden matches with no differences', 'Cross-Model Links: link objects in different model files', 'User-Defined Mappings: entities, tables, attributes and columns in this file only', 'Remove mappings when objects are force unmatched', 'Remove all mappings for selected object types']) assert.ok(txt.includes(t), t);
    assert.ok(await page.isChecked('#cwsm [name=cwsm-m][value=all]') && await page.isChecked('#cwsm [name=cwsm-t][value=universal]'), 'the defaults: all matches, Cross-Model Links');
    await page.click('#cwsm-ok'); await diff(); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open); assert.strictEqual(await map(page), 'null', 'Cross-Model Links write nothing'); assert.ok(/Cross-Model Links are not available/.test(await toast(page)), await toast(page));
    await toResults(); await page.check('#cw-sm'); await page.click('#cw-smo'); await until(page, () => document.getElementById('cwsm').open); await page.check('#cwsm [name=cwsm-t][value=user]');
    assert.deepStrictEqual(await page.locator('#cwsm [data-smt]').evaluateAll(r => r.map(x => [x.dataset.smt, x.disabled, x.checked])), [['Entity/Table', false, true], ['Shape', true, true], ['Attribute/Column', false, true], ['View', true, true]], 'Shape and View grey out, still ticked');
    await page.click('#cwsm-ok'); await diff(); const h = await page.evaluate(() => hi); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    const pairs = await page.evaluate(() => { const R = rootOf(M), o = R.physical.find(p => p.id === R.pm).owned.entities; return (M.udm || []).map(x => [(o.find(e => e.id === x.a) || {}).n, (R.e.find(e => e.id === x.b) || {}).n]).sort(); });
    assert.deepStrictEqual(pairs, [['Dst', 'Dst'], ['Src', 'Src'], ['Third', 'Third']], 'a table and the entity it was made from, for every matched object'); assert.strictEqual(await page.evaluate(() => hi), h + 2, 'the merge, then the mappings (their own undo step)'); assert.ok(/Save Matches: 3 User-Defined Mappings saved/.test(await toast(page)));
    await openUsed(page, 'Src'); assert.ok(await page.locator('#ee-body [data-udm-map]').count() >= 1, 'the Find Usages tab lists the logical entity with its pin'); await closeEe(page);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
