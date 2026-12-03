// Browser tests: the physical relationship editor's controls per platform, the flags reaching the script, Physical Only in the Table Editor and its effects.
const assert = require('assert');
const { launch, stub, tmp, until, cmd, cancelEe } = require('../helpers');

const E = (id, n, x, y) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + 'Id', t: 'INTEGER', pk: true }, { id: id + '_v', n: 'Note', t: 'CHAR(10)', pk: false }] });
const MODEL = (target, version) => ({ v: 2, target, ...(version ? { platform: target, version } : {}), views: [], r: [], e: [E('p', 'Customer', 60, 60), E('c', 'Orders', 360, 60)] });
const set = (page, m) => page.evaluate(x => { load(x, null, true); addRel(M, 'p', 'c'); commit(); }, m);
const KEYS = ['lo', 'po', 'dng', 'nck', 'nfr', 'dis', 'dfr', 'idf', 'nvl'];
const vis = page => page.evaluate(ks => ks.filter(k => !document.getElementById('re-' + k).hidden), KEYS);
const labels = page => page.evaluate(ks => ks.filter(k => !document.getElementById('re-' + k).hidden).map(k => document.getElementById('re-' + k).textContent.trim()), KEYS);
const openRel = async page => { const id = await page.evaluate(() => M.r[0].id); await page.evaluate(i => openRe(i), id); await until(page, () => document.getElementById('re').open); };

module.exports = test => {
  test('the physical relationship editor shows the flags of its platform: SQL Server NOCHECK / Not For Replication, Oracle Disable / Deferrable / Initially Deferred / NoValidate, the others only Physical Only and Do Not Generate', async () => {
    const { page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const box = k => page.locator('#re-' + k + ' input');
    await set(page, MODEL('sqlserver', 'Microsoft SQL Server 2019')); await openRel(page);
    assert.deepStrictEqual(await vis(page), ['lo'], 'the logical relationship editor: Logical Only only'); await page.click('#re-cancel');
    await page.selectOption('#viewmode', 'physical'); await openRel(page);
    assert.deepStrictEqual(await labels(page), ['Physical Only', 'Do Not Generate', 'NOCHECK', 'Not For Replication'], 'SQL Server: the control reads NOCHECK, not "Check existing data on creation"');
    assert.deepStrictEqual(await page.evaluate(ks => ks.filter(k => !document.getElementById('re-' + k).hidden).map(k => document.querySelector('#re-' + k + ' input').checked), KEYS), [false, false, false, false], 'all unticked on a new foreign key');
    await box('nck').check(); await box('nfr').check(); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.r[0].nck, M.r[0].nfr, M.r[0].po, M.r[0].dng]), [true, true, undefined, undefined], 'stored on the relationship');
    // Generate Database (the DDL tab of the script) writes them
    const sql = await page.evaluate(() => sql(M, 'sqlserver', { banner: null })); assert.ok(/ALTER TABLE Orders WITH NOCHECK ADD CONSTRAINT /.test(sql) && /REFERENCES Customer\(CustomerId\) {2}NOT FOR REPLICATION\ngo/.test(sql) && /\nALTER TABLE Orders NOCHECK CONSTRAINT [^\n]+\ngo\n\n\n$/.test(sql), sql.slice(-400));
    // Oracle: Disable, Deferrable, Initially Deferred (greyed until Deferrable is ticked), NoValidate
    await page.evaluate(() => { M.target = 'oracle'; M.platform = 'oracle'; M.version = 'Oracle 19c'; commit(); }); await openRel(page);
    assert.deepStrictEqual(await labels(page), ['Physical Only', 'Do Not Generate', 'Disable', 'Deferrable', 'Initially Deferred', 'NoValidate'], 'Oracle 19c');
    assert.strictEqual(await box('idf').isDisabled(), true, 'Initially Deferred is greyed until Deferrable is ticked'); await box('dfr').check(); assert.strictEqual(await box('idf').isDisabled(), false); await box('idf').check();
    await box('dfr').uncheck(); assert.deepStrictEqual([await box('idf').isDisabled(), await box('idf').isChecked()], [true, false], 'unticking Deferrable clears and greys Initially Deferred');
    await box('dfr').check(); await box('dis').check(); await box('nvl').check(); await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => [M.r[0].dis, M.r[0].dfr, M.r[0].idf, M.r[0].nvl]), [true, true, undefined, true]);
    const osql = await page.evaluate(() => sql(M, 'oracle', { banner: null })); assert.ok(/REFERENCES Customer\(CustomerId\)  DEFERRABLE DISABLE NOVALIDATE\n;/.test(osql.replace(/\r/g, '')), osql.slice(-300));
    for (const [t, v] of [['postgres', 'PostgreSQL 13.x-16.x'], ['mysql', 'MySQL 8.x'], ['db2', 'IBM Db2 for LUW 11.x-12.x']]) {
      await page.evaluate(([t, v]) => { M.target = t; M.platform = t; M.version = v; commit(); }, [t, v]); await openRel(page);
      assert.deepStrictEqual(await labels(page), ['Physical Only', 'Do Not Generate'], t + ': only Physical Only and Do Not Generate'); await page.click('#re-cancel');
    }
    assert.deepStrictEqual(errs, []);
  });

  test('Physical Only in the physical Table Editor next to Do Not Generate; off by default; the logical entity editor has none; Build Database Script and both diagrams are unchanged', async () => {
    const { page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await set(page, MODEL('sqlserver', 'Microsoft SQL Server 2019'));
    const flags = () => page.locator('#ee .chk').evaluateAll(l => l.map(x => x.textContent.trim().split(':')[0]));
    await page.evaluate(() => openEe('c')); await until(page, () => document.getElementById('ee').open);
    assert.ok(!(await flags()).includes('Physical Only'), 'the logical entity editor has Logical only, not Physical Only'); await cancelEe(page);
    await page.selectOption('#viewmode', 'physical'); await page.evaluate(() => { sel = null; draw(); });
    const before = { sql: await page.evaluate(() => sql(M, 'sqlserver', { banner: null })), cv: await page.evaluate(() => document.getElementById('cv').innerHTML) };
    await page.evaluate(() => openEe('c')); await until(page, () => document.getElementById('ee').open);
    const f = await flags(); assert.deepStrictEqual(f.slice(f.indexOf('Physical Only'), f.indexOf('Physical Only') + 2), ['Physical Only', 'Do Not Generate'], 'the two boxes are side by side in the header: ' + f);
    assert.strictEqual(await page.locator('#ee [data-p="po"]').isChecked(), false, 'not Physical Only by default'); await page.check('#ee [data-p="po"]'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.id === 'c').po), true, 'stored on the table');
    await page.evaluate(() => { sel = null; draw(); });
    assert.strictEqual(await page.evaluate(() => sql(M, 'sqlserver', { banner: null })), before.sql, 'Build Database Script output unchanged: the table is still generated');
    assert.strictEqual(await page.evaluate(() => document.getElementById('cv').innerHTML), before.cv, 'the physical diagram shows no change');
    await page.selectOption('#viewmode', 'logical'); await page.evaluate(() => { sel = null; draw(); });
    assert.ok((await page.evaluate(() => document.getElementById('cv').innerHTML)).includes('Orders'), 'the logical diagram still shows the table');
    await page.selectOption('#viewmode', 'physical'); await page.evaluate(() => openEe('c')); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.locator('#ee [data-p="po"]').isChecked(), true); await page.uncheck('#ee [data-p="po"]'); await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual(await page.evaluate(() => 'po' in M.e.find(e => e.id === 'c')), false, 'unticked: not stored'); assert.deepStrictEqual(errs, []);
  });

  test('Compare physical vs the logical model: a Physical Only table is not offered, the logical entity shows as missing, and no Physical Only / NoCheck option', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const PGEN = require('../../physical-generate.js'), D = require('../../ddl.js'), MD = require('../../model.js');
    const M0 = MODEL('postgres'); MD.addRel(M0, 'p', 'c', {}); PGEN.generate(M0, { name: 'P1', platform: 'postgres' });
    D.ownedEdit(M0, null, Y => { Y.e.find(e => e.n === 'Orders').po = true; Y.e.push({ id: MD.uid(), n: '<img src=x onerror=alert(1)>', x: 5, y: 5, a: [{ id: MD.uid(), n: 'Id', t: 'INTEGER', pk: true, sourceId: null }], po: true, sourceId: null }); Y.e.push({ id: MD.uid(), n: 'Audit', x: 5, y: 5, a: [{ id: MD.uid(), n: 'Id', t: 'INTEGER', pk: true, sourceId: null }], sourceId: null }); });
    await page.evaluate(m => { load(m, null, true); }, M0); await page.selectOption('#viewmode', 'physical');
    const names = k => page.evaluate(k => [...document.querySelectorAll(`#cw-body input[data-pick="${k}"]`)].map(i => i.dataset.n), k);
    await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
    await page.click('#cw-next'); await until(page, () => cw.page === 'model'); await page.locator('#cw-body input[name=cw-model]').first().check(); await page.click('#cw-next'); await until(page, () => cw.page === 'options');
    const tree = await page.textContent('#cw-body .cw-treebox'); assert.ok(!/Physical Only|NoCheck|Not For Replication/.test(tree), 'no Physical Only / NoCheck / Not For Replication option against the logical model');
    await page.click('#cw-next'); await until(page, () => cw.page === 'objects');
    assert.deepStrictEqual((await names('curSel')).sort(), ['Audit', 'Customer'], 'the physical side: the Physical Only tables Orders and the one named with markup are not offered');
    assert.deepStrictEqual((await names('tgtSel')).sort(), ['Customer', 'Orders'], 'the logical side offers every entity');
    assert.strictEqual(await page.locator('#cw-body img').count(), 0, 'a hostile table name is text');
    await page.click('#cw-next'); await until(page, () => cw.page === 'results');
    const rows = await page.evaluate(() => cw.rows.map(r => ({ id: r.id, kind: r.kind, side: r.side })));
    assert.ok(rows.some(r => /orders/i.test(r.id) && r.side === 'tgt'), 'the logical entity Orders is missing on the physical side: ' + JSON.stringify(rows)); assert.ok(!rows.some(r => /<img|physical only/i.test(r.id)), 'no row for the Physical Only tables');
    await page.click('#cw-cancel');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('Compare physical vs physical: Physical Only, NoCheck and Not For Replication are options, ticked by default (Do Not Generate under Tables > Physical Only is not)', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const MD = require('../../model.js'), M0 = MODEL('sqlserver', 'Microsoft SQL Server 2019'); MD.addRel(M0, 'p', 'c', {}); MD.ensurePhysical(M0); MD.addPhysical(M0, 'Second'); M0.r[0].nck = true; // the first physical model's relationship has NOCHECK; both share it, so the target gets its own copy below
    await page.evaluate(m => { load(m, null, true); }, M0); await page.selectOption('#viewmode', 'physical');
    await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); await page.click('#cw-next'); await until(page, () => cw.page === 'model'); await page.locator('#cw-body input[name=cw-model]').first().check(); await page.click('#cw-next'); await until(page, () => cw.page === 'options');
    const st = await page.evaluate(() => Object.fromEntries(['tbl.po', 'tbl.dng', 'rel.po', 'rel.nck', 'rel.nfr'].map(i => [i, [document.querySelector(`#cw-body [data-p="${i}"]`).parentElement.textContent.trim(), document.querySelector(`#cw-body [data-p="${i}"]`).checked]])));
    assert.deepStrictEqual(st, { 'tbl.po': ['Physical Only', true], 'tbl.dng': ['Do Not Generate', false], 'rel.po': ['Physical Only', true], 'rel.nck': ['NoCheck', true], 'rel.nfr': ['Not For Replication', true] }, 'Physical Only, NoCheck and Not For Replication are options, ticked by default; Do Not Generate is not (the Columns, Indexes and Views Physical Only options are listed only: this app has no data for them)');
    await page.click('#cw-cancel'); assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
