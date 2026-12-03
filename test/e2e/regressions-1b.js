// Browser tests for earlier fixes. All names are invented.
const assert = require('assert');
const fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cancelEe, openDrop } = require('../helpers');

const model = (extra = {}) => ({ v: 2, target: 'postgres', name: 'Shop', views: [], r: [], e: [{ id: 'c', n: 'Cust', x: 80, y: 60, a: [{ id: 'c1', n: 'Cust Id', t: 'CHAR(10)', pk: true }, { id: 'c2', n: 'Code', dom: 'dm1' }] }, { id: 'o', n: 'Ord', x: 380, y: 60, a: [{ id: 'o1', n: 'Ord Id', t: 'CHAR(10)', pk: true }] }], domains: [{ id: 'dm1', n: 'Code Dom', an: 'Code', cn: 'code', t: 'CHAR(30)', d: 'Text of the domain' }], ...extra });
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const optionsDd = async (page, fn) => { await page.evaluate(() => CMDS.options()); await until(page, () => document.getElementById('opt').open); await page.selectOption('#opt-cat', 'dict'); await fn(); await page.click('#opt-ok'); await until(page, () => !document.getElementById('opt').open); };

module.exports = test => {
  test('Options > Data Dictionary shows the dictionary name beside a domain; Definition Updating rules a bound attribute\'s Definition', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    // the five controls are live; the default radio of Show name is <object_name>.<dictionary_name>, greyed until the box is ticked
    await page.evaluate(() => CMDS.options()); await until(page, () => document.getElementById('opt').open); await page.selectOption('#opt-cat', 'dict');
    const state = () => page.locator('#opt-page input').evaluateAll(l => l.map(x => [x.type, x.checked, x.disabled]));
    assert.deepStrictEqual((await state()).slice(0, 3), [['checkbox', false, false], ['radio', false, true], ['radio', true, true]]);
    assert.deepStrictEqual((await state()).slice(-3), [['radio', false, false], ['radio', false, false], ['radio', true, false]], 'Definition Updating: live, per attribute chosen');
    await page.click('#opt-cancel');
    // default: the plain name everywhere
    await page.evaluate(() => openEe('c', 'attrs')); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.locator('#ee [data-ar="1"][data-k=dom] option[value=dm1]').textContent(), 'Code Dom');
    await cancelEe(page);
    // ticked, default radio: Customer.Dict; the second radio: Dict.Customer
    await optionsDd(page, async () => { await page.check('#opt-page input[type=checkbox] >> nth=0'); assert.strictEqual(await page.isChecked('#opt-page input[type=radio] >> nth=1'), true, 'object_name.dictionary_name by default'); });
    assert.strictEqual(await page.evaluate(() => DDO.shown('Code Dom', OPTS.cur)), 'Code Dom.Main');
    await page.evaluate(() => openEe('c', 'attrs')); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.locator('#ee [data-ar="1"][data-k=dom] option[value=dm1]').textContent(), 'Code Dom.Main');
    await page.click('#ee [data-ae="1"]'); await until(page, () => document.getElementById('ae').open);
    assert.strictEqual(await page.locator('#ae [data-ap=dom] option[value=dm1]').textContent(), 'Code Dom.Main'); await page.click('#ae-cancel'); await cancelEe(page);
    await optionsDd(page, async () => { await page.check('#opt-page input[type=radio] >> nth=0'); });
    await page.evaluate(() => openEe('c', 'attrs')); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.locator('#ee [data-ar="1"][data-k=dom] option[value=dm1]').textContent(), 'Main.Code Dom'); await cancelEe(page);
    await page.click('#explorer [data-extab=dict]'); assert.ok((await page.locator('#explorer [data-dd^="domain:"]').first().textContent()).trim().startsWith('Code Dom') && !(await page.locator('#explorer [data-dd^="domain:"]').first().textContent()).includes('Main.'), 'the dictionary tree keeps the plain name');
    await optionsDd(page, async () => { await page.uncheck('#opt-page input[type=checkbox] >> nth=0'); });
    // Definition Updating on the bound attribute
    const defTab = async () => { await page.evaluate(() => openEe('c', 'attrs')); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-ae="1"]'); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Definition"]');
      return page.evaluate(() => { const t = document.querySelector('#ae [data-ap=d]'), c = document.querySelector('#ae [data-aov=d]'); return { text: t.value, ro: t.disabled, box: c ? [c.checked, c.disabled] : null }; }); };
    const leave = async () => { await page.click('#ae-cancel'); await cancelEe(page); };
    assert.deepStrictEqual(await defTab(), { text: 'Text of the domain', ro: true, box: [false, false] }, 'per attribute (default): the box is free and unticked');
    await page.check('#ae [data-aov=d]'); assert.strictEqual(await page.inputValue('#ae [data-ap=d]'), 'Text of the domain', 'ticking starts from the domain text'); assert.strictEqual(await page.locator('#ae [data-ap=d]').isDisabled(), false); await leave();
    await optionsDd(page, async () => { await page.check('#opt-page input[name=ddu] >> nth=1'); });
    assert.deepStrictEqual(await defTab(), { text: 'Text of the domain', ro: true, box: null }, 'Disallow: the domain text, read-only, no box'); await leave();
    await optionsDd(page, async () => { await page.check('#opt-page input[name=ddu] >> nth=0'); });
    assert.deepStrictEqual(await defTab(), { text: 'Text of the domain', ro: false, box: [true, true] }, 'Allow: editable, the box ticked and greyed');
    await page.fill('#ae [data-ap=d]', 'Own text'); await page.click('#ae-ok'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e[0].a[1].d), 'Own text');
    // an attribute with no domain is untouched by the choice
    await page.evaluate(() => openEe('o', 'attrs')); await until(page, () => document.getElementById('ee').open); await page.click('#ee [data-ae="0"]'); await until(page, () => document.getElementById('ae').open); await page.click('#ae [data-aet="Definition"]');
    assert.strictEqual(await page.locator('#ae [data-aov=d]').count(), 0); assert.strictEqual(await page.locator('#ae [data-ap=d]').isDisabled(), false); await leave();
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('Generate Physical Model page 4 reads without a final period; an existing domain\'s editor is captioned Edit Domain', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    assert.strictEqual(await page.evaluate(() => PW_T.p4), 'Default storage for all tables and indexes.');
    await page.click('#explorer [data-extab=dict]'); await page.dblclick('#explorer [data-dd^="domain:"]'); await until(page, () => document.getElementById('dd').open);
    assert.strictEqual(await page.locator('#dd-title').textContent(), 'Edit Domain'); await page.click('#dd-cancel');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('Edit Submodel: Inherit Objects Added to Nested Submodels and Place New Objects Near Existing Objects work from the dialog', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    const ids = i => page.evaluate(i => M.diagrams[i].objs.map(o => [o.id, o.x, o.y]), i);
    // Place New Objects Near: a sub model of Cust, then Edit adding Ord with the box ticked
    await page.evaluate(() => { multi.clear(); sel = 'c'; CMDS.smCreate(); }); await until(page, () => document.getElementById('smq').open);
    await page.fill('#smq-name', 'Near1'); await page.click('#smq-ok'); await until(page, () => (M.diagrams || []).length === 1);
    await page.evaluate(() => CMDS.smEdit()); await until(page, () => document.getElementById('sm').open);
    assert.strictEqual(await page.isChecked('#sm-near'), false, 'the box starts unticked'); await page.check('#sm-near'); await page.locator('#sm-list [data-sm=o]').check(); await page.click('#sm-ok'); await until(page, () => !document.getElementById('sm').open);
    const [c, o] = await ids(0); assert.strictEqual(o[1], c[1], 'the same x as Cust'); assert.ok(o[2] > c[2] + 20, 'under Cust: ' + o[2]);
    await page.evaluate(() => CMDS.smEdit()); await until(page, () => document.getElementById('sm').open); assert.strictEqual(await page.isChecked('#sm-near'), false, 'not sticky'); await page.click('#sm-cancel');
    // Inherit: tick it on the parent; a nested sub model made under it with Ord in it adds Ord to the parent; without the box the parent keeps its own
    await page.evaluate(() => { M.diagrams = []; curDg = null; commit(); multi.clear(); sel = 'c'; CMDS.smCreate(); }); await until(page, () => document.getElementById('smq').open);
    await page.fill('#smq-name', 'Par1'); await page.click('#smq-ok'); await until(page, () => M.diagrams.length === 1);
    await page.evaluate(() => CMDS.smEdit()); await until(page, () => document.getElementById('sm').open); await page.check('#sm-inherit'); await page.click('#sm-ok'); await until(page, () => !document.getElementById('sm').open);
    assert.strictEqual(await page.evaluate(() => M.diagrams[0].inh), true);
    await page.evaluate(() => { multi.clear(); sel = null; CMDS.smCreate(); }); await until(page, () => document.getElementById('sm').open); await page.fill('#sm-name', 'Kid1');
    assert.strictEqual(await page.locator('#sm-list [data-sm]').count(), 2, 'the nested editor offers the whole model');
    await page.locator('#sm-list [data-sm=o]').check(); await page.click('#sm-ok'); await until(page, () => !document.getElementById('sm').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.diagrams.map(d => [d.n, d.objs.map(x => x.id)]), validate(M)]), [[['Par1', ['c', 'o']], ['Kid1', ['o']]], null]);
    await page.evaluate(() => { M.diagrams = []; curDg = null; commit(); multi.clear(); sel = 'c'; CMDS.smCreate(); }); await until(page, () => document.getElementById('smq').open);
    await page.fill('#smq-name', 'Par2'); await page.click('#smq-ok'); await until(page, () => M.diagrams.length === 1);
    await page.evaluate(() => { multi.clear(); sel = null; CMDS.smCreate(); }); await until(page, () => document.getElementById('sm').open); await page.fill('#sm-name', 'Kid2');
    assert.strictEqual(await page.locator('#sm-list [data-sm]').count(), 1, 'without the box the nested editor offers only the parent\'s objects');
    await page.click('#sm-cancel'); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('Export File > XML File > Document Type Definition writes <Model>.dtd and says nothing; Export Diagram Metadata stays greyed', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); const out = path.join(tmp(), 'Shop.dtd');
    await app.evaluate(({ dialog }, f) => { globalThis.__save = []; dialog.showSaveDialog = async (_w, o) => { globalThis.__save.push(o.defaultPath); return { canceled: false, filePath: f }; }; }, out);
    await openDrop(page, 'exportFile');
    assert.strictEqual(await page.locator('.menu .mi.off', { hasText: 'Export Diagram Metadata' }).count(), 1);
    await page.locator('.menu .mi', { hasText: 'XML File' }).hover(); await page.locator('.menu .mi', { hasText: 'Document Type Definition' }).click();
    await new Promise(r => setTimeout(r, 400));
    const txt = fs.readFileSync(out, 'utf8'); assert.ok(txt.startsWith("<?xml version='1.0' ?>\r\n") && txt.includes('<!ELEMENT Shop\r\n   (Cust\r\n   |Ord\r\n)* >') && txt.includes('Cust.Code') && txt.endsWith('\r\n'), txt);
    assert.ok((await app.evaluate(() => globalThis.__save))[0].endsWith('Shop.dtd'), 'the default name is <Model>.dtd');
    assert.strictEqual(await page.evaluate(() => document.getElementById('toast').hidden), true, 'no message after a save');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('a comment is headed DOMAIN\\user  MM/DD/YYYY HH:MM:SS; the comment sync box is greyed with the reason', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await page.evaluate(() => { sel = 'c'; openComments('c'); }); await until(page, () => document.getElementById('cm').open);
    await page.fill('#cm-text', 'First note'); await page.click('#cm-add');
    assert.match(await page.locator('#cm-list .cm-h').first().textContent(), /^[^\\\s]+\\\S+  \d\d\/\d\d\/\d{4} \d\d:\d\d:\d\d$/);
    assert.deepStrictEqual(await page.locator('#cm-sync').evaluate(x => [x.disabled, x.checked, x.parentElement.textContent.trim(), x.parentElement.title]), [true, false, 'Sync comments (not available in this version)', 'Not available in this version.']);
    await page.click('#cm-ok'); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('adding one table to a view six times gives P3, P31, P312, P3123, P31234, P312345; Animal gives An, Ani, Anim, Anima', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model({ e: [{ id: 'p', n: 'P3', x: 10, y: 10, a: [{ id: 'p1', n: 'P3 Id', t: 'CHAR(10)', pk: true }] }, { id: 'n', n: 'Animal', x: 300, y: 10, a: [{ id: 'n1', n: 'Animal Id', t: 'CHAR(10)', pk: true }] }], domains: [] }));
    await page.evaluate(() => { M.views.push({ id: 'v1', n: 'View1', tb: [], vc: [], x: 10, y: 200 }); commit(); openVe('v1'); }); await until(page, () => document.getElementById('vwe').open);
    for (const [id, n] of [['p', 6], ['n', 4]]) for (let i = 0; i < n; i++) { await page.selectOption('#vwe-body select[data-vl=avail]', id); await page.click('#vwe-body [data-vb=add]'); }
    assert.deepStrictEqual(await page.locator('#vwe-body input[data-va]').evaluateAll(l => l.map(x => x.value)), ['P3', 'P31', 'P312', 'P3123', 'P31234', 'P312345', 'An', 'Ani', 'Anim', 'Anima']);
    await page.click('#vwe-cancel'); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('Create Submodel with nothing selected opens the full dialog at once; with an object selected the small name dialog', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    await page.evaluate(() => { multi.clear(); sel = null; CMDS.smCreate(); }); await until(page, () => document.getElementById('sm').open);
    assert.deepStrictEqual(await page.evaluate(() => [document.getElementById('smq').open, document.getElementById('sm-title').textContent]), [false, 'Create Submodel']);
    assert.strictEqual(await page.locator('#sm-tabs button').count(), 6, 'its six tabs'); await page.click('#sm-cancel');
    await page.evaluate(() => { multi.clear(); sel = 'c'; CMDS.smCreate(); }); await until(page, () => document.getElementById('smq').open);
    assert.strictEqual(await page.evaluate(() => document.getElementById('sm').open), false); await page.click('#smq-cancel'); assert.deepStrictEqual(errs, []); await close(app);
  });

  test('the view Permissions tab is a grid (Property, INSERT, SELECT, UPDATE, DELETE, REFERENCES) with Users and Roles rows, Grant and Revoke, a legend', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const view = { id: 'v1', n: 'View1', tb: [], vc: [], x: 10, y: 200 };
    await load(page, model({ dbroles: [{ id: 'r1', n: 'Readers' }], dbusers: [{ id: 'u1', n: 'ann' }], views: [view] }));
    await page.evaluate(() => openVe('v1', 'perm')); await until(page, () => document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.locator('#vwe-body table.vp thead th').allTextContents(), ['Property', 'INSERT', 'SELECT', 'UPDATE', 'DELETE', 'REFERENCES']);
    assert.deepStrictEqual(await page.locator('#vwe-body .vp-g th').allTextContents().then(a => a.map(t => t.replace(/^\S+\s/, ''))), ['Users', 'Roles']);
    assert.strictEqual(await page.locator('#vwe-body .vp-gi button:not([disabled])').count(), 0, 'Grant and Revoke wait for a selection');
    assert.deepStrictEqual(await page.locator('#vwe-body .vp-gi button').allTextContents(), ['Grant', 'Revoke', 'Clear']);
    assert.ok((await page.textContent('#vwe-body .vp-l')).includes('Granted') && (await page.textContent('#vwe-body .vp-l')).includes('Revoked'), 'a legend');
    assert.strictEqual(await page.locator('#vwe-body input[type=checkbox]').evaluate(x => [x.disabled, x.parentElement.textContent.trim()]).then(a => a.join('|')), 'true|Show inherited permissions');
    await page.click('#vwe-body [data-vpg=users]'); await page.click('#vwe-body [data-vpg=roles]');
    // a user name selects its row; Grant; then one cell and Revoke; a column heading selects a column
    await page.click('#vwe-body th.vp-n:has-text("ann")'); await page.click('#vwe-body [data-vb=pgrant]');
    await page.click('#vwe-body [data-vph=REFERENCES]'); await page.click('#vwe-body [data-vb=prevoke]');
    await page.click('#vwe-body tr:has(th:has-text("Readers")) [data-vpc$=":DELETE"]'); await page.click('#vwe-body [data-vb=pgrant]');
    assert.deepStrictEqual(await page.locator('#vwe-body td.vp-c').allTextContents(), ['\u2714', '\u2714', '\u2714', '\u2714', '\u2718', '', '', '', '\u2714', '\u2718']);
    await page.click('#vwe-ok'); await until(page, () => !document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.views[0].gr.map(g => [g.to, g.k, g.priv, g.rv]), validate(M)]), [[['ann', 'user', ['INSERT', 'SELECT', 'UPDATE', 'DELETE'], ['REFERENCES']], ['Readers', undefined, ['DELETE'], ['REFERENCES']]], null]);
    // reopened: the cells show what was saved; Clear takes a permission away, and an emptied grantee is dropped
    await page.evaluate(() => openVe('v1', 'perm')); await until(page, () => document.getElementById('vwe').open);
    assert.strictEqual(await page.locator('#vwe-body td.vp-c').count(), 10, 'groups with grants open by themselves');
    await page.click('#vwe-body th.vp-n:has-text("Readers")'); await page.click('#vwe-body [data-vb=pclear]'); await page.click('#vwe-ok'); await until(page, () => !document.getElementById('vwe').open);
    assert.deepStrictEqual(await page.evaluate(() => M.views[0].gr.map(g => g.to)), ['ann']);
    assert.deepStrictEqual(errs, []); await close(app);
  });
};
