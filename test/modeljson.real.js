// run: xvfb-run -a node test/modeljson.real.js <model.json> <output folder>
// Drives the real app with a real model.json (not part of npm test: you supply the file) through every module,
// times each step, and writes what it produced (models, SQL, reports, diagrams, the repository) to the output folder.
const assert = require('assert'), fs = require('fs'), path = require('path'), cp = require('child_process');
const { launch, tmp, cmd, until, stub, toast, openDrop } = require('./helpers');
const SRC = process.argv[2], OUT = path.resolve(process.argv[3] || './out'); fs.mkdirSync(OUT, { recursive: true });
const T = []; const timed = async (name, fn) => { const t0 = Date.now(); const r = await fn(); T.push([name, Date.now() - t0]); console.log(`${String(Date.now() - t0).padStart(6)} ms  ${name}`); return r; };
const shot = async (page, name) => page.screenshot({ path: path.join(OUT, name + '.png') });
const save = async (app, page, f, c) => { await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(OUT, f) }); await c(); for (let i = 0; i < 200 && !fs.existsSync(path.join(OUT, f)); i++) await new Promise(r => setTimeout(r, 50)); assert.ok(fs.existsSync(path.join(OUT, f)), f + ' was written'); return fs.statSync(path.join(OUT, f)).size; };
(async () => {
  const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && !/NaN NaN/.test(m.text()) && errs.push(m.text()));
  await page.setViewportSize({ width: 1500, height: 900 }).catch(() => {});
  // ---- import
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [SRC] });
  await timed('import the model.json (4 MB)', async () => { await cmd(page, 'importModelJson'); await until(page, () => document.getElementById('info').open, undefined, 60000); });
  const imp = await page.locator('#info-body').innerText(); console.log(imp.replace(/\n+/g, ' | ')); await shot(page, '00-import-report'); await page.click('#info-ok');
  const N = await page.evaluate(() => ({ e: M.e.length, r: M.r.length, c: M.concepts.length, cr: M.crels.length, d: M.diagrams.length, a: M.e.reduce((n, e) => n + e.a.length, 0), mv: M.metrics.length, g: (M.glossary || []).length, s: M.schemas.length }));
  console.log(JSON.stringify(N)); assert.ok(N.e > 0 && N.c === N.e && N.cr === N.r);
  // ---- the three levels, each with its domain sub models
  for (const lv of ['conceptual', 'logical', 'physical']) {
    await timed(`switch to the ${lv} level (main diagram, ${N.e} objects)`, async () => { await page.selectOption('#viewmode', lv); await cmd(page, 'fit'); await new Promise(r => setTimeout(r, 300)); });
    await shot(page, `01-${lv}-main`);
    const tabs = await page.locator('#tabs .tab').allTextContents(); const dom = tabs.map(t => t.replace(/\s*✕?\s*$/, '').trim()).filter(t => t && t !== '+' && t !== 'Main');
    await timed(`open the "${dom[7] || dom[0]}" sub model at the ${lv} level`, async () => { await page.click(`#tabs .tab:has-text("${dom[7] || dom[0]}")`); await cmd(page, 'fit'); await new Promise(r => setTimeout(r, 300)); });
    await shot(page, `02-${lv}-${(dom[7] || dom[0]).toLowerCase()}`); await page.click('#tabs .tab:has-text("Main")');
  }
  await page.selectOption('#viewmode', 'logical');
  // ---- navigation and search
  await timed('explorer filter "claim"', async () => { await page.fill('#ex-filter', 'claim'); await until(page, () => document.querySelectorAll('#explorer .ent').length > 3, undefined, 20000); }); await page.fill('#ex-filter', '');
  await timed('Find: "policy" (columns, entities, concepts)', async () => { await page.keyboard.press('Control+f'); await page.fill('#find-q', 'policy'); await until(page, () => document.querySelectorAll('#find-list li').length > 10); });
  await page.keyboard.press('Enter'); await until(page, () => !document.getElementById('find').open);
  await timed('Find Usages on the selected entity', async () => { await cmd(page, 'whereUsed'); await until(page, () => document.getElementById('where').open); }); const uses = await page.locator('#where-list li').count(); console.log('   find usages rows:', uses); await page.click('#where-close');
  // ---- model checks, golden thread
  const chk = await timed('Golden thread: open and run the checks', async () => { await cmd(page, 'goldenThread'); await until(page, () => document.getElementById('gt').open); return page.locator('#gt-sum').innerText(); }); console.log('   ' + chk.replace(/\n+/g, ' | ')); await page.fill('#gt-q', 'claim'); await new Promise(r => setTimeout(r, 400)); await shot(page, '03-golden-thread');
  console.log('   size of thread CSV:', await save(app, page, 'golden-thread.csv', () => page.click('#gt-csv'))); await page.click('#gt-close');
  // ---- exports: SQL for both platforms, XML schema, image of each level, reports
  const sizes = {};
  for (const t of ['databricks', 'snowflake']) { await page.selectOption('#target', t); sizes[t] = await timed(`export ${t} SQL`, () => save(app, page, `${t}.sql`, () => cmd(page, 'sql'))); }
  sizes.xsd = await timed('export XML Schema', () => save(app, page, 'model.xsd', () => cmd(page, 'exportXsd')));
  for (const lv of ['conceptual', 'logical', 'physical']) { await page.selectOption('#viewmode', lv); await page.click('#tabs .tab:has-text("Claim")'); await new Promise(r => setTimeout(r, 300)); await openDrop(page, 'image'); await timed(`export the Claim ${lv} diagram as PNG`, () => save(app, page, `claim-${lv}.png`, () => page.locator('.menu .mi .ml', { hasText: /^PNG/ }).click())); await page.click('#tabs .tab:has-text("Main")'); }
  await page.selectOption('#viewmode', 'logical'); await page.selectOption('#target', 'databricks');
  await timed('open Reports and Data Dictionary', async () => { await cmd(page, 'doc'); await until(page, () => document.getElementById('doc').open, undefined, 30000); }); await shot(page, '04-dictionary');
  sizes.report = await timed('export the HTML report', () => save(app, page, 'report.html', () => page.click('#doc-html'))); await page.click('#doc-close');
  console.log('   sizes:', JSON.stringify(sizes));
  // ---- save the model file, reopen it
  await timed('Save the model file', async () => { await stub(app, 'showSaveDialog', { canceled: false, filePath: path.join(OUT, 'pc_insurance.erm') }); await page.keyboard.press('Control+s'); await until(page, () => !document.title.includes('*'), undefined, 30000); });
  console.log('   model file bytes:', fs.statSync(path.join(OUT, 'pc_insurance.erm')).size);
  await timed('Open the saved model file again', async () => { await stub(app, 'showOpenDialog', { canceled: false, filePaths: [path.join(OUT, 'pc_insurance.erm')] }); await cmd(page, 'open'); await until(page, () => M.e.length > 0 && M.concepts && M.concepts.length > 0, undefined, 30000); });
  assert.strictEqual(await page.evaluate(() => M.e.length), N.e);
  // ---- edit through the levels: rename a concept, a column's description, add a tag; compare; undo
  await page.selectOption('#viewmode', 'conceptual'); await page.evaluate(() => { const c = M.concepts.find(c => /claim$/i.test(c.n)) || M.concepts[0]; sel = c.id; panel(); draw(); });
  await timed('rename a concept (shared with its entity)', async () => { await page.fill('#pn [data-f=cn]', 'Claim Case'); });
  assert.ok(await page.evaluate(() => M.e.some(e => e.n === 'Claim Case'))); await cmd(page, 'undo'); assert.ok(await page.evaluate(() => !M.e.some(e => e.n === 'Claim Case')), 'undo restores the name at every level');
  // ---- a macro over the whole model, in the sandbox
  await timed('run an automation script over the whole model (list entities without a steward)', async () => { await cmd(page, 'macros'); await until(page, () => document.getElementById('mac').open); await page.fill('#mac-code', "let n = 0; for (const e of model.e) if (!e.steward) n++; print(n + ' of ' + model.e.length + ' entities have no steward'); print(model.concepts.length + ' concepts, ' + model.metrics.length + ' metric views');"); await page.click('#mac-run'); await until(page, () => /entities have no steward/.test(document.getElementById('mac-log').textContent), undefined, 30000); });
  console.log('   macro:', (await page.locator('#mac-log').innerText()).replace(/\n+/g, ' | ')); await page.click('#mac-close');
  // ---- version control: a repository, a commit, a branch, and the model read back
  const repo = path.join(OUT, 'repository'); fs.rmSync(repo, { recursive: true, force: true }); fs.mkdirSync(repo, { recursive: true });
  await timed('Versions: save the model into a git repository', async () => { await cmd(page, 'versions'); await until(page, () => document.getElementById('ver').open); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [repo] }); await page.click('#ver-init'); await until(page, () => !document.getElementById('ver-main').hidden, undefined, 60000); });
  await page.fill('#ver-name', 'Real Test'); await page.fill('#ver-email', 'real@example.com'); await page.fill('#ver-msg', 'Import a real model');
  await timed('Versions: commit all three levels', async () => {
    await page.click('#ver-commit'); let n = { status: 1 };
    for (let i = 0; i < 1200; i++) { n = cp.spawnSync('git', ['rev-list', '--count', 'HEAD'], { cwd: repo, encoding: 'utf8' }); if (n.status === 0 && +n.stdout.trim() >= 1) break; const er = await page.locator('#ver-err').textContent(); if (er) throw new Error('commit refused: ' + er); await new Promise(r => setTimeout(r, 100)); }
    assert.strictEqual(n.status, 0, 'a commit was made');
  });
  const files = cp.execFileSync('git', ['ls-files'], { cwd: repo, encoding: 'utf8' }).trim().split('\n'); const by = {}; for (const f of files) by[f.split('/')[0]] = (by[f.split('/')[0]] || 0) + 1; console.log('   files in the repository:', files.length, JSON.stringify(by));
  assert.ok(by.concepts === N.c && by.entities === N.e && by.metrics === N.mv);
  assert.strictEqual(cp.execFileSync('git', ['status', '--porcelain'], { cwd: repo, encoding: 'utf8' }).trim(), '', 'nothing is left uncommitted');
  await page.click('#ver-close');
  // ---- finish
  console.log('\nerrors in the page:', errs.length, errs.slice(0, 3)); assert.deepStrictEqual(errs, []);
  fs.writeFileSync(path.join(OUT, 'timings.json'), JSON.stringify({ counts: N, sizes, timings: T }, null, 1));
  await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  console.log('\nDONE. Output in', OUT);
})().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
