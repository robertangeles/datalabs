// Browser tests for the Inheritance Relationship choice of the Generate Physical Model wizard, the Set Null message of the Relationship Editor and Auto Rolename
// Prefix, which is not applied in the recursive or duplicate-attribute dialogs, and the Generate Database name options that carry over or reset (test/e2e/gendb-names.js).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, platform } = require('../helpers');

const E = (id, n, x, y, a) => ({ id, n, x, y, a });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 40, 40, [{ id: 'cu1', n: 'Id', t: 'INTEGER', pk: true }, { id: 'cu2', n: 'Name', t: 'VARCHAR(100)' }]), E('vip', 'Vip2', 300, 40, [])] });
const answer = (app, yes) => app.evaluate(({ dialog }, y) => { dialog.showMessageBox = async () => ({ response: y ? 0 : 1 }); }, yes);

module.exports = test => {
  test('rules-inh: the wizard offers Inheritance Relationship (default Identifying); the subtype table is written ) INHERITS ("Customer"), the Table Editor shows the same and has no inheritance tab', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.evaluate(m => { load(m, null, true); addSubtypes(M, 'cu', ['vip']); commit(); }, MODEL());
    await cmd(page, 'generatePhysical'); await until(page, () => document.getElementById('pw').open);
    await page.fill('#pw-name', 'PGI'); await platform(page, 'postgres'); await page.click('#pw-next');
    assert.strictEqual(await page.isChecked('input[data-pk=subtypes][value=identifying]'), true, 'Identifying Relationship is the default');
    assert.deepStrictEqual(await page.locator('input[data-pk=subtypes]').evaluateAll(r => r.map(x => x.parentElement.textContent.trim())), ['Identifying Relationship', 'Inheritance Relationship']);
    await page.check('input[data-pk=subtypes][value=inheritance]');
    await answer(app, true); await page.click('#pw-finish'); await until(page, () => !document.getElementById('pw').open);
    assert.strictEqual(await page.evaluate(() => { const R = rootOf(M); return R.physical.find(p => p.id === R.pm).subinh; }), true, 'the choice is kept in the physical model');
    const text = await page.evaluate(() => sql(M, 'postgres'));
    assert.ok(text.includes('CREATE TABLE "Vip2"(\n    CONSTRAINT "PK2" PRIMARY KEY ("Id")\n) INHERITS ("Customer") \n;'), text);
    assert.ok(!/ALTER TABLE "Vip2"|FOREIGN KEY/.test(text), 'no foreign key to the supertype');
    await page.evaluate(() => { VIEW = 'physical'; openEe(activeView(M).e.find(e => e.n === 'Vip2').id); }); await until(page, () => document.getElementById('ee').open);
    assert.ok(!(await page.locator('#ee-tabs button').allTextContents()).some(t => /inherit/i.test(t)), 'no inheritance tab in the Table Editor');
    await page.click('#ee [data-et=ddl]'); const ddlText = await page.textContent('#ee pre.ddl'); assert.ok(/CREATE TABLE "Vip2"\(\s+CONSTRAINT "PK2" PRIMARY KEY \("Id"\)\s+\) INHERITS \("Customer"\)/.test(ddlText), ddlText);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rules-setnull: Set Null on a Mandatory relationship shows the message and the list goes back; an optional relationship takes it', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M2 = { v: 2, target: 'postgres', views: [], e: [E('p', 'P', 80, 60, [{ id: 'p1', n: 'P Id', t: 'CHAR(10)', pk: true }]), E('c', 'C', 440, 140, [{ id: 'c1', n: 'C Id', t: 'CHAR(10)', pk: true }])], r: [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false }] };
    await page.evaluate(m => { load(m, null, true); openRe('r1', 'trg'); }, M2); await until(page, () => document.getElementById('re').open);
    for (const [path, other] of [['trg.p.d', 'C'], ['trg.p.u', 'R']]) {
      await page.selectOption(`#re select[data-rp="${path}"]`, other); assert.strictEqual(await page.inputValue(`#re select[data-rp="${path}"]`), other);
      await page.selectOption(`#re select[data-rp="${path}"]`, 'SN'); await until(page, () => document.getElementById('info').open);
      assert.strictEqual(await page.textContent('#info-body'), 'Set Null is not allowed on a mandatory relationship.', path); await page.click('#info-ok'); await until(page, () => !document.getElementById('info').open);
      assert.strictEqual(await page.inputValue(`#re select[data-rp="${path}"]`), other, `${path}: the list shows its previous value again`);
    }
    await page.click('#re-ok'); await until(page, () => !document.getElementById('re').open);
    assert.deepStrictEqual(await page.evaluate(() => M.r[0].trg), { p: { d: 'C', u: 'R' } }, 'Set Null was never stored');
    await page.evaluate(() => openRe('r1', 'props')); await until(page, () => document.getElementById('re').open); await page.check('#re input[data-rp=opt][value=true]'); await page.click('#re [data-rt=trg]');
    await page.selectOption('#re select[data-rp="trg.p.d"]', 'SN'); assert.strictEqual(await page.inputValue('#re select[data-rp="trg.p.d"]'), 'SN', 'an optional relationship takes Set Null'); assert.strictEqual(await page.evaluate(() => document.getElementById('info').open), false);
    assert.deepStrictEqual(errs, []); await page.click('#re-cancel'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rules-prefix: Auto Rolename Prefix is kept in Model Options but not applied in the recursive or the duplicate-attribute dialog', async () => {
    const { app, page } = await launch(tmp(), { fkAuto: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const M2 = { v: 2, target: 'postgres', views: [], opt: { rolePrefix: 'rn_' }, e: [E('p', 'P', 80, 60, [{ id: 'p1', n: 'P Id', t: 'CHAR(10)', pk: true }]), E('c', 'C', 440, 140, [{ id: 'c1', n: 'C Id', t: 'CHAR(10)', pk: true }])], r: [{ id: 'r1', p: 'p', c: 'c', ident: false, card: '1:N', opt: false }] };
    await page.evaluate(m => { load(m, null, true); createRel('c', 'c', { card: '1:N', opt: false }); }, M2); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.locator('#fk-title').textContent(), 'Recursive Relationship'); assert.strictEqual(await page.inputValue('#fkdlg input[data-n=role]'), '', 'the recursive dialog: the Logical Rolename starts empty');
    assert.strictEqual(await page.locator('#fk-ok').isDisabled(), true, 'OK waits for a name that is typed'); await page.fill('#fkdlg input[data-n=role]', 'boss'); assert.strictEqual(await page.locator('#fkdlg td.dcn').textContent(), 'boss'); await page.click('#fk-cancel');
    await page.evaluate(() => { createRel('p', 'c', { card: '1:N' }); }); await until(page, () => document.getElementById('fkdlg').open);
    assert.strictEqual(await page.inputValue('#fkdlg input[data-n=role]'), '', 'the duplicate dialog: the rolename starts empty'); await page.click('#fk-cancel');
    assert.strictEqual(await page.evaluate(() => M.opt.rolePrefix), 'rn_', 'the Model Options field keeps its value');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('rules-eol: a script saved by the SQL Script button ends every line CRLF; a BigQuery one has the six LF-only lines per two tables (section 9)', async () => {
    const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const save = async name => { const f = path.join(tmp(), name); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await cmd(page, 'sql'); for (let i = 0; i < 60 && !fs.existsSync(f); i++) await new Promise(r => setTimeout(r, 50)); return fs.readFileSync(f, 'utf8'); };
    const two = (extra = {}) => ({ v: 2, target: 'postgres', views: [], r: [], ...extra, e: [E('cu', 'Customer', 40, 40, [{ id: 'cu1', n: 'Id', t: 'INTEGER', pk: true }]), E('or', 'Orders', 300, 40, [{ id: 'or1', n: 'Id', t: 'INTEGER', pk: true }])] });
    await page.evaluate(m => load(m, null, true), two()); const a = await save('pg.sql');
    assert.ok(a.endsWith(';\r\n') && !/[^\r]\n/.test(a) && a.split('\r\n').length > 10, 'PostgreSQL: CRLF on every line, the last too');
    await page.evaluate(m => load(m, null, true), two({ platform: 'bigquery', version: 'Google BigQuery' })); const b = await save('bq.sql');
    const lf = b.split('\n').slice(0, -1).filter(l => !l.endsWith('\r'));
    assert.deepStrictEqual(lf, [')', 'OPTIONS( ', '    friendly_name = "Customer"', ')', 'OPTIONS( ', '    friendly_name = "Orders"'], 'BigQuery: six LF-only lines');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
