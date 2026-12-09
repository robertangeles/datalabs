// run: xvfb-run -a node test/screenshots.js <model.erm> <older.erm> [outdir]   renders the README screenshots of a model (compared with an older version of it) through the real app
const path = require('path');
const { launch, stub, tmp, until, cmd, cancelEe } = require('./helpers');
const [model, older, outArg] = process.argv.slice(2);
if (!older) { console.error('usage: xvfb-run -a node test/screenshots.js <model.erm> <older.erm> [outdir]'); process.exit(2); }
const out = path.resolve(outArg || path.join(__dirname, '..', 'docs', 'images'));
const pause = ms => new Promise(r => setTimeout(r, ms));
const shot = async (page, name) => { await pause(400); await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.screenshot({ path: path.join(out, name + '.png') }); console.log('wrote', name); };

(async () => {
  const { app, page } = await launch(tmp(), { panel: false }); page.setDefaultTimeout(8000);
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 900));
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.resolve(model)] });
  await cmd(page, 'open'); await until(page, () => M.e.length > 0);
  await page.evaluate(() => { document.getElementById('toast').hidden = true; });
  await cmd(page, 'detailKeys');
  const ids = await page.evaluate(() => M.diagrams.map(d => d.id));
  const home = () => page.click('#rtabs [data-tab=home]');
  await page.click(`#tabs [data-dg="${ids[2]}"]`); await cmd(page, 'layout_orthogonal'); await cmd(page, 'fit'); await home(); await shot(page, 'diagram');
  const go = await page.evaluate(() => M.e.find(e => e.n === 'Guest Order').id);
  await page.evaluate(id => openEe(id), go); await until(page, () => document.getElementById('ee').open);
  await page.click('#ee [data-et=attrs]'); await shot(page, 'entity-editor');
  await cancelEe(page);
  await page.locator('.ex-tabs button', { hasText: 'Scripts' }).click();
  await page.locator('[data-macrow]', { hasText: 'Add created_at / updated_at to every entity' }).dblclick(); await pause(500); await shot(page, 'automation');
  await page.keyboard.press('Escape'); await pause(300); await page.locator('.ex-tabs button', { hasText: 'Model' }).click();
  await cmd(page, 'glossary'); await page.getByRole('button', { name: 'Define terms used by columns' }).click(); await pause(500); await shot(page, 'glossary'); await page.keyboard.press('Escape');
  // Compare and Merge with the older version (the wizard's pages as in test/e2e/compare.js)
  await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
  await page.check('#cw-body input[value=file]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.resolve(older)] });
  await page.click('#cw-next'); await until(page, () => cw.page !== 'target' || document.getElementById('cw-err').textContent.length > 0, 60000);
  for (let i = 0; i < 4 && await page.evaluate(() => cw.page !== 'results'); i++) { if (await page.evaluate(() => cw.page === 'model')) await page.check('#cw-body input[name=cw-model]'); await page.click('#cw-next'); await pause(1500); }
  await until(page, () => cw.page === 'results', 60000);
  for (const i of [1, 2, 4]) { const sl = page.locator('select[data-res]').nth(i); await sl.selectOption({ index: (await sl.locator('option').count()) - 1 }); } // a few rows resolved, as a user would
  await shot(page, 'compare');
  await page.click('#cw-cancel'); await pause(300);
  await cmd(page, 'levelPhysical'); await cmd(page, 'toggleSqlPane'); await cmd(page, 'fit'); await page.click(`[data-e="${go}"]`); await home(); await shot(page, 'physical-sql');
  await stub(app, 'showMessageBox', { response: 1 }); await app.close();
})().catch(e => { console.error(e); process.exit(1); });
