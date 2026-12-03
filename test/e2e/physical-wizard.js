// Browser tests: the Generate Physical Model wizard (physical-wizard.js, physical-generate.js), the physical model's tree menu and Change Database Platform, and LOGICAL-vs-PHYSICAL Compare and Merge.
// Unbuilt parts (Dimensional, ...) are checked to be disabled.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, tmp, until, cmd, stub, platform } = require('../helpers');

const E = (id, n, x, y, cols = []) => ({ id, n, x, y, a: [{ id: id + '_k', n: n + ' Id', t: 'CHAR(10)', pk: true }, ...cols.map(c => ({ id: id + '_' + c.replace(/\W/g, ''), n: c, t: 'CHAR(10)', pk: false }))] });
const MODEL = () => ({ v: 2, target: 'postgres', views: [], r: [], e: [E('cu', 'Customer', 40, 40, ['Email']), E('or', 'Customer Order', 300, 40, ['Order.Total']), E('pr', 'Product', 40, 220), E('li', 'Order Line', 300, 220)] });
const setup = page => page.evaluate(m => { load(m, null, true); addRel(M, 'cu', 'or'); addRel(M, 'or', 'li', { ident: true }); addRel(M, 'pr', 'li', { ident: true }); commit(); }, MODEL());
const answer = (app, yes) => app.evaluate(({ dialog }, y) => { globalThis.__asked = []; dialog.showMessageBox = async (w, o) => { globalThis.__asked.push(o.message); return { response: y ? 0 : 1 }; }; }, yes);
const asked = app => app.evaluate(() => globalThis.__asked);
const open = async page => { await cmd(page, 'generatePhysical'); await until(page, () => document.getElementById('pw').open); };
const next = page => page.click('#pw-next');
const body = page => page.textContent('#pw-body');
const rightClick = async (page, sel) => { await page.click(sel, { button: 'right' }); await page.waitForSelector('.menu'); };
const menu = page => page.evaluate(() => [...document.querySelectorAll('.menu .mi')].map(x => [x.querySelector('.ml').textContent, x.classList.contains('off')]));
const finish = async (page, app, yes = true) => { await answer(app, yes); await page.click('#pw-finish'); await new Promise(r => setTimeout(r, 400)); };
const level = page => page.evaluate(() => VIEW);

module.exports = test => {
  test('pwz1: Generate Physical Model is on the Model tab, the Main Model menu and the Physical Models dialog; the pages and their defaults', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page);
    await rightClick(page, '#explorer .ex-row.area[data-dgsel=""]'); assert.ok((await menu(page)).some(([l, off]) => l === 'Generate Physical Model…' && !off), 'the Main Model row offers it'); await page.keyboard.press('Escape');
    await rightClick(page, '#explorer .ex-root'); assert.ok((await menu(page)).some(([l, off]) => l === 'Generate Physical Model…' && !off), 'the model row offers it'); await page.keyboard.press('Escape');
    await page.evaluate(() => CMDS.physicalModels()); await until(page, () => document.getElementById('pm').open); assert.ok(await page.isEnabled('#pm-gen'), 'the Physical Models dialog has it'); await page.click('#pm-gen');
    await until(page, () => document.getElementById('pw').open && !document.getElementById('pm').open);
    // page 1
    assert.strictEqual(await page.inputValue('#pw-name'), '', 'the name starts blank'); assert.strictEqual(await page.inputValue('#pw-platform'), 'snowflake\tSnowflake', 'the platform combo starts on Snowflake');
    assert.ok((await body(page)).includes('Create a physical model from the logical model.') && (await body(page)).includes('Select Settings File'), 'the greeting and Quick Launch group label'); assert.strictEqual(await page.textContent('#pw-title'), 'Generate Physical Model - Page 1 of 5');
    const radios = await page.locator('#pw-body input[type=radio]').evaluateAll(r => r.map(x => [x.parentElement.textContent.trim(), x.checked, x.disabled]));
    assert.deepStrictEqual(radios.slice(0, 4), [['Relational', true, false], ['Dimensional', false, true], ['Do not validate', false, false], ['Validate after generating Physical Model', true, false]]);
    assert.ok(/not built/.test(await page.getAttribute('#pw-body label.off', 'title')), 'Dimensional says why it is off');
    assert.ok((await body(page)).includes('Use File-Based Quick Launch Settings') && (await body(page)).includes('Settings and Objects'), 'Quick Launch');
    assert.strictEqual(await page.locator('#pw-finish').isEnabled(), true, 'Finish is enabled on every page'); assert.strictEqual(await page.locator('#pw-back').isDisabled(), true);
    // stage 5 (platforms and versions): the combo lists the families and a second one the versions of the chosen family (test/e2e/platforms.js has the rest)
    { const t = await page.locator('#pw-platform option').allTextContents(); for (const n of ['Amazon Redshift', 'Databricks', 'Oracle 19c', 'Oracle 26ai', 'PostgreSQL 13.x-16.x', 'Snowflake', 'MongoDB 4.x', 'JSON Instance', 'SQLite']) assert.ok(t.includes(n), n + ' is in the one versioned combo'); assert.strictEqual(await page.locator('#pw-version').count(), 0, 'no second combo'); }
    // Snowflake has no table storage: Next from page 3 goes to page 5 of 5, Back returns to page 3
    await next(page); await next(page); await next(page); assert.strictEqual(await page.textContent('#pw-title'), 'Generate Physical Model - Page 5 of 5'); await page.click('#pw-back'); assert.strictEqual(await page.textContent('#pw-title'), 'Generate Physical Model - Page 3 of 5');
    for (let i = 0; i < 2; i++) await page.click('#pw-back');
    await platform(page, 'postgres'); await next(page);
    // page 2
    assert.deepStrictEqual(await page.locator('#pw-body [role=tab]').evaluateAll(r => r.map(x => [x.textContent, x.disabled])), [['Entity Group', true], ['Tables', false], ['Views', false], ['Users', true], ['Roles', true]]);
    assert.deepStrictEqual(await page.locator('#pw-body input[data-po]').evaluateAll(r => r.map(x => [x.parentElement.textContent.trim(), x.checked])), [['Customer', true], ['Customer Order', true], ['Product', true], ['Order Line', true]], 'every entity ticked');
    let b = await body(page); for (const l of ['PK Index Options', 'Clustered', 'Generate Physical Indexes for', 'Alternate Keys', 'Inversion Entries', 'Foreign Keys', 'Delete Attributes', 'Make Native', 'Create All as Tables', 'Create as Tables with Exceptions', 'Identifying Relationship', 'Inheritance Relationship', 'Select All', 'Unselect All']) assert.ok(b.includes(l), l);
    assert.deepStrictEqual(await page.locator('#pw-body [data-pk=akIdx], #pw-body [data-pk=ieIdx], #pw-body [data-pk=fkIdx]').evaluateAll(r => r.map(x => x.checked)), [false, false, false], 'no index option ticked');
    assert.strictEqual(await page.locator('[data-pk=pkClustered]').isDisabled(), true, 'Clustered is off unless the platform is SQL Server'); assert.strictEqual(await page.inputValue('input[data-pk=extFk][value=delete]').catch(() => 'x'), 'delete');
    assert.strictEqual(await page.isChecked('input[data-pk=extFk][value=delete]'), true); assert.strictEqual(await page.isChecked('input[data-pk=subtypes][value=identifying]'), true);
    await page.click('#pw-body [data-pt="2"]'); assert.ok((await body(page)).includes('no views'), 'the Views tab lists the logical views (none here)'); await page.click('#pw-body [data-pt="1"]'); await next(page);
    // page 3
    b = await body(page); for (const l of ['Naming Standards', '[none]', 'Select External ...', 'Prefix for all names', 'Suffix for all names', 'Retain current owner names', 'Apply new owner name globally', 'Do not include owner']) assert.ok(b.includes(l), l);
    assert.deepStrictEqual(await page.locator('#pw-body [role=tab]').evaluateAll(r => r.map(x => [x.textContent, x.disabled])), [['Tables', false], ['Views', false], ['Indexes', true], ['General Options', false]]);
    assert.strictEqual(await page.isChecked('input[data-pk=owner][value=retain]'), true); await page.click('#pw-body [data-p3="3"]'); b = await body(page);
    for (const l of ['Preserve spaces', 'Remove spaces', 'Replace with underscores _', 'Preserve case', 'Convert to lower case', 'Convert to upper case', 'Preserve invalid character']) assert.ok(b.includes(l), l);
    assert.deepStrictEqual(await page.locator('#pw-body input[type=radio]:checked').evaluateAll(r => r.map(x => x.value)), ['preserve', 'preserve', 'preserve']); await next(page);
    // page 4 and 5
    assert.ok((await body(page)).includes('Default storage for all tables and indexes.') && (await body(page)).includes('Table Space')); assert.deepStrictEqual(await page.locator('#pw-body [role=tab]').allTextContents(), ['Tables', 'Indexes']);
    await next(page); b = await body(page); for (const l of ['non-specific (many-to-many) relationships', 'Bring these into the physical model:', 'Create associative entity', 'Create tables without relationship', 'Include Submodels', 'Include Text Blocks', 'Include Drawing Shapes', 'Datatype mapping for the physical model:', 'PostgreSQL 13.x-16.x (system)', 'Save As ...', 'Rename', 'Delete']) assert.ok(b.includes(l), l);
    assert.strictEqual(await page.locator('#pw-next').isDisabled(), true, 'Next is off on the last page'); assert.deepStrictEqual(await page.locator('[data-pk=submodels], [data-pk=textBlocks], [data-pk=shapes]').evaluateAll(r => r.map(x => x.checked)), [false, false, false]);
    assert.strictEqual(await page.isChecked('input[data-pk=nm][value=associative]'), true);
    await page.click('#pw-cancel'); await until(page, () => !document.getElementById('pw').open); assert.strictEqual(await page.evaluate(() => (M.physical || []).length), 0, 'Cancel changes nothing');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pwz2: Finish asks, makes an independent physical model active in ONE undo step; Cancel on the question or a blank name changes nothing; a hostile name is shown as text', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); const sql0 = await page.evaluate(() => sql(M, 'postgres')), h0 = await page.evaluate(() => hi);
    await open(page); await platform(page, 'postgres'); await page.click('#pw-finish'); await new Promise(r => setTimeout(r, 200));
    assert.ok(/Name the physical model/.test(await page.textContent('#pw-err')), 'a blank name is refused: ' + await page.textContent('#pw-err')); assert.strictEqual(await page.evaluate(() => (M.physical || []).length), 0);
    const hostile = '<img src=x onerror=window.__x=1>';
    await page.fill('#pw-name', hostile); await finish(page, app, false); assert.strictEqual(await page.evaluate(() => (M.physical || []).length), 0, 'No on the question changes nothing'); assert.ok(await page.evaluate(() => document.getElementById('pw').open));
    assert.match((await asked(app))[0], /independent of the logical model/); assert.match((await asked(app))[0], /Undo/);
    await finish(page, app, true); await until(page, () => !document.getElementById('pw').open);
    assert.strictEqual(await level(page), 'physical', 'the physical model is shown'); assert.ok(await page.evaluate(() => isOwned(M)), 'and it is independent from the start');
    assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step'); assert.strictEqual(await page.evaluate(() => sql(M, 'postgres')), sql0, 'the default result writes the derived script');
    assert.deepStrictEqual(await page.evaluate(() => (rootOf(M).physical || []).map(p => [p.n, !!p.owned])), [['Physical model', false], [hostile, true]], 'the file\'s first model is recorded, the new one is independent');
    assert.strictEqual(await page.evaluate(() => rootOf(M).pm === rootOf(M).physical[1].id), true, 'and active');
    assert.ok(await page.locator('#pmodel option', { hasText: hostile }).count() === 1 && (await page.locator('#pmodel option').allTextContents()).includes(hostile), 'the chooser shows the name as text');
    assert.strictEqual(await page.evaluate(() => window.__x), undefined, 'the name did not become markup'); assert.ok(/Validation|checks/i.test(await page.evaluate(() => document.getElementById('pn').textContent)), 'Validate after generating shows the model checks');
    await page.evaluate(() => CMDS.physicalModels()); await until(page, () => document.getElementById('pm').open); assert.ok((await page.textContent('#pm-list')).includes(hostile)); assert.strictEqual(await page.evaluate(() => window.__x), undefined); assert.strictEqual(await page.locator('#pm-list img').count(), 0); await page.click('#pm-close');
    await cmd(page, 'undo'); await until(page, () => !(rootOf(M).physical || []).length); assert.strictEqual(await page.evaluate(() => sql(M, 'postgres')), sql0, 'undo takes it away entirely');
    await cmd(page, 'redo'); await until(page, () => (rootOf(M).physical || []).length === 2); assert.ok(await page.evaluate(() => isOwned(M)), 'redo brings it back');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pwz3: the choices reach the model: unticked entity, Make Native, naming conventions, owner, table space, index options', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await open(page); await page.fill('#pw-name', 'ORA'); await platform(page, 'oracle'); await page.check('input[data-pk=validate][value=false]'); await next(page);
    await page.uncheck('#pw-body input[data-po][value=pr]'); await page.check('[data-pk=akIdx]'); await page.check('[data-pk=fkIdx]'); assert.strictEqual(await page.locator('input[data-pk=subtypes]').count(), 0, 'the subtype question is PostgreSQL only (Oracle has none)');
    await next(page); await page.fill('input[data-pk=prefix]', 'T_'); await page.fill('input[data-pk=suffix]', '_X'); await page.check('input[data-pk=owner][value=apply]'); await page.fill('input[data-pk=ownerName]', 'APP');
    await page.click('#pw-body [data-p3="3"]'); await page.check('input[data-pk=spaces][value=underscore]'); await page.check('input[data-pk=case][value=upper]'); await page.check('input[data-pk=invalid][value=underscore]');
    await next(page); await page.fill('input[data-pk=tableSpace]', 'USERS_TS'); await page.click('#pw-body [data-p4="1"]'); assert.strictEqual(await page.locator('#pw-body fieldset input').isDisabled(), true, 'index storage is not available yet'); await page.click('#pw-body [data-p4="0"]'); assert.strictEqual(await page.inputValue('input[data-pk=tableSpace]'), 'USERS_TS', 'the page remembers');
    await finish(page, app, true); await until(page, () => !document.getElementById('pw').open);
    const r = await page.evaluate(() => { const R = rootOf(M), p = R.physical.find(x => x.id === R.pm), Y = activeView(M); return { gen: p.gen, tables: Y.e.map(e => [tname(e), e.sc, e.st && e.st.ts]), cols: Y.e.find(e => e.n === 'Customer Order').a.map(a => cname(a)), fks: Y.r.map(x => x.cname), logical: R.e.map(e => e.n), target: R.target }; });
    assert.deepStrictEqual(r.gen, { akIdx: true, fkIdx: true }); assert.strictEqual(r.target, 'oracle');
    assert.ok(r.tables.length === 3 && r.tables.every(([n, sc, ts]) => /^T_.*_X$/.test(n) && sc === 'APP' && ts === 'USERS_TS') && r.tables.some(([n]) => n === 'T_CUSTOMER_ORDER_X'), JSON.stringify(r.tables));
    assert.ok(r.cols.includes('ORDER_TOTAL'), r.cols.join()); assert.ok(r.fks.every(n => /^Ref/.test(n)), r.fks.join()); assert.deepStrictEqual(r.logical, ['Customer', 'Customer Order', 'Product', 'Order Line'], 'the logical model is unchanged');
    const sqlText = await page.evaluate(() => sql(M, 'oracle')); assert.ok(/CREATE TABLE APP\.T_CUSTOMER_ORDER_X|CREATE TABLE "APP"\.T_CUSTOMER_ORDER_X|TABLESPACE USERS_TS/i.test(sqlText), sqlText.slice(0, 300));
    assert.ok(!(await page.evaluate(() => (document.getElementById('toast').textContent || '').includes('Not applied'))), 'no refusal');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pwz4: bad input is refused on Finish with the reason and nothing changes; Quick Launch keeps settings', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await open(page); await page.fill('#pw-name', 'Q'); await platform(page, 'postgres'); await next(page); await next(page); await next(page);
    await page.fill('input[data-pk=tableSpace]', "x'; DROP TABLE y; --"); await finish(page, app, true); assert.ok(/Table Space/.test(await page.textContent('#pw-err')), await page.textContent('#pw-err')); assert.strictEqual(await page.evaluate(() => (M.physical || []).length), 0);
    await page.fill('input[data-pk=tableSpace]', 'ts1'); await next(page); await page.check('[data-pk=textBlocks]'); await page.click('button[data-ql=save]'); await until(page, () => document.getElementById('qln').open); await page.fill('#qln-name', 'my settings'); await page.click('#qln-ok'); await until(page, () => !document.getElementById('qln').open);
    assert.ok((await page.textContent('#pw-body')).includes('MY SETTINGS'), 'saved in the diagram, upper-cased'); assert.deepStrictEqual(await page.evaluate(() => M.ql.physical.map(q => q.n)), ['MY SETTINGS']); await page.click('#pw-cancel');
    await open(page); await page.selectOption('select[data-ql=sel]', 'MY SETTINGS'); await page.click('button[data-ql=use-btn]'); await next(page); await next(page); await next(page); await next(page);
    assert.strictEqual(await page.isChecked('[data-pk=textBlocks]'), true, 'Use Settings restored the page 5 options'); await page.click('#pw-back'); assert.strictEqual(await page.inputValue('input[data-pk=tableSpace]'), 'ts1');
    await page.evaluate(() => { M.ql.physical.push({ n: 'BAD', s: { tableSpace: 'x y', platform: 'nope' }, o: {} }); }); await page.click('#pw-cancel'); await open(page); await page.selectOption('select[data-ql=sel]', 'BAD'); await page.click('button[data-ql=use-btn]');
    assert.ok(/do not fit/.test(await page.textContent('#pw-err')), 'a stale or hostile saved setting is refused: ' + await page.textContent('#pw-err'));
    const f = path.join(tmp(), 'g.gpo'); await page.click('#pw-cancel'); await open(page); await page.check('input[data-ql=use]'); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); fs.writeFileSync(f, JSON.stringify({ format: 'archos-datalabs-quick-launch', version: 1, wizard: 'physical', settings: { tableSpace: 'x y', password: 'leak' } })); await page.click('button[data-ql=load]');
    await until(page, () => document.querySelector('[data-ql=path]').value.endsWith('g.gpo')); await page.click('button[data-ql=go]'); assert.ok(/do not fit/.test(await page.textContent('#pw-err')), 'the same refusal for a file');
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pwz5: the physical model\'s tree menu: Rename, Delete Model, Validate, Add New, Change Database Platform', async () => {
    const { app, page } = await launch(tmp()); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await setup(page); await open(page); await page.fill('#pw-name', 'PG2'); await platform(page, 'postgres'); await finish(page, app, true); await until(page, () => !document.getElementById('pw').open);
    await page.evaluate(() => { const e = rootOf(M).physical.find(p => p.owned); e.owned.entities[0].st = { ts: 'keep_me' }; });
    await rightClick(page, '#explorer .ex-root'); const labels = (await menu(page)).map(x => x[0]);
    for (const l of ['Rename Physical Model…', 'Delete Model', 'Validate Physical Model…', 'Add New Physical Model…', 'Compare and Merge Utility…', 'Apply Naming Convention…', 'XML Schema Generation…', 'Change Database Platform…', 'Build Database Script…', 'Size Estimate…', 'Create Submodel…', 'Model Options…', 'Generate Reports…', 'Print Model…', 'Collapse']) assert.ok(labels.includes(l), l + ' in ' + labels);
    assert.ok(!labels.includes('Generate Physical Model…'), 'the physical model\'s own menu does not');
    await page.click('.menu .mi:has-text("Rename Physical Model")'); await until(page, () => document.getElementById('pm').open); assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'pm-n', 'Rename goes to the name'); await page.fill('#pm-n', 'Renamed'); await page.press('#pm-n', 'Tab');
    await until(page, () => (rootOf(M).physical || []).some(p => p.n === 'Renamed')); await page.click('#pm-close');
    // Change Database Platform: the dialog, then the question; an independent model throws away its storage values
    await rightClick(page, '#explorer .ex-root'); await page.click('.menu .mi:has-text("Change Database Platform")'); await until(page, () => document.getElementById('pwp').open);
    assert.strictEqual(await page.inputValue('#pwp-platform'), 'postgres'); assert.ok(await page.locator('#pwp-version').isDisabled() && await page.locator('#pwp-mapping').isEnabled(), 'stage 5: the mapping list is live; PostgreSQL has one version left, so no choice'); assert.deepStrictEqual(await page.locator('#pwp-version option').allTextContents(), ['PostgreSQL 13.x-16.x']);
    await page.selectOption('#pwp-platform', 'mysql'); await answer(app, false); await page.click('#pwp-ok'); await new Promise(r => setTimeout(r, 300));
    assert.match((await asked(app))[0], /storage values.*thrown away/); assert.strictEqual(await page.evaluate(() => rootOf(M).target), 'postgres', 'No changes nothing');
    await page.evaluate(() => CMDS.changePlatform()); await until(page, () => document.getElementById('pwp').open); await page.selectOption('#pwp-platform', 'mysql'); await answer(app, true); await page.click('#pwp-ok'); await until(page, () => rootOf(M).target === 'mysql');
    assert.ok(await page.evaluate(() => rootOf(M).physical.find(p => p.owned).owned.entities.every(e => !e.st)), 'storage values are gone'); assert.strictEqual(await page.evaluate(() => rootOf(M).physical.find(p => p.owned).target), 'mysql');
    await cmd(page, 'undo'); await until(page, () => rootOf(M).target === 'postgres'); assert.ok(await page.evaluate(() => rootOf(M).physical.find(p => p.owned).owned.entities[0].st.ts === 'keep_me'), 'undo brings the storage back');
    // Validate shows the checks; Delete Model asks first and keeps the last one
    await rightClick(page, '#explorer .ex-root'); await page.click('.menu .mi:has-text("Validate Physical Model")'); await until(page, () => /Model checks/.test(document.getElementById('pn').textContent));
    await rightClick(page, '#explorer .ex-root'); await answer(app, false); await page.click('.menu .mi:has-text("Delete Model")'); await new Promise(r => setTimeout(r, 300)); assert.strictEqual(await page.evaluate(() => rootOf(M).physical.length), 2, 'Cancel keeps it');
    await rightClick(page, '#explorer .ex-root'); await answer(app, true); await page.click('.menu .mi:has-text("Delete Model")'); await until(page, () => rootOf(M).physical.length === 1);
    assert.ok(!(await page.evaluate(() => isOwned(M))), 'the independent model is gone and the first one shows'); await rightClick(page, '#explorer .ex-root'); assert.ok((await menu(page)).some(([l, off]) => l === 'Delete Model' && off), 'the last model cannot be deleted'); await page.keyboard.press('Escape');
    await cmd(page, 'undo'); await until(page, () => rootOf(M).physical.length === 2);
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });

  test('pwz6: LOGICAL-vs-PHYSICAL Compare and Merge, both directions: Physical Only rows, rename matched on the source, merge into the physical model, merge into the logical model, compare again is clean', async () => {
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); const errs = []; page.on('pageerror', e => errs.push(String(e)));
    const toResults = async () => {
      await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open);
      assert.strictEqual(await page.locator('#cw-body input[value=thisfile]').isDisabled(), false, 'against another model in this file: enabled, the independent model can be compared with the logical one');
      await page.click('#cw-next'); await until(page, () => cw.page === 'model');
      assert.deepStrictEqual(await page.locator('#cw-body input[name=cw-model]').evaluateAll(r => r.map(x => x.nextSibling.textContent.trim())).then(l => l.slice(0, 1)), ['Logical > Main Model']);
      await page.locator('#cw-body input[name=cw-model]').first().check(); await page.click('#cw-next'); await page.click('#cw-next'); await page.click('#cw-next'); await until(page, () => cw.page === 'results');
    };
    await setup(page); await open(page); await page.fill('#pw-name', 'Indep'); await platform(page, 'postgres'); await finish(page, app, true); await until(page, () => !document.getElementById('pw').open);
    // clean: no differences
    await toResults(); assert.deepStrictEqual(await page.evaluate(() => cw.rows.map(r => r.id)), [], 'a model just generated equals the logical model'); await page.click('#cw-cancel');
    // the independent model changes: a renamed table, a physical-only column, a column dropped
    await page.evaluate(() => { const Y = M; Y.e.find(e => e.n === 'Customer Order').pn = 'purchases'; Y.e.find(e => e.n === 'Customer').a.push({ id: uid(), n: 'Nick', t: 'VARCHAR(10)', sourceId: null }); delAttr(Y, Y.e.find(e => e.n === 'Customer').a.find(a => a.n === 'Email').id); commit(); });
    await toResults(); const rows = await page.evaluate(() => cw.rows.map(r => ({ id: r.id, kind: r.kind, side: r.side, po: !!r.po, res: r.res })));
    assert.ok(rows.some(r => r.kind === 'rename-table'), 'a rename, matched on the source: ' + JSON.stringify(rows)); const nick = rows.find(r => /nick/.test(r.id)); assert.ok(nick && nick.po && nick.side === 'cur', 'the physical-only column is tagged'); assert.ok(rows.every(r => r.res === 'ignore'));
    assert.ok(await page.locator('#cw-grid .tag', { hasText: 'physical only' }).count() >= 1, 'and the tag shows in the results');
    assert.strictEqual(await page.locator('#cw-next').isDisabled(), true, 'no script page for the logical model');
    // direction 1: Merge into Current writes the independent model's lists only
    await page.evaluate(() => { for (const r of cw.rows) { const l = CMP.resolutions(r); r.res = l.includes('toCurrent') ? 'toCurrent' : l.includes('delCurrent') ? 'delCurrent' : 'ignore'; } cwUpdate(); cwRender(); });
    const logical0 = await page.evaluate(() => JSON.stringify({ e: rootOf(M).e, r: rootOf(M).r })), h0 = await page.evaluate(() => hi);
    await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open); assert.strictEqual(await page.evaluate(() => hi), h0 + 1, 'one undo step');
    assert.strictEqual(await page.evaluate(() => JSON.stringify({ e: rootOf(M).e, r: rootOf(M).r })), logical0, 'the logical model is not touched'); assert.ok(await page.evaluate(() => isOwned(M) && !M.e.some(e => e.a.some(a => a.n === 'Nick')) && M.e.find(e => e.n === 'Customer').a.some(a => a.n === 'Email')), 'the independent model took the logical shape');
    await toResults(); assert.deepStrictEqual(await page.evaluate(() => cw.rows.map(r => r.id)), [], 'compare again: no differences'); await page.click('#cw-cancel');
    await cmd(page, 'undo'); await until(page, () => M.e.some(e => e.a.some(a => a.n === 'Nick')));
    // direction 2: Merge into Target writes the logical model's lists only
    await toResults(); await page.evaluate(() => { for (const r of cw.rows) { const l = CMP.resolutions(r); r.res = l.includes('toTarget') ? 'toTarget' : l.includes('delTarget') ? 'delTarget' : 'ignore'; } cwUpdate(); cwRender(); });
    const owned0 = await page.evaluate(() => JSON.stringify(rootOf(M).physical.find(p => p.owned).owned)), h1 = await page.evaluate(() => hi);
    await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open); assert.strictEqual(await page.evaluate(() => hi), h1 + 1, 'one undo step');
    assert.strictEqual(await page.evaluate(() => JSON.stringify(rootOf(M).physical.find(p => p.owned).owned)), owned0, 'the independent model is not touched');
    const lg = await page.evaluate(() => rootOf(M).e.map(e => [e.n, e.pn, e.a.map(a => a.n)])); assert.ok(lg.find(x => x[0] === 'Customer')[2].includes('Nick') && !lg.find(x => x[0] === 'Customer')[2].includes('Email'), 'the logical model took the physical shape: ' + JSON.stringify(lg[0]));
    assert.ok(lg.some(x => x[1] === 'purchases'), 'and the table rename');
    await toResults(); const left = await page.evaluate(() => cw.rows.map(r => r.id)); assert.ok(left.every(id => /^(F|PK|K)\|/.test(id)), 'only generated constraint names can differ: ' + left); await page.click('#cw-cancel');
    await cmd(page, 'undo'); await until(page, () => !rootOf(M).e.some(e => e.pn === 'purchases'));
    assert.deepStrictEqual(errs, []); await stub(app, 'showMessageBox', { response: 1 }); await app.close();
  });
};
