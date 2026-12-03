// An import lays its boxes out for the boxes as they are drawn: nothing overlaps for 87 tables, 87 wide tables (60 columns) or 500 tables, and the import keeps its own message.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd } = require('../helpers');

// (long names and tables of different heights: what an importer's estimate of a box's size gets wrong)
const script = (n, cols) => Array.from({ length: n }, (_, i) => `CREATE TABLE table_with_a_long_name_${i} (\n  id INTEGER PRIMARY KEY,\n${Array.from({ length: cols - 1 + (i % 4) * 3 }, (_, j) => `  column_with_quite_a_long_name_number_${j} VARCHAR(20)${j === 0 && i > 0 ? ` REFERENCES table_with_a_long_name_${i - 1}(id)` : ''}`).join(',\n')}\n);`).join('\n');

module.exports = test => {
  for (const [n, cols] of [[87, 12], [87, 60], [500, 6]]) {
    test(`import-layout: importing ${n} tables of ${cols} columns leaves no box over another, and the import message stays`, async () => {
      const { app, page } = await launch(tmp()); page.setDefaultTimeout(120000);
      const f = path.join(tmp(), 'big.sql'); fs.writeFileSync(f, script(n, cols));
      await cmd(page, 'importSql'); await until(page, () => document.getElementById('isql').open);
      await page.selectOption('#isql-platform', 'postgres'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
      await page.click('#isql-choose'); await until(page, () => document.getElementById('isql-path').value || document.getElementById('isql-err').textContent);
      await page.click('#isql-ok'); await until(page, () => document.getElementById('isql-log').open); await page.click('#isql-close');
      await until(page, () => M.e.length === 500 || M.e.length === 87); assert.strictEqual(await page.evaluate(() => M.e.length), n);
      await new Promise(r => setTimeout(r, 300)); // (the message a load used to put up runs on the next tick)
      assert.strictEqual(await page.evaluate(() => crowdedDiagrams()), 0, 'no box overlaps another at the detail shown');
      assert.ok(await page.evaluate(() => new Set(M.e.map(e => e.x + ',' + e.y)).size === M.e.length), 'every table has its own place');
      assert.ok(!/Boxes overlap/.test(await page.evaluate(() => document.getElementById('toast').textContent)), 'no overlap message');
      assert.ok(!(await page.evaluate(() => hist.length > 1)), 'the laid-out model is the first state: no undo step back to the overlapping one');
      await stub(app, 'showMessageBox', { response: 1 }); await app.close();
    });
  }
  test('import-layout: the import message is not overwritten by the overlap warning', async () => {
    const { app, page } = await launch(tmp());
    const model = { v: 2, target: 'postgres', views: [], r: [], e: Array.from({ length: 40 }, (_, i) => ({ id: 'e' + i, n: 'Table ' + i, x: 0, y: 0, a: [{ id: 'k' + i, n: 'Key', t: 'INTEGER', pk: true }, ...Array.from({ length: 8 }, (_, j) => ({ id: `c${i}_${j}`, n: 'column ' + j, t: 'CHAR(10)' }))] })) };
    const msg = await page.evaluate(m => { intoDoc(m, null, true, []); const crowd = layoutImported(); toast('Imported 40 table(s)' + (crowd ? ' ' + crowd : ''), true); return crowd; }, model);
    assert.strictEqual(msg, '', 'the laid-out model has no overlap'); await new Promise(r => setTimeout(r, 400));
    assert.strictEqual(await page.evaluate(() => document.getElementById('toast').textContent), 'Imported 40 table(s)');
    // a model that is NOT laid out (opened as it is) still says so, once, and the user's layout is left alone
    await page.evaluate(m => { load(m, null, true); }, model); await until(page, () => /Boxes overlap/.test(document.getElementById('toast').textContent));
    assert.ok(await page.evaluate(() => M.e.every(e => e.x === 0 && e.y === 0)), 'opening a model never moves its boxes');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
