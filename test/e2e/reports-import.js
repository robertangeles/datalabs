// Browser tests: Generate Reports leftovers, macro behaviours and trees, Import From SQL File inference, the Compare Report... and Save Matches dialogs,
// dictionary Copy/Paste and the Name Handling page.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, rwFinish } = require('../helpers');
const { sample, clone, mutations } = require('../fixtures');
const ddlm = require('../../ddl.js');

const model = () => {
  const E = (id, n, extra = {}) => ({ id, n, x: 0, y: 0, a: [{ id: id + '_k', n: n + ' Id', t: 'INTEGER', pk: true }, { id: id + '_s', n: 'Status', t: 'CHAR(10)' }], ...extra });
  const M = { v: 2, target: 'postgres', name: 'Shop', views: [], e: [E('cu', 'Customer', { d: 'Buyers' }), E('co', 'Customer Order'), E('ol', 'Order Line')], r: [] };
  require('../../model.js').addRel(M, 'cu', 'co', {}); require('../../model.js').addRel(M, 'co', 'ol', {});
  return M;
};
const load = (page, m) => page.evaluate(x => { load(x, null, true); }, m);
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const SQL = `CREATE TABLE customer (cust_id integer, cust_name varchar(50) NOT NULL);
CREATE TABLE cust_order (ord_id integer, cust_id integer, total numeric(10,2), status varchar(10), CONSTRAINT ck_total CHECK (total >= 0), CHECK (status IN ('N','S')));
CREATE UNIQUE INDEX ix_customer ON customer(cust_id);
CREATE INDEX ix_order_cust ON cust_order(cust_id);
COMMENT ON TABLE customer IS 'A customer';
COMMENT ON COLUMN customer.cust_name IS 'Full name';`;

module.exports = test => {
  test('reports3: every tab starts unticked, the page-2 trees are as expected, the RTF is Report.RTF with the expected structure and a picture, GIF is a real GIF', async () => {
    const dir = path.join(tmp(), 'rpt'), { app, page } = await launch(tmp(), { panel: false, msgbox: [0] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M = model(); M.e[0].n = 'Cust\\par}{\\*\\shppict'; M.views = [{ id: 'v1', n: 'V1', sql: 'SELECT 1', x: 0, y: 0 }];
    await load(page, M); await page.evaluate(() => { sel = null; multi.clear(); });
    await cmd(page, 'reports'); await until(page, () => document.getElementById('rw').open);
    await page.fill('#rw-dir', dir); await page.check('#rw-body input[name=rw-open][value=no]'); await page.check('#rw-body input[name=rw-fmt][value=rtf]');
    assert.strictEqual(await page.inputValue('#rw-fname'), 'Report.RTF', 'File Name: default Report.RTF'); await page.click('#rw-next');
    // the left tree of the Diagram tab and the right-hand labels
    const left = await page.locator('#rw-body .rw-cols > div:first-child li > label').allTextContents().then(a => a.map(t => t.trim()));
    for (const w of ['Shop', 'Logical', 'Main Model', 'Entities', 'Relationships', 'Tables', 'Views', 'V1', 'From Cust']) assert.ok(left.some(t => t.includes(w)), 'left tree: ' + w);
    const right = await page.locator('#rw-body .rw-cols > div:last-child li > label').allTextContents().then(a => a.map(t => t.trim()));
    for (const w of ['Diagram', 'Model', 'SubModel', 'Entity / Table', 'Attribute / Column', 'Indexes', 'Views', 'Relationships', 'Supertypes', 'Entity Group', 'Summary', 'Detail', 'General Information', 'CopyrightOwner', 'Bound Custom Property', 'Naming Convention', 'Table Type', 'Text Label', 'Distribute Columns', 'Skewed By', 'Size Estimate Metrics', 'Domain Information', 'Allowed Value', 'Initially Immediate', 'NoValidate', 'Match Full', 'Trigger Template', 'Contained Objects']) assert.ok(right.some(t => t === w), 'right tree: ' + w);
    assert.strictEqual(await page.locator('#rw-body input:checked').count(), 0, 'nothing selected: every box unticked');
    const tabs = { lineage: ['DATA LINEAGE', 'Data Flows', 'Data Sources', 'Transfer Details Rules', 'Transformations', 'Components'], dict: ['MAIN', 'Default Values', 'Validation Rules', 'User DataTypes', 'Domains', 'Allowed Values', 'Naming Conventions', 'Security Type', 'Security Property', 'Custom Property Type', 'Custom Property'], security: ['User', 'Role', 'Schema', 'System Permission', 'External Name', 'Is Group'] };
    for (const [t, words] of Object.entries(tabs)) { await page.click(`#rw-body [data-rwtab=${t}]`); const all = await page.locator('#rw-body .rw-cols li > label').allTextContents().then(a => a.map(x => x.trim())); for (const w of words) assert.ok(all.some(x => x === w), `${t}: ${w}`); assert.strictEqual(await page.locator('#rw-body input:checked').count(), 0, t + ' unticked'); }
    // tick the physical table, the logical entity and a submodel image; every property
    await page.click('#rw-body [data-rwtab=diagram]'); await page.click('#rw-body [data-rwall=o1]'); await page.click('#rw-body [data-rwall=p1]');
    assert.strictEqual(await page.locator('#rw-body [data-rwo]:indeterminate').count(), 0, 'all ticked: no half-ticked parent'); await page.uncheck('#rw-body [data-rwo="e:co"]');
    assert.strictEqual(await page.locator('#rw-body [data-rwo="g:e"]').isChecked(), false, 'a parent un-ticks when a child does'); await page.check('#rw-body [data-rwo="e:co"]');
    await page.click('#rw-next');
    assert.ok((await page.textContent('#rw-body')).includes('RTF Report Options')); assert.strictEqual(await page.locator('#rw-body [data-rws]:checked').count(), 0, 'submodel images unticked by default');
    await page.check('#rw-body [data-rws=main]'); await page.check('#rw-body input[name=rw-ot][value=landscape]'); await page.check('#rw-body [data-rwi=pn]');
    await page.click('#rw-body [data-rwbrk="0"]'); assert.strictEqual(await page.locator('#rw-body [data-rwb]:checked').count(), 0); await page.click('#rw-body [data-rwbrk="1"]'); assert.strictEqual(await page.locator('#rw-body [data-rwb]:checked').count(), 31);
    await rwFinish(page); await until(page, () => /Report Generation:/.test(document.getElementById('rw-title').textContent));
    const rtf = fs.readFileSync(path.join(dir, 'Report.RTF'), 'utf8');
    assert.ok(rtf.includes('\\paperw15840\\paperh12240\\landscape') && rtf.includes('\\chpgn'), 'landscape and page numbers');
    assert.ok(/\{\\pict\\pngblip\\picw\d+\\pich\d+\\picwgoal\d+\\pichgoal\d+\n89504e47/.test(rtf), 'the ticked submodel picture is a real PNG in the RTF');
    for (const h of ['Table of Contents', 'Diagram Summary Report', 'Entity Summary Report', 'Entity Detail Reports', 'Key Summary Report', 'Relationship Detail Reports', 'Table Detail Reports', 'Index Summary Report', 'View Detail Reports', 'Foreign Key Detail Reports', 'Main Model Image']) assert.ok(rtf.includes(h), h);
    assert.ok(!/(^|[^\\])\\shppict/.test(rtf.replace(/\\\\/g, '')) && rtf.includes('Cust\\\\par\\}\\{\\\\*\\\\shppict'), 'a hostile entity name is escaped, not interpreted');
    assert.deepStrictEqual(errs, []); await page.click('#rw-close');
    // HTML with a GIF image
    const dir2 = path.join(tmp(), 'gif'); await cmd(page, 'reports'); await page.fill('#rw-dir', dir2); await page.check('#rw-body input[name=rw-open][value=no]'); await page.click('#rw-next'); await page.click('#rw-next');
    await page.selectOption('#rw-body [data-rwi=type]', 'gif'); await page.check('#rw-body [data-rws=main]'); await rwFinish(page); await until(page, () => /Report Generation:/.test(document.getElementById('rw-title').textContent));
    const gif = fs.readFileSync(path.join(dir2, 'Images/Diagram_main.gif')); assert.strictEqual(gif.subarray(0, 6).toString(), 'GIF89a'); assert.strictEqual(gif[gif.length - 1], 0x3b, 'a complete GIF');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('macros2: Change Name Case asks check boxes and radios and acts only on the selection; the index and dictionary automation scripts; folders; Manage Shortcuts', async () => {
    const { app, page } = await launch(tmp(), { panel: false, msgbox: [0] }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page, model()); await page.click('#rtabs [data-tab=team]'); await page.click('#explorer [data-extab=macros]'); await until(page, () => document.querySelectorAll('#explorer [data-macrow]').length >= 6);
    const row = name => page.evaluate(n => 'x:' + MACRO_EXAMPLES.findIndex(e => e.name === n), name);
    const run = async name => { await page.click(`#explorer [data-macrow="${await row(name)}"]`, { button: 'right' }); await page.click('.menu .mi:has-text("Run Automation Script")'); };
    const names = () => page.evaluate(() => M.e.map(e => [e.n, ...e.a.map(a => a.n)].join('|')));
    const before = await names();
    // nothing selected: nothing changes
    await page.evaluate(() => { sel = null; multi.clear(); });
    await run('Change Name Case'); await until(page, () => document.getElementById('ask').open);
    assert.deepStrictEqual(await page.locator('#ask input[type=checkbox]').evaluateAll(c => c.map(x => x.parentElement.textContent.trim())), ['Entity names', 'Table names', 'Column names', 'Attribute names']);
    assert.deepStrictEqual(await page.locator('#ask input[type=radio]').evaluateAll(c => c.map(x => [x.value, x.checked])), [['UPPER CASE', true], ['lower case', false], ['Title Case', false]]);
    await page.check('#ask [data-ask=entity]'); await page.check('#ask [data-ask=attributes]'); await page.click('#ask-ok'); await until(page, () => /not changed|changed/.test(document.getElementById('mac-log').textContent));
    assert.deepStrictEqual(await names(), before, 'nothing selected: nothing changed'); await page.click('#mac-close');
    // one entity selected: its name and its attributes are upper case; the others are not
    await page.evaluate(() => { sel = 'cu'; multi.clear(); });
    await run('Change Name Case'); await until(page, () => document.getElementById('ask').open); await page.check('#ask [data-ask=entity]'); await page.check('#ask [data-ask=attributes]'); await page.click('#ask-ok'); await until(page, () => /was changed/.test(document.getElementById('mac-log').textContent));
    const after = await names(); assert.strictEqual(after[0], before[0].toUpperCase()); assert.deepStrictEqual([after[1], after[2]], [before[1].replace('Customer Id', 'CUSTOMER ID'), before[2]], 'the unselected entities are untouched; only the foreign key that follows the renamed key changes (CUST ID (FK) too)'); await page.click('#mac-close');
    // Index All Foreign Keys: idx_<column>
    await run('Index All Foreign Keys'); await until(page, () => /was changed/.test(document.getElementById('mac-log').textContent)); await page.click('#mac-close');
    const ix = await page.evaluate(() => M.e.flatMap(e => (e.idx || []).map(i => i.n))); assert.ok(ix.length === 2 && ix.every(n => /^idx_/.test(n)), 'idx_ indexes: ' + ix);
    // Add Starter Domains: 19 domains, Identifier is an identity BIGINT
    await run('Add Starter Domains'); await until(page, () => /was changed/.test(document.getElementById('mac-log').textContent)); await page.click('#mac-close');
    assert.deepStrictEqual(await page.evaluate(() => [M.domains.length, JSON.stringify(M.domains.find(d => d.n === 'Identifier').idn), M.domains.find(d => d.n === 'Identifier').t]), [19, '{"seed":1,"inc":1}', 'BIGINT']);
    // the tree menus: root, folders, built-in folders
    await page.click('#explorer [data-extab=macros]');
    await page.click('#explorer [data-macfold=""]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['Create Folder', 'Add Automation Script...', 'Refresh']);
    await page.click('.menu .mi:has-text("Create Folder")'); await until(page, () => document.getElementById('ask').open); await page.fill('#ask [data-ask=n]', 'Zeta'); await page.click('#ask-ok');
    await until(page, () => document.querySelector('#explorer [data-macfold="Zeta"]'));
    const fold = await page.locator('#explorer [data-macfold]').allTextContents().then(a => a.map(t => t.trim())); assert.ok(fold.indexOf('Zeta') > 0 && fold.indexOf('Zeta') < fold.indexOf('Sample Automation Scripts'), 'user folders are listed above Sample Automation Scripts: ' + fold);
    // hostile folder name: shown as text, never as markup
    await page.click('#explorer [data-macfold=""]', { button: 'right' }); await page.click('.menu .mi:has-text("Create Folder")'); await until(page, () => document.getElementById('ask').open); await page.fill('#ask [data-ask=n]', '<i onmouseover=alert(1)>x'); await page.click('#ask-ok');
    await until(page, () => [...document.querySelectorAll('#explorer [data-macfold]')].some(x => x.textContent.includes('onmouseover'))); assert.strictEqual(await page.locator('#explorer .ex-body i').count(), 0, 'no element made from a folder name');
    await page.click('#explorer [data-macfold=""]', { button: 'right' }); await page.click('.menu .mi:has-text("Create Folder")'); await until(page, () => document.getElementById('ask').open); await page.fill('#ask [data-ask=n]', 'a/b'); await page.click('#ask-ok'); await until(page, () => document.getElementById('toast') && /no \//.test(document.getElementById('toast').textContent));
    await page.click('#explorer [data-macfold="Zeta"]', { button: 'right' }); assert.deepStrictEqual(await page.locator('.menu .mi').allTextContents().then(a => a.map(t => t.trim())), ['Create Folder', 'Rename Folder', 'Delete Folder', 'Add Automation Script...', 'Refresh']);
    await page.click('.menu .mi:has-text("Rename Folder")'); await until(page, () => document.getElementById('ask').open); await page.fill('#ask [data-ask=n]', 'Alpha'); await page.click('#ask-ok'); await until(page, () => document.querySelector('#explorer [data-macfold="Alpha"]'));
    // a macro added into the folder lives there
    await page.click('#explorer [data-macfold="Alpha"]', { button: 'right' }); await page.click('.menu .mi:has-text("Add Automation Script...")'); await until(page, () => document.getElementById('mac').open);
    await page.fill('#mac-name', 'Mine'); await page.fill('#mac-code', 'print("hi")'); await page.click('#mac-save'); await until(page, () => /Saved/.test(document.getElementById('mac-log').textContent)); await page.click('#mac-close');
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('#explorer .ex-body > *')].map(x => x.textContent.trim()).join('|').includes('Alpha|Mine')), 'Mine sits under Alpha');
    // Delete Folder asks its question and deletes the macros inside
    await page.click('#explorer [data-macfold="Alpha"]', { button: 'right' }); await page.click('.menu .mi:has-text("Delete Folder")'); await until(page, () => document.getElementById('ask').open);
    assert.ok((await page.textContent('#ask')).includes('Deleting a folder will cause the subfolders and automation scripts inside that folder to be deleted. Do you want to continue?')); await page.click('#ask-ok');
    await until(page, () => !document.querySelector('#explorer [data-macfold="Alpha"]')); assert.strictEqual(await page.evaluate(() => macSaved.length), 0, 'the automation script inside went with the folder');
    // the macro menu: seven shortcut targets; Manage Shortcuts
    await page.click(`#explorer [data-macrow="${await row('Change Name Case')}"]`, { button: 'right' }); await page.hover('.menu .mi:has-text("Add/Remove to Shortcuts")');
    await until(page, () => document.querySelectorAll('.menu[data-level="1"] .mi').length === 7);
    assert.deepStrictEqual(await page.locator('.menu[data-level="1"] .mi').allTextContents().then(a => a.map(t => t.trim())), ['Main Menu', 'Diagram Right Mouse', 'Entity Right Mouse', 'View Right Mouse', 'Relationship Right Mouse', 'Shape Right Mouse', 'SubjectArea Right Mouse']);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.click('#bar [data-cmd=macroShortcuts]'); await until(page, () => document.getElementById('macsc').open);
    const t = await page.textContent('#macsc'); for (const w of ['Select Automation Scripts', 'NOTE: You can only select up to 10 automation scripts.', 'Available Automation Scripts:', 'Selected Automation Scripts:']) assert.ok(t.includes(w), w);
    assert.strictEqual(await page.locator('#macsc-sel option').count(), 0, 'Selected Automation Scripts starts empty');
    await page.click('#macsc-avail [data-macscav^="x:"]'); await page.click('#macsc-add'); assert.strictEqual(await page.locator('#macsc-sel option').count(), 1); await page.click('#macsc-ok');
    assert.strictEqual(await page.locator('#bar [data-macsc]').count(), 1, 'the shortcut is in the Script Shortcuts group');
    // ten at most
    await page.click('#bar [data-cmd=macroShortcuts]'); await until(page, () => document.getElementById('macsc').open);
    for (let i = 1; i < 12; i++) { const el = page.locator('#macsc-avail [data-macscav^="x:"]').nth(i % 9); await el.click(); await page.click('#macsc-add'); }
    assert.ok(await page.locator('#macsc-sel option').count() <= 10, 'at most ten'); await page.click('#macsc-cancel');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('import-infer: the import file with the Infer options creates the relationship only with a key, a domain per column name, the Definition and an unnamed check', async () => {
    const f = path.join(tmp(), 'inf.sql'); fs.writeFileSync(f, SQL);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await stub(app, 'showMessageBox', { response: 0 }); // Discard unsaved changes? Discard (each import is a new unsaved model)
    const imp = async opts => {
      await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open); await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
      for (const k of opts) await page.check(`#isql-body [data-i=${k}]`);
      await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open || document.getElementById('isql-err').textContent).catch(async e => { throw new Error(e.message + ' :: ' + await page.textContent('#isql-err')); }); await page.click('#isql-close');
      return page.evaluate(() => ({ r: M.r.map(r => r.n || ''), pk: M.e.map(e => e.a.filter(a => a.pk).map(a => a.n)), dom: (M.domains || []).map(d => d.n).sort(), def: M.e[0].d, ck: (M.e[1].ck || []).map(c => [c.n, c.x]), fk: M.e[1].a.filter(a => a.fk).map(a => a.n) }));
    };
    let r = await imp([]); assert.deepStrictEqual([r.r.length, r.pk, r.dom], [0, [[], []], []]); assert.strictEqual(r.def, 'A customer', 'COMMENT ON TABLE is the Definition'); assert.deepStrictEqual(r.ck, [['ck_total', 'total >= 0'], ['', "status IN ('N','S')"]], 'an unnamed CHECK keeps an empty name');
    r = await imp(['fkIdx']); assert.strictEqual(r.r.length, 0, 'foreign keys from indexes alone: nothing');
    r = await imp(['pk']); assert.deepStrictEqual([r.r.length, r.pk], [0, [['cust_id'], []]], 'the unique index is the key');
    r = await imp(['pk', 'fkIdx']); assert.deepStrictEqual([r.r.length, r.fk], [1, ['cust_id']]);
    r = await imp(['pk', 'fkName']); assert.strictEqual(r.r.length, 1, 'the same relationship from the column name');
    r = await imp(['dom']); assert.deepStrictEqual([r.dom, r.r.length], [['cust_id', 'cust_name', 'ord_id', 'status', 'total'], 0], 'a domain per distinct column name');
    await close(app);
  });

  test('compare-report: Report... writes the merge report as RTF (Current | Resolution | Target) and asks to view it; Save Matches Options has its choices', async () => {
    const A = sample(), B = clone(A); for (const n of ['add nullable column', 'drop column', 'add table with FK and index']) mutations.find(x => x[0] === n)[1](B);
    const SQLJS = await require('sql.js')(), d = new SQLJS.Database(); d.exec(ddlm.sql(A, 'sqlite')); const src = path.join(tmp(), 'src.db'); fs.writeFileSync(src, Buffer.from(d.export()));
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(m => { load(m, null, true); }, B); await page.selectOption('#viewmode', 'physical'); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
    await page.check('#cw-body input[value=live]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [src] }); await page.click('#cw-next'); await until(page, () => cw.page !== 'target');
    for (let i = 0; i < 3 && await page.evaluate(() => cw.page !== 'results'); i++) { await page.click('#cw-next'); await new Promise(r => setTimeout(r, 150)); }
    await until(page, () => cw.page === 'results'); await page.selectOption('#cw-setall', 'toTarget');
    assert.strictEqual(await page.locator('#cw-report').isEnabled(), true);
    await page.click('#cw-report'); await until(page, () => document.getElementById('cwr').open);
    assert.strictEqual(await page.inputValue('#cwr-title'), 'Merge Report'); assert.strictEqual(await page.locator('#cwr-ok').isDisabled(), true, 'OK waits for a file name');
    assert.deepStrictEqual(await page.locator('#cwr input[name=cwr-type]').evaluateAll(r => r.map(x => [x.value, x.checked])), [['rtf', true], ['html', false]]);
    const out = path.join(tmp(), 'merge', 'Merge_Report.rtf'); await page.fill('#cwr-file', out); assert.strictEqual(await page.locator('#cwr-ok').isEnabled(), true);
    await page.fill('#cwr-file', '../x.rtf'); await page.click('#cwr-ok'); assert.ok((await page.textContent('#cwr-err')).includes('full path'), 'a relative path is refused');
    await page.fill('#cwr-file', out); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#cwr-ok'); await until(page, () => !document.getElementById('cwr').open); await stub(app, 'showMessageBox', { response: 1 }); // (0: Save, the native question about a typed report folder)
    const rtf = fs.readFileSync(out, 'utf8'); assert.ok(rtf.startsWith('{\\rtf1') && rtf.includes('Merge Report') && rtf.includes('Current Model: ') && rtf.includes('Resolution') && rtf.includes('Target Model: ') && rtf.includes('Merge into Target -->') && rtf.includes('Does Not Exist'), rtf.slice(0, 300));
    // HTML type
    await page.click('#cw-report'); await page.check('#cwr input[value=html]'); const out2 = path.join(tmp(), 'merge', 'm.html'); await page.fill('#cwr-file', out2); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#cwr-ok'); await until(page, () => !document.getElementById('cwr').open); await stub(app, 'showMessageBox', { response: 1 });
    assert.ok(/<table>/.test(fs.readFileSync(out2, 'utf8')));
    // Save Matches
    assert.strictEqual(await page.locator('#cw-smo').isDisabled(), false, 'the ... button opens the dialog before Save Matches is ticked'); await page.check('#cw-sm'); await page.click('#cw-smo'); await until(page, () => document.getElementById('cwsm').open);
    const t = await page.textContent('#cwsm'); for (const w of ['Forced matches only, so these objects match on their own next time', 'Replica matches only', 'All matches, including hidden matches with no differences', 'Cross-Model Links: link objects in different model files', 'User-Defined Mappings: entities, tables, attributes and columns in this file only', 'Entity/Table', 'Shape', 'Attribute/Column', 'View', 'Remove mappings when objects are force unmatched', 'Remove all mappings for selected object types', 'Sync mapping changes on Finish (not available in this version)']) assert.ok(t.includes(w), w);
    assert.deepStrictEqual(await page.locator('#cwsm input[name=cwsm-m]').evaluateAll(r => r.map(x => x.checked)), [false, false, true]); await page.click('#cwsm-ok'); await close(app);
  });

  test('dictionary-copy: Copy / Paste of a domain makes <name>_1 nested under it; Model Options > Name Handling has the physical radios', async () => {
    const { app, page } = await launch(tmp()); await page.evaluate(() => { load({ v: 2, target: 'postgres', name: 'D', views: [], e: [], r: [], domains: [{ id: 'dID', n: 'ID', t: 'INTEGER', nn: true, an: 'ID', cn: 'id' }] }, null, true); });
    await page.click('#explorer [data-extab=dict]'); await page.click('#explorer [data-dd="domain:dID"]', { button: 'right' });
    assert.deepStrictEqual(await page.locator('.menu .mi, .menu .msep').evaluateAll(a => a.map(x => x.className.includes('msep') ? '-' : x.textContent.trim())), ['New Domain ...', 'Edit Domain ...', 'Delete Domain(s)', '-', 'Copy Dictionary Object(s)', 'Paste Dictionary Object(s)', '-', 'View Domain Bindings', 'Comments...Alt+C']);
    assert.ok(await page.locator('.menu .mi:has-text("Paste Dictionary Object(s)")').evaluate(e => e.classList.contains('off')), 'Paste is greyed until something was copied');
    await page.click('.menu .mi:has-text("Copy Dictionary Object(s)")'); await page.click('#explorer [data-dd="domain:dID"]', { button: 'right' }); await page.click('.menu .mi:has-text("Paste Dictionary Object(s)")');
    assert.deepStrictEqual(await page.evaluate(() => M.domains.map(d => [d.n, d.par ? M.domains.find(x => x.id === d.par).n : null])), [['ID', null], ['ID_1', 'ID']]);
    await page.click('#explorer [data-dd="domain:dID"]', { button: 'right' }); await page.click('.menu .mi:has-text("Paste Dictionary Object(s)")'); assert.deepStrictEqual(await page.evaluate(() => M.domains.map(d => d.n)), ['ID', 'ID_1', 'ID_2', 'ID_1_1'], 'the subtree is copied too: ID_1 under ID comes along as ID_1_1');
    assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await cmd(page, 'modelOptions'); await until(page, () => document.getElementById('dd').open); await page.click('#dd [data-dt="Name Handling"]');
    const t = await page.textContent('#dd-body'); for (const w of ['Logical Name Handling Options', 'Entity and Table', 'Attribute and Column', 'Physical Name Handling Options', 'Table and Entity', 'Column and Attribute', 'Enable Logical Name Editing', 'Allow unification when editing names', 'Enable automatic name translation', 'Use entity/table naming convention for children']) assert.ok(t.includes(w), w);
    assert.deepStrictEqual(await page.locator('#dd-body input[type=radio]:checked').evaluateAll(r => r.map(x => x.dataset.mo)), ['ent:partial', 'attr:none', 'pent:none', 'pattr:none'], 'defaults: Partial, No, No, No');
    await page.check('#dd-body [data-mo="pent:complete"]'); await page.click('#dd-ok'); assert.strictEqual(await page.evaluate(() => M.nameHandling && M.nameHandling.pent), 'complete'); await close(app);
  });
};
