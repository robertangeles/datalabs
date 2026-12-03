// Browser tests: the Reverse Engineer wizard on a live PostgreSQL server: serials, named unique keys, same-name tables of two schemas, View Dependencies with its warning.
const assert = require('assert');
const { launch, stub, tmp, until, cmd } = require('../helpers');

const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const SQL = `CREATE SCHEMA crm; CREATE SCHEMA shop;
  CREATE TABLE crm.customer (customer_id serial PRIMARY KEY, full_name text, CONSTRAINT customer_name_uq UNIQUE (full_name));
  CREATE TABLE crm.dup (id integer PRIMARY KEY);
  CREATE TABLE shop.dup (id integer PRIMARY KEY);
  CREATE TABLE shop.orders (order_id bigserial PRIMARY KEY, customer_id integer NOT NULL REFERENCES crm.customer(customer_id), by_name text REFERENCES crm.customer(full_name));
  CREATE VIEW shop.v_customer_orders AS SELECT c.customer_id, o.order_id FROM crm.customer c JOIN shop.orders o ON o.customer_id = c.customer_id;`;
const login = async (page, pg) => {
  await cmd(page, 'import'); await page.selectOption('#imp-kind', 'postgres');
  await page.fill('#imp-host', '127.0.0.1'); await page.fill('#imp-port', String(pg.port)); await page.fill('#imp-database', 'postgres'); await page.fill('#imp-user', 'ertest');
};
module.exports = test => {
  test('reverse wizard, several schemas: serials stay serial, a named unique key keeps its name, the key to it is kept, same-name tables show their owner in the explorer', async () => {
    const pgc = require('../pgcluster');
    if (!pgc.available) { console.log('   (skipped: no postgres binaries)'); return; }
    const pg = await pgc.start();
    try {
      const c = await pgc.client(pg.config); await c.query(SQL); await c.end();
      const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await login(page, pg);
      await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0);
      await page.selectOption('#imp-schemas', ['crm', 'shop']); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; });
      await page.click('#rv-next'); await page.click('#rv-finish'); await until(page, () => M.e.length === 4);
      const st = await page.evaluate(() => { const e = n => M.e.find(x => x.n === n && (x.sc === 'crm' || x.n !== 'dup')); return { ser: [e('customer').a[0].t, e('customer').a[0].ai, e('orders').a[0].t, e('orders').a[0].pt, e('orders').a[1].t], ak: e('customer').ak.map(k => [k.n, k.uc]), uq: e('customer').a[1].uq,
        pkeys: M.r.map(r => !!r.pkey) }; });
      assert.deepStrictEqual(st.ser, ['SERIAL', undefined, 'BIGINT', { postgres: 'bigserial' }, 'INTEGER'], 'serial and bigserial are kept as types, not identity');
      assert.deepStrictEqual(st.ak, [['customer_name_uq', true]]); assert.strictEqual(st.uq, undefined);
      assert.deepStrictEqual(st.pkeys.sort(), [false, true], 'the key to the unique column uses the named alternate key');
      await page.evaluate(() => { const x = document.querySelector('#explorer [data-extab=model]'); if (x) x.click(); });
      const rows = await page.evaluate(() => [...document.querySelectorAll('#explorer .ex-row.ent')].map(r => r.textContent.replace(/^[▸▾]/, '').trim()));
      assert.ok(rows.includes('crm.dup') && rows.includes('shop.dup') && rows.includes('customer') && rows.includes('orders'), 'only the names two owners share carry the owner: ' + rows.join(','));
      assert.deepStrictEqual(errs, []); await close(app);
    } finally { pg.stop(); }
  });
  test('reverse wizard, View Dependencies: a view reads a table of a schema that was not chosen: a warning, then the table is added (Cancel keeps the wizard open)', async () => {
    const pgc = require('../pgcluster');
    if (!pgc.available) { console.log('   (skipped: no postgres binaries)'); return; }
    const pg = await pgc.start();
    try {
      const c = await pgc.client(pg.config); await c.query(SQL); await c.end();
      const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await login(page, pg); await page.fill('#imp-schema', 'shop'); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; });
      assert.ok(/Tables \(2\)/.test(await page.locator('#rv [data-rvinc=tables]').locator('xpath=..').textContent()), 'the table of the other schema is not offered');
      await page.check('#rv [data-rvinc=views]'); await page.click('#rv-next');
      assert.deepStrictEqual(await page.locator('#rv [data-rvlist=s] option').allTextContents(), ['dup', 'orders'], 'page 3 lists the chosen schema only');
      const ask = answer => app.evaluate(({ dialog }, a) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push(o.message); return { response: a }; }; }, answer);
      await ask(1); await page.click('#rv-finish'); await new Promise(r => setTimeout(r, 400));
      assert.strictEqual(await page.evaluate(() => M.e.length), 0, 'Cancel: nothing imported'); assert.ok(await page.evaluate(() => document.getElementById('rv').open), 'Cancel: the wizard stays');
      const msg = (await app.evaluate(() => globalThis.__asked))[0]; assert.ok(/view shop\.v_customer_orders reads crm\.customer, which was not selected/.test(msg) && /added to the model/.test(msg), msg);
      await ask(0); await page.click('#rv-finish'); await until(page, () => M.e.length === 3);
      const st = await page.evaluate(() => ({ owners: M.e.map(e => e.sc + '.' + e.n).sort(), rels: M.r.length, views: M.views.length }));
      assert.deepStrictEqual(st.owners, ['crm.customer', 'shop.dup', 'shop.orders']); assert.strictEqual(st.rels, 2, 'both keys of orders to the added table are kept'); assert.strictEqual(st.views, 1);
      assert.deepStrictEqual(errs, []); await close(app);
    } finally { pg.stop(); }
  });
};
