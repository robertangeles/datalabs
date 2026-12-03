// Import From SQL File dialog (browser).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd } = require('../helpers');
const discardAndClose = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const SQL = `CREATE TABLE customer (cust_id int4 NOT NULL, cust_name varchar(50) NOT NULL, PRIMARY KEY (cust_id));
CREATE TABLE cust_order (ord_id int4 NOT NULL, cust_id int4 NOT NULL, status varchar(10) DEFAULT 'N', total numeric(10,2),
  CONSTRAINT pk_cust_order PRIMARY KEY (ord_id), CONSTRAINT uq_cust UNIQUE (cust_id, status), CONSTRAINT ck_total CHECK (total >= 0), CHECK (status IN ('N','S')));
CREATE INDEX ix_order_status ON cust_order (status);`;

module.exports = test => {
  test('import-sql: the dialog starts empty, takes the target database before the file, keeps names verbatim and logs what it read', async () => {
    const f = path.join(tmp(), 'pg_in.sql'); fs.writeFileSync(f, SQL);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open);
    assert.strictEqual(await page.inputValue('#isql-platform'), '', 'the target database starts empty'); assert.strictEqual(await page.locator('#isql-ok').isDisabled(), true); assert.strictEqual(await page.locator('#isql-choose').isDisabled(), true, 'the file is chosen after the target database');
    const txt = await page.textContent('#isql-body');
    for (const t of ['Select a Database SQL File', 'Select the target database', 'Infer Primary Keys', 'Infer Foreign Keys from Indexes', 'Infer Foreign Keys from Names', 'Ignore Case', 'Infer Domains (Create a Domain for each Column)', 'Select the Initial Layout Option', 'What kind of physical model is this?', 'Use Physical Parser', 'Create custom datatypes for unsupported types']) assert.ok(txt.includes(t), t);
    await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
    assert.strictEqual(await page.locator('#isql-ok').isEnabled(), true);
    await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open);
    const st = await page.evaluate(() => ({ target: M.target, name: M.name, e: M.e.map(e => [e.n, e.pn, e.a.map(a => [a.n, a.pn]).flat().join()]), ck: M.e[1].ck.map(c => [c.n, c.x]), pkn: M.e[1].pkn, idx: M.e[1].idx.map(i => [i.n, i.uq]), ak: M.e[1].ak.map(k => [k.n, k.uc]), title: document.title }));
    assert.strictEqual(st.target, 'postgres'); assert.strictEqual(st.name, 'pg_in'); assert.ok(st.e.every(([n, pn]) => pn === undefined), 'logical name = physical name, no case or underscore conversion'); assert.deepStrictEqual(st.e.map(x => x[0]), ['customer', 'cust_order']);
    assert.deepStrictEqual(st.ck.map(c => c[1]), ['total >= 0', "status IN ('N','S')"]); assert.strictEqual(st.ck[0][0], 'ck_total'); assert.strictEqual(st.pkn, 'pk_cust_order'); assert.deepStrictEqual(st.idx, [['ix_order_status', false]]); assert.deepStrictEqual(st.ak, [['uq_cust', true]], 'a named UNIQUE constraint keeps its name as an alternate key');
    assert.ok(/ \* /.test(st.title), 'a NEW, unsaved model');
    const log = await page.inputValue('#isql-text'); assert.strictEqual(log, 'Table: customer\nTable: cust_order\nIndex: ix_order_status\n\nSQL import complete: 3 statements processed');
    const out = path.join(tmp(), 'import.log'); await stub(app, 'showSaveDialog', { canceled: false, filePath: out }); await page.click('#isql-save'); for (let i = 0; i < 60 && !fs.existsSync(out); i++) await new Promise(r => setTimeout(r, 50)); assert.strictEqual(fs.readFileSync(out, 'utf8'), log);
    await page.click('#isql-close'); assert.ok(await page.evaluate(() => !document.getElementById('isql-log').open));
    // the physical DDL keeps the names verbatim
    const ddl = await page.evaluate(() => sql(M, 'postgres', { tableCheck: true })); assert.ok(ddl.includes('CONSTRAINT pk_cust_order PRIMARY KEY (ord_id)') && ddl.includes('CONSTRAINT ck_total CHECK (total >= 0)'), ddl);
    await discardAndClose(app);
  });

  test('import-sql: the inference options create what the script does not declare', async () => {
    const f = path.join(tmp(), 'bare.sql'); fs.writeFileSync(f, `CREATE TABLE customer (cust_id int NOT NULL, name varchar(20));\nCREATE UNIQUE INDEX ux_c ON customer (cust_id);\nCREATE TABLE cust_order (ord_id int NOT NULL, cust_id int NOT NULL, PRIMARY KEY (ord_id));`);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open);
    await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value);
    assert.strictEqual(await page.locator('#isql-body [data-i=ic]').isDisabled(), true, 'Ignore Case belongs to Infer Foreign Keys from Names');
    await page.check('#isql-body [data-i=pk]'); await page.check('#isql-body [data-i=fkName]'); await page.check('#isql-body [data-i=dom]');
    await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open);
    const st = await page.evaluate(() => ({ pk: M.e[0].a.filter(a => a.pk).map(a => a.n), r: M.r.length, dom: (M.domains || []).map(d => d.n) }));
    assert.deepStrictEqual(st.pk, ['cust_id']); assert.strictEqual(st.r, 1); assert.ok(st.dom.includes('cust_id') && st.dom.includes('name'), st.dom.join());
    assert.ok(/Inferred 1 primary key/.test(await page.inputValue('#isql-text')));
    await discardAndClose(app);
  });
};
