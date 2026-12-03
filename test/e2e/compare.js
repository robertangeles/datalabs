// Compare and Merge wizard (browser). The old three-step dialog's scenarios live here again, through the wizard.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, toast } = require('../helpers');
const { sample, clone, att, find, mutations } = require('../fixtures');
const ddlm = require('../../ddl.js'), CMP = require('../../compare.js');
const mut = name => mutations.find(x => x[0] === name)[1];
const sqliteFile = async text => { const SQL = await require('sql.js')(), d = new SQL.Database(); d.exec(text); const f = path.join(tmp(), 'src.db'); fs.writeFileSync(f, Buffer.from(d.export())); return f; };
const setModel = (page, model) => page.evaluate(m => { load(m, null, true); }, model);
const discardAndClose = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
// the wizard compares the model level the app is on (logical or physical): these scenarios are physical unless they say otherwise
const open = async (page, level = 'physical') => { await page.selectOption('#viewmode', level); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); };
const next = async page => { await page.click('#cw-next'); await new Promise(r => setTimeout(r, 200)); if (await page.evaluate(() => document.getElementById('qlm').open && /not currently open/.test(document.getElementById('qlm-text').textContent))) { await page.click('#qlm-ok'); await new Promise(r => setTimeout(r, 150)); } }; // (a target file that is not open in the app first shows the observed warning: OK)
const pageIs = (page, re) => page.evaluate(r => new RegExp(r).test(document.getElementById('cw-body').textContent), re.source);
// target page -> results. kind: file | sql | live(sqlite)
async function toResults(page, app, kind, file, extra = {}) {
  await open(page); await page.check(`#cw-body input[value=${kind === 'sqlite' ? 'live' : kind}]`);
  if (kind === 'sql') await page.selectOption('#cw-dialect', extra.dialect || 'postgres');
  await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] });
  await page.click('#cw-next'); await until(page, () => cw.page !== 'target' || document.getElementById('cw-err').textContent.length > 0);
  if (await page.evaluate(() => cw.page === 'model')) { await page.check('#cw-body input[name=cw-model]'); await next(page); }
  if (await page.evaluate(() => cw.page === 'options')) { if (extra.gen) await page.check('#cw-gen'); await next(page); } // comparison options
  if (await page.evaluate(() => cw.page === 'objects')) await next(page); // specific model objects
  await until(page, () => cw.page === 'results');
}
const rows = page => page.evaluate(() => cw.rows.map(r => ({ id: r.id, kind: r.kind, side: r.side, cur: r.cur, tgt: r.tgt, res: r.res, parent: r.parent || null })));
const setAll = (page, v) => page.selectOption('#cw-setall', v);

module.exports = test => {
  test('compare: the wizard walks target, options, objects and results; every resolution starts as Ignore and Finish waits for a change', async () => {
    const A = sample(), B = clone(A); for (const n of ['add nullable column', 'drop column', 'add table with FK and index', 'drop index']) mut(n)(B);
    const f = await sqliteFile(ddlm.sql(A, 'sqlite'));
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, B);
    await open(page);
    // page 1: the choices; the unavailable ones are greyed
    const radios = await page.locator('#cw-body input[name=cw-kind]').evaluateAll(r => r.map(x => [x.value, x.disabled]));
    assert.deepStrictEqual(radios, [['thisfile', true], ['file', false], ['repo', true], ['sql', false], ['git', true], ['live', false]], 'another physical model needs a second physical model');
    { const ps = await page.locator('#cw-body > p').allTextContents().then(a => a.slice(0, 2).map(t => t.trim())); assert.ok(ps[0] === 'Compare this model with another one and merge the differences.' && ps[1] === 'Choose what to compare it with.', 'two lines: ' + JSON.stringify(ps)); }
    assert.strictEqual(await page.locator('#cw-back').isDisabled(), true);
    await page.click('#cw-cancel'); assert.ok(await page.evaluate(() => !document.getElementById('cw').open));
    await toResults(page, app, 'sqlite', f);
    // page 3 was the options page: check its defaults (views off, constraints on)
    assert.ok(await page.evaluate(() => cw.props.has('tbl') && cw.props.has('col.datatype') && cw.props.has('rel.name') && !cw.props.has('view')));
    const rs = await rows(page);
    assert.ok(rs.length > 0 && rs.every(r => r.res === 'ignore'), 'every row starts as Ignore');
    for (const [kind, side] of [['add-column', 'cur'], ['drop-column', 'tgt'], ['add-table', 'cur'], ['drop-index', 'tgt']]) assert.ok(rs.some(r => r.kind === kind && r.side === side), `${kind} (${side}) in ${rs.map(r => r.kind + ':' + r.side)}`);
    assert.strictEqual(await page.locator('#cw-finish').isDisabled(), true, 'nothing to do while everything is Ignore'); assert.strictEqual(await page.locator('#cw-next').isDisabled(), true);
    assert.ok((await page.textContent('#cw-grid thead')).includes('Resolution') && /Current Model:/.test(await page.textContent('#cw-grid thead')) && /Target Model: src\.db/.test(await page.textContent('#cw-grid thead')));
    assert.ok((await page.textContent('#cw-grid')).includes('Does Not Exist'));
    assert.deepStrictEqual(await page.locator('#cw-filter option').allTextContents(), ['Show All Resolutions', 'Show Only Ignored Resolutions', 'Show Only Merge Into Target', 'Show Only Merge into Current', 'Show Only Delete from Target', 'Show Only Delete from Current']);
    assert.deepStrictEqual((await page.locator('#cw-setall option').allTextContents()).slice(0, 4), ['', 'Set All Resolutions to Ignore', 'Set All to Merge into Current', 'Set All to Merge into Target']);
    // a column that exists only in the current model offers exactly Ignore, Delete from Current, Merge into Target
    const add = rs.find(r => r.kind === 'add-column');
    assert.deepStrictEqual(await page.locator(`select[data-res="${add.id}"] option`).allTextContents(), ['Ignore', 'Delete from Current <--', 'Merge into Target -->']);
    await page.selectOption(`select[data-res="${add.id}"]`, 'toTarget');
    assert.strictEqual(await page.locator('#cw-finish').isEnabled(), true, 'Finish is available as soon as a resolution is not Ignore, even when a script page can follow'); assert.strictEqual(await page.locator('#cw-next').isEnabled(), true, 'Next leads to the script page when something goes into the target');
    await page.selectOption('#cw-filter', 'toTarget'); assert.strictEqual(await page.locator('#cw-grid tr[data-rid]').count(), 1, 'the filter shows only the Merge into Target rows');
    await page.selectOption('#cw-filter', 'all');
    // Back keeps the choices; Cancel on the way out changes nothing
    await page.click('#cw-back'); await page.click('#cw-back'); await page.click('#cw-next'); await page.click('#cw-next');
    assert.strictEqual((await rows(page)).find(r => r.id === add.id).res, 'toTarget', 'the resolution survives Back and Next');
    assert.strictEqual(await page.evaluate(() => M.e.length), B.e.length);
    await discardAndClose(app);
  });

  test('compare: with a real SQLite file: Merge into Target writes a script in phases that brings the database to the model', async () => {
    const A = sample(), B = clone(A); for (const n of ['add nullable column', 'drop column', 'add table with FK and index', 'drop index']) mut(n)(B);
    const f = await sqliteFile(ddlm.sql(A, 'sqlite'));
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, B);
    await toResults(page, app, 'sqlite', f);
    await setAll(page, 'safeTarget'); // everything the current model has or changes, into the target; deletions stay Ignore
    const drop = (await rows(page)).find(r => r.kind === 'drop-column');
    assert.strictEqual(drop.res, 'ignore', 'a deletion is never part of the safe set');
    await page.click('#cw-next'); await until(page, () => cw.page === 'script');
    assert.ok((await page.textContent('#cw-body')).includes('Generate Modify Database SQL Script File') && (await page.textContent('#cw-body')).includes('Include Pre SQL for New Objects'));
    assert.deepStrictEqual(await page.locator('#cw-body fieldset input[type=checkbox]').evaluateAll(c => c.map(x => x.checked)), [true, true, true, true, true, true, true], 'Rebuild Options and Pre/Post SQL Options start ticked');
    let script = await page.inputValue('#cw-script');
    assert.ok(script.includes('-- Alter tables') && script.includes('ADD COLUMN Weight') && script.includes('CREATE TABLE Review') && !/DROP COLUMN/.test(script), script);
    // back, delete the column too (a deletion from the target), forward
    await page.click('#cw-back'); await page.selectOption(`select[data-res="${drop.id}"]`, 'delTarget'); await page.selectOption(`select[data-res="${(await rows(page)).find(r => r.kind === 'drop-index').id}"]`, 'delTarget'); await page.click('#cw-next'); await until(page, () => cw.page === 'script');
    script = await page.inputValue('#cw-script'); assert.ok(script.includes('DROP COLUMN Active'), script);
    const out = path.join(tmp(), 'update.sql');
    assert.ok(/[\\/]/.test(await page.inputValue('#cw-file')) && /\.sql$/.test(await page.inputValue('#cw-file')), 'the script file box holds a full path: ' + await page.inputValue('#cw-file')); assert.strictEqual(await page.locator('#cw-file').isEditable(), true); assert.strictEqual(await page.locator('#cw-pick').isVisible(), true, 'a folder button beside it');
    await page.fill('#cw-file', out); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    assert.strictEqual(fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n'), script, 'saved exactly what was shown (its comment and blank lines end CRLF in the file)');
    { const bytes = fs.readFileSync(out, 'utf8'); assert.strictEqual(bytes, await page.evaluate(t => modifyFile(t), script), 'the file bytes: comment, blank and ; lines CRLF, statement lines LF'); assert.ok(/^-- [^\r\n]*\r\n/.test(bytes) && /\r\n/.test(bytes) && /[^\r]\n/.test(bytes), 'both kinds of ending are there'); }
    assert.ok(/database modification script file update\.sql|script file .* has been created/.test(await toast(page)) || /Physical model|\.sql/.test(await toast(page)), await toast(page));
    const SQL = await require('sql.js')(), d = new SQL.Database(); d.exec(ddlm.sql(A, 'sqlite')); d.exec(fs.readFileSync(out, 'utf8'));
    const after = (await require('../../db.js').introspectSqlite(d.export())).schema;
    assert.deepStrictEqual(CMP.diffSchemas(after, ddlm.toSchema(B, 'sqlite'), 'sqlite').items.map(i => i.label), [], 'the script brought the database to the model');
    assert.strictEqual(await page.evaluate(() => M.e.length), B.e.length, 'Merge into Target never touches the model');
    await discardAndClose(app);
  });

  test('compare: the script file box takes a full path and a folder button; Finish works from the results page too', async () => {
    const A = sample(), B = clone(A); mut('add nullable column')(B); const f = await sqliteFile(ddlm.sql(A, 'sqlite'));
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000); await setModel(page, B); await toResults(page, app, 'sqlite', f);
    const add = (await rows(page)).find(r => r.kind === 'add-column'); await page.selectOption(`select[data-res="${add.id}"]`, 'toTarget');
    await next(page); await until(page, () => cw.page === 'script');
    const dir = path.join(tmp(), 'out dir'); fs.mkdirSync(dir); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [dir] }); await page.click('#cw-pick'); await until(page, v => document.getElementById('cw-file').value.startsWith(v), dir);
    { const v = await page.inputValue('#cw-file'); assert.ok(v.startsWith(dir) && /^[\\/][\w.-]+\.sql$/.test(v.slice(dir.length)), v); }
    await page.fill('#cw-file', 'no-folder.sql'); await page.click('#cw-finish'); await until(page, () => document.getElementById('cw-err').textContent.length > 0);
    assert.ok(/full path to a file that ends in \.sql/.test(await page.textContent('#cw-err')) && await page.evaluate(() => document.getElementById('cw').open), 'a name without a folder is refused'); assert.deepStrictEqual(fs.readdirSync(dir), []);
    await page.fill('#cw-file', path.join(dir, 'bad name;.txt')); await page.press('#cw-file', 'Tab'); await page.click('#cw-finish'); await new Promise(r => setTimeout(r, 300)); assert.ok(/full path/.test(await page.textContent('#cw-err')), 'a name the folder check refuses: ' + await page.textContent('#cw-err')); assert.deepStrictEqual(fs.readdirSync(dir), []);
    // Back to the results: Finish is there too and writes to the same box's path
    await page.click('#cw-back'); const out = path.join(dir, 'from-results.sql'); await page.evaluate(o => { cw.scriptPath = o; }, out);
    assert.strictEqual(await page.locator('#cw-finish').isEnabled(), true); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    assert.ok(fs.readFileSync(out, 'utf8').includes('ADD COLUMN'), 'the script was written from the results page'); assert.ok(/has been created/.test(await toast(page)), await toast(page));
    await discardAndClose(app);
  });
  test('compare: Merge into Current changes the model in one undo step; the rows left on Ignore stay', async () => {
    const A = sample(), B = clone(A); for (const n of ['add nullable column', 'add table with FK and index', 'drop table']) mut(n)(B);
    const f = await sqliteFile(ddlm.sql(B, 'sqlite')); // the target: B
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, A); await page.evaluate(() => { saved = snap(); refresh(); }); // A is the saved baseline
    await toResults(page, app, 'sqlite', f);
    const rs = await rows(page);
    assert.ok(rs.some(r => r.kind === 'drop-column' && r.side === 'tgt') && rs.some(r => r.kind === 'drop-table' && r.side === 'tgt') && rs.some(r => r.kind === 'add-table' && r.side === 'cur'), 'kinds name the change that makes the TARGET match: ' + rs.map(r => r.kind + ':' + r.side));
    await setAll(page, 'toCurrent'); // Set All to Merge into Current
    const after = await rows(page); assert.ok(after.filter(r => r.side === 'tgt').every(r => r.res === 'toCurrent') && after.find(r => r.kind === 'add-table').res === 'delCurrent', 'target-only objects come over; a current-only table is deleted from the current model');
    await page.selectOption(`select[data-res="${after.find(r => r.kind === 'add-table').id}"]`, 'ignore'); // keep Employee
    assert.strictEqual(await page.locator('#cw-finish').isEnabled(), true, 'only the current model changes: Finish is available here'); assert.strictEqual(await page.locator('#cw-next').isDisabled(), true);
    const before = await page.evaluate(() => ({ n: M.e.length, hist: hist.length }));
    await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    const st = await page.evaluate(() => ({ n: M.e.length, hist: hist.length, names: M.e.map(e => e.n), valid: validate(M) }));
    assert.strictEqual(st.valid, null); assert.ok(st.names.includes('Review') && st.names.includes('Employee'), 'Review added, Employee kept'); assert.strictEqual(st.hist, before.hist + 1, 'the whole merge is one undo step');
    // the second comparison finds the one difference left: delete Employee from the current model
    await toResults(page, app, 'sqlite', f);
    const left = await rows(page); assert.deepStrictEqual(left.map(r => r.kind), ['add-table', 'add-fk'], 'Employee and its own foreign key');
    await page.selectOption(`select[data-res="${left[0].id}"]`, 'delCurrent'); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    assert.ok(!(await page.evaluate(() => M.e.some(e => e.n === 'Employee'))));
    await cmd(page, 'undo'); if (await page.locator('#qat [data-qcmd=undo]').isEnabled()) await cmd(page, 'undo'); // (the second merge, a second later, may share the first one's undo step)
    assert.strictEqual(await page.evaluate(() => M.e.length), before.n, 'undo restores the original model');
    await discardAndClose(app);
  });

  test('compare: Rebuild Dependent Views unticked strips only the views dropped around a change; the foreign keys a change bounces stay in the script', async () => {
    const script = async (dialect, A, B) => { // the Modify Database script of B (current) written for the target A (a .sql file), with Rebuild Dependent Views ticked and unticked
      const f = path.join(tmp(), `rv-${dialect}.sql`); fs.writeFileSync(f, ddlm.sql(A, dialect));
      const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000); await setModel(page, B); await toResults(page, app, 'sql', f, { dialect });
      await setAll(page, 'toTarget'); await next(page); await until(page, () => cw.page === 'script');
      const ticked = await page.inputValue('#cw-script'); await page.uncheck('#cw-body input[data-o=rebuildViews]'); await until(page, () => cw.rebuildViews === false);
      const unticked = await page.inputValue('#cw-script'); await discardAndClose(app); return { ticked, unticked };
    };
    // MySQL: AUTO_INCREMENT of a column two foreign keys use (ERROR 1833 unless the keys are dropped first and added back)
    { const B = sample(); B.target = 'mysql'; const A = clone(B); delete att(A, 'cust', 'Id').ai; const { ticked, unticked } = await script('mysql', A, B);
      for (const [when, s] of [['ticked', ticked], ['unticked', unticked]]) assert.deepStrictEqual([/DROP FOREIGN KEY RefCustomer1;/.test(s), /DROP FOREIGN KEY RefCustomer6;/.test(s), /ADD CONSTRAINT RefCustomer1 FOREIGN KEY \(Customer_Id\) REFERENCES Customer\(Id\);/.test(s), /ADD CONSTRAINT RefCustomer7 FOREIGN KEY \(Customer_Id\) REFERENCES Customer\(Id\);/.test(s), /MODIFY COLUMN Id INT AUTO_INCREMENT/.test(s)], [true, true, true, true, true], `${when}: ${s}`); }
    // PostgreSQL: a column that a view reads changes type: only the view is left out
    { const B = sample(); B.target = 'postgres'; mut('change type')(B); const A = sample(); A.target = 'postgres'; const { ticked, unticked } = await script('postgres', A, B);
      assert.ok(/DROP VIEW/.test(ticked) && /CREATE VIEW/.test(ticked), 'ticked: the view is dropped and recreated: ' + ticked);
      assert.ok(!/VIEW/.test(unticked) && /ALTER TABLE "Product" RENAME TO "Product_[0-9a-f]{8}"/.test(unticked) && /"Price"\s+integer/.test(unticked), 'unticked: no view statement, the table is still rebuilt with the new type: ' + unticked); }
  });

  test('compare: another model file: a rename is matched by identity; the script renames the OTHER side', async () => {
    const A = sample(), B = clone(A); mut('rename table (matched by id)')(B); mut('rename column (matched by id)')(B);
    const f = path.join(tmp(), 'A.erm'); fs.writeFileSync(f, JSON.stringify(A));
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, B); await page.selectOption('#target', 'postgres');
    await open(page); await page.check('#cw-body input[value=file]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] });
    await page.click('#cw-next'); await until(page, () => cw.page === 'model');
    assert.ok((await page.textContent('#cw-body')).includes('Target submodel:') && await page.locator('#cw-next').isDisabled(), 'Next waits for a choice');
    await page.check('#cw-body input[name=cw-model]'); await page.click('#cw-next'); await page.click('#cw-next'); await page.click('#cw-next'); await until(page, () => cw.page === 'results');
    const rs = await rows(page); assert.ok(rs.some(r => r.kind === 'rename-table') && rs.some(r => r.kind === 'rename-column') && !rs.some(r => /^(add|drop)-table$/.test(r.kind)), 'a rename is not a drop + create: ' + rs.map(r => r.kind));
    await setAll(page, 'toTarget'); await page.click('#cw-next'); await until(page, () => cw.page === 'script');
    const script = await page.inputValue('#cw-script');
    assert.ok(script.includes('ALTER TABLE "Customer Order" RENAME TO "Purchase";') && script.includes('RENAME COLUMN "Sku" TO "Code"'), script); assert.ok(!/DROP|CREATE TABLE/.test(script), 'renames are not scripted as drop + create');
    await discardAndClose(app);
  });

  test('compare: identical sides report no differences; a model that cannot be exported refuses to compare', async () => {
    const A = sample(), f = await sqliteFile(ddlm.sql(A, 'sqlite'));
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, A); await toResults(page, app, 'sqlite', f);
    assert.deepStrictEqual(await rows(page), []); assert.ok(!(await page.textContent('#cw-body')).includes('No differences'), 'identical sides: an empty tree and no message');
    assert.strictEqual(await page.locator('#cw-finish').isDisabled(), true);
    await page.click('#cw-cancel');
    const bad = clone(A); att(bad, 'cust', 'Email').def = '1; DROP TABLE customer';
    await page.evaluate(m => { M = m; draw(); }, bad);
    await open(page); await page.check('#cw-body input[value=live]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-next');
    await until(page, () => /Refusing to export/.test(document.getElementById('cw-err').textContent));
    assert.strictEqual(await page.evaluate(() => cw.page), 'target', 'the wizard stays on its first page');
    await discardAndClose(app);
  });

  test('compare: a model equals its own exported script, and a changed constraint name is its own row', async () => {
    const A = sample(); A.e.find(e => e.id === 'prod').ck = [{ id: 'k1', n: 'ck_price', x: '"Price" >= 0' }];
    const dir = tmp(), f = path.join(dir, 'own.sql');
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, A); await page.selectOption('#target', 'postgres');
    fs.writeFileSync(f, await page.evaluate(() => sql(M, 'postgres', { comments: true, colComments: true, tableCheck: true }))); // the page's own export
    await toResults(page, app, 'sql', f); assert.deepStrictEqual(await rows(page), [], 'no difference with its own script: names, checks and comments round trip');
    await page.click('#cw-cancel');
    // rename one foreign key in the file: the only difference is that name
    fs.writeFileSync(f, fs.readFileSync(f, 'utf8').replace('RefCustomer1', 'fk_customer_order'));
    await toResults(page, app, 'sql', f); const rs = await rows(page);
    assert.deepStrictEqual(rs.map(r => r.kind), ['rename-constraint'], JSON.stringify(rs)); assert.ok(/RefCustomer1/.test(rs[0].cur) && /fk_customer_order/.test(rs[0].tgt));
    await setAll(page, 'toTarget'); await page.click('#cw-next'); await until(page, () => cw.page === 'script');
    assert.ok((await page.inputValue('#cw-script')).includes('RENAME CONSTRAINT fk_customer_order TO "RefCustomer1";'), await page.inputValue('#cw-script'));
    await discardAndClose(app);
  });

  test('compare: a table with a datatype change is rebuilt: renamed with a hex suffix, rows copied, old copy dropped, keys dropped before and added after', async () => {
    const A = sample(), B = clone(A); att(B, 'prod', 'Price').t = 'INTEGER';
    const f = path.join(tmp(), 'old.sql');
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, A); await page.selectOption('#target', 'postgres'); fs.writeFileSync(f, await page.evaluate(() => sql(M, 'postgres'))); await setModel(page, B);
    await toResults(page, app, 'sql', f); await setAll(page, 'toTarget'); await page.click('#cw-next'); await until(page, () => cw.page === 'script');
    const s = await page.inputValue('#cw-script'), at = x => s.indexOf(x);
    assert.ok(/ALTER TABLE "Product" RENAME TO "?Product_[0-9a-f]{8}"?;/.test(s) && /INSERT INTO "Product"\n\( .*\)(\nOVERRIDING SYSTEM VALUE)?\nSELECT\n.*\nFROM "Product_[0-9a-f]{8}";/s.test(s) && /DROP TABLE "Product_[0-9a-f]{8}";/.test(s), s);
    const heads = ['-- Drop foreign keys', '-- Drop other constraints', '-- Rebuild tables', '-- Copy data', '-- Add constraints', '-- Add foreign keys'].map(at);
    assert.ok(heads.every(x => x >= 0) && heads.every((x, i) => !i || x > heads[i - 1]), 'phases in order: ' + heads);
    assert.ok(!/CASCADE CASCADE/.test(s), 'no doubled CASCADE');
    // the script runs on a real SQLite of the same shape? (PostgreSQL syntax: shape only) Rebuild Options and Pre/Post toggles leave the script
    await page.uncheck('#cw-body [data-o=pre]'); assert.ok(await page.inputValue('#cw-script'));
    await discardAndClose(app);
  });

  test('compare: Force Match (Match Objects / Unmatch Objects) pairs a renamed table', async () => {
    const A = sample(), B = clone(A); find(B, 'prod').n = 'Item'; // different key ids are not shared with a file: only names match
    const f = path.join(tmp(), 'old.sql');
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, A); await page.selectOption('#target', 'postgres'); fs.writeFileSync(f, await page.evaluate(() => sql(M, 'postgres'))); await setModel(page, clone(B)); await page.selectOption('#target', 'postgres');
    await toResults(page, app, 'sql', f);
    let rs = await rows(page); const gone = rs.find(r => r.kind === 'add-table' && r.cur === 'Item'), was = rs.find(r => r.kind === 'drop-table' && r.tgt === 'Product');
    assert.ok(gone && was, 'a renamed table is one deletion plus one addition: ' + rs.map(r => r.kind + ':' + r.cur + '|' + r.tgt));
    await page.locator(`tr[data-rid="${gone.id}"] td`).first().click();
    await page.locator(`tr[data-rid="${was.id}"] td`).first().click({ button: 'right' });
    await page.click('#cw-menu button[data-pair]'); await until(page, () => cw.rows.some(r => r.kind === 'rename-table'));
    rs = await rows(page); assert.ok(rs.some(r => r.kind === 'rename-table' && r.cur === 'Item' && r.tgt === 'Product') && !rs.some(r => r.kind === 'add-table' || r.kind === 'drop-table'), 'matched: compared as one table ' + rs.map(r => r.kind));
    const rn = rs.find(r => r.kind === 'rename-table');
    await page.locator(`tr[data-rid="${rn.id}"] td`).first().click({ button: 'right' }); assert.strictEqual(await page.textContent('#cw-menu button[data-pair]'), 'Unmatch Objects');
    await page.click('#cw-menu button[data-pair]'); await until(page, () => cw.rows.some(r => r.kind === 'add-table'));
    await discardAndClose(app);
  });

  test('compare: another physical model of the same file is a target; merging into it is script-only', async () => {
    const A = sample();
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, A); await page.evaluate(() => { addPhysical(M, 'Second'); syncPhysical(M); });
    await open(page);
    assert.strictEqual(await page.locator('#cw-body input[value=thisfile]').isDisabled(), false, 'enabled now that the file has two physical models');
    await page.click('#cw-next'); await until(page, () => cw.page === 'model');
    assert.ok((await page.textContent('#cw-body')).includes('Second')); await page.check('#cw-body input[name=cw-model]'); await page.click('#cw-next'); await page.click('#cw-next'); await page.click('#cw-next'); await until(page, () => cw.page === 'results');
    assert.deepStrictEqual(await rows(page), [], 'both physical models come from the same logical model');
    await discardAndClose(app);
  });

  test('compare: a live PostgreSQL server: Merge into Target runs and converges', async () => {
    const pgc = require('../pgcluster');
    if (!pgc.available) { console.log('   (skipped: no postgres binaries)'); return; }
    const pg = await pgc.start();
    try {
      const A = sample(); A.views[0].sql = 'SELECT "Id" FROM "Product" WHERE "Price" > 100'; const B = clone(A);
      for (const n of ['add NOT NULL column with default', 'change type', 'set NOT NULL', 'add unique', 'drop FK but keep the column']) mut(n)(B);
      const c = await pgc.client(pg.config); await c.query(ddlm.sql(A, 'postgres'));
      const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
      await setModel(page, B); await page.selectOption('#target', 'postgres');
      const go = async () => {
        await open(page); await page.check('#cw-body input[value=live]'); await page.selectOption('#cw-db', 'postgres');
        await page.fill('#cw-host', '127.0.0.1'); await page.fill('#cw-port', String(pg.port)); await page.fill('#cw-database', 'postgres'); await page.fill('#cw-user', 'ertest');
        await page.click('#cw-next'); await until(page, () => cw.page === 'options'); await next(page); await next(page); await until(page, () => cw.page === 'results');
      };
      await go(); assert.ok((await rows(page)).length > 0);
      await setAll(page, 'toTarget'); await page.click('#cw-next'); await until(page, () => cw.page === 'script');
      const script = await page.inputValue('#cw-script');
      assert.ok(script.includes('BEGIN;') && script.includes('SET NOT NULL') && script.includes('ADD UNIQUE') && script.includes('DROP CONSTRAINT'), script);
      assert.ok(!/MANUAL/.test(script), 'every change is expressible in postgres: ' + script);
      await c.query(script);                                    // the script generated by the wizard executes on the real server...
      await page.click('#cw-cancel');
      await go(); assert.deepStrictEqual((await rows(page)).map(r => r.kind), [], '...and a second comparison finds nothing left'); // (no password, no leak: the field is cleared)
      assert.ok(!(await page.evaluate(() => document.documentElement.innerHTML)).includes('ertest-secret'));
      await c.end(); await discardAndClose(app);
    } finally { pg.stop(); }
  });

  // ---- Merge into Target of another model FILE: it asks "Do you want to save the changes to <file>?" and rewrites it, with a backup, validation, an atomic write and a changed-on-disk refusal
  const fileScenario = async (opts = {}) => {
    const A = sample(); A.r = A.r.filter(r => r.card !== 'N:M'); A.r.forEach((r, i) => { r.cname = 'fk_' + i; }); const B = clone(A);
    for (const n of ['add nullable column', 'drop column', 'add table with FK and index']) mut(n)(B);
    const dir = path.join(tmp(), process.platform === 'win32' ? "odd dir 'q' x ;$(x)" : "odd dir 'q' \"x\" ;$(x)"); fs.mkdirSync(dir); const f = path.join(dir, 'target file;1.erm'), text = JSON.stringify(A); fs.writeFileSync(f, text);
    const { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000); await setModel(page, B); await page.selectOption('#target', 'postgres');
    await app.evaluate(({ dialog }) => { globalThis.__asked = []; globalThis.__answer = 0; dialog.showMessageBox = async (...a) => { const m = a[a.length - 1].message; if (/^Save the report files here/.test(m)) return { response: 0 }; globalThis.__asked.push(m); return { response: globalThis.__answer }; }; }); // (the typed script folder is approved; the tests count the other questions)
    await toResults(page, app, 'file', f, { gen: opts.gen !== false }); await setAll(page, 'toTarget'); // Generate .sql ticked: that is what enables Update target model
    return { A, B, dir, f, text, app, page, asked: () => app.evaluate(() => globalThis.__asked), answer: v => app.evaluate((x) => { globalThis.__answer = x; }, v) };
  };
  const finishWithScript = async (page, app, dir) => { await page.click('#cw-next'); await until(page, () => cw.page === 'script'); await page.fill('#cw-file', path.join(dir, 'out.sql')); await page.click('#cw-finish'); };
  test('compare: Merge into Target of a model file: asks, backs the file up, rewrites it, and a second comparison finds nothing', async () => {
    const { B, dir, f, text, app, page, asked } = await fileScenario();
    await page.click('#cw-back'); await page.click('#cw-back'); // page 3: the options
    assert.strictEqual(await page.locator('#cw-gen').isChecked(), true); assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isChecked(), true, 'update target model: ticked once Generate .sql is'); assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isEnabled(), true); assert.strictEqual(await page.locator('#cw-body [data-o=backup]').isChecked(), true, 'the backup option is on by default');
    await page.uncheck('#cw-gen'); assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isDisabled(), true, 'grey again while Generate .sql is unticked'); assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isChecked(), false);
    await page.check('#cw-gen'); assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isChecked(), true, 'ticking Generate .sql ticks and enables the update');
    assert.ok((await page.textContent('#cw-body')).includes('Back up the target file first (Archos DataLabs)'), 'labelled as ours');
    for (let i = 0; i < 2; i++) { await page.click('#cw-next'); await new Promise(r => setTimeout(r, 120)); } await until(page, () => cw.page === 'results');
    await finishWithScript(page, app, dir); await until(page, () => !document.getElementById('cw').open);
    assert.deepStrictEqual(await asked(), [`Do you want to save the changes to ${f}?`]);
    const files = fs.readdirSync(dir), bak = files.filter(n => /\.bak$/.test(n)); assert.strictEqual(bak.length, 1, files.join()); assert.strictEqual(fs.readFileSync(path.join(dir, bak[0]), 'utf8'), text, 'the backup is the file as it was');
    assert.ok(files.includes('out.sql') && !files.some(n => /\.tmp$/.test(n)), files.join());
    const after = JSON.parse(fs.readFileSync(f, 'utf8')); assert.ok(after.e.some(e => e.n === 'Review') && after.e.find(e => e.id === 'prod').a.some(a => a.n === 'Weight') && !after.e.find(e => e.id === 'cust').a.some(a => a.n === 'Active'), 'the target file got the current model\'s changes');
    assert.ok(!/Saved the changes/.test(await toast(page)), 'the rewrite of the target is silent: ' + await toast(page));
    assert.strictEqual(await page.evaluate(() => M.e.length), B.e.length, 'the open model is untouched');
    await toResults(page, app, 'file', f); assert.deepStrictEqual(await rows(page), [], 'comparing again shows no differences'); await discardAndClose(app);
  });
  test('compare: Merge into Target of a model file: No leaves the file alone; so does an unticked update option; a file changed on disk is refused', async () => {
    let t = await fileScenario(); await t.answer(1); await finishWithScript(t.page, t.app, t.dir); await until(t.page, () => !document.getElementById('cw').open);
    assert.strictEqual(fs.readFileSync(t.f, 'utf8'), t.text, 'No: not written'); assert.deepStrictEqual(fs.readdirSync(t.dir).filter(n => /\.bak$/.test(n)), []); assert.ok(/was not changed/.test(await toast(t.page)), await toast(t.page)); await discardAndClose(t.app);
    t = await fileScenario({ gen: false }); assert.strictEqual(await t.page.evaluate(() => cw.upd), false, 'Generate .sql was never ticked: the update stays off'); await finishWithScript(t.page, t.app, t.dir); await until(t.page, () => !document.getElementById('cw').open);
    assert.deepStrictEqual(await t.asked(), [], 'no prompt, no file write'); assert.strictEqual(fs.readFileSync(t.f, 'utf8'), t.text); assert.ok(fs.existsSync(path.join(t.dir, 'out.sql'))); await discardAndClose(t.app);
    t = await fileScenario(); await t.page.evaluate(() => { cw.upd = false; }); await finishWithScript(t.page, t.app, t.dir); await until(t.page, () => !document.getElementById('cw').open);
    assert.deepStrictEqual(await t.asked(), [], 'no prompt when the option is off'); assert.strictEqual(fs.readFileSync(t.f, 'utf8'), t.text); assert.ok(fs.existsSync(path.join(t.dir, 'out.sql')), 'the script is still written'); await discardAndClose(t.app);
    t = await fileScenario(); const edited = t.text.replace('"v":2', '"v":2,"note":"edited elsewhere"'); fs.writeFileSync(t.f, edited);
    await finishWithScript(t.page, t.app, t.dir); await until(t.page, () => document.getElementById('cw-err').textContent.length > 0);
    assert.ok(/changed on disk since it was loaded/.test(await t.page.textContent('#cw-err')) && /script file was written/.test(await t.page.textContent('#cw-err')), await t.page.textContent('#cw-err'));
    assert.strictEqual(fs.readFileSync(t.f, 'utf8'), edited, 'the file the user changed elsewhere is untouched'); assert.deepStrictEqual(fs.readdirSync(t.dir).filter(n => /\.bak$/.test(n)), [], 'no backup of a write that did not happen'); assert.ok(await t.page.evaluate(() => document.getElementById('cw').open), 'the wizard stays open'); await discardAndClose(t.app);
  });
  test('compare: Merge into Target: a read-only model file is refused and unchanged; a database is never updated; the renderer cannot name a file it did not pick', async () => {
    if (process.getuid && process.getuid() !== 0) {
      const t = await fileScenario(); fs.chmodSync(t.f, 0o444); await finishWithScript(t.page, t.app, t.dir); await until(t.page, () => document.getElementById('cw-err').textContent.length > 0);
      assert.ok(/read-only/.test(await t.page.textContent('#cw-err')), await t.page.textContent('#cw-err')); assert.strictEqual(fs.readFileSync(t.f, 'utf8'), t.text); fs.chmodSync(t.f, 0o644); await discardAndClose(t.app);
    }
    const A = sample(), B = clone(A); mut('add nullable column')(B); const f = await sqliteFile(ddlm.sql(A, 'sqlite')), { app, page } = await launch(tmp(), { msgbox: [0] }); page.setDefaultTimeout(8000);
    await setModel(page, B); await open(page); await page.check('#cw-body input[value=live]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-next'); await until(page, () => cw.page === 'options');
    assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isDisabled(), true, 'a database is never written'); assert.strictEqual(await page.locator('#cw-body [data-o=upd]').isChecked(), false); assert.strictEqual(await page.locator('#cw-body [data-o=backup]').isDisabled(), true);
    const victim = path.join(tmp(), 'victim.erm'); fs.writeFileSync(victim, 'KEEP'); const r = await page.evaluate(v => api.mergeWrite({ path: v, model: M, backup: false }), victim);
    assert.ok(/not chosen in the wizard/.test(r.error), JSON.stringify(r)); assert.strictEqual(fs.readFileSync(victim, 'utf8'), 'KEEP');
    await discardAndClose(app);
  });
};
