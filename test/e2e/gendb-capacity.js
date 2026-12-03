// Generate Database wizard (target page, Quick Launch, per-platform tabs, option lists) and the Capacity Planning dialog (tabs, inputs, widths).
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd } = require('../helpers');

const E = (id, n, attrs) => ({ id, n, x: 0, y: 0, a: attrs.map(([an, t, o], i) => ({ id: id + '_' + i, n: an, t, ...(o || {}) })) });
const model = (target, extra = {}) => ({ v: 2, target, name: 'Shop', r: [], views: [], e: [E('cu', 'Customer', [['Customer Id', 'INTEGER', { pk: true }], ['Customer Name', 'VARCHAR(100)', { nn: true }], ['Email', 'VARCHAR(255)'], ['Balance', 'DECIMAL(12,2)'], ['Joined', target === 'oracle' ? 'TIMESTAMP' : 'TIME']]), E('so', 'Sales Order', [['Order Id', 'INTEGER', { pk: true }]])], ...extra });
const open = async (page, target, extra) => { await page.evaluate(x => { load(x, null); }, model(target, extra)); await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); };
const tabs = page => page.locator('#gd-body [data-gtab]').allTextContents();
const disabled = (page, label) => page.locator(`#gd-body label.chk.off:has-text("${label}")`).evaluateAll(l => l.map(x => [x.querySelector('input').disabled, !!x.title]));

module.exports = test => {
  test('gendb-capacity: page 1 greys the connection and Git targets with a reason; Quick Launch saves, applies, renames and deletes settings', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(() => localStorage.removeItem('archos.gdq.v1'));
    await open(page, 'oracle');
    assert.deepStrictEqual(await page.locator('#gd-body input[name=gd-target]').evaluateAll(r => r.map(x => [x.checked, x.disabled])), [[true, false], [false, false], [false, true], [false, false]], 'the Git target is selectable');
    assert.deepStrictEqual(await page.locator('#gd-body label.chk.off').evaluateAll(l => l.map(x => !!x.title)), [true], 'the database connection says why it is grey');
    assert.deepStrictEqual(await page.locator('#gd-body button:has-text("Connect")').evaluateAll(b => b.map(x => [x.disabled, !!x.title])), [[true, true], [true, false]], 'Connect is live once Git is chosen');
    // Generate a Script File to Git > Connect ... opens Git Integration; Test and Clone / Update stay grey, and Next waits for a script file
    await page.check('#gd-body input[data-gm="2"]'); assert.ok(await page.isDisabled('#gd-next'), 'a Git target has nowhere to write yet'); assert.ok(await page.isDisabled('#gd-path'));
    await page.click('#gd-git'); await until(page, () => document.getElementById('gdgit').open);
    assert.strictEqual(await page.locator('#gdgit h3').textContent(), 'Git Integration');
    assert.deepStrictEqual(await page.locator('#gdgit label').evaluateAll(l => l.map(x => x.firstChild.textContent.trim() || x.textContent.trim())), ['Server URL', 'User Name', 'Password / Personal Access Token', 'Location', 'Enable warning before discarding uncommitted changes']);
    assert.strictEqual(await page.getAttribute('#gdgit [data-gg=token]', 'type'), 'password');
    assert.deepStrictEqual(await page.locator('#gdgit menu button').evaluateAll(b => b.map(x => [x.textContent, x.disabled])), [['Test', true], ['Clone / Update', true], ['Cancel', false], ['Help', false]]);
    await page.click('#gdgit-cancel'); await page.check('#gd-body input[data-gm="0"]'); assert.ok(await page.isEnabled('#gd-next'), 'a script file target goes on');
    // Quick Launch: unticked, the settings are kept inside the diagram (a combo of names); Settings Only is the default
    assert.strictEqual(await page.isChecked('#gd-body [data-ql=use]'), false, 'the file-based box starts unticked'); assert.deepStrictEqual(await page.locator('#gd-body [data-ql=sel] option').allTextContents(), ['None']); assert.ok(await page.isDisabled('#gd-body [data-ql=go]'), 'Go! waits for a setting');
    assert.strictEqual(await page.isChecked('#gd-body [data-ql=mode][value="0"]'), true, 'Settings Only is the default');
    // make a setting: quote names, leave Sales Order out, then save it on the Summary
    await page.click('#gd-next'); await page.click('#gd-body [data-gtab=general]'); await page.check('#gd-body [data-gk=quote]');
    await page.click('#gd-body [data-gtab=tables]'); await page.uncheck('#gd-body [data-gt=so]'); await page.click('#gd-next');
    const h0 = await page.evaluate(() => hi); await page.click('#gd-body [data-ql=save]'); await until(page, () => document.getElementById('qln').open);
    assert.strictEqual(await page.textContent('#qln-title'), 'Quick Launch Setting'); assert.strictEqual(await page.textContent('#qln-text'), 'Name for these Quick Launch settings:');
    await page.fill('#qln-name', '<img src=x onerror=alert(1)>'); await page.click('#qln-ok'); assert.ok(/letters, digits/.test(await page.textContent('#qln-err')), 'a markup name is refused'); assert.ok(await page.evaluate(() => document.getElementById('qln').open), 'the dialog stays');
    await page.fill('#qln-name', 'ddl1'); await page.click('#qln-ok'); await until(page, () => !document.getElementById('qln').open);
    assert.deepStrictEqual(await page.evaluate(() => M.ql), { gendb: [{ n: 'DDL1', s: { o: { quote: true }, multi: false }, o: { t: ['Customer'], u: [], r: [] } }] }, 'kept in the diagram, upper-cased (DDL1), with the ticked tables');
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'the model is changed (it is saved with the model), no file was written'); assert.deepStrictEqual(await page.locator('#gd-body [data-ql=sel] option').allTextContents(), ['None', 'DDL1']);
    await page.click('#gd-cancel');
    // Settings Only: the saved options, every table ticked as at the start; Use Settings stays on page 1
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open);
    assert.deepStrictEqual(await page.locator('#gd-body [data-ql=sel] option').allTextContents(), ['None', 'DDL1']);
    await page.selectOption('#gd-body [data-ql=sel]', 'DDL1'); await page.click('#gd-body [data-ql=use-btn]');
    assert.ok((await page.textContent('#gd-body')).includes('Target database'), 'Use Settings stays on the page');
    await page.click('#gd-next'); await page.click('#gd-body [data-gtab=general]'); assert.strictEqual(await page.isChecked('#gd-body [data-gk=quote]'), true);
    await page.click('#gd-body [data-gtab=tables]'); assert.deepStrictEqual(await page.locator('#gd-body [data-gt]').evaluateAll(c => c.map(x => x.checked)), [true, true]);
    await page.click('#gd-back');
    // Settings and Objects + Go!: also the saved tables, and straight to the Summary
    await page.check('#gd-body [data-ql=mode][value="1"]'); await page.click('#gd-body [data-ql=go]');
    assert.ok((await page.textContent('#gd-body')).includes('1 of 2 tables'), await page.textContent('#gd-body'));
    // rename, then delete
    await page.click('#gd-body [data-ql=rename]'); await until(page, () => document.getElementById('qln').open); await page.fill('#qln-name', 'Quoted'); await page.click('#qln-ok'); await until(page, () => !document.getElementById('qln').open);
    assert.deepStrictEqual(await page.evaluate(() => M.ql.gendb.map(q => q.n)), ['QUOTED']);
    await page.click('#gd-body [data-ql=delete]'); assert.strictEqual(await page.evaluate(() => M.ql), undefined, 'the last one takes the key away');
    // ticked: a FILE (.ddo, our JSON). The combo, Rename and Delete go; Save As asks for a file and writes no setting into the model
    await page.check('#gd-body [data-ql=use]'); assert.strictEqual(await page.locator('#gd-body [data-ql=sel], #gd-body [data-ql=rename], #gd-body [data-ql=delete]').count(), 0, 'no combo, Rename or Delete in the file mode');
    const f = path.join(tmp(), 'my.ddo'), h1 = await page.evaluate(() => hi); await stub(app, 'showSaveDialog', { canceled: false, filePath: f }); await page.click('#gd-body [data-ql=save]'); await until(page, () => /Saved the Quick Launch file my\.ddo/.test(document.getElementById('toast').textContent));
    const file = JSON.parse(fs.readFileSync(f, 'utf8')); assert.deepStrictEqual([file.format, file.version, file.wizard, file.settings.o, file.objects.t], ['archos-datalabs-quick-launch', 1, 'gendb', { quote: true }, ['Customer']], 'our own JSON'); assert.ok(!('ql' in await page.evaluate(() => M)), 'nothing in the model'); assert.strictEqual(await page.evaluate(() => hi), h1);
    await page.click('#gd-cancel');
    await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.check('#gd-body [data-ql=use]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#gd-body [data-ql=load]');
    await until(page, () => document.querySelector('#gd-body [data-ql=path]').value.endsWith('my.ddo')); await page.check('#gd-body [data-ql=mode][value="1"]'); await page.click('#gd-body [data-ql=go]'); assert.ok((await page.textContent('#gd-body')).includes('1 of 2 tables'), 'Go! applies the file and jumps to the Summary');
    await page.click('#gd-cancel'); // a file for another wizard, a hostile one and a secret
    for (const [text, re] of [['{"format":"archos-datalabs-quick-launch","version":1,"wizard":"naming","settings":{}}', /another wizard/], ['not json', /not valid JSON/], ['{"format":"archos-datalabs-quick-launch","version":1,"wizard":"gendb","settings":{"__proto__":{}}}', /field name/]]) {
      const g = path.join(tmp(), 'bad.ddo'); fs.writeFileSync(g, text); await cmd(page, 'genDb'); await until(page, () => document.getElementById('gd').open); await page.check('#gd-body [data-ql=use]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [g] }); await page.click('#gd-body [data-ql=load]');
      await until(page, () => document.getElementById('gd-err').textContent.length > 0); assert.ok(re.test(await page.textContent('#gd-err')), await page.textContent('#gd-err')); assert.ok(await page.isDisabled('#gd-body [data-ql=go]'), 'Go! stays off'); await page.click('#gd-cancel');
    }
    await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('gendb-capacity: the wizard has the tabs of each platform and every listed option; one the script cannot honour is disabled with a reason', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    const expect = { postgres: ['Tables', 'Indexes', 'Model', 'General Options'], oracle: ['Tables', 'Indexes', 'Users', 'Roles', 'Model', 'General Options'], sqlserver: ['Tables', 'Indexes', 'Users', 'Roles', 'Schemas', 'Model', 'General Options'], db2: ['Tables', 'Indexes', 'Users', 'Schemas', 'Model', 'General Options'], databricks: ['Tables', 'Indexes', 'Schemas', 'Model', 'General Options'] };
    for (const [d, want] of Object.entries(expect)) { await open(page, d); await page.click('#gd-next'); assert.deepStrictEqual(await tabs(page), want, d); await page.click('#gd-cancel'); }
    await open(page, 'postgres'); await page.click('#gd-next');
    assert.deepStrictEqual(await disabled(page, 'Generate Unique Index'), [], 'the PostgreSQL list has no Generate Unique Index');
    assert.strictEqual(await page.locator('#gd-body label:has-text("Generate object permission")').count(), 0, 'nor Generate object permission');
    await page.click('#gd-body [data-gtab=indexes]'); assert.deepStrictEqual(await page.locator('#gd-body h4, #gd-body legend, #gd-body .gd-h').allTextContents().then(a => a.filter(t => /Physical Indexes/.test(t))), [], 'nor the Generate Physical Indexes group'); await page.click('#gd-body [data-gtab=tables]');
    assert.deepStrictEqual(await disabled(page, 'Table Space'), [[true, true]]);
    assert.strictEqual(await page.locator('#gd-body label.chk.off:has-text("Index Tablespace")').count(), 0, 'the Db2 storage options are Db2 only');
    await page.click('#gd-body [data-gtab=model]'); assert.deepStrictEqual(await disabled(page, 'SQL'), [[true, true], [true, true]], 'Pre-SQL, Post-SQL');
    await page.click('#gd-body [data-gtab=general]');
    assert.deepStrictEqual([await disabled(page, 'System Triggers'), await disabled(page, 'User-defined Datatypes'), await disabled(page, 'UserDatatype DROP')], [[], [], []], 'PostgreSQL lists only Default Table Stored Procedures and the check constraint under Other Object Types'); assert.deepStrictEqual(await disabled(page, 'Default Table Stored Procedures'), [[true, true]]);
    assert.ok(await page.locator('#gd-body [data-gk=fkDng]').isEnabled(), 'Generate FKs for "Do Not Generate" Tables is a live option');
    // it works: the FK to a Do Not Generate table is written when ticked
    await page.click('#gd-cancel');
    await page.evaluate(x => { load(x, null); const M2 = M; }, { ...model('postgres'), e: [E('cu', 'Customer', [['Cid', 'INTEGER', { pk: true }]]), E('so', 'Sales Order', [['Oid', 'INTEGER', { pk: true }]])] });
    await page.evaluate(() => { const m = M; addRel(m, 'cu', 'so', {}); m.e[0].dng = true; });
    const off = await page.evaluate(() => sql(M, 'postgres', { ...genOf({}, 'postgres') })), on = await page.evaluate(() => sql(M, 'postgres', { fkDng: true }));
    assert.ok(!/FOREIGN KEY/.test(off) && /FOREIGN KEY/.test(on), 'fkDng changes the script');
    await open(page, 'oracle'); await page.click('#gd-next');
    assert.deepStrictEqual(await disabled(page, 'Generate Unique Index'), [[true, true], [true, true]], 'the other databases were not compared: their list is unchanged'); assert.strictEqual(await page.locator('#gd-body label:has-text("Generate object permission")').count(), 1); await page.click('#gd-cancel');
    await open(page, 'db2'); await page.click('#gd-next');
    assert.deepStrictEqual((await page.locator('#gd-body label.chk.off').allTextContents()).map(s => s.trim()).filter(s => /space|Log|Logged|Distribution|Dimensions|Partitions/.test(s)), ['Tablespace', 'Index Tablespace', 'Long Tablespace', 'Log Data Changes', 'Not Logged Initially', 'Table Distribution', 'Dimensions', 'Table Partitions']);
    await page.click('#gd-body [data-gtab=indexes]'); assert.deepStrictEqual((await page.locator('#gd-body label.chk.off').allTextContents()).map(s => s.trim()), ['PctFree', 'MinPctUsed', 'Include', 'Reverse Scans']);
    await page.click('#gd-body [data-gtab=users]'); assert.ok(await page.locator('#gd-body label.chk.off:has-text("CREATE Statements")').count() === 1 && await page.locator('#gd-body label.chk.off:has-text("system permissions")').count() === 1);
    await page.click('#gd-cancel'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('gendb-capacity: the Size Estimate dialog has its three tabs, edits the table inputs, and shows the expected widths', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000);
    await page.evaluate(x => { load(x, null); }, model('oracle')); await page.selectOption('#viewmode', 'physical');
    await cmd(page, 'capacity'); await until(page, () => document.getElementById('cp').open);
    assert.deepStrictEqual(await page.locator('#cp-body [data-cptab]').allTextContents(), ['Sizing Options', 'Growth Analysis', 'Growth Parameters']);
    const widths = () => page.locator('#cp-body table').first().evaluate(t => [...t.rows].slice(1).map(r => [r.cells[1].textContent, r.cells[3].textContent]));
    assert.deepStrictEqual(await widths(), [['NUMBER(38, 0)', '20'], ['VARCHAR2(100)', '100'], ['VARCHAR2(255)', '255'], ['NUMBER(12, 2)', '7'], ['TIMESTAMP(6)', '7']]);
    assert.ok((await page.innerText('#cp-body')).includes('Average Row Size: 389.000000'));
    assert.ok(await page.isDisabled('#cp-body [data-cpf=grow]') && await page.isDisabled('#cp-body [data-cpf=max]'), 'Static: the growth inputs are greyed');
    // the inputs write the table's own capacity (the Table Editor tab shows the same)
    await page.fill('#cp-body [data-cpf=rows]', '1000'); await page.dispatchEvent('#cp-body [data-cpf=rows]', 'change');
    await page.check('#cp-body [data-cpf=dyn][value="1"]'); await page.fill('#cp-body [data-cpf=grow]', '100'); await page.dispatchEvent('#cp-body [data-cpf=grow]', 'change');
    await page.selectOption('#cp-body [data-cpf=unit]', 'rows'); await page.selectOption('#cp-body [data-cpf=per]', 'week'); await page.fill('#cp-body [data-cpf=max]', '9000'); await page.dispatchEvent('#cp-body [data-cpf=max]', 'change');
    await page.fill('#cp-body [data-cpf="aw:cu_2"]', '12'); await page.dispatchEvent('#cp-body [data-cpf="aw:cu_2"]', 'change');
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].cap, M.e[0].a[2].cap]), [{ rows: 1000, dyn: true, grow: 100, unit: 'rows', per: 'week', max: 9000 }, { aw: 12 }]);
    await page.fill('#cp-body [data-cpf=rows]', '-5'); await page.dispatchEvent('#cp-body [data-cpf=rows]', 'change');
    assert.strictEqual(await page.evaluate(() => M.e[0].cap.rows), 1000, 'a negative count is refused');
    await page.fill('#cp-body [data-cpf=rows]', ''); await page.dispatchEvent('#cp-body [data-cpf=rows]', 'change'); assert.strictEqual(await page.evaluate(() => M.e[0].cap.rows), undefined, 'blank clears it');
    await page.click('#cp-body [data-cptab=growth]');
    assert.deepStrictEqual(await page.locator('#cp-body th').allTextContents(), ['Object Name', 'Type', 'Location', 'Initial Size', 'Projected Size', 'Maximum Size', 'Total']);
    await page.uncheck('#cp-body [data-cps=maximum]'); assert.deepStrictEqual(await page.locator('#cp-body th').allTextContents(), ['Object Name', 'Type', 'Location', 'Initial Size', 'Projected Size', 'Total']);
    await page.click('#cp-body [data-cptab=params]');
    assert.deepStrictEqual(await page.locator('#cp-body input').evaluateAll(i => i.map(x => [x.value, x.disabled, !!x.title])), [['0', true, true], ['1.000000', true, true], ['0', true, true], ['1.000000', true, true], ['2048', true, true]]);
    await page.click('#cp-close'); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
