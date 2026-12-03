// Entities, attributes, keys, counters, entity display and domains.
const assert = require('assert');
const { pickKeyCols, cancelEe, addKey, launch, stub, tmp, until, toast, cmd, addEmpty, nameEntity, editEntity, addAttribute, openDisplay } = require('../helpers');

module.exports = test => {
  const close = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
  const pick = (page, n) => page.evaluate(n => { sel = M.e.find(e => e.n === n).id; multi.clear(); panel(); draw(); }, n);
  const open = async (page, tab) => { await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open); await page.click(`#ee [data-et=${tab}]`); };
  const ok = page => page.click('#ee-ok');
  const err = page => page.locator('#ee-err').textContent();
  const names = page => page.evaluate(() => M.e.map(e => e.n));

  test('entities-keys: default names come from a counter that never goes back', async () => {
    const { app, page } = await launch(tmp());
    for (let i = 0; i < 3; i++) await addEmpty(page);
    assert.deepStrictEqual(await names(page), ['Entity1', 'Entity2', 'Entity3']);
    await page.evaluate(() => { delEntity(M, M.e[0].id); commit(); panel(); draw(); });
    await addEmpty(page); assert.deepStrictEqual(await names(page), ['Entity2', 'Entity3', 'Entity4'], 'Entity1 is not handed out again');
    await page.evaluate(() => { delEntity(M, M.e[2].id); commit(); panel(); draw(); }); // the highest goes too
    await addEmpty(page); assert.deepStrictEqual(await names(page), ['Entity2', 'Entity3', 'Entity5']);
    assert.deepStrictEqual(await page.evaluate(() => [M.e.map(e => e.no), M.seq.e]), [[2, 3, 5], 5], 'the entity number (PK<n>) is the number in its name, and the counter is saved in the model');
    await close(app);
  });

  test('entities-keys: entity names are unique ignoring case, limited by Model Options, and OK waits for a name', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await addEmpty(page);
    await page.click('#pn #ee-open'); await until(page, () => document.getElementById('ee').open);
    await page.fill('#ee [data-p=n]', ''); assert.strictEqual(await page.locator('#ee-ok').isDisabled(), true, 'OK is off while the name is empty');
    await page.fill('#ee [data-p=n]', 'CUSTOMER'); await ok(page);
    assert.strictEqual(await err(page), 'Another entity already has this name.\nEnter a different name.'); assert.strictEqual(await page.evaluate(() => document.getElementById('ee').open), true, 'the editor stays open');
    await page.fill('#ee [data-p=n]', 'x'.repeat(66)); await ok(page); assert.ok(/^ERROR: The entity name is too long\.\nAn entity name can have at most 65 characters\./.test(await err(page)), await err(page));
    await page.fill('#ee [data-p=n]', '1st Order-A&B/C (x) ;,.%#@!'); await ok(page); await until(page, () => !document.getElementById('ee').open);
    assert.strictEqual((await names(page))[1], '1st Order-A&B/C (x) ;,.%#@!', 'spaces, a leading digit and punctuation are all fine');
    // Model options > Max Entity Name Length
    await page.mouse.click(700, 500); await page.click('summary:has-text("Model options")'); await page.fill('[data-f=entlen]', '8'); await page.dispatchEvent('[data-f=entlen]', 'change');
    assert.deepStrictEqual(await page.evaluate(() => M.opt), { entNameLen: 8 });
    await pick(page, 'Customer'); await page.click('#pn #ee-open'); await page.fill('#ee [data-p=n]', 'Customers'); await ok(page); assert.ok(/can have at most 8 characters\./.test(await err(page)));
    await page.fill('#ee [data-p=n]', 'Customer'); await cancelEe(page); // (Cancel judges a too-long name first, with no question)
    // the name typed on the diagram follows the same rules: Enter with a taken name keeps the box open
    await cmd(page, 'addE'); const r = await page.evaluate(() => document.getElementById('cv').getBoundingClientRect().toJSON()); await page.mouse.click(r.x + 700, r.y + 300); await until(page, () => !!document.getElementById('inl'));
    await page.keyboard.type('customer'); await page.keyboard.press('Enter'); assert.ok(/already has this name/.test(await toast(page)), await toast(page));
    assert.strictEqual(await page.locator('#inl').count(), 1, 'the box stays for another name'); await page.keyboard.press('Escape');
    assert.ok((await names(page)).some(n => /^Entity\d+$/.test(n)), 'Esc keeps the default name');
    await close(app);
  });

  test('entities-keys: Add puts the new attribute directly after the selected row; opening the editor selects row 1', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await addAttribute(page, { n: 'Id', pk: true }); await addAttribute(page, { n: 'A1' }); await addAttribute(page, { n: 'A2' });
    await open(page, 'attrs'); assert.strictEqual(await page.locator('#ee tr.attr.sel').count(), 1, 'row 1 is selected');
    await page.click('#ee [data-nattr]'); await page.keyboard.type('New'); await page.locator('#ee tr.attr').nth(2).locator('[data-k=n]').focus(); // select the row after New, a non-key (the helper's own adds went after row 1 as well: Id, A2, A1)
    await page.click('#ee [data-nattr]'); await page.keyboard.type('Later'); await ok(page); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n)), ['Id', 'New', 'A2', 'Later', 'A1'], 'a plain Add lands at row 2; with the third row selected, directly after it');
    await close(app);
  });

  test('entities-keys: a table name is unique ignoring case in the Entity Editor', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'alpha'); await addEmpty(page); await nameEntity(page, 'Beta');
    await pick(page, 'Beta'); await open(page, 'general'); await page.fill('#ee [data-p=pn]', 'ALPHA'); await ok(page);
    assert.strictEqual(await err(page), 'Another table already has this name.\nEnter a different name.'); await cancelEe(page);
    assert.strictEqual(await page.evaluate(() => M.e.find(e => e.n === 'Beta').pn), undefined, 'nothing was saved');
    await close(app);
  });

  test('entities-keys: attribute rules: empty is ignored, duplicates refused ignoring case, a key member cannot be deleted', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer');
    await open(page, 'attrs');
    await page.click('#ee [data-nattr]'); // left empty: no row, no message
    await page.click('#ee [data-nattr]'); await page.locator('#ee tr.attr.sel').locator('[data-k=n]').fill('Order Date');
    await page.click('#ee [data-nattr]'); await page.locator('#ee tr.attr.sel').locator('[data-k=n]').fill('ORDER DATE'); await ok(page);
    assert.strictEqual(await err(page), 'Duplicate Non-Key Attribute');
    await page.locator('#ee tr.attr.sel').locator('[data-k=n]').fill('Customer'); // the entity's own name is allowed
    await page.click('#ee [data-nattr]'); const pkRow = page.locator('#ee tr.attr.sel'); await pkRow.locator('[data-k=n]').fill('order date'); await pkRow.locator('[data-k=pk]').click(); await ok(page); // Logical Order (the default): the new key moves above the non-keys
    assert.strictEqual(await err(page), 'Duplicate Primary Key.');
    await page.locator('#ee tr.attr').first().locator('[data-k=n]').fill('Customer Id'); await ok(page); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].a.map(a => a.n)), ['Customer Id', 'Order Date', 'Customer'], 'the empty attribute made no row; the key added last sits first (Logical Order)');
    // a column in a key stays until it is taken out of the key
    await open(page, 'keys'); await addKey(page, { n: 'MyAK', cols: [0] }); await ok(page); await until(page, () => !document.getElementById('ee').open);
    await open(page, 'attrs'); await page.locator('#ee tr.attr').first().locator('[data-arem]').click();
    assert.strictEqual(await err(page), 'Customer Id is used by a key. Remove it from the key on the Keys tab first.');
    assert.strictEqual(await page.locator('#ee tr.attr').count(), 3, 'the row is still there');
    await cancelEe(page); await close(app);
  });

  test('entities-keys: keys have no default name, keep the column order, vanish without columns, and show as (AK1:2) (IE1:1)', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer');
    for (const n of ['Customer Id', 'Email', 'Region', 'Last Name']) await addAttribute(page, { n, pk: n === 'Customer Id' });
    await open(page, 'keys'); await page.click('#ee [data-kadd]'); await until(page, () => document.getElementById('ke').open);
    assert.strictEqual(await page.inputValue('#ke-n'), '', 'no AK1 default'); assert.strictEqual(await page.locator('#ke-ok').isDisabled(), true, 'OK stays off until the key has a name');
    assert.deepStrictEqual(await page.locator('#ke [data-ke]').evaluateAll(l => l.map(x => [x.dataset.ke, x.checked])), [['ak', true], ['ie', false], ['lo', false]], 'Alternate Key is the default type');
    await pickKeyCols(page, ['Email', 'Region']); await page.locator('#ke [data-ksel="1"]').click(); await page.click('#ke [data-kact=up]'); // Region above Email
    assert.deepStrictEqual(await page.locator('#ke [data-ksel] td').allTextContents(), ['Region', 'Email']); await page.fill('#ke-n', 'MyAK'); await page.click('#ke-ok'); await until(page, () => !document.getElementById('ke').open);
    await addKey(page, { n: 'MyIE', ie: true, cols: ['Email', 'Last Name'] });
    assert.deepStrictEqual(await page.locator('#ee [data-krow] td').allTextContents(), ['PK1', 'Primary Key', 'Customer Id', 'MyAK', 'Alternate Key', 'Region, Email', 'MyIE', 'Inversion Entry', 'Email, Last Name'], 'the grid: Name, Type, Keys');
    await ok(page); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => { const e = M.e[0], n = id => e.a.find(a => a.id === id).n; return [e.ak[0].cols.map(n), e.idx[0].cols.map(n)]; }), [['Region', 'Email'], ['Email', 'Last Name']]);
    await openDisplay(page); await page.check('#dsp [data-o=types]'); await page.check('#dsp [data-o=nul]'); await page.check('#dsp [data-o=akt]'); await page.check('#dsp [data-o=iet]'); await page.click('#dsp-ok');
    const rows = (await page.locator('#cv g[data-e] text').allTextContents()).join('|');
    assert.ok(rows.includes('Region|CHAR(10)|NULL|(AK1:1)'), rows); assert.ok(rows.includes('Email|CHAR(10)|NULL|(AK1:2)|(IE1:1)'), rows); assert.ok(rows.includes('Last Name|CHAR(10)|NULL|(IE1:2)'), rows); assert.ok(rows.includes('NOT NULL'));
    // a key with the same name (ignoring case) is refused; taking every column out deletes the key
    await pick(page, 'Customer'); await open(page, 'keys'); await addKey(page, { n: 'myie', cols: ['Customer Id']}); await ok(page); assert.strictEqual(await err(page), 'An index with the same name and owner already exists');
    await page.locator('#ee [data-krow]').filter({ has: page.locator('td', { hasText: /^myie$/ }) }).click(); await page.click('#ee [data-kedit]'); await until(page, () => document.getElementById('ke').open); await page.fill('#ke-n', 'Other'); await page.click('#ke-ok'); await until(page, () => !document.getElementById('ke').open);
    await page.locator('#ee [data-krow]').filter({ has: page.locator('td', { hasText: /^MyAK$/ }) }).click(); await page.click('#ee [data-kedit]'); await until(page, () => document.getElementById('ke').open);
    for (let i = 0; i < 2; i++) { await page.locator('#ke [data-ksel]').first().click(); await page.click('#ke [data-kact=rem]'); } await page.click('#ke-ok'); await until(page, () => !document.getElementById('ke').open);
    await ok(page); await until(page, () => !document.getElementById('ee').open);
    assert.deepStrictEqual(await page.evaluate(() => M.e[0].ak.map(k => k.n)), ['Other'], 'MyAK lost its columns and is gone');
    await close(app);
  });

  test('entities-keys: display levels and their markers', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await addAttribute(page, { n: 'Customer Id', pk: true }); await addAttribute(page, { n: 'Email', nn: true });
    const txt = async () => (await page.locator('#cv g[data-e] text').allTextContents()).join('|');
    assert.ok(!/ \*|\(U\)|\(PK\)/.test(await txt()), 'no invented markers');
    const level = async name => { await openDisplay(page); await page.locator('#dsp label', { hasText: new RegExp(`^\\s*${name}$`) }).locator('input').check(); await page.click('#dsp-ok'); };
    await level('Physical Attribute Ordering'); assert.ok((await txt()).includes('Customer Id (PK)'), await txt());
    await level('Entity'); assert.strictEqual(await txt(), 'Customer');
    await level('Primary Key Only'); assert.ok((await txt()).includes('Customer Id') && !(await txt()).includes('Email'));
    await level('Logical Attribute Order'); assert.ok((await txt()).includes('Email') && !(await txt()).includes('(PK)'));
    assert.deepStrictEqual(await page.evaluate(() => DISP_LEVELS.map(l => l[1])), ['Physical Attribute Ordering', 'Entity', 'Definition', 'Note', 'Logical Attribute Order', 'Primary Key Only', 'All Keys']);
    await close(app);
  });

  test('entities-keys: a new domain has no default name; binding keeps the attribute name; deleting keeps the type', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await addAttribute(page, { n: 'Last Name' });
    await page.mouse.click(700, 500); await page.click('summary:has-text("Domains")'); await page.click('[data-act=adddomain]');
    assert.strictEqual(await page.locator('#dm-ok').isDisabled(), true); assert.deepStrictEqual(await page.evaluate(() => ['dm-n', 'dm-an', 'dm-cn'].map(i => document.getElementById(i).value)), ['', '', ''], 'nothing is filled in for you');
    await page.fill('#dm-n', 'Status Code'); await page.fill('#dm-an', 'Status Code'); assert.strictEqual(await page.locator('#dm-ok').isDisabled(), true, 'all three names are needed');
    await page.fill('#dm-cn', 'status_code'); assert.strictEqual(await page.locator('#dm-ok').isDisabled(), false); await page.click('#dm-ok');
    assert.deepStrictEqual(await page.evaluate(() => { const d = M.domains[0]; return [d.n, d.an, d.cn, d.t]; }), ['Status Code', 'Status Code', 'status_code', 'CHAR(10)']);
    await page.fill('input[data-f=dmt]', 'DECIMAL(8,2)');
    await pick(page, 'Customer'); await editEntity(page, 'attrs', async () => { await page.locator('#ee tr.attr').first().locator('[data-k=dom]').selectOption({ label: 'Status Code' }); assert.strictEqual(await page.locator('#ee tr.attr').first().locator('[data-k=t]').isDisabled(), true, 'the type is greyed once bound'); });
    assert.deepStrictEqual(await page.evaluate(() => [M.e[0].a[0].n, type(M, M.e[0].a[0])]), ['Last Name', 'DECIMAL(8,2)'], 'the attribute keeps its own name and takes the type');
    await page.mouse.click(700, 500); await page.click('[data-act=deldomain]');
    assert.deepStrictEqual(await page.evaluate(() => [M.domains.length, M.e[0].a[0].dom, M.e[0].a[0].t]), [0, undefined, 'DECIMAL(8,2)'], 'unbound, type kept');
    await close(app);
  });

  test('entities-keys: copy and paste name copies <Name>_<n> and keep keys', async () => {
    const { app, page } = await launch(tmp());
    await addEmpty(page); await nameEntity(page, 'Customer'); await addAttribute(page, { n: 'Customer Id', pk: true }); await addAttribute(page, { n: 'Email' });
    await open(page, 'keys'); await addKey(page, { n: 'MyAK', cols: [1] }); await ok(page); await until(page, () => !document.getElementById('ee').open);
    await page.evaluate(() => document.activeElement.blur()); await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v'); await until(page, () => M.e.length === 2);
    await page.keyboard.press('Control+v'); await until(page, () => M.e.length === 3);
    assert.deepStrictEqual(await names(page), ['Customer', 'Customer_1', 'Customer_2']);
    assert.deepStrictEqual(await page.evaluate(() => { const c = M.e[1]; return [c.a.filter(a => a.pk).length, c.ak.length, c.ak[0].cols.every(id => c.a.some(a => a.id === id))]; }), [1, 1, true], 'the primary key and the alternate key came along');
    await close(app);
  });
};
