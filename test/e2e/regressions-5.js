// Earlier fixes: the Split by Columns drag and drop, the Split by Rows wizard, the entity menu, the Entity Editor's Cancel, Table Name and
// name length, Options (BIT, last page), the SQL import dialog and log, the status bar counts, the ribbon Format group, the physical model menu and the Colors and Fonts dialog.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, tmp, until, cmd, stub } = require('../helpers');

const E = (id, n, x, y, cols = [], extra = {}) => ({ id, n, x, y, ...extra, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + '_' + c, n: c, t: 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('a', 'Alpha', 30, 30, ['a_char', 'a_num', 'a_ts'], { sc: 'shop' }), E('b', 'Beta', 330, 30), E('g', 'Gamma', 630, 30), E('d', 'Delta', 330, 250)] });
const load = (page, rels = []) => page.evaluate(([m, rels]) => { load(m, null, true); for (const [p, c] of rels) addRel(M, p, c, {}); commit(); fit(); }, [MODEL(), rels]);
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
const pick = async (page, n, ctrl) => { await hdr(page, n).click({ position: { x: 24, y: 14 }, ...(ctrl ? { modifiers: ['Control'] } : {}) }); };
const physical = async page => { await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); fit(); }); await until(page, () => VIEW === 'physical'); };
const menu = page => page.locator('.menu .mi .ml').allTextContents();
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('c5-vs: Split by Columns drags a column from Available Columns onto a target table (it stays available), page captions count the pages', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await load(page, [['a', 'b']]); await physical(page); await page.click('#rtabs [data-tab=database]'); await pick(page, 'Alpha'); await cmd(page, 'dnVsplit'); await until(page, () => document.getElementById('dnw').open);
    assert.strictEqual(await page.textContent('#dnw-title'), 'Split by Columns Wizard - Page 1 of 5'); assert.ok((await page.textContent('#dnw-body')).startsWith('Split by Columns'));
    await page.click('#dnw-next'); assert.match(await page.textContent('#dnw-title'), /Page 2 of 5/);
    // the owner column holds the table's owner (the entity's schema) in every row
    assert.deepStrictEqual(await page.locator('#dnw-body [data-pt$=".own"]').evaluateAll(l => l.map(i => i.value)), ['shop', 'shop']); assert.strictEqual(await page.locator('#dnw-body tbody tr').first().locator('td').last().textContent(), 'shop');
    await page.click('#dnw-next'); assert.match(await page.textContent('#dnw-title'), /Page 3 of 5/);
    assert.deepStrictEqual(await page.locator('#dn-avail li').allTextContents(), ['a_char', 'a_num', 'a_ts'], 'Available Columns: the non-key, non-foreign-key columns');
    assert.deepStrictEqual(await page.locator('#dn-targets > li').evaluateAll(l => l.map(x => x.firstChild.textContent)), ['Alpha_1', 'Alpha_2'], 'Target Tables'); assert.strictEqual(await page.locator('#dnw-body input[type=checkbox]').count(), 0, 'no grid of check boxes');
    await page.locator('#dn-avail li', { hasText: 'a_char' }).dragTo(page.locator('#dn-targets > li').nth(0)); await page.locator('#dn-avail li', { hasText: 'a_num' }).dragTo(page.locator('#dn-targets > li').nth(0)); await page.locator('#dn-avail li', { hasText: 'a_num' }).dragTo(page.locator('#dn-targets > li').nth(1));
    assert.strictEqual(await page.locator('#dn-avail li').count(), 3, 'a dropped column stays available (so it can go to several tables)');
    assert.deepStrictEqual(await page.locator('#dn-targets > li').evaluateAll(l => l.map(x => [...x.querySelectorAll('[data-tc]')].map(c => c.firstChild.textContent.trim()))), [['a_char', 'a_num'], ['a_num']]);
    await page.click('#dn-targets [data-tc="0|a_a_char"] .dn-rm'); assert.strictEqual(await page.locator('#dn-targets [data-tc]').count(), 2, 'the x removes a placed column');
    // keyboard: pick a column, then Enter on a target table
    await page.locator('#dn-avail li', { hasText: 'a_ts' }).click(); await page.locator('#dn-targets > li').nth(1).focus(); await page.keyboard.press('Enter');
    assert.strictEqual(await page.locator('#dn-targets > li').nth(1).locator('[data-tc]').count(), 2);
    await page.click('#dnw-next'); await page.click('#dnw-next'); await page.click('#dnw-fin'); await until(page, () => !document.getElementById('dnw').open);
    assert.deepStrictEqual(await page.evaluate(() => physModel().e.filter(e => e.n === 'Alpha').map(e => e.a.map(a => a.n).join('|'))), ['Alpha Id|a_num', 'Alpha Id|a_num|a_ts'], 'the result follows the drops');
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('c5-hs: Split by Rows wizard wording and page count', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page); await physical(page); await page.click('#rtabs [data-tab=database]'); await pick(page, 'Alpha'); await cmd(page, 'dnHsplit'); await until(page, () => document.getElementById('dnw').open);
    assert.strictEqual(await page.textContent('#dnw-title'), 'Split by Rows Wizard - Page 1 of 4'); assert.ok((await page.textContent('#dnw-body')).includes('The selected table will be split by rows: Alpha'));
    await page.click('#dnw-next'); assert.ok((await page.textContent('#dnw-body')).includes('Check the name of each new table.') && (await page.textContent('#dnw-body')).includes('Tick Submodel to add a new table'));
    await page.click('#dnw-next'); await page.click('#dnw-next'); assert.match(await page.textContent('#dnw-title'), /Page 4 of 4/); await page.click('#dnw-cancel'); await close(app);
  });

  test('c5-sel: Select Relationships > Incoming / Outgoing selects the relationship lines, grey when there are none', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page, [['a', 'b'], ['a', 'b'], ['b', 'g']]); const rels = await page.evaluate(() => M.r.map(r => r.p + '>' + r.c));
    await hdr(page, 'Beta').click({ button: 'right', position: { x: 24, y: 14 } }); await page.locator('.menu .mi:has-text("Select Relationships")').click();
    assert.deepStrictEqual((await menu(page)).slice(-2), ['Incoming Relationships', 'Outgoing Relationships']);
    await page.locator('.menu .mi:has-text("Incoming Relationships")').click();
    assert.deepStrictEqual(await page.evaluate(() => [...multi].map(id => relOf(id) && relOf(id).p + '>' + relOf(id).c).sort()), ['a>b', 'a>b'], 'the lines where Beta is the child, not the entities');
    await hdr(page, 'Beta').click({ button: 'right', position: { x: 24, y: 14 } }); await page.locator('.menu .mi:has-text("Select Relationships")').click(); await page.locator('.menu .mi:has-text("Outgoing Relationships")').click();
    assert.deepStrictEqual(await page.evaluate(() => [...multi].map(id => relOf(id).p + '>' + relOf(id).c)), ['b>g']);
    await hdr(page, 'Alpha').click({ button: 'right', position: { x: 24, y: 14 } }); await page.locator('.menu .mi:has-text("Select Relationships")').click();
    assert.ok(await page.locator('.menu .mi:has-text("Incoming Relationships")').evaluate(m => m.classList.contains('off')), 'Alpha has no incoming relationship: grey'); assert.ok(rels.length === 3); await close(app);
  });

  test('c5-menu: entity menu order, Align Entities (8 items, Space Evenly needs three), Create Procedure / Trigger submenus', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page, [['a', 'b']]); await hdr(page, 'Alpha').click({ button: 'right', position: { x: 24, y: 14 } });
    const items = await menu(page), at = l => items.indexOf(l);
    const order = ['Edit Entity…', 'Delete Entity', 'Entity Color and Font Settings', 'Align Entities', 'Find Usages…', 'Resize', 'Comments…', 'Add to Entity Group…', 'Remove From Entity Group', 'Show Hidden Relationships', 'Select Relationships', 'Create Submodel…', 'Create Procedure', 'Create Trigger', 'Create View', 'Apply To Submodel(s)…', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'Build Database Script…', 'Generate Reports…', 'XML Schema Generation…', 'Cut', 'Copy'];
    assert.deepStrictEqual(order.map(at), order.map(l => at(l)).slice().sort((x, y) => x - y), 'menu order: ' + items.join('|')); assert.ok(order.every(l => at(l) >= 0));
    await page.locator('.menu .mi:has-text("Create Procedure")').click(); assert.deepStrictEqual((await menu(page)).slice(-2), ['Scripted Procedure…', 'Templated Procedure…']); assert.ok(await page.locator('.menu .mi:has-text("Templated Procedure")').evaluate(m => m.classList.contains('off'))); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // Align: eight items, one entity selected: all grey
    await hdr(page, 'Alpha').click({ button: 'right', position: { x: 24, y: 14 } }); await page.locator('.menu .mi:has-text("Align Entities")').first().click();
    const al = ['Left', 'Top', 'Right', 'Bottom', 'Center Vertical', 'Center Horizontal', 'Space Evenly Vertically', 'Space Evenly Horizontally']; assert.deepStrictEqual((await menu(page)).slice(-8), al);
    assert.deepStrictEqual(await page.locator('.menu .mi').evaluateAll(l => l.slice(-8).map(m => m.classList.contains('off'))), Array(8).fill(true), 'one entity: all grey'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    // two selected: six on, Space Evenly pair grey; three selected: all on; Edit Entity, Find Usages and Comments grey with several selected
    await pick(page, 'Alpha'); await pick(page, 'Beta', true); await hdr(page, 'Beta').click({ button: 'right', position: { x: 24, y: 14 }, modifiers: ['Control'] }).catch(() => {});
    if (!(await page.locator('.menu').count())) await hdr(page, 'Beta').click({ button: 'right', position: { x: 24, y: 14 } });
    for (const l of ['Edit Entity…', 'Find Usages…', 'Comments…']) assert.ok(await page.locator('.menu .mi', { hasText: l }).first().evaluate(m => m.classList.contains('off')), l + ' is grey with two entities selected');
    await page.locator('.menu .mi:has-text("Align Entities")').first().click(); const off = await page.locator('.menu .mi').evaluateAll(l => l.slice(-8).map(m => m.classList.contains('off')));
    assert.deepStrictEqual(off, [false, false, false, false, false, false, true, true], 'two entities: Space Evenly grey'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape');
    await page.evaluate(() => { multi.clear(); ['a', 'b', 'g'].forEach(i => multi.add(i)); sel = 'a'; panel(); draw(); }); await hdr(page, 'Alpha').click({ button: 'right', position: { x: 24, y: 14 }, modifiers: ['Control'] }).catch(() => {});
    if (!(await page.locator('.menu').count())) await page.evaluate(() => { document.querySelector('#cv g[data-e="a"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 60, clientY: 60 })); });
    await page.locator('.menu .mi:has-text("Align Entities")').first().click(); assert.deepStrictEqual(await page.locator('.menu .mi').evaluateAll(l => l.slice(-8).map(m => m.classList.contains('off'))), Array(8).fill(false), 'three entities: all on');
    await page.locator('.menu .mi:has-text("Space Evenly Horizontally")').click(); await close(app);
  });

  test('c5-ee: Entity Editor Cancel always asks, Table Name mirrors the entity name as text, the name stops at 66 and Cancel judges it first', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page); await pick(page, 'Alpha'); await page.evaluate(() => openEe(sel)); await until(page, () => document.getElementById('ee').open);
    await page.click('#ee-cancel'); await until(page, () => document.getElementById('reldel').open); assert.ok((await page.textContent('#reldel')).includes('Discard all the changes?'), 'asked although nothing was edited');
    await page.click('#reldel-no'); assert.ok(await page.evaluate(() => document.getElementById('ee').open), 'No keeps the editor');
    assert.strictEqual(await page.inputValue('#ee [data-p=pn]'), 'Alpha', 'the table name is real text, not a placeholder'); await page.fill('#ee [data-p=n]', 'Zeta Entity'); assert.strictEqual(await page.inputValue('#ee [data-p=pn]'), await page.evaluate(() => physName('Zeta Entity')), 'it follows the entity name while typing');
    await page.fill('#ee [data-p=pn]', 'ztab'); await page.fill('#ee [data-p=n]', 'Zeta Two'); assert.strictEqual(await page.inputValue('#ee [data-p=pn]'), 'ztab', 'typed over: it stops following');
    await page.fill('#ee [data-p=pn]', ''); await page.fill('#ee [data-p=n]', 'Zeta Three'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'a').pn), undefined, 'a mirrored name is not stored: the table keeps following the entity');
    await pick(page, 'Zeta Three'); await page.evaluate(() => openEe(sel)); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.getAttribute('#ee [data-p=n]', 'maxlength'), '66'); await page.locator('#ee [data-p=n]').fill(''); await page.locator('#ee [data-p=n]').pressSequentially('1234567890'.repeat(7));
    assert.strictEqual((await page.inputValue('#ee [data-p=n]')).length, 66, 'the field stops at 66 characters'); await page.click('#ee-cancel');
    const msg = await page.textContent('#ee-err'); assert.ok(msg.includes('An entity name can have at most 65 characters.') && msg.endsWith('To change the limit (0 to 256), use the Logical tab of the General Options dialog.'), msg);
    assert.strictEqual(await page.evaluate(() => document.getElementById('reldel').open), false, 'Cancel with a too-long name shows the error, not the question'); await page.fill('#ee [data-p=n]', 'Alpha'); await page.click('#ee-cancel'); await page.click('#reldel-yes'); await close(app);
  });

  test('c5-opt: BIT greys Width, Scale and Null (reads No); Options reopens on the last page; Undo hint', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    const open = async () => { await cmd(page, 'options'); await until(page, () => document.getElementById('opt').open); };
    await open(); assert.strictEqual(await page.evaluate(() => document.querySelector('#opt-nav .on').dataset.page), 'app'); await page.click('#opt-nav [data-page=logical]');
    await page.selectOption('#opt-page select[data-k="lg.dtype"]', 'BIT'); const nul = await page.locator('#opt-page input[data-k="lg.null"]').evaluateAll(l => l.map(i => [i.value, i.disabled, i.checked]));
    assert.deepStrictEqual(nul, [['yes', true, false], ['no', true, true]], 'Null is greyed and reads No for BIT'); assert.ok(await page.locator('#opt-page input[data-k="lg.width"]').isDisabled());
    await page.selectOption('#opt-page select[data-k="lg.dtype"]', 'CHAR'); assert.ok(await page.locator('#opt-page input[data-k="lg.null"]').first().isEnabled(), 'CHAR: Null is live again');
    await page.click('#opt-cancel'); await open(); assert.strictEqual(await page.evaluate(() => document.querySelector('#opt-nav .on').dataset.page), 'logical', 'reopens on the page last used');
    await page.click('#opt-nav [data-page=undo]'); assert.ok((await page.textContent('#opt-page')).includes('Enter a number from 0 to 64. 0 turns Undo off.')); await page.click('#opt-ok'); await until(page, () => !document.getElementById('opt').open);
    await open(); assert.strictEqual(await page.evaluate(() => document.querySelector('#opt-nav .on').dataset.page), 'undo', 'after OK too'); await page.click('#opt-cancel'); await close(app);
  });

  test('c5-isql: the dialog reopens on the last target database, the log lists each table with its indexes and ends after a blank line, Print is on, the tab is named after the file', async () => {
    const f = path.join(tmp(), 'imp.sql'); fs.writeFileSync(f, 'CREATE TABLE customer (cust_id int4 NOT NULL, email varchar(50), PRIMARY KEY (cust_id));\nCREATE INDEX ix_customer_email ON customer (email);\nCREATE TABLE orders (ord_id int4 NOT NULL, cust_id int4, PRIMARY KEY (ord_id));\nCREATE INDEX ix_orders_customer ON orders (cust_id);\n');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open); assert.strictEqual(await page.inputValue('#isql-platform'), '');
    await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
    await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open);
    assert.strictEqual(await page.inputValue('#isql-text'), 'Table: customer\nIndex: ix_customer_email\nTable: orders\nIndex: ix_orders_customer\n\nSQL import complete: 4 statements processed');
    assert.strictEqual(await page.locator('#isql-print').isEnabled(), true, 'Print... is on'); await page.click('#isql-close');
    assert.ok((await page.locator('#doctabs, #tabs, .doc-tabs, #docbar').allTextContents().then(t => t.join(' '))).includes('imp - Logical Model View') || (await page.evaluate(() => docs.map(d => docLabel(d)))).some(l => l.startsWith('imp - ')), 'the tab is named after the file: ' + await page.evaluate(() => docs.map(d => docLabel(d)).join('|')));
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open); assert.strictEqual(await page.inputValue('#isql-platform'), 'postgres', 'reopens on the last target database'); assert.strictEqual(await page.locator('#isql-choose').isEnabled(), true);
    assert.strictEqual(await page.inputValue('#isql-path'), '', 'the file is chosen anew (it comes from a native dialog only)'); await page.click('#isql-cancel'); await close(app);
  });

  test('c5-shell: status bar counts, ribbon Format order, physical model menu, Colors and Fonts title and Help', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page, [['a', 'b'], ['b', 'g']]); const st = () => page.textContent('#st-counts');
    assert.strictEqual(await st(), 'Views = 0  Entities = 4  Attributes = 9  Relationships = 2'); await pick(page, 'Alpha'); assert.strictEqual(await st(), 'Views = 0  Entities = 4  Attributes = 9  Relationships = 2', 'unchanged by a selection');
    await physical(page); assert.strictEqual(await st(), 'Views = 0  Tables = 4  Columns = 9  Foreign Keys = 2'); // (the two foreign key columns appear in the physical model)
    await page.click('#rtabs [data-tab=arrange]'); const fmt = await page.evaluate(() => { const g = [...document.querySelectorAll('#bar .rp.on > *')].find(x => /Line Style/.test(x.textContent) && /Resize/.test(x.textContent)); return [...g.querySelectorAll('.rgb button')].map(b => b.textContent.trim().replace(/\s+/g, ' ')); });
    assert.deepStrictEqual(['Layout', 'Alignment', 'Resize', 'Straighten Lines', 'Line Style', 'Show Hidden Relationships'].map(l => fmt.findIndex(x => x.startsWith(l))), [0, 1, 2, 3, 4, 5], 'ribbon Format: ' + fmt.join('|')); // Auto-Arrange is in the diagram's own menu only
    await page.click('#explorer .ex-root', { button: 'right' }); const m = await menu(page); for (const l of ['Submodel Synch Utility…', 'Model Properties…']) assert.ok(m.includes(l), l + ' in ' + m.join('|')); await page.keyboard.press('Escape');
    await page.evaluate(() => { VIEW = 'logical'; }); await page.evaluate(() => openEntStyle('a')); assert.strictEqual(await page.textContent('#es h3'), "Colors and Fonts for 'Alpha'"); assert.strictEqual(await page.locator('#es-help').count(), 1); await page.click('#es-cancel'); await close(app);
  });
};
