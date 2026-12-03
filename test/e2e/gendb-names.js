// Generate Database: the primary key, unique-constraint name, foreign key and supplied-name options and Generate Table-level Check Constraint carry over to the next dialog, on any model and platform;
// Generate Table Constraint Name, Generate Column Constraint Name and Generate Column Constraint come up ticked in every dialog.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, gdFinishTo } = require('../helpers');
const m = require('../../model.js');

const model = target => {
  const E = (id, n, attrs) => ({ id, n, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + '_' + i, n: an, t, ...(o || {}) })) });
  const M = { v: 2, target, name: 'Shop', e: [E('pa', 'Parent', [['ParentId', 'INTEGER', { pk: true }]]), E('ch', 'Child', [['ChildId', 'INTEGER', { pk: true }]])], r: [], views: [] };
  m.addRel(M, 'pa', 'ch', {}); return M;
};

module.exports = test => {
  test('generate-database names: the name options and the table-level check carry over to another model and platform; table, column and column-constraint options reset', async () => {
    const dir = tmp(), out = path.join(dir, 'a.sql'), out2 = path.join(dir, 'b.sql');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    const val = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#gd-body [data-gk]')].filter(i => i.type === 'checkbox').map(i => [i.dataset.gk, i.checked])));
    const open = async t => { await page.evaluate(x => { load(x, null); }, model(t)); await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.click('#gd-next'); };
    await open('oracle');
    assert.deepStrictEqual([(await val()).pkName, (await val()).ukName, (await val()).tblConName, (await val()).colConName, (await val()).colConstraint], [true, true, true, true, true], 'a fresh profile: all ticked, the unique-constraint name too');
    await page.uncheck('#gd-body [data-gk=pkName]'); await page.uncheck('#gd-body [data-gk=ukName]'); await page.uncheck('#gd-body [data-gk=tblConName]'); await page.uncheck('#gd-body [data-gk=colConName]'); await page.uncheck('#gd-body [data-gk=colConstraint]'); await page.click('#gd-body [data-gtab=general]'); await page.uncheck('#gd-body [data-gk=fkName]'); await page.uncheck('#gd-body [data-gk=fkSupply]'); await page.check('#gd-body [data-gk=tableCheck]');
    await page.click('#gd-next'); await gdFinishTo(app, page, out);
    const a = fs.readFileSync(out, 'utf8'); assert.ok(/\n    PRIMARY KEY \(ParentId\)/.test(a) && !/CONSTRAINT PK1/.test(a) && !/CONSTRAINT RefParent1/.test(a), a);
    // another model, another platform: the carried options come up as they were left, the table, column and column-constraint ones ticked again
    await open('postgres'); let t = await val();
    assert.deepStrictEqual([t.pkName, t.ukName], [false, false], 'Primary Key Options and Unique Constraint Options: Generate Constraint Name carry'); assert.deepStrictEqual([t.tblConName, t.colConName, t.colConstraint], [true, true, true], 'table and column constraint names and Generate Column Constraint reset to ticked');
    await page.click('#gd-body [data-gtab=general]'); t = await val(); assert.deepStrictEqual([t.fkName, t.fkSupply, t.tableCheck], [false, false, true], 'the foreign key names and Generate Table-level Check Constraint carry');
    await page.click('#gd-next'); await page.click('#gd-prev'); await until(page, () => !!document.getElementById('gd-pre'));
    const pre = await page.textContent('#gd-pre'); assert.ok(/PRIMARY KEY \("ParentId"\)/.test(pre) && !/CONSTRAINT "PK1"/.test(pre) && !/RefParent1/.test(pre), pre);
    // ticked again and generated: the next dialog follows
    await page.click('#gd-back'); await page.click('#gd-body [data-gtab=tables]'); await page.check('#gd-body [data-gk=pkName]'); await page.check('#gd-body [data-gk=ukName]'); await page.click('#gd-body [data-gtab=general]'); await page.check('#gd-body [data-gk=fkName]'); await page.check('#gd-body [data-gk=fkSupply]'); await page.uncheck('#gd-body [data-gk=tableCheck]');
    await page.click('#gd-next'); await gdFinishTo(app, page, out2);
    await open('mysql'); t = await val(); assert.deepStrictEqual([t.pkName, t.ukName], [true, true]); await page.click('#gd-body [data-gtab=general]'); t = await val(); assert.deepStrictEqual([t.fkName, t.fkSupply, t.tableCheck], [true, true, false]);
    await page.click('#gd-cancel'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
