// Compare and Merge wizard on a LOGICAL model (browser): the logical results tree, page 1 and page 2 rules.
const assert = require('assert'), fs = require('fs'), path = require('path');
const { launch, stub, tmp, until, cmd, toast } = require('../helpers');
const { sample, clone, att, find } = require('../fixtures');
const MD = require('../../model.js');
const setModel = (page, model) => page.evaluate(m => { load(m, null, true); }, model);
const discardAndClose = async app => { await stub(app, 'showMessageBox', { response: 1 }); await app.close(); };
const open = async (page, level = 'logical') => { await page.selectOption('#viewmode', level); await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); };
const next = async page => { await page.click('#cw-next'); await new Promise(r => setTimeout(r, 200)); if (await page.evaluate(() => document.getElementById('qlm').open && /not currently open/.test(document.getElementById('qlm-text').textContent))) { await page.click('#qlm-ok'); await new Promise(r => setTimeout(r, 150)); } }; // (a target file that is not open in the app first shows the observed warning: OK)
const rows = page => page.evaluate(() => cw.rows.map(r => ({ id: r.id, kind: r.kind, side: r.side, cur: r.cur, tgt: r.tgt, res: r.res, parent: r.parent || null })));
const toResults = async (page, app, file, o = {}) => {
  await open(page); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [file] }); await page.click('#cw-next'); await until(page, () => cw.page === 'model' || document.getElementById('cw-err').textContent.length > 0);
  if (await page.evaluate(() => cw.page === 'model')) { await page.locator('#cw-body input[name=cw-model]').nth(o.pick || 0).check(); await next(page); }
  if (await page.evaluate(() => cw.page === 'options')) { if (o.props) await page.evaluate(p => { for (const x of p) cw.props.add(x); }, o.props); await next(page); }
  if (await page.evaluate(() => cw.page === 'objects')) await next(page);
  await until(page, () => cw.page === 'results');
};
const pair = () => { // current = B (edited), target file = A
  const A = sample(), B = clone(A);
  find(B, 'cust').d = 'The customer'; att(B, 'cust', 'Email').d = 'mail'; MD.delAttr(B, att(B, 'cust', 'Active').id);
  B.e.push({ id: 'zz', n: 'Extra', x: 1, y: 1, a: [{ id: 'zza', n: 'Id', t: 'INTEGER', pk: true }], d: 'extra entity' });
  MD.delRel(B, A.r.find(r => r.p === 'cust' && r.c === 'ord').id); // a relationship only the target has
  A.diagrams = [{ id: 'sm1', n: 'Sales', objs: [{ id: 'cust', x: 0, y: 0 }, { id: 'ord', x: 0, y: 0 }] }];
  return { A, B };
};
const fileOf = (A, name = 'target.erm') => { const dir = path.join(tmp(), 'tgt dir'); fs.mkdirSync(dir, { recursive: true }); const f = path.join(dir, name); fs.writeFileSync(f, JSON.stringify(A)); return { dir, f, text: JSON.stringify(A) }; };

module.exports = test => {
  test('compare-logical: Model level = Logical: page 1 enables only a model file, page 2 offers Logical > Main Model and the submodels, the header says Logical', async () => {
    const { A, B } = pair(), { f } = fileOf(A);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B);
    await open(page);
    const radios = await page.locator('#cw-body input[name=cw-kind]').evaluateAll(r => r.map(x => [x.value, x.disabled, x.checked]));
    assert.deepStrictEqual(radios, [['thisfile', true, false], ['file', false, true], ['repo', true, false], ['sql', true, false], ['git', true, false], ['live', true, false]], 'only "A model in another file" is live for a logical model, and it is the default');
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-next'); await until(page, () => cw.page === 'model');
    const body = await page.textContent('#cw-body'); assert.ok(/Target submodel:/.test(body) && /Logical/.test(body) && /Main Model/.test(body) && /Sales/.test(body), body);
    assert.strictEqual(await page.locator('#cw-next').isDisabled(), true, 'Next waits for a model to be picked');
    assert.deepStrictEqual(await page.locator('#cw-body input[name=cw-model]').evaluateAll(r => r.map(x => x.nextSibling.textContent.trim())), ['Main Model', 'Sales']);
    await page.locator('#cw-body input[name=cw-model]').first().check(); assert.strictEqual(await page.locator('#cw-next').isEnabled(), true); await next(page);
    // page 3: the logical Objects tree
    assert.ok(await page.evaluate(() => cw.page === 'options' && cw.level === 'logical')); const tree = await page.textContent('.cw-treebox');
    for (const l of ['Logical Only', 'Allowed Values', 'Entity Name', 'Owner Name', 'Relationship Business Name', 'Entity Groups', 'Data Dictionary (Archos DataLabs)']) assert.ok(tree.includes(l), l);
    assert.ok(!/Pre-SQL|Index Options|Physical Only/.test(tree), 'the physical-only items are not in the logical tree');
    const live = await page.locator('.cw-treebox input[data-p]').evaluateAll(r => r.map(x => x.dataset.p)); for (const id of ['col.datatype', 'col.domain', 'tbl.entname', 'tbl.owner', 'rel.card', 'dict.domain']) assert.ok(live.includes(id), id);
    assert.deepStrictEqual(await page.evaluate(() => [cw.props.has('tbl'), cw.props.has('col.domain'), cw.props.has('dict.domain')]), [true, true, false], 'tables on, the data dictionary off');
    assert.ok(await page.locator('#cw-body .cw-alter').count() === 0, 'a logical comparison has no ALTER script group');
    assert.ok((await page.textContent('#cw-body')).includes('Back up the target file first (Archos DataLabs)'));
    await page.click('[data-ctab=general]');
    const g = await page.locator('#cw-body input[data-g], #cw-body input:disabled').evaluateAll(r => r.map(x => [x.parentElement.textContent.trim(), x.disabled]));
    assert.deepStrictEqual(g.map(x => x[1] ? 'off' : 'on'), ['off', 'on', 'on', 'on', 'off', 'on', 'on', 'on'], 'merge-only-selected and ignore-binding stay disabled; the others are live here: ' + JSON.stringify(g));
    await page.uncheck('[data-g=matchNative]'); assert.strictEqual(await page.locator('[data-g=deleteNative]').isDisabled(), true, 'Delete Native waits for Match Native');
    await page.check('[data-g=matchNative]'); await page.click('[data-ctab=tables]'); await next(page);
    // page 4: entities, the other tabs are drawn but not live
    assert.deepStrictEqual(await page.locator('.cw-list h4').allTextContents(), ['Current Model Entities', 'Target Model Entities']); assert.ok(await page.locator('[role=tab][disabled]').count() === 5, 'Views, Users, Roles, Shapes and Entity Groups tabs are not live');
    assert.ok((await page.textContent('#cw-body')).includes('Logical Names'));
    await next(page); const head = await page.textContent('#cw-grid thead'); assert.ok(/Current Model: .*\(Logical - Main Model\)/.test(head) && /Target Model: target\.erm\(Logical - Main Model\)/.test(head), head);
    await discardAndClose(app);
  });
  test('compare-logical: the results tree is Logical > Entities > entity > Attributes with their resolutions; Finish needs a change; Does Not Exist marks the missing side', async () => {
    const { A, B } = pair(), { f } = fileOf(A);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B); await toResults(page, app, f, { props: ['dict.default'] });
    const rs = await rows(page); assert.ok(rs.length && rs.every(r => r.res === 'ignore'), 'every row starts as Ignore');
    const text = await page.textContent('#cw-grid'); for (const t of ['Logical > Entities', 'Customer', 'Attributes', 'Email', 'Active', 'Extra', 'Does Not Exist', 'Definition: The customer', 'Definition: A person who buys things']) assert.ok(text.includes(t), t + ' in ' + text);
    assert.ok(/Relationships/.test(text), 'a relationship difference sits under a Relationships folder');
    assert.strictEqual(await page.locator('#cw-finish').isDisabled(), true); assert.strictEqual(await page.locator('#cw-next').isDisabled(), true, 'a logical comparison has no script page');
    const extra = rs.find(r => r.id === 'E|Extra'); assert.deepStrictEqual(await page.locator(`select[data-res="${extra.id}"] option`).allTextContents(), ['Ignore', 'Delete from Current <--', 'Merge into Target -->']);
    assert.deepStrictEqual(await page.locator(`select[data-res="A|E|Customer|Active"] option`).allTextContents(), ['Ignore', 'Merge into Current <--', 'Delete from Target -->']);
    assert.strictEqual(await page.locator('#cw-sqldiff').isDisabled(), true, 'SQL Difference is grey for logical models'); await page.locator('#cw-grid tr[data-rid]').filter({ hasText: 'Definition: The customer' }).click({ position: { x: 5, y: 5 } }); assert.strictEqual(await page.locator('#cw-sqldiff').isDisabled(), true);
    await page.selectOption(`select[data-res="${extra.id}"]`, 'toTarget'); assert.strictEqual(await page.locator('#cw-finish').isEnabled(), true, 'Finish once a resolution is not Ignore'); assert.strictEqual(await page.locator('#cw-next').isDisabled(), true);
    await page.selectOption('#cw-filter', 'toTarget'); assert.deepStrictEqual((await page.locator('#cw-grid tr[data-rid]').evaluateAll(r => r.map(x => x.dataset.rid).filter(x => !/^[IG]\|E\|Extra\|/.test(x)))), ['E|Extra'], 'the filter shows only the Merge into Target rows (the entity and its own property and attribute rows)'); await page.selectOption('#cw-filter', 'all');
    await page.selectOption('#cw-setall', 'ignore'); assert.ok((await rows(page)).every(r => r.res === 'ignore'));
    // Navigation moves the selection through the rows
    await page.click('[data-nav=first]'); const first = await page.evaluate(() => cw.sel); await page.click('[data-nav=next]'); assert.notStrictEqual(await page.evaluate(() => cw.sel), first); await page.click('[data-nav=last]');
    const shown = await page.locator('#cw-grid tr[data-rid]').count(); await page.uncheck('#cw-onlydiff'); assert.ok((await page.locator('#cw-grid tr[data-rid]').count()) > shown, 'Show only differences off lists the entities without differences too');
    await discardAndClose(app);
  });
  test('compare-logical: the target-not-open warning, plain `Customer`/`Active`/`from ->` rows, property rows folded until right-click Expand (the only item), no counts, Set All starts blank, Finish silent', async () => {
    const { A, B } = pair(), { f } = fileOf(A);
    const { app, page } = await launch(tmp(), { notOpenWarning: true }); page.setDefaultTimeout(8000); await setModel(page, B); await open(page);
    await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-next'); await until(page, () => document.getElementById('qlm').open);
    assert.strictEqual(await page.textContent('#qlm-text'), 'The target model file is not currently open. If the merge changes it, you will be asked to save it.'); assert.strictEqual(await page.locator('#qlm menu button').count(), 1, 'OK only'); await page.click('#qlm-ok');
    await until(page, () => cw.page === 'model'); await page.locator('#cw-body input[name=cw-model]').nth(0).check(); await next(page); await next(page); await next(page); await until(page, () => cw.page === 'results');
    const grid = await page.textContent('#cw-grid'); for (const t of ['Customer', 'Active', 'from -> Customer', 'Does Not Exist']) assert.ok(grid.includes(t), t + ' in ' + grid);
    assert.ok(!/Entity: |Attribute: Active|Relationship: /.test(grid), 'tree rows are plain names; only the merge report has the prefixes');
    assert.ok(!/\(\d+\)|\d+ (difference|attribute|relationship|entit)/i.test(grid.replace(/VARCHAR\(\d+\)/g, '')), 'no counts anywhere on the page');
    assert.deepStrictEqual(await page.locator('#cw-setall option').first().textContent(), '', 'Set All Resolutions: the first item is blank');
    assert.strictEqual(await page.locator('#cw-grid tr[data-rid^="I|A|"]').count(), 0, 'the property rows of an attribute are folded');
    await page.locator('#cw-grid tr[data-rid="A|E|Customer|Active"]').click({ button: 'right', position: { x: 5, y: 5 } });
    assert.deepStrictEqual(await page.locator('#cw-menu button').allTextContents(), ['Expand'], 'right-click on an attribute: Expand only'); await page.click('#cw-menu button');
    assert.ok((await page.locator('#cw-grid tr[data-rid^="I|A|E|Customer|Active"]').count()) >= 25, 'every property is a child row'); assert.ok((await page.textContent('#cw-grid')).includes('Attribute Name: Active'));
    await page.selectOption('select[data-res="A|E|Customer|Active"]', 'toCurrent'); assert.deepStrictEqual(await page.locator('#cw-grid tr[data-rid^="I|A|E|Customer|Active"] select').evaluateAll(l => [...new Set(l.map(x => x.value))]), ['toCurrent'], 'the property rows follow the Resolution');
    await discardAndClose(app);
  });

  test('compare-logical: Merge into Current changes the open model in one undo step; Set All to Merge into Current makes the second comparison find nothing', async () => {
    const { A, B } = pair(), { f } = fileOf(A);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B); await toResults(page, app, f, { props: ['dict.default', 'dict.domain'] });
    const n = await page.evaluate(() => M.e.length); await page.selectOption('#cw-setall', 'toCurrent'); assert.ok((await rows(page)).every(r => r.res !== 'toTarget'));
    await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open); assert.ok(/Applied \d+ change\(s\) to the model/.test(await toast(page)), await toast(page));
    assert.deepStrictEqual(await page.evaluate(() => [M.e.some(e => e.n === 'Extra'), M.e.find(e => e.id === 'cust').d, !!M.e.find(e => e.id === 'cust').a.find(a => a.n === 'Active')]), [false, 'A person who buys things', true]);
    assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await page.keyboard.press('Control+z'); await new Promise(r => setTimeout(r, 200)); assert.strictEqual(await page.evaluate(() => M.e.length), n, 'one undo restores the model');
    await toResults(page, app, f); assert.ok((await rows(page)).length > 0, 'after the undo the differences are back');
    await page.click('#cw-cancel'); await discardAndClose(app);
  });
  test('compare-logical: Merge into Target rewrites the target model file after the prompt, with a backup; No leaves it alone; a second comparison finds nothing', async () => {
    const { A, B } = pair(), { f, dir, text } = fileOf(A);
    for (const answer of [1, 0]) {
      const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B);
      await app.evaluate(({ dialog }, a) => { globalThis.__asked = []; dialog.showMessageBox = async (...x) => { globalThis.__asked.push(x[x.length - 1].message); return { response: a }; }; }, answer);
      await toResults(page, app, f); await page.selectOption('#cw-setall', 'toTarget'); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
      assert.deepStrictEqual(await app.evaluate(() => globalThis.__asked), [`Do you want to save the changes to ${f}?`]);
      if (answer) { assert.strictEqual(fs.readFileSync(f, 'utf8'), text, 'No: the file is untouched'); assert.ok(/was not changed/.test(await toast(page))); assert.deepStrictEqual(fs.readdirSync(dir).filter(n => /\.bak$/.test(n)), []); }
      else {
        const bak = fs.readdirSync(dir).filter(n => /\.bak$/.test(n)); assert.strictEqual(bak.length, 1); assert.strictEqual(fs.readFileSync(path.join(dir, bak[0]), 'utf8'), text, 'the backup is the file as it was');
        const after = JSON.parse(fs.readFileSync(f, 'utf8')); assert.ok(after.e.some(e => e.n === 'Extra') && !after.e.find(e => e.id === 'cust').a.some(a => a.n === 'Active') && after.e.find(e => e.id === 'cust').d === 'The customer', 'the target file follows the current model');
        assert.strictEqual(MD.validate(after), null); assert.strictEqual(await page.evaluate(() => M.e.some(e => e.n === 'Extra')), true, 'the open model is not touched');
        await toResults(page, app, f); assert.deepStrictEqual(await rows(page), [], 'comparing again shows no differences');
      }
      await discardAndClose(app);
    }
  });
  test('compare-logical: Force Match pairs two entities that differ in name; an attribute pair in one entity; Unmatch Objects undoes it', async () => {
    // a model where Product has no relationship (so renaming it needs no foreign key bookkeeping), and a copy with it renamed Item and its Sku renamed Code, all ids new
    const T = sample(); T.r = T.r.filter(r => r.p !== 'prod'); T.e.find(e => e.id === 'line').a = T.e.find(e => e.id === 'line').a.filter(a => !(a.fk && !T.r.some(r => r.id === a.fk.rel)));
    assert.strictEqual(MD.validate(T), null, MD.validate(T)); const C = clone(T); const prod = C.e.find(e => e.id === 'prod'); delete prod.idx; prod.n = 'Item'; prod.id = 'item2'; prod.a.forEach((a, i) => { a.id = 'item2a' + i; }); prod.a.find(a => a.n === 'Sku').n = 'Code';
    assert.strictEqual(MD.validate(C), null, MD.validate(C)); const { f } = fileOf(T);
    const { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, C); await toResults(page, app, f);
    let rs = await rows(page); assert.ok(rs.some(r => r.id === 'E|Item' && r.side === 'cur') && rs.some(r => r.id === 'E|Product' && r.side === 'tgt'), JSON.stringify(rs.map(r => r.id)));
    await page.locator('#cw-grid tr[data-rid="E|Item"]').click({ position: { x: 5, y: 5 } }); await page.locator('#cw-grid tr[data-rid="E|Product"]').click({ button: 'right', position: { x: 5, y: 5 } });
    assert.deepStrictEqual(await page.locator('#cw-menu button').allTextContents(), ['Match Objects', 'Unmatch Objects', 'Expand'], 'an entity row: Match, Unmatch (grey), Expand'); assert.deepStrictEqual(await page.locator('#cw-menu button:disabled').allTextContents(), ['Unmatch Objects', 'Expand']); await page.click('#cw-menu button[data-pair]');
    rs = await rows(page); assert.ok(rs.some(r => r.id === 'E|Item' && r.side === 'both' && r.tgt === 'Product') && !rs.some(r => r.id === 'E|Product'), 'forced: paired'); assert.ok(rs.some(r => r.kind === 'add-attr' || r.kind === 'drop-attr'), 'Code / Sku are attributes of one entity pair now');
    await page.locator('#cw-grid tr[data-rid="A|E|Item|Code"]').click({ position: { x: 5, y: 5 } }); await page.locator('#cw-grid tr[data-rid="A|E|Item|Sku"]').click({ button: 'right', position: { x: 5, y: 5 } }); await page.click('#cw-menu button[data-pair]');
    rs = await rows(page); assert.ok(rs.some(r => r.kind === 'attr' && r.cur === 'Code' && r.tgt === 'Sku'), JSON.stringify(rs.map(r => r.id)));
    await page.locator('#cw-grid tr[data-rid="A|E|Item|Code"]').click({ button: 'right', position: { x: 5, y: 5 } }); assert.strictEqual(await page.locator('#cw-menu button[data-pair]').textContent(), 'Unmatch Objects'); await page.click('#cw-menu button[data-pair]');
    rs = await rows(page); assert.ok(rs.some(r => r.kind === 'add-attr') && !rs.some(r => r.kind === 'attr'), 'unmatched attributes');
    await page.locator('#cw-grid tr[data-rid="E|Item"]').click({ button: 'right', position: { x: 5, y: 5 } }); assert.strictEqual(await page.locator('#cw-menu button[data-pair]').textContent(), 'Unmatch Objects'); await page.click('#cw-menu button[data-pair]');
    rs = await rows(page); assert.ok(rs.some(r => r.id === 'E|Item' && r.side === 'cur') && rs.some(r => r.id === 'E|Product' && r.side === 'tgt'), 'unmatched');
    await page.click('#cw-cancel'); await discardAndClose(app);
  });
  test('compare-logical: a target model with markup in its names is shown as text everywhere (grid, report) and merges as text', async () => {
    const A = sample(), evil = '<img src=x onerror="window.__pwn=1">&amp;"\'', B = clone(A);
    A.e.push({ id: 'hh', n: evil, x: 1, y: 1, a: [{ id: 'hha', n: evil + '_a', t: 'INTEGER', pk: true }], d: '<script>window.__pwn=2</script>' }); assert.strictEqual(MD.validate(A), null, MD.validate(A));
    const { f } = fileOf(A), { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B); await toResults(page, app, f);
    assert.strictEqual(await page.locator('#cw-grid img, #cw-grid script').count(), 0, 'no element came out of a name'); assert.ok((await page.textContent('#cw-grid')).includes(evil));
    // Report...: the logical rows, escaped
    const rep = path.join(tmp(), 'rep.html'); await stub(app, 'showMessageBox', { response: 0 }); await page.click('#cw-report'); await page.check('input[name=cwr-type][value=html]'); await page.fill('#cwr-file', rep); await page.click('#cwr-ok'); await until(page, () => !document.getElementById('cwr').open); await stub(app, 'showMessageBox', { response: 1 }); // (0: Save, the native question about a typed report folder)
    const html = fs.readFileSync(rep, 'utf8'); assert.ok(html.includes('Entity: ') && html.includes('Does Not Exist') && html.includes('&#60;img src=x') && !html.includes('<img src=x') && /Current Model: Model\(Logical - Main Model\)/.test(html), JSON.stringify([html.includes('Entity: '), html.includes('Does Not Exist'), html.includes('&#60;img src=x'), html.includes('<img src=x')]) + html.slice(html.indexOf('<table'), html.indexOf('<table') + 600));
    await page.selectOption('#cw-setall', 'toCurrent'); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open);
    assert.strictEqual(await page.evaluate(() => window.__pwn), undefined); assert.strictEqual(await page.evaluate(n => M.e.some(e => e.n === n), evil), true, 'merged as plain text'); assert.strictEqual(await page.evaluate(() => validate(M)), null);
    await discardAndClose(app);
  });
  test('compare-logical: a target file the model checks refuse is not compared; hostile dictionary text stays text', async () => {
    const A = sample(), B = clone(A); B.domains = [{ id: 'd1', n: '<b>Money</b>', t: 'DECIMAL(10,2)', d: '"; DROP TABLE x; --' }];
    const { f } = fileOf(A), { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B); await toResults(page, app, f, { props: ['dict.domain'] });
    assert.strictEqual(await page.locator('#cw-grid b').count(), 0); assert.ok((await page.textContent('#cw-grid')).includes('<b>Money</b>'));
    await stub(app, 'showMessageBox', { response: 1 }); await page.selectOption('#cw-setall', 'toTarget'); await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open); // the prompt is answered No: nothing is written
    const bad = path.join(tmp(), 'bad.erm'); fs.writeFileSync(bad, '{"v":2,"e":[{"id":"x","n":"A\\u0001B","x":0,"y":0,"a":[]}],"r":[]}');
    await open(page); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [bad] }); await page.click('#cw-next'); await until(page, () => document.getElementById('cw-err').textContent.length > 0);
    assert.ok(await page.evaluate(() => cw.page === 'target'), 'stays on page 1 with the model\'s own message: ' + await page.textContent('#cw-err')); await page.click('#cw-cancel'); await discardAndClose(app);
  });
  test('compare-logical: a physical comparison shows the table properties and the Columns / Indexes / Relationships folders; Notes, Pre-SQL and Entity Name merge as model properties', async () => {
    const A = sample(), B = clone(A); find(B, 'cust').note = 'a note'; find(B, 'cust').pre = 'ANALYZE;'; find(B, 'cust').n = 'Client'; MD.delAttr(B, att(B, 'cust', 'Active').id);
    const { f } = fileOf(A), { app, page } = await launch(tmp()); page.setDefaultTimeout(8000); await setModel(page, B); await page.selectOption('#target', 'postgres'); await page.selectOption('#viewmode', 'physical');
    await cmd(page, 'compare'); await until(page, () => document.getElementById('cw').open); await stub(app, 'showOpenDialog', { canceled: false, filePaths: [f] }); await page.click('#cw-next'); await until(page, () => cw.page === 'model');
    await page.locator('#cw-body input[name=cw-model]').first().check(); await next(page); await next(page); await next(page); await until(page, () => cw.page === 'results');
    const grid = await page.textContent('#cw-grid'); for (const t of ['Physical > Tables', 'Entity Name: Client', 'Entity Name: Customer', 'Notes: a note', 'Pre-SQL: ANALYZE;', 'Columns', 'Active']) assert.ok(grid.includes(t), t + ' in ' + grid);
    const order = await page.locator('#cw-grid tr').evaluateAll(r => r.map(x => x.textContent.replace(/\s+/g, ' ').trim().slice(0, 28))); const iN = order.findIndex(t => t.startsWith('Entity Name: Client')), iC = order.findIndex(t => t.startsWith('Columns'));
    assert.ok(iN > 0 && iC > iN, 'property rows come before the Columns folder: ' + order.join(' / '));
    const rs = await page.evaluate(() => cw.rows.filter(r => r.kind === 'alter-prop').map(r => r.id)); assert.strictEqual(rs.length, 3, rs.join());
    await page.locator('#cw-grid tr[data-rid]').filter({ hasText: 'Notes: a note' }).click({ position: { x: 5, y: 5 } }); assert.strictEqual(await page.locator('#cw-sqldiff').isEnabled(), true, 'a long text property enables SQL Difference');
    for (const id of rs) await page.selectOption(`select[data-res="${id}"]`, 'toCurrent');
    await page.click('#cw-finish'); await until(page, () => !document.getElementById('cw').open); // (the rows are merged into the current model: it takes the target's values, nothing is written elsewhere)
    assert.deepStrictEqual(await page.evaluate(() => { const e = M.e.find(x => x.id === 'cust'); return [e.n, e.note || '', e.pre || '']; }), ['Customer', '', ''], 'Merge into Current copied the target\'s Entity Name, Notes and Pre-SQL');
    await discardAndClose(app);
  });
};
