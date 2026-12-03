// Browser tests: the Table Editor's Indexes, Permissions, Oracle Storage and Partitions tabs.
const assert = require('assert');
const { launch, stub, tmp, until } = require('../helpers');

const model = target => ({ v: 2, target, name: 'Shop', r: [], e: [{ id: 'cu', n: 'Customer', x: 0, y: 0, a: [{ id: 'cu_0', n: 'Customer Id', t: 'CHAR(10)', pk: true }, { id: 'cu_1', n: 'Age', t: 'INTEGER' }, { id: 'cu_2', n: 'Amt', t: 'INTEGER' }] }] });
const openTab = async (page, tab) => { await page.selectOption('#viewmode', 'physical'); await page.evaluate(t => openEe('cu', t), tab); await until(page, () => document.getElementById('ee').open); };
const quit = async (app, page) => { await page.evaluate(() => document.getElementById('ee').open && document.getElementById('ee').close()); await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };

module.exports = test => {
  test('tableeditor1: the Indexes tab lists the primary key first (PK1 | Primary Key | columns) and says "No indexes."', async () => {
    const { app, page } = await launch(tmp()); await page.evaluate(x => load(x, null), model('oracle')); await openTab(page, 'idx');
    assert.deepStrictEqual(await page.locator('#ee .pkidx td').allTextContents(), ['PK1', 'Primary Key', 'Customer Id']);
    assert.strictEqual(await page.locator('#ee-body p.hint', { hasText: 'No ' }).first().textContent(), 'No indexes.');
    await quit(app, page);
  });

  test('tableeditor2: Permissions is a matrix of users and roles by privilege; select cells then Grant or Revoke; the same button again clears; a column header and a name select a whole column / row', async () => {
    const { app, page } = await launch(tmp()); const m = model('sqlserver'); m.dbusers = [{ id: 'u1', n: 'Report User', login: 'rl' }]; m.dbroles = [{ id: 'r1', n: 'Writers' }];
    await page.evaluate(x => load(x, null), m); await openTab(page, 'perm');
    const c = (n, p) => `#ee [data-pcell="${n}"][data-pp=${p}]`, txt = async (n, p) => (await page.locator(c(n, p)).textContent()).trim();
    assert.deepStrictEqual(await page.locator('#ee .permx tr.grp').allTextContents(), ['Users', 'Roles']);
    assert.ok(await page.locator('#ee [data-pgr=G]').isDisabled(), 'Grant waits for a selected cell');
    await page.click(c('Writers', 'SELECT')); await page.click('#ee [data-pgr=R]'); assert.strictEqual(await txt('Writers', 'SELECT'), '✖');
    await page.click(c('Writers', 'SELECT')); await page.click('#ee [data-pgr=R]'); assert.strictEqual(await txt('Writers', 'SELECT'), '', 'Revoke again clears the cell');
    assert.deepStrictEqual(await page.evaluate(() => (eeD.gr || []).length), 0);
    await page.click('#ee [data-pname="Report User"]'); await page.click('#ee [data-pgr=G]');
    for (const p of ['INSERT', 'SELECT', 'UPDATE', 'DELETE', 'REFERENCES']) assert.strictEqual(await txt('Report User', p), '✔', p);
    assert.strictEqual(await page.evaluate(() => eeD.gr[0].k), 'user', 'a row under Users is a user grantee');
    await page.click('#ee [data-pcol=DELETE]'); await page.click('#ee [data-pgr=R]');
    assert.deepStrictEqual(await Promise.all(['Report User', 'Writers', 'PUBLIC'].map(n => txt(n, 'DELETE'))), ['✖', '✖', '✖'], 'the column header selects every row');
    await page.fill('#ee [data-pnew=n]', 'x"; DROP'); await page.click('#ee [data-padd]'); assert.ok(/not a role or user name/.test(await page.locator('#ee-err').textContent()));
    await page.fill('#ee [data-pnew=n]', 'Auditors'); await page.click('#ee [data-padd]'); assert.strictEqual(await txt('Auditors', 'SELECT'), '✔');
    await quit(app, page);
  });

  test('tableeditor3: Oracle Storage tab has Organization, Properties, Segment, Physical, Parallel, Storage and External Table; the values are saved with the table; other platforms keep their own tab', async () => {
    const { app, page } = await launch(tmp()); await page.evaluate(x => load(x, null), model('oracle')); await openTab(page, 'store');
    assert.deepStrictEqual(await page.locator('#ee-body legend').allTextContents(), ['Organization', 'Physical', 'Properties', 'Storage', 'Segment', 'Parallel', 'External Table']);
    assert.ok(await page.locator('#ee [name=ora-onCommit]').first().isDisabled(), 'ON COMMIT waits for Temporary Table'); assert.ok(await page.locator('#ee [data-p="st.ora.parDeg"]').isDisabled(), 'Degrees wait for Parallel');
    await page.check('#ee [name=ora-org][value=iot]'); await page.fill('#ee [data-p="st.ora.pctFree"]', '10'); await page.check('#ee [data-p="st.ora.temp"]'); await page.check('#ee [name=ora-onCommit][value=preserve]'); await page.check('#ee [data-p="st.ora.par"]'); await page.fill('#ee [data-p="st.ora.parDeg"]', '4');
    await page.selectOption('#ee [data-p="st.ora.buf"]', 'KEEP'); await page.fill('#ee [data-p="st.ts"]', 'users_ts'); await page.check('#ee [data-p="st.ora.nolog"]');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].st), { ts: 'users_ts', ora: { org: 'iot', pctFree: 10, temp: true, onCommit: 'preserve', par: true, parDeg: 4, buf: 'KEEP', nolog: true } });
    await page.evaluate(() => openEe('cu', 'store')); await until(page, () => document.getElementById('ee').open); assert.ok(await page.locator('#ee [name=ora-org][value=iot]').isChecked()); assert.strictEqual(await page.locator('#ee [data-p="st.ora.buf"]').inputValue(), 'KEEP');
    await page.evaluate(() => document.getElementById('ee').close());
    await page.evaluate(() => { M.target = 'sqlserver'; }); await page.evaluate(() => openEe('cu', 'store')); await until(page, () => document.getElementById('ee').open);
    assert.strictEqual(await page.locator('#ee [name=ora-org]').count(), 0, 'not an Oracle table'); assert.strictEqual(await page.locator('#ee-tabs [data-et=part]').count(), 0, 'Partitions is Oracle only');
    await quit(app, page);
  });

  test('tableeditor4: Oracle Partitions tab: type, partition keys (Available / Selected, Up, Down) and the Partition Details grid, kept with the table', async () => {
    const { app, page } = await launch(tmp()); await page.evaluate(x => load(x, null), model('oracle')); await openTab(page, 'part');
    assert.ok(await page.locator('#ee-tabs [data-et=part]').count() === 1);
    assert.deepStrictEqual(await page.locator('#ee [data-pk=avail] option').allTextContents(), ['Customer Id', 'Age', 'Amt']);
    await page.selectOption('#ee [data-pk=avail]', ['cu_1', 'cu_2']); await page.click('#ee [data-ptadd]');
    assert.deepStrictEqual(await page.locator('#ee [data-pk=sel] option').allTextContents(), ['Age', 'Amt']);
    await page.selectOption('#ee [data-pk=sel]', 'cu_2'); await page.click('#ee [data-ptup="-1"]'); assert.deepStrictEqual(await page.locator('#ee [data-pk=sel] option').allTextContents(), ['Amt', 'Age']);
    await page.selectOption('#ee [data-pt=ty]', 'LIST');
    // Add opens the Table Partition Editor: Add needs a name and a high value for every key column, keeps the dialog open; Cancel drops what was added, Close keeps it
    await page.click('#ee [data-pradd]'); await until(page, () => document.getElementById('pted').open);
    assert.strictEqual(await page.locator('#pted h3').textContent(), 'Table Partition Editor'); assert.deepStrictEqual(await page.locator('#pted [data-pd-hv]').count(), 2); assert.ok(await page.locator('#pted [data-pdb=add]').isDisabled(), 'Add waits for a name and a high value');
    await page.fill('#pted [data-pd=n]', 'p1'); assert.ok(await page.locator('#pted [data-pdb=add]').isDisabled(), 'a name alone is not enough'); await page.fill('#pted [data-pd-hv="0"]', '100'); await page.fill('#pted [data-pd-hv="1"]', '7');
    await page.fill('#pted [data-pd=ts]', 'ts1'); await page.check('#pted [data-pd=nl]'); await page.fill('#pted [data-pd=initExt]', '64'); await page.click('#pted [data-pdb=add]');
    assert.ok(await page.locator('#pted [data-pdb=add]').isDisabled(), 'the form is empty again'); await page.fill('#pted [data-pd=n]', 'p2'); await page.check('#pted [data-pd=max]'); await page.click('#pted [data-pdb=add]'); await page.fill('#pted [data-pd=n]', 'p3'); await page.check('#pted [data-pd=max]'); await page.click('#pted [data-pdb=add]'); await page.click('#pted [data-pdb=cancel]');
    assert.strictEqual(await page.locator('#ee [data-prow][data-pf=n]').count(), 0, 'Cancel drops the partitions added in the dialog');
    await page.click('#ee [data-pradd]'); await until(page, () => document.getElementById('pted').open); await page.fill('#pted [data-pd=n]', 'p1'); await page.fill('#pted [data-pd-hv="0"]', '100'); await page.fill('#pted [data-pd-hv="1"]', '7'); await page.fill('#pted [data-pd=ts]', 'ts1'); await page.check('#pted [data-pd=nl]'); await page.fill('#pted [data-pd=initExt]', '64'); await page.click('#pted [data-pdb=add]');
    await page.fill('#pted [data-pd=n]', 'p2'); await page.check('#pted [data-pd=max]'); await page.click('#pted [data-pdb=add]'); await page.fill('#pted [data-pd=n]', 'P2'); await page.fill('#pted [data-pd-hv="0"]', '1'); await page.fill('#pted [data-pd-hv="1"]', '1'); await page.uncheck('#pted [data-pd=max]'); await page.fill('#pted [data-pd-hv="0"]', '1'); await page.fill('#pted [data-pd-hv="1"]', '1'); await page.click('#pted [data-pdb=add]');
    assert.ok(/already exists/.test(await page.textContent('#pted p.chk-error')), 'a repeated name is refused'); await page.click('#pted [data-pdb=close]'); await until(page, () => !document.getElementById('pted').open);
    await page.click('#ee [data-prup="1:-1"]');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].st), { pt: { ty: 'LIST', cols: ['cu_2', 'cu_1'], rows: [{ n: 'p2', v: 'MAXVALUE, MAXVALUE' }, { n: 'p1', v: '100, 7', ts: 'ts1', nl: true, initExt: 64 }] } });
    await page.evaluate(() => { delAttr(M, 'cu_2'); }); assert.deepStrictEqual(await page.evaluate(() => M.e[0].st.pt.cols), ['cu_1'], 'a deleted column leaves the partition keys');
    await page.evaluate(() => { M.e[0].st.pt.ty = 'NOPE'; }); assert.ok(/bad storage/.test(await page.evaluate(() => validate(M))), 'a hand-edited type is refused');
    await quit(app, page);
  });

  test('tableeditor5: the physical Table Editor calls the grid Columns; Foreign Keys lists Parents and Children with the type and the foreign key columns', async () => {
    const { app, page } = await launch(tmp()); const m = model('postgres'); m.e.push({ id: 'or', n: 'Orders', x: 300, y: 0, a: [{ id: 'or_0', n: 'Order Id', t: 'CHAR(10)', pk: true }] }); m.r = [];
    await page.evaluate(x => { load(x, null, true); addRel(M, 'cu', 'or'); commit(); }, m);
    await openTab(page, 'fks');
    assert.ok((await page.locator('#ee-tabs button').allTextContents()).includes('Columns')); assert.ok(!(await page.locator('#ee-tabs button').allTextContents()).includes('Attributes'));
    assert.deepStrictEqual(await page.locator('#ee .fktree tr').evaluateAll(l => l.map(r => [...r.children].map(c => c.textContent.trim()).join(' | '))), ['Related Entities | Type | Foreign Keys', 'Parents', 'None.', 'Children', 'Orders | NON-IDENTIFYING, Mandatory | Customer Id']);
    await quit(app, page);
  });
};
