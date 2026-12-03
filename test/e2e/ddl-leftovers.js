// DDL leftovers (browser): Users and Roles, the Permissions tab, Generate Database users / roles tabs, rules / defaults as objects, multiple files, Capacity Planning,
// check constraint name, PostgreSQL identity, empty trigger editors.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, toast, gdFinishTo } = require('../helpers');

const model = target => ({ v: 2, target, name: 'Shop', r: [], e: [{ id: 'cu', n: 'Customer', x: 0, y: 0, a: [{ id: 'cu_0', n: 'Customer Id', t: 'CHAR(10)', pk: true }, { id: 'cu_1', n: 'Age', t: 'INTEGER' }, { id: 'cu_2', n: 'Amt', t: 'INTEGER' }] }] });
const openTab = async (page, tab) => { await page.selectOption('#viewmode', 'physical'); await page.evaluate(t => openEe('cu', t), tab); await until(page, () => document.getElementById('ee').open); };

module.exports = test => {
  test('ddl-leftovers: users and roles, grants and revokes in the Table Editor, written by Build Database Script (tick the users and roles; permission option on)', async () => {
    const dir = tmp(), out = path.join(dir, 'shop.sql');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('sqlserver'));
    await cmd(page, 'users'); await until(page, () => document.getElementById('ur').open);
    await page.click('#ur-newu'); await page.fill('#ur [data-uf=n]', 'Report User'); await page.fill('#ur [data-uf=login]', 'rep_login');
    await page.click('#ur-newr'); await page.fill('#ur [data-uf=n]', 'Data Writers');
    await page.click('#ur-newr'); await page.fill('#ur [data-uf=n]', 'x"; DROP TABLE y; --'); await page.click('#ur-ok'); assert.ok(/bad database role/.test(await page.locator('#ur-err').textContent()), 'a hostile name is refused with a reason');
    await page.fill('#ur [data-uf=n]', 'Auditors'); await page.click('#ur-ok'); await until(page, () => !document.getElementById('ur').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.dbusers.map(u => [u.n, u.login]), M.dbroles.map(r => r.n)]), [[['Report User', 'rep_login']], ['Data Writers', 'Auditors']]);
    // Permissions tab: a privilege is Grant or Revoke; the grantee comes from the model's users and roles
    await openTab(page, 'perm');
    // (the Permissions tab is a matrix of users and roles by privilege; select cells, then Grant or Revoke)
    const cell = (n, p) => `#ee [data-pcell="${n}"][data-pp=${p}]`, pick = async (n, p, add) => page.click(cell(n, p), add ? { modifiers: ['Control'] } : {});
    assert.deepStrictEqual(await page.locator('#ee .permx th').allTextContents(), ['Property', 'INSERT', 'SELECT', 'UPDATE', 'DELETE', 'REFERENCES'], 'SQL Server: no ALTER or INDEX');
    assert.deepStrictEqual(await page.locator('#ee .permx tr.grp').allTextContents(), ['Users', 'Roles'], 'the users and roles of the model, grouped');
    await pick('Report User', 'INSERT'); await pick('Report User', 'SELECT', true); await page.click('#ee [data-pgr=G]');
    await pick('Data Writers', 'SELECT'); await page.click('#ee [data-pgr=R]'); await pick('Data Writers', 'UPDATE'); await page.click('#ee [data-pgr=G]');
    assert.strictEqual(await page.locator(cell('Data Writers', 'SELECT')).textContent(), '✖'); assert.strictEqual(await page.locator(cell('Report User', 'INSERT')).textContent(), '✔');
    await page.click('#ee [data-et=ddl]'); const ddl = await page.textContent('#ee pre.ddl'); assert.ok(ddl.includes('GRANT INSERT ON Customer TO Report_User') && ddl.includes('REVOKE SELECT ON Customer FROM [Data Writers]') && ddl.includes('GRANT UPDATE ON Customer TO [Data Writers]'), ddl);
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].gr.map(g => [g.to, g.priv, g.rv || []])), [['Report User', ['INSERT', 'SELECT'], []], ['Data Writers', ['UPDATE'], ['SELECT']]]);
    // Generate Database: Users and Roles tabs, nothing ticked at first
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.click('#gd-next');
    assert.deepStrictEqual(await page.locator('#gd-body [data-gtab]').allTextContents(), ['Tables', 'Indexes', 'Users', 'Roles', 'Schemas', 'Model', 'General Options']);
    await page.click('#gd-body [data-gtab=users]'); assert.deepStrictEqual(await page.locator('#gd-body [data-gu]').evaluateAll(c => c.map(x => x.checked)), [false]); await page.click('#gd-all');
    await page.click('#gd-body [data-gtab=roles]'); assert.deepStrictEqual(await page.locator('#gd-body [data-gr]').evaluateAll(c => c.map(x => x.checked)), [false, false]); await page.locator('#gd-body [data-gr]').first().check();
    await page.click('#gd-body [data-gtab=tables]'); await page.check('#gd-body [data-gk=perms]');
    await page.click('#gd-next'); await page.click('#gd-prev'); await until(page, () => !!document.getElementById('gd-pre'));
    const pre = await page.textContent('#gd-pre'); assert.ok(pre.includes('CREATE ROLE "Data Writers"') && !pre.includes('Auditors') && pre.includes('CREATE USER Report_User FOR LOGIN rep_login'), pre);
    await gdFinishTo(app, page, out);
    const sql = fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n'); assert.ok(sql.trimEnd().endsWith('GRANT DELETE'.slice(0, 0) + 'GRANT UPDATE ON Customer TO [Data Writers]\ngo'), sql.slice(-300)); assert.ok(sql.indexOf('Role: Data_Writers') < sql.indexOf('Table: Customer') && sql.indexOf('REVOKE SELECT ON Customer FROM [Data Writers]') > sql.indexOf('GRANT SELECT ON Customer TO Report_User'));
    assert.deepStrictEqual(await page.evaluate(() => M.gen || {}), { perms: true }, 'Generate object permission is kept; which users and roles to write is a choice of the run, not a saved option');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('ddl-leftovers: Build Database Script writes SQL Server rules and defaults as objects bound with sp_bindrule / sp_bindefault, and one file per object', async () => {
    const dir = tmp();
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); const o = DDO.add(M, 'default', { n: 'Def Zero', x: '0' }), r = DDO.add(M, 'rule', { n: 'PosRule', x: '@var > 0' }); M.e[0].a[1].df = o.id; M.e[0].a[1].ru = r.id; }, model('sqlserver'));
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.click('#gd-next'); await page.click('#gd-body [data-gtab=general]');
    const val = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#gd-body [data-gk]')].filter(i => i.type !== 'radio' || i.checked).map(i => [i.dataset.gk, i.type === 'checkbox' ? i.checked : i.value])));
    const g = await val(); assert.deepStrictEqual([g.rules, g.ruleMode, g.ruleDrop, g.defaults, g.defMode, g.defDrop, g.udts, g.udtDrop, g.tableCheck], [true, 'inline', false, true, 'inline', false, true, false, false], 'the defaults');
    assert.deepStrictEqual(await page.locator('#gd-body label:has([data-gk=ruleMode]), #gd-body label:has([data-gk=defMode])').allTextContents().then(a => a.map(s => s.trim())), ['using sp_bindrule', 'using inline CHECK constraint', 'using sp_bindefault', 'using inline declared default']);
    await page.check('#gd-body [data-gk=ruleMode][value=bind]'); await page.check('#gd-body [data-gk=defMode][value=bind]'); await page.check('#gd-body [data-gk=ruleDrop]');
    await page.click('#gd-next'); await page.click('#gd-prev'); await until(page, () => !!document.getElementById('gd-pre'));
    const pre = await page.textContent('#gd-pre'); assert.ok(pre.includes('CREATE DEFAULT "Def Zero" AS 0\ngo') && pre.includes('DROP RULE PosRule') && pre.includes('EXEC sp_bindefault "Def Zero", "Customer.Age"\ngo\nEXEC sp_bindrule PosRule, "Customer.Age"\ngo') && !/CHECK|DEFAULT 0/.test(pre.slice(pre.indexOf('CREATE TABLE'))), pre);
    await page.click('#gd-back'); await page.click('#gd-back'); await page.check('#gd-body [data-gm="1"]'); await page.click('#gd-next'); await page.click('#gd-next');
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#gd-finish'); await until(page, () => !!document.getElementById('gd-log')); await page.click('#gd-close');
    const files = fs.readdirSync(dir, { recursive: true }).map(f => String(f).replace(/\\/g, '/')).sort(); assert.deepStrictEqual(files.filter(f => f.endsWith('.sql')), ['Defaults/Def Zero.sql', 'Header.sql', 'Rules/PosRule.sql', 'Tables/Customer.sql']);
    const t = fs.readFileSync(path.join(dir, 'Tables', 'Customer.sql'), 'utf8'); assert.ok(t.includes('CREATE TABLE Customer(') && t.includes('EXEC sp_bindrule PosRule, "Customer.Age"'), t);
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('ddl-leftovers: Size Estimate tab inputs and the sizes they give, and the model-wide dialog', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('sqlserver'));
    await openTab(page, 'cap');
    assert.deepStrictEqual(await page.locator('#ee table tr').first().locator('th').allTextContents(), ['Column', 'Datatype', 'Nulls', 'Alloc. Width', 'Avg. Width', 'Percent Null']);
    await page.fill('#ee [data-p="cap.rows"]', '1000'); assert.ok((await page.innerText('#ee-body')).includes('Average Row Size: 18.000000'), 'CHAR(10) + int + int = 10 + 4 + 4');
    await page.click('#ee [data-p="cap.rows"]'); await page.evaluate(() => document.querySelector('#ee [data-p="cap.rows"]').dispatchEvent(new Event('change', { bubbles: true })));
    await page.fill('#ee [data-p="a.2.cap.aw"]', '12'); await page.dispatchEvent('#ee [data-p="a.2.cap.aw"]', 'change'); await page.click('#ee [data-capidx=pk]'); await page.click('#ee [data-capidx=pk]');
    const body = async () => (await page.innerText('#ee-body')).replace(/\s+/g, ' ');
    assert.ok((await body()).includes('Average Row Size: 26.000000') && /Initial 25\.4K 9\.8K/.test(await body()), await body());
    await page.check('#ee [data-p="cap.dyn"][value="1"]'); await until(page, () => !document.querySelector('#ee [data-p="cap.grow"]').disabled);
    await page.fill('#ee [data-p="cap.grow"]', '100'); await page.selectOption('#ee [data-p="cap.unit"]', 'rows'); await page.selectOption('#ee [data-p="cap.per"]', 'week'); await page.fill('#ee [data-p="cap.max"]', '9000');
    await page.dispatchEvent('#ee [data-p="cap.max"]', 'change'); await page.click('#ee [data-et=cap]');
    assert.ok(/Projected - 3 months 58\.0K/.test(await body()), 'rows 1000 + 100 x 90 / 7 = 2286, x 26 / 1024 = 58.0K: ' + await body());
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].cap, M.e[0].a[2].cap]), [{ rows: 1000, dyn: true, grow: 100, unit: 'rows', per: 'week', max: 9000 }, { aw: 12 }]);
    await cmd(page, 'capacity'); await until(page, () => document.getElementById('cp').open);
    await page.click('#cp-body [data-cptab=growth]'); // Growth Analysis is its own tab
    await page.selectOption('#cp-m', '3'); const cp = (await page.innerText('#cp-body')).replace(/\s+/g, ' '); assert.ok(/Customer Table unspecified 25\.4K 58\.0K 228\.5K/.test(cp) && /Total 25\.4K 58\.0K 228\.5K/.test(cp), cp);
    await page.selectOption('#cp-m', '1'); assert.ok(/Customer Table unspecified 25\.4K 36\.3K/.test((await page.innerText('#cp-body')).replace(/\s+/g, ' ')), 'one month = 30 days');
    await page.click('#cp-close'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('ddl-leftovers: check constraint name, PostgreSQL identity (Generated by Default), and the trigger editor opens empty', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('postgres'));
    await openTab(page, 'attrs'); await page.locator('#ee [data-ae]').nth(1).click(); await until(page, () => document.getElementById('ae').open);
    await page.check('#ae [data-ap=ai]'); await page.fill('#ae [data-ap=seed]', '100'); await page.fill('#ae [data-ap=inc]', '5'); await page.check('#ae [data-ap=gbd]');
    await page.click('#ae-ok'); await page.locator('#ee [data-ae]').nth(2).click(); await until(page, () => document.getElementById('ae').open);
    await page.click('#ae [data-aet="Validation Rule/Constraint"]'); await page.fill('#ae [data-ap=rt]', '@var < 200'); await page.fill('#ae [data-ap=rn]', 'ckAmt'); await page.click('#ae-ok');
    await page.click('#ee [data-et=ddl]'); const ddl = await page.textContent('#ee pre.ddl');
    assert.ok(/"Age" +integer +GENERATED BY DEFAULT AS IDENTITY \(START WITH 100 INCREMENT BY 5\),/.test(ddl) && /CONSTRAINT "ckAmt" CHECK \("Amt" < 200\),|CONSTRAINT ckAmt CHECK \("Amt" < 200\),/.test(ddl) && !/NOT NULL,\n.*ckAmt/.test(ddl), ddl);
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].a[1].gbd, M.e[0].a[2].rn]), [true, 'ckAmt']);
    // a new trigger or procedure has no name and no body
    await page.evaluate(() => CMDS.newTrigger('cu')); await until(page, () => document.getElementById('px').open);
    assert.strictEqual(await page.inputValue('#px [data-pf=n]'), ''); assert.strictEqual(await page.inputValue('#px-sql'), ''); await page.click('#px-ok'); assert.ok(/needs a name/.test(await page.locator('#px-err').textContent()), 'no name, no OK');
    await page.click('#px-cancel'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
