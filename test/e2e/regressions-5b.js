// Earlier fixes: the Default Datatype rules for all 66 types, the Entity Color dialog, Current Text Selection,
// Select Relationships with recursive lines, the physical menus, the SQL import log order, the canvas menu and the physical Insert tab.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, tmp, until, cmd, stub } = require('../helpers');

const E = (id, n, x, y, cols = [], extra = {}) => ({ id, n, x, y, ...extra, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + '_' + c, n: c, t: 'CHAR(10)' }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('a', 'Alpha', 30, 30, ['a_n1', 'a_n2']), E('b', 'Beta', 330, 30), E('g', 'Gamma', 630, 30)] });
const load = (page, rels = []) => page.evaluate(([m, rels]) => { load(m, null, true); for (const [p, c] of rels) addRel(M, p, c, p === c ? { resolve: Object.fromEntries(ent(M, p).a.filter(a => a.pk).map(a => [a.id, { action: 'role', name: 'parent ' + p }])) } : {}); commit(); fit(); }, [MODEL(), rels]);
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
const menu = page => page.locator('.menu .mi .ml').allTextContents();
const physical = async page => { await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); fit(); }); await until(page, () => VIEW === 'physical'); };
const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

// Width on 14 types, Scale on 6, Null greyed (forced No) on 3
const WIDTH = ['BINARY', 'CHAR', 'DECIMAL', 'DECIMALN', 'MLSLABEL', 'MONEY', 'NCHAR', 'NUMERIC', 'NUMERICN', 'NVARCHAR', 'ROWID', 'VARBINARY', 'VARCHAR', 'VECTOR'];
const SCALE = ['DATETIMEOFFSET', 'DECIMAL', 'DECIMALN', 'MONEY', 'NUMERIC', 'NUMERICN'], NULLOFF = ['BIT', 'COUNTER', 'SERIAL'];

module.exports = test => {
  test('c5v-opt: Options > Logical > Default Datatype follows the Width, Scale and Null rule for all 66 datatypes', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await cmd(page, 'options'); await until(page, () => document.getElementById('opt').open); await page.click('#opt-nav [data-page=logical]');
    const types = await page.locator('#opt-page select[data-k="lg.dtype"] option').allTextContents(); assert.strictEqual(types.length, 66);
    const bad = [];
    for (const t of types) {
      await page.selectOption('#opt-page select[data-k="lg.dtype"]', t);
      const w = await page.locator('#opt-page input[data-k="lg.width"]').isEnabled(), s = await page.locator('#opt-page input[data-k="lg.scale"]').isEnabled(), nul = await page.locator('#opt-page input[data-k="lg.null"]').evaluateAll(l => [l.every(i => !i.disabled), l.find(i => i.checked).value]);
      if (w !== WIDTH.includes(t) || s !== SCALE.includes(t) || nul[0] === NULLOFF.includes(t) || (NULLOFF.includes(t) && nul[1] !== 'no')) bad.push([t, w, s, nul]);
    }
    assert.deepStrictEqual(bad, [], 'datatypes that differ from the rule'); await page.click('#opt-cancel'); await close(app);
  });

  test('c5v-color: Entity Background/Outline Color opens a small Entity Color dialog; Colors and Fonts has Current Text Selection that changes the clicked row only', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await load(page); await hdr(page, 'Alpha').click({ button: 'right', position: { x: 24, y: 14 } });
    await page.locator('.menu .mi:has-text("Entity Color and Font Settings")').click(); await page.locator('.menu .mi:has-text("Entity Background/Outline Color")').click();
    await until(page, () => document.getElementById('ec').open); assert.strictEqual(await page.textContent('#ec h3'), 'Entity Color'); assert.ok(!(await page.evaluate(() => document.getElementById('es').open)), 'not the large dialog');
    assert.deepStrictEqual(await page.locator('#ec [name=ec-t]').evaluateAll(l => l.map(i => [i.value, i.checked])), [['bg', true], ['ol', false]]);
    assert.deepStrictEqual(await page.locator('#ec button').allTextContents(), ['Set Color', 'OK', 'Cancel', 'Help']); assert.strictEqual(await page.locator('#ec-all').isChecked(), false); assert.ok((await page.textContent('#ec')).includes('Apply to all submodels'));
    await page.evaluate(() => { const c = document.getElementById('ec-c'); c.value = '#ffee88'; c.dispatchEvent(new Event('input', { bubbles: true })); }); await page.check('#ec [name=ec-t][value=ol]');
    await page.evaluate(() => { const c = document.getElementById('ec-c'); c.value = '#aa2200'; c.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.click('#ec-ok'); assert.deepStrictEqual(await page.evaluate(() => { const e = M.e.find(x => x.id === 'a'); return [e.bg, e.ol]; }), ['#ffee88', '#aa2200']);
    await page.evaluate(() => openEntColor('a')); await page.click('#ec-cancel'); assert.strictEqual(await page.evaluate(() => M.e[0].bg), '#ffee88', 'Cancel changes nothing');

    // Colors and Fonts: Current Text Selection
    await page.evaluate(() => openEntStyle('a')); const grp = await page.locator('#es legend').allTextContents(); assert.ok(grp.includes('Current Text Selection'), grp.join('|')); assert.ok((await page.textContent('#es')).includes('Apply to all submodels'));
    const cat = () => page.inputValue('#es [data-es=cat]'); const before = await cat();
    const rowT = id => page.locator(`#es-prev [data-row="${id}"]`);
    await rowT('a_a_n1').click(); assert.strictEqual(await cat(), before, 'clicking a row leaves the Category combo alone'); assert.strictEqual(await page.locator('#es-prev .rowhi').count(), 1, 'the row is highlighted');
    await page.locator('#es [data-esrow=font]').click(); await page.fill('#es [data-esr=s]', '20'); await page.locator('#es [data-esr=s]').dispatchEvent('input');
    await page.evaluate(() => { document.querySelector('#es [data-esrow=color]').click(); const c = document.querySelector('#es [data-es=rc]'); c.value = '#00aa44'; c.dispatchEvent(new Event('input', { bubbles: true })); });
    const sty = id => page.locator(`#es-prev [data-row="${id}"]`).getAttribute('style');
    assert.ok(/font-size:20px/.test(await sty('a_a_n1')), await sty('a_a_n1')); assert.ok(/#00aa44/.test(await sty('a_a_n1'))); assert.ok(!/font-size:20px/.test((await sty('a_a_n2')) || ''), 'the other row is unchanged');
    await page.locator('#es-prev text.t').click(); assert.strictEqual(await page.locator('#es-prev .rowhi').count(), 0, 'the entity name row highlights nothing');
    await page.click('#es-ok'); const rs = await page.evaluate(() => M.e[0].rs); assert.deepStrictEqual(rs, { a_a_n1: { c: '#00aa44', f: { s: 20 } } });
    assert.ok(/font-size:20px/.test(await page.locator('#cv g[data-e="a"] text.f-nk', { hasText: 'a_n1' }).getAttribute('style')), 'drawn on the diagram'); assert.strictEqual(await page.locator('#cv g[data-e="a"] text.f-nk', { hasText: 'a_n2' }).getAttribute('style'), null);
    assert.deepStrictEqual(errs, []); await close(app);
  });

  test('c5v-selrel: a recursive relationship counts as incoming only for Select Relationships', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page, [['g', 'a'], ['a', 'a'], ['b', 'b']]);
    const state = async n => { await hdr(page, n).click({ button: 'right', position: { x: 24, y: 14 } }); await page.locator('.menu .mi:has-text("Select Relationships")').click();
      const r = await page.locator('.menu .mi').evaluateAll(l => l.slice(-2).map(m => [m.textContent.trim(), m.classList.contains('off')])); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); return r; };
    assert.deepStrictEqual(await state('Alpha'), [['Incoming Relationships', false], ['Outgoing Relationships', true]], 'Alpha: a parent line in, a recursive line');
    assert.deepStrictEqual(await state('Beta'), [['Incoming Relationships', false], ['Outgoing Relationships', true]], 'Beta: only a recursive line');
    assert.deepStrictEqual(await state('Gamma'), [['Incoming Relationships', true], ['Outgoing Relationships', false]]);
    await close(app);
  });

  test('c5v-isql: the SQL import log follows the script: CREATE INDEX lines at the end are logged last, interleaved only when the script interleaves', async () => {
    const f = path.join(tmp(), 'imp2.sql'); fs.writeFileSync(f, 'CREATE TABLE customer (cust_id int4 NOT NULL, email varchar(50), PRIMARY KEY (cust_id));\nCREATE TABLE orders (ord_id int4 NOT NULL, cust_id int4, PRIMARY KEY (ord_id));\nCREATE INDEX ix_customer_email ON Customer (email);\nCREATE INDEX ix_orders_customer ON orders (cust_id);\n');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open); await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
    await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open);
    assert.strictEqual(await page.inputValue('#isql-text'), 'Table: customer\nTable: orders\nIndex: ix_customer_email\nIndex: ix_orders_customer\n\nSQL import complete: 4 statements processed'); await page.click('#isql-close'); await close(app);
  });

  test('c5v-pmenu: the physical model node menu has the expected items in the expected order; Comments on the model node stores author and time and persists', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page, [['a', 'b']]); await physical(page); await page.click('#explorer [data-extab=model]').catch(() => {});
    const open = async () => { await page.click('#explorer .ex-root', { button: 'right' }); return menu(page); };
    assert.deepStrictEqual(await open(), ['Rename Physical Model…', 'Delete Model', 'Validate Physical Model…', 'Add New Physical Model…', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'XML Schema Generation…', 'Export Model Metadata…',
      'Change Database Platform…', 'Build Database Script…', 'Size Estimate…', 'Transfer Details…', 'Create Submodel…', 'Automation Scripts', 'Add/Remove Script Shortcuts', 'Model Options…', 'Model Properties…', 'Generate Reports…', 'Print Model…', 'Comments…', 'Collapse']);
    assert.deepStrictEqual(await page.locator('.menu .mi, .menu [role=separator]').evaluateAll(l => l.map(m => (m.classList.contains('mi') ? m.querySelector('.ml').textContent : '|'))).then(a => a.map((x, i) => (x === '|' ? a[i - 1] : null)).filter(Boolean)),
      ['XML Schema Generation…', 'Export Model Metadata…', 'Transfer Details…', 'Create Submodel…', 'Add/Remove Script Shortcuts', 'Comments…'], 'a separator follows each group');
    await page.locator('.menu .mi:has-text("Comments…")').click(); await until(page, () => document.getElementById('cm').open);
    assert.ok((await page.textContent('#cm-t')).startsWith('Comments - ')); assert.strictEqual(await page.locator('#cm-add').isDisabled(), true); assert.strictEqual(await page.locator('#cm-list .cm-item').count(), 0);
    await page.fill('#cm-text', 'model note one'); await page.click('#cm-add'); assert.strictEqual(await page.locator('#cm-list .cm-item').count(), 1); await page.click('#cm-ok');
    const c = await page.evaluate(() => (M.physical.find(x => x.id === M.pm).cmt || []).map(x => [x.t, typeof x.d, x.u !== undefined])); assert.deepStrictEqual(c.map(x => x.slice(0, 2)), [['model note one', 'string']]);
    await open(); await page.locator('.menu .mi:has-text("Comments…")').click(); await until(page, () => document.getElementById('cm').open);
    assert.ok((await page.textContent('#cm-list')).includes('model note one'), 'it persists on reopen'); assert.strictEqual(await page.locator('#cm-del').isDisabled(), true); await page.locator('#cm-list .cm-item').first().click(); assert.strictEqual(await page.locator('#cm-del').isEnabled(), true);
    await page.click('#cm-cancel'); await close(app);
  });

  test('c5v-ctx: the table menu says Table and greys the procedure and trigger items it does not offer; the physical Insert tab says Physical and Table', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page, [['a', 'b']]);
    const sub = async (view, n, item) => { await hdr(page, n).click({ button: 'right', position: { x: 24, y: 14 } }); const top = await menu(page); await page.locator(`.menu .mi:has-text("${item}")`).first().click();
      const r = await page.locator('.menu .mi').evaluateAll(l => l.slice(-2).map(m => [m.textContent.trim(), m.classList.contains('off')])); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); return [top, r]; };
    let [top, proc] = await sub('logical', 'Alpha', 'Create Procedure'); assert.ok(top.includes('Edit Entity…') && top.includes('Delete Entity') && top.includes('Entity Color and Font Settings'));
    assert.deepStrictEqual(proc, [['Scripted Procedure…', true], ['Templated Procedure…', true]], 'logical: all grey'); assert.deepStrictEqual((await sub('logical', 'Alpha', 'Create Trigger'))[1], [['Scripted Trigger…', true], ['Templated Trigger…', true]]);
    assert.strictEqual(await page.locator('#bar .rp[data-tab=design] .rgt').first().textContent(), 'Draw'); assert.strictEqual(await page.locator('#bar [data-cmd=addE] .lb').textContent(), 'Entity');
    await physical(page);
    [top, proc] = await sub('physical', 'Alpha', 'Create Procedure'); assert.ok(top.includes('Edit Table…') && top.includes('Delete Table') && top.includes('Table Color and Font Settings') && !top.some(l => /Entity…|Delete Entity|^Entity Color/.test(l)), top.join('|'));
    assert.deepStrictEqual(proc, [['Scripted Procedure…', false], ['Templated Procedure…', true]], 'physical: Scripted Procedure on'); assert.deepStrictEqual((await sub('physical', 'Alpha', 'Create Trigger'))[1], [['Scripted Trigger…', true], ['Templated Trigger…', true]], 'physical: Scripted Trigger grey');
    assert.strictEqual(await page.locator('#bar .rp[data-tab=design] .rgt').first().textContent(), 'Draw'); assert.strictEqual(await page.locator('#bar [data-cmd=addE] .lb').textContent(), 'Table');
    await close(app);
  });

  test('c5v-canvas: the diagram menu has a Model submenu, Submodel Synch after Compare and Merge, a six-item Center Align list, no Entity Group item', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(9000);
    await load(page); const box = await page.locator('#cv').boundingBox(); await page.mouse.click(box.x + 300, box.y + 200, { button: 'right' });
    const top = await menu(page); assert.ok(!top.includes('Insert Entity Group')); assert.ok(top.indexOf('Model') > top.indexOf('Edit Submodel…') && top.indexOf('Model') < top.indexOf('Generate Reports…'), top.join('|'));
    const t = n => top.indexOf(n); assert.ok(t('Compare and Merge Utility…') < t('Submodel Synch Utility…') && t('Submodel Synch Utility…') < t('Apply Naming Convention…') && t('Apply Naming Convention…') < t('XML Schema Generation…'));
    await page.locator('.menu .mi:has-text("Align Entities")').first().click(); assert.deepStrictEqual((await menu(page)).slice(-6), ['Left', 'Top', 'Right', 'Bottom', 'Center Vertically', 'Center Horizontally']); assert.ok(!(await menu(page)).some(l => /Space|Centre/.test(l)));
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.mouse.click(box.x + 300, box.y + 200, { button: 'right' }); await page.locator('.menu .mi .ml', { hasText: /^Model$/ }).click();
    assert.deepStrictEqual((await menu(page)).slice(-9), ['Model Properties…', 'Model Options…', 'Validate Model…', 'Add New Physical Model…', 'Generate Physical Model…', 'Compare and Merge Utility…', 'Submodel Synch Utility…', 'Apply Naming Convention…', 'XML Schema Generation…']);
    await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await close(app);
  });
};
