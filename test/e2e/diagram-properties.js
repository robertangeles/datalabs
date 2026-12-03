// Browser tests for Diagram Properties and Model Properties (Model ribbon > Options).
const assert = require('assert');
const { launch, stub, tmp, until, cmd } = require('../helpers');

const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + 'k', n: 'Id', t: 'INTEGER', pk: true }] });
const MODEL = () => ({ v: 2, target: 'sqlserver', views: [], r: [], e: [E('cu', 'Customer', 80, 80), E('or', 'Orders', 380, 80)] });
const setModel = (page, model, file) => page.evaluate(([m, f]) => { load(m, f || null, true); }, [model, file || null]);
const tabs = (page, sel = '#mp-tabs') => page.locator(`${sel} button`).allTextContents();
const open = async (page, c) => { await cmd(page, c); await until(page, () => document.getElementById('mp').open); };
const ok = async page => { await page.click('#mp-ok'); await until(page, () => !document.getElementById('mp').open); };
const root = async (page, want) => { for (let i = 0; i < 40; i++) { const t = await page.locator('#explorer .ex-root b').first().textContent(); if (t === want) return t; await new Promise(r => setTimeout(r, 50)); } return page.locator('#explorer .ex-root b').first().textContent(); }; // (the explorer redraws a moment after the edit)
const close = async (app, errs) => { assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const YEAR = String(new Date().getFullYear());

module.exports = test => {
  test('props1: Diagram Properties is on the Govern ribbon (Options group) with the tabs Information, Description, Custom Property Bindings; Name is the file name, the copyright year the current year', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL(), '/tmp/work/S2.erm');
    assert.deepStrictEqual(await page.evaluate(() => ['diagramProps', 'modelProps'].map(c => { const b = document.querySelector(`#bar [data-cmd=${c}]`); return b && [b.closest('.rp').dataset.tab, b.closest('.rg').dataset.g]; })), [['govern', 'govern.options'], ['govern', 'govern.options']], 'both buttons sit on the Govern tab, with Model Options');
    await open(page, 'diagramProps');
    assert.strictEqual(await page.locator('#mp-title').textContent(), 'Diagram Properties');
    assert.deepStrictEqual(await tabs(page), ['Information', 'Description', 'Custom Property Bindings']);
    assert.strictEqual(await page.inputValue('#mp [data-mp=name]'), 'S2.erm', 'Name defaults to the file name');
    for (const k of ['au', 'co', 've', 'cr']) assert.strictEqual(await page.inputValue(`#mp [data-mp=${k}]`), '', `${k} starts empty`);
    assert.strictEqual(await page.inputValue('#mp [data-mp=cy]'), YEAR, 'Copyright year defaults to the current year');
    assert.deepStrictEqual(await page.locator('#mp .two label').evaluateAll(l => l.map(x => x.firstChild.textContent.trim())), ['Copyright:', 'Copyright owner:']);
    await page.click('#mp [data-mt=desc]'); assert.strictEqual(await page.inputValue('#mp [data-mp=desc]'), '', 'Description starts empty'); assert.ok((await page.locator('#mp label').first().textContent()).startsWith('Diagram Description'));
    await page.click('#mp [data-mt=att]'); assert.strictEqual(await page.locator('#mp .bp th').allTextContents().then(t => t.join('|')), 'Custom Property|Value|Data Type|Dictionary|Type', 'the bound-attachment grid');
    assert.deepStrictEqual(await page.locator('#mp .bp b').allTextContents(), ['Available Custom Properties']);
    await ok(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.name, M.au, M.co, M.ve, M.cy, M.cr, M.desc, M.ab]), [undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined], 'OK without a change stores nothing: the name still follows the file name');
    assert.strictEqual(await root(page, 'S2.erm'), 'S2.erm', 'the explorer root is the file name');
    await close(app, errs);
  });

  test('props2: typed values reach the explorer root, the title block, the script header and the report; Cancel after a change asks "Discard all the changes?"', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL(), '/tmp/work/S2.erm');
    await open(page, 'diagramProps');
    await page.fill('#mp [data-mp=name]', 'HarbourModel'); await page.fill('#mp [data-mp=au]', 'Ann Author'); await page.fill('#mp [data-mp=co]', 'Acme Ltd'); await page.fill('#mp [data-mp=ve]', 'v9.9'); await page.fill('#mp [data-mp=cy]', '2031'); await page.fill('#mp [data-mp=cr]', 'All rights reserved Acme');
    await page.click('#mp [data-mt=desc]'); await page.fill('#mp [data-mp=desc]', 'Diagram description text Acme');
    // Cancel after a change: the question; No keeps the dialog, Yes discards
    await stub(app, 'showMessageBox', { response: 1 }); await page.click('#mp-cancel'); await new Promise(r => setTimeout(r, 300));
    assert.strictEqual(await page.evaluate(() => document.getElementById('mp').open), true, 'No: the dialog stays');
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#mp-cancel'); await until(page, () => !document.getElementById('mp').open);
    assert.strictEqual(await page.evaluate(() => M.name), undefined, 'Yes: nothing was applied');
    await open(page, 'diagramProps'); assert.strictEqual(await page.inputValue('#mp [data-mp=name]'), 'S2.erm', 'and the dialog starts from the model again'); await page.click('#mp-cancel'); await until(page, () => !document.getElementById('mp').open); // (no change: no question)
    await open(page, 'diagramProps');
    await page.fill('#mp [data-mp=name]', 'HarbourModel'); await page.fill('#mp [data-mp=au]', 'Ann Author'); await page.fill('#mp [data-mp=co]', 'Acme Ltd'); await page.fill('#mp [data-mp=ve]', 'v9.9'); await page.fill('#mp [data-mp=cy]', '2031'); await page.fill('#mp [data-mp=cr]', 'All rights reserved Acme');
    await page.click('#mp [data-mt=desc]'); await page.fill('#mp [data-mp=desc]', 'Diagram description text Acme'); const h0 = await page.evaluate(() => hi); await ok(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.name, M.au, M.co, M.ve, M.cy, M.cr, M.desc]), ['HarbourModel', 'Ann Author', 'Acme Ltd', 'v9.9', 2031, 'All rights reserved Acme', 'Diagram description text Acme']);
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step');
    assert.strictEqual(await root(page, 'HarbourModel'), 'HarbourModel', 'the Model Explorer root is the diagram name');
    // the title block
    await page.evaluate(() => { DOB.addTitle(M, { x: 40, y: 300 }, {}, '2026-11-18'); commit(); draw(); });
    const tb = await page.locator('#cv g[data-dk=title]').evaluate(g => [...g.querySelectorAll('text')].map(t => t.textContent.replace(/\s+/g, ' ').trim()));
    for (const t of ['HarbourModel', 'S2', 'Main Model', 'Ann Author', 'Acme Ltd', 'v9.9', 'Modified:  11/18/2026', 'Copyright (c)  2031 All rights reserved Acme']) assert.ok(tb.some(x => x.replace(/\s+/g, ' ') === t.replace(/\s+/g, ' ') || x.includes(t.replace(/\s+/g, ' '))), 'the title block shows ' + t + ' in ' + JSON.stringify(tb));
    assert.ok(!tb.some(x => x.includes('Diagram description')), 'the description is not on the title block');
    // the Generate Database header: the app version, Model, Company, Author
    const head = (await page.evaluate(() => gdQuickScript())).split('\n').slice(0, 8);
    assert.strictEqual(head[1], ' * Archos DataLabs ' + require('../../package.json').version); assert.deepStrictEqual(head.filter(l => /^ \* (Model|Company|Author):/.test(l)), [' * Model:    HarbourModel', ' * Company:  Acme Ltd', ' * Author:   Ann Author']);
    assert.ok(!head.some(l => /v9\.9|2031|description/.test(l)), 'Version, Copyright and Description are not written');
    // the report
    const site = await page.evaluate(() => RP.buildSite(M, { ...RP.reportDefaults(M), objs: ['model'], props: ['dg.name', 'dg.author', 'dg.company', 'dg.version', 'dg.copyOwner', 'dg.copyYear'] }).map(f => f.text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ')).join(' '));
    for (const t of ['Project : HarbourModel', 'Author Name : Ann Author', 'Organization : Acme Ltd', 'Version : v9.9', 'Copyright : 2031 All rights reserved Acme', 'Description : Diagram description text Acme']) assert.ok(site.includes(t), 'report: ' + t);
    // undo and a file round trip
    const back = await page.evaluate(() => { const t = JSON.stringify(rootOf(M)); if (validate(JSON.parse(t))) throw new Error('invalid'); load(JSON.parse(t), '/tmp/work/S2.erm', true); return [M.name, M.au, M.co, M.ve, M.cy, M.cr, M.desc]; });
    assert.deepStrictEqual(back, ['HarbourModel', 'Ann Author', 'Acme Ltd', 'v9.9', 2031, 'All rights reserved Acme', 'Diagram description text Acme'], 'saved and reopened');
    assert.strictEqual(await root(page, 'HarbourModel'), 'HarbourModel');
    await close(app, errs);
  });

  test('props3: Diagram Properties refuses a bad year and survives hostile text; clearing the name goes back to the file name', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); await page.evaluate(() => { window.__x = 0; });
    await setModel(page, MODEL(), '/tmp/work/S2.erm'); await open(page, 'diagramProps');
    await page.fill('#mp [data-mp=cy]', '99'); await page.click('#mp-ok'); assert.ok(/four-digit year/.test(await page.locator('#mp-err').textContent()), 'a year that is not four digits is refused'); assert.strictEqual(await page.evaluate(() => document.getElementById('mp').open), true);
    await page.fill('#mp [data-mp=cy]', '2030');
    const bad = '<img src=x onerror="window.__x=1"><script>window.__x=2</script>';
    await page.fill('#mp [data-mp=name]', bad); await page.fill('#mp [data-mp=au]', bad); await page.fill('#mp [data-mp=co]', '*/ DROP TABLE x; /*'); await ok(page);
    assert.strictEqual(await root(page, bad), bad, 'the explorer shows the name as text'); assert.strictEqual(await page.locator('#explorer img[src=x]').count(), 0, 'no element was made from it');
    await page.evaluate(() => { DOB.addTitle(M, { x: 40, y: 300 }, {}, '2026-11-18'); commit(); draw(); }); assert.strictEqual(await page.locator('#cv g[data-dk=title] img').count(), 0, 'nor in the title block');
    const s = await page.evaluate(() => gdQuickScript()); assert.ok(!/DROP TABLE x; \/\*/.test(s.split('*/')[0]), 'a comment end in the company cannot leave the header'); assert.strictEqual(await page.evaluate(() => window.__x), 0, 'nothing ran');
    await open(page, 'diagramProps'); assert.strictEqual(await page.inputValue('#mp [data-mp=name]'), bad, 'the dialog shows it as a value'); await page.fill('#mp [data-mp=name]', ''); await ok(page);
    assert.strictEqual(await page.evaluate(() => M.name), undefined, 'an emptied name is not stored');
    assert.strictEqual(await root(page, 'S2.erm'), 'S2.erm', 'the root is the file name again');
    await close(app, errs);
  });

  test('props4: a logical model has Security Information and Custom Property Bindings; binding a custom property stores it on the model and an unbound one is gone from the dialog', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, { ...MODEL(), atypes: [{ id: 'at', n: 'AttDiagram', use: ['Diagram', 'Model'] }], atts: [{ id: 'a1', ty: 'at', n: 'Owner', vt: 'text', v: 'dflt' }], sectypes: [{ id: 'st', n: 'Sec' }], secprops: [{ id: 'sp', ty: 'st', n: 'Level', vt: 'text', v: 'x' }] });
    await open(page, 'modelProps'); assert.strictEqual(await page.locator('#mp-title').textContent(), 'Model Properties');
    assert.deepStrictEqual(await tabs(page), ['Security Information', 'Custom Property Bindings'], 'a logical model: two tabs');
    assert.deepStrictEqual(await page.locator('#mp .bp th').allTextContents(), ['Property', 'Value', 'Dictionary', 'Type']); assert.deepStrictEqual(await page.locator('#mp .bp b').allTextContents(), ['Available Security Properties']);
    await page.click('#mp [data-bp="sel:sp"]'); await page.click('#mp [data-bp=add]'); assert.strictEqual(await page.locator('#mp .bp tr[data-bp^=row]').count(), 1, 'the security property is bound');
    await page.click('#mp [data-mt=att]'); assert.deepStrictEqual(await page.locator('#mp .bp b').allTextContents(), ['Available Custom Properties']); await page.click('#mp [data-bp="sel:a1"]'); await page.click('#mp [data-bp=add]');
    await page.fill('#mp [data-bpv=a1]', 'new value'); await ok(page);
    assert.deepStrictEqual(await page.evaluate(() => [M.lp, M.ab]), [{ ab: [{ id: 'a1', v: 'new value' }], sv: [{ id: 'sp' }] }, undefined], 'bound to the logical model, not to the diagram');
    await open(page, 'diagramProps'); await page.click('#mp [data-mt=att]'); assert.strictEqual(await page.locator('#mp .bp tr[data-bp^=row]').count(), 0, 'the diagram has its own bindings'); await page.click('#mp-cancel'); await until(page, () => !document.getElementById('mp').open);
    await open(page, 'modelProps'); await page.click('#mp [data-mt=att]'); await page.click('#mp [data-bp="row:a1"]'); await page.click('#mp [data-bp=del]'); await ok(page);
    assert.deepStrictEqual(await page.evaluate(() => M.lp), { sv: [{ id: 'sp' }] }, 'unbound');
    await close(app, errs);
  });

  test('props5: a physical model has PreSQL & PostSQL (Generate ticked) and Name Handling (read-only); the script writes PreSQL first and PostSQL last', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL()); await cmd(page, 'levelPhysical');
    await open(page, 'modelProps');
    assert.deepStrictEqual(await tabs(page), ['Security Information', 'Custom Property Bindings', 'PreSQL & PostSQL', 'Name Handling'], 'a physical model: four tabs');
    await page.click('#mp [data-mt=sql]');
    assert.strictEqual(await page.isChecked('#mp [data-mp=gen]'), true, 'Generate is ticked by default'); assert.deepStrictEqual(await page.locator('#mp .mp-sql .ee-tabs button').allTextContents(), ['PreSQL', 'PostSQL']);
    await page.fill('#mp [data-mp=pre]', 'PRE_SCRIPT_MODEL;'); await page.click('#mp [data-ms=post]'); await page.fill('#mp [data-mp=post]', 'POST_SCRIPT_MODEL;'); await page.click('#mp [data-ms=pre]'); assert.strictEqual(await page.inputValue('#mp [data-mp=pre]'), 'PRE_SCRIPT_MODEL;', 'each sub-tab keeps its text');
    await page.click('#mp [data-mt=nh]');
    assert.deepStrictEqual(await page.locator('#mp fieldset legend').allTextContents(), ['Name Handling Options Applied to The Model']);
    assert.deepStrictEqual(await page.locator('#mp fieldset input').evaluateAll(l => l.map(i => [i.value, i.readOnly, i.disabled])), [['Preserve spaces', true, true], ['Preserve case', true, true], ['Preserve invalid characters', true, true]], 'three greyed read-only strings');
    assert.deepStrictEqual(await page.locator('#mp fieldset label').allTextContents().then(t => t.length), 3);
    await ok(page);
    assert.deepStrictEqual(await page.evaluate(() => M.pp), { pre: 'PRE_SCRIPT_MODEL;', post: 'POST_SCRIPT_MODEL;' }, 'stored on the physical model (Generate ticked: nothing else)');
    const s = await page.evaluate(() => gdQuickScript()), at = x => s.indexOf(x);
    assert.ok(at(' */') < at('PRE_SCRIPT_MODEL;') && at('PRE_SCRIPT_MODEL;') < at('Table: Customer'), 'PreSQL after the header, before the first table'); assert.ok(s.trimEnd().endsWith('POST_SCRIPT_MODEL;'), 'PostSQL last');
    await open(page, 'modelProps'); await page.click('#mp [data-mt=sql]'); await page.uncheck('#mp [data-mp=gen]'); await ok(page);
    assert.strictEqual((await page.evaluate(() => gdQuickScript())).includes('PRE_SCRIPT_MODEL'), false, 'Generate unticked: neither is written'); assert.strictEqual(await page.evaluate(() => M.pp.off), true);
    // the logical model has its own properties: none of this
    await cmd(page, 'levelLogical'); await open(page, 'modelProps'); assert.deepStrictEqual(await tabs(page), ['Security Information', 'Custom Property Bindings']); await page.click('#mp-cancel'); await until(page, () => !document.getElementById('mp').open);
    assert.strictEqual(await page.evaluate(() => M.lp), undefined, 'the logical model is untouched');
    // a script refusing a statement the checks catch: the dialog says why and keeps the model
    await cmd(page, 'levelPhysical'); await open(page, 'modelProps'); await page.click('#mp [data-mt=sql]'); await page.fill('#mp [data-mp=pre]', 'SELECT 1 /*! DROP TABLE x */'); await page.click('#mp-ok');
    assert.ok(/executable|comment/.test(await page.locator('#mp-err').textContent()), 'an executable comment is refused with a reason'); assert.strictEqual(await page.evaluate(() => (M.pp || {}).pre), 'PRE_SCRIPT_MODEL;', 'and the model is as it was');
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#mp-cancel'); await until(page, () => !document.getElementById('mp').open);
    await close(app, errs);
  });

  test('props6: Name Handling shows what the Generate Physical Model wizard applied', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setModel(page, MODEL());
    await page.evaluate(() => { const o = PGEN.defaults(M); o.name = 'Phys'; o.platform = 'sqlserver'; o.spaces = 'underscore'; o.case = 'upper'; o.invalid = 'underscore'; const r = PGEN.generate(M, o); commit(); }); await cmd(page, 'levelPhysical');
    await open(page, 'modelProps'); await page.click('#mp [data-mt=nh]');
    assert.deepStrictEqual(await page.locator('#mp fieldset input').evaluateAll(l => l.map(i => i.value)), ['Replace with underscores _', 'Convert to upper case', 'Replace with underscores']);
    await page.click('#mp-cancel'); await until(page, () => !document.getElementById('mp').open); await close(app, errs);
  });
};
