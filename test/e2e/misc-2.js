// Browser tests for earlier fixes.
const assert = require('assert');
const fs = require('fs'), path = require('path');
const { launch, tmp, until, stub, cmd, openDrop } = require('../helpers');
const { sample, clone, mutations } = require('../fixtures');
const ddlm = require('../../ddl.js');
const insert = async (page, drop, label) => { await openDrop(page, drop); await page.locator('.menu .mi .ml').filter({ hasText: new RegExp(`^${label}$`) }).click(); };

module.exports = test => {
  test('misc-2: the Oracle User Wizard has five pages (Properties + Roles + Extended Properties + Quota, System Privileges, table permissions, definition, DDL); Add opens Select Roles; the DDL page writes the expected text; Finish stores it all', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e))); page.setDefaultTimeout(9000);
    await page.evaluate(() => { load({ v: 2, target: 'oracle', views: [], r: [], dbroles: [{ id: 'ro1', n: 'readers' }, { id: 'ro2', n: 'writers' }], e: [{ id: 'e1', n: 'Cust', x: 100, y: 60, a: [{ id: 'a1', n: 'Id', t: 'CHAR(10)', pk: true }] }] }, null, true); commit(); });
    await insert(page, 'objects', 'User'); const b = await page.locator('#cv').boundingBox(); await page.mouse.click(b.x + 300, b.y + 300); await until(page, () => document.getElementById('dpw').open);
    const h3 = () => page.locator('#dpw h3').textContent(), btn = a => page.isDisabled(`#dpw [data-act=${a}]`);
    assert.strictEqual(await h3(), 'User Wizard - Page 1 of 5'); assert.deepStrictEqual([await btn('back'), await btn('next'), await btn('ok')], [true, true, true], 'Back, Next and Finish are grey until a name is typed');
    const txt = await page.locator('#dpw').innerText(); for (const w of ['Properties', 'User Name', 'Password', 'Externally', 'Globally', 'Account Locked', 'Password Encrypted', 'Password Expired', 'Roles', 'Add', 'Drop', 'Extended Properties', 'Default Tablespace', 'Temporary', 'Profile', 'Tablespace Quota', 'Set Quota...']) assert.ok(txt.includes(w), w);
    await page.fill('#dpw [data-f=n]', 'scott'); await page.fill('#dpw [data-wf=pw]', 'tiger'); await page.check('#dpw [data-wf=lock]'); await page.check('#dpw [data-wf=expire]'); await page.check('#dpw [data-wf=penc]');
    assert.deepStrictEqual([await btn('back'), await btn('next'), await btn('ok')], [true, false, false]);
    await page.click('#dpw [data-act=addrole]'); await until(page, () => document.getElementById('dsr').open); const sr = await page.locator('#dsr').innerText(); for (const w of ['Select Roles to Apply to the User', 'Select All', 'Unselect All', 'readers', 'writers', 'OK', 'Cancel', 'Help']) assert.ok(sr.includes(w), w);
    await page.click('#dsr [data-act=all]'); await page.click('#dsr [data-act=ok]'); await until(page, () => !document.getElementById('dsr').open); assert.deepStrictEqual(await page.locator('#dpw [data-role]').allTextContents(), ['readers', 'writers']);
    await page.click('#dpw [data-act=next]'); assert.strictEqual(await h3(), 'User Wizard - Page 2 of 5'); assert.ok((await page.locator('#dpw').innerText()).includes('System Privilege') && (await page.locator('#dpw').innerText()).includes('ADMINISTER DATABASE TRIGGER'));
    await page.click('#dpw [data-act=next]'); assert.strictEqual(await h3(), 'User Wizard - Page 3 of 5'); assert.ok((await page.locator('#dpw').innerText()).includes('Show inherited permissions'));
    assert.deepStrictEqual(await page.locator('#dpw .uw-grid th').allTextContents(), ['Table Name', 'INS', 'SEL', 'UPD', 'DEL', 'REF', 'ALT', 'INDEX']);
    await page.click('#dpw [data-cell$="|SELECT"]'); await page.click('#dpw [data-act=grant]');
    await page.click('#dpw [data-act=next]'); assert.strictEqual(await h3(), 'User Wizard - Page 4 of 5'); assert.ok((await page.locator('#dpw').innerText()).includes('Enter a definition here:')); await page.fill('#dpw [data-wf=def]', 'Scott owns the demo schema');
    await page.click('#dpw [data-act=next]'); assert.strictEqual(await h3(), 'User Wizard - Page 5 of 5'); assert.ok(await btn('next'), 'Next is grey on the last page');
    assert.strictEqual(await page.inputValue('#dpw [data-f=ddl]'), 'CREATE USER scott IDENTIFIED BY "tiger"\n    PASSWORD EXPIRE\n    ACCOUNT LOCK\n;', 'the DDL page text'); assert.ok(await page.locator('#dpw [data-f=ddl]').evaluate(t => t.readOnly));
    await page.click('#dpw [data-act=ok]'); await until(page, () => !document.getElementById('dpw').open);
    assert.deepStrictEqual(await page.evaluate(() => { const u = M.dbusers[0]; return [u.n, u.pw, u.lock, u.expire, u.penc, u.rl, u.def, M.e[0].gr.map(g => [g.to, g.priv])]; }), ['scott', 'tiger', true, true, true, ['readers', 'writers'], 'Scott owns the demo schema', [['scott', ['SELECT']]]]);
    const sql = await page.evaluate(() => sql(M, "oracle", { users: M.dbusers.map(u => u.id) })); assert.ok(sql.includes('CREATE USER scott IDENTIFIED BY "tiger"\n    PASSWORD EXPIRE\n    ACCOUNT LOCK\n;'), sql);
    assert.strictEqual(errs.length, 0, errs.join('\n')); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  test('misc-2: Compare against an SQL file: title Page n of N, Update target greyed AND ticked, Finish grey on the results page and Next leads to the script page', async () => {
    const A = sample(), B = clone(A); mutations.find(x => x[0] === 'add nullable column')[1](B); const f = path.join(tmp(), 'target.sql'); fs.writeFileSync(f, ddlm.sql(A, 'postgres'));
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await page.evaluate(m => { load(m, null, true); }, B);
    await page.selectOption('#viewmode', 'physical'); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
    assert.ok(/^Compare and Merge Utility - Page 1 of \d$/.test(await page.textContent('#cw-title')));
    await page.check('#cw-body input[value=sql]'); await page.selectOption('#cw-dialect', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
    await page.click('#cw-next'); await until(page, () => cw.page === 'options'); assert.strictEqual(await page.textContent('#cw-title'), 'Compare and Merge Utility - Page 2 of 4');
    assert.deepStrictEqual(await page.evaluate(() => { const b = document.querySelector('[data-o=upd]'); return [b.disabled, b.checked]; }), [true, true], 'Update target model: greyed and ticked');
    await page.click('#cw-next'); await until(page, () => cw.page === 'objects');
    assert.deepStrictEqual(await page.locator('#cw-body [role=tab]').allTextContents(), ['Objects', 'Views', 'Stored Procedures', 'Functions', 'Sequences'], 'the physical objects tabs'); assert.strictEqual(await page.locator('#cw-body select:has-text("Names")').count(), 0, 'no Display box on the physical page');
    await page.click('#cw-next'); await until(page, () => cw.page === 'results');
    const add = await page.evaluate(() => cw.rows.find(r => r.kind === 'add-column').id); await page.selectOption(`select[data-res="${add}"]`, 'toTarget');
    assert.deepStrictEqual(await page.evaluate(() => [document.getElementById('cw-next').disabled, document.getElementById('cw-finish').disabled]), [false, true], 'Next is live, Finish is grey: the script page is not optional');
    await page.click('#cw-next'); await until(page, () => cw.page === 'script'); assert.strictEqual(await page.textContent('#cw-title'), 'Compare and Merge Utility - Page 5 of 5'); assert.strictEqual(await page.locator('#cw-finish').isEnabled(), true);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  test('misc-2: the data flow canvas menu lists every item in its order', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(() => { const df = LN.addDataFlow(M, { n: 'Flow1' }); lnOpenFlow(df.id); }); await until(page, () => !document.getElementById('lnwin').hidden);
    await page.click('#lnw-cv', { button: 'right', position: { x: 300, y: 300 } });
    assert.deepStrictEqual(await page.locator('.menu .mi .ml').allTextContents(), ['Select', 'Insert Transformation', 'Insert Data Stream', 'Edit Data Flow', 'Generate Reports...', 'Diagram And Object Display Options...', 'Zoom Level', 'Zoom Window', 'Colors & Fonts...', 'Align Objects', 'Print Model...']);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
  test('misc-2: a selected entity has a dashed blue outline, a blue name bar and blue handles', async () => {
    const { app, page } = await launch(tmp());
    await page.evaluate(() => { load({ v: 2, target: 'postgres', views: [], r: [], e: [{ id: 'e1', n: 'Cust', x: 100, y: 60, a: [{ id: 'a1', n: 'Id', t: 'CHAR(10)', pk: true }] }] }, null, true); sel = 'e1'; panel(); draw(); });
    const st = await page.evaluate(() => { const g = document.querySelector('g[data-e].sel'), c = x => getComputedStyle(g.querySelector(x)); return [c('.box').strokeDasharray !== 'none', c('.hd').fill, c('.rh').fill]; });
    assert.deepStrictEqual(st, [true, 'rgb(59, 130, 246)', 'rgb(47, 111, 220)']);
    await page.evaluate(() => { sel = null; panel(); draw(); }); assert.strictEqual(await page.evaluate(() => getComputedStyle(document.querySelector('g[data-e] .box')).strokeDasharray), 'none', 'unselected: solid');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
