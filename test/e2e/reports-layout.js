// Browser tests for the Generate Reports wizard, the Layout menu and Layout Properties, and the macro samples/prompt/explorer tab.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, toast, rwFinish, openDrop } = require('../helpers');

const model = () => {
  const E = (id, n, x, y, extra = {}) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, { id: id + '_s', n: 'Status', t: 'CHAR(10)' }], ...extra });
  const M = { v: 2, target: 'postgres', name: 'Shop', views: [], e: [E('cu', 'Customer', 0, 0, { d: 'Buyers <b>bold</b>', note: 'Keep <i>this</i> note' }), E('co', 'Customer Order', 0, 0), E('ol', 'Order Line', 0, 0)], r: [] };
  require('../../model.js').addRel(M, 'cu', 'co', {}); require('../../model.js').addRel(M, 'co', 'ol', {});
  return M;
};
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const menuItem = async (page, drop, label) => { await openDrop(page, drop); await page.click(`.menu .mi:has-text("${label}")`); };

module.exports = test => {
  test('layout1: the Layout menu has its items and each style places the boxes without overlap; one undo step', async () => {
    const { app, page } = await launch(tmp(), { panel: false, msgbox: [0] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    await openDrop(page, 'layout');
    assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['Circular Layout', 'Hierarchical', 'Orthogonal Layout', 'Symmetrical Layout', 'Tree Layout', 'Global Layout', 'Increment Layout', 'Layout Properties…']);
    await page.keyboard.press('Escape');
    const pos = () => page.evaluate(() => Object.fromEntries(M.e.map(e => [e.id, [e.x, e.y]])));
    await menuItem(page, 'layout', 'Tree Layout');
    let p = await pos(); assert.ok(p.cu[0] === p.co[0] && p.co[0] === p.ol[0] && p.cu[1] < p.co[1] && p.co[1] < p.ol[1], 'Tree: a vertical chain ' + JSON.stringify(p));
    assert.deepStrictEqual(await page.evaluate(() => M.r.map(r => r.ls)), ['straight', 'straight'], 'Tree draws straight lines');
    await menuItem(page, 'layout', 'Circular Layout');
    p = await pos(); assert.ok(p.cu[1] < p.co[1] && p.cu[1] < p.ol[1], 'Circular: customer on top');
    await menuItem(page, 'layout', 'Orthogonal Layout'); assert.deepStrictEqual(await page.evaluate(() => M.r.map(r => r.ls)), ['elbow', 'elbow'], 'Orthogonal draws right-angle lines');
    await menuItem(page, 'layout', 'Symmetrical Layout'); await menuItem(page, 'layout', 'Hierarchical');
    p = await pos(); assert.ok(p.cu[1] < p.co[1] && p.co[1] < p.ol[1], 'Hierarchical: top to bottom');
    assert.strictEqual(await page.evaluate(() => M.lay.style), 'hierarchical');
    await menuItem(page, 'layout', 'Tree Layout'); const tree = await pos();
    await cmd(page, 'undo'); assert.deepStrictEqual(await pos(), p, 'one undo reverts one layout'); await cmd(page, 'redo'); assert.deepStrictEqual(await pos(), tree);
    await menuItem(page, 'layout', 'Global Layout'); assert.ok((await toast(page)).includes('Global Layout applied to 3 objects'));
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('layout2: a layout of selected objects shows the partial-layout notice and moves only those', async () => {
    const { app, page } = await launch(tmp(), { panel: false, msgbox: [0] });
    await load(page, model());
    await page.evaluate(() => { M.e.forEach((e, i) => { e.x = 100 + i * 300; e.y = 100; }); multi.clear(); multi.add('cu'); multi.add('co'); draw(); });
    await menuItem(page, 'layout', 'Tree Layout'); await until(page, () => document.getElementById('lay-partial').open);
    assert.ok((await page.textContent('#lay-partial')).includes('Only the selected objects will be laid out. To lay out the whole submodel, click Cancel, clear the selection and apply the layout again. Click OK to lay out just the selected objects.'));
    assert.deepStrictEqual(await page.locator('#lay-partial menu button').allTextContents(), ['OK', 'Cancel', 'Help']);
    await page.click('#lay-partial-cancel'); assert.strictEqual(await page.evaluate(() => M.e[0].x), 100, 'Cancel changes nothing');
    await menuItem(page, 'layout', 'Tree Layout'); await until(page, () => document.getElementById('lay-partial').open); await page.click('#lay-partial-ok');
    await until(page, () => /applied to 2 objects/.test(document.getElementById('toast').textContent));
    const p = await page.evaluate(() => Object.fromEntries(M.e.map(e => [e.id, [e.x, e.y]])));
    assert.deepStrictEqual(p.ol, [700, 100], 'the unselected entity did not move'); assert.strictEqual(p.cu[0], 100, 'the selection starts where it was (top left of its box)'); assert.ok(p.co[1] > p.cu[1] && p.co[0] === p.cu[0]);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('layout3: Layout Properties has eight tabs with their defaults; OK saves, Defaults and Reset work; the values survive reload of the model', async () => {
    const { app, page } = await launch(tmp(), { panel: false, msgbox: [0] });
    await load(page, model());
    await menuItem(page, 'layout', 'Layout Properties'); await until(page, () => document.getElementById('lp').open);
    assert.deepStrictEqual(await page.locator('#lp-tabs button').allTextContents(), ['General', 'Disconnected', 'Circular', 'Hierarchical', 'Orthogonal', 'Symmetric', 'Tree', 'Routing']);
    assert.deepStrictEqual(await page.locator('#lp menu button').allTextContents(), ['OK', 'Cancel', 'Apply', 'Layout', 'Reset', 'Defaults', 'Help']);
    const val = key => page.evaluate(k => { const i = document.querySelector(`#lp-body [data-lp="${k}"]`); return i.type === 'checkbox' ? i.checked : i.value; }, key);
    assert.deepStrictEqual([await val('gen.l'), await val('gen.edgeH'), await val('gen.deep')], ['20', '12', false]);
    assert.strictEqual(await page.locator('#lp-body input[name=lp-gen-fit]:checked').getAttribute('value'), 'canvas', 'Fit To Canvas');
    await page.click('#lp-tabs [data-lptab=hier]'); assert.deepStrictEqual([await val('hier.hC'), await val('hier.hP'), await val('hier.vC'), await val('hier.multi'), await val('hier.varLevel')], ['20', '100', '50', '8', true]);
    assert.strictEqual(await page.locator('#lp-body input[name=lp-hier-orient]:checked').getAttribute('value'), 'tb');
    await page.click('#lp-tabs [data-lptab=tree]'); assert.deepStrictEqual([await val('tree.n1'), await val('tree.vE'), await val('tree.within')], ['40', '12', true]);
    await page.click('#lp-tabs [data-lptab=orth]'); assert.deepStrictEqual([await val('orth.hN'), await val('orth.hE'), await val('orth.side')], ['20', '60', '250']);
    await page.click('#lp-tabs [data-lptab=hier]'); await page.check('#lp-body input[name=lp-hier-orient][value=lr]');
    await page.click('#lp-reset'); assert.strictEqual(await page.locator('#lp-body input[name=lp-hier-orient]:checked').getAttribute('value'), 'tb', 'Reset: the values when the dialog opened');
    await page.check('#lp-body input[name=lp-hier-orient][value=lr]'); await page.click('#lp-ok'); await until(page, () => !document.getElementById('lp').open);
    assert.deepStrictEqual(await page.evaluate(() => M.lay), { hier: { orient: 'lr' } }, 'only what differs from the defaults is saved');
    await menuItem(page, 'layout', 'Hierarchical'); const p = await page.evaluate(() => Object.fromEntries(M.e.map(e => [e.id, [e.x, e.y]])));
    assert.ok(p.cu[0] < p.co[0] && p.co[0] < p.ol[0], 'Left to Right: ' + JSON.stringify(p));
    await menuItem(page, 'layout', 'Layout Properties'); await page.click('#lp-defaults'); assert.strictEqual(await page.locator('#lp-body input[name=lp-hier-orient]:checked').count(), 0, 'Hierarchical tab is not shown on General');
    await page.click('#lp-tabs [data-lptab=hier]'); assert.strictEqual(await page.locator('#lp-body input[name=lp-hier-orient]:checked').getAttribute('value'), 'tb', 'Defaults');
    await page.click('#lp-cancel'); assert.strictEqual(await page.evaluate(() => M.lay.hier.orient), 'lr', 'Cancel keeps the saved values');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('reports1: Generate Reports has four pages with their options and defaults, and writes the HTML site with the entity Note', async () => {
    const dir = path.join(tmp(), 'rep'), { app, page } = await launch(tmp(), { panel: false, msgbox: [0] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    await page.evaluate(() => { sel = 'cu'; multi.clear(); }); await cmd(page, 'reports'); await until(page, () => document.getElementById('rw').open);
    // page 1
    const t1 = await page.textContent('#rw-body');
    for (const w of ['Generate HTML or RTF file', 'HTML report', 'RTF report', 'Report Directory', 'Wizard Quick Launch', 'Use saved Quick Launch settings.', 'Use Settings', 'Go!', 'Settings Only', 'Settings and Objects', 'Open the report when it is ready?', 'For large models, a faster HTML report can be used.', 'Use the faster version.']) assert.ok(t1.includes(w), w);
    assert.strictEqual(await page.locator('#rw-body input[name=rw-fmt]:checked').getAttribute('value'), 'html'); assert.strictEqual(await page.locator('#rw-body input[name=rw-open]:checked').getAttribute('value'), 'yes');
    assert.deepStrictEqual(await page.locator('#rw menu button:visible').allTextContents(), ['Cancel', 'Help', 'Back'.slice(0, 0) + 'Next', 'Finish'].filter(Boolean), 'Cancel Help Next Finish on page 1');
    await page.fill('#rw-dir', dir); await page.check('#rw-body input[name=rw-open][value=no]'); await page.click('#rw-next');
    // page 2: four tabs; the entity selected on the diagram is ticked; the property boxes start unticked
    assert.deepStrictEqual(await page.locator('#rw-body [data-rwtab]').allTextContents(), ['Diagram', 'Data Lineage', 'Data Dictionary', 'Security']);
    assert.deepStrictEqual(await page.locator('#rw-body [data-rwo^="e:"]').evaluateAll(c => c.map(x => [x.dataset.rwo, x.checked])), [['e:cu', true], ['e:co', false], ['e:ol', false]]);
    assert.deepStrictEqual(await page.locator('#rw-body [data-rwo]:checked').evaluateAll(c => c.map(x => x.dataset.rwo).filter(k => !/^(e|pt):/.test(k))), [], 'only the selected entity is ticked: nothing else on the tab');
    assert.strictEqual(await page.locator('#rw-body [data-rwp]:checked').count(), 0, 'every property box is unticked');
    const props = await page.locator('#rw-body [data-rwp]').evaluateAll(c => c.map(x => x.parentElement.textContent.trim())); // the property list
    for (const l of ['Name', 'Author', 'Company', 'CopyrightYear', 'Database Platform', 'Owner', 'Definition', 'Notes', 'Primary Keys', 'Check Constraints Summary', 'Storage', 'Find Usages', 'Transfer Details']) assert.ok(props.includes(l), l);
    await page.click('#rw-body [data-rwall=p1]'); await page.click('#rw-body [data-rwall=o1]'); assert.strictEqual(await page.locator('#rw-body [data-rwo^="e:"]:checked').count(), 3);
    await page.click('#rw-next');
    // page 3 (HTML): defaults
    assert.deepStrictEqual(await page.locator('#rw-body [data-rwi=type] option').allTextContents(), ['GIF', 'JPG', 'PNG'], 'Image Type: GIF JPG PNG'); assert.strictEqual(await page.locator('#rw-body [data-rws]:checked').count(), 0, 'no submodel image is ticked by default'); await page.check('#rw-body [data-rws=main]');
    assert.strictEqual(await page.locator('#rw-body [data-rwi=type]').inputValue(), 'jpg'); assert.deepStrictEqual(await page.locator('#rw-body [data-rwi=zoom],[data-rwi=quality]').evaluateAll(r => r.map(x => x.value)), ['100', '75']);
    for (const w of ['Submodel Image Options', 'Logo and Link Options', 'New Link', 'Report Title', 'Report Formatting', 'Preserve formatting', 'Wrap text', 'Include owner in tree']) assert.ok((await page.textContent('#rw-body')).includes(w), w);
    assert.strictEqual(await page.locator('#rw-body input[name=rw-fdef]:checked').getAttribute('value'), 'preserve'); assert.strictEqual(await page.locator('#rw-body [data-rwi=owner]').isChecked(), false);
    await page.click('#rw-next');
    // page 4
    assert.strictEqual(await page.locator('#rw-body [data-rwf=project]').inputValue(), 'Shop'); assert.strictEqual(await page.locator('#rw-body [data-rwf=copyright]').inputValue(), String(new Date().getFullYear()));
    for (const w of ['Project details for the report.', 'Author', 'Company', 'Version', 'Modified', 'Created', 'Save As ...', 'Rename', 'Delete']) assert.ok((await page.textContent('#rw-body')).includes(w), w);
    await page.fill('#rw-body [data-rwf=author]', 'Ann Author'); assert.ok(await page.locator('#rw-next').isHidden() && await page.locator('#rw-finish').isVisible());
    await rwFinish(page); await until(page, () => /Report Generation:/.test(document.getElementById('rw-title').textContent));
    const read = f => fs.readFileSync(path.join(dir, f), 'utf8');
    assert.ok(/<frameset/.test(read('index.htm')) && read('title.htm').includes('Ann Author') && read('tree.htm').includes('Content/Tbl_cu.htm'));
    const ent = read('Content/Tbl_cu.htm'); assert.ok(ent.includes('Keep <i>this</i> note') && ent.includes('Customer Attributes') && ent.includes('Buyers <b>bold</b>'), 'the Note and Definition are in the report');
    assert.ok(fs.existsSync(path.join(dir, 'Content/Tbl_cu_Attr.htm')) && fs.existsSync(path.join(dir, 'Images/Diagram_main.jpg')), 'attribute page and the diagram image');
    const jpg = fs.readFileSync(path.join(dir, 'Images/Diagram_main.jpg')); assert.ok(jpg[0] === 0xff && jpg[1] === 0xd8, 'a real JPEG');
    assert.deepStrictEqual(errs, []);
    // generating again into the same folder asks (default No)
    await page.click('#rw-close'); await cmd(page, 'reports'); await page.fill('#rw-dir', dir); await page.check('#rw-body input[name=rw-open][value=no]'); await page.click('#rw-finish'); await until(page, () => document.getElementById('rw-overwrite').open);
    assert.ok((await page.textContent('#rw-overwrite')).includes('already exists. Overwrite it?')); assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'rw-no');
    await page.click('#rw-no'); assert.ok(await page.evaluate(() => document.getElementById('rw').open), 'No keeps the wizard open');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('reports2: the RTF report (title page, page breaks) and Quick Launch settings saved with the model', async () => {
    const dir = path.join(tmp(), 'rtf'), { app, page } = await launch(tmp(), { panel: false, msgbox: [0] });
    await load(page, model());
    await cmd(page, 'reports'); await until(page, () => document.getElementById('rw').open);
    await page.fill('#rw-dir', dir); await page.check('#rw-body input[name=rw-open][value=no]'); await page.check('#rw-body input[name=rw-fmt][value=rtf]'); await page.click('#rw-next');
    assert.strictEqual(await page.locator('#rw-body [data-rwo]:checked').count(), 0, 'nothing selected on the diagram: every box is UNticked (an earlier test expected everything ticked)');
    for (const tab of ['lineage', 'dict', 'security']) { await page.click(`#rw-body [data-rwtab=${tab}]`); assert.strictEqual(await page.locator('#rw-body input:checked').count(), 0, tab + ': nothing ticked'); } await page.click('#rw-body [data-rwtab=diagram]');
    await page.click('#rw-body [data-rwall=o1]'); await page.click('#rw-body [data-rwall=p1]'); await page.click('#rw-next');
    assert.ok((await page.textContent('#rw-body')).includes('Create Title Page') && (await page.textContent('#rw-body')).includes('Page Break Options')); assert.strictEqual(await page.locator('#rw-body [data-rwi=tp]').isChecked(), true);
    assert.strictEqual(await page.locator('#rw-body [data-rwb]:checked').count(), 31, 'a page break after each of the 31 kinds of detail by default');
    for (const w of ['Create Table of Contents', 'Include Page Numbers in Body', 'Report Text:', 'Images:', 'Include Image Page Titles', 'After Alias Details']) assert.ok((await page.textContent('#rw-body')).includes(w), w); assert.strictEqual(await page.locator('#rw-body [data-rwi=pn]').isChecked(), false);
    await page.click('#rw-next'); await page.fill('#rw-body [data-rwf=qname]', 'My settings'); await page.click('#rw-qsave');
    assert.deepStrictEqual(await page.evaluate(() => Object.keys(M.rpo)), ['My settings']); assert.strictEqual(await page.evaluate(() => M.rpo['My settings'].format), 'rtf');
    await rwFinish(page); await until(page, () => /Report Generation:/.test(document.getElementById('rw-title').textContent));
    const rtf = fs.readFileSync(path.join(dir, 'Report.RTF'), 'utf8'); // File Name: default Report.RTF
    assert.ok(rtf.startsWith('{\\rtf1') && rtf.includes('Diagram Report') && rtf.includes('Table of Contents') && rtf.includes('Entity Detail Reports') && rtf.includes('Customer Order') && rtf.includes('Keep this note'), rtf.slice(0, 200));
    await page.click('#rw-close'); await cmd(page, 'reports'); await page.check('#rw-body input[name=rw-open][value=no]'); await page.check('#rw-ql'); await page.selectOption('#rw-qsel', 'My settings'); await page.click('#rw-quse');
    assert.strictEqual(await page.locator('#rw-body input[name=rw-fmt]:checked').getAttribute('value'), 'rtf', 'Use Settings brings the saved options back');
    await page.click('#rw-cancel'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('reports: the enhanced box is HTML only and tickable, the settings reset on every run, page 3 and 4 read as expected, the progress window has Save to File.., Print... and Close!', async () => {
    const dir = path.join(tmp(), 'rep3'), out = path.join(tmp(), 'logdir'), { app, page } = await launch(tmp(), { panel: false, msgbox: [0] }); fs.mkdirSync(out);
    await load(page, model()); await cmd(page, 'reports'); await until(page, () => document.getElementById('rw').open);
    assert.strictEqual(await page.locator('#rw-enh').count(), 1, 'HTML: the performance-enhanced version box'); assert.strictEqual(await page.locator('#rw-enh').isEnabled(), true);
    assert.ok((await page.textContent('#rw-body')).includes('Use the faster version.') && !(await page.textContent('#rw-body')).includes('not needed'), 'the wording, no "not needed" hint');
    await page.check('#rw-enh'); await page.check('#rw-body input[name=rw-fmt][value=rtf]'); assert.strictEqual(await page.locator('#rw-enh').count(), 0, 'RTF: the group is hidden');
    await page.check('#rw-body input[name=rw-fmt][value=html]'); assert.strictEqual(await page.locator('#rw-enh').isChecked(), true, 'the tick is kept');
    await page.fill('#rw-dir', dir); await page.check('#rw-body input[name=rw-open][value=no]'); await page.click('#rw-next'); await page.click('#rw-next');
    const t3 = await page.textContent('#rw-body'); for (const w of ['The report includes an image of each selected submodel. Select a submodel in the tree to set its own zoom and quality.', 'Image Type:', 'Zoom:', 'Quality:', 'Object Note Formatting:', 'Include owner in tree.']) assert.ok(t3.includes(w), w);
    await page.click('#rw-next'); const t4 = await page.textContent('#rw-body');
    for (const w of ['Project Information', 'Project:', 'Author:', 'Company:', 'Copyright:', 'Version:', 'Modified:', 'Created:', 'Save these settings as a Quick Launch?', 'Rename or delete the selected Quick Launch.']) assert.ok(t4.includes(w), w);
    const today = await page.evaluate(() => RP.mdy()); assert.match(today, /^\d\d\/\d\d\/\d{4}$/); assert.strictEqual(await page.locator('#rw-body #rw-ql4').count(), 1, 'the file-based box is on page 4'); assert.deepStrictEqual(await page.locator('#rw-body input[readonly]').evaluateAll(c => c.map(x => x.value)), [today, today], 'Modified and Created are read-only dates (today)');
    await page.click('#rw-cancel'); await cmd(page, 'reports'); await until(page, () => document.getElementById('rw').open);
    assert.strictEqual(await page.locator('#rw-enh').isChecked(), false, 'the wizard settings are not kept between runs');
    await page.fill('#rw-dir', dir); await page.check('#rw-body input[name=rw-open][value=no]'); await page.click('#rw-next'); await page.click('#rw-next'); await page.click('#rw-next'); await rwFinish(page);
    await until(page, () => /Report Generation:/.test(document.getElementById('rw-title').textContent));
    assert.deepStrictEqual(await page.locator('#rw menu button:visible').allTextContents(), ['Save to File..', 'Print...', 'Close!'], 'the progress window buttons');
    assert.ok((await page.textContent('#rw-log')).startsWith('Gathering data for selected objects...\nLoading diagram data ...'), 'the progress log');
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [out] }); await page.click('#rw-save'); await until(page, () => /Log saved/.test(document.getElementById('toast').textContent));
    assert.ok(fs.readFileSync(path.join(out, 'Report_Log.txt'), 'utf8').includes('Gathering data for selected objects...'), 'Save to File.. writes the log');
    await page.click('#rw-close'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('macros1: the Scripts tab of the explorer lists the samples in their folders; Prefix All Entity Names asks "Text to put before each name:" and renames the entities', async () => {
    const { app, page } = await launch(tmp(), { panel: false, msgbox: [0] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model());
    assert.deepStrictEqual(await page.locator('#rtabs [data-tab=team]').count(), 1);
    await page.click('#rtabs [data-tab=team]'); assert.deepStrictEqual(await page.locator('#bar .rp.on [data-g="team.scripts"] .rgb button').evaluateAll(b => b.map(x => x.textContent.trim().replace(/\s+/g, ' ')).filter(Boolean)), ['New Script', 'Automation Scripts', 'Manage Shortcuts']);
    assert.ok(await page.locator('#bar .rp.on [data-cmd=macroShortcuts]').isEnabled(), 'Manage Shortcuts exists now (an earlier test expected it disabled)');
    await page.click('#explorer [data-extab=macros]'); await until(page, () => document.querySelectorAll('#explorer [data-macrow]').length >= 6);
    const tree = await page.locator('#explorer .ex-body').textContent();
    for (const w of ['Automation Scripts', 'Sample Automation Scripts', 'Naming and Structure', 'Documentation', 'Prefix All Entity Names', 'Index Foreign Keys of Chosen Tables']) assert.ok(tree.includes(w), w);
    // right-click: the menu
    await page.click('#explorer [data-macrow="x:0"]', { button: 'right' });
    assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['Add Automation Script…', 'Edit Automation Script…', 'Rename Automation Script', 'Delete Automation Script', 'Run Automation Script', 'Add/Remove to Shortcuts▸', 'Refresh']);
    await page.click('.menu .mi:has-text("Run Automation Script")'); await until(page, () => document.getElementById('ask').open);
    assert.ok((await page.textContent('#ask')).includes('Text to put before each name:')); assert.strictEqual(await page.locator('#ask [data-ask=prefix]').inputValue(), '', 'no default prefix');
    await page.fill('#ask [data-ask=prefix]', 'X_'); await page.click('#ask-ok');
    await until(page, () => /was changed/.test(document.getElementById('mac-log').textContent));
    assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n)), ['X_Customer', 'X_Customer Order', 'X_Order Line'], 'logical model: the entity names get the prefix');
    assert.strictEqual(await page.evaluate(() => M.e.some(e => e.pn)), false, 'table names are untouched');
    await page.click('#mac-close'); await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => M.e[0].n), 'X_Customer', 'an automation script cannot be undone: the undo history was cleared'); await page.evaluate(() => { M.e.forEach(e => { e.n = e.n.replace(/^X_/, ''); }); });
    // Cancel at the prompt stops the macro
    await page.click('#explorer [data-macrow="x:0"]', { button: 'right' }); await page.click('.menu .mi:has-text("Run Automation Script")'); await until(page, () => document.getElementById('ask').open); await page.click('#ask-cancel');
    await until(page, () => !document.getElementById('ask').open); assert.strictEqual(await page.evaluate(() => M.e[0].n), 'Customer', 'cancelled: nothing changed');
    assert.deepStrictEqual(errs, []); await page.click('#mac-close').catch(() => {}); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
