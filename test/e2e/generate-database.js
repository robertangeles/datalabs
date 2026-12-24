// Generate Database wizard and the Table Editor DDL form (browser).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, toast, gdFinishTo } = require('../helpers');
const m = require('../../model.js');

const model = target => {
  const E = (id, n, attrs) => ({ id, n, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + '_' + i, n: an, t, ...(o || {}) })) });
  const M = { v: 2, target, name: 'Shop', e: [E('cu', 'Customer', [['Customer Identifier', 'CHAR(10)', { pk: true }], ['Customer Code', 'CHAR(10)']]),
    E('co', 'Customer Order', [['Order Identifier', 'CHAR(10)', { pk: true }], ['Order Seq', 'INTEGER'], ['Label', 'CHAR(5)']]), E('or', 'Order', [['Order Number', 'CHAR(10)', { pk: true }]])], r: [], views: [] };
  m.addRel(M, 'cu', 'co', {}); M.e[0].ak = [{ id: 'k1', n: 'AK1', cols: ['cu_1'] }];
  return M;
};

module.exports = test => {
  test('generate-database: the wizard walks target, objects and options, previews and writes the script with the chosen options', async () => {
    const dir = tmp(), out = path.join(dir, 'shop.sql');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('oracle'));
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open);
    assert.ok((await page.textContent('#gd-title')).includes('Oracle 26ai'));
    // page 1: Select Target for Output; only the single ordered script file can be chosen
    assert.deepStrictEqual(await page.locator('#gd-body input[name=gd-target]').evaluateAll(r => r.map(x => [x.checked, x.disabled])), [[true, false], [false, false], [false, true], [false, false]]); // the single script, Generate Objects To Multiple Files and Git can be chosen
    assert.ok(await page.isHidden('#gd-back') && await page.isHidden('#gd-finish'));
    await page.click('#gd-next');
    // page 2: every table ticked; the defaults
    assert.deepStrictEqual(await page.locator('#gd-body [data-gt]').evaluateAll(c => c.map(x => x.checked)), [true, true, true]);
    const val = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#gd-body [data-gk]')].filter(i => i.type !== 'radio' || i.checked).map(i => [i.dataset.gk, i.type === 'checkbox' ? i.checked : i.value])));
    const t1 = await val();
    assert.deepStrictEqual([t1.pk, t1.pkName, t1.pkAlter, t1.uk, t1.ukName, t1.create, t1.drop, t1.pre, t1.post, t1.comments, t1.colDefault, t1.colComments, t1.perms], ['constraint', true, false, 'constraint', true, true, false, true, true, false, true, false, false]);
    await page.click('#gd-body [data-gtab=indexes]'); const t2 = await val();
    assert.deepStrictEqual([t2.idxCreate, t2.idxDrop, t2.idxUnique, t2.idxNonunique, t2.akIdx, t2.ieIdx, t2.fkIdx], [true, false, true, true, false, false, false], 'Alternate Keys, Inversion Entries and Foreign Keys indexes are all unticked');
    await page.click('#gd-body [data-gtab=general]'); const t3 = await val();
    assert.deepStrictEqual([t3.tableCheck, t3.ri, t3.riOrder, t3.fkName, t3.fkSupply, t3.fkDrop, t3.owner, t3.quote, t3.quoteMode, t3.header, t3.delim], [false, 'alter', 'dependency', true, true, false, false, false, 'all', true, ';']);
    assert.ok(!(await page.locator('#gd-body [data-gk=verify]').count()), 'the SQL Server verification option exists on SQL Server only');
    // choose: the unique index for the alternate key, quote only the conflicting names, leave Order out
    await page.check('#gd-body [data-gk=quote]'); await page.check('#gd-body [data-gk=quoteMode][value=conflict]');
    await page.click('#gd-body [data-gtab=indexes]'); await page.check('#gd-body [data-gk=akIdx]');
    await page.click('#gd-body [data-gtab=tables]'); await page.uncheck('#gd-body [data-gt=or]');
    await page.click('#gd-next'); assert.ok((await page.textContent('#gd-body')).includes('2 of 3 tables'));
    await page.click('#gd-prev'); await until(page, () => !!document.getElementById('gd-pre'));
    const pre = await page.textContent('#gd-pre'); assert.ok(pre.includes('CREATE UNIQUE INDEX AK1 ON Customer("Customer Code")') && !pre.includes('Order Number'), pre);
    await gdFinishTo(app, page, out);
    const sql = fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n'); // (the saved file ends its lines CRLF)
    assert.ok(new RegExp(`^-- Archos DataLabs ${require('../../package.json').version.replace(/\./g, '\\.')}\n-- Model:    Shop\n-- Platform: Oracle 26ai\n-- Created:  \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\n\n`).test(sql), sql.slice(0, 220));
    assert.ok(sql.includes('CREATE TABLE "Customer Order"(') && sql.includes('CREATE TABLE Customer(') && !sql.includes('CREATE TABLE "Order"(') && !sql.includes('CREATE TABLE Order('), sql);
    assert.ok(sql.includes('-- Index: AK1\nCREATE UNIQUE INDEX AK1 ON Customer("Customer Code")\n;') && sql.includes('ALTER TABLE "Customer Order" ADD CONSTRAINT RefCustomer1 \n    FOREIGN KEY ("Customer Identifier")\n    REFERENCES Customer("Customer Identifier")\n;'), sql);
    assert.ok(/Generated for oracle/.test(await toast(page)));
    // the options are kept with the model, and the ribbon's SQL Script button writes the same script without asking
    assert.deepStrictEqual(await page.evaluate(() => M.gen), { akIdx: true, quote: true, quoteMode: 'conflict' });
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.click('#gd-next');
    assert.strictEqual(await page.locator('#gd-body [data-gt=or]').isChecked(), true, 'the table choice is per run');
    await page.click('#gd-body [data-gtab=indexes]'); assert.strictEqual(await page.isChecked('#gd-body [data-gk=akIdx]'), true, 'the saved option is back');
    await page.click('#gd-cancel');
    const quick = path.join(dir, 'quick.sql'); await stub(app, 'showSaveDialog', { canceled: false, filePath: quick }); await cmd(page, 'sql'); await until(page, () => /Exported/.test(document.getElementById('toast').textContent));
    const q = fs.readFileSync(quick, 'utf8').replace(/\r\n/g, '\n'); assert.ok(q.includes('CREATE UNIQUE INDEX AK1') && q.includes('CREATE TABLE "Order"('), 'saved options, every table');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close(); // discard the unsaved model
  });

  test('generate-database: options change the script (quotes, DROP, foreign keys inside CREATE TABLE, SQL Server go)', async () => {
    const dir = tmp(), out = path.join(dir, 's.sql');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('sqlserver'));
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.click('#gd-next'); await page.click('#gd-body [data-gtab=general]');
    assert.ok(await page.locator('#gd-body [data-gk=verify]').isChecked(), 'SQL Server: object creation verification is on');
    assert.ok((await page.textContent('#gd-body')).includes('Enclose Names in Brackets'), 'the platform names its own quote character');
    await page.check('#gd-body [data-gk=ri][value=create]'); await page.click('#gd-body [data-gtab=tables]'); await page.check('#gd-body [data-gk=drop]'); await page.check('#gd-body [data-gk=pkClustered]');
    await page.click('#gd-next'); await gdFinishTo(app, page, out);
    const sql = fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n'); // (the saved file ends its lines CRLF)
    assert.ok(sql.startsWith('/*\n * Archos DataLabs ') && sql.includes('DROP TABLE Customer\n\ngo'), sql.slice(0, 300));
    assert.ok(!sql.includes('ALTER TABLE [Customer Order] ADD') && /CONSTRAINT RefCustomer1 FOREIGN KEY \(\[Customer Identifier\]\)\n    REFERENCES Customer\(\[Customer Identifier\]\)\n\)/.test(sql) && sql.includes('PRIMARY KEY CLUSTERED'), sql);
    assert.ok(sql.indexOf('CREATE TABLE Customer(') < sql.indexOf('CREATE TABLE [Customer Order]('), 'parents come first (dependency order)');
    assert.ok(/IF OBJECT_ID\('Customer'\) IS NOT NULL/.test(sql) && sql.includes('CREATE TABLE Order('), 'reserved words are not bracketed by default');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close(); // discard the unsaved model
  });

  test('generate-database: page 1 has the script file box with a default and a folder button; Finish writes there, shows the SQL Generation log with Save to File.., Print... and Close!, and never replaces a typed existing file', async () => {
    const dir = tmp(), out = path.join(dir, 'typed.sql'), picked = path.join(dir, 'picked.sql');
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('postgres'));
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open && !!document.getElementById('gd-path').value);
    assert.ok(/Page 1 of 3$/.test(await page.textContent('#gd-title')), 'the title counts the pages'); assert.ok(/Shop\.sql$/.test(await page.inputValue('#gd-path')), 'a default file named after the model'); assert.ok(await page.isVisible('#gd-help'));
    // Multiple Files: the box is for the single file
    await page.check('#gd-body [data-gm="1"]'); assert.ok(await page.isDisabled('#gd-path')); await page.check('#gd-body [data-gm="0"]'); assert.ok(!(await page.isDisabled('#gd-path')));
    // PostgreSQL's tabs: JSON options on Tables (listed, disabled), Index Storage Options on Indexes, and Other Object Types holds only Default Table Stored Procedures and the check constraint
    await page.click('#gd-next'); const heads = async () => page.locator('#gd-body h4').allTextContents();
    assert.ok((await heads()).includes('Generate Embedded JSON') && (await heads()).includes('JSON Schema Options') && (await page.locator('#gd-body input[type=radio][disabled]').count()) >= 9, 'JSON options are listed, disabled');
    await page.click('#gd-body [data-gtab=indexes]'); assert.ok((await heads()).includes('Index Storage Options'));
    await page.click('#gd-body [data-gtab=general]'); const gt = await page.textContent('#gd-body'); assert.ok(gt.includes('Default Table Stored Procedures') && gt.includes('Generate Table-level Check Constraint') && !gt.includes('System Triggers') && !gt.includes('User-defined Datatypes'), gt.slice(0, 300));
    await page.click('#gd-back');
    // a typed path outside the default folder is confirmed in a native question (Cancel writes nothing); a typed existing file is never replaced
    await page.fill('#gd-path', out); await page.click('#gd-next'); await page.click('#gd-next');
    await stub(app, 'showMessageBox', { response: 1 }); await page.click('#gd-finish'); await page.waitForTimeout(400); assert.ok(!fs.existsSync(out), 'Cancel: nothing written'); assert.ok(await page.evaluate(() => document.getElementById('gd').open && !document.getElementById('gd-log')));
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#gd-finish'); await until(page, () => !!document.getElementById('gd-log'));
    assert.ok(/CREATE TABLE "?Customer"?\(/.test(fs.readFileSync(out, 'utf8')), fs.readFileSync(out, 'utf8').slice(0, 400)); assert.strictEqual(await page.textContent('#gd-title'), 'SQL Generation:');
    const log = await page.textContent('#gd-log'); assert.ok(/Generating Tables \.\.\.\n  Customer\n  Customer Order\n  Order/.test(log) && /Ending time:/.test(log) && log.includes("Wrote the script 'typed.sql' to '" + dir + "'."), log);
    assert.deepStrictEqual(await page.locator('#gd menu button:visible').allTextContents(), ['Save to File..', 'Print...', 'Close!']); await page.click('#gd-close'); await until(page, () => !document.getElementById('gd').open);
    fs.writeFileSync(out, 'KEEP'); await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open && !!document.getElementById('gd-path').value); await page.fill('#gd-path', out); await page.click('#gd-next'); await page.click('#gd-next');
    await stub(app, 'showMessageBox', { response: 0 }); await page.click('#gd-finish'); await until(page, () => /already exists/.test(document.getElementById('gd-err').textContent)); assert.strictEqual(fs.readFileSync(out, 'utf8'), 'KEEP', 'the existing file is kept');
    // the folder button: a file chosen in the save dialog is written as chosen
    await gdFinishTo(app, page, picked); assert.ok(/CREATE TABLE "?Customer"?\(/.test(fs.readFileSync(picked, 'utf8')));
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('generate-database: SQL Server warns, and never blocks, about a column its real server refuses (a json_* type): Model checks, the Finish log and its toast show it; the script is written unchanged', async () => {
    const out = path.join(tmp(), 'ms.sql'), WARN = /Customer\.Profile: Microsoft SQL Server 2022 refuses the datatype JSON_OBJECT \(logical type JSON_OBJECT\)\. The script is left as generated; change the column before running it\./;
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    const M = model('sqlserver'); M.e[0].a.push({ id: 'cu_js', n: 'Profile', t: 'JSON_OBJECT' });
    await page.evaluate(x => { load(x, null); }, M);
    await until(page, () => /Model checks/.test(document.getElementById('pn').textContent));
    assert.ok(WARN.test(await page.locator('#pn li.chk-warn').allTextContents().then(l => l.join('\n'))), 'Model checks list it as a warning');
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open && !!document.getElementById('gd-path').value);
    await stub(app, 'showSaveDialog', { canceled: false, filePath: out }); await page.click('#gd-pick'); await until(page, o => document.getElementById('gd-path').value === o, out);
    while (!(await page.locator('#gd-finish').isVisible())) await page.click('#gd-next');
    await page.click('#gd-finish'); await until(page, () => !!document.getElementById('gd-log'));
    const log = await page.textContent('#gd-log'); assert.ok(WARN.test(log) && /\nWarning: Customer\.Profile/.test(log) && !/\nError:/.test(log), log);
    assert.ok(/Generated for sqlserver with 0 error\(s\), 1 warning\(s\)\. First: Customer\.Profile/.test(await toast(page)), await toast(page));
    const sql = fs.readFileSync(out, 'utf8'); assert.ok(/\n    Profile +JSON_OBJECT +NULL/.test(sql) && !/refuses|Msg \d/.test(sql), 'the script is written, unchanged: the type as typed, no warning text in it');
    await page.click('#gd-close'); await app.close();
  });

  test('generate-database: MySQL 8.x TIMESTAMPTZ is DATETIME(6), never "refused", and its lost offset is a visible note (Model checks, the Finish log and its toast); the script is unchanged', async () => {
    const out = path.join(tmp(), 'my.sql'), NOTE = /Customer\.Placed At \(TIMESTAMPTZ\): DATETIME\(6\) does not keep the writer's UTC offset .*time_zone '\+00:00' \(UTC\)\./;
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    const M = { ...model('mysql'), platform: 'mysql', version: 'MySQL 8.x' }; M.e[0].a.push({ id: 'cu_ts', n: 'Placed At', t: 'TIMESTAMPTZ' });
    await page.evaluate(x => { load(x, null); }, M);
    await until(page, () => /Model checks/.test(document.getElementById('pn').textContent));
    assert.ok(NOTE.test(await page.locator('#pn li.chk-info').allTextContents().then(l => l.join('\n'))), 'Model checks list it as a note');
    assert.ok(!/refuses/.test(await page.textContent('#pn')), 'MySQL accepts TIMESTAMPTZ as written: no "refuses" warning (the PR #14 CI failure)');
    assert.strictEqual(await page.locator('#pn li.chk-info').evaluate(e => getComputedStyle(e).color), 'rgb(43, 93, 138)', 'a note has its own colour');
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open && !!document.getElementById('gd-path').value);
    await stub(app, 'showSaveDialog', { canceled: false, filePath: out }); await page.click('#gd-pick'); await until(page, o => document.getElementById('gd-path').value === o, out);
    while (!(await page.locator('#gd-finish').isVisible())) await page.click('#gd-next');
    await page.click('#gd-finish'); await until(page, () => !!document.getElementById('gd-log'));
    const log = await page.textContent('#gd-log'); assert.ok(NOTE.test(log) && /\nNote: Customer\.Placed At/.test(log) && !/\nError:/.test(log), log);
    assert.ok(/Generated for mysql with 0 error\(s\), \d+ warning\(s\), 1 note\(s\)\. First: /.test(await toast(page)), await toast(page));
    const sql = fs.readFileSync(out, 'utf8'); assert.ok(/\n    `?Placed At`? +DATETIME\(6\)/.test(sql) && !/offset|time_zone/.test(sql), 'the script: DATETIME(6), no note text in it\n' + sql);
    await page.click('#gd-close'); await app.close();
  });

  test('generate-database: MySQL DATETIMEOFFSET overrides show a note only for emitted temporal columns', async () => {
    const out = path.join(tmp(), 'my-override.sql');
    const note = /^Customer\.Placed At \(DATETIMEOFFSET\): DATETIME\(6\) does not keep the writer's UTC offset .*time_zone '\+00:00' \(UTC\)\.$/;
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    const M = { ...model('mysql'), platform: 'mysql', version: 'MySQL 8.x' };
    M.e[0].a.push(
      { id: 'cu_ts', n: 'Placed At', t: 'DATETIMEOFFSET', pt: { mysql: 'DATETIME(6)' } },
      { id: 'cu_text', n: 'Offset Text', t: 'DATETIMEOFFSET', pt: { mysql: 'VARCHAR(40)' } },
      { id: 'cu_wall', n: 'Wall Time', t: 'DATETIME', pt: { mysql: 'DATETIME(6)' } },
    );
    M.e.push({ id: 'concept', n: 'Logical Event', lo: true, x: 0, y: 0, a: [{ id: 'concept_ts', n: 'Logical Offset', t: 'DATETIMEOFFSET', pt: { mysql: 'DATETIME(6)' } }] });
    try {
      await page.evaluate(x => { load(x, null); }, M);
      await until(page, () => /Model checks/.test(document.getElementById('pn').textContent));
      const notes = await page.locator('#pn li.chk-info').allTextContents();
      assert.strictEqual(notes.length, 1, 'text storage, zone-less DATETIME and logical-only entities get no offset note');
      assert.match(notes[0], note);
      assert.doesNotMatch(await page.textContent('#pn'), /refuses/);
      await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open && !!document.getElementById('gd-path').value);
      await stub(app, 'showSaveDialog', { canceled: false, filePath: out }); await page.click('#gd-pick'); await until(page, o => document.getElementById('gd-path').value === o, out);
      await page.click('#gd-next'); await page.click('#gd-next');
      await page.click('#gd-finish'); await until(page, () => !!document.getElementById('gd-log'));
      const log = await page.textContent('#gd-log');
      const diagnostic = log.split('\n').filter(line => /^(?:Note|Warning|Error):/.test(line));
      assert.strictEqual(diagnostic.length, 1, log);
      assert.ok(diagnostic[0].startsWith('Note: '), log);
      assert.match(diagnostic[0].slice('Note: '.length), note);
      assert.match(await toast(page), /Generated for mysql with 0 error\(s\), 0 warning\(s\), 1 note\(s\)\. First: Customer\.Placed At/);
      const sql = fs.readFileSync(out, 'utf8');
      assert.match(sql, /^    `?Placed At`? +DATETIME\(6\)/m);
      assert.match(sql, /^    `?Offset Text`? +VARCHAR\(40\)/m);
      assert.match(sql, /^    `?Wall Time`? +DATETIME\(6\)/m);
      assert.doesNotMatch(sql, /Logical Event|Logical Offset|UTC offset|time_zone/);
      await page.click('#gd-close');
    } finally { await app.close(); }
  });

  test('generate-database: the Entity Editor DDL tab shows the table with its foreign keys inside; identity is limited to integer and decimal columns', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('sqlserver'));
    await page.evaluate(() => openEe('co', 'ddl')); await until(page, () => document.getElementById('ee').open);
    const ddlText = await page.textContent('#ee pre.ddl');
    assert.ok(/CONSTRAINT PK2 PRIMARY KEY NONCLUSTERED \(\[Order Identifier\]\),\n    CONSTRAINT RefCustomer1 FOREIGN KEY \(\[Customer Identifier\]\)\n    REFERENCES Customer\(\[Customer Identifier\]\)\n\)/.test(ddlText) && !ddlText.includes('ALTER TABLE'), ddlText);
    await page.click('#ee [data-et=attrs]');
    await page.locator('#ee [data-ae="1"]').click(); await until(page, () => document.getElementById('ae').open);
    assert.strictEqual(await page.isDisabled('#ae [data-ap=ai]'), false, 'INTEGER: identity is allowed');
    await page.check('#ae [data-ap=ai]'); await until(page, () => !!document.querySelector('#ae [data-ap=seed]'));
    await page.fill('#ae [data-ap=seed]', '100'); await page.fill('#ae [data-ap=inc]', '5'); await page.click('#ae-ok');
    await page.locator('#ee [data-ae="2"]').click(); await until(page, () => document.getElementById('ae').open);
    assert.strictEqual(await page.isDisabled('#ae [data-ap=ai]'), true, 'CHAR: identity is disabled'); await page.click('#ae-cancel');
    await page.click('#ee-ok'); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => { const a = M.e[1].a[1]; return [a.ai, a.seed, a.inc]; }), [true, 100, 5]);
    assert.ok(/\[Order Seq\] +int IDENTITY\(100,5\),/.test(await page.evaluate(() => sql(M, 'sqlserver'))), 'SQL Server writes IDENTITY(seed,increment) without NULL');
    assert.ok(/`Order Seq` +INT AUTO_INCREMENT,/.test(await page.evaluate(() => sql(M, 'mysql'))));
    await stub(app, 'showMessageBox', { response: 1 }); await app.close(); // discard the unsaved model
  });

  test('generate-database: the logical type list of the attribute editor has the 66 logical types', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    const opts = await page.evaluate(() => [...document.querySelectorAll('#ltypes option')].map(o => o.value));
    assert.strictEqual(opts.length, 66); assert.ok(opts.includes('LARGE BINARY') && opts.includes('TIMESTAMP') && !opts.includes('BOOLEAN'));
    assert.strictEqual(await page.evaluate(() => mapType('NUMERIC(12,2)', 'oracle')), 'NUMBER(12, 2)');
    await stub(app, 'showMessageBox', { response: 1 }); await app.close(); // discard the unsaved model
  });
};
