// Browser tests: platforms and versions (stage 5c): Hive (no View tools, primary keys written as indexes),
// Firebird and BigQuery scripts through Generate Database, and the families left off saying why.
const assert = require('assert');
const { launch, tmp, until, cmd, stub } = require('../helpers');

const E = (id, n, x, y, cols = []) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'INTEGER', pk: true, ai: true }, ...cols.map(c => ({ id: id + '_' + c.replace(/\W/g, ''), n: c, t: c === 'Note' ? 'TEXT' : 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [{ id: 'v1', n: 'V1', sql: 'SELECT 1', x: 300, y: 300 }], r: [], e: [E('cu', 'Customer', 40, 40, ['Email', 'Note']), E('or', 'Customer Order', 300, 40)] });
const setup = page => page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); commit(); ensurePhysical(M); commit(); }, MODEL());
const answer = (app, yes) => app.evaluate(({ dialog }, y) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push(o.message); return { response: y ? 0 : 1 }; }; }, yes);
const change = async (app, page, family, version) => { await page.evaluate(() => CMDS.changePlatform()); await until(page, () => document.getElementById('pwp').open); await page.selectOption('#pwp-platform', family); if (version && !(await page.locator('#pwp-version').isDisabled())) await page.selectOption('#pwp-version', version); await answer(app, true); await page.click('#pwp-ok'); await until(page, v => M.version === v, version || undefined); };
const script = page => page.evaluate(() => { const X = JSON.parse(JSON.stringify(M)); return sql(X, X.target, { header: false, banner: null }); });
const preview = async page => { await page.evaluate(() => CMDS.genDb()); await until(page, () => document.getElementById('gd').open); await page.click('#gd-next'); await page.click('#gd-prev'); await until(page, () => !!document.getElementById('gd-pre')); return page.textContent('#gd-pre'); };

module.exports = test => {
  test('plat5: Hive has no View tools and writes each primary key as an index; Firebird quotes every name but a foreign key\'s', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await page.selectOption('#viewmode', 'physical');
    const off = () => page.evaluate(() => { draw(); return document.querySelector('#bar [data-cmd=addV]').disabled; });
    await change(app, page, 'hive', 'Hive 0.12-0.13');
    assert.strictEqual(await off(), true, 'Hive: the View tools are grey'); assert.strictEqual(await page.textContent('#platbar'), 'Hive 0.12-0.13');
    let s = await script(page); assert.ok(/CREATE INDEX PK1 ON TABLE Customer\(`Customer Id`\) AS 'COMPACT' WITH DEFERRED REBUILD/.test(s) && !/PRIMARY KEY|FOREIGN KEY|IDENTITY/.test(s) && /Note\s+STRING/.test(s), s);
    await change(app, page, 'firebird', 'Firebird 2.x');
    assert.strictEqual(await off(), false, 'Firebird: views are on'); s = await script(page);
    assert.ok(/CREATE TABLE "Customer"\(/.test(s) && /"Note"\s+BLOB/.test(s) && /ADD CONSTRAINT RefCustomer1\b/.test(s.replace(/\s+/g, ' ')) && !/IDENTITY|GENERATED/.test(s), s);
    assert.ok((await preview(page)).includes('/* Table: "Customer" */\n'), 'Build Database Script: a block-comment header, as the Firebird script has');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('plat6: BigQuery writes its own script, and the families left off say why', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page);
    await change(app, page, 'bigquery', 'Google BigQuery'); const s = await script(page);
    assert.ok(/CREATE TABLE Customer\(/.test(s) && /PRIMARY KEY \(`Customer Id`\) NOT ENFORCED/.test(s) && /friendly_name = "Customer"/.test(s) && /Note\s+STRING/.test(s) && !/CHECK/.test(s), s);
    // the families left off say why, as the wizard's tooltip
    await cmd(page, 'generatePhysical'); await until(page, () => document.getElementById('pw').open);
    const tips = await page.locator('#pw-platform option').evaluateAll(r => Object.fromEntries(r.filter(x => x.disabled).map(x => [x.textContent, x.title])));
    assert.ok(/not built/.test(tips['MongoDB 4.x']) && /not built/.test(tips['JSON Instance']), JSON.stringify(tips)); assert.deepStrictEqual(Object.keys(tips), ['MongoDB 4.x', 'JSON Instance'], 'only these two are left off');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
