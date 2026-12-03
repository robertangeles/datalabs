// Browser tests for earlier fixes. All names are invented.
const assert = require('assert');
const { launch, stub, tmp, until, openDrop } = require('../helpers');

const model = (extra = {}) => ({ v: 2, target: 'postgres', name: 'Shop', views: [], r: [], e: [{ id: 'c', n: 'Cust', x: 80, y: 60, a: [{ id: 'c1', n: 'Cust Id', t: 'CHAR(10)', pk: true }] }, { id: 'o', n: 'Ord', x: 380, y: 60, a: [{ id: 'o1', n: 'Ord Id', t: 'CHAR(10)', pk: true }] }], ...extra });
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('the View Editor has 13 tabs; Custom Property Bindings, Security Information and Permissions are kept with the view and the script', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model({ dbroles: [{ id: 'r1', n: 'Readers' }] }));
    await page.evaluate(() => { const t = DDO.add(M, 'atype', { n: 'Owner', use: ['View'] }); DDO.add(M, 'att', { ty: t.id, n: 'Steward', vt: 'text', v: 'x' }); const s = DDO.add(M, 'sectype', { n: 'Level' }); DDO.add(M, 'secprop', { ty: s.id, n: 'Tier', vt: 'text', v: 'a' }); addView(M, { x: 300, y: 300, tables: ['c'] }); M.views[0].vc = [{ id: 'vx', t: M.views[0].tb[0].id, a: 'c1' }]; commit(); openVe(M.views[0].id); });
    await until(page, () => document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.locator('#vwe-tabs button').allTextContents(), ['Entity', 'Attribute', 'Where', 'Group By', 'Having', 'DDL', 'Options', 'Definition', 'Notes', 'Find Usages', 'Permissions', 'Security Information', 'Custom Property Bindings']);
    await page.click('#vwe [data-vt=att]'); assert.ok((await page.textContent('#vwe-body .plist')).startsWith('Main'), 'a Main root'); await page.click('#vwe-body [data-bp^="sel:"]'); await page.click('#vwe-body [data-bp=add]'); assert.strictEqual(await page.locator('#vwe-body [data-bp^="sel:"]').count(), 0, 'a bound property leaves the Available tree');
    await page.click('#vwe [data-vt=sec]'); await page.click('#vwe-body [data-bp^="sel:"]'); await page.click('#vwe-body [data-bp=add]');
    await page.click('#vwe [data-vt=perm]'); await page.click('#vwe-body [data-vpg=roles]'); await page.click('#vwe-body [data-vpc$=":SELECT"]'); await page.click('#vwe-body [data-vb=pgrant]'); await page.click('#vwe-ok');
    await until(page, () => !document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.views[0].ab.length, M.views[0].sv.length, M.views[0].gr.map(g => [g.to, g.priv]), validate(M)]), [1, 1, [['Readers', ['SELECT']]], null]);
    const sq = await page.evaluate(() => sql(M, 'postgres', { perms: true })); assert.ok(sq.includes('GRANT SELECT ON "View1" TO "Readers"'), sq);
    // an imported (SQL-text) view has the three tabs too, and a bad grantee is refused with the reason
    await page.evaluate(() => { M.views.push({ id: 'v2', n: 'RawV', sql: 'SELECT 1', x: 10, y: 10 }); commit(); openVe('v2'); }); await until(page, () => document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.locator('#vwe-tabs button').allTextContents(), ['DDL', 'Definition', 'Notes', 'Find Usages', 'Permissions', 'Security Information', 'Custom Property Bindings']);
    await page.click('#vwe [data-vt=perm]'); await page.fill('#vwe-body input[data-vpn]', 'bad;name'); await page.click('#vwe-body [data-vb=padd]');
    assert.match(await page.textContent('#vwe-err'), /not a role or user name/); assert.strictEqual(await page.evaluate(() => M.views[1].gr), undefined, 'nothing was written');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('an empty sub model can be made; the editor has Properties, Custom Property Bindings and Security Information, the option boxes and an Attributes tree with Select All / Deselect All', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model({ nsts: [{ id: 'n1', n: 'Std1' }] }));
    await page.evaluate(() => { addRel(M, 'c', 'o', {}); const t = DDO.add(M, 'atype', { n: 'Owner', use: ['SubModel'] }); DDO.add(M, 'att', { ty: t.id, n: 'Steward', vt: 'text', v: 'x' }); commit(); });
    // nothing chosen, a name, OK in the small dialog: an empty sub model
    await page.evaluate(() => { multi.clear(); sel = null; CMDS.smCreate(); }); await until(page, () => document.getElementById('sm').open); // (the full dialog)
    await page.fill('#sm-name', 'Empty1'); await page.click('#sm-ok'); await until(page, () => (M.diagrams || []).length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [M.diagrams[0].n, M.diagrams[0].objs.length, validate(M)]), ['Empty1', 0, null]);
    // the editor on a sub model with both entities
    await page.evaluate(() => { CMDS.smEdit(); }); await until(page, () => document.getElementById('sm').open);
    assert.deepStrictEqual(await page.locator('#sm-tabs button').allTextContents(), ['Edit Submodel', 'Attributes', 'Definition', 'Properties', 'Custom Property Bindings', 'Security Information']);
    assert.deepStrictEqual(await page.locator('#sm-p-edit input[type=checkbox]:not([data-sm])').evaluateAll(l => l.map(x => [x.parentElement.textContent.trim(), x.checked, x.disabled])), [['Place New Objects Near Existing Objects', false, false], ['Automatically Include Relationships', true, true], ['Inherit Objects Added to Nested Submodels', false, false], ['Show all available items', true, false], ['Create Submodel at Root', false, false]]);
    await page.locator('#sm-list [data-sm=c]').check(); await page.uncheck('#sm-showall'); assert.deepStrictEqual(await page.locator('#sm-list [data-sm]').evaluateAll(l => l.map(x => x.dataset.sm)), ['c', 'o'], 'unticked: the chosen and the related');
    await page.check('#sm-showall'); await page.locator('#sm-list [data-sm=o]').check();
    await page.click('#sm-tabs [data-st=attrs]'); assert.strictEqual(await page.locator('#sm-attrs details').count(), 0, 'a tree, not folded lists');
    await page.click('#sm-attrs-none'); assert.strictEqual(await page.locator('#sm-attrs [data-sa]:checked').count(), 0); await page.click('#sm-attrs-all'); assert.strictEqual(await page.locator('#sm-attrs [data-sa]:checked').count(), 3);
    await page.locator('#sm-attrs [data-sa="c:c1"]').uncheck(); assert.strictEqual(await page.locator('#sm-attrs [data-se=c]').evaluate(x => x.indeterminate || !x.checked), true, 'the entity box follows its attributes');
    await page.click('#sm-tabs [data-st=props]'); assert.strictEqual(await page.locator('#sm-gl').isDisabled(), true); await page.selectOption('#sm-nt', 'n1');
    await page.click('#sm-tabs [data-st=att]'); await page.click('#sm-p-att [data-bp^="sel:"]'); await page.click('#sm-p-att [data-bp=add]');
    await page.click('#sm-ok'); await until(page, () => !document.getElementById('sm').open);
    assert.deepStrictEqual(await page.evaluate(() => { const d = M.diagrams[0]; return [d.nt, d.ab.length, d.ha, d.objs.length, validate(M)]; }), ['n1', 1, { c: ['c1'] }, 2, null]);
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('Export File > XML File > XML Schema (XSD) Generation opens the XSD wizard; the DTD entry is live', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await openDrop(page, 'exportFile');
    await page.locator('.menu .mi', { hasText: 'XML File' }).hover(); await page.locator('.menu .mi:not(.off)', { hasText: 'Document Type Definition' }).waitFor();
    await page.locator('.menu .mi', { hasText: 'XML Schema (XSD) Generation' }).click(); await until(page, () => document.getElementById('xw').open);
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('security types are listed alphabetically', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await page.evaluate(() => { DDO.add(M, 'sectype', { n: 'Zeta' }); DDO.add(M, 'sectype', { n: 'Alpha' }); commit(); });
    await page.click('#explorer [data-extab=dict]');
    await until(page, () => document.querySelector('#explorer [data-dd^="sectype:"]'));
    assert.deepStrictEqual(await page.locator('#explorer [data-dd^="sectype:"]').allTextContents().then(a => a.map(t => t.trim())), ['Alpha', 'Zeta']);
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('Ignore changes? has No as its default button (the Domain Editor, Cancel after typing)', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await page.evaluate(() => { DDO.add(M, 'domain', { n: 'Dom1', an: 'Dom1', cn: 'Dom1', t: 'CHAR(10)' }); commit(); });
    await page.click('#explorer [data-extab=dict]'); await app.evaluate(({ dialog }) => { globalThis.__asked = []; dialog.showMessageBox = async (_w, o) => { globalThis.__asked.push([o.message, o.buttons, o.defaultId]); return { response: 1 }; }; });
    await page.dblclick('#explorer [data-dd^="domain:"]'); await until(page, () => document.getElementById('dd').open);
    await page.fill('#dd-body input[data-f="an"], #dd-body input:not([type=checkbox]):not([type=radio])', 'Changed'); await page.click('#dd-cancel');
    await until(page, async () => true); await new Promise(r => setTimeout(r, 300));
    assert.deepStrictEqual(await app.evaluate(() => globalThis.__asked), [['Ignore changes?', ['Yes', 'No'], 1]]); assert.strictEqual(await page.evaluate(() => document.getElementById('dd').open), true, 'No keeps the editor');
    assert.deepStrictEqual(errs, []); await close(app);
  });
};
