// Browser tests for follow-up fixes: the "... is not undoable" questions of macros, layout properties and lineage creation,
// layout with one selected object and the greyed layout boxes, macro shortcut targets and the Convert caption, the folder questions of Generate Reports
// and the Import SQL dialog. These tests launch with opts.undoPrompts so the questions are really asked.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, openDrop } = require('../helpers');

const model = () => {
  const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, { id: id + '_s', n: 'Status', t: 'CHAR(10)' }] });
  const M = { v: 2, target: 'postgres', name: 'Shop', views: [], e: [E('cu', 'Customer', 100, 100), E('co', 'Customer Order', 400, 100), E('ol', 'Order Line', 700, 100)], r: [] };
  require('../../model.js').addRel(M, 'cu', 'co', {}); require('../../model.js').addRel(M, 'co', 'ol', {});
  return M;
};
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const menuItem = async (page, drop, label) => { await openDrop(page, drop); await page.click(`.menu .mi:has-text("${label}")`); };
const yes = async (page, text) => { await until(page, () => document.getElementById('uq').open); assert.ok((await page.textContent('#uq-q')).includes(text), await page.textContent('#uq-q')); await page.click('#uq-yes'); };

module.exports = test => {
  test('misc1: Layout with ONE object selected asks and leaves everything; Layout Properties asks first and clears the undo history; dependent boxes are greyed', async () => {
    const { app, page } = await launch(tmp(), { panel: false, undoPrompts: true });
    await load(page, model());
    const pos = () => page.evaluate(() => JSON.stringify(M.e.map(e => [e.x, e.y])));
    const before = await pos(); await page.evaluate(() => { multi.clear(); multi.add('cu'); draw(); });
    await menuItem(page, 'layout', 'Symmetrical Layout'); await until(page, () => document.getElementById('lay-partial').open); await page.click('#lay-partial-ok');
    await page.waitForTimeout(150); assert.strictEqual(await pos(), before, 'LY9: OK with one object selected changes nothing');
    await menuItem(page, 'layout', 'Symmetrical Layout'); await until(page, () => document.getElementById('lay-partial').open); await page.click('#lay-partial-cancel'); assert.strictEqual(await pos(), before);
    await page.evaluate(() => { multi.clear(); sel = null; draw(); });
    // the question comes first; No opens nothing
    await menuItem(page, 'layout', 'Layout Properties'); await until(page, () => document.getElementById('uq').open);
    assert.ok((await page.textContent('#uq-q')).startsWith('Changing layout properties cannot be undone. Continue?'));
    await page.click('#uq-no'); assert.strictEqual(await page.evaluate(() => document.getElementById('lp').open), false, 'No: the dialog does not open');
    await menuItem(page, 'layout', 'Layout Properties'); await yes(page, 'Changing layout properties'); await until(page, () => document.getElementById('lp').open); assert.ok(/^Layout Properties of \S/.test(await page.textContent('#lp-title')), 'the title names the model: ' + await page.textContent('#lp-title'));
    // Polyline Spacing and Minimum Slope grey under Orthogonal Routing; Stagger values; Tile choices under Packing
    const off = k => page.locator(`#lp-body [data-lp="${k}"]`).first().isDisabled();
    await page.click('#lp-tabs [data-lptab=hier]');
    assert.deepStrictEqual([await off('hier.between'), await off('hier.slope'), await off('hier.staggerBy'), await off('hier.hC')], [true, true, true, false]);
    await page.check('#lp-body input[name=lp-hier-route][value=polyline]'); assert.deepStrictEqual([await off('hier.between'), await off('hier.slope')], [false, false]);
    await page.check('#lp-body [data-lp="hier.stagger"]'); assert.strictEqual(await off('hier.staggerBy'), false);
    await page.click('#lp-tabs [data-lptab=disc]'); assert.deepStrictEqual([await off('disc.staggerBy'), await off('disc.tile'), await off('disc.byName'), await off('disc.pack')], [true, true, true, false]);
    await page.check('#lp-body input[name=lp-disc-arr][value=tiling]'); assert.deepStrictEqual([await off('disc.tile'), await off('disc.byName')], [false, false]);
    // saving clears the undo history
    await page.click('#lp-ok'); await until(page, () => !document.getElementById('lp').open);
    assert.deepStrictEqual(await page.evaluate(() => [hist.length, hi, M.lay.hier.route]), [1, 0, 'polyline'], 'one history entry: nothing to undo');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('misc2: an automation script asks "Running an automation script cannot be undone" and clears the undo history; Convert has its caption; shortcut targets Diagram and Entity put the automation script in the Automation Scripts menu; Help', async () => {
    const { app, page } = await launch(tmp(), { panel: false, undoPrompts: true }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await page.click('#rtabs [data-tab=team]');
    await cmd(page, 'macros'); await until(page, () => document.getElementById('mac').open);
    assert.deepStrictEqual(await page.locator('#mac menu button').allTextContents(), ['Run', 'Save', 'Delete', 'Save as file…', 'Save output…', 'Close', 'Help'], 'Close and Help');
    await page.selectOption('#mac-list', { label: 'Add created_at / updated_at to every entity' });
    await page.click('#mac-run'); await until(page, () => document.getElementById('uq').open);
    assert.ok((await page.textContent('#uq-q')).startsWith('Running an automation script cannot be undone, and it clears the undo history. Continue?'));
    await page.click('#uq-no'); await page.waitForTimeout(200); assert.strictEqual(await page.evaluate(() => M.e.some(e => e.a.some(a => a.n === 'created_at'))), false, 'No: the automation script does not run');
    await page.click('#mac-run'); await until(page, () => document.getElementById('uq').open); await page.check('#uq-skip'); await page.click('#uq-yes');
    await until(page, () => /was changed/.test(document.getElementById('mac-log').textContent));
    assert.deepStrictEqual(await page.evaluate(() => [M.e.every(e => e.a.some(a => a.n === 'created_at')), hist.length, hi]), [true, 1, 0], 'the model changed and the history was cleared');
    assert.ok((await page.textContent('#mac-log')).includes('an automation script cannot be undone, so the undo history was cleared'));
    await page.click('#mac-run'); await page.waitForTimeout(400); assert.strictEqual(await page.evaluate(() => document.getElementById('uq').open), false, '"Do not display this dialog again" is remembered');
    // the four boxes sit in a group captioned Convert
    await page.selectOption('#mac-list', { label: 'Change Name Case' }); await page.click('#mac-run'); await until(page, () => document.getElementById('ask').open);
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('#ask fieldset')].map(f => [f.querySelector('legend').textContent, f.querySelectorAll('input').length])), [['Apply to', 4], ['New case', 3]]);
    await page.click('#ask-cancel'); await page.click('#mac-close');
    // Diagram Right Mouse and Entity Right Mouse are live (checked), the other four stay greyed
    await page.click('#explorer [data-extab=macros]'); await until(page, () => document.querySelectorAll('#explorer [data-macrow]').length >= 6);
    const row = await page.evaluate(() => 'x:' + MACRO_EXAMPLES.findIndex(e => e.name === 'Report: entities without a key or a description'));
    for (const target of ['Entity Right Mouse', 'Diagram Right Mouse']) {
      await page.click(`#explorer [data-macrow="${row}"]`, { button: 'right' }); await page.hover('.menu .mi:has-text("Add/Remove to Shortcuts")'); await until(page, () => document.querySelectorAll('.menu[data-level="1"] .mi').length === 7);
      assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi').evaluateAll(l => l.map(e => e.classList.contains('off'))), [false, false, false, true, true, false, true], 'Main Menu, Diagram, Entity and Shape Right Mouse are live');
      await page.click(`.menu[data-level="1"] .mi:has-text("${target}")`);
    }
    assert.deepStrictEqual(await page.evaluate(() => macUi.tg), { 'Diagram Right Mouse': ['n:Report: entities without a key or a description'], 'Entity Right Mouse': ['n:Report: entities without a key or a description'], 'Shape Right Mouse': [] });
    await page.locator('#cv g[data-e] .hd').first().click({ button: 'right', position: { x: 24, y: 14 } });
    const items = await page.locator('.menu .mi .ml').allTextContents(); assert.ok(items.includes('Automation Scripts'), 'the entity menu has Automation Scripts: ' + items); assert.ok(items.indexOf('Automation Scripts') < items.indexOf('Compare and Merge Utility…'));
    await page.hover('.menu .mi:has(.ml:text-is("Automation Scripts"))'); await until(page, () => document.querySelectorAll('.menu[data-level="1"] .mi').length >= 2);
    assert.strictEqual(items.filter(x => x === 'Automation Scripts').length, 1, 'one Automation Scripts item, not two'); assert.deepStrictEqual((await page.locator('.menu[data-level="1"] .mi .ml').allTextContents()).slice(0, 1), ['Report: entities without a key or a description'], 'the chosen automation script leads the submenu'); assert.ok((await page.locator('.menu[data-level="1"] .mi .ml').allTextContents()).includes('Automation Scripts…'));
    await page.click('.menu[data-level="1"] .mi:has-text("Report: entities")'); await until(page, () => /entities checked/.test(document.getElementById('mac-log').textContent)); await page.click('#mac-close');
    const r = await page.locator('#cv').boundingBox(); await page.mouse.click(r.x + r.width - 40, r.y + r.height - 40, { button: 'right' });
    await page.hover('.menu .mi:has(.ml:text-is("Automation Scripts"))'); await until(page, () => document.querySelectorAll('.menu[data-level="1"] .mi').length >= 2); assert.strictEqual((await page.locator('.menu[data-level="1"] .mi .ml').first().textContent()), 'Report: entities without a key or a description', 'the canvas menu Automation Scripts submenu leads with the chosen automation script'); await page.keyboard.press('Escape');
    // unticking removes it
    await page.click(`#explorer [data-macrow="${row}"]`, { button: 'right' }); await page.hover('.menu .mi:has-text("Add/Remove to Shortcuts")'); await page.click('.menu[data-level="1"] .mi:has-text("Entity Right Mouse")');
    await page.locator('#cv g[data-e] .hd').first().click({ button: 'right', position: { x: 24, y: 14 } }); await page.hover('.menu .mi:has(.ml:text-is("Automation Scripts"))'); await until(page, () => document.querySelectorAll('.menu[data-level="1"] .mi').length >= 1); assert.ok(!(await page.locator('.menu[data-level="1"] .mi .ml').allTextContents()).some(t => t.startsWith('Report: entities')), 'removed'); await page.keyboard.press('Escape');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('misc3: Generate Reports asks about an existing folder on Next and a missing folder on Finish; No keeps the wizard', async () => {
    const base = tmp(), exists = path.join(base, 'there'), missing = path.join(base, 'gone', 'deeper'); fs.mkdirSync(exists);
    const { app, page } = await launch(tmp(), { panel: false, undoPrompts: true, msgbox: [0] }); // (0: Save, the native question about a typed folder)
    await load(page, model()); await cmd(page, 'reports'); await until(page, () => document.getElementById('rw').open);
    await page.fill('#rw-dir', exists); await page.check('#rw-body input[name=rw-open][value=no]'); await page.click('#rw-next');
    await until(page, () => document.getElementById('rw-overwrite').open); assert.ok((await page.textContent('#rw-overwrite')).includes('already exists. Overwrite it?') && (await page.textContent('#rw-overwrite-dir')) === exists);
    assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'rw-no'); await page.click('#rw-no');
    assert.ok((await page.textContent('#rw-title')).includes('page 1'), 'No: still on page 1');
    await page.click('#rw-next'); await until(page, () => document.getElementById('rw-overwrite').open); await page.click('#rw-yes'); await until(page, () => /page 2/.test(document.getElementById('rw-title').textContent));
    await page.click('#rw-back'); await page.click('#rw-next'); await page.waitForTimeout(200); assert.ok((await page.textContent('#rw-title')).includes('page 2'), 'confirmed once: not asked again for the same folder');
    // a missing folder: Next goes on, Finish asks
    await page.click('#rw-back'); await page.fill('#rw-dir', missing); await page.click('#rw-next'); await until(page, () => /page 2/.test(document.getElementById('rw-title').textContent));
    await page.click('#rw-finish'); await until(page, () => document.getElementById('rw-create').open);
    assert.ok((await page.textContent('#rw-create')).includes('This folder does not exist. Create it?')); assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'rw-create-yes', 'Yes is the default button');
    await page.click('#rw-create-no'); assert.ok(!fs.existsSync(missing), 'No: nothing created'); assert.ok(await page.evaluate(() => document.getElementById('rw').open), 'and the wizard stays');
    await page.click('#rw-finish'); await until(page, () => document.getElementById('rw-create').open); await page.click('#rw-create-yes'); await until(page, () => /Report Generation:/.test(document.getElementById('rw-title').textContent));
    assert.ok(fs.existsSync(path.join(missing, 'index.htm')), 'Yes: created and written');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('misc4: Import SQL: Infer Foreign Keys from Indexes is greyed for a platform without indexes; the log lists every index the file declares', async () => {
    const f = path.join(tmp(), 'inf.sql'); fs.writeFileSync(f, "create table customer(cust_id integer, cust_name varchar(50) not null);\ncreate table cust_order(ord_id integer, cust_id integer);\nCREATE UNIQUE INDEX ix_customer ON customer(cust_id);\nCREATE INDEX ix_order_cust ON cust_order(cust_id);\n");
    const { app, page } = await launch(tmp(), { panel: false });
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open);
    const fkIdx = () => page.locator('#isql-body [data-i=fkIdx]').isDisabled();
    assert.strictEqual(await fkIdx(), false, 'no platform yet: enabled');
    await page.selectOption('#isql-platform', 'snowflake'); assert.strictEqual(await fkIdx(), true, 'Snowflake has no indexes'); await page.selectOption('#isql-platform', 'postgres'); assert.strictEqual(await fkIdx(), false, 'PostgreSQL has');
    assert.deepStrictEqual(await page.locator('#isql-body input[name=isql-lay]').evaluateAll(l => l.map(e => [e.dataset.lay, e.checked, e.disabled])), [['circular', false, false], ['orthogonal', false, false], ['tree', false, false], ['hierarchical', true, false], ['symmetric', false, false]]);
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
    await page.check('#isql-body [data-i=pk]'); await page.check('#isql-body [data-i=fkIdx]'); await page.check('#isql-body input[data-lay=tree]'); await page.click('#isql-ok');
    await until(page, () => document.getElementById('isql-log').open);
    const log = await page.inputValue('#isql-text'); assert.ok(log.includes('Index: ix_customer') && log.includes('Index: ix_order_cust'), 'the unique index that became the key is still listed:\n' + log);
    await until(page, () => /Tree Layout applied/.test(document.getElementById('toast').textContent)); // the chosen initial layout runs on the new model
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('misc5: lineage: Create Data Flow and New Source ask the undoable questions and clear the history; every lineage dialog has Help', async () => {
    const { app, page } = await launch(tmp(), { panel: false, undoPrompts: true });
    await load(page, model()); await stub(app, 'showMessageBox', { response: 1 });
    await page.click('#explorer [data-extab=lineage]'); await page.waitForTimeout(300);
    await page.evaluate(() => { CMDS.createDataFlow(); }); await until(page, () => document.getElementById('uq').open);
    assert.ok((await page.textContent('#uq-q')).startsWith('Creating a data flow cannot be undone, and it clears the undo history. Continue?'));
    await page.click('#uq-no'); await page.waitForTimeout(150); assert.strictEqual(await page.evaluate(() => (M.dflows || []).length), 0, 'No: nothing is created');
    await page.evaluate(() => { CMDS.createDataFlow(); }); await yes(page, 'Creating a data flow cannot be undone'); await until(page, () => document.getElementById('lnname').open);
    assert.deepStrictEqual(await page.evaluate(() => [document.querySelector('#lnname h3').textContent, document.querySelector('#lnname label').firstChild.textContent]), ['Add Data Lineage Data Flow', 'Name:'], 'the name dialog wording');
    await page.fill('#lnname-v', 'Flow1'); await page.click('#lnname-ok'); await until(page, () => (M.dflows || []).length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [hist.length, hi]), [1, 0], 'the history was cleared');
    await page.click('#explorer [data-ln="n:other"]', { button: 'right' }); await page.locator('.menu .mi .ml').getByText('New Source...', { exact: true }).click();
    await until(page, () => document.getElementById('uq').open); assert.ok((await page.textContent('#uq-q')).startsWith('Creating a source model cannot be undone, and it clears the undo history. Continue?'));
    await page.click('#uq-yes'); await until(page, () => document.getElementById('lnsrc').open);
    assert.deepStrictEqual(await page.locator('#lnsrc menu button').allTextContents(), ['OK', 'Cancel', 'Help'], 'DL7b: OK, Cancel, Help');
    await page.fill('#lnsrc [data-ls=n]', 'Src1'); await page.click('#lnsrc-ok'); await until(page, () => (M.systems || []).length === 1);
    assert.deepStrictEqual(await page.evaluate(() => [hist.length, hi]), [1, 0], 'creating a source clears the history too');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
