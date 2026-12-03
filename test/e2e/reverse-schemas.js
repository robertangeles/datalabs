// Browser tests: the Reverse Engineer wizard on a live PostgreSQL server, several schemas in one run.
const assert = require('assert');
const { launch, stub, tmp, until, cmd } = require('../helpers');

const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
module.exports = test => {
  test('reverse-schemas: reverse wizard on a live PostgreSQL server: several schemas in one run (owner kept, key between schemas kept, referential actions imported), a free sequence stays a default, notes are true', async () => {
    const pgc = require('../pgcluster');
    if (!pgc.available) { console.log('   (skipped: no postgres binaries)'); return; }
    const pg = await pgc.start();
    try {
      const c = await pgc.client(pg.config);
      await c.query(`CREATE SCHEMA crm; CREATE SCHEMA shop; CREATE SEQUENCE shop.invoice_seq;
        CREATE TABLE crm.customer (customer_id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY, name text);
        CREATE TABLE shop.orders (order_id serial PRIMARY KEY, customer_id integer, invoice_no bigint DEFAULT nextval('shop.invoice_seq'),
          CONSTRAINT orders_customer_fk FOREIGN KEY (customer_id) REFERENCES crm.customer(customer_id) ON DELETE SET NULL ON UPDATE CASCADE DEFERRABLE);`);
      await c.end();
      const { app, page } = await launch(tmp(), { panel: false }); const errs = []; page.on('pageerror', e => errs.push(String(e)));
      await stub(app, 'showMessageBox', { response: 0 });
      await cmd(page, 'import'); await page.selectOption('#imp-kind', 'postgres');
      await page.fill('#imp-host', '127.0.0.1'); await page.fill('#imp-port', String(pg.port)); await page.fill('#imp-database', 'postgres'); await page.fill('#imp-user', 'ertest');
      assert.strictEqual(await page.isVisible('#imp-schemas'), false, 'the schema list appears once it is asked for');
      await page.click('#imp-schemas-load'); await until(page, () => document.getElementById('imp-schemas').options.length > 0);
      assert.deepStrictEqual(await page.locator('#imp-schemas option').allTextContents(), ['crm', 'public', 'shop']);
      await page.selectOption('#imp-schemas', ['crm', 'shop']); await page.click('#imp-next'); await until(page, () => { const d = document.getElementById('rv'); return d && d.open; });
      assert.strictEqual(await page.inputValue('#rv input[readonly] >> nth=2'), 'crm, shop', 'the owner list names both schemas');
      await page.click('#rv-next'); assert.deepStrictEqual(await page.locator('#rv [data-rvlist=s] option').allTextContents(), ['crm.customer', 'shop.orders']);
      await page.click('#rv-next'); await page.click('#rv-next');
      assert.deepStrictEqual((await page.locator('#rv .g4-res tr:not(:first-child)').allTextContents()), ['Tablecrmcustomer', 'Tableshoporders'], 'the summary shows each table with its own owner');
      await page.click('#rv-finish'); await until(page, () => M.e.length === 2);
      const st = await page.evaluate(() => ({ owners: M.e.map(e => e.sc + '.' + e.n).sort(), rels: M.r.length, trg: M.r[0] && M.r[0].trg, inv: (M.e.find(e => e.n === 'orders').a.find(a => a.n === 'invoice_no') || {}), ser: (M.e.find(e => e.n === 'orders').a.find(a => a.n === 'order_id') || {}), notes: notes.join('\n') }));
      assert.deepStrictEqual(st.owners, ['crm.customer', 'shop.orders']); assert.strictEqual(st.rels, 1, 'the key between the schemas is kept');
      assert.deepStrictEqual(st.trg, { p: { d: 'SN', u: 'C' } }, 'ON DELETE SET NULL ON UPDATE CASCADE');
      assert.deepStrictEqual([st.inv.ai, st.inv.def], [undefined, "nextval('shop.invoice_seq'::regclass)"], 'a free sequence stays a default'); assert.deepStrictEqual([st.ser.t, st.ser.ai], ['SERIAL', undefined], 'a serial stays a serial (O25), not an identity');
      assert.ok(/orders_customer_fk on orders: DEFERRABLE not imported/.test(st.notes), st.notes); assert.ok(/1 sequence\(s\) \(not owned by a column\) not imported/.test(st.notes), st.notes);
      assert.ok(!/comments/.test(st.notes), 'the stale sentence about comments is gone: ' + st.notes);
      assert.deepStrictEqual(errs, []); await close(app);
    } finally { pg.stop(); }
  });
};
