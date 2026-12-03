// Browser tests: Denormalization Mapping wizards, SQL Difference, Import Data Dictionary, Hide Relationship in a submodel.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, tmp, until, cmd, stub } = require('../helpers');

const E = (id, n, x, y, cols = [], key = true) => ({ id, n, x, y, a: [...(key ? [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }] : []), ...cols.map(c => ({ id: id + '_' + c.replace(/\W/g, ''), n: c, t: 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('p11', 'Par11', 30, 30), E('c11', 'Chi11', 30, 200, ['c11_val']), E('pn', 'ParN', 260, 30), E('cn', 'ChiN', 260, 200, ['cn_val']), E('cu', 'Customer', 490, 30), E('or', 'Order', 490, 200), E('ma', 'MrgA', 720, 30, ['Mrg Id'], false), E('mb', 'MrgB', 720, 200, ['Mrg Id'], false)] });
const setup = async page => {
  await page.evaluate(m => { load(m, null, true); addRel(M, 'p11', 'c11', { card: '1:1' }); addRel(M, 'pn', 'cn', { ident: true }); addRel(M, 'cu', 'or'); commit(); }, MODEL());
  await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); fit(); });
  await until(page, () => VIEW === 'physical');
};
const hdr = (page, n) => page.locator('#cv g[data-e]').filter({ has: page.locator('text.t', { hasText: new RegExp(`^${n}$`) }) }).locator('.hd');
const pick = async (page, n, ctrl) => { await hdr(page, n).click({ position: { x: 6, y: 6 }, ...(ctrl ? { modifiers: ['Control'] } : {}) }); };
const on = (page, c) => page.evaluate(x => !document.querySelector(`#bar [data-cmd=${x}]`).disabled, c);
const states = page => page.evaluate(() => ['dnRollup', 'dnRolldown', 'dnHsplit', 'dnVsplit', 'dnMerge', 'dnColmap'].filter(c => !document.querySelector(`#bar [data-cmd=${c}]`).disabled));
const names = page => page.locator('#cv g[data-e] text.t').allTextContents();
const next = page => page.click('#dnw-next');
const finish = async page => { await page.click('#dnw-fin'); await until(page, () => !document.getElementById('dnw').open).catch(async e => { throw new Error((await page.locator('#dnw-err').textContent()) || e.message); }); };

module.exports = test => {
  test('dn1: the six Database > Denormalization commands are enabled by the selection', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.click('#rtabs [data-tab=database]');
    assert.deepStrictEqual(await states(page), [], 'nothing selected: all grey');
    await pick(page, 'Chi11'); assert.deepStrictEqual(await states(page), ['dnHsplit', 'dnVsplit'], 'one table: splits');
    await pick(page, 'Par11'); await pick(page, 'Chi11', true); assert.deepStrictEqual(await states(page), ['dnRollup', 'dnRolldown'], 'two related tables: rollups and rolldowns');
    await pick(page, 'MrgA'); await pick(page, 'MrgB', true); assert.deepStrictEqual(await states(page), ['dnMerge'], 'unrelated tables with the same key: table merges');
    await pick(page, 'MrgA'); await pick(page, 'Customer', true); assert.deepStrictEqual(await states(page), [], 'unrelated, different keys: all grey');
    await page.evaluate(() => { document.getElementById('viewmode').value = 'logical'; document.getElementById('viewmode').dispatchEvent(new Event('change')); });
    await page.click('#rtabs [data-tab=database]'); await pick(page, 'Par11'); assert.deepStrictEqual(await states(page), [], 'physical model only');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('dn2: Rollup repeats the columns, discards the child key, undoes in one step and changes the diagram and the SQL', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.click('#rtabs [data-tab=database]'); await pick(page, 'Par11'); await pick(page, 'Chi11', true);
    const h0 = await page.evaluate(() => hi); await cmd(page, 'dnRollup'); await until(page, () => document.getElementById('dnw').open);
    assert.match(await page.locator('#dnw-title').textContent(), /Roll Up/); assert.ok((await page.locator('#dnw-body').textContent()).includes('Par11') && (await page.locator('#dnw-body').textContent()).includes('Chi11'));
    assert.ok(await page.locator('#dnw-fin').isDisabled() && await page.locator('#dnw-back').isDisabled(), 'Finish only on the last page; Back is grey on the first');
    await next(page); assert.strictEqual(await page.inputValue('#dn-rep'), '1', 'default repeats: 1'); await page.fill('#dn-rep', '0'); await next(page); assert.match(await page.locator('#dnw-err').textContent(), /whole number/);
    await page.fill('#dn-rep', '3'); await next(page); assert.strictEqual(await page.inputValue('#dn-name'), 'Par11_Rollup_Reshaping_1', 'default name'); await finish(page);
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step');
    assert.ok(!(await names(page)).includes('Chi11'), 'Chi11 disappears from the physical diagram');
    const cols = await page.evaluate(() => physModel().e.find(e => e.id === 'p11').a.map(a => a.n)); assert.deepStrictEqual(cols, ['Par11 Id', 'c11_val', 'c11_val_1', 'c11_val_2']);
    const sql = await page.evaluate(() => sql(M, 'postgres')); assert.ok(/CREATE TABLE "Par11"/.test(sql) && !/Chi11/.test(sql) && /c11_val_2/.test(sql));
    assert.deepStrictEqual(await page.evaluate(() => M.e.map(e => e.n).includes('Chi11')), true, 'the logical model keeps Chi11');
    await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'logical'; v.dispatchEvent(new Event('change')); }); assert.ok((await names(page)).includes('Chi11'), 'the logical level is untouched');
    await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); });
    // the explorer lists the mapping; its editor shows Pre-map and Post-map State; Delete Mapping brings the table back
    await page.evaluate(() => document.querySelector('#explorer [data-extab=model]').click());
    await page.locator('#explorer [data-dn]').click(); await until(page, () => document.getElementById('dne').open);
    assert.deepStrictEqual(await page.locator('#dne-body li').allTextContents(), ['Par11', 'Chi11', 'Par11'], 'Pre-map State: Par11, Chi11; Post-map State: Par11');
    await page.click('#dne-del'); await until(page, () => !document.getElementById('dne').open); assert.ok((await names(page)).includes('Chi11'));
    await cmd(page, 'undo'); assert.ok(!(await names(page)).includes('Chi11'), 'undo brings the mapping back');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('dn3: Split by Rows names, Keep? and the derived tables; a hostile table name stays text and one quoted identifier', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.click('#rtabs [data-tab=database]'); await pick(page, 'Chi11'); await cmd(page, 'dnHsplit'); await until(page, () => document.getElementById('dnw').open);
    assert.strictEqual(await page.inputValue('#dn-n'), '2', 'default 2 replications'); await next(page);
    assert.deepStrictEqual(await page.locator('#dnw-body thead th').allTextContents(), ['Replicated Tables', 'Submodel', 'Table Name', 'Entity Name', 'Owner']);
    assert.deepStrictEqual(await page.locator('#dnw-body tbody tr td:nth-child(1)').allTextContents(), ['Original table', '1', '2']);
    assert.deepStrictEqual(await page.locator('#dnw-body [data-pt$=".tn"]').evaluateAll(l => l.map(i => i.value)), ['Chi11_1', 'Chi11_2']);
    await page.fill('#dnw-body [data-pt="1.tn"]', 'Chi11_1'); await next(page); assert.match(await page.locator('#dnw-err').textContent(), /used twice/, 'two tables of one owner cannot share a name');
    const evil = '<img src=x onerror=window.__pwn=1>"; DROP TABLE "Par11"; --'; await page.fill('#dnw-body [data-pt="1.tn"]', evil); await next(page);
    assert.deepStrictEqual(await page.locator('#dnw-body thead th').allTextContents(), ['Parent Table', 'Child Table', 'Foreign Keys', 'Keep?']);
    assert.strictEqual(await page.locator('#dnw-body tbody tr').count(), 2); assert.ok(await page.locator('#dnw-body [data-keep]').first().isChecked(), 'Keep? is ticked by default');
    assert.strictEqual(await page.locator('#dnw-body img').count(), 0, 'the name is text, never markup');
    await next(page); assert.strictEqual(await page.inputValue('#dn-name'), 'Chi11_Split_by_Rows_Reshaping_1'); await finish(page);
    assert.deepStrictEqual((await names(page)).filter(n => /Chi11|DROP/.test(n)).length, 2, 'two tables drawn');
    assert.strictEqual(await page.evaluate(() => window.__pwn), undefined); assert.strictEqual(await page.locator('#cv img').count(), 0);
    const sql = await page.evaluate(() => sql(M, 'postgres')); assert.ok(sql.includes('CREATE TABLE "Chi11_1"') && sql.includes('""; DROP TABLE ""Par11""; --'), sql.slice(0, 400));
    assert.ok(!sql.split('\n').some(l => /^DROP TABLE/.test(l)), 'no statement came out of the name');
    // the diagram can still be clicked on a derived table
    await pick(page, 'Chi11_1'); await page.evaluate(() => draw()); assert.deepStrictEqual(errs, []);
    await cmd(page, 'undo'); assert.ok((await names(page)).includes('Chi11') && !(await names(page)).includes('Chi11_1'));
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('dn4: Split by Columns distributes columns, Combine Tables unifies, Column Remap asks first and cannot be undone', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.click('#rtabs [data-tab=database]'); await pick(page, 'Chi11'); await cmd(page, 'dnVsplit'); await until(page, () => document.getElementById('dnw').open);
    await next(page); await next(page); assert.deepStrictEqual(await page.locator('#dn-avail li').allTextContents(), ['c11_val'], 'only the non-key, non-FK column is offered');
    await page.locator('#dn-avail li').dragTo(page.locator('#dn-targets > li').first()); /* drag a column onto a target table */ await next(page); await next(page); assert.strictEqual(await page.inputValue('#dn-name'), 'Chi11_Split_by_Columns_Reshaping_1'); await finish(page);
    assert.deepStrictEqual(await page.evaluate(() => physModel().e.filter(e => e.n === 'Chi11').map(e => e.a.map(a => a.n).join('|'))), ['Chi11 Id|c11_val|Par11 Id', 'Chi11 Id|Par11 Id'], 'each part has the key; only the first has c11_val');
    // table merge
    await pick(page, 'MrgA'); await pick(page, 'MrgB', true); await cmd(page, 'dnMerge'); await until(page, () => document.getElementById('dnw').open); await next(page);
    assert.strictEqual(await page.inputValue('#dnw-body [data-w=tn]'), 'MrgA'); await next(page); assert.strictEqual(await page.inputValue('#dn-name'), 'MrgA_Combine_Tables_Reshaping_1'); await finish(page);
    assert.ok(!(await names(page)).includes('MrgB')); assert.deepStrictEqual(await page.evaluate(() => physModel().e.find(e => e.id === 'ma').a.map(a => a.n)), ['Mrg Id']);
    // column mapping: the explorer's column menu; the prompt; no undo afterwards
    await page.evaluate(() => { dnSetCol('cn_cn_val'); sel = 'cn'; panel(); draw(); }); await page.click('#rtabs [data-tab=database]'); assert.ok(await on(page, 'dnColmap'), 'a column is picked');
    await cmd(page, 'dnColmap'); await until(page, () => document.getElementById('uq').open); assert.match(await page.locator('#uq-q').textContent(), /^A column remap cannot be undone, and it clears the undo history\. Continue\?$/);
    await page.click('#uq-no'); assert.strictEqual(await page.evaluate(() => document.getElementById('dnw').open), false, 'No: nothing happens');
    await cmd(page, 'dnColmap'); await until(page, () => document.getElementById('uq').open); await page.click('#uq-yes'); await until(page, () => document.getElementById('dnw').open); await next(page);
    assert.ok(await page.locator('#dnw-body input[value=cn]').count() === 0, 'the column\'s own table is not offered'); await page.check('#dnw-body input[value=or]'); await next(page);
    assert.strictEqual(await page.inputValue('#dn-name'), 'cn_val_Column_Remap_Reshaping_1'); await finish(page);
    assert.deepStrictEqual(await page.evaluate(() => physModel().e.find(e => e.id === 'or').a.map(a => a.n)), ['Order Id', 'Customer Id', 'cn_val']);
    assert.deepStrictEqual(await page.evaluate(() => [hi, hist.length]), [0, 1], 'the undo history was cleared'); assert.ok(await page.evaluate(() => document.querySelector('#qat [data-qcmd=undo]').disabled), 'Undo is grey: nothing to undo'); assert.strictEqual(await page.evaluate(() => (M.dn || []).length), 3, 'split by columns, merge, column remap');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('sqldiff: SQL Difference is enabled on a Definition difference row and shows the two texts line by line', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const f = path.join(tmp(), 'src.sql'); fs.writeFileSync(f, "CREATE TABLE cust (id char(10) NOT NULL, extra char(5), CONSTRAINT pk_cust PRIMARY KEY (id));\nCOMMENT ON TABLE cust IS 'first line\nold second line\n<img src=x onerror=window.__pwn=1>';\n");
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'c', n: 'cust', x: 20, y: 20, d: 'first line\nnew second line\n<img src=x onerror=window.__pwn=1>', a: [{ id: 'ck', n: 'id', t: 'CHAR(10)', pk: true }] }] }, null, true); });
    await page.selectOption('#viewmode', 'physical'); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); await page.check('#cw-body input[value=sql]'); await page.selectOption('#cw-dialect', 'postgres');
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-next'); await until(page, () => cw.page !== 'target');
    for (let k = 0; k < 4 && (await page.evaluate(() => cw.page)) !== 'results'; k++) { await page.click('#cw-next'); await new Promise(r => setTimeout(r, 150)); }
    await until(page, () => cw.page === 'results'); assert.ok(await page.locator('#cw-sqldiff').isDisabled(), 'grey until a long-text row is selected');
    await page.locator('#cw-grid tr[data-rid]').filter({ hasText: 'new second line' }).click({ position: { x: 5, y: 5 } }); assert.ok(!(await page.locator('#cw-sqldiff').isDisabled()), 'enabled on the Definition row ' + JSON.stringify(await page.evaluate(() => [cw.sel, cw.rows.map(r => [r.id, r.kind, r.side])])));
    await page.locator('#cw-grid tr[data-rid]').filter({ hasText: 'extra' }).first().click({ position: { x: 5, y: 5 } }); assert.ok(await page.locator('#cw-sqldiff').isDisabled(), 'grey on an ordinary row');
    await page.locator('#cw-grid tr[data-rid]').filter({ hasText: 'new second line' }).click({ position: { x: 5, y: 5 } }); await page.click('#cw-sqldiff'); await until(page, () => document.getElementById('cwd').open);
    const lines = await page.locator('#cwd-body .cwd-text span').allTextContents(); assert.ok(lines.some(l => /^- first line|^  first line/.test(l)) && lines.some(l => l === '- new second line') && lines.some(l => l === '+ old second line'), lines.join('|'));
    assert.strictEqual(await page.locator('#cwd-body img').count(), 0, 'the text is shown as text'); assert.strictEqual(await page.evaluate(() => window.__pwn), undefined);
    await page.click('#cwd-next'); assert.strictEqual(await page.locator('#cwd-body .cwd-now').count(), 1); await page.click('#cwd-prev'); await page.click('#cwd-ok'); assert.ok(await page.evaluate(() => !document.getElementById('cwd').open));
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('dictimport: Import Data Dictionary renames with _1 then _2, updates or skips a duplicate, and refuses a file that is not a model', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const dir = tmp(), A = path.join(dir, 'A.erm'), bad = path.join(dir, 'bad.erm');
    fs.writeFileSync(A, JSON.stringify({ v: 2, e: [], r: [], domains: [{ id: 'da', n: 'Dom1', an: 'Dom1', cn: 'Dom1', t: 'CHAR(10)', d: 'first' }] })); fs.writeFileSync(bad, JSON.stringify({ v: 2, e: [], r: [], defaults: [{ id: 'x', n: 'Evil', x: '0); DROP TABLE users; --' }] }));
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [], domains: [{ id: 'dm', n: 'Dom1', an: 'Dom1', cn: 'Dom1', t: 'CHAR(10)', d: 'second' }] }, null, true); });
    const dlg = async file => { await cmd(page, 'importDataDict'); await until(page, () => document.getElementById('idd').open); if (file) { await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await page.click('#idd-browse'); } };
    await dlg(); assert.ok(await page.locator('#idd-ok').isDisabled(), 'nothing to import before a file is chosen'); assert.deepStrictEqual(await page.locator('#idd-body fieldset label').allTextContents(), [" Rename imported objects with '_1'", ' Update existing objects with imported data', ' Skip import of duplicate object']);
    assert.ok(await page.locator('#idd-body input[value=rename]').isChecked(), 'Rename is the default'); await page.click('#idd-cancel');
    await dlg(bad); await until(page, () => document.getElementById('idd-err').textContent.length > 0); assert.ok(await page.locator('#idd-ok').isDisabled(), 'a hostile file is refused before anything is read from it'); await page.click('#idd-cancel');
    await dlg(A); assert.deepStrictEqual(await page.locator('#idd-src option').allTextContents(), ['A_DD']); assert.match(await page.locator('#idd-body .hint').textContent(), /1 domains/);
    await page.click('#idd-ok'); await until(page, () => !document.getElementById('idd').open); assert.deepStrictEqual(await page.evaluate(() => M.domains.map(d => [d.n, d.cn, d.an, d.d])), [['Dom1', 'Dom1', 'Dom1', 'second'], ['Dom1_1', 'Dom1_1', 'Dom1', 'first']]);
    await dlg(A); await page.click('#idd-ok'); await until(page, () => !document.getElementById('idd').open); assert.deepStrictEqual(await page.evaluate(() => M.domains.map(d => d.n)), ['Dom1', 'Dom1_1', 'Dom1_2'], 'the next free number');
    await dlg(A); await page.check('#idd-body input[value=skip]'); await page.click('#idd-ok'); await until(page, () => !document.getElementById('idd').open); assert.strictEqual(await page.evaluate(() => M.domains.length), 3);
    await dlg(A); await page.check('#idd-body input[value=update]'); await page.click('#idd-ok'); await until(page, () => !document.getElementById('idd').open); assert.deepStrictEqual(await page.evaluate(() => [M.domains.length, M.domains[0].d]), [3, 'first']);
    const h = await page.evaluate(() => hi); await cmd(page, 'undo'); assert.strictEqual(await page.evaluate(() => hi), h - 1, 'one undo step');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('hide1: Hide Relationship(s) exists only in a submodel, asks with Delete from Model, keeps the foreign key column and Show Hidden Relationships draws it again', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); const d = createSubmodel(M, 'S1', ['cu', 'or']); commit(); }, { v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 40, 40), E('or', 'Order', 380, 40)] });
    const line = () => page.evaluate(() => { const p = document.querySelector('#cv g[data-r] path.rel'), q = p.getPointAtLength(p.getTotalLength() * 0.3), m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; });
    const menu = async () => { const at = await line(); await page.mouse.click(at.x, at.y, { button: 'right' }); return page.locator('.menu .mi .ml').allTextContents(); };
    assert.ok(!(await menu()).some(t => /^Hide Relationship/.test(t)), 'the main diagram has no Hide Relationship'); await page.keyboard.press('Escape');
    await page.evaluate(() => { showDiagram(M.diagrams[0].id); draw(); }); await page.click('#rtabs [data-tab=arrange]');
    assert.ok(await page.evaluate(() => document.querySelector('#bar [data-cmd=showHidden]').disabled), 'Show Hidden Relationships is grey while nothing is hidden');
    const labels = await menu(); assert.ok(labels.includes('Hide Relationship(s)'), labels.join('|')); await page.locator('.menu .mi .ml', { hasText: /^Hide Relationship\(s\)$/ }).click(); await until(page, () => document.getElementById('hr').open);
    assert.strictEqual(await page.locator('#hr-q').textContent(), 'Are you sure you want to hide the relationship , parent: Customer -> child: Order, from the sub-model?');
    assert.ok(!(await page.locator('#hr-del').isChecked()) && await page.locator('#hr-nat').isDisabled(), 'Delete from Model unticked; Make Foreign Keys Native grey'); await page.check('#hr-del'); assert.ok(!(await page.locator('#hr-nat').isDisabled())); await page.uncheck('#hr-del');
    await page.click('#hr-no'); assert.strictEqual(await page.evaluate(() => M.r[0].hid), undefined, 'No: nothing changes');
    await menu(); await page.locator('.menu .mi .ml', { hasText: /^Hide Relationship\(s\)$/ }).click(); await until(page, () => document.getElementById('hr').open); await page.click('#hr-yes');
    await until(page, () => M.r[0].hid); assert.strictEqual(await page.locator('#cv g[data-r]').count(), 0, 'the line is gone from the submodel'); assert.ok(await page.locator('#cv g[data-e]').filter({ hasText: 'Customer Id' }).count() >= 2, 'the foreign key column is still drawn in Order');
    assert.strictEqual(await page.evaluate(() => M.r.length), 1, 'the relationship is still in the model'); assert.ok(!(await page.evaluate(() => document.querySelector('#bar [data-cmd=showHidden]').disabled)));
    await page.evaluate(() => { showDiagram(null); draw(); }); assert.strictEqual(await page.locator('#cv g[data-r]').count(), 1, 'the main diagram still shows it'); await page.evaluate(() => { showDiagram(M.diagrams[0].id); draw(); });
    await page.evaluate(() => { sel = 'cu'; }); await cmd(page, 'showHidden'); await until(page, () => !M.r[0].hid); assert.strictEqual(await page.locator('#cv g[data-r]').count(), 1, 'drawn again');
    // Delete from Model + Make Foreign Keys Native: the relationship goes, the column stays as an ordinary one
    await menu(); await page.locator('.menu .mi .ml', { hasText: /^Hide Relationship\(s\)$/ }).click(); await until(page, () => document.getElementById('hr').open); await page.check('#hr-del'); await page.check('#hr-nat'); await page.click('#hr-yes'); await until(page, () => M.r.length === 0);
    assert.deepStrictEqual(await page.evaluate(() => M.e.find(e => e.id === 'or').a.map(a => [a.n, !!a.fk])), [['Order Id', false], ['Customer Id', false]]);
    // an entity's menu in a submodel says Remove Entity: it leaves the submodel, not the model
    const hd = page.locator('#cv g[data-e] .hd').first(); await hd.click({ button: 'right', position: { x: 6, y: 6 } }); const items = await page.locator('.menu .mi .ml').allTextContents(); assert.ok(items.includes('Remove Entity') && !items.includes('Delete Entity'), items.join('|'));
    await page.locator('.menu .mi .ml', { hasText: /^Remove Entity$/ }).click(); await until(page, () => M.diagrams[0].objs.length === 1); assert.strictEqual(await page.evaluate(() => M.e.length), 2);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
