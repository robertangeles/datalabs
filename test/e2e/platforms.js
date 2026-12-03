// Browser tests: platforms and versions (stage 5a): the Generate Physical Model wizard's platform and version combos, Change Database Platform (family, DB Platform Version, Select Mapping), the platform
// named in the bars, the View tools per platform version, and the script following the version.
const assert = require('assert');
const { launch, tmp, until, cmd, stub, platform } = require('../helpers');

const E = (id, n, x, y, cols = []) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'INTEGER', pk: true, ai: true }, ...cols.map(c => ({ id: id + '_' + c.replace(/\W/g, ''), n: c, t: c === 'Note' ? 'TEXT' : 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [{ id: 'v1', n: 'V1', sql: 'SELECT 1', x: 300, y: 300 }], r: [], e: [E('cu', 'Customer', 40, 40, ['Email', 'Note']), E('or', 'Customer Order', 300, 40)] });
const setup = page => page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); commit(); }, MODEL());
const answer = (app, yes) => app.evaluate(({ dialog }, y) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push(o.message); return { response: y ? 0 : 1 }; }; }, yes);
const opts = (page, sel) => page.locator(sel + ' option').evaluateAll(r => r.map(x => [x.textContent, x.disabled, x.title]));
const script = page => page.evaluate(() => { const X = JSON.parse(JSON.stringify(M)); return sql(X, X.target, { header: false, banner: null }); });

module.exports = test => {
  test('plat1: the wizard names a family and a version; the new physical model carries them, the bars show them and the script follows the version', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await cmd(page, 'generatePhysical'); await until(page, () => document.getElementById('pw').open);
    const fams = await opts(page, '#pw-platform'); assert.ok(!(await page.locator('#pw-version').count()), 'one combo lists the versions'); assert.ok(fams.length > 19, 'every version of the 16 families, MongoDB, JSON Instance and our SQLite');
    assert.deepStrictEqual(fams.filter(f => f[1]).map(f => f[0]), ['MongoDB 4.x', 'JSON Instance'], 'the families not generated yet are listed but cannot be chosen (stage 5c turned on Firebird, Generic ODBC, Google BigQuery, Hive)');
    assert.ok((await opts(page, '#pw-platform')).filter(f => f[1]).every(f => f[2] === 'not yet generated' || /^Not available: .*not built in this version\./.test(f[2])), 'each says why');
    await page.fill('#pw-name', 'Ora'); await platform(page, 'oracle');
    assert.deepStrictEqual((await opts(page, '#pw-platform')).map(x => x[0]).filter(n => /^Oracle/.test(n)), ['Oracle 19c', 'Oracle 26ai'], 'the versions of the family (the ones past their vendor\'s end of support are not offered)');
    assert.strictEqual(await page.inputValue('#pw-platform'), 'oracle\tOracle 26ai', 'the default version is preselected'); await platform(page, 'oracle', 'Oracle 19c');
    for (let i = 0; i < 4; i++) await page.click('#pw-next');
    assert.strictEqual(await page.inputValue('#pw-body select[data-pk=mapping]'), 'Oracle 19c', 'page 5: the datatype mapping is the chosen version\'s system mapping'); assert.strictEqual((await opts(page, '#pw-body select[data-pk=mapping]'))[0][0], 'Oracle 19c (system)');
    await answer(app, true); await page.click('#pw-finish'); await until(page, () => !document.getElementById('pw').open);
    assert.deepStrictEqual(await page.evaluate(() => { const e = rootOf(M).physical.find(p => p.n === 'Ora'); return [e.target, e.platform, e.version, e.mapping]; }), ['oracle', 'oracle', 'Oracle 19c', undefined]);
    assert.strictEqual(await page.textContent('#platbar'), 'Oracle 19c', 'the document bar names the platform'); assert.ok((await page.textContent('#st-level')).includes('Oracle 19c'), 'and so does the status bar');
    let s = await script(page); assert.ok(/Note\s+CLOB/.test(s) && /GENERATED ALWAYS AS IDENTITY/.test(s), 'Oracle 19c: CLOB, identity\n' + s);
    // Change Database Platform: the family, its version and the mapping
    await page.evaluate(() => CMDS.changePlatform()); await until(page, () => document.getElementById('pwp').open);
    assert.strictEqual(await page.inputValue('#pwp-platform'), 'oracle'); assert.strictEqual(await page.inputValue('#pwp-version'), 'Oracle 19c'); assert.strictEqual(await page.inputValue('#pwp-mapping'), 'Oracle 19c');
    assert.strictEqual((await opts(page, '#pwp-platform')).length, 17, 'the 16 families and SQLite (MongoDB and JSON Instance exist only in the wizard)');
    await page.selectOption('#pwp-version', 'Oracle 26ai'); assert.strictEqual(await page.inputValue('#pwp-mapping'), 'Oracle 26ai', 'the mapping follows the version');
    await answer(app, true); await page.click('#pwp-ok'); await until(page, () => M.version === 'Oracle 26ai');
    assert.strictEqual(await page.textContent('#platbar'), 'Oracle 26ai'); s = await script(page); assert.ok(/Note\s+CLOB/.test(s) && /GENERATED ALWAYS AS IDENTITY/.test(s), 'Oracle 26ai: CLOB, identity\n' + s);
    assert.match((await app.evaluate(() => globalThis.__asked))[0], /Change ".*" to Oracle 26ai/);
    await cmd(page, 'undo'); await until(page, () => M.version === 'Oracle 19c'); assert.strictEqual(await page.textContent('#platbar'), 'Oracle 19c', 'Undo brings the version back');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('plat2: another family of the same dialect (Azure Synapse writes no foreign keys; Redshift quotes every name and has no index), and a platform that is not generated cannot be picked', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.evaluate(() => { ensurePhysical(M); commit(); });
    await page.evaluate(() => CMDS.changePlatform()); await until(page, () => document.getElementById('pwp').open);
    await page.selectOption('#pwp-platform', 'sqlserver'); assert.strictEqual((await opts(page, '#pwp-version')).length, 6, 'SQL Server 2017 ... 2025 and the two Azure versions'); assert.strictEqual(await page.inputValue('#pwp-version'), 'Microsoft SQL Server 2022');
    await page.selectOption('#pwp-version', 'Microsoft Azure Synapse Analytics'); await answer(app, true); await page.click('#pwp-ok'); await until(page, () => M.version === 'Microsoft Azure Synapse Analytics');
    assert.strictEqual(await page.evaluate(() => M.target), 'sqlserver'); assert.strictEqual(await page.textContent('#platbar'), 'Microsoft SQL Server · Microsoft Azure Synapse Analytics', 'family and version');
    let s = await script(page); assert.ok(!/FOREIGN KEY/.test(s) && /PRIMARY KEY NONCLUSTERED \(Customer_Id\) NOT ENFORCED|NOT ENFORCED/.test(s) && /Note\s+varchar\s+NULL/.test(s), s);
    // Redshift is a family of the PostgreSQL dialect
    await page.evaluate(() => CMDS.changePlatform()); await until(page, () => document.getElementById('pwp').open); await page.selectOption('#pwp-platform', 'redshift');
    assert.ok(await page.locator('#pwp-version').isDisabled(), 'a family with one version offers no choice'); await answer(app, true); await page.click('#pwp-ok'); await until(page, () => M.platform === 'redshift');
    assert.strictEqual(await page.evaluate(() => M.target), 'postgres'); s = await script(page); assert.ok(/CREATE TABLE "Customer"\(/.test(s) && /IDENTITY\(1,1\)\s+NOT NULL/.test(s) && !/CREATE INDEX/.test(s), s);
    // the Generate Database wizard: no Indexes tab on Redshift, and its title names the platform
    await page.evaluate(() => CMDS.genDb()); await until(page, () => document.getElementById('gd').open);
    assert.ok((await page.textContent('#gd-title')).includes('Amazon Redshift'), 'the title names the platform'); await page.click('#gd-next'); assert.deepStrictEqual(await page.locator('#gd-body [role=tab]').allTextContents(), ['Tables', 'Model', 'General Options'], 'Redshift has no Indexes tab');
    await page.click('#gd-cancel'); await until(page, () => !document.getElementById('gd').open);
    // a model file naming a platform that does not fit its target is refused
    assert.ok(await page.evaluate(() => { const X = JSON.parse(JSON.stringify(M)); X.target = 'oracle'; return !!validate(X); }), 'Oracle with a Redshift platform is not a model');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('plat3: the View tools follow the platform version (the MySQL mechanism): grey on MySQL and on Hive, on elsewhere', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.evaluate(() => { ensurePhysical(M); commit(); }); await page.selectOption('#viewmode', 'physical');
    const off = () => page.evaluate(() => { draw(); return document.querySelector('#bar [data-cmd=addV]').disabled; });
    const change = async (family, version, yes = true) => { await page.evaluate(() => CMDS.changePlatform()); await until(page, () => document.getElementById('pwp').open); await page.selectOption('#pwp-platform', family); if (version) await page.selectOption('#pwp-version', version); await answer(app, yes); await page.click('#pwp-ok'); await new Promise(r => setTimeout(r, 400)); };
    assert.strictEqual(await off(), false, 'PostgreSQL: on');
    await change('hive'); await until(page, () => M.version === 'Hive 0.12-0.13'); assert.strictEqual(await page.evaluate(() => (M.views || []).length), 0, 'a platform without views asked, and the views went'); assert.strictEqual(await off(), true, 'Hive: grey');
    await change('db2', 'IBM Db2 for z/OS 13.x'); await until(page, () => M.version === 'IBM Db2 for z/OS 13.x'); assert.strictEqual(await off(), false, 'Db2 z/OS 13.x: on');
    await change('mysql'); await until(page, () => M.version === 'MySQL 8.x'); assert.strictEqual(await off(), true, 'MySQL 8.x: grey'); assert.ok(!(await page.evaluate(() => sql(M, M.target))).includes('CREATE VIEW'));
    await page.evaluate(() => CMDS.addV()); assert.ok(/MySQL 8\.x has no views/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'the command refuses with a reason naming the version');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('plat5: opening a file saved with a version past its vendor\'s end of support moves it to the family\'s oldest remaining version, with a notice, and keeps the rest of the model', async () => {
    const fs = require('fs'), path = require('path'), dir = tmp(), file = path.join(dir, 'old.erm');
    const M0 = { ...MODEL(), target: 'oracle', platform: 'oracle', version: 'Oracle 12c', mapping: 'Oracle 11g', physical: [{ id: 'p1', n: 'Main', target: 'oracle', platform: 'oracle', version: 'Oracle 12c', mapping: 'Oracle 11g' }], pm: 'p1' };
    fs.writeFileSync(file, JSON.stringify(M0));
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await page.evaluate(() => doOpen());
    await until(page, () => M.platform === 'oracle' && M.version === 'Oracle 19c');
    assert.deepStrictEqual(await page.evaluate(() => [M.version, M.mapping, M.physical[0].version, M.physical[0].mapping, M.e.map(e => e.n), validate(M)]), ['Oracle 19c', undefined, 'Oracle 19c', undefined, ['Customer', 'Customer Order'], null], 'migrated, the entities untouched');
    assert.ok(/"Oracle 12c" is no longer offered/.test(await page.textContent('#toast')) && /Oracle 19c/.test(await page.textContent('#toast')), 'the notice');
    assert.strictEqual(await page.textContent('#platbar'), 'Oracle 19c'); assert.strictEqual(await page.evaluate(() => dirty), true, 'unsaved: saving writes the new version');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
    // a removed FAMILY is still refused
    fs.writeFileSync(file, JSON.stringify({ ...MODEL(), target: 'postgres', platform: 'foxpro', version: 'Microsoft Visual FoxPro 5.x' }));
    const t2 = await launch(tmp()); await stub(t2.app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await t2.page.evaluate(() => doOpen());
    await until(t2.page, () => /unknown database platform/.test(document.getElementById('toast').textContent)); await t2.app.close();
  });

  test('plat4: the Physical Models dialog keeps platform and target together; a model file with a platform loads, saves and reloads', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.evaluate(() => { ensurePhysical(M); M.target = 'oracle'; M.platform = 'oracle'; M.version = 'Oracle 19c'; syncPhysical(M); commit(); });
    await page.evaluate(() => CMDS.physicalModels()); await until(page, () => document.getElementById('pm').open);
    await answer(app, true); await page.selectOption('#pm-t', 'mysql'); await until(page, () => M.target === 'mysql');
    assert.deepStrictEqual(await page.evaluate(() => [M.platform, M.version]), [undefined, undefined], 'choosing another dialect names no platform: its default version');
    assert.strictEqual(await page.evaluate(() => validate(M)), null);
    const back = await page.evaluate(() => { M.target = 'postgres'; M.platform = 'greenplum'; M.version = 'Greenplum 4.x'; syncPhysical(M); const f = JSON.parse(JSON.stringify(M)); return [validate(f), f.platform, f.version]; });
    assert.deepStrictEqual(back, [null, 'greenplum', 'Greenplum 4.x']);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
