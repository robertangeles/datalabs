// Browser tests for earlier fixes. Invented names only.
const assert = require('assert');
const { launch, tmp, until, cmd, stub, relTool } = require('../helpers');

const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 40, 40), E('or', 'Order', 300, 40)] });
const view = async (page, v) => { await page.evaluate(x => { const el = document.getElementById('viewmode'); el.value = x; el.dispatchEvent(new Event('change')); fit(); }, v); await until(page, x => VIEW === x, v); };
const off = (page, c) => page.evaluate(x => document.querySelector(`#bar [data-cmd=${x}]`).disabled, c);
const lineAt = (page, f = 0.15) => page.evaluate(k => { const p = document.querySelector('#cv g[data-r] path.rel'), q = p.getPointAtLength(p.getTotalLength() * k), m = p.getScreenCTM(); return { x: q.x * m.a + m.e, y: q.y * m.d + m.f }; }, f);
const LOCKED = ['universalNaming', 'nstUtility', 'users', 'procs', 'createDataFlow', 'lineage'];

module.exports = test => {
  test('c3b1: a command the independent physical view greys comes back when the view returns to logical; Find and Replace Names is never greyed and searches every model', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); commit(); }, MODEL());
    await page.click('#rtabs [data-tab=design]');
    for (const c of LOCKED) assert.strictEqual(await off(page, c), false, c + ' starts enabled');
    await view(page, "physical"); await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 0 }); });
    await page.evaluate(() => CMDS.makeIndependent()); await until(page, () => isOwned(M));
    await page.evaluate(() => { const o = M.e.find(e => e.n === 'Customer'); o.n = 'Client Account'; commit(); });
    assert.strictEqual(await off(page, 'nstUtility'), true, 'greyed on the independent physical model');
    assert.strictEqual(await off(page, 'universalNaming'), false, 'Find and Replace Names stays on');
    await view(page, 'logical');
    for (const c of LOCKED) assert.strictEqual(await off(page, c), false, c + ' is enabled again in the logical view');
    await view(page, 'physical');
    await cmd(page, 'universalNaming'); await until(page, () => document.getElementById('unu').open);
    assert.ok((await page.evaluate(() => UNU.scopeList(rootOf(M)).map(x => x[0]))).some(v => /^phys:/.test(v)), 'Model Scope lists the independent model');
    await page.fill('#unu [data-un=find]', 'Client'); await page.click('#un-search');
    assert.ok((await page.textContent('#unu .un-tree')).includes('Client Account'), 'the independent model is searched');
    await page.fill('#unu [data-un=find]', 'Customer'); await page.click('#un-search');
    assert.ok((await page.textContent('#unu .un-tree')).includes('Customer'), 'and the logical model');
    await page.click('#un-close'); assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('c3b2: the Oracle Table Editor DDL tab shows USING INDEX LOGGING and the table clauses, and follows the Storage and Partitions tabs', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); M.target = 'oracle'; commit(); }, MODEL());
    await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); }); await until(page, () => VIEW === 'physical');
    await page.evaluate(() => openEe('cu', 'ddl')); await until(page, () => document.getElementById('ee').open);
    let t = await page.textContent('#ee pre.ddl'); assert.ok(t.includes('USING INDEX\n        LOGGING\n)\nLOGGING\nNOPARALLEL\nNOCACHE\nNOCOMPRESS'), t);
    await page.click('#ee [data-et=store]'); await page.fill('#ee [data-p="st.ora.pctFree"]', '10'); await page.fill('#ee [data-p="st.ora.initExt"]', '64'); await page.check('#ee [data-p="st.ora.cache"]'); await page.check('#ee [data-p="st.ora.rowMove"]');
    await page.click('#ee [data-et=ddl]'); t = await page.textContent('#ee pre.ddl'); assert.ok(t.includes(')\nPCTFREE 10\nLOGGING\nNOPARALLEL\nSTORAGE(INITIAL 64K\n    )\nCACHE\nENABLE ROW MOVEMENT\nNOCOMPRESS'), t);
    await page.click('#ee-cancel'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('c3b3: Show Containment Properties off removes the Containment group from the Relationship Editor; Edit Primary Key Name has the Manual Sequence sentence and reorders only with Manual', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const m = MODEL(); m.e[0].a.push({ id: 'cu_k2', n: 'Region Id', t: 'CHAR(10)', pk: true }); await page.evaluate(x => { load(x, null, true); addRel(M, 'cu', 'or'); commit(); }, m);
    const re = async () => { await page.evaluate(() => openRe(M.r[0].id)); await until(page, () => document.getElementById('re').open); const n = await page.locator('#re legend', { hasText: 'Containment' }).count(); await page.evaluate(() => document.getElementById('re').close()); return n; };
    assert.strictEqual(await re(), 1, 'shown by default');
    await page.evaluate(() => { M.opt = { noContain: true }; }); assert.strictEqual(await re(), 0, 'Show Containment Properties unticked: no Containment group');
    await page.evaluate(() => { delete M.opt; });
    const pke = async (fn) => { await page.evaluate(() => openEe('cu', 'keys')); await until(page, () => document.getElementById('ee').open); await page.locator('#ee [data-kdbl=pk]').dblclick(); await until(page, () => document.getElementById('pke').open); await fn(); };
    await pke(async () => {
      assert.strictEqual(await page.locator('#pke h3').textContent(), 'Edit Primary Key Name'); assert.ok((await page.textContent('#pke .hint')).includes('may be reordered by setting the "Manual" option in Model Options'));
      await page.click('#pke [data-pk-row="1"]'); assert.ok(await page.locator('#pke [data-pk-mv="-1"]').isDisabled(), 'Up and Down are grey without Manual Sequence'); await page.click('#pke [data-pk-b=cancel]');
    }); await page.evaluate(() => document.getElementById('ee').close());
    await page.evaluate(() => { M.opt = { pkSeq: 'man' }; });
    await pke(async () => {
      await page.click('#pke [data-pk-row="1"]'); await page.click('#pke [data-pk-mv="-1"]'); assert.deepStrictEqual(await page.locator('#pke tr[data-pk-row]').allTextContents(), ['Region Id', 'Customer Id']);
      await page.fill('#pke [data-pk-n]', 'PK_Account'); await page.click('#pke [data-pk-b=ok]');
    });
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].pkn, M.e[0].a.filter(a => a.pk).map(a => a.n)]), ['PK_Account', ['Region Id', 'Customer Id']]);
    assert.ok((await page.evaluate(() => sql(M, 'postgres'))).includes('PRIMARY KEY ("Region Id", "Customer Id")') || (await page.evaluate(() => sql(M, 'postgres'))).includes('"Region_Id"'), 'the key is written in the new order');
    assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('c3b4: double-click on a related table in the Foreign Keys tab asks Save Changes, then opens it; the intro says so', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(x => { load(x, null, true); addRel(M, 'cu', 'or'); commit(); }, MODEL()); await view(page, 'physical');
    const open = async () => { await page.evaluate(() => openEe('or', 'fks')); await until(page, () => document.getElementById('ee').open); };
    await open(); assert.ok((await page.textContent('#ee-body .hint')).includes('The relationships of this entity. Double-click a parent or child to edit it.'));
    await page.locator('#ee tr[data-eeopen]').dblclick(); await until(page, () => document.getElementById('eesv').open); assert.strictEqual(await page.textContent('#eesv-q'), 'Save changes to this table?');
    await page.click('#eesv [data-sv=cancel]'); assert.ok(await page.evaluate(() => eeId === 'or' && document.getElementById('ee').open), 'Cancel stays');
    await page.click('#ee [data-et=general]'); await page.fill('#ee [data-p=n]', 'Purchase'); await page.click('#ee [data-et=fks]');
    await page.locator('#ee tr[data-eeopen]').dblclick(); await until(page, () => document.getElementById('eesv').open); await page.click('#eesv [data-sv=no]'); await until(page, () => eeId === 'cu' && document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'or').n), 'Order', 'No: the changes are dropped');
    await page.locator('#ee tr[data-eeopen]').dblclick(); await until(page, () => document.getElementById('eesv').open); await page.click('#eesv [data-sv=no]'); await until(page, () => eeId === 'or' && document.getElementById('ee').open);
    await page.click('#ee [data-et=general]'); await page.fill('#ee [data-p=n]', 'Purchase'); await page.click('#ee [data-et=fks]'); await page.locator('#ee tr[data-eeopen]').dblclick(); await until(page, () => document.getElementById('eesv').open); await page.click('#eesv [data-sv=yes]');
    await until(page, () => eeId === 'cu' && document.getElementById('ee').open); assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'or').n), 'Purchase', 'Yes: saved first');
    await page.evaluate(() => document.getElementById('ee').close()); assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('c3b5: relationship menus, editors and dialogs', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const m = MODEL(); await page.evaluate(x => { load(x, null, true); addRel(M, 'cu', 'or'); const t = DDO.add(M, 'atype', { n: 'Owner', use: ['Relationship'] }); DDO.add(M, 'att', { ty: t.id, n: 'Steward', vt: 'text', v: 'x' }); commit(); fit(); }, m);
    // Design > Relationships: a header with the notation, an icon on every item, no radio dot
    await page.click('#rtabs [data-tab=design]'); await page.click('#bar [data-drop=rel]'); await until(page, () => document.querySelector('.menu .mhead'));
    assert.strictEqual(await (await page.locator('.menu .mhead').textContent()).trim(), 'IE Crows Feet'); assert.strictEqual(await page.locator('.menu .mi svg').count(), 8); assert.strictEqual(await page.locator('.menu [role=menuitemradio]').count(), 0); await page.keyboard.press('Escape'); await page.mouse.click(5, 5);
    // the line menu: Automation Scripts, Compare and Merge, Build Database Script (grey in the logical view), Generate Reports, and the Edit group last
    const at = await lineAt(page); await page.mouse.click(at.x, at.y, { button: 'right' }); await until(page, () => document.querySelector('.menu .mi'));
    const labels = await page.locator('.menu .mi .ml').allTextContents(); assert.deepStrictEqual(labels.slice(-5), ['Generate Reports…', 'Edit Relationship…', 'Delete Relationship', 'Edit Rolenames…', 'Set Verb Position To Default']);
    for (const l of ['Automation Scripts', 'Add/Remove Script Shortcuts', 'Compare and Merge Utility…', 'Build Database Script…']) assert.ok(labels.includes(l), l);
    assert.ok(await page.locator('.menu .mi', { hasText: 'Build Database Script' }).evaluate(n => n.classList.contains('off')), 'greyed in the logical view');
    // Edit Rolenames is the small dialog
    await page.locator('.menu .mi .ml', { hasText: /^Edit Rolenames…$/ }).click(); await until(page, () => document.getElementById('rn').open);
    assert.strictEqual(await page.locator('#rn h3').textContent(), 'Edit RoleName'); assert.ok(!(await page.evaluate(() => document.getElementById('re').open)), 'not the Relationship Editor');
    assert.strictEqual(await page.locator('#rn [data-rnf=sync]').isChecked(), true); await page.fill('#rn [data-rnf=role]', 'Buyer'); assert.strictEqual(await page.inputValue('#rn [data-rnf=crole]'), 'Buyer', 'Synchronize: the column rolename follows'); await page.click('#rn-ok'); await until(page, () => !document.getElementById('rn').open);
    assert.ok(await page.evaluate(() => M.e.find(e => e.id === 'or').a.some(a => a.fk && a.fk.role === 'Buyer')), 'the rolename is set');
    // rich text Definition; the Custom Property Bindings Available list and grid
    await page.evaluate(() => openRe(M.r[0].id, 'def')); await until(page, () => document.getElementById('re').open);
    assert.strictEqual(await page.locator('#re-body [data-rcmd]').count(), 13); await page.locator('#re-body [data-rich=d]').click(); await page.keyboard.type('Pays on time'); await page.evaluate(() => document.execCommand('selectAll')); await page.click('#re-body [data-rcmd=bold]');
    await page.click('#re-tabs [data-rt=att]'); assert.deepStrictEqual(await page.locator('#re-body .bp .plist li').allTextContents(), ['Main', 'Owner', 'Steward']);
    await page.click('#re-body [data-bp="sel:' + await page.evaluate(() => M.atts[0].id) + '"]'); await page.click('#re-body [data-bp=add]'); assert.strictEqual(await page.locator('#re-body .bp table tr').count(), 2, 'the bound property is in the grid'); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.r[0].d, /<b|font-weight/.test(M.r[0].dh || ''), (M.r[0].ab || []).length]), ['Pays on time', true, 1]);
    // Duplicate Relationship is a single-key form; Synchronize is enabled; unticking it lets the physical column name differ
    await page.evaluate(x => { load(x, null, true); addRel(M, 'cu', 'or'); commit(); fit(); }, MODEL()); await relTool(page, 'nonid');
    const hit = async name => { const id = await page.evaluate(n => M.e.find(e => e.n === n).id, name); const bb = await page.locator(`#cv g[data-e="${id}"] .hd`).first().boundingBox(); await page.mouse.click(bb.x + bb.width / 2, bb.y + bb.height / 2); };
    await hit('Customer'); await hit('Order'); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Duplicate Relationship'); assert.strictEqual(await page.inputValue('#fk-an'), 'Customer Id'); assert.ok(await page.locator('#fkdlg [data-n=sync]').isEnabled(), 'Synchronize is enabled'); assert.strictEqual(await page.locator('#fkdlg table').count(), 0, 'no grid row per key');
    await page.fill('#fkdlg [data-n=role]', 'Payer'); assert.strictEqual(await page.inputValue('#fk-dcn'), 'Payer'); await page.uncheck('#fkdlg [data-n=sync]'); await page.fill('#fkdlg [data-n=crole]', 'payer_cd'); await page.click('#fk-ok'); await until(page, () => M.r.length === 2);
    assert.ok(await page.evaluate(() => M.e.find(e => e.id === 'or').a.some(a => a.fk && a.fk.role === 'Payer' && a.fk.crole === 'payer_cd')), 'the logical rolename and the column rolename differ');
    // the colour dialog
    await page.evaluate(() => openRelColor(M.r[0].id)); await until(page, () => document.getElementById('rcol').open);
    assert.strictEqual(await page.locator('#rcol-basic .rcsw').count(), 48); assert.ok(await page.locator('#rcol-def').isVisible()); assert.ok((await page.textContent('#rcol')).includes('Apply to All Submodels'));
    await page.click('#rcol-basic [data-rc="#ff0000"]'); await page.click('#rcol-ok'); await until(page, () => !document.getElementById('rcol').open); assert.strictEqual(await page.evaluate(() => M.r[0].col), '#ff0000');
    assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('c3b6: explorer menus and the Database tab Physical group', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); commit(); }, MODEL());
    const menu = async sel => { await page.click(sel, { button: 'right' }); await until(page, () => document.querySelector('.menu .mi')); const l = await page.locator('.menu .mi .ml').allTextContents(); await page.keyboard.press('Escape'); await page.mouse.click(2, 2); return l; };
    let l = await menu('#explorer [data-node=model]');
    for (const x of ['Validate Logical Model…', 'Submodel Synch Utility…', 'Export RDF (Turtle)…', 'Model Properties…', 'Comments…']) assert.ok(l.includes(x), 'Logical: ' + x);
    assert.ok(!l.includes('Validate Model'));
    l = await menu('#explorer .ex-row.area'); for (const x of ['Comments…', 'Export RDF (Turtle)…', 'Submodel Synch Utility…']) assert.ok(l.includes(x), 'Main Model: ' + x);
    assert.deepStrictEqual(await menu('#explorer [data-subf=ents]'), ['New Entity…', 'Collapse']); assert.deepStrictEqual(await menu('#explorer [data-subf=rels]'), ['New Relationship…', 'Collapse']);
    assert.deepStrictEqual(await menu('#explorer [data-subsec$=":attrs"]'), ['Expand']); assert.deepStrictEqual(await menu('#explorer [data-subsec$=":keys"]'), ['Expand']);
    assert.ok((await menu('#explorer .ex-h[data-sec=shapes]')).includes('New Shape…')); assert.ok(await page.locator('#explorer .ex-h[data-sec=views]').count(), 'the Views folder is in the logical view');
    await page.click('#rtabs [data-tab=database]'); assert.deepStrictEqual(await page.locator('#bar .rp.on .rg .rgt').allTextContents(), ['Target', 'Physical', 'Denormalization', 'Objects']);
    assert.deepStrictEqual(await page.locator('#bar [data-g="database.physical"] .lb').allTextContents(), ['Generate Physical Model', 'Add New', 'Physical Models', 'Make Independent']);
    await page.evaluate(() => { const v = document.getElementById('viewmode'); v.value = 'physical'; v.dispatchEvent(new Event('change')); }); await until(page, () => VIEW === 'physical');
    assert.strictEqual(await page.locator('#bar .rp.on [data-cmd=generatePhysical]').isHidden(), true, 'a physical view has only Add New');
    assert.deepStrictEqual(errs.filter(e => !/NaN NaN/.test(e)), []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
